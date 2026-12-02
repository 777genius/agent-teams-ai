import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

import {
  createLocalEvidenceFixture,
  detachOtherWorktreeAndRemoveUpstream,
  snapshotGitFixture,
  startOwnedCommand,
  stopOwnedCommand,
} from './local-evidence-fixture.ts';

const exec = promisify(execFile);

test('every stopped native team fixture passes the production IPC identifier validator', async () => {
  const mainRoot = new URL('../../../src/main/', import.meta.url);
  const hook = registerHooks({
    resolve(specifier, context, next) {
      if (context.parentURL?.startsWith(mainRoot.href)) {
        if (specifier.startsWith('@main/'))
          return next(new URL(specifier.slice(6) + '.ts', mainRoot).href, context);
        if (specifier.startsWith('.') && path.extname(specifier) === '')
          return next(new URL(specifier + '.ts', context.parentURL).href, context);
      }
      return next(specifier, context);
    },
  });
  let module: { validateTeamName(value: string): { valid: boolean; error?: string } };
  try {
    module = await import(new URL('services/team/TeamIdentifierValidation.ts', mainRoot).href);
  } finally {
    hook.deregister();
  }
  const root = await mkdtemp(path.join(os.tmpdir(), 'pr-monitor-team-TEST-'));
  try {
    for (const repository of ['fixture', 'other-fixture'] as const) {
      const ownedRoot = path.join(root, repository);
      const claude = path.join(ownedRoot, 'claude');
      const fixture = await createLocalEvidenceFixture({
        root: ownedRoot,
        project: path.join(ownedRoot, 'project'),
        claude,
        userData: path.join(ownedRoot, 'profile'),
        repository,
      });
      for (const teamName of [fixture.teamName, fixture.secondTeamName, fixture.worktreeTeamName]) {
        const result = module.validateTeamName(teamName);
        assert.equal(result.valid, true, `${teamName}: ${result.error}`);
        const config: unknown = JSON.parse(
          await readFile(path.join(claude, 'teams', teamName, 'config.json'), 'utf8')
        );
        assert(
          config && typeof config === 'object' && 'name' in config && config.name === teamName
        );
        assert(!('leadSessionId' in config), 'Stopped fixture must not acquire a runtime session');
      }
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('native board fixture has real divergent worktrees and a separately owned idle command', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pr-monitor-fixture-TEST-'));
  let command: Awaited<ReturnType<typeof startOwnedCommand>> | undefined;
  try {
    const fixture = await createLocalEvidenceFixture({
      root,
      project: path.join(root, 'topic'),
      claude: path.join(root, 'claude'),
      userData: path.join(root, 'profile'),
    });
    const git = async (...args: string[]) =>
      (
        await exec('git', args, {
          cwd: fixture.project,
          env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' },
        })
      ).stdout.trimEnd();
    assert.equal(await git('rev-parse', '@{upstream}'), fixture.headSha);
    assert.equal(await git('rev-parse', 'origin/main'), fixture.baseSha);
    assert.equal(await git('rev-list', '--count', '@{upstream}..HEAD'), '1');
    assert.equal(await git('rev-list', '--count', 'HEAD..origin/main'), '1');
    assert.match(await git('status', '--porcelain'), / M tracked\.txt/);
    assert.match(await git('status', '--porcelain'), /\?\? untracked\.txt/);
    assert.equal((await git('worktree', 'list', '--porcelain')).match(/^worktree /gm)?.length, 2);
    const before = await snapshotGitFixture(fixture);
    command = await startOwnedCommand(root, fixture.project);
    assert.equal(command.exitCode, null);
    await stopOwnedCommand(command);
    assert(command.exitCode !== null || command.signalCode !== null);
    assert.deepEqual(
      await snapshotGitFixture(fixture),
      before,
      'Test command changed Git evidence'
    );
    const hooks = path.join(fixture.project, '.git', 'hooks');
    await mkdir(hooks, { recursive: true });
    await writeFile(path.join(hooks, 'post-checkout'), '#!/bin/sh\nexit 97\n', { mode: 0o755 });
    // The fixture's per-command hook override must suppress even an installed failing hook.
    await detachOtherWorktreeAndRemoveUpstream(fixture);
    await assert.rejects(() => git('rev-parse', '@{upstream}'));
    await assert.rejects(() =>
      exec('git', ['symbolic-ref', '--quiet', 'HEAD'], { cwd: fixture.otherWorktree })
    );
    const transcript = await readFile(fixture.sessionPath, 'utf8');
    assert.match(transcript, /"stop_reason":"end_turn"/);
    assert.match(transcript, /TEST idle transcript/);
  } finally {
    if (command) await stopOwnedCommand(command);
    await rm(root, { recursive: true, force: true });
  }
});
