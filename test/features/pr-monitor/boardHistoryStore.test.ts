import { existsSync, readdirSync } from 'node:fs';
import {
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  symlink,
  truncate,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  GITHUB_HISTORY_MAX_AGE_MS,
  GITHUB_HISTORY_MAX_BYTES,
  GITHUB_HISTORY_MAX_POLICY_KEY_LENGTH,
} from '@pr-monitor/github';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createBoardHistoryFactory } from '../../../src/features/pr-monitor/main/infrastructure/boardHistoryStore';

import {
  historyAccount,
  historyCheckpoint,
  historyRequest,
  historyScope,
  historyTime,
} from './boardHistoryFixtures';

import type { BoardHistorySession } from '../../../src/features/pr-monitor/core/application/projectMonitor';

let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'TEST-board-history-'));
});
afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

const access = () => ({ signal: new AbortController().signal, current: () => true });
const create = (factory = createBoardHistoryFactory(directory, () => historyTime)) =>
  factory(historyRequest, historyAccount, historyScope.repositoryId, access());

async function save(session: BoardHistorySession, id = 90) {
  const read = access();
  await session.reader.stage(historyScope, historyCheckpoint(id), read.signal);
  expect(await session.commit(read)).toBe(true);
}

async function files() {
  const scopes = await readdir(directory);
  return (
    await Promise.all(
      scopes.map(async (scope) =>
        (await readdir(join(directory, scope))).map((file) => join(directory, scope, file))
      )
    )
  ).flat();
}

describe('scoped atomic board history', () => {
  it('accepts every configured job name in a long escaped source-policy identity', async () => {
    const session = create();
    const jobNames = Array.from(
      { length: 25 },
      (_, index) => `${String(index).padStart(2, '0')}${'\ud800'.repeat(510)}`
    );
    const scope = {
      ...historyScope,
      policyKey: JSON.stringify([
        1,
        'main',
        true,
        true,
        { deployment: { workflowId: 1, jobNames } },
        3,
        4,
        2,
      ]),
    };
    expect(scope.policyKey.length).toBeGreaterThan(16_384);
    expect(scope.policyKey.length).toBeLessThanOrEqual(GITHUB_HISTORY_MAX_POLICY_KEY_LENGTH);
    const read = access();
    const checkpoint = { ...historyCheckpoint(), ...scope };
    await session.reader.stage(scope, checkpoint, read.signal);
    expect(await session.commit(read)).toBe(true);
    expect(await session.reader.load(scope, access().signal)).toEqual(checkpoint);
  });

  it('stages privately and writes only canonical history at the matching publication fence', async () => {
    const session = create();
    const read = access();
    const checkpoint = historyCheckpoint();
    await session.reader.stage(historyScope, checkpoint, read.signal);
    expect(await readdir(directory)).toEqual([]);
    expect(await session.commit(access())).toBe(true);
    expect(await readdir(directory)).toEqual([]);
    expect(await session.commit(read)).toBe(true);
    const [file] = await files();
    expect(file).toBeDefined();
    expect(file).toMatch(/[a-f0-9]{64}[/\\][a-f0-9]{64}\.json$/);
    expect(JSON.parse(await readFile(file!, 'utf8'))).toEqual(checkpoint);
    expect(await session.reader.load(historyScope, access().signal)).toEqual(checkpoint);
    if (process.platform !== 'win32') {
      expect((await stat(file!)).mode & 0o777).toBe(0o600);
      expect((await stat(join(directory, (await readdir(directory))[0]!))).mode & 0o777).toBe(
        0o700
      );
    }
    await expect(
      session.reader.stage(
        historyScope,
        { ...checkpoint, rawTranscript: 'TEST-private-text', accessToken: 'TEST-secret' },
        access().signal
      )
    ).rejects.toThrow('Invalid historical evidence');
    expect(await readFile(file!, 'utf8')).not.toMatch(
      /TEST-private-text|TEST-secret|rawTranscript/
    );
  });

  it('isolates project, context, durable account, repository and source policy', async () => {
    const factory = createBoardHistoryFactory(directory, () => historyTime);
    const original = create(factory);
    await save(original);
    for (const [request, account, repositoryId] of [
      [{ ...historyRequest, projectId: 'TEST-other' }, historyAccount, historyScope.repositoryId],
      [{ ...historyRequest, contextId: 'TEST-other' }, historyAccount, historyScope.repositoryId],
      [historyRequest, { ...historyAccount, accountId: 'TEST-other' }, historyScope.repositoryId],
      [historyRequest, { ...historyAccount, kind: 'device' as const }, historyScope.repositoryId],
      [historyRequest, historyAccount, 'TEST-other-repository'],
    ] as const) {
      const other = factory(request, account, repositoryId, access());
      expect(
        await other.reader.load({ ...historyScope, repositoryId }, access().signal)
      ).toBeNull();
    }
    expect(
      await original.reader.load(
        { ...historyScope, policyKey: 'TEST-other-policy' },
        access().signal
      )
    ).toBeNull();
    await expect(
      original.reader.load({ ...historyScope, repositoryId: 'TEST-foreign' }, access().signal)
    ).rejects.toThrow('scope');
  });

  it('keeps optional legacy observation fields absent for stale-only producer restoration', async () => {
    const session = create();
    await save(session);
    const [file] = await files();
    const checkpoint = historyCheckpoint();
    const { observedAt: _observedAt, ...terminal } = checkpoint.terminal[0]!;
    const { pending: _pending, ...legacy } = checkpoint;
    await writeFile(file!, JSON.stringify({ ...legacy, terminal: [terminal] }));
    const restored = await session.reader.load(historyScope, access().signal);
    expect(restored).toEqual({ ...legacy, terminal: [terminal], pending: [] });
    expect(restored).not.toHaveProperty('terminal.0.observedAt');
    expect(restored).toHaveProperty(
      'terminal.0.run.jobs.0.completedAt',
      terminal.run.jobs[0]!.completedAt
    );
  });

  it('rejects corrupt, foreign, future, expired, oversized and nonregular disk state', async () => {
    let now = historyTime;
    const session = create(createBoardHistoryFactory(directory, () => now));
    await save(session);
    const [file] = await files();
    for (const value of [
      '{ broken',
      JSON.stringify({ ...historyCheckpoint(), version: 2 }),
      JSON.stringify({ ...historyCheckpoint(), repositoryId: 'TEST-foreign' }),
      JSON.stringify(historyCheckpoint(90, 1_000)),
      JSON.stringify({ ...historyCheckpoint(), rawResponse: { private: 'TEST-secret' } }),
    ]) {
      await writeFile(file!, value);
      await expect(session.reader.load(historyScope, access().signal)).rejects.toThrow(
        'Stored historical evidence is unavailable.'
      );
    }
    await writeFile(file!, JSON.stringify(historyCheckpoint()));
    await truncate(file!, GITHUB_HISTORY_MAX_BYTES + 1);
    await expect(session.reader.load(historyScope, access().signal)).rejects.toThrow(
      'Stored historical evidence is unavailable.'
    );
    await writeFile(file!, JSON.stringify(historyCheckpoint()));
    now += GITHUB_HISTORY_MAX_AGE_MS + 1;
    await expect(session.reader.load(historyScope, access().signal)).rejects.toThrow(
      'Stored historical evidence is unavailable.'
    );
    if (process.platform !== 'win32') {
      const target = join(directory, 'foreign.json');
      await writeFile(target, JSON.stringify(historyCheckpoint()));
      await rm(file!);
      await symlink(target, file!);
      await expect(session.reader.load(historyScope, access().signal)).rejects.toThrow('read');
      expect(await readFile(target, 'utf8')).toContain('TEST-repository');
    }
  });

  it('rechecks authority after awaited disk work and immediately before the real atomic rename', async () => {
    let refuseTemporary = false;
    const lease = {
      signal: new AbortController().signal,
      current: () =>
        !refuseTemporary ||
        !readdirSync(directory, { recursive: true }).some((entry) =>
          String(entry).includes('.tmp.')
        ),
    };
    const session = createBoardHistoryFactory(directory, () => historyTime)(
      historyRequest,
      historyAccount,
      historyScope.repositoryId,
      lease
    );
    await save(session);
    const [file] = await files();
    const previous = await readFile(file!, 'utf8');
    const next = access();
    await session.reader.stage(historyScope, historyCheckpoint(91), next.signal);
    refuseTemporary = true;
    expect(await session.commit(next)).toBe(false);
    expect(await readFile(file!, 'utf8')).toBe(previous);
    expect(await files()).toEqual([file]);
    refuseTemporary = false;
    const controller = new AbortController();
    const loading = session.reader.load(historyScope, controller.signal);
    await Promise.resolve();
    controller.abort();
    await expect(loading).rejects.toThrow('retired');
  });

  it('rejects retired staged generations and lets only the newer same-policy candidate commit', async () => {
    const session = create();
    const older = access();
    const newer = access();
    await session.reader.stage(historyScope, historyCheckpoint(90), older.signal);
    await session.reader.stage(historyScope, historyCheckpoint(91), newer.signal);
    expect(await session.commit(newer)).toBe(true);
    expect(await session.commit(older)).toBe(true);
    expect(await session.reader.load(historyScope, access().signal)).toHaveProperty(
      'terminal.0.run.id',
      91
    );
    const retiredRead = access();
    await session.reader.stage(historyScope, historyCheckpoint(92), retiredRead.signal);
    session.invalidate();
    expect(await session.commit(retiredRead)).toBe(true);
    expect(await session.reader.load(historyScope, access().signal)).toHaveProperty(
      'terminal.0.run.id',
      91
    );
  });

  it('purges unread prior state before a successor write and ignores late old-owner deletion', async () => {
    const factory = createBoardHistoryFactory(directory, () => historyTime);
    const first = create(factory);
    await save(first);
    const unread = create(factory);
    const removing = unread.forget();
    const successor = create(factory);
    expect(await successor.reader.load(historyScope, access().signal)).toBeNull();
    await save(successor, 91);
    await removing;
    await first.forget();
    await unread.forget();
    expect(await successor.reader.load(historyScope, access().signal)).toHaveProperty(
      'terminal.0.run.id',
      91
    );
    await successor.forget();
    expect(await readdir(directory)).toEqual([]);
  });

  it('bounds retained policy files without writing arbitrary provider fields or paths', async () => {
    const session = create();
    for (let index = 0; index < 10; index++) {
      const read = access();
      const scope = { ...historyScope, policyKey: `TEST-policy-${index}` };
      await session.reader.stage(scope, { ...historyCheckpoint(), ...scope }, read.signal);
      expect(await session.commit(read)).toBe(true);
    }
    expect(await files()).toHaveLength(8);
    await expect(
      session.reader.load({ ...historyScope, policyKey: '\u0000foreign' }, access().signal)
    ).rejects.toThrow('scope');
    expect(existsSync(join(directory, 'foreign'))).toBe(false);
  });

  it('globally revokes queued old reads and writes before a successor can restore or save', async () => {
    const factory = createBoardHistoryFactory(directory, () => historyTime);
    const first = create(factory);
    await save(first);
    const previous = access();
    await first.reader.stage(historyScope, historyCheckpoint(92), previous.signal);
    const loading = first.reader
      .load(historyScope, access().signal)
      .catch((error: unknown) => error);
    const writing = first.commit(previous);
    const removing = factory.forgetAll();
    const successor = create(factory);
    expect(await successor.reader.load(historyScope, access().signal)).toBeNull();
    expect(await loading).toEqual(new Error('Historical evidence scope retired.'));
    expect(await writing).toBe(false);
    await removing;
    await save(successor, 91);
    await first.forget();
    expect(await successor.reader.load(historyScope, access().signal)).toHaveProperty(
      'terminal.0.run.id',
      91
    );
  });
});
