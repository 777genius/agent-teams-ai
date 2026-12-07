import { describe, expect, it, vi } from 'vitest';

import { monitorFailure } from '../../../src/features/pr-monitor/contracts';
import { createProjectMonitor } from '../../../src/features/pr-monitor/core/application/projectMonitor';

import { accuracyBoard, accuracyRequest, accuracyTime } from './observedAccuracyFixtures';

import type { MonitorResult } from '../../../src/features/pr-monitor/contracts';
import type { AccuracySession } from '../../../src/features/pr-monitor/core/application/observedAccuracy';
import type { PullRequestReaderWithBoard, PullRequestSnapshot } from '@pr-monitor/core';

const boardRequest = { ...accuracyRequest, windowStart: accuracyBoard().windowStart };
const configuration = {
  version: 1 as const,
  environment: 'production',
  health: null,
  registry: null,
};

function fixture() {
  const scope = {};
  let repositoryId = accuracyBoard().repositoryId;
  let provesIdentity = true;
  const repository = accuracyBoard().repository;
  const readRepositoryIdentity = vi.fn(
    async (): Promise<MonitorResult<string>> => ({
      ok: true,
      value: repositoryId,
    })
  );
  const summary = () => ({
    ...accuracyBoard().pullRequests[0]!,
    ...(provesIdentity ? { repositoryId } : {}),
  });
  const reader: PullRequestReaderWithBoard = {
    list: vi.fn(async () => ({
      ok: true as const,
      value: { items: [summary()], nextPage: null, fetchedAt: accuracyBoard().generatedAt },
    })),
    get: vi.fn(async () => ({
      ok: true as const,
      value: {
        pullRequest: summary(),
        checks: [],
        runs: [],
        reviews: [],
        merge: { mergeable: null, state: 'unknown' },
        coverage: {
          checks: 'complete',
          workflows: 'complete',
          jobs: 'complete',
          reviews: 'complete',
        },
        fetchedAt: accuracyBoard().generatedAt,
        issues: [],
      } satisfies PullRequestSnapshot,
    })),
    repositoryBoard: vi.fn(async () => ({
      ok: true as const,
      value: { ...accuracyBoard(), repositoryId },
    })),
  };
  const accuracy: AccuracySession = {
    publish: vi.fn(async (board) => board),
    observe: vi.fn(async () => null),
    invalidate: vi.fn(),
    forget: vi.fn(async () => undefined),
  };
  const observeWorktrees = vi.fn(async () => ({ worktrees: [], coverage: 'complete' as const }));
  const observeProduction = vi.fn(async () => null);
  const createReader = vi.fn(() => reader);
  const createAccuracy = vi.fn(() => accuracy);
  const isCurrent = vi.fn(async () => true);
  const monitor = createProjectMonitor({
    projects: {
      currentScope: () => scope,
      resolve: async () => ({ ok: true, value: { repository, scope } }),
      observeWorktrees,
    },
    connectAccount: async () => ({
      ok: true,
      value: {
        kind: 'cli',
        accountId: 'TEST-account',
        isCurrent,
        readRepositoryIdentity,
        createReader,
      },
    }),
    createAccuracy,
    observeProduction,
  });
  const witness = {
    ...accuracyRequest,
    generation: 'TEST-generation',
    effectiveAt: accuracyTime,
    displayedAt: accuracyTime,
    algorithm: 'TEST-algorithm',
    prs: [7],
  };
  return {
    monitor,
    reader,
    accuracy,
    createAccuracy,
    isCurrent,
    createReader,
    readRepositoryIdentity,
    observeWorktrees,
    observeProduction,
    witness,
    replaceRepository: () => {
      repositoryId = 'TEST-replacement';
    },
    omitIdentity: () => {
      provesIdentity = false;
    },
  };
}

describe('immutable repository grants', () => {
  it('does not let an older successful probe clear a concurrent identity cooldown', async () => {
    const f = fixture();
    await f.monitor.connect(accuracyRequest);
    let finish!: (result: MonitorResult<string>) => void;
    f.readRepositoryIdentity.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    const older = f.monitor.observeProjection(f.witness);
    await vi.waitFor(() => expect(f.readRepositoryIdentity).toHaveBeenCalledTimes(2));
    const retryAt = new Date(Date.now() + 60_000).toISOString();
    f.readRepositoryIdentity.mockResolvedValueOnce({
      ok: false,
      error: { kind: 'rate_limited', message: 'TEST wait.', retryAt },
    });
    expect(await f.monitor.observeProjection(f.witness)).toMatchObject({ error: { retryAt } });
    const accountChecks = f.isCurrent.mock.calls.length;
    finish({ ok: true, value: accuracyBoard().repositoryId });
    expect(await older).toMatchObject({ error: { kind: 'rate_limited', retryAt } });
    expect(f.isCurrent).toHaveBeenCalledTimes(accountChecks);
    expect(f.accuracy.observe).not.toHaveBeenCalled();
    expect(await f.monitor.board(boardRequest)).toMatchObject({ error: { retryAt } });
    expect(await f.monitor.list(accuracyRequest)).toMatchObject({ error: { retryAt } });
    expect(f.readRepositoryIdentity).toHaveBeenCalledTimes(3);
    expect(f.reader.repositoryBoard).not.toHaveBeenCalled();
    expect(f.reader.list).not.toHaveBeenCalled();
  });

  it('keeps the latest cooldown deadline when concurrent rate limits finish out of order', async () => {
    vi.useFakeTimers();
    try {
      const f = fixture();
      await f.monitor.connect(accuracyRequest);
      let finishOlder!: (result: MonitorResult<string>) => void;
      let finishNewer!: (result: MonitorResult<string>) => void;
      f.readRepositoryIdentity
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              finishOlder = resolve;
            })
        )
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              finishNewer = resolve;
            })
        );
      const older = f.monitor.observeProjection(f.witness);
      const newer = f.monitor.observeProjection(f.witness);
      await vi.waitFor(() => expect(f.readRepositoryIdentity).toHaveBeenCalledTimes(3));
      const now = Date.now();
      const earlier = new Date(now + 60_000).toISOString();
      const later = new Date(now + 120_000).toISOString();
      finishNewer({
        ok: false,
        error: { kind: 'rate_limited', message: 'TEST longer wait.', retryAt: later },
      });
      expect(await newer).toMatchObject({ error: { retryAt: later } });
      finishOlder({
        ok: false,
        error: { kind: 'rate_limited', message: 'TEST earlier wait.', retryAt: earlier },
      });
      expect(await older).toMatchObject({ error: { retryAt: later } });
      vi.setSystemTime(now + 60_000);
      expect(await f.monitor.board(boardRequest)).toMatchObject({ error: { retryAt: later } });
      expect(f.reader.repositoryBoard).not.toHaveBeenCalled();
      expect(f.readRepositoryIdentity).toHaveBeenCalledTimes(3);
      vi.setSystemTime(now + 120_000);
      expect(await f.monitor.board(boardRequest)).toMatchObject({ ok: true });
      expect(f.readRepositoryIdentity).toHaveBeenCalledTimes(4);
    } finally {
      vi.useRealTimers();
    }
  });

  it('shares an identity probe Retry-After across acknowledgements and provider reads', async () => {
    vi.useFakeTimers();
    try {
      const f = fixture();
      await f.monitor.connect(accuracyRequest);
      const retryAt = new Date(Date.now() + 60_000).toISOString();
      f.readRepositoryIdentity.mockResolvedValueOnce({
        ok: false,
        error: { kind: 'rate_limited', message: 'TEST wait.', retryAt },
      });
      expect(await f.monitor.observeProjection(f.witness)).toMatchObject({
        error: { kind: 'rate_limited', retryAt },
      });
      expect(await f.monitor.observeProjection(f.witness)).toMatchObject({
        error: { kind: 'rate_limited', retryAt },
      });
      expect(await f.monitor.board(boardRequest)).toMatchObject({
        error: { kind: 'rate_limited', retryAt },
      });
      expect(f.readRepositoryIdentity).toHaveBeenCalledTimes(2);
      expect(f.reader.repositoryBoard).not.toHaveBeenCalled();
      expect(f.accuracy.observe).not.toHaveBeenCalled();
      expect(f.accuracy.forget).not.toHaveBeenCalled();
      vi.setSystemTime(Date.now() + 60_000);
      expect(await f.monitor.board(boardRequest)).toMatchObject({ ok: true });
      expect(f.readRepositoryIdentity).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(['list', 'get'] as const)(
    'withholds %s rows that omit their provider identity',
    async (operation) => {
      const f = fixture();
      await f.monitor.connect(accuracyRequest);
      f.omitIdentity();
      const result =
        operation === 'list'
          ? await f.monitor.list(accuracyRequest)
          : await f.monitor.get({ ...accuracyRequest, number: 7 });
      expect(result).toMatchObject({ ok: false, error: { kind: 'invalid_request' } });
      expect(await f.monitor.describe(accuracyRequest)).toMatchObject({
        value: { connected: false },
      });
    }
  );

  it('purges the previous repository when an explicit reconnect resolves the same slug to a new ID', async () => {
    const f = fixture();
    await f.monitor.connect(accuracyRequest);
    f.replaceRepository();
    expect(await f.monitor.connect(accuracyRequest)).toMatchObject({ value: { connected: true } });
    expect(f.accuracy.forget).toHaveBeenCalledWith(accuracyBoard().repositoryId);
    expect(await f.monitor.board(boardRequest)).toMatchObject({ ok: true });
  });

  it('withholds a board when the final identity changed during its local reads', async () => {
    const f = fixture();
    await f.monitor.connect(accuracyRequest);
    f.observeWorktrees.mockImplementationOnce(async () => {
      f.replaceRepository();
      return { worktrees: [], coverage: 'complete' };
    });
    expect(await f.monitor.board(boardRequest)).toMatchObject({
      ok: false,
      error: { kind: 'invalid_request' },
    });
    expect(f.accuracy.publish).not.toHaveBeenCalled();
    expect(f.accuracy.forget).toHaveBeenCalledWith(accuracyBoard().repositoryId);
  });

  it('withholds observations during a transient identity failure and keeps consent intent', async () => {
    const f = fixture();
    await f.monitor.connect(accuracyRequest);
    f.readRepositoryIdentity.mockResolvedValueOnce(monitorFailure('offline', 'TEST offline'));
    expect(await f.monitor.board(boardRequest)).toMatchObject({ error: { kind: 'offline' } });
    expect(f.accuracy.publish).not.toHaveBeenCalled();
    expect(f.accuracy.forget).not.toHaveBeenCalled();
    expect(await f.monitor.describe(accuracyRequest)).toMatchObject({ value: { connected: true } });
    expect(await f.monitor.board(boardRequest)).toMatchObject({ ok: true });
  });

  it('does not revoke a successor grant when an obsolete identity read finishes late', async () => {
    const f = fixture();
    await f.monitor.connect(accuracyRequest);
    let finish!: (result: MonitorResult<string>) => void;
    f.readRepositoryIdentity.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    const pending = f.monitor.observeProjection(f.witness);
    await vi.waitFor(() => expect(f.readRepositoryIdentity).toHaveBeenCalledTimes(2));
    await f.monitor.disconnect(accuracyRequest);
    f.replaceRepository();
    await f.monitor.connect(accuracyRequest);
    const purges = vi.mocked(f.accuracy.forget).mock.calls.length;
    finish({ ok: true, value: 'TEST-obsolete-result' });
    expect(await pending).toMatchObject({ error: { kind: 'invalid_request' } });
    expect(f.accuracy.forget).toHaveBeenCalledTimes(purges);
    expect(await f.monitor.describe(accuracyRequest)).toMatchObject({ value: { connected: true } });
    expect(await f.monitor.board(boardRequest)).toMatchObject({ ok: true });
  });

  it('does not let a late connect witness overwrite the newer consent attempt', async () => {
    const f = fixture();
    let finish!: (result: MonitorResult<string>) => void;
    f.readRepositoryIdentity.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    const pending = f.monitor.connect(accuracyRequest);
    await vi.waitFor(() => expect(f.readRepositoryIdentity).toHaveBeenCalledOnce());
    f.replaceRepository();
    await f.monitor.connect(accuracyRequest);
    finish({ ok: true, value: accuracyBoard().repositoryId });
    expect(await pending).toMatchObject({ error: { kind: 'invalid_request' } });
    expect(f.createAccuracy).toHaveBeenCalledOnce();
    expect(await f.monitor.board(boardRequest)).toMatchObject({ ok: true });
    expect(f.createReader).toHaveBeenLastCalledWith(accuracyBoard().repository, 'TEST-replacement');
  });

  it('requires a completed account-bound identity witness before granting consent', async () => {
    const f = fixture();
    let finish!: (result: MonitorResult<string>) => void;
    f.readRepositoryIdentity.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    const pending = f.monitor.connect(accuracyRequest);
    await vi.waitFor(() => expect(f.readRepositoryIdentity).toHaveBeenCalledOnce());
    expect(await f.monitor.describe(accuracyRequest)).toMatchObject({
      value: { connected: false },
    });
    expect(f.createAccuracy).not.toHaveBeenCalled();
    expect(f.createReader).not.toHaveBeenCalled();
    expect(await f.monitor.board(boardRequest)).toMatchObject({
      ok: false,
      error: { kind: 'consent_required' },
    });
    finish({ ok: true, value: accuracyBoard().repositoryId });
    expect(await pending).toMatchObject({ ok: true, value: { connected: true } });
    await f.monitor.board(boardRequest);
    expect(f.createReader).toHaveBeenCalledWith(
      accuracyBoard().repository,
      accuracyBoard().repositoryId
    );
  });

  it('does not grant consent when the connect identity cannot be verified', async () => {
    const f = fixture();
    f.readRepositoryIdentity.mockResolvedValueOnce(monitorFailure('offline', 'TEST offline'));
    expect(await f.monitor.connect(accuracyRequest)).toMatchObject({
      ok: false,
      error: { kind: 'offline' },
    });
    expect(await f.monitor.describe(accuracyRequest)).toMatchObject({
      value: { connected: false },
    });
    expect(f.createReader).not.toHaveBeenCalled();
    expect(f.createAccuracy).not.toHaveBeenCalled();
  });

  it.each(['list', 'get'] as const)(
    'rejects a foreign same-response %s identity',
    async (operation) => {
      const f = fixture();
      await f.monitor.connect(accuracyRequest);
      f.replaceRepository();
      const result =
        operation === 'list'
          ? await f.monitor.list(accuracyRequest)
          : await f.monitor.get({ ...accuracyRequest, number: 7 });
      expect(result).toMatchObject({ ok: false, error: { kind: 'invalid_request' } });
      expect(f.accuracy.forget).toHaveBeenCalledWith(accuracyBoard().repositoryId);
      expect(await f.monitor.describe(accuracyRequest)).toMatchObject({
        value: { connected: false },
      });
    }
  );

  it.each(['configure', 'observe'] as const)(
    'revalidates identity before %s without waiting for another board poll',
    async (operation) => {
      const f = fixture();
      await f.monitor.connect(accuracyRequest);
      f.replaceRepository();
      const result =
        operation === 'configure'
          ? await f.monitor.configureProduction(accuracyRequest, configuration)
          : await f.monitor.observeProjection(f.witness);
      expect(result).toMatchObject({ ok: false, error: { kind: 'invalid_request' } });
      expect(f.accuracy.observe).not.toHaveBeenCalled();
      expect(f.accuracy.forget).toHaveBeenCalledWith(accuracyBoard().repositoryId);
      expect(await f.monitor.describe(accuracyRequest)).toMatchObject({
        value: { connected: false },
      });
    }
  );

  it('revokes a reused slug before any replacement board reaches local or production sources', async () => {
    const f = fixture();
    await f.monitor.connect(accuracyRequest);
    await f.monitor.configureProduction(accuracyRequest, configuration);
    f.replaceRepository();
    expect(await f.monitor.board(boardRequest)).toMatchObject({
      ok: false,
      error: { kind: 'invalid_request' },
    });
    expect(f.observeWorktrees).not.toHaveBeenCalled();
    expect(f.observeProduction).not.toHaveBeenCalled();
    expect(f.accuracy.publish).not.toHaveBeenCalled();
    expect(f.accuracy.forget).toHaveBeenCalledWith(accuracyBoard().repositoryId);
    expect(await f.monitor.describe(accuracyRequest)).toMatchObject({
      value: { connected: false },
    });
    expect(await f.monitor.board(boardRequest)).toMatchObject({
      error: { kind: 'consent_required' },
    });
    await f.monitor.connect(accuracyRequest);
    expect(await f.monitor.board(boardRequest)).toMatchObject({ ok: true });
    expect(f.createReader).toHaveBeenLastCalledWith(accuracyBoard().repository, 'TEST-replacement');
  });
});
