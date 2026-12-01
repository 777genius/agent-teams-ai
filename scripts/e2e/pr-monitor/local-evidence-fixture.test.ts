import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';

import { createLocalEvidenceFixture, detachOtherWorktreeAndRemoveUpstream, snapshotGitFixture, startOwnedCommand, stopOwnedCommand } from './local-evidence-fixture.ts';

const exec = promisify(execFile);

test('native board fixture has real divergent worktrees and a separately owned idle command', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'pr-monitor-fixture-TEST-'));
  let command: Awaited<ReturnType<typeof startOwnedCommand>> | undefined;
  try {
    const fixture = await createLocalEvidenceFixture({ root, project: path.join(root, 'topic'), claude: path.join(root, 'claude'), userData: path.join(root, 'profile') });
    const git = async (...args: string[]) => (await exec('git', args, { cwd: fixture.project, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } })).stdout.trimEnd();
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
    assert.deepEqual(await snapshotGitFixture(fixture), before, 'Test command changed Git evidence');
    await detachOtherWorktreeAndRemoveUpstream(fixture);
    await assert.rejects(() => git('rev-parse', '@{upstream}'));
    await assert.rejects(() => exec('git', ['symbolic-ref', '--quiet', 'HEAD'], { cwd: fixture.otherWorktree }));
    const transcript = await readFile(fixture.sessionPath, 'utf8');
    assert.match(transcript, /"stop_reason":"end_turn"/);
    assert.match(transcript, /TEST idle transcript/);
  } finally {
    if (command) await stopOwnedCommand(command);
    await rm(root, { recursive: true, force: true });
  }
});
