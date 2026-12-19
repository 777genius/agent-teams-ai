import { afterEach, describe, expect, it, vi } from 'vitest';

import { refreshRuntimeProviderConnection } from '../../../../src/features/runtime-provider-management/renderer/hooks/refreshRuntimeProviderConnection';
import {
  getRuntimeProviderConnectedCountObservation,
  getRuntimeProviderDirectoryReadToken,
  invalidateRuntimeProviderDirectoryScopeReads,
  observeRuntimeProviderDirectoryRevision,
  publishRuntimeProviderConnectedCount,
  resetRuntimeProviderDirectoryCacheForTests,
} from '../../../../src/features/runtime-provider-management/renderer/runtimeProviderDirectoryCache';

const loadProviderDirectory = vi.hoisted(() => vi.fn());
vi.mock('@renderer/api', () => ({
  api: { runtimeProviderManagement: { loadProviderDirectory } },
}));

function deferredBoolean(): {
  promise: Promise<boolean>;
  resolve: (value: boolean) => void;
} {
  let complete!: (value: boolean) => void;
  const promise = new Promise<boolean>((resolve) => {
    complete = resolve;
  });
  return { promise, resolve: (value) => complete(value) };
}

describe('refreshRuntimeProviderConnection', () => {
  afterEach(() => {
    loadProviderDirectory.mockReset();
    resetRuntimeProviderDirectoryCacheForTests();
  });

  it('waits for both the provider view and directory before reporting refresh complete', async () => {
    const view = deferredBoolean();
    const directory = deferredBoolean();

    const refresh = refreshRuntimeProviderConnection({
      runtimeId: 'opencode',
      projectPath: '/tmp/TEST-project',
      runtimeRevision: null,
      directorySupported: false,
      isContextCurrent: () => true,
      isRuntimeRevisionCurrent: () => true,
      refreshExternal: async () => undefined,
      refreshView: () => view.promise,
      refreshDirectory: () => directory.promise,
    });

    let completed = false;
    void refresh.then(() => {
      completed = true;
    });

    await Promise.resolve();
    expect(completed).toBe(false);
    view.resolve(true);
    await Promise.resolve();
    expect(completed).toBe(false);
    directory.resolve(true);

    expect(await refresh).toBe('refreshed');
    expect(completed).toBe(true);
  });

  it('publishes a complete post-write summary without needing models or a successful full read', async () => {
    const projectPath = '/tmp/TEST-post-write-connected';
    const revision = 'runtime-v1';
    const entries = [
      { providerId: 'openrouter', displayName: 'OpenRouter', state: 'connected' },
      { providerId: 'xai', displayName: 'xAI', state: 'connected' },
      { providerId: 'local', displayName: 'Local', state: 'available' },
    ];
    loadProviderDirectory.mockResolvedValueOnce({
      schemaVersion: 1,
      runtimeId: 'opencode',
      directory: {
        runtimeId: 'opencode',
        entries,
        fetchedAt: new Date().toISOString(),
        filter: 'all',
        query: null,
        cursor: null,
        nextCursor: null,
        totalCount: entries.length,
        returnedCount: entries.length,
        diagnostics: [],
      },
    });
    const result = await refreshRuntimeProviderConnection({
      runtimeId: 'opencode', projectPath, runtimeRevision: revision,
      directorySupported: true,
      isContextCurrent: () => true, isRuntimeRevisionCurrent: () => true,
      refreshExternal: async () => true,
      refreshView: async () => true,
      refreshDirectory: async () => false,
    });
    expect(result).toBe('warning');
    expect(loadProviderDirectory).toHaveBeenCalledTimes(1);
    expect(getRuntimeProviderConnectedCountObservation(projectPath)).toMatchObject({
      connected: 2, runtimeRevision: revision, source: 'summary-all',
    });
  });

  it('starts post-mutation directory recovery after a failing shared summary', async () => {
    const projectPath = '/tmp/TEST-post-mutation-summary-failure';
    let resolveSummary!: (response: unknown) => void;
    loadProviderDirectory.mockImplementationOnce(
      () => new Promise((resolve) => { resolveSummary = resolve; })
    );
    const refreshDirectory = vi.fn(async () => true);
    const refresh = refreshRuntimeProviderConnection({
      runtimeId: 'opencode',
      projectPath,
      runtimeRevision: 'runtime-v1',
      directorySupported: true,
      isContextCurrent: () => true,
      isRuntimeRevisionCurrent: () => true,
      refreshExternal: async () => undefined,
      refreshView: async () => true,
      refreshDirectory,
    });

    await vi.waitFor(() => expect(loadProviderDirectory).toHaveBeenCalledOnce());
    const tokenBeforeFailure = getRuntimeProviderDirectoryReadToken(projectPath);
    expect(refreshDirectory).not.toHaveBeenCalled();
    resolveSummary({ error: { code: 'runtime-unhealthy', message: 'Summary read failed' } });

    expect(await refresh).toBe('warning');
    expect(refreshDirectory).toHaveBeenCalledOnce();
    expect(getRuntimeProviderDirectoryReadToken(projectPath)).not.toBe(tokenBeforeFailure);
  });

  it('keeps a replacement directory read valid when the view fails first', async () => {
    const projectPath = '/tmp/TEST-view-failure-does-not-invalidate-directory';
    const directory = deferredBoolean();
    const refreshDirectory = vi.fn(() => directory.promise);
    let completed = false;
    const refresh = refreshRuntimeProviderConnection({
      runtimeId: 'opencode',
      projectPath,
      runtimeRevision: null,
      directorySupported: false,
      isContextCurrent: () => true,
      isRuntimeRevisionCurrent: () => true,
      refreshExternal: async () => undefined,
      refreshView: async () => { throw new Error('View failed'); },
      refreshDirectory,
    }).then((value) => { completed = true; return value; });

    await vi.waitFor(() => expect(refreshDirectory).toHaveBeenCalledOnce());
    const token = getRuntimeProviderDirectoryReadToken(projectPath);
    await Promise.resolve();
    expect(completed).toBe(false);
    expect(getRuntimeProviderDirectoryReadToken(projectPath)).toBe(token);

    directory.resolve(true);
    expect(await refresh).toBe('warning');
    expect(getRuntimeProviderDirectoryReadToken(projectPath)).toBe(token);
  });

  it.each(['before-start', 'external-resolves', 'external-rejects', 'summary-resolves'] as const)(
    'does not let an old runtime refresh invalidate or restart reads for its replacement (%s)',
    async (phase) => {
      const projectPath = '/tmp/TEST-runtime-revision-refresh';
      let revision = 'runtime-old';
      observeRuntimeProviderDirectoryRevision(revision);
      let resolveExternal!: (value: boolean) => void;
      let rejectExternal!: (error: Error) => void;
      const external = new Promise<boolean>((resolve, reject) => {
        resolveExternal = resolve;
        rejectExternal = reject;
      });
      let resolveSummary!: (response: unknown) => void;
      loadProviderDirectory.mockImplementationOnce(
        () => new Promise((resolve) => { resolveSummary = resolve; })
      );
      const refreshExternal = vi.fn(() => external);
      const refreshView = vi.fn(async () => true);
      const refreshDirectory = vi.fn(async () => true);
      const publishReplacement = () => {
        revision = 'runtime-new';
        observeRuntimeProviderDirectoryRevision(revision);
        const readToken = getRuntimeProviderDirectoryReadToken(projectPath);
        publishRuntimeProviderConnectedCount({
          projectPath, readToken, connected: 3, runtimeRevision: revision,
          fetchedAt: new Date().toISOString(), source: 'summary-all',
        });
        return readToken;
      };
      let replacementToken: string | undefined;
      if (phase === 'before-start') replacementToken = publishReplacement();
      const refresh = refreshRuntimeProviderConnection({
        runtimeId: 'opencode', projectPath, runtimeRevision: 'runtime-old',
        directorySupported: phase === 'summary-resolves',
        isContextCurrent: () => true,
        isRuntimeRevisionCurrent: () => revision === 'runtime-old',
        refreshExternal, refreshView, refreshDirectory,
      });
      if (phase !== 'before-start') {
        await vi.waitFor(() => expect(refreshExternal).toHaveBeenCalledOnce());
        if (phase === 'summary-resolves') {
          await vi.waitFor(() => expect(loadProviderDirectory).toHaveBeenCalledOnce());
          resolveExternal(true);
          await Promise.resolve();
        }
        replacementToken = publishReplacement();
        if (phase === 'external-rejects') rejectExternal(new Error('Old runtime failed'));
        else if (phase === 'summary-resolves')
          resolveSummary({ error: { code: 'runtime-unhealthy', message: 'Old runtime failed' } });
        else resolveExternal(true);
      }

      expect(await refresh).toBe('stale');
      expect(refreshView).not.toHaveBeenCalled();
      expect(refreshDirectory).not.toHaveBeenCalled();
      expect(getRuntimeProviderDirectoryReadToken(projectPath)).toBe(replacementToken);
      expect(getRuntimeProviderConnectedCountObservation(projectPath)).toMatchObject({
        runtimeRevision: 'runtime-new', connected: 3,
      });
      if (phase === 'before-start') expect(refreshExternal).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['summary-error', 'project'],
    ['summary-reject', 'project'],
    ['external-reject', 'project'],
    ['directory-reject', 'project'],
    ['summary-error', 'global'],
    ['summary-reject', 'global'],
    ['external-reject', 'global'],
    ['directory-reject', 'global'],
    ['summary-error', 'current'],
    ['summary-reject', 'current'],
    ['external-reject', 'current'],
    ['directory-reject', 'current'],
  ] as const)(
    'fences a failed post-credential %s read against the %s generation',
    async (phase, scope) => {
      const projectPath = '/tmp/TEST-overlapping-credential-refresh';
      const revision = 'same-runtime';
      observeRuntimeProviderDirectoryRevision(revision);
      let rejectFailure!: (error: Error) => void;
      const failure = new Promise<never>((_, reject) => {
        rejectFailure = reject;
      });
      let resolveSummary!: (response: unknown) => void;
      const summaryResponse = new Promise<unknown>((resolve) => {
        resolveSummary = resolve;
      });
      loadProviderDirectory.mockImplementationOnce(() =>
        phase === 'summary-error' ? summaryResponse : failure
      );
      const refreshExternal = vi.fn(() =>
        phase === 'external-reject' ? failure : Promise.resolve(true)
      );
      const refreshDirectory = vi.fn(() =>
        phase === 'directory-reject' ? failure : Promise.resolve(true)
      );
      const refresh = refreshRuntimeProviderConnection({
        runtimeId: 'opencode',
        projectPath,
        runtimeRevision: revision,
        directorySupported: phase.startsWith('summary'),
        isContextCurrent: () => true,
        isRuntimeRevisionCurrent: () => true,
        refreshExternal,
        refreshView: async () => true,
        refreshDirectory,
      });

      const pendingRead =
        phase === 'external-reject'
          ? refreshExternal
          : phase === 'directory-reject'
            ? refreshDirectory
            : loadProviderDirectory;
      await vi.waitFor(() => expect(pendingRead).toHaveBeenCalledOnce());
      if (scope !== 'current') {
        invalidateRuntimeProviderDirectoryScopeReads(scope === 'global' ? null : projectPath);
      }
      const token = getRuntimeProviderDirectoryReadToken(projectPath);
      publishRuntimeProviderConnectedCount({
        projectPath,
        readToken: token,
        connected: 3,
        runtimeRevision: revision,
        fetchedAt: new Date().toISOString(),
        source: 'summary-all',
      });

      if (phase === 'summary-error') {
        resolveSummary({ error: { code: 'runtime-unhealthy', message: 'Summary failed' } });
      } else {
        rejectFailure(new Error('Read failed'));
      }

      expect(await refresh).toBe('warning');
      if (scope === 'current') {
        expect(getRuntimeProviderDirectoryReadToken(projectPath)).not.toBe(token);
        expect(getRuntimeProviderConnectedCountObservation(projectPath)).toBeNull();
      } else {
        expect(getRuntimeProviderDirectoryReadToken(projectPath)).toBe(token);
        expect(getRuntimeProviderConnectedCountObservation(projectPath)).toMatchObject({
          connected: 3,
          runtimeRevision: revision,
          source: 'summary-all',
        });
      }
    }
  );

  it.each(['project-switch', 'revision-switch', 'between-dispatches'] as const)(
    'refuses stale replacement reads at the actual microtask dispatch (%s)',
    async (phase) => {
      const projectPath = '/tmp/TEST-post-write-dispatch';
      let contextCurrent = true;
      let revision = 'runtime-old';
      observeRuntimeProviderDirectoryRevision(revision);
      const external = deferredBoolean();
      const replace = () => {
        if (phase === 'revision-switch') {
          revision = 'runtime-new';
          observeRuntimeProviderDirectoryRevision(revision);
        } else {
          contextCurrent = false;
        }
      };
      const refreshView = vi.fn(() => {
        if (phase === 'between-dispatches') replace();
        return true;
      });
      const refreshDirectory = vi.fn(async () => true);
      const refresh = refreshRuntimeProviderConnection({
        runtimeId: 'opencode',
        projectPath,
        runtimeRevision: 'runtime-old',
        directorySupported: false,
        isContextCurrent: () => contextCurrent,
        isRuntimeRevisionCurrent: () => revision === 'runtime-old',
        refreshExternal: () => external.promise,
        refreshView,
        refreshDirectory,
      });

      external.resolve(true);
      if (phase !== 'between-dispatches') {
        // The external continuation queues the settled-summary continuation.
        // Switch after that continuation checks currentness, but before its
        // queued view/directory callbacks actually dispatch.
        queueMicrotask(() => {
          queueMicrotask(replace);
        });
      }

      expect(await refresh).toBe('stale');
      expect(refreshView).toHaveBeenCalledTimes(phase === 'between-dispatches' ? 1 : 0);
      expect(refreshDirectory).not.toHaveBeenCalled();
    }
  );

  it('still starts the directory refresh when the provider view rejects', async () => {
    const refreshDirectory = vi.fn(async () => true);
    const result = await refreshRuntimeProviderConnection({
      runtimeId: 'opencode',
      projectPath: '/tmp/TEST-view-fails',
      runtimeRevision: null,
      directorySupported: false,
      isContextCurrent: () => true,
      isRuntimeRevisionCurrent: () => true,
      refreshExternal: async () => undefined,
      refreshView: async () => {
        throw new Error('View unavailable');
      },
      refreshDirectory,
    });
    expect(result).toBe('warning');
    expect(refreshDirectory).toHaveBeenCalledOnce();
  });
});
