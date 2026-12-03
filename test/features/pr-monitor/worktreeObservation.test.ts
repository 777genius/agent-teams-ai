import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { gitIdentityResolver } from '@main/services/parsing/GitIdentityResolver';

import { observeRegisteredWorktree } from '../../../src/features/pr-monitor/main/adapters/output/worktreeObservation';

const repository = { provider: 'github' as const, owner: 'example', repo: 'project' };
let cwd: string;
let upstream: string;
const git = (...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true }).trimEnd();
const observe = (signal = new AbortController().signal, root = cwd) =>
  observeRegisteredWorktree({ id: 'TEST-project', path: root }, repository, signal);

beforeEach(async () => {
  cwd = await mkdtemp(path.join(tmpdir(), 'pr-monitor-worktree-'));
  git('init', '-b', 'topic');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'commit.gpgsign', 'false');
  await writeFile(path.join(cwd, 'tracked.txt'), 'initial');
  git('add', 'tracked.txt');
  git('commit', '-m', 'initial');
  upstream = git('rev-parse', 'HEAD');
  git('remote', 'add', 'origin', 'https://github.com/example/project.git');
  git('update-ref', 'refs/remotes/origin/topic', upstream);
  git('branch', '--set-upstream-to=origin/topic');
});
afterEach(async () => { await rm(cwd, { recursive: true, force: true }); });

describe('native read-only worktree evidence', () => {
  it('reads the registered repository without inherited Git configuration or redirections', async () => {
    const foreignConfig = path.join(cwd, '.git', 'ambient-config');
    await writeFile(foreignConfig, '[remote "origin"]\nurl = https://github.com/other/project.git\n');
    const index = await readFile(path.join(cwd, '.git', 'index'));
    const refs = git('show-ref');
    try {
      vi.stubEnv('GIT_CONFIG_GLOBAL', foreignConfig);
      vi.stubEnv('GIT_DIR', path.join(cwd, 'missing-repository'));
      vi.stubEnv('GIT_WORK_TREE', path.join(cwd, 'missing-worktree'));
      vi.stubEnv('GIT_CONFIG_COUNT', '1');
      vi.stubEnv('GIT_CONFIG_KEY_0', 'remote.origin.url');
      vi.stubEnv('GIT_CONFIG_VALUE_0', 'https://github.com/other/project.git');
      expect(await observe()).toMatchObject({
        worktreeId: 'TEST-project',
        branch: 'topic',
        headSha: upstream,
        uncommitted: 0,
        upstream: { ref: 'origin/topic', sha: upstream, ahead: 0 },
      });
    } finally {
      vi.unstubAllEnvs();
    }
    expect(await readFile(path.join(cwd, '.git', 'index'))).toEqual(index);
    expect(git('show-ref')).toBe(refs);
  });
  it('counts tracked/untracked files and verified ahead commits without writing index or refs', async () => {
    await writeFile(path.join(cwd, 'second.txt'), 'second');
    git('add', 'second.txt');
    git('commit', '-m', 'ahead');
    await writeFile(path.join(cwd, 'tracked.txt'), 'modified');
    await writeFile(path.join(cwd, 'new file.txt'), 'untracked');
    const before = await readFile(path.join(cwd, '.git', 'index'));
    const refs = git('show-ref');
    const head = git('rev-parse', 'HEAD');
    const result = await observe();
    expect(result).toMatchObject({
      worktreeId: 'TEST-project', branch: 'topic', headSha: head, uncommitted: 2,
      upstream: { ref: 'origin/topic', sha: upstream, ahead: 1 },
    });
    expect(JSON.stringify(result)).not.toContain('tracked.txt');
    expect(await readFile(path.join(cwd, '.git', 'index'))).toEqual(before);
    expect(git('show-ref')).toBe(refs);
    expect(git('rev-parse', 'HEAD')).toBe(head);
    expect(await readFile(path.join(cwd, 'tracked.txt'), 'utf8')).toBe('modified');
  });
  it('resolves a real linked worktree to its common repository without dropping its absolute root', async () => {
    const parent = await mkdtemp(path.join(tmpdir(), 'pr-monitor-linked-'));
    const linked = path.join(parent, 'linked');
    try {
      git('worktree', 'add', '-b', 'linked-topic', linked);
      const identity = await gitIdentityResolver.resolveIdentity(linked, { forceRefresh: true });
      const main = await gitIdentityResolver.resolveIdentity(cwd, { forceRefresh: true });
      expect(identity?.remoteUrl).toBe('https://github.com/example/project.git');
      expect(identity?.mainGitDir).toBe(main?.mainGitDir);
      expect(await gitIdentityResolver.getBranch(linked, { forceRefresh: true })).toBe('linked-topic');
      expect(await observe(undefined, linked)).toMatchObject({ branch: 'linked-topic', uncommitted: 0 });
    } finally {
      git('worktree', 'remove', '--force', linked);
      await rm(parent, { recursive: true, force: true });
    }
  });
  it('counts a staged rename once even with an untracked file', async () => {
    git('mv', 'tracked.txt', 'renamed.txt');
    await writeFile(path.join(cwd, 'new.txt'), 'untracked');
    expect(await observe()).toMatchObject({ uncommitted: 2 });
  });
  it('counts default-branch distance without fetching or changing index or refs', async () => {
    git('checkout', '-b', 'main');
    await writeFile(path.join(cwd, 'base.txt'), 'base-only');
    git('add', 'base.txt');
    git('commit', '-m', 'base advances');
    const baseSha = git('rev-parse', 'HEAD');
    git('update-ref', 'refs/remotes/origin/main', baseSha);
    git('checkout', 'topic');
    const before = await readFile(path.join(cwd, '.git', 'index'));
    const refs = git('show-ref');
    const result = await observeRegisteredWorktree({ id: 'TEST-project', path: cwd }, repository, new AbortController().signal, 'main');
    expect(result?.defaultBase).toEqual({ ref: 'origin/main', sha: baseSha, behind: 1 });
    expect(await readFile(path.join(cwd, '.git', 'index'))).toEqual(before);
    expect(git('show-ref')).toBe(refs);
    const missing = await observeRegisteredWorktree({ id: 'TEST-project', path: cwd }, repository, new AbortController().signal, 'missing');
    expect(missing?.defaultBase).toBeNull();
  });
  it('previews committed conflicts without changing source objects, index or refs', async () => {
    git('checkout', '-b', 'main');
    await writeFile(path.join(cwd, 'tracked.txt'), 'main change\n');
    git('commit', '-am', 'main advances');
    const baseSha = git('rev-parse', 'HEAD');
    git('update-ref', 'refs/remotes/origin/main', baseSha);
    git('checkout', 'topic');
    await writeFile(path.join(cwd, 'tracked.txt'), 'topic change\n');
    git('commit', '-am', 'topic advances');
    const headSha = git('rev-parse', 'HEAD');
    await writeFile(path.join(cwd, 'untracked.txt'), 'untouched');
    const readObjects = async () => {
      const root = path.join(cwd, '.git', 'objects');
      const names = (await readdir(root, { recursive: true, withFileTypes: true }))
        .filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name)).sort();
      return Promise.all(names.map(async (name) => [name, await readFile(name)]));
    };
    const before = await readObjects();
    const index = await readFile(path.join(cwd, '.git', 'index'));
    const refs = git('show-ref');
    const request = { id: 'TEST-project', path: cwd };
    const expected = [{ branch: 'topic', sha: baseSha }];
    const result = await observeRegisteredWorktree(request, repository, new AbortController().signal, 'main', expected);
    expect(result?.conflictPreview).toEqual({ headSha, baseSha, paths: ['tracked.txt'] });
    expect(await readObjects()).toEqual(before);
    expect(await readFile(path.join(cwd, '.git', 'index'))).toEqual(index);
    expect(git('show-ref')).toBe(refs);
    expect(await readFile(path.join(cwd, 'untracked.txt'), 'utf8')).toBe('untouched');
    const stale = await observeRegisteredWorktree(request, repository, new AbortController().signal, 'main', [{ branch: 'topic', sha: 'f'.repeat(40) }]);
    expect(stale?.conflictPreview).toBeNull();
  });
  it('honors committed union merge attributes in the isolated preview', async () => {
    await writeFile(path.join(cwd, '.gitattributes'), '*.txt merge=union\n');
    git('add', '.gitattributes');
    git('commit', '-m', 'attributes');
    git('checkout', '-b', 'main');
    await writeFile(path.join(cwd, 'tracked.txt'), 'base update\n');
    git('commit', '-am', 'main advances');
    const baseSha = git('rev-parse', 'HEAD');
    git('update-ref', 'refs/remotes/origin/main', baseSha);
    git('checkout', 'topic');
    await writeFile(path.join(cwd, 'tracked.txt'), 'topic update\n');
    git('commit', '-am', 'topic advances');
    const result = await observeRegisteredWorktree(
      { id: 'TEST-project', path: cwd }, repository, new AbortController().signal,
      'main', [{ branch: 'topic', sha: baseSha }]
    );
    expect(result?.conflictPreview).toEqual({
      headSha: git('rev-parse', 'HEAD'), baseSha, paths: [],
    });
  });
  it('reports absent upstream as unknown, not zero commits', async () => {
    git('branch', '--unset-upstream');
    expect(await observe()).toMatchObject({ upstream: null, uncommitted: 0 });
  });
  it('rejects changed origin, nested paths, detached head, and aborted requests', async () => {
    await mkdir(path.join(cwd, 'nested'));
    expect(await observe(undefined, path.join(cwd, 'nested'))).toBeNull();
    expect(await observe(AbortSignal.abort())).toBeNull();
    git('remote', 'set-url', 'origin', 'https://github.com/other/project.git');
    expect(await observe()).toBeNull();
    git('remote', 'set-url', 'origin', 'https://github.com/example/project.git');
    git('checkout', '--detach');
    expect(await observe()).toBeNull();
  });
  it('declines a worktree whose local configuration could execute a clean filter', async () => {
    git('config', 'filter.test.clean', 'test-filter-not-executed');
    expect(await observe()).toBeNull();
  });
});
