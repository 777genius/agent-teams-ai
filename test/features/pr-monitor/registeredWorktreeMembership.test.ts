import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { ProjectScanner } from '@main/services/discovery/ProjectScanner';
import { configManager } from '@main/services/infrastructure/ConfigManager';
import { encodePath } from '@main/utils/pathDecoder';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  createLocalEvidenceFixture,
  snapshotGitFixture,
} from '../../../scripts/e2e/pr-monitor/local-evidence-fixture';
import { projectRepositories } from '../../../src/features/pr-monitor/main/adapters/output/projectRepositories';
import {
  registeredRepositoryWorktrees,
  worktreePathKey,
} from '../../../src/features/pr-monitor/main/adapters/output/registeredWorktrees';

import type { LocalEvidenceFixture } from '../../../scripts/e2e/pr-monitor/local-evidence-fixture';
import type { ProjectContext } from '../../../src/features/pr-monitor/main/adapters/output/projectRepositories';

const filesystem = vi.hoisted(() => ({ afterRealpath: (_resolved: unknown) => {} }));
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  const read = async (...args: Parameters<typeof actual.realpath>) => {
    const result = await actual.realpath(...args);
    filesystem.afterRealpath(result);
    return result;
  };
  return { ...actual, realpath: read, default: { ...actual, realpath: read } };
});
afterEach(() => {
  filesystem.afterRealpath = () => {};
  vi.restoreAllMocks();
});

async function withFixture(
  run: (input: {
    root: string;
    claude: string;
    fixture: LocalEvidenceFixture;
    scanner: ProjectScanner;
    registeredPaths: string[];
    git: (...args: string[]) => string;
  }) => Promise<void>
): Promise<void> {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'pr-monitor-membership-TEST-')));
  let scanner: ProjectScanner | undefined;
  try {
    const claude = path.join(root, 'claude');
    const fixture = await createLocalEvidenceFixture({
      root,
      project: path.join(root, 'project'),
      claude,
      userData: path.join(root, 'profile'),
    });
    const registeredPaths = [fixture.project, fixture.otherWorktree];
    vi.spyOn(configManager, 'getCustomProjectPaths').mockImplementation(() => registeredPaths);
    scanner = new ProjectScanner(path.join(claude, 'projects'), path.join(claude, 'todos'));
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], {
        cwd: fixture.project,
        env: {
          ...Object.fromEntries(
            Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith('GIT_'))
          ),
          GIT_CONFIG_GLOBAL: '/dev/null',
          GIT_CONFIG_NOSYSTEM: '1',
          GIT_TERMINAL_PROMPT: '0',
        },
        encoding: 'utf8',
        timeout: 10_000,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      }).trimEnd();
    await run({ root, claude, fixture, scanner, registeredPaths, git });
  } finally {
    await scanner?.flushSessionMetadataIndexForTesting();
    await rm(root, { recursive: true, force: true });
  }
}

describe('registered native Git worktree membership', () => {
  it('compares Windows drive case and separators while preserving distinct POSIX path case', () => {
    expect(worktreePathKey('c:/Projects/Repo', 'win32')).toBe(
      worktreePathKey('C:\\Projects\\REPO', 'win32')
    );
    expect(worktreePathKey('/projects/Repo', 'linux')).not.toBe(
      worktreePathKey('/projects/repo', 'linux')
    );
  });

  it('observes both actual Git worktrees from the production scanner singleton groups', async () => {
    const root = await realpath(
      await mkdtemp(path.join(os.tmpdir(), 'pr-monitor-membership-TEST-'))
    );
    let scanner: ProjectScanner | undefined;
    try {
      const claude = path.join(root, 'claude');
      const fixture = await createLocalEvidenceFixture({
        root,
        project: path.join(root, 'project'),
        claude,
        userData: path.join(root, 'profile'),
      });
      await mkdir(path.join(claude, 'projects'), { recursive: true });
      vi.spyOn(configManager, 'getCustomProjectPaths').mockReturnValue([
        fixture.project,
        fixture.otherWorktree,
      ]);
      scanner = new ProjectScanner(path.join(claude, 'projects'), path.join(claude, 'todos'));
      const groups = await scanner.scanWithWorktreeGrouping();
      expect(groups).toHaveLength(2);
      expect(groups.every((group) => group.identity === null && group.worktrees.length === 1)).toBe(
        true
      );
      const registered = groups.flatMap((group) => group.worktrees);
      const selected = registered.find((item) => item.path === fixture.project)!;
      const scope = {};
      const context: ProjectContext = {
        id: 'local',
        type: 'local',
        getDetailReadSource: () => scope,
        projectScanner: scanner,
      };
      const repositories = projectRepositories(() => context);
      const before = await snapshotGitFixture(fixture);
      const observed = await repositories.observeWorktrees!(
        { contextId: 'local', projectId: selected.id },
        { provider: 'github', owner: 'TEST', repo: 'fixture' },
        new AbortController().signal,
        'main',
        [{ branch: 'TEST-topic', sha: fixture.baseSha }]
      );
      expect(observed.worktrees.map((item) => item.worktreeId).sort()).toEqual(
        registered.map((item) => item.id).sort()
      );
      expect(observed.coverage).toBe('complete');
      expect(observed.worktrees[0]?.worktreeId).toBe(selected.id);
      expect(observed.worktrees.map((item) => item.branch).sort()).toEqual(['TEST-topic', 'main']);
      expect(await snapshotGitFixture(fixture)).toEqual(before);
    } finally {
      await scanner?.flushSessionMetadataIndexForTesting();
      await rm(root, { recursive: true, force: true });
    }
  });

  it('collects both worktree sessions from the actual scanner and rejects a retired scope', async () => {
    await withFixture(async ({ fixture, scanner, claude }) => {
      // Harmless source records exercise the real transcript scanner and exact cwd/branch join.
      const sessionId = randomUUID();
      const userId = randomUUID();
      const directory = path.join(claude, 'projects', encodePath(fixture.otherWorktree));
      await mkdir(directory, { recursive: true });
      const common = {
        cwd: fixture.otherWorktree,
        gitBranch: 'main',
        sessionId,
        isSidechain: false,
      };
      await writeFile(
        path.join(directory, `${sessionId}.jsonl`),
        [
          {
            ...common,
            uuid: userId,
            parentUuid: null,
            type: 'user',
            timestamp: new Date(Date.now() - 120_000).toISOString(),
            message: { role: 'user', content: 'TEST sibling worktree conversation' },
          },
          {
            ...common,
            uuid: randomUUID(),
            parentUuid: userId,
            type: 'assistant',
            timestamp: new Date(Date.now() - 60_000).toISOString(),
            message: {
              id: 'TEST-sibling-response',
              role: 'assistant',
              model: 'claude-sonnet-4-5-20250929',
              content: [{ type: 'text', text: 'TEST sibling transcript, no running process.' }],
              stop_reason: 'end_turn',
            },
          },
        ]
          .map((message) => JSON.stringify(message))
          .join('\n') + '\n'
      );
      const groups = await scanner.scanWithWorktreeGrouping();
      expect(groups).toHaveLength(2);
      expect(groups.every((group) => group.identity === null && group.worktrees.length === 1)).toBe(
        true
      );
      const registered = groups.flatMap((group) => group.worktrees);
      // Start from the linked directory as well as the main checkout in the preceding regression.
      const selected = registered.find((item) => item.path === fixture.otherWorktree)!;
      let scope = {};
      const context: ProjectContext = {
        id: 'local',
        type: 'local',
        getDetailReadSource: () => scope,
        projectScanner: scanner,
      };
      const processRead = vi.fn(async () => ({ coverage: 'complete' as const, processes: [] }));
      const repositories = projectRepositories(() => context, {
        processSource: { read: processRead },
      });
      const request = { contextId: 'local', projectId: selected.id };
      const before = await snapshotGitFixture(fixture);
      const observed = await repositories.observeWorktrees!(
        request,
        { provider: 'github', owner: 'TEST', repo: 'fixture' },
        new AbortController().signal
      );
      expect(observed.worktrees[0]?.worktreeId).toBe(selected.id);
      expect(observed.worktrees).toHaveLength(2);
      const result = await repositories.observeSessions!(
        request,
        observed.worktrees,
        new AbortController().signal
      );
      expect(result.sessions.map((item) => item.worktreeId).sort()).toEqual(
        registered.map((item) => item.id).sort()
      );
      expect(result.sessions.map((item) => item.branch).sort()).toEqual(['TEST-topic', 'main']);
      expect(result.sessionCoverage).toBe('complete');
      expect(result.processes).toEqual([]);
      expect(processRead).toHaveBeenCalledOnce();
      const list = scanner.listSessionsPaginated.bind(scanner);
      vi.spyOn(scanner, 'listSessionsPaginated').mockImplementationOnce(async (...args) => {
        const page = await list(...args);
        scope = {};
        return page;
      });
      expect(
        await repositories.observeSessions!(
          request,
          observed.worktrees,
          new AbortController().signal
        )
      ).toEqual({
        sessions: [],
        processes: [],
        sessionCoverage: 'unavailable',
        processCoverage: 'unavailable',
      });
      expect(processRead).toHaveBeenCalledOnce();
      expect(await snapshotGitFixture(fixture)).toEqual(before);
    });
  });

  it('excludes an unregistered worktree, a registered subdirectory and a same-remote independent clone', async () => {
    await withFixture(async ({ root, fixture, scanner, registeredPaths, git }) => {
      const unregistered = path.join(root, 'unregistered');
      const clone = path.join(root, 'clone');
      const subdirectory = path.join(fixture.project, 'subdirectory');
      git('worktree', 'add', '-b', 'TEST-unregistered', unregistered);
      git('clone', '--no-hardlinks', fixture.project, clone);
      git('-C', clone, 'remote', 'set-url', 'origin', 'https://github.com/TEST/fixture.git');
      await mkdir(subdirectory);
      registeredPaths.push(clone, subdirectory);
      const groups = await scanner.scanWithWorktreeGrouping();
      const registered = groups.flatMap((group) => group.worktrees);
      expect(registered.map((item) => item.path)).toEqual(
        expect.arrayContaining([clone, subdirectory])
      );
      const selected = registered.find((item) => item.path === fixture.project)!;
      const before = await snapshotGitFixture(fixture);
      const result = await registeredRepositoryWorktrees(
        groups,
        selected.id,
        new AbortController().signal
      );
      expect(result?.coverage).toBe('complete');
      expect(result?.worktrees.map((item) => item.path).sort()).toEqual(
        [fixture.project, fixture.otherWorktree].sort()
      );
      expect(await snapshotGitFixture(fixture)).toEqual(before);
    });
  });

  it('canonicalizes registered aliases and retains the selected ID without duplicate observations', async () => {
    await withFixture(async ({ root, fixture, scanner, registeredPaths }) => {
      const alias = path.join(root, 'linked-alias');
      await symlink(
        fixture.otherWorktree,
        alias,
        process.platform === 'win32' ? 'junction' : 'dir'
      );
      registeredPaths.push(alias);
      const groups = await scanner.scanWithWorktreeGrouping();
      const selected = groups
        .flatMap((group) => group.worktrees)
        .find((item) => item.path === alias)!;
      const result = await registeredRepositoryWorktrees(
        groups,
        selected.id,
        new AbortController().signal
      );
      expect(result?.coverage).toBe('complete');
      expect(result?.worktrees).toHaveLength(2);
      expect(result?.worktrees[0]).toMatchObject({ id: selected.id, path: fixture.otherWorktree });
      expect(new Set(result?.worktrees.map((item) => item.path)).size).toBe(2);
    });
  });

  it('bounds actual Git membership at twenty and retains a selected worktree outside the first twenty registrations', async () => {
    await withFixture(async ({ root, scanner, registeredPaths, git }) => {
      for (let index = 0; index < 19; index++) {
        const directory = path.join(root, `extra-${index}`);
        git('worktree', 'add', '-b', `TEST-extra-${index}`, directory);
        registeredPaths.push(directory);
      }
      const groups = await scanner.scanWithWorktreeGrouping();
      const registered = groups.flatMap((group) => group.worktrees);
      expect(registered).toHaveLength(21);
      const selected = registered.find((item) => item.path === registeredPaths.at(-1))!;
      const result = await registeredRepositoryWorktrees(
        groups,
        selected.id,
        new AbortController().signal
      );
      expect(result?.coverage).toBe('partial');
      expect(result?.worktrees).toHaveLength(20);
      expect(result?.worktrees[0]?.id).toBe(selected.id);
    });
  });

  it('rejects absent or ambiguous selected registrations and cancelled reads', async () => {
    await withFixture(async ({ fixture, scanner }) => {
      const groups = await scanner.scanWithWorktreeGrouping();
      const selected = groups
        .flatMap((group) => group.worktrees)
        .find((item) => item.path === fixture.project)!;
      const signal = new AbortController().signal;
      expect(await registeredRepositoryWorktrees(groups, 'TEST-not-registered', signal)).toBeNull();
      const duplicate = groups.find((group) => group.worktrees.includes(selected))!;
      expect(
        await registeredRepositoryWorktrees([...groups, duplicate], selected.id, signal)
      ).toBeNull();
      const cancelled = new AbortController();
      cancelled.abort();
      expect(await registeredRepositoryWorktrees(groups, selected.id, cancelled.signal)).toBeNull();
    });
  });

  it('rejects the whole result if the selected linked worktree loses its common directory during validation', async () => {
    await withFixture(async ({ fixture, scanner }) => {
      const groups = await scanner.scanWithWorktreeGrouping();
      const selected = groups
        .flatMap((group) => group.worktrees)
        .find((item) => item.path === fixture.otherWorktree)!;
      const common = await realpath(path.join(fixture.project, '.git'));
      let commonReads = 0;
      // Keep the actual Git/scanner path; only fail the selected candidate's filesystem
      // revalidation, as when its repository disappears during the read.
      filesystem.afterRealpath = (value) => {
        if (value === common && ++commonReads === 2)
          throw new Error('TEST common directory retired');
      };
      const result = await registeredRepositoryWorktrees(
        groups,
        selected.id,
        new AbortController().signal
      );
      expect(commonReads).toBeGreaterThanOrEqual(2);
      expect(result).toBeNull();
    });
  });
});
