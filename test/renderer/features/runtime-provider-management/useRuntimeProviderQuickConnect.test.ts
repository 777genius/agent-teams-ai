import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  type RuntimeProviderQuickConnectDirectoryState,
  useRuntimeProviderQuickConnect,
} from '../../../../src/features/runtime-provider-management/renderer/hooks/useRuntimeProviderQuickConnect';
import {
  getRuntimeProviderConnectedCountObservation,
  getRuntimeProviderDirectoryCacheSnapshot,
  observeRuntimeProviderDirectoryRevision,
  publishRuntimeProviderDirectoryCache,
  resetRuntimeProviderDirectoryCacheForTests,
} from '../../../../src/features/runtime-provider-management/renderer/runtimeProviderDirectoryCache';

import type { RuntimeProviderManagementDirectoryResponse } from '../../../../src/features/runtime-provider-management/contracts';
import type { ElectronAPI } from '../../../../src/shared/types/api';

function directoryResponse(
  providerId = 'zai-coding-plan'
): RuntimeProviderManagementDirectoryResponse {
  return {
    schemaVersion: 1,
    runtimeId: 'opencode',
    directory: {
      runtimeId: 'opencode',
      totalCount: 1,
      returnedCount: 1,
      query: null,
      filter: 'all',
      limit: 250,
      cursor: null,
      nextCursor: null,
      entries: [
        {
          providerId,
          displayName: providerId,
          state: 'available',
          connectedAuthHint: null,
          setupKind: 'connect-api-key',
          ownership: [],
          recommended: false,
          modelCount: 5,
          authMethods: ['api'],
          defaultModelId: null,
          sources: ['seed'],
          sourceLabel: 'Agent Teams catalog',
          providerSource: null,
          detail: null,
          actions: [],
          metadata: {
            hasKnownModels: true,
            requiresManualConfig: false,
            supportedInlineAuth: true,
            configuredAuthless: false,
          },
        },
      ],
      diagnostics: [],
      fetchedAt: new Date(0).toISOString(),
    },
  };
}

describe('useRuntimeProviderQuickConnect', () => {
  let host: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let current: RuntimeProviderQuickConnectDirectoryState | null = null;
  let loadProviderDirectory: ReturnType<typeof vi.fn>;

  function Harness({
    enabled = true,
    refreshKey = 0,
    projectPath = '/tmp/test-project',
    runtimeRevision = null,
    connectionContextToken,
  }: {
    enabled?: boolean;
    refreshKey?: number;
    projectPath?: string;
    runtimeRevision?: string | null;
    connectionContextToken?: string;
  }) {
    current = useRuntimeProviderQuickConnect({
      enabled,
      refreshKey,
      projectPath,
      runtimeRevision,
      connectionContextToken,
    });
    return null;
  }

  async function renderHarness(props: Parameters<typeof Harness>[0] = {}): Promise<void> {
    await act(async () => root.render(React.createElement(Harness, props)));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
  }

  beforeEach(() => {
    resetRuntimeProviderDirectoryCacheForTests();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.useFakeTimers();
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    loadProviderDirectory = vi.fn(() => Promise.resolve(directoryResponse()));
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        runtimeProviderManagement: { loadProviderDirectory },
      } as unknown as ElectronAPI,
    });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    Reflect.deleteProperty(window, 'electronAPI');
    vi.unstubAllGlobals();
    vi.useRealTimers();
    resetRuntimeProviderDirectoryCacheForTests();
    current = null;
  });

  it('keeps selected account rows out of native caches and masks the old account during a source change', async () => {
    const revision = 'TEST-native-runtime';
    observeRuntimeProviderDirectoryRevision(revision);
    publishRuntimeProviderDirectoryCache({
      projectPath: '/tmp/test-project',
      entries: directoryResponse('native-provider').directory!.entries,
      fetchedAt: new Date().toISOString(),
      authoritative: true,
      runtimeRevision: revision,
    });
    loadProviderDirectory.mockResolvedValue(directoryResponse('managed-provider'));
    await renderHarness({ runtimeRevision: revision, connectionContextToken: 'TEST-managed' });
    expect(loadProviderDirectory).toHaveBeenLastCalledWith(
      expect.objectContaining({ connectionContextToken: 'TEST-managed' })
    );
    expect(current?.entries[0]?.providerId).toBe('managed-provider');
    expect(
      getRuntimeProviderDirectoryCacheSnapshot('/tmp/test-project')?.entries[0]?.providerId
    ).toBe('native-provider');
    expect(getRuntimeProviderConnectedCountObservation('/tmp/test-project')).toBeNull();
    let finish!: (response: RuntimeProviderManagementDirectoryResponse) => void;
    loadProviderDirectory.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    await renderHarness({ runtimeRevision: revision, connectionContextToken: 'TEST-other' });
    expect(current?.entries).toEqual([]);
    expect(loadProviderDirectory).toHaveBeenLastCalledWith(
      expect.objectContaining({ connectionContextToken: 'TEST-other' })
    );
    await act(async () => finish(directoryResponse('other-provider')));
    expect(current?.entries[0]?.providerId).toBe('other-provider');
  });

  it('revalidates the count when runtime identity settles after the first summary', async () => {
    const connected = directoryResponse();
    connected.directory!.entries[0]!.state = 'connected';
    connected.directory!.fetchedAt = new Date().toISOString();
    loadProviderDirectory.mockResolvedValue(connected);
    await renderHarness({ runtimeRevision: null });
    expect(getRuntimeProviderConnectedCountObservation('/tmp/test-project')).toBeNull();
    await renderHarness({ runtimeRevision: 'runtime-ready' });
    expect(getRuntimeProviderConnectedCountObservation('/tmp/test-project')).toMatchObject({
      connected: 1,
      runtimeRevision: 'runtime-ready',
    });
  });

  it('drops a warm cache when an initially unknown binary resolves to a different version', async () => {
    observeRuntimeProviderDirectoryRevision('runtime-old');
    publishRuntimeProviderDirectoryCache({
      projectPath: '/tmp/test-project',
      entries: directoryResponse('old-provider').directory!.entries,
      fetchedAt: '2026-11-03T16:00:00.000Z',
      authoritative: true,
      runtimeRevision: 'runtime-old',
    });
    await renderHarness({ enabled: false, runtimeRevision: null });
    // The hook mounted during a CLI version check and has no settled identity yet.
    loadProviderDirectory.mockResolvedValue(directoryResponse('new-provider'));
    await act(async () => {
      root.render(
        React.createElement(Harness, {
          enabled: true,
          runtimeRevision: 'runtime-new',
        })
      );
    });
    expect(current?.entries).toEqual([]);
    expect(current?.authoritativeLoaded).toBe(false);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(current?.entries.map((entry) => entry.providerId)).toEqual(['new-provider']);
    expect(getRuntimeProviderDirectoryCacheSnapshot('/tmp/test-project')?.runtimeRevision).toBe(
      'runtime-new'
    );
  });

  it('does not seed a new runtime with an old unmounted dashboard snapshot', async () => {
    observeRuntimeProviderDirectoryRevision('runtime-before-unmount');
    const oldEntry = directoryResponse('old-runtime-provider').directory!.entries[0]!;
    publishRuntimeProviderDirectoryCache({
      projectPath: '/tmp/test-project',
      entries: [oldEntry],
      fetchedAt: '2026-11-03T16:00:00.000Z',
      authoritative: true,
      runtimeRevision: 'runtime-before-unmount',
    });
    loadProviderDirectory.mockResolvedValue(directoryResponse('new-runtime-provider'));
    await act(async () => {
      root.render(React.createElement(Harness, { runtimeRevision: 'runtime-after-reopen' }));
    });
    expect(current?.entries).toEqual([]);
    expect(current?.authoritativeLoaded).toBe(false);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(current?.entries.map((entry) => entry.providerId)).toEqual(['new-runtime-provider']);
    expect(getRuntimeProviderDirectoryCacheSnapshot('/tmp/test-project')).toMatchObject({
      runtimeRevision: 'runtime-after-reopen',
      authoritative: false,
      entries: [{ providerId: 'new-runtime-provider' }],
    });
  });

  it('does not commit provider rows from the previous runtime while its replacement loads', async () => {
    const committedStates: RuntimeProviderQuickConnectDirectoryState[] = [];
    function RuntimeHarness({ runtimeRevision }: { runtimeRevision: string }) {
      const state = useRuntimeProviderQuickConnect({
        enabled: true,
        projectPath: '/tmp/test-project',
        runtimeRevision,
      });
      React.useLayoutEffect(() => {
        committedStates.push(state);
      });
      return null;
    }
    loadProviderDirectory.mockResolvedValueOnce(directoryResponse('old-runtime-provider'));
    await act(async () => {
      root.render(React.createElement(RuntimeHarness, { runtimeRevision: 'runtime-old' }));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(committedStates.at(-1)?.entries[0]?.providerId).toBe('old-runtime-provider');

    committedStates.length = 0;
    loadProviderDirectory.mockReturnValue(new Promise(() => undefined));
    await act(async () => {
      root.render(React.createElement(RuntimeHarness, { runtimeRevision: 'runtime-new' }));
    });

    expect(committedStates.length).toBeGreaterThan(0);
    expect(committedStates.every((state) => state.entries.length === 0)).toBe(true);
    expect(committedStates.every((state) => !state.loaded && state.authoritativePending)).toBe(
      true
    );
  });

  it('keeps the automatic dashboard directory on the passive summary route', async () => {
    loadProviderDirectory.mockResolvedValueOnce(directoryResponse('zai-coding-plan'));
    await act(async () => root.render(React.createElement(Harness)));
    expect(loadProviderDirectory).not.toHaveBeenCalled();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });

    expect(loadProviderDirectory).toHaveBeenCalledTimes(1);
    expect(loadProviderDirectory).toHaveBeenCalledWith({
      runtimeId: 'opencode',
      summary: true,
      projectPath: '/tmp/test-project',
      query: null,
      filter: 'all',
      limit: 100,
      cursor: null,
      refresh: false,
    });
    expect(current?.loaded).toBe(true);
    expect(current?.authoritativeLoaded).toBe(false);
    expect(current?.authoritativePending).toBe(false);
    expect(current?.entries[0]?.providerId).toBe('zai-coding-plan');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });

    expect(loadProviderDirectory).toHaveBeenCalledTimes(1);
    expect(getRuntimeProviderDirectoryCacheSnapshot('/tmp/test-project')).toMatchObject({
      authoritative: false,
      entries: [{ providerId: 'zai-coding-plan' }],
    });
  });

  it('uses a connected-only summary if the existing all-provider summary is truncated', async () => {
    const revision = JSON.stringify(['ready', '1.2.3', '/bin/opencode']);
    const all = directoryResponse('openrouter');
    all.directory!.totalCount = 200;
    all.directory!.nextCursor = '100';
    const connected = directoryResponse('openrouter');
    connected.directory!.filter = 'connected';
    connected.directory!.entries = [{ ...connected.directory!.entries[0], state: 'connected' }];
    connected.directory!.fetchedAt = new Date().toISOString();
    loadProviderDirectory.mockResolvedValueOnce(all).mockResolvedValueOnce(connected);

    await renderHarness({ runtimeRevision: revision });
    expect(loadProviderDirectory).toHaveBeenCalledTimes(2);
    expect(loadProviderDirectory.mock.calls[1]?.[0]).toMatchObject({
      summary: true,
      filter: 'connected',
      limit: 100,
      refresh: false,
    });
    expect(getRuntimeProviderConnectedCountObservation('/tmp/test-project')).toMatchObject({
      connected: 1,
      source: 'summary-connected',
      runtimeRevision: revision,
    });
    expect(getRuntimeProviderDirectoryCacheSnapshot('/tmp/test-project')?.entries).toMatchObject([
      { providerId: 'openrouter', state: 'available' },
    ]);
  });

  it('falls back to existing all-summary cards if the filtered probe fails', async () => {
    const revision = JSON.stringify(['ready', '1.2.3', '/bin/opencode']);
    const all = directoryResponse('openrouter');
    all.directory!.totalCount = 200;
    all.directory!.nextCursor = '100';
    loadProviderDirectory.mockResolvedValueOnce(all).mockResolvedValueOnce({
      schemaVersion: 1,
      runtimeId: 'opencode',
      error: { code: 'unsupported-action', message: 'Unknown filter', recoverable: true },
    });
    await renderHarness({ runtimeRevision: revision });
    expect(loadProviderDirectory).toHaveBeenCalledTimes(2);
    expect(current?.entries[0]?.providerId).toBe('openrouter');
    expect(getRuntimeProviderConnectedCountObservation('/tmp/test-project')).toBeNull();
  });

  it('does not query OpenCode while the prerequisite is unavailable', async () => {
    await act(async () => root.render(React.createElement(Harness, { enabled: false })));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(loadProviderDirectory).not.toHaveBeenCalled();
  });

  it('refreshes passive metadata after provider settings close', async () => {
    await act(async () => root.render(React.createElement(Harness)));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });

    await act(async () => root.render(React.createElement(Harness, { refreshKey: 1 })));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(loadProviderDirectory).toHaveBeenCalledTimes(2);
    expect(loadProviderDirectory.mock.calls[1]?.[0]).toMatchObject({
      summary: true,
      limit: 100,
      refresh: true,
    });
  });

  it('bypasses the cached directory once OpenCode becomes ready after an install', async () => {
    // Missing at startup: the grid is disabled and the runtime is unavailable.
    await renderHarness({ enabled: false, runtimeRevision: 'unavailable' });
    // Install starts: the readiness check warms the directory from the cache.
    await renderHarness({ enabled: true, runtimeRevision: null });
    await renderHarness({ enabled: false, runtimeRevision: null });
    expect(loadProviderDirectory).toHaveBeenCalledTimes(1);
    expect(loadProviderDirectory.mock.calls[0]?.[0]).toMatchObject({ refresh: false });

    loadProviderDirectory.mockResolvedValueOnce(directoryResponse('github-copilot'));
    await renderHarness({ enabled: true, runtimeRevision: '["ready","1.17.18","/opencode"]' });

    expect(loadProviderDirectory).toHaveBeenCalledTimes(2);
    expect(loadProviderDirectory.mock.calls[1]?.[0]).toMatchObject({ refresh: true });
    expect(current?.entries[0]?.providerId).toBe('github-copilot');

    await renderHarness({ enabled: true, runtimeRevision: '["ready","1.17.18","/opencode"]' });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(loadProviderDirectory).toHaveBeenCalledTimes(2);
  });

  it('keeps the settled runtime across a re-check and reloads only on a real change', async () => {
    const ready = '["ready","1.17.18","/opencode"]';
    // The first settled identity revalidates the previously unscoped summary.
    await renderHarness({ runtimeRevision: null });
    await renderHarness({ runtimeRevision: ready });
    // A re-check clears the status while it runs, then reports the same runtime.
    await renderHarness({ runtimeRevision: null });
    await renderHarness({ runtimeRevision: ready });
    await renderHarness({ runtimeRevision: ready });
    expect(loadProviderDirectory).toHaveBeenCalledTimes(2);
    expect(loadProviderDirectory.mock.calls[0]?.[0]).toMatchObject({ refresh: false });

    await renderHarness({ runtimeRevision: '["ready","1.18.0","/opencode"]' });
    expect(loadProviderDirectory).toHaveBeenCalledTimes(3);
    expect(loadProviderDirectory.mock.calls[2]?.[0]).toMatchObject({ refresh: true });
  });

  it('keeps a refresh request when the grid is disabled before the read starts', async () => {
    await renderHarness();
    // A re-check can briefly move OpenCode out of the ready gate.
    await act(async () => root.render(React.createElement(Harness, { refreshKey: 1 })));
    await act(async () =>
      root.render(React.createElement(Harness, { refreshKey: 1, enabled: false }))
    );
    expect(loadProviderDirectory).toHaveBeenCalledTimes(1);

    await renderHarness({ refreshKey: 1 });
    expect(loadProviderDirectory).toHaveBeenCalledTimes(2);
    expect(loadProviderDirectory.mock.calls[1]?.[0]).toMatchObject({ refresh: true });
  });

  it('surfaces directory errors without discarding the last successful entries', async () => {
    await act(async () => root.render(React.createElement(Harness)));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    loadProviderDirectory.mockResolvedValueOnce({
      schemaVersion: 1,
      runtimeId: 'opencode',
      error: { code: 'runtime-unhealthy', message: 'OpenCode probe failed', recoverable: true },
    });

    await act(async () => current?.refresh());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(current?.error).toBe('OpenCode probe failed');
    expect(current?.entries[0]?.providerId).toBe('zai-coding-plan');
  });

  it('reports a passive summary failure without escalating to live inventory', async () => {
    loadProviderDirectory.mockResolvedValueOnce({
      schemaVersion: 1,
      runtimeId: 'opencode',
      error: {
        code: 'runtime-unhealthy',
        message: 'OpenCode metadata is unavailable',
        recoverable: true,
      },
    });

    await act(async () => root.render(React.createElement(Harness)));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });

    expect(current?.error).toBe('OpenCode metadata is unavailable');
    expect(current?.authoritativePending).toBe(false);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });

    expect(loadProviderDirectory).toHaveBeenCalledTimes(1);
    expect(loadProviderDirectory.mock.calls[0]?.[0]).toMatchObject({ summary: true });
  });

  it('clears project-scoped provider entries before loading a different project', async () => {
    loadProviderDirectory
      .mockResolvedValueOnce(directoryResponse('openrouter'))
      .mockResolvedValueOnce(directoryResponse('vercel'));

    await act(async () =>
      root.render(React.createElement(Harness, { projectPath: '/tmp/project-a' }))
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(current?.entries[0]?.providerId).toBe('openrouter');

    await act(async () =>
      root.render(React.createElement(Harness, { projectPath: '/tmp/project-b' }))
    );
    expect(current?.entries).toEqual([]);
    expect(current?.loaded).toBe(false);
    expect(current?.authoritativePending).toBe(true);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(loadProviderDirectory.mock.calls[1]?.[0]).toMatchObject({
      projectPath: '/tmp/project-b',
    });
    expect(current?.entries[0]?.providerId).toBe('vercel');
  });

  it('does not publish an obsolete response after the picker closes and reopens', async () => {
    let resolveObsolete!: (value: RuntimeProviderManagementDirectoryResponse) => void;
    const obsoleteResponse = new Promise<RuntimeProviderManagementDirectoryResponse>((resolve) => {
      resolveObsolete = resolve;
    });
    loadProviderDirectory
      .mockReturnValueOnce(obsoleteResponse)
      .mockResolvedValueOnce(directoryResponse('github-copilot'));

    await act(async () => root.render(React.createElement(Harness)));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(current?.loading).toBe(true);

    await act(async () => root.render(React.createElement(Harness, { enabled: false })));
    expect(current?.loading).toBe(false);

    await act(async () => {
      resolveObsolete(directoryResponse('obsolete-provider'));
      await Promise.resolve();
    });
    expect(getRuntimeProviderDirectoryCacheSnapshot('/tmp/test-project')).toBeNull();

    await act(async () => root.render(React.createElement(Harness)));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(current?.entries[0]?.providerId).toBe('github-copilot');
    expect(
      getRuntimeProviderDirectoryCacheSnapshot('/tmp/test-project')?.entries[0]?.providerId
    ).toBe('github-copilot');
  });

  it('keeps project scopes isolated during a rapid A to B to A transition', async () => {
    let resolveProjectB!: (value: RuntimeProviderManagementDirectoryResponse) => void;
    const projectBResponse = new Promise<RuntimeProviderManagementDirectoryResponse>((resolve) => {
      resolveProjectB = resolve;
    });
    loadProviderDirectory
      .mockResolvedValueOnce(directoryResponse('project-a-provider'))
      .mockReturnValueOnce(projectBResponse);

    await act(async () =>
      root.render(React.createElement(Harness, { projectPath: '/tmp/project-a' }))
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(current?.entries[0]?.providerId).toBe('project-a-provider');

    await act(async () =>
      root.render(React.createElement(Harness, { projectPath: '/tmp/project-b' }))
    );
    expect(current?.entries).toEqual([]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    await act(async () =>
      root.render(React.createElement(Harness, { projectPath: '/tmp/project-a' }))
    );
    expect(current?.entries[0]?.providerId).toBe('project-a-provider');

    await act(async () => {
      resolveProjectB(directoryResponse('project-b-provider'));
      await Promise.resolve();
    });
    expect(current?.entries[0]?.providerId).toBe('project-a-provider');
    expect(getRuntimeProviderDirectoryCacheSnapshot('/tmp/project-b')).toBeNull();
  });
});
