import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { buildInflightRows, projectRepositoryBoardToInflight } from '@pr-monitor/core';
import { describe, expect, it, vi } from 'vitest';

import { isProjectionObservation } from '../../../src/features/pr-monitor/contracts';
import { createAccuracySession } from '../../../src/features/pr-monitor/core/application/observedAccuracy';
import { createAccuracyStore } from '../../../src/features/pr-monitor/main/infrastructure/accuracyStore';

import { accuracyBoard, accuracyTime, accuracyWitness } from './observedAccuracyFixtures';

import type {
  AccuracyAccess,
  AccuracyPersistence,
} from '../../../src/features/pr-monitor/core/application/observedAccuracy';
import type { InflightEstimateLog } from '@pr-monitor/core';

const access = (): AccuracyAccess => ({
  signal: new AbortController().signal,
  current: () => true,
});
const identity = (text: string) => createHash('sha256').update(text).digest('hex');
function memoryStore() {
  const values = new Map<string, InflightEstimateLog>();
  return {
    values,
    read: vi.fn<AccuracyPersistence['read']>(async (key) => values.get(key) ?? null),
    write: vi.fn<AccuracyPersistence['write']>(async (key, log) => {
      values.set(key, structuredClone(log));
    }),
    remove: vi.fn<AccuracyPersistence['remove']>(async (key) => {
      values.delete(key);
    }),
  };
}
function session(persistence: AccuracyPersistence, now = () => accuracyTime, scope = 'TEST-scope') {
  let generation = 0;
  return createAccuracySession({
    scope,
    persistence,
    identity,
    generation: () => `TEST-${++generation}`,
    now,
  });
}

describe('observed forecast persistence', () => {
  it('purges the revoked repository history before a restarted grant has loaded a board', async () => {
    const storage = memoryStore();
    const previous = session(storage);
    const published = await previous.publish(accuracyBoard(), null, access());
    await previous.observe(accuracyWitness(published), access());
    expect(storage.values.size).toBe(1);
    previous.invalidate();
    storage.read.mockClear();
    const restarted = session(storage);
    await restarted.forget(accuracyBoard().repositoryId);
    expect(storage.read).not.toHaveBeenCalled();
    expect(storage.values.size).toBe(0);
    expect(storage.remove).toHaveBeenCalledWith(
      identity(JSON.stringify(['TEST-scope', accuracyBoard().repositoryId]))
    );
  });

  it('publishes without sampling, then recomputes only an acknowledged immutable visible generation', async () => {
    const storage = memoryStore();
    const service = session(storage);
    const source = accuracyBoard();
    const predicted = buildInflightRows(projectRepositoryBoardToInflight(source), accuracyTime)[0]!
      .forecast.segments[0]!.end;
    const published = await service.publish(source, null, access());
    expect(published.projection?.accuracy).toEqual({ checks: null, live: null });
    expect(storage.write).not.toHaveBeenCalled();
    const witness = accuracyWitness(published);
    await service.observe({ ...witness, generation: 'obsolete' }, access());
    await service.observe({ ...witness, prs: [] }, access());
    expect(storage.write).not.toHaveBeenCalled();
    Object.assign(source.pullRequests[0]!, { headSha: 'c'.repeat(40) });
    expect(published.pullRequests[0]?.headSha).toBe('a'.repeat(40));
    await service.observe(witness, access());
    const log = [...storage.values.values()][0]!;
    expect(log.open).toHaveLength(1);
    expect(log.open[0]).toMatchObject({
      predicted,
      headSha: 'a'.repeat(40),
      generation: witness.generation,
      at: accuracyTime,
    });
    expect(log.open[0]).not.toHaveProperty('prs');
    await service.observe(witness, access());
    expect(storage.write).toHaveBeenCalledTimes(1);
  });

  it('restores pending and scored observations across real atomic-store restarts without duplicate samples', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'TEST-pr-monitor-accuracy-'));
    let wall = accuracyTime;
    const now = () => wall;
    try {
      const first = session(createAccuracyStore(directory, now), now);
      const initial = await first.publish(accuracyBoard(), null, access());
      await first.observe(accuracyWitness(initial), access());
      first.invalidate();
      const restart = session(createAccuracyStore(directory, now), now);
      const repeated = await restart.publish(accuracyBoard(), null, access());
      await restart.observe(accuracyWitness(repeated), access());
      const files = await readdir(directory);
      expect(files).toHaveLength(1);
      expect(JSON.parse(await readFile(join(directory, files[0]!), 'utf8')).open).toHaveLength(1);
      wall += 60_000;
      const completed = await restart.publish(accuracyBoard(60_000, true), null, access());
      expect(completed.projection?.accuracy.checks).toMatchObject({ estimates: 1, prs: 1 });
      restart.invalidate();
      const final = session(createAccuracyStore(directory, now), now);
      expect(
        (await final.publish(accuracyBoard(60_000, true), null, access())).projection?.accuracy
      ).toEqual(completed.projection?.accuracy);
      await final.forget();
      expect(await readdir(directory)).toEqual([]);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('separates account/project/repository scopes and keeps failed writes unknown', async () => {
    const storage = memoryStore();
    const first = session(storage);
    const original = await first.publish(accuracyBoard(), null, access());
    await first.observe(accuracyWitness(original), access());
    const other = session(storage, () => accuracyTime + 60_000, 'TEST-other-account-project');
    expect(
      (await other.publish(accuracyBoard(60_000, true), null, access())).projection?.accuracy.checks
    ).toBeNull();
    const repository = { ...accuracyBoard(60_000, true), repositoryId: 'TEST-other-repository' };
    expect(
      (await first.publish(repository, null, access())).projection?.accuracy.checks
    ).toBeNull();
    const failed = memoryStore();
    failed.write.mockRejectedValue(new Error('TEST disk unavailable'));
    const failure = session(failed);
    const fresh = await failure.publish(accuracyBoard(), null, access());
    expect(await failure.observe(accuracyWitness(fresh), access())).toBeNull();
    expect(failed.values.size).toBe(0);
    expect((await failure.publish(accuracyBoard(), null, access())).projection?.accuracy).toEqual({
      checks: null,
      live: null,
    });
  });

  it('retires an in-flight acknowledgement before a source replacement can persist it', async () => {
    const storage = memoryStore();
    let complete!: () => void;
    const waiting = new Promise<void>((resolve) => {
      complete = resolve;
    });
    storage.write.mockImplementationOnce(async (key, log, current) => {
      await waiting;
      current.signal.throwIfAborted();
      if (!current.current()) throw new Error('TEST obsolete grant');
      storage.values.set(key, log);
    });
    const service = session(storage);
    const published = await service.publish(accuracyBoard(), null, access());
    const pending = service.observe(accuracyWitness(published), access());
    const rejected = expect(pending).rejects.toThrow();
    await vi.waitFor(() => expect(storage.write).toHaveBeenCalledTimes(1));
    service.invalidate();
    complete();
    await rejected;
    expect(storage.values.size).toBe(0);
    expect(await service.observe(accuracyWitness(published), access())).toBeNull();
  });

  it('reloads a committed estimate when its frame is retired before the write returns', async () => {
    const storage = memoryStore();
    let wall = accuracyTime;
    const service = session(storage, () => wall);
    const published = await service.publish(accuracyBoard(), null, access());
    storage.write.mockImplementationOnce(async (key, log) => {
      storage.values.set(key, structuredClone(log));
      // Atomic storage can commit before a refresh invalidates the awaiting frame.
      service.invalidate();
    });

    await expect(service.observe(accuracyWitness(published), access())).rejects.toThrow('retired');
    expect([...storage.values.values()][0]?.open).toHaveLength(1);
    wall += 60_000;
    const completed = await service.publish(accuracyBoard(60_000, true), null, access());
    expect(completed.projection?.accuracy.checks).toMatchObject({ estimates: 1, prs: 1 });
    expect([...storage.values.values()][0]?.open).toHaveLength(0);
    expect([...storage.values.values()][0]?.scored).toHaveLength(1);
  });

  it('rejects a grant revoked during persisted-history loading', async () => {
    const storage = memoryStore();
    let release!: () => void;
    storage.read.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      return null;
    });
    const controller = new AbortController();
    const service = session(storage);
    const pending = service.publish(accuracyBoard(), null, {
      current: () => true,
      signal: controller.signal,
    });
    const rejected = expect(pending).rejects.toThrow('retired');
    await vi.waitFor(() => expect(storage.read).toHaveBeenCalledOnce());
    controller.abort();
    release();
    await rejected;
    expect(storage.write).not.toHaveBeenCalled();
  });

  it('bounds acknowledgement metadata and never accepts renderer-provided forecast endpoints', async () => {
    const service = session(memoryStore());
    const witness = accuracyWitness(await service.publish(accuracyBoard(), null, access()));
    expect(isProjectionObservation(witness)).toBe(true);
    for (const extra of [
      { generation: '' },
      { algorithm: 'x'.repeat(129) },
      { effectiveAt: NaN },
      { displayedAt: accuracyTime - 1 },
      { prs: [7, 7] },
      { prs: Array.from({ length: 1001 }, (_, index) => index + 1) },
      { prs: ['7'] },
    ]) {
      expect(isProjectionObservation({ ...witness, ...extra })).toBe(false);
    }
    const storage = memoryStore();
    const fresh = session(storage);
    const published = await fresh.publish(accuracyBoard(), null, access());
    await fresh.observe(
      { ...accuracyWitness(published), predicted: 1 } as typeof witness,
      access()
    );
    expect([...storage.values.values()][0]?.open[0]?.predicted).not.toBe(1);
  });
});
