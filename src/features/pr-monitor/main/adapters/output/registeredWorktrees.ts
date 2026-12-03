import { execFile } from 'node:child_process';
import { realpath } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

import { canUseGitWithoutMacInstallerPrompt } from '@main/utils/gitAvailability';
import { createManagedGitEnv, getManagedGitExecutable } from '@main/utils/managedGit';

import type { RepositoryGroup, Worktree } from '@main/types';

const exec = promisify(execFile);
const MAX_WORKTREES = 20;

/** Git for Windows can report a different drive/path case and separator spelling. */
export function worktreePathKey(value: string, platform = process.platform): string {
  return platform === 'win32'
    ? path.win32.normalize(value).toLowerCase()
    : path.posix.normalize(value);
}

/** Scanner groups describe registered projects, not necessarily Git repository membership. */
export async function registeredRepositoryWorktrees(
  groups: readonly RepositoryGroup[],
  projectId: string,
  parentSignal: AbortSignal
): Promise<{ worktrees: Worktree[]; coverage: 'complete' | 'partial' } | null> {
  const signal = AbortSignal.any([parentSignal, AbortSignal.timeout(12_000)]);
  const registered = groups.flatMap((group) => group.worktrees);
  const idCounts = new Map<string, number>();
  for (const item of registered) idCounts.set(item.id, (idCounts.get(item.id) ?? 0) + 1);
  const selected = registered.filter((item) => item.id === projectId);
  if (selected.length !== 1 || !path.isAbsolute(selected[0].path)) return null;
  try {
    signal.throwIfAborted();
    const cwd = await realpath(selected[0].path);
    const executable = getManagedGitExecutable();
    if (executable === 'git' && !(await canUseGitWithoutMacInstallerPrompt())) return null;
    const inherited = Object.fromEntries(
      Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith('GIT_'))
    );
    const env = {
      ...createManagedGitEnv(inherited, { gitCommand: true }),
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_OPTIONAL_LOCKS: '0',
      GIT_NO_LAZY_FETCH: '1',
      GIT_NO_REPLACE_OBJECTS: '1',
      GIT_TERMINAL_PROMPT: '0',
    };
    const git = async (args: string[], directory = cwd) => {
      signal.throwIfAborted();
      const result = await exec(executable, args, {
        cwd: directory,
        env,
        signal,
        timeout: 4_000,
        maxBuffer: 1024 * 1024,
        windowsHide: true,
        encoding: 'utf8',
      });
      return result.stdout;
    };
    if ((await realpath((await git(['rev-parse', '--show-toplevel'])).trimEnd())) !== cwd)
      return null;
    const common = await realpath(
      (await git(['rev-parse', '--path-format=absolute', '--git-common-dir'])).trimEnd()
    );
    const listed = new Set(
      (await git(['worktree', 'list', '--porcelain', '-z']))
        .split('\0')
        .filter((field) => field.startsWith('worktree '))
        .map((field) => field.slice(9))
        .filter((directory) => path.isAbsolute(directory))
        .map((directory) => worktreePathKey(directory))
    );
    const candidates = new Map<string, Worktree>();
    let partial = false;
    const ordered = [selected[0], ...registered.filter((item) => item.id !== projectId)];
    // Only canonicalize explicitly registered paths. Never enumerate another project directory.
    for (let offset = 0; offset < ordered.length; offset += 16) {
      signal.throwIfAborted();
      const roots = await Promise.all(
        ordered.slice(offset, offset + 16).map(async (item) => ({
          item,
          root: path.isAbsolute(item.path) ? await realpath(item.path).catch(() => null) : null,
        }))
      );
      for (const { item, root } of roots) {
        if (!root || !listed.has(worktreePathKey(root)) || candidates.has(root)) continue;
        if (idCounts.get(item.id) !== 1) {
          partial = true;
          continue;
        }
        candidates.set(root, { ...item, path: root });
      }
    }
    if (candidates.get(cwd)?.id !== projectId) return null;
    partial ||= candidates.size > MAX_WORKTREES;
    const worktrees: Worktree[] = [];
    for (const item of [...candidates.values()].slice(0, MAX_WORKTREES)) {
      signal.throwIfAborted();
      // The path must still belong to this common Git directory, including same-remote clones.
      const currentCommon = await git(
        ['rev-parse', '--path-format=absolute', '--git-common-dir'],
        item.path
      )
        .then((value) => realpath(value.trimEnd()))
        .catch(() => null);
      if (currentCommon === common) worktrees.push(item);
      else partial = true;
    }
    signal.throwIfAborted();
    if (
      worktrees[0]?.id !== projectId ||
      (await realpath(selected[0].path)) !== cwd ||
      (await realpath(
        (await git(['rev-parse', '--path-format=absolute', '--git-common-dir'])).trimEnd()
      )) !== common
    )
      return null;
    signal.throwIfAborted();
    return { worktrees, coverage: partial ? 'partial' : 'complete' };
  } catch {
    return null;
  }
}
