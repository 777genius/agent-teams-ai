import { act } from 'react';
import { createRoot } from 'react-dom/client';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({
  contextId: 'local',
  epoch: 1,
  api: {
    describe: vi.fn(),
    board: vi.fn(),
    cancelBoardRead: vi.fn(async () => ({ ok: true, value: null })),
    observeProjection: vi.fn(
      async (_request: unknown): Promise<MonitorResult<null>> => ({ ok: true, value: null })
    ),
    list: vi.fn(),
    get: vi.fn(),
    connect: vi.fn(),
    disconnect: vi.fn(),
    configureProduction: vi.fn(),
    signOut: vi.fn(),
    beginLogin: vi.fn(),
    cancelLogin: vi.fn(),
  },
}));
vi.mock('@renderer/api', () => ({ api: { prMonitor: fixture.api } }));
vi.mock('@renderer/store', () => ({
  useStore: (selector: (state: { activeContextId: string }) => unknown) =>
    selector({ activeContextId: fixture.contextId }),
}));
vi.mock('@renderer/store/utils/contextScopedRequestEpoch', () => ({
  captureContextScopedRequestEpoch: () => fixture.epoch,
  subscribeContextScopedRequestEpoch: () => () => undefined,
}));

import { useGitHubLogin } from '../../../src/features/pr-monitor/renderer/hooks/useGitHubLogin';
import {
  nextPollDelay,
  useProjectPullRequests,
} from '../../../src/features/pr-monitor/renderer/hooks/useProjectPullRequests';

import { accuracyBoard, accuracyTime } from './observedAccuracyFixtures';

import type {
  DeviceLogin,
  MonitorResult,
  RepositoryStatus,
} from '../../../src/features/pr-monitor/contracts';
import type { PullRequestSnapshot, PullRequestSummary } from '@pr-monitor/core';

const repo = { provider: 'github' as const, owner: 'TEST', repo: 'fixture' };
const summary = (number: number): PullRequestSummary => ({
  repository: repo,
  number,
  title: `PR ${number}`,
  url: `https://github.com/TEST/fixture/pull/${number}`,
  author: 'tester',
  headSha: 'a'.repeat(40),
  headBranch: 'topic',
  baseBranch: 'main',
  state: 'open',
  draft: false,
  createdAt: '2026-11-28T15:00:00Z',
  updatedAt: '2026-11-28T16:00:00Z',
});
const snapshot = (number: number): PullRequestSnapshot => ({
  pullRequest: summary(number),
  checks: [],
  runs: [],
  reviews: [],
  merge: { mergeable: null, state: 'unknown' },
  coverage: { checks: 'complete', workflows: 'complete', jobs: 'complete', reviews: 'complete' },
  fetchedAt: '2026-11-28T16:00:00Z',
  issues: [],
});
let latest!: ReturnType<typeof useProjectPullRequests>;
const host = document.createElement('div');
let root: ReturnType<typeof createRoot>;
function Probe({ project = 'TEST-A', active = true }: { project?: string; active?: boolean }) {
  latest = useProjectPullRequests(project, active);
  return null;
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  fixture.contextId = 'local';
  fixture.epoch = 1;
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
  vi.clearAllMocks();
  vi.useFakeTimers();
  fixture.api.describe.mockResolvedValue({
    ok: true,
    value: { repository: repo, connected: true },
  });
  fixture.api.board.mockResolvedValue({
    ok: false,
    error: { kind: 'unsupported', message: 'Legacy reader.', retryAt: null },
  });
  fixture.api.observeProjection.mockResolvedValue({ ok: true, value: null });
  fixture.api.list.mockResolvedValue({
    ok: true,
    value: { items: [summary(1), summary(2)], nextPage: null, fetchedAt: '2026-11-28T16:00:00Z' },
  });
  fixture.api.get.mockImplementation(async ({ number }: { number: number }) => ({
    ok: true,
    value: snapshot(number),
  }));
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe('project polling', () => {
  it('polls a visible board fifteen seconds after completion and coalesces a slower read', async () => {
    const result = {
      ok: true,
      value: { ...accuracyBoard(), repository: repo, pullRequests: [] },
    };
    fixture.api.board.mockResolvedValue(result);
    await act(async () => root.render(<Probe />));
    expect(fixture.api.board).toHaveBeenCalledOnce();
    await act(async () => vi.advanceTimersByTimeAsync(14_999));
    expect(fixture.api.board).toHaveBeenCalledOnce();
    let finish!: (value: unknown) => void;
    fixture.api.board.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(fixture.api.board).toHaveBeenCalledTimes(2);
    expect(latest.loading).toBe(true);
    let pending!: Promise<void>;
    await act(async () => {
      pending = latest.refresh();
      expect(latest.refresh()).toBe(pending);
      await vi.advanceTimersByTimeAsync(20_000);
    });
    expect(fixture.api.board).toHaveBeenCalledTimes(2);
    await act(async () => {
      finish(result);
      await pending;
    });
    expect(latest.loading).toBe(false);
    await act(async () => vi.advanceTimersByTimeAsync(14_999));
    expect(fixture.api.board).toHaveBeenCalledTimes(2);
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(fixture.api.board).toHaveBeenCalledTimes(3);
  });

  it('retains sixty- and hundred-twenty-second error backoff, then returns to fifteen seconds after recovery', async () => {
    const failure = {
      ok: false,
      error: { kind: 'offline', message: 'TEST provider unavailable.', retryAt: null },
    };
    const recovered = {
      ok: true,
      value: { ...accuracyBoard(), repository: repo, pullRequests: [] },
    };
    fixture.api.board
      .mockResolvedValue(recovered)
      .mockResolvedValueOnce(failure)
      .mockResolvedValueOnce(failure);
    await act(async () => root.render(<Probe />));
    expect(latest.error?.kind).toBe('offline');
    await act(async () => vi.advanceTimersByTimeAsync(59_999));
    expect(fixture.api.board).toHaveBeenCalledOnce();
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(fixture.api.board).toHaveBeenCalledTimes(2);
    await act(async () => vi.advanceTimersByTimeAsync(119_999));
    expect(fixture.api.board).toHaveBeenCalledTimes(2);
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(fixture.api.board).toHaveBeenCalledTimes(3);
    expect(latest.error).toBeNull();
    await act(async () => vi.advanceTimersByTimeAsync(14_999));
    expect(fixture.api.board).toHaveBeenCalledTimes(3);
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(fixture.api.board).toHaveBeenCalledTimes(4);
  });

  it('preserves the full error backoff, server deadlines and timer overflow cap', () => {
    const now = Date.parse('2026-12-02T18:00:00.000Z');
    const error = { kind: 'offline' as const, message: 'TEST retry.', retryAt: null };
    expect(nextPollDelay(null, 0, now)).toBe(15_000);
    expect([0, 1, 2, 3, 4, 5].map((failures) => nextPollDelay(error, failures, now))).toEqual([
      30_000, 60_000, 120_000, 240_000, 480_000, 480_000,
    ]);
    expect(
      nextPollDelay({ ...error, retryAt: new Date(now + 600_000).toISOString() }, 1, now)
    ).toBe(600_000);
    expect(nextPollDelay({ ...error, retryAt: new Date(now - 1).toISOString() }, 1, now)).toBe(
      60_000
    );
    expect(nextPollDelay({ ...error, retryAt: 'invalid' }, 1, now)).toBe(60_000);
    expect(
      nextPollDelay(
        { ...error, retryAt: new Date(now + 30 * 24 * 60 * 60_000).toISOString() },
        1,
        now
      )
    ).toBe(2_147_483_647);
  });

  it('acknowledges only its currently visible active board generation', async () => {
    const projection = {
      generation: 'TEST-visible',
      effectiveAt: accuracyTime,
      algorithm: 'TEST-algorithm',
      accuracy: { checks: null, live: null },
    };
    const board = { ...accuracyBoard(), repository: repo, pullRequests: [], projection };
    fixture.api.board.mockResolvedValue({ ok: true, value: board });
    await act(async () => root.render(<Probe />));
    const witness = {
      generation: projection.generation,
      effectiveAt: accuracyTime,
      algorithm: projection.algorithm,
      displayedAt: accuracyTime,
      prs: [7],
    };
    await act(async () => latest.observeProjection({ ...witness, generation: 'old' }));
    expect(fixture.api.observeProjection).not.toHaveBeenCalled();
    await act(async () => latest.observeProjection(witness));
    expect(fixture.api.observeProjection).toHaveBeenCalledExactlyOnceWith({
      contextId: 'local',
      projectId: 'TEST-A',
      ...witness,
    });
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    await act(async () => latest.observeProjection(witness));
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    await act(async () => root.render(<Probe active={false} />));
    await act(async () => latest.observeProjection(witness));
    expect(fixture.api.observeProjection).toHaveBeenCalledOnce();
  });

  it('does not let a late acknowledgement revoke a refreshed successor generation', async () => {
    const board = (generation: string) => ({
      ...accuracyBoard(),
      repository: repo,
      pullRequests: [],
      projection: {
        generation,
        effectiveAt: accuracyTime,
        algorithm: 'TEST-algorithm',
        accuracy: { checks: null, live: null },
      },
    });
    fixture.api.board.mockResolvedValue({ ok: true, value: board('TEST-first') });
    await act(async () => root.render(<Probe />));
    let finish!: (value: MonitorResult<null>) => void;
    fixture.api.observeProjection.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    await act(async () =>
      latest.observeProjection({
        generation: 'TEST-first',
        effectiveAt: accuracyTime,
        algorithm: 'TEST-algorithm',
        displayedAt: accuracyTime,
        prs: [7],
      })
    );
    fixture.api.board.mockResolvedValue({ ok: true, value: board('TEST-next') });
    await act(async () => latest.refresh());
    await act(async () =>
      finish({
        ok: false,
        error: { kind: 'sign_in_required', message: 'TEST old request', retryAt: null },
      })
    );
    expect(latest.board?.projection?.generation).toBe('TEST-next');
    expect(latest.repository?.connected).toBe(true);
    expect(latest.error).toBeNull();
  });

  it('clears board observations immediately on disconnect and keeps them cleared after consent changes', async () => {
    const board = {
      repository: repo,
      repositoryId: 'TEST-repository',
      defaultBranch: 'main',
      windowStart: '2026-11-28T06:00:00Z',
      generatedAt: '2026-11-28T16:00:00Z',
      pullRequests: [],
      coverage: {
        openPullRequests: 'complete',
        historyPullRequests: 'complete',
        metadata: 'complete',
        reviewThreads: 'complete',
        timeline: 'complete',
      },
      issues: [],
    };
    fixture.api.board.mockResolvedValue({ ok: true, value: board });
    await act(async () => root.render(<Probe />));
    expect(latest.board).toEqual(board);
    let finish!: (value: unknown) => void;
    fixture.api.disconnect.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    let pending!: Promise<void>;
    await act(async () => {
      pending = latest.disconnect();
    });
    expect(latest.board).toBeNull();
    await act(async () => {
      finish({ ok: true, value: { repository: repo, connected: false } });
      await pending;
    });
    expect(latest.board).toBeNull();
    expect(latest.repository?.connected).toBe(false);
  });
  it.each([
    'invalid_request',
    'unsupported',
    'unauthorized',
    'forbidden',
    'consent_required',
    'sign_in_required',
  ] as const)(
    'clears old observations immediately on production %s while repository refresh is pending',
    async (kind) => {
      await act(async () => root.render(<Probe />));
      await act(async () => latest.select(summary(1)));
      expect(latest.items).toHaveLength(2);
      expect(latest.snapshot?.pullRequest.number).toBe(1);
      let finishDescribe!: (result: MonitorResult<RepositoryStatus>) => void;
      fixture.api.describe.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishDescribe = resolve;
          })
      );
      fixture.api.configureProduction.mockResolvedValueOnce({
        ok: false,
        error: { kind, message: 'TEST production authority changed.', retryAt: null },
      });
      const descriptions = fixture.api.describe.mock.calls.length;
      const reads = fixture.api.list.mock.calls.length;
      await act(async () =>
        latest.configureProduction({
          version: 1,
          environment: 'production',
          health: null,
          registry: null,
        })
      );
      expect(fixture.api.describe).toHaveBeenCalledTimes(descriptions + 1);
      expect(fixture.api.list).toHaveBeenCalledTimes(reads);
      expect(latest.error?.kind).toBe(kind);
      expect(latest.repository?.connected).not.toBe(true);
      if (kind === 'invalid_request' || kind === 'unsupported')
        expect(latest.repository).toBeNull();
      expect(latest.items).toEqual([]);
      expect(latest.board).toBeNull();
      expect(latest.snapshot).toBeNull();
      expect(latest.selectedNumber).toBeUndefined();
      await act(async () =>
        finishDescribe({
          ok: true,
          value: {
            repository: kind === 'invalid_request' ? { ...repo, repo: 'replacement' } : repo,
            connected: false,
          },
        })
      );
      expect(latest.items).toEqual([]);
      expect(latest.snapshot).toBeNull();
      expect(latest.selectedNumber).toBeUndefined();
    }
  );
  it('withholds observations after an unverified production update while keeping connection intent', async () => {
    await act(async () => root.render(<Probe />));
    await act(async () => latest.select(summary(1)));
    let finish!: (result: MonitorResult<RepositoryStatus>) => void;
    fixture.api.describe.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    fixture.api.configureProduction.mockResolvedValueOnce({
      ok: false,
      error: { kind: 'offline', message: 'TEST identity could not be verified.', retryAt: null },
    });
    await act(async () => latest.configureProduction(null));
    expect(latest.repository?.connected).toBe(true);
    expect(latest.error?.kind).toBe('offline');
    expect(latest.items).toEqual([]);
    expect(latest.snapshot).toBeNull();
    expect(latest.board).toBeNull();
    expect(latest.selectedNumber).toBe(1);
    await act(async () => finish({ ok: true, value: { repository: repo, connected: true } }));
    expect(latest.items).toHaveLength(2);
    expect(latest.snapshot?.pullRequest.number).toBe(1);
  });

  it('honors production verification Retry-After before any automatic or manual refresh', async () => {
    await act(async () => root.render(<Probe />));
    await act(async () => latest.select(summary(1)));
    const descriptions = fixture.api.describe.mock.calls.length;
    const reads = fixture.api.list.mock.calls.length;
    fixture.api.configureProduction.mockResolvedValueOnce({
      ok: false,
      error: {
        kind: 'rate_limited',
        message: 'TEST wait.',
        retryAt: new Date(Date.now() + 60_000).toISOString(),
      },
    });
    await act(async () => latest.configureProduction(null));
    expect(latest.repository?.connected).toBe(true);
    expect(latest.items).toEqual([]);
    expect(latest.snapshot).toBeNull();
    await act(async () => latest.refresh());
    await act(async () => vi.advanceTimersByTimeAsync(59_999));
    expect(fixture.api.describe).toHaveBeenCalledTimes(descriptions);
    expect(fixture.api.list).toHaveBeenCalledTimes(reads);
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(fixture.api.describe).toHaveBeenCalledTimes(descriptions + 1);
    expect(fixture.api.list).toHaveBeenCalledTimes(reads + 1);
  });

  it('reports actual refresh steps and clears them when the board becomes inactive', async () => {
    await act(async () => root.render(<Probe />));
    expect(latest.refreshProgress?.trigger).toBe('startup');
    expect(latest.refreshProgress?.endedAt).not.toBeNull();
    let finish!: (value: unknown) => void;
    fixture.api.list.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    let pending!: Promise<void>;
    await act(async () => {
      pending = latest.refresh();
    });
    expect(latest.refreshProgress?.trigger).toBe('button');
    expect(latest.refreshProgress?.endedAt).toBeNull();
    expect(latest.refreshProgress?.steps.at(-1)).toMatchObject({
      name: 'Read pull request list',
      end: null,
      cached: false,
    });
    await act(async () => {
      finish({
        ok: true,
        value: { items: [summary(1)], nextPage: null, fetchedAt: '2026-11-28T16:00:00Z' },
      });
      await pending;
    });
    expect(latest.refreshProgress?.endedAt).not.toBeNull();
    expect(latest.refreshProgress?.steps.at(-1)).toMatchObject({
      detail: '1 PRs observed',
      failed: false,
    });
    await act(async () => root.render(<Probe active={false} />));
    expect(latest.refreshProgress).toBeNull();
  });
  it('keeps manual refresh pending until the read finishes and coalesces repeated clicks', async () => {
    await act(async () => root.render(<Probe />));
    let finish!: (value: unknown) => void;
    fixture.api.list.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    const count = fixture.api.list.mock.calls.length;
    let pending!: Promise<void>;
    let settled = false;
    await act(async () => {
      pending = latest.refresh();
      void pending.then(() => {
        settled = true;
      });
    });
    expect(latest.loading).toBe(true);
    expect(settled).toBe(false);
    expect(latest.refresh()).toBe(pending);
    await act(async () => {
      finish({
        ok: true,
        value: { items: [summary(3)], nextPage: null, fetchedAt: '2026-11-28T16:00:00Z' },
      });
      await pending;
    });
    expect(settled).toBe(true);
    expect(latest.loading).toBe(false);
    expect(latest.items.map((item) => item.number)).toEqual([3]);
    expect(fixture.api.list).toHaveBeenCalledTimes(count + 1);
  });
  it('clears the old selection and rejects a late detail when the origin changes', async () => {
    await act(async () => root.render(<Probe />));
    let finish!: (value: unknown) => void;
    fixture.api.get.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    let pending!: Promise<void>;
    await act(async () => {
      pending = latest.select(summary(1));
    });
    const other = { ...repo, repo: 'different' };
    fixture.api.describe.mockResolvedValue({
      ok: true,
      value: { repository: other, connected: false },
    });
    await act(async () => {
      await latest.refresh();
    });
    await act(async () => {
      finish({ ok: true, value: snapshot(1) });
      await pending;
    });
    expect(latest.repository?.repository).toEqual(other);
    expect(latest.selectedNumber).toBeUndefined();
    expect(latest.snapshot).toBeNull();
    expect(latest.items).toEqual([]);
    const calls = fixture.api.get.mock.calls.length;
    await act(async () => latest.select(summary(1)));
    expect(fixture.api.get).toHaveBeenCalledTimes(calls);
  });
  it('reads local session history only with explicit project opt-in', async () => {
    await act(async () => root.render(<Probe />));
    expect(fixture.api.board.mock.calls.at(-1)?.[0]).not.toHaveProperty('includeLocalSessions');
    await act(async () => {
      latest.setIncludeLocalSessions(true);
    });
    expect(latest.includeLocalSessions).toBe(true);
    expect(fixture.api.board.mock.calls.at(-1)?.[0]).toMatchObject({ includeLocalSessions: true });
    await act(async () => {
      latest.setIncludeLocalSessions(false);
    });
    expect(latest.includeLocalSessions).toBe(false);
    expect(fixture.api.board.mock.calls.at(-1)?.[0]).not.toHaveProperty('includeLocalSessions');
  });
  it('withholds the old board while a local session opt-in read is pending', async () => {
    const board = (generation: string) => ({
      ...accuracyBoard(),
      repository: repo,
      pullRequests: [],
      projection: {
        generation,
        effectiveAt: accuracyTime,
        algorithm: 'TEST-algorithm',
        accuracy: { checks: null, live: null },
      },
    });
    fixture.api.board.mockResolvedValue({ ok: true, value: board('TEST-before-opt-in') });
    await act(async () => root.render(<Probe />));
    expect(latest.board?.projection?.generation).toBe('TEST-before-opt-in');
    expect(latest.loading).toBe(false);
    let finish!: (value: unknown) => void;
    fixture.api.board.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    await act(async () => latest.setIncludeLocalSessions(true));
    expect(latest.includeLocalSessions).toBe(true);
    expect(fixture.api.board.mock.calls.at(-1)?.[0]).toMatchObject({ includeLocalSessions: true });
    expect(latest.board).toBeNull();
    expect(latest.loading).toBe(true);
    const pending = latest.refresh();
    await act(async () => {
      finish({ ok: true, value: board('TEST-after-opt-in') });
      await pending;
    });
    expect(latest.includeLocalSessions).toBe(true);
    expect(latest.board?.projection?.generation).toBe('TEST-after-opt-in');
    expect(latest.loading).toBe(false);
    expect(fixture.api.board).toHaveBeenCalledTimes(2);
  });
  it('requires explicit deployment opt-in and clears it on repository change', async () => {
    await act(async () => root.render(<Probe />));
    expect(fixture.api.board.mock.calls.at(-1)?.[0]).not.toHaveProperty('includeDeployments');
    await act(async () => {
      latest.setIncludeDeployments(true);
    });
    expect(latest.includeDeployments).toBe(true);
    expect(fixture.api.board.mock.calls.at(-1)?.[0]).toMatchObject({ includeDeployments: true });
    await act(async () => {
      latest.setIncludeDeployments(false);
    });
    expect(latest.includeDeployments).toBe(false);
    expect(fixture.api.board.mock.calls.at(-1)?.[0]).not.toHaveProperty('includeDeployments');
    await act(async () => {
      latest.setIncludeDeployments(true);
    });
    fixture.api.describe.mockResolvedValue({
      ok: true,
      value: { repository: { ...repo, repo: 'different' }, connected: false },
    });
    await act(async () => {
      await latest.refresh();
    });
    expect(latest.includeDeployments).toBe(false);
    expect(latest.board).toBeNull();
  });
  it('withholds prior observations on an unverified transient read and restores them only after success', async () => {
    await act(async () => root.render(<Probe />));
    await act(async () => latest.select(summary(1)));
    expect(latest.items).toHaveLength(2);
    expect(latest.snapshot?.pullRequest.number).toBe(1);
    fixture.api.list.mockRejectedValueOnce(new Error('Account probe unavailable'));
    await act(async () => latest.refresh());
    expect(latest.repository?.connected).toBe(true);
    expect(latest.items).toEqual([]);
    expect(latest.board).toBeNull();
    expect(latest.snapshot).toBeNull();
    expect(latest.error?.kind).toBe('offline');
    await act(async () => latest.refresh());
    expect(latest.items).toHaveLength(2);
    expect(latest.snapshot?.pullRequest.number).toBe(1);
  });
  it('does not clear a refreshed legacy list when its retired pagination read rejects', async () => {
    fixture.api.list.mockResolvedValueOnce({
      ok: true,
      value: { items: [summary(1)], nextPage: 2, fetchedAt: '2026-11-28T16:00:00Z' },
    });
    await act(async () => root.render(<Probe />));
    let fail!: (error: Error) => void;
    fixture.api.list.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          fail = reject;
        })
    );
    let pending!: Promise<void>;
    await act(async () => {
      pending = latest.loadMore();
    });
    expect(latest.loading).toBe(true);
    fixture.api.list.mockResolvedValueOnce({
      ok: true,
      value: { items: [summary(3)], nextPage: null, fetchedAt: '2026-11-28T16:01:00Z' },
    });
    await act(async () => {
      await latest.refresh();
    });
    expect(latest.items.map((item) => item.number)).toEqual([3]);
    await act(async () => {
      fail(new Error('Retired page request'));
      await pending;
    });
    expect(latest.items.map((item) => item.number)).toEqual([3]);
    expect(latest.error).toBeNull();
  });
  it('rejects a foreign repository returned by the legacy list', async () => {
    fixture.api.list.mockResolvedValueOnce({
      ok: true,
      value: {
        items: [{ ...summary(1), repository: { ...repo, repo: 'other' } }],
        nextPage: null,
        fetchedAt: '2026-11-28T16:00:00Z',
      },
    });
    await act(async () => root.render(<Probe />));
    expect(latest.repository).toBeNull();
    expect(latest.items).toEqual([]);
    expect(latest.error?.kind).toBe('invalid_request');
  });
  it('rejects a different PR number on a selected detail refresh', async () => {
    await act(async () => root.render(<Probe />));
    await act(async () => latest.select(summary(1)));
    fixture.api.get.mockResolvedValueOnce({ ok: true, value: snapshot(2) });
    await act(async () => latest.refresh());
    expect(latest.repository).toBeNull();
    expect(latest.snapshot).toBeNull();
    expect(latest.error?.kind).toBe('invalid_request');
  });
  it('cancels a pending native board operation on hidden or inactive view', async () => {
    let finish!: (value: unknown) => void;
    fixture.api.board.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    await act(async () => root.render(<Probe />));
    const request = fixture.api.board.mock.calls.at(-1)?.[0];
    expect(request?.requestId).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
    await act(async () => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(fixture.api.cancelBoardRead).toHaveBeenCalledWith({
      contextId: 'local',
      projectId: 'TEST-A',
      requestId: request.requestId,
    });
    await act(async () => {
      finish({ ok: false, error: { kind: 'aborted', message: 'Cancelled.', retryAt: null } });
    });
    expect(latest.error).toBeNull();
    expect(latest.loading).toBe(false);
    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    expect(fixture.api.board).toHaveBeenCalledOnce();
    await act(async () => {
      Object.defineProperty(document, 'hidden', { configurable: true, value: false });
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(fixture.api.board).toHaveBeenCalledTimes(2);
    expect(fixture.api.board.mock.calls.at(-1)?.[0]?.requestId).not.toBe(request.requestId);
  });
  it('pauses hidden tabs and resumes without discarding the selected PR', async () => {
    await act(async () => root.render(<Probe />));
    await act(async () => latest.select(summary(1)));
    expect(latest.snapshot?.pullRequest.number).toBe(1);
    await act(async () => root.render(<Probe active={false} />));
    const count = fixture.api.list.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(120_000);
    });
    expect(fixture.api.list).toHaveBeenCalledTimes(count);
    await act(async () => root.render(<Probe />));
    expect(fixture.api.list).toHaveBeenCalledTimes(count + 1);
    expect(latest.snapshot?.pullRequest.number).toBe(1);
  });
  it('clears detail loading when a polling response supersedes a manual selection', async () => {
    let finishList!: (value: unknown) => void;
    let finishSelected!: (value: unknown) => void;
    await act(async () => root.render(<Probe />));
    fixture.api.list.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishList = resolve;
        })
    );
    fixture.api.get.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishSelected = resolve;
        })
    );
    await act(async () => {
      latest.refresh();
    });
    let selected!: Promise<void>;
    await act(async () => {
      selected = latest.select(summary(1));
    });
    expect(latest.loadingDetail).toBe(true);
    await act(async () => {
      finishList({
        ok: true,
        value: { items: [summary(1)], nextPage: null, fetchedAt: '2026-11-28T16:00:00Z' },
      });
    });
    expect(latest.snapshot?.pullRequest.number).toBe(1);
    expect(latest.loadingDetail).toBe(false);
    await act(async () => {
      finishSelected({ ok: true, value: snapshot(1) });
      await selected;
    });
    expect(latest.loadingDetail).toBe(false);
  });
  it('never replaces a newer selection with an older slow response', async () => {
    let finish!: (value: MonitorResult<PullRequestSnapshot>) => void;
    fixture.api.get.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    await act(async () => root.render(<Probe />));
    let old!: Promise<void>;
    await act(async () => {
      old = latest.select(summary(1));
    });
    await act(async () => latest.select(summary(2)));
    await act(async () => {
      finish({ ok: true, value: snapshot(1) });
      await old;
    });
    expect(latest.selectedNumber).toBe(2);
    expect(latest.snapshot?.pullRequest.number).toBe(2);
  });
  it('discards a pending response on a context/project change', async () => {
    let finish!: (value: MonitorResult<PullRequestSnapshot>) => void;
    fixture.api.get.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    await act(async () => root.render(<Probe />));
    let old!: Promise<void>;
    await act(async () => {
      old = latest.select(summary(1));
    });
    fixture.epoch++;
    await act(async () => root.render(<Probe project="TEST-B" />));
    await act(async () => {
      finish({ ok: true, value: snapshot(1) });
      await old;
    });
    expect(latest.snapshot).toBeNull();
    expect(latest.selectedNumber).toBeUndefined();
  });
  it('does not bypass server Retry-After on manual refresh', async () => {
    const retryAt = new Date(Date.now() + 300_000).toISOString();
    fixture.api.list.mockResolvedValue({
      ok: false,
      error: { kind: 'rate_limited', message: 'Wait.', retryAt },
    });
    await act(async () => root.render(<Probe />));
    await act(async () => {
      latest.refresh();
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(fixture.api.list).toHaveBeenCalledTimes(1);
    expect(
      nextPollDelay({ kind: 'rate_limited', message: 'Wait.', retryAt }, 1, Date.now())
    ).toBeGreaterThanOrEqual(240_000);
  });
  it('reflects local sign-out immediately while provider requests are cooling down', async () => {
    fixture.api.list.mockResolvedValue({
      ok: false,
      error: {
        kind: 'rate_limited',
        message: 'Wait.',
        retryAt: new Date(Date.now() + 300_000).toISOString(),
      },
    });
    await act(async () => root.render(<Probe />));
    fixture.api.describe.mockResolvedValue({
      ok: true,
      value: { repository: repo, connected: false },
    });
    await act(async () => latest.connectionChanged());
    expect(latest.repository?.connected).toBe(false);
    expect(latest.snapshot).toBeNull();
    expect(latest.error).toBeNull();
    expect(fixture.api.list).toHaveBeenCalledTimes(1);
  });
  it.each([false, true])(
    'clears an inactive monitor on global sign-out, including failed vault deletion (%s)',
    async (deletionFails) => {
      let first!: ReturnType<typeof useProjectPullRequests>;
      let second!: ReturnType<typeof useProjectPullRequests>;
      let login!: ReturnType<typeof useGitHubLogin>;
      function Monitors({ secondActive = true }: { secondActive?: boolean }) {
        first = useProjectPullRequests('TEST-A', true);
        second = useProjectPullRequests('TEST-B', secondActive);
        login = useGitHubLogin('TEST-A', true, first.connectionChanged);
        return null;
      }
      await act(async () => root.render(<Monitors />));
      await act(async () => {
        await first.select(summary(1));
        await second.select(summary(2));
      });
      await act(async () => root.render(<Monitors secondActive={false} />));
      expect(second.snapshot?.pullRequest.number).toBe(2);
      expect(second.items).toHaveLength(2);
      fixture.api.signOut.mockImplementationOnce(async () => {
        fixture.api.describe.mockResolvedValue({
          ok: true,
          value: { repository: repo, connected: false },
        });
        if (deletionFails)
          throw new Error('TEST vault deletion failed after authority was retired');
        return { ok: true, value: null };
      });
      await act(async () => login.signOut());
      for (const monitor of [first, second]) {
        expect(monitor.items).toEqual([]);
        expect(monitor.snapshot).toBeNull();
        expect(monitor.selectedNumber).toBeUndefined();
      }
      expect(second.repository).toBeNull();
    }
  );
  it.each(['rejected', 'stale-project', 'stale-sign-out'] as const)(
    'clears another inactive monitor when an account change settles with %s',
    async (outcome) => {
      let first!: ReturnType<typeof useProjectPullRequests>;
      let second!: ReturnType<typeof useProjectPullRequests>;
      let login!: ReturnType<typeof useGitHubLogin>;
      function Monitors({
        firstProject = 'TEST-A',
        secondActive = true,
      }: {
        firstProject?: string;
        secondActive?: boolean;
      }) {
        first = useProjectPullRequests(firstProject, true);
        second = useProjectPullRequests('TEST-B', secondActive);
        login = useGitHubLogin(firstProject, true, first.connectionChanged);
        return null;
      }
      await act(async () => root.render(<Monitors />));
      await act(async () => second.select(summary(2)));
      await act(async () => root.render(<Monitors secondActive={false} />));
      let resolve!: (value: MonitorResult<DeviceLogin | null>) => void;
      let reject!: (error: Error) => void;
      const operation = outcome === 'stale-sign-out' ? 'signOut' : 'beginLogin';
      fixture.api[operation].mockImplementationOnce(
        () =>
          new Promise((done, fail) => {
            resolve = done;
            reject = fail;
          })
      );
      fixture.api.cancelLogin.mockResolvedValue({ ok: true, value: null });
      let pending!: Promise<void>;
      await act(async () => {
        pending = operation === 'signOut' ? login.signOut() : login.begin();
      });
      fixture.api.describe.mockResolvedValue({
        ok: true,
        value: { repository: repo, connected: false },
      });
      if (outcome !== 'rejected')
        await act(async () => root.render(<Monitors firstProject="TEST-C" secondActive={false} />));
      expect(second.snapshot?.pullRequest.number).toBe(2);
      await act(async () => {
        if (outcome === 'rejected') reject(new Error('TEST IPC failure after account retirement'));
        else if (outcome === 'stale-sign-out') resolve({ ok: true, value: null });
        else
          resolve({
            ok: true,
            value: {
              attemptId: 'TEST-attempt',
              userCode: 'TEST-CODE',
              verificationUri: 'https://github.com/login/device',
              expiresAt: new Date(Date.now() + 60_000).toISOString(),
              intervalMs: 5000,
            },
          });
        await pending;
      });
      expect(second.items).toEqual([]);
      expect(second.snapshot).toBeNull();
      expect(second.selectedNumber).toBeUndefined();
    }
  );
  it('clears previous-account observations immediately after authority is revoked', async () => {
    await act(async () => root.render(<Probe />));
    await act(async () => latest.select(summary(1)));
    expect(latest.snapshot?.pullRequest.number).toBe(1);
    fixture.api.list.mockResolvedValue({
      ok: false,
      error: { kind: 'sign_in_required', message: 'Connect GitHub again.', retryAt: null },
    });
    await act(async () => latest.refresh());
    expect(latest.repository?.connected).toBe(false);
    expect(latest.items).toEqual([]);
    expect(latest.snapshot).toBeNull();
    expect(latest.selectedNumber).toBeUndefined();
    expect(latest.error?.kind).toBe('sign_in_required');
  });
  it('refreshes the loaded page range without losing later selection or pagination', async () => {
    fixture.api.list.mockImplementation(async ({ page = 1 }: { page?: number }) => ({
      ok: true,
      value: {
        items: page === 1 ? [summary(1), summary(2)] : [summary(page + 1)],
        nextPage: page < 3 ? page + 1 : null,
        fetchedAt: '2026-11-28T16:00:00Z',
      },
    }));
    await act(async () => root.render(<Probe />));
    await act(async () => latest.loadMore());
    await act(async () => latest.select(summary(3)));
    expect(latest.items.map((item) => item.number)).toEqual([1, 2, 3]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(latest.items.map((item) => item.number)).toEqual([1, 2, 3]);
    expect(latest.selectedNumber).toBe(3);
    expect(latest.snapshot?.pullRequest.number).toBe(3);
    expect(latest.nextPage).toBe(3);
    await act(async () => latest.loadMore());
    expect(latest.items.map((item) => item.number)).toEqual([1, 2, 3, 4]);
    expect(latest.nextPage).toBeNull();
  });
});
