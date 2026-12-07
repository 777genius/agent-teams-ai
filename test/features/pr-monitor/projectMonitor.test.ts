import { describe, expect, it, vi } from 'vitest';

import { isMonitorRequest } from '../../../src/features/pr-monitor/contracts';
import { createProjectMonitor } from '../../../src/features/pr-monitor/core/application/projectMonitor';

import type {
  ProjectMonitorDependencies,
  ProjectRepositorySource,
} from '../../../src/features/pr-monitor/core/application/projectMonitor';
import type {
  PullRequestPage,
  PullRequestReader,
  PullRequestReaderWithBoard,
  PullRequestSnapshot,
  ReaderResult,
  RepositoryBoardPullRequest,
  RepositoryBoardSessionActivity,
  RepositoryBoardSnapshot,
  RepositoryBoardWorktreeObservation,
  RepositoryKey,
} from '@pr-monitor/core';

const repository: RepositoryKey = { provider: 'github', owner: 'TEST', repo: 'fixture' };
const request = { contextId: 'local', projectId: 'TEST-project' };
const page: PullRequestPage = { items: [], nextPage: null, fetchedAt: '2026-11-28T18:00:00Z' };

function fixture(observeProduction?: ProjectMonitorDependencies['observeProduction']) {
  let scope = {};
  const list = vi.fn<PullRequestReader['list']>(async () => ({ ok: true, value: page }));
  const get = vi.fn<PullRequestReader['get']>();
  const projects = {
    currentScope: () => scope,
    resolve: vi.fn<ProjectRepositorySource['resolve']>(async () => ({
      ok: true,
      value: { repository, scope },
    })),
  };
  const hasNativeAccount = vi.fn(() => true);
  const createReader = vi.fn<() => PullRequestReaderWithBoard>(() => ({ list, get }));
  const readRepositoryIdentity = vi.fn(async () => ({ ok: true as const, value: 'TEST-repo' }));
  const isCurrent = vi.fn(async () => true);
  const connectAccount = vi.fn<ProjectMonitorDependencies['connectAccount']>(async () =>
    hasNativeAccount()
      ? { ok: true, value: { kind: 'cli', createReader, readRepositoryIdentity, isCurrent } }
      : { ok: false, error: { kind: 'sign_in_required', message: 'Sign in.', retryAt: null } }
  );
  return {
    feature: createProjectMonitor({
      projects,
      connectAccount,
      ...(observeProduction ? { observeProduction } : {}),
    }),
    connectAccount,
    list,
    get,
    projects,
    hasNativeAccount,
    createReader,
    readRepositoryIdentity,
    isCurrent,
    changeContext: () => {
      scope = {};
    },
  };
}

describe('project account boundary', () => {
  it('reads configured production only under the current grant and rejects a retired source response', async () => {
    const observation = {
      environment: 'production',
      observedAt: page.fetchedAt,
      health: null,
      registry: null,
    };
    const observe = vi.fn<NonNullable<ProjectMonitorDependencies['observeProduction']>>(
      async () => observation
    );
    const f = fixture(observe);
    const snapshot: RepositoryBoardSnapshot = {
      repository,
      repositoryId: 'TEST-repo',
      defaultBranch: 'main',
      generatedAt: page.fetchedAt,
      windowStart: page.fetchedAt,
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
    const readBoard = vi.fn<NonNullable<PullRequestReaderWithBoard['repositoryBoard']>>(
      async () => ({ ok: true, value: snapshot })
    );
    f.createReader.mockImplementation(() => ({
      list: f.list,
      get: f.get,
      repositoryBoard: readBoard,
    }));
    const config = { version: 1 as const, environment: 'production', health: null, registry: null };
    expect(await f.feature.configureProduction(request, config)).toMatchObject({
      ok: false,
      error: { kind: 'consent_required' },
    });
    await f.feature.connect(request);
    const boardRequest = { ...request, windowStart: page.fetchedAt };
    await f.feature.board(boardRequest);
    expect(observe).not.toHaveBeenCalled();
    expect(readBoard.mock.calls.at(-1)?.[0]).not.toHaveProperty('includeDeployments');
    expect(await f.feature.configureProduction(request, config)).toMatchObject({
      ok: true,
      value: { productionTarget: { environment: 'production' } },
    });
    expect(await f.feature.board(boardRequest)).toMatchObject({
      ok: true,
      value: { production: observation, githubObservedAt: page.fetchedAt },
    });
    expect(readBoard.mock.calls.at(-1)?.[0]).toHaveProperty('includeDeployments', true);
    let finish!: (value: typeof observation) => void;
    observe.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    const pending = f.feature.board(boardRequest);
    await vi.waitFor(() => expect(observe).toHaveBeenCalledTimes(2));
    const signal = observe.mock.calls[1]![2];
    await f.feature.configureProduction(request, null);
    expect(signal.aborted).toBe(true);
    finish(observation);
    expect(await pending).toMatchObject({ ok: false, error: { kind: 'aborted' } });
    const next = await f.feature.board(boardRequest);
    expect(next.ok && next.value.production).toBeUndefined();
    await f.feature.disconnect(request);
    await f.feature.connect(request);
    expect(await f.feature.describe(request)).not.toHaveProperty('value.productionTarget');
  });

  it('propagates bounded local worktree and opt-in session coverage into the repository board', async () => {
    const f = fixture();
    const headSha = 'a'.repeat(40);
    const worktree: RepositoryBoardWorktreeObservation = {
      worktreeId: request.projectId,
      label: 'fixture',
      branch: 'feature',
      headSha,
      upstream: { ref: 'origin/feature', sha: headSha, ahead: 0 },
      uncommitted: 0,
      observedAt: page.fetchedAt,
    };
    const session: RepositoryBoardSessionActivity = {
      id: 'session-one',
      worktreeId: request.projectId,
      tool: 'claude-code',
      title: 'Implement the board',
      folder: 'fixture',
      branch: 'feature',
      state: 'unknown',
      model: null,
      start: page.fetchedAt,
      end: page.fetchedAt,
      activity: [[page.fetchedAt, page.fetchedAt]],
      branchActivity: { feature: [[page.fetchedAt, page.fetchedAt]] },
      lastWords: null,
      recent: [],
      activityState: null,
      costUsd: null,
      tokens: null,
      contextPct: null,
      observedAt: page.fetchedAt,
    };
    const pullRequest: RepositoryBoardPullRequest = {
      repository,
      number: 3,
      nodeId: 'TEST-node',
      title: 'TEST local evidence',
      url: 'https://github.com/TEST/fixture/pull/3',
      author: 'TEST',
      headSha,
      headBranch: 'feature',
      headRepositoryId: 'TEST-repo',
      headRepositoryFullName: 'TEST/fixture',
      baseBranch: 'main',
      baseSha: 'b'.repeat(40),
      state: 'open',
      draft: false,
      createdAt: page.fetchedAt,
      updatedAt: page.fetchedAt,
      closedAt: null,
      mergedAt: null,
      mergeCommitSha: null,
      additions: 0,
      deletions: 0,
      changedFiles: 0,
      mergeable: true,
      mergeState: 'CLEAN',
      queue: null,
      reviewThreads: [],
      reviewThreadCount: 0,
      reviewThreadsComplete: true,
      timeline: [],
      timelineComplete: true,
    };
    const snapshot: RepositoryBoardSnapshot = {
      repository,
      repositoryId: 'TEST-repo',
      defaultBranch: 'main',
      generatedAt: page.fetchedAt,
      windowStart: page.fetchedAt,
      pullRequests: [pullRequest],
      coverage: {
        openPullRequests: 'complete',
        historyPullRequests: 'complete',
        metadata: 'complete',
        reviewThreads: 'complete',
        timeline: 'complete',
      },
      issues: [],
    };
    const readBoard = vi.fn<NonNullable<PullRequestReaderWithBoard['repositoryBoard']>>(
      async () => ({
        ok: true,
        value: snapshot,
      })
    );
    f.createReader.mockImplementation(() => ({
      list: f.list,
      get: f.get,
      repositoryBoard: readBoard,
    }));
    const observeWorktrees = vi.fn(async () => ({
      worktrees: [worktree],
      coverage: 'partial' as const,
    }));
    const observeSessions = vi.fn<NonNullable<ProjectRepositorySource['observeSessions']>>(
      async () => ({
        sessions: [session],
        processes: [],
        sessionCoverage: 'complete',
        processCoverage: 'unavailable',
      })
    );
    Object.assign(f.projects, { observeWorktrees, observeSessions });

    await f.feature.connect(request);
    const result = await f.feature.board({
      ...request,
      windowStart: page.fetchedAt,
      includeLocalSessions: true,
    });
    expect(result).toMatchObject({
      ok: true,
      value: {
        coverage: {
          localWorktrees: 'partial',
          localSessions: 'complete',
          localProcesses: 'unavailable',
        },
        localWorktree: { worktreeId: request.projectId },
        localWorktrees: [{ worktreeId: request.projectId }],
        localSessions: [{ id: 'session-one', worktreeId: request.projectId }],
        localProcesses: [],
      },
    });
    expect(observeWorktrees).toHaveBeenCalledOnce();
    expect(observeSessions).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: request.projectId }),
      [worktree],
      expect.any(AbortSignal)
    );
  });

  it('does not apply late production settings to a replacement grant', async () => {
    const f = fixture();
    await f.feature.connect(request);
    let finish!: () => void;
    const waiting = new Promise<void>((resolve) => {
      finish = resolve;
    });
    f.projects.resolve.mockImplementationOnce(async () => {
      await waiting;
      return { ok: true, value: { repository, scope: f.projects.currentScope() } };
    });
    const pending = f.feature.configureProduction(request, {
      version: 1,
      environment: 'production',
      registry: null,
      health: null,
    });
    await f.feature.disconnect(request);
    await f.feature.connect(request);
    finish();
    expect(await pending).toMatchObject({ ok: false });
    expect(await f.feature.describe(request)).not.toHaveProperty('value.productionTarget');
  });

  it('describes a project without accessing the GitHub CLI account', async () => {
    const f = fixture();
    expect(await f.feature.describe(request)).toEqual({
      ok: true,
      value: { repository, connected: false },
    });
    expect(f.hasNativeAccount).not.toHaveBeenCalled();
    expect((await f.feature.list(request)).ok).toBe(false);
    expect(f.createReader).not.toHaveBeenCalled();
  });
  it('reads only after consent, and revocation prevents further reads', async () => {
    const f = fixture();
    await f.feature.connect(request);
    expect(await f.feature.list(request)).toEqual({ ok: true, value: page });
    expect(f.list).toHaveBeenCalledWith({
      repository,
      page: undefined,
      signal: expect.any(AbortSignal),
    });
    await f.feature.disconnect(request);
    expect((await f.feature.list(request)).ok).toBe(false);
    expect(f.list).toHaveBeenCalledTimes(1);
  });
  it('keeps the existing grant after a caller deadline and rejects the late response', async () => {
    const f = fixture();
    await f.feature.connect(request);
    const controller = new AbortController();
    let finish!: (value: ReaderResult<PullRequestPage>) => void;
    f.list.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    const pending = f.feature.list(request, controller.signal);
    await vi.waitFor(() => expect(f.list).toHaveBeenCalledOnce());
    controller.abort(new DOMException('Deadline', 'TimeoutError'));
    finish({ ok: true, value: page });
    expect(await pending).toMatchObject({ ok: false, error: { kind: 'aborted' } });
    expect(await f.feature.describe(request)).toMatchObject({ value: { connected: true } });
    expect(await f.feature.list(request)).toEqual({ ok: true, value: page });
    expect(f.createReader).toHaveBeenCalledTimes(1);
  });
  it('revokes an old grant even if the repository can no longer be resolved at disconnect', async () => {
    const f = fixture();
    await f.feature.connect(request);
    await f.feature.list(request);
    const signal = f.list.mock.calls[0]![0].signal!;
    f.projects.resolve.mockResolvedValue({
      ok: false,
      error: { kind: 'unsupported', message: 'Missing origin.', retryAt: null },
    });
    await f.feature.disconnect(request);
    expect(signal.aborted).toBe(true);
    f.projects.resolve.mockResolvedValue({
      ok: true,
      value: { repository, scope: f.projects.currentScope() },
    });
    expect(await f.feature.describe(request)).toMatchObject({ value: { connected: false } });
    expect(await f.feature.list(request)).toMatchObject({ error: { kind: 'consent_required' } });
  });
  it('does not transfer grants to another context object', async () => {
    const f = fixture();
    await f.feature.connect(request);
    f.changeContext();
    expect(await f.feature.describe(request)).toMatchObject({ value: { connected: false } });
    expect((await f.feature.list(request)).ok).toBe(false);
  });
  it('requires separate consent for two projects with the same repository', async () => {
    const f = fixture();
    const other = { ...request, projectId: 'TEST-other-worktree' };
    await f.feature.connect(request);
    expect(await f.feature.describe(other)).toMatchObject({ value: { connected: false } });
    expect(await f.feature.list(other)).toMatchObject({ error: { kind: 'consent_required' } });
    await f.feature.connect(other);
    await f.feature.disconnect(request);
    expect(await f.feature.list(other)).toEqual({ ok: true, value: page });
  });
  it('rejects a late provider response after the project remote changes and retires the old grant', async () => {
    const f = fixture();
    await f.feature.connect(request);
    let finish!: (value: ReaderResult<PullRequestPage>) => void;
    f.list.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    const pending = f.feature.list(request);
    await vi.waitFor(() => expect(f.list).toHaveBeenCalledOnce());
    f.projects.resolve.mockResolvedValue({
      ok: true,
      value: { repository: { ...repository, repo: 'different' }, scope: f.projects.currentScope() },
    });
    finish({ ok: true, value: page });
    expect(await pending).toMatchObject({ ok: false, error: { kind: 'invalid_request' } });
    f.projects.resolve.mockResolvedValue({
      ok: true,
      value: { repository, scope: f.projects.currentScope() },
    });
    expect(await f.feature.describe(request)).toMatchObject({ value: { connected: false } });
  });
  it('does not reuse a project grant after its repository remote changes', async () => {
    const f = fixture();
    await f.feature.connect(request);
    f.projects.resolve.mockResolvedValue({
      ok: true,
      value: { repository: { ...repository, repo: 'another' }, scope: f.projects.currentScope() },
    });
    expect(await f.feature.describe(request)).toMatchObject({ value: { connected: false } });
    expect(await f.feature.list(request)).toMatchObject({ error: { kind: 'consent_required' } });
  });
  it.each([false, true])(
    'captures connect intent before repository resolution (later disconnect: %s)',
    async (disconnect) => {
      const f = fixture();
      let finish!: () => void;
      const waiting = new Promise<void>((resolve) => {
        finish = resolve;
      });
      f.projects.resolve.mockImplementationOnce(async () => {
        const scope = f.projects.currentScope();
        await waiting;
        return { ok: true, value: { repository, scope } };
      });
      const pending = f.feature.connect(request);
      await vi.waitFor(() => expect(f.projects.resolve).toHaveBeenCalledOnce());
      if (disconnect) await f.feature.disconnect(request);
      finish();
      expect((await pending).ok).toBe(!disconnect);
      expect(f.connectAccount).toHaveBeenCalledTimes(disconnect ? 0 : 1);
      expect(await f.feature.describe(request)).toMatchObject({
        value: { connected: !disconnect },
      });
    }
  );
  it.each([false, true])(
    'never admits a pre-existing read into a replacement grant (%s)',
    async (alreadyConnected) => {
      const f = fixture();
      if (alreadyConnected) await f.feature.connect(request);
      let finish!: () => void;
      const waiting = new Promise<void>((resolve) => {
        finish = resolve;
      });
      f.projects.resolve.mockImplementationOnce(async () => {
        const scope = f.projects.currentScope();
        await waiting;
        return { ok: true, value: { repository, scope } };
      });
      const pending = f.feature.list(request);
      if (alreadyConnected) await f.feature.disconnect(request);
      await f.feature.connect(request);
      finish();
      expect(await pending).toMatchObject({ ok: false, error: { kind: 'invalid_request' } });
      expect(f.list).not.toHaveBeenCalled();
      expect(await f.feature.describe(request)).toMatchObject({ value: { connected: true } });
      expect(await f.feature.list(request)).toEqual({ ok: true, value: page });
    }
  );
  it('does not retire a new-origin grant on a late resolution from the old origin', async () => {
    const f = fixture();
    await f.feature.connect(request);
    let finish!: () => void;
    const waiting = new Promise<void>((resolve) => {
      finish = resolve;
    });
    f.projects.resolve.mockImplementationOnce(async () => {
      const scope = f.projects.currentScope();
      await waiting;
      return { ok: true, value: { repository, scope } };
    });
    const pending = f.feature.describe(request);
    const other = { ...repository, repo: 'replacement' };
    f.projects.resolve.mockResolvedValue({
      ok: true,
      value: { repository: other, scope: f.projects.currentScope() },
    });
    await f.feature.connect(request);
    finish();
    expect(await pending).toMatchObject({ ok: false, error: { kind: 'invalid_request' } });
    expect(await f.feature.describe(request)).toMatchObject({
      value: { connected: true, repository: other },
    });
  });
  it('does not read a newly selected production source through an old pending resolution', async () => {
    const f = fixture();
    await f.feature.connect(request);
    let finish!: () => void;
    const waiting = new Promise<void>((resolve) => {
      finish = resolve;
    });
    f.projects.resolve.mockImplementationOnce(async () => {
      const scope = f.projects.currentScope();
      await waiting;
      return { ok: true, value: { repository, scope } };
    });
    const pending = f.feature.list(request);
    await f.feature.configureProduction(request, {
      version: 1,
      environment: 'production',
      registry: null,
      health: null,
    });
    finish();
    expect(await pending).toMatchObject({ ok: false, error: { kind: 'aborted' } });
    expect(f.list).not.toHaveBeenCalled();
    expect(await f.feature.list(request)).toEqual({ ok: true, value: page });
  });
  it('rejects an in-flight result after disconnect and reconnect', async () => {
    const f = fixture();
    let finish!: (result: ReaderResult<PullRequestPage>) => void;
    f.list.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    await f.feature.connect(request);
    const pending = f.feature.list(request);
    await vi.waitFor(() => expect(f.list).toHaveBeenCalled());
    await f.feature.disconnect(request);
    await f.feature.connect(request);
    finish({ ok: true, value: page });
    expect(await pending).toMatchObject({ ok: false, error: { kind: 'invalid_request' } });
  });
  it('aborts active reads on revocation and creates a fresh reader on reconnect', async () => {
    const f = fixture();
    await f.feature.connect(request);
    await f.feature.list(request);
    const signal = f.list.mock.calls[0][0].signal!;
    await f.feature.disconnect(request);
    expect(signal.aborted).toBe(true);
    await f.feature.connect(request);
    await f.feature.list(request);
    expect(f.createReader).toHaveBeenCalledTimes(2);
  });
  it('does not revoke a replacement grant when an old account check finishes late', async () => {
    const f = fixture();
    let finish!: (current: boolean) => void;
    f.isCurrent.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    await f.feature.connect(request);
    const pending = f.feature.list(request);
    await vi.waitFor(() => expect(f.isCurrent).toHaveBeenCalledOnce());
    await f.feature.disconnect(request);
    await f.feature.connect(request);
    finish(false);
    expect(await pending).toMatchObject({ ok: false, error: { kind: 'invalid_request' } });
    expect(await f.feature.describe(request)).toMatchObject({ value: { connected: true } });
    expect(await f.feature.list(request)).toEqual({ ok: true, value: page });
  });
  it('discards a response revoked while its final account check was pending', async () => {
    const f = fixture();
    let finish!: (current: boolean) => void;
    f.isCurrent.mockResolvedValueOnce(true).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    await f.feature.connect(request);
    const pending = f.feature.list(request);
    await vi.waitFor(() => expect(f.isCurrent).toHaveBeenCalledTimes(2));
    await f.feature.disconnect(request);
    finish(true);
    expect(await pending).toMatchObject({ ok: false, error: { kind: 'invalid_request' } });
  });
  it.each(['initial', 'final'] as const)(
    'withholds data on a transient %s account probe and retries with the existing grant',
    async (phase) => {
      const f = fixture();
      await f.feature.connect(request);
      if (phase === 'final') f.isCurrent.mockResolvedValueOnce(true);
      f.isCurrent.mockRejectedValueOnce(new Error('Account could not be verified.'));
      await expect(f.feature.list(request)).rejects.toThrow('Account could not be verified.');
      expect(f.list).toHaveBeenCalledTimes(phase === 'initial' ? 0 : 1);
      expect(await f.feature.describe(request)).toMatchObject({ value: { connected: true } });
      expect(await f.feature.list(request)).toEqual({ ok: true, value: page });
      expect(f.connectAccount).toHaveBeenCalledOnce();
    }
  );
  it('revokes confirmed provider access loss without letting an unavailable final probe mask it', async () => {
    const f = fixture();
    await f.feature.connect(request);
    f.isCurrent
      .mockResolvedValueOnce(true)
      .mockRejectedValue(new Error('Account could not be verified.'));
    f.list.mockResolvedValue({
      ok: false,
      error: { kind: 'unauthorized', message: 'Safe.', retryAt: null },
    });
    expect(await f.feature.list(request)).toMatchObject({
      ok: false,
      error: { kind: 'sign_in_required' },
    });
    expect(f.isCurrent).toHaveBeenCalledOnce();
    expect(await f.feature.describe(request)).toMatchObject({ value: { connected: false } });
    expect(await f.feature.list(request)).toMatchObject({ error: { kind: 'consent_required' } });
  });
  it.each(['unauthorized', 'forbidden', 'not_found'] as const)(
    'revokes a grant on definitive provider %s even when the account stays current',
    async (kind) => {
      const f = fixture();
      await f.feature.connect(request);
      f.list.mockResolvedValue({ ok: false, error: { kind, message: 'Safe.', retryAt: null } });
      expect(await f.feature.list(request)).toMatchObject({
        ok: false,
        error: { kind: 'sign_in_required' },
      });
      expect(await f.feature.describe(request)).toMatchObject({ value: { connected: false } });
    }
  );
  it.each(['unauthorized', 'forbidden', 'not_found'] as const)(
    'distinguishes partial %s from a deleted historical workflow resource',
    async (code) => {
      const f = fixture();
      await f.feature.connect(request);
      const value: PullRequestSnapshot = {
        pullRequest: {
          repository,
          repositoryId: 'TEST-repo',
          number: 3,
          title: 'TEST private PR',
          url: 'https://github.com/TEST/fixture/pull/3',
          author: 'TEST',
          headSha: 'a'.repeat(40),
          headBranch: 'topic',
          baseBranch: 'main',
          state: 'open',
          draft: false,
          createdAt: page.fetchedAt,
          updatedAt: page.fetchedAt,
        },
        checks: [],
        runs: [],
        reviews: [],
        merge: { mergeable: null, state: 'unknown' },
        coverage: {
          checks: 'complete',
          workflows: 'complete',
          jobs: 'partial',
          reviews: 'complete',
        },
        fetchedAt: page.fetchedAt,
        issues: [{ section: 'jobs', code, message: 'Safe.', retryAt: null }],
      };
      f.get.mockResolvedValue({ ok: true, value });
      const result = await f.feature.get({ ...request, number: 3 });
      expect(result.ok).toBe(code === 'not_found');
      expect(await f.feature.describe(request)).toMatchObject({
        value: { connected: code === 'not_found' },
      });
    }
  );
  it('aborts active reads when the shell retires the context', async () => {
    const f = fixture();
    await f.feature.connect(request);
    await f.feature.list(request);
    const signal = f.list.mock.calls[0][0].signal!;
    f.feature.reset();
    expect(signal.aborted).toBe(true);
    expect((await f.feature.list(request)).ok).toBe(false);
  });
  it('does not grant access if GitHub CLI is absent', async () => {
    const f = fixture();
    f.hasNativeAccount.mockReturnValue(false);
    expect(await f.feature.connect(request)).toMatchObject({
      ok: false,
      error: { kind: 'sign_in_required' },
    });
    expect(await f.feature.describe(request)).toMatchObject({ value: { connected: false } });
  });
  it('forgets every grant on disposal', async () => {
    const f = fixture();
    await f.feature.connect(request);
    f.feature.dispose();
    expect((await f.feature.list(request)).ok).toBe(false);
  });
  it.each(['disconnect', 'reset', 'dispose'] as const)(
    'aborts pending account authentication on %s and rejects its late result',
    async (action) => {
      const f = fixture();
      let finish!: () => void;
      let signal!: AbortSignal;
      const waiting = new Promise<void>((resolve) => {
        finish = resolve;
      });
      f.connectAccount.mockImplementationOnce(async (pendingSignal) => {
        signal = pendingSignal;
        await waiting;
        return {
          ok: true,
          value: {
            kind: 'cli',
            createReader: f.createReader,
            isCurrent: f.isCurrent,
            readRepositoryIdentity: f.readRepositoryIdentity,
          },
        };
      });
      const pending = f.feature.connect(request);
      await vi.waitFor(() => expect(f.connectAccount).toHaveBeenCalledOnce());
      if (action === 'disconnect') await f.feature.disconnect(request);
      else f.feature[action]();
      expect(signal.aborted).toBe(true);
      finish();
      expect((await pending).ok).toBe(false);
      expect(await f.feature.describe(request)).toMatchObject({ value: { connected: false } });
    }
  );
  it.each(['same', 'different'] as const)(
    'scopes overlapping connects to the %s repository',
    async (mode) => {
      const f = fixture();
      f.projects.resolve.mockImplementation(async (input = request) => ({
        ok: true,
        value: {
          repository: { ...repository, repo: input.projectId },
          scope: f.projects.currentScope(),
        },
      }));
      let finish!: () => void;
      let signal!: AbortSignal;
      const waiting = new Promise<void>((resolve) => {
        finish = resolve;
      });
      f.connectAccount.mockImplementationOnce(async (pendingSignal) => {
        signal = pendingSignal;
        await waiting;
        return {
          ok: true,
          value: {
            kind: 'cli',
            createReader: f.createReader,
            isCurrent: f.isCurrent,
            readRepositoryIdentity: f.readRepositoryIdentity,
          },
        };
      });
      const first = f.feature.connect(request);
      await vi.waitFor(() => expect(f.connectAccount).toHaveBeenCalledOnce());
      const other = mode === 'same' ? request : { ...request, projectId: 'TEST-other' };
      expect((await f.feature.connect(other)).ok).toBe(true);
      expect(signal.aborted).toBe(mode === 'same');
      finish();
      expect((await first).ok).toBe(mode === 'different');
      expect(await f.feature.describe(other)).toMatchObject({ value: { connected: true } });
    }
  );
  it.each([
    null,
    { ...request, operation: 'get', number: -1 },
    { ...request, operation: 'get', number: 1.5 },
    { ...request, operation: 'list', page: 0 },
    { ...request, operation: 'list', page: 1001 },
    { ...request, operation: 'shell', command: 'TEST' },
    { ...request, operation: 'describe', projectId: '\0' },
  ])('rejects unbounded or unrecognized transport request %j', (value) =>
    expect(isMonitorRequest(value)).toBe(false)
  );
});
