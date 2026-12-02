import { execFile } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

import { canUseGitWithoutMacInstallerPrompt } from '@main/utils/gitAvailability';
import { createManagedGitEnv, getManagedGitExecutable } from '@main/utils/managedGit';
import { parseGitHubRemote } from '@pr-monitor/github';

import { previewCommittedMerge } from './conflictPreview';

import type { RepositoryBoardWorktreeObservation, RepositoryKey } from '@pr-monitor/core';

const exec = promisify(execFile);
const validSha = (value: string) => /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(value);
const sameRepository = (left: RepositoryKey, right: RepositoryKey) =>
  left.owner.toLowerCase() === right.owner.toLowerCase() &&
  left.repo.toLowerCase() === right.repo.toLowerCase();

function parseStatus(output: string) {
  let branch: string | null = null;
  let headSha: string | null = null;
  let upstream: string | null = null;
  let ahead: number | null = null;
  let uncommitted = 0;
  const entries = output.split('\0');
  for (let index = 0; index < entries.length; index++) {
    const entry = entries[index]!;
    if (!entry) continue;
    if (entry.startsWith('# branch.head ')) branch = entry.slice(14);
    else if (entry.startsWith('# branch.oid ')) headSha = entry.slice(13);
    else if (entry.startsWith('# branch.upstream ')) upstream = entry.slice(18);
    else if (entry.startsWith('# branch.ab ')) {
      const match = /^# branch\.ab \+(\d+) -\d+$/.exec(entry);
      if (match && Number.isSafeInteger(Number(match[1]))) ahead = Number(match[1]);
    } else if (/^[12u?] /.test(entry)) {
      uncommitted++;
      // Porcelain v2 rename/copy has a second NUL-delimited pathname.
      if (entry.startsWith('2 ')) {
        if (!entries[index + 1]) return null;
        index++;
      }
    } else if (!entry.startsWith('# ')) return null;
  }
  if (!branch || branch.startsWith('(') || !headSha || !validSha(headSha)) return null;
  return { branch, headSha, upstream, ahead, uncommitted };
}

/** Only call for a worktree selected from the current registered project scanner.
 * No network, shell, index writes, file names or transcript contents cross this port.
 */
export async function observeRegisteredWorktree(
  worktree: { readonly id: string; readonly path: string },
  repository: RepositoryKey,
  parentSignal: AbortSignal,
  defaultBranch?: string | null,
  expectedBases: readonly { branch: string; sha: string }[] = []
): Promise<RepositoryBoardWorktreeObservation | null> {
  const signal = AbortSignal.any([parentSignal, AbortSignal.timeout(12_000)]);
  try {
    signal.throwIfAborted();
    if (!path.isAbsolute(worktree.path)) return null;
    const cwd = await realpath(worktree.path);
    const executable = getManagedGitExecutable();
    if (executable === 'git' && !(await canUseGitWithoutMacInstallerPrompt())) return null;
    // Ignore inherited Git redirections, repository overrides and injected configuration.
    const inherited = Object.fromEntries(
      Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith('GIT_'))
    );
    const env = {
      ...createManagedGitEnv(inherited, { gitCommand: true }),
      // Git also maps this null path on Windows; Node's Win32 device path is invalid here.
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_OPTIONAL_LOCKS: '0',
      GIT_NO_LAZY_FETCH: '1',
      GIT_NO_REPLACE_OBJECTS: '1',
      GIT_TERMINAL_PROMPT: '0',
    };
    const git = async (args: readonly string[]) => {
      signal.throwIfAborted();
      const result = await exec(
        executable,
        [
          '-c',
          'core.fsmonitor=false',
          '-c',
          'core.untrackedCache=false',
          '-c',
          'status.submoduleSummary=false',
          ...args,
        ],
        {
          cwd,
          env,
          signal,
          timeout: 4_000,
          maxBuffer: 1024 * 1024,
          windowsHide: true,
          encoding: 'utf8',
        }
      );
      return result.stdout;
    };
    const validateRepository = async () => {
      const top = await realpath((await git(['rev-parse', '--show-toplevel'])).trimEnd());
      if (path.relative(cwd, top) !== '') return false;
      const remote = parseGitHubRemote(
        (await git(['config', '--get-all', 'remote.origin.url'])).trim()
      );
      return remote !== null && sameRepository(remote, repository);
    };
    if (!(await validateRepository())) return null;
    // Status can invoke a configured clean/process filter. A read-only monitor must
    // not execute it or silently report a modified interpretation of those files.
    const configNames = (await git(['config', '--null', '--name-only', '--list'])).split('\0');
    if (configNames.some((name) => /^filter\..*\.(?:clean|process)$/i.test(name))) return null;
    const observation = parseStatus(
      await git([
        'status',
        '--porcelain=v2',
        '--branch',
        '-z',
        '--untracked-files=all',
        '--ignore-submodules=all',
      ])
    );
    if (!observation) return null;
    let upstream: RepositoryBoardWorktreeObservation['upstream'] = null;
    if (observation.upstream === `origin/${observation.branch}` && observation.ahead !== null) {
      try {
        const ref = (await git(['rev-parse', '--symbolic-full-name', '@{upstream}'])).trim();
        const sha = (await git(['rev-parse', '--verify', '@{upstream}'])).trim();
        if (!validSha(sha) || ref !== `refs/remotes/origin/${observation.branch}`) return null;
        const shallow = (await git(['rev-parse', '--is-shallow-repository'])).trim();
        // Recompute the count against the exact immutable object, not the mutable status header.
        const ahead = Number(
          (await git(['rev-list', '--count', `${sha}..${observation.headSha}`])).trim()
        );
        if (
          ref === `refs/remotes/origin/${observation.branch}` &&
          validSha(sha) &&
          shallow === 'false' &&
          Number.isSafeInteger(ahead) &&
          ahead >= 0
        ) {
          const after = (await git(['rev-parse', '--verify', '@{upstream}'])).trim();
          if (after === sha) upstream = { ref: observation.upstream, sha, ahead };
        }
      } catch {
        // Missing/ambiguous tracking is not evidence that nothing has been pushed.
      }
    }
    let defaultBase: RepositoryBoardWorktreeObservation['defaultBase'] = null;
    if (defaultBranch && defaultBranch.length <= 512) {
      const ref = `refs/remotes/origin/${defaultBranch}`;
      try {
        await git(['check-ref-format', ref]);
        const shallow = (await git(['rev-parse', '--is-shallow-repository'])).trim();
        if (shallow === 'false') {
          const baseSha = (await git(['rev-parse', '--verify', '--end-of-options', ref])).trim();
          if (validSha(baseSha)) {
            const behind = Number(
              (await git(['rev-list', '--count', `${observation.headSha}..${baseSha}`])).trim()
            );
            const after = (await git(['rev-parse', '--verify', '--end-of-options', ref])).trim();
            if (after === baseSha && Number.isSafeInteger(behind) && behind >= 0)
              defaultBase = { ref: `origin/${defaultBranch}`, sha: baseSha, behind };
          }
        }
      } catch {
        // No network refresh: an absent or stale tracking reference stays unknown.
      }
    }
    let conflictPreview: RepositoryBoardWorktreeObservation['conflictPreview'] = null;
    const matchingBases = expectedBases.filter((item) => item.branch === observation.branch);
    if (
      defaultBase &&
      matchingBases.length > 0 &&
      matchingBases.every((item) => item.sha.toLowerCase() === defaultBase!.sha.toLowerCase()) &&
      !configNames.some((name) =>
        /^(?:merge\.|core\.attributesfile$|extensions\.partialclone$|remote\..*\.promisor$)/i.test(
          name
        )
      )
    ) {
      const base = defaultBase;
      try {
        const commonDir = (
          await git(['rev-parse', '--path-format=absolute', '--git-common-dir'])
        ).trimEnd();
        // No merge computation is needed when the verified base is already an ancestor.
        const paths =
          base.behind === 0
            ? []
            : await previewCommittedMerge({
                executable,
                env,
                commonDir,
                baseSha: base.sha,
                headSha: observation.headSha,
                signal,
              });
        if (
          paths !== null &&
          (
            await git(['rev-parse', '--verify', '--end-of-options', `refs/remotes/${base.ref}`])
          ).trim() === base.sha
        )
          conflictPreview = { headSha: observation.headSha, baseSha: base.sha, paths };
      } catch {
        // Preview failures do not invalidate other local observations.
      }
    }
    if (!(await validateRepository())) return null;
    if (
      (await git(['rev-parse', '--verify', 'HEAD'])).trim() !== observation.headSha ||
      (await git(['symbolic-ref', '--quiet', '--short', 'HEAD'])).trimEnd() !== observation.branch
    )
      return null;
    signal.throwIfAborted();
    return {
      worktreeId: worktree.id,
      label:
        path
          .basename(cwd)
          .replace(/[\u0000-\u001f\u007f]/g, ' ')
          .slice(0, 120) || 'Worktree',
      branch: observation.branch,
      headSha: observation.headSha,
      upstream,
      defaultBase,
      conflictPreview,
      uncommitted: observation.uncommitted,
      observedAt: new Date().toISOString(),
    };
  } catch {
    return null;
  }
}
