import React, { act } from 'react';
import { createRoot as createReactRoot } from 'react-dom/client';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  completedOriginalConnectionNotice,
  decodeCompletedProviderConnection,
} from '../../../../src/features/runtime-provider-management/renderer/hooks/runtimeProviderConnectionUi';

const posthogMocks = vi.hoisted(() => ({
  capturePostHogEvent: vi.fn(),
}));

vi.mock('../../../../src/renderer/posthog', () => ({
  capturePostHogEvent: posthogMocks.capturePostHogEvent,
}));

import {
  type RuntimeProviderChangeKind,
  type RuntimeProviderManagementActions,
  type RuntimeProviderManagementState,
  useRuntimeProviderManagement,
} from '../../../../src/features/runtime-provider-management/renderer/hooks/useRuntimeProviderManagement';
import {
  getRuntimeProviderDirectoryCacheSnapshot,
  getRuntimeProviderDirectoryReadToken,
  invalidateRuntimeProviderDirectoryScopeReads,
  observeRuntimeProviderDirectoryRevision,
  publishRuntimeProviderDirectoryCache,
  resetRuntimeProviderDirectoryCacheForTests,
  useRuntimeProviderDirectoryCacheWithGlobalFallback,
} from '../../../../src/features/runtime-provider-management/renderer/runtimeProviderDirectoryCache';
import {
  getStoredCreateTeamModel,
  getStoredCreateTeamProvider,
} from '../../../../src/renderer/services/createTeamPreferences';

import type {
  RuntimeProviderConnectionDto,
  RuntimeProviderDirectoryEntryDto,
  RuntimeProviderManagementConnectInput,
  RuntimeProviderManagementConnectResponse,
  RuntimeProviderManagementDirectoryResponse,
  RuntimeProviderManagementModelsResponse,
  RuntimeProviderManagementModelTestResponse,
  RuntimeProviderManagementProviderResponse,
  RuntimeProviderManagementRuntimeId,
  RuntimeProviderManagementSetupFormResponse,
  RuntimeProviderManagementViewDto,
  RuntimeProviderManagementViewResponse,
} from '../../../../src/features/runtime-provider-management/contracts';
import type { ElectronAPI } from '../../../../src/shared/types/api';

function installRuntimeProviderManagementApi(
  response: RuntimeProviderManagementModelTestResponse
): void {
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    value: {
      runtimeProviderManagement: {
        testModel: vi.fn(() => Promise.resolve(response)),
      },
    } as unknown as ElectronAPI,
  });
}

function createRuntimeView(
  providers: readonly RuntimeProviderConnectionDto[] = []
): RuntimeProviderManagementViewDto {
  return {
    runtimeId: 'opencode',
    title: 'OpenCode',
    runtime: {
      state: 'ready',
      cliPath: '/opt/homebrew/bin/opencode',
      version: '1.0.0',
      managedProfile: 'active',
      localAuth: 'synced',
    },
    providers,
    configuredModels: [],
    projectPath: null,
    projectDefaultModel: null,
    allProjectsDefaultModel: null,
    defaultModelSource: null,
    defaultModel: null,
    fallbackModel: null,
    diagnostics: [],
  };
}

function captureViewLoadDiagnostics() {
  const raw: string[] = [];
  const debug = vi.spyOn(console, 'debug').mockImplementation((message: unknown) => {
    if (
      typeof message === 'string' &&
      message.startsWith('{"kind":"runtime-provider-view-load-v1",')
    ) {
      raw.push(message);
    }
  });
  return {
    raw,
    rows: () => raw.map((message) => JSON.parse(message) as Record<string, unknown>),
    restore: () => debug.mockRestore(),
  };
}

function createOpenAiLocalProvider(): RuntimeProviderConnectionDto {
  return {
    providerId: 'openai',
    displayName: 'OpenAI',
    state: 'connected',
    ownership: ['local'],
    recommended: true,
    modelCount: 12,
    defaultModelId: null,
    authMethods: ['oauth'],
    actions: [],
    detail: 'Connected via local OpenCode credential',
  };
}

function createOpenAiLocalDirectoryEntry(): RuntimeProviderDirectoryEntryDto {
  return {
    ...createOpenAiLocalProvider(),
    setupKind: 'connected',
    sources: ['opencode-provider'],
    sourceLabel: 'OpenCode catalog',
    providerSource: 'models.dev',
    metadata: {
      hasKnownModels: true,
      requiresManualConfig: false,
      supportedInlineAuth: false,
      configuredAuthless: false,
    },
  };
}

function createEmptyDirectoryResponse(
  query: string | null = null
): RuntimeProviderManagementDirectoryResponse {
  return {
    schemaVersion: 1,
    runtimeId: 'opencode',
    directory: {
      runtimeId: 'opencode',
      totalCount: 0,
      returnedCount: 0,
      query,
      filter: 'all',
      limit: 50,
      cursor: null,
      nextCursor: null,
      entries: [],
      diagnostics: [],
      fetchedAt: new Date(0).toISOString(),
    },
  };
}

describe('useRuntimeProviderManagement', () => {
  const roots = new Set<ReturnType<typeof createReactRoot>>();
  let host: HTMLDivElement;
  let state: RuntimeProviderManagementState | null = null;
  let actions: RuntimeProviderManagementActions | null = null;

  function createRoot(container: HTMLDivElement): ReturnType<typeof createReactRoot> {
    const root = createReactRoot(container);
    roots.add(root);
    return root;
  }

  function Harness(): React.ReactElement {
    const hook = useRuntimeProviderManagement({
      runtimeId: 'opencode',
      enabled: false,
    });
    state = hook[0];
    actions = hook[1];
    return React.createElement('div');
  }

  function EnabledHarness(props: {
    projectPath?: string | null;
    bundledRuntimeVersion?: string;
  }): React.ReactElement {
    const hook = useRuntimeProviderManagement({
      runtimeId: 'opencode',
      enabled: true,
      projectPath: props.projectPath,
      bundledRuntimeVersion: props.bundledRuntimeVersion,
    });
    state = hook[0];
    actions = hook[1];
    return React.createElement('div');
  }

  function ConfigurableHarness(props: {
    enabled: boolean;
    runtimeId?: RuntimeProviderManagementRuntimeId;
    connectionContextToken?: string;
    directoryPageSize?: number;
    directorySummaryOnEnable?: boolean;
    reuseCachedFullDirectory?: boolean;
    runtimeRevision?: string | null;
    projectPath?: string | null;
    loadViewOnEnable?: boolean;
    preserveViewRequestOnDisable?: boolean;
    searchDirectoryOnQueryChange?: boolean;
    initialProviderId?: string | null;
    initialProviderAction?: 'connect' | 'reconnect' | 'select' | null;
    bundledRuntimeVersion?: string;
    onProviderChanged?: (
      changeKind: RuntimeProviderChangeKind
    ) => Promise<boolean | void> | boolean | void;
  }): React.ReactElement {
    const hook = useRuntimeProviderManagement({
      runtimeId: props.runtimeId ?? 'opencode',
      connectionContextToken: props.connectionContextToken,
      enabled: props.enabled,
      directoryPageSize: props.directoryPageSize,
      directorySummaryOnEnable: props.directorySummaryOnEnable,
      reuseCachedFullDirectory: props.reuseCachedFullDirectory,
      runtimeRevision: props.runtimeRevision,
      projectPath: props.projectPath,
      loadViewOnEnable: props.loadViewOnEnable,
      preserveViewRequestOnDisable: props.preserveViewRequestOnDisable,
      searchDirectoryOnQueryChange: props.searchDirectoryOnQueryChange,
      initialProviderId: props.initialProviderId,
      initialProviderAction: props.initialProviderAction,
      bundledRuntimeVersion: props.bundledRuntimeVersion,
      onProviderChanged: props.onProviderChanged,
    });
    state = hook[0];
    actions = hook[1];
    return React.createElement('div');
  }

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    if (typeof window.localStorage?.clear !== 'function') {
      const memory = new Map<string, string>();
      vi.stubGlobal('localStorage', {
        get length() {
          return memory.size;
        },
        clear: () => memory.clear(),
        getItem: (key: string) => memory.get(key) ?? null,
        key: (index: number) => [...memory.keys()][index] ?? null,
        removeItem: (key: string) => {
          memory.delete(key);
        },
        setItem: (key: string, value: string) => {
          memory.set(key, value);
        },
      });
    }
    host = document.createElement('div');
    document.body.appendChild(host);
    window.localStorage.clear();
    posthogMocks.capturePostHogEvent.mockClear();
    state = null;
    actions = null;
  });

  it.each([
    { operation: 'connect', projectPath: null, authoritative: false },
    {
      operation: 'connect',
      projectPath: '/tmp/TEST-connected-provider-cache',
      authoritative: false,
    },
    {
      operation: 'connect',
      projectPath: '/tmp/TEST-connected-provider-cache',
      authoritative: true,
    },
    { operation: 'forget', projectPath: null, authoritative: false },
    {
      operation: 'forget',
      projectPath: '/tmp/TEST-connected-provider-cache',
      authoritative: false,
    },
    { operation: 'forget', projectPath: '/tmp/TEST-connected-provider-cache', authoritative: true },
  ])(
    'refreshes shared provider metadata after filtered $operation ($projectPath, full=$authoritative)',
    async ({ operation, projectPath, authoritative }) => {
      const disconnected = {
        ...createOpenAiLocalDirectoryEntry(),
        state: 'not-connected' as const,
      };
      const connected = { ...createOpenAiLocalProvider(), ownership: ['managed'] as const };
      const connectedEntry = { ...createOpenAiLocalDirectoryEntry(), ...connected };
      const unrelated = { ...disconnected, providerId: 'unrelated', displayName: 'Unrelated' };
      const initial = {
        entries:
          operation === 'forget'
            ? [connectedEntry, unrelated]
            : authoritative
              ? [disconnected, unrelated]
              : [unrelated],
        fetchedAt: '2026-11-04T09:00:00.000Z',
        authoritative,
      };
      publishRuntimeProviderDirectoryCache({ projectPath, ...initial });
      publishRuntimeProviderDirectoryCache({ projectPath: '/tmp/TEST-other-project', ...initial });
      let connectedNow = operation === 'forget';
      let pendingSummary: Promise<RuntimeProviderManagementDirectoryResponse> | null = null;
      const loadProviderDirectory = vi.fn(
        async (input: { summary?: boolean; query?: string | null }) =>
          input.summary && pendingSummary
            ? pendingSummary
            : {
                ...createEmptyDirectoryResponse(input.query),
                directory: {
                  ...createEmptyDirectoryResponse(input.query).directory!,
                  entries: !input.query
                    ? [connectedNow ? connectedEntry : disconnected, unrelated]
                    : [connectedNow ? connectedEntry : disconnected],
                  totalCount: !input.query ? 2 : 1,
                  fetchedAt: '2026-11-04T10:00:00.000Z',
                },
              }
      );
      Object.defineProperty(window, 'electronAPI', {
        configurable: true,
        value: {
          runtimeProviderManagement: {
            loadProviderDirectory,
            loadSetupForm: vi.fn(async () => ({
              schemaVersion: 1,
              runtimeId: 'opencode',
              setupForm: {
                runtimeId: 'opencode',
                providerId: 'openai',
                displayName: 'OpenAI',
                method: 'api',
                supported: true,
                title: 'Connect OpenAI',
                description: null,
                submitLabel: 'Connect',
                disabledReason: null,
                source: 'curated',
                secret: null,
                prompts: [],
              },
            })),
            connectProvider: vi.fn(async () => {
              connectedNow = true;
              return { schemaVersion: 1, runtimeId: 'opencode', provider: connected };
            }),
            forgetCredential: vi.fn(async () => {
              connectedNow = false;
              return { schemaVersion: 1, runtimeId: 'opencode', provider: disconnected };
            }),
          },
        },
      });
      let observedConnected = false;
      function CacheSubscriber(): React.ReactElement {
        const cache = useRuntimeProviderDirectoryCacheWithGlobalFallback(
          projectPath ?? '/tmp/TEST-selector-project'
        );
        observedConnected =
          cache?.entries.some(
            (entry) => entry.providerId === 'openai' && entry.state === 'connected'
          ) ?? false;
        return React.createElement('div');
      }
      const root = createRoot(host);
      await act(async () => {
        root.render(
          React.createElement(
            React.Fragment,
            null,
            React.createElement(ConfigurableHarness, {
              enabled: true,
              // This matrix verifies summary refreshes, not full catalog hydration.
              directorySummaryOnEnable: true,
              loadViewOnEnable: false,
              projectPath,
            }),
            React.createElement(CacheSubscriber)
          )
        );
      });
      act(() => actions?.setProviderQuery('openai'));
      await act(async () => {
        await vi.waitFor(() => expect(state?.providerQuery).toBe('openai'));
      });
      const prepareConnection = async () => {
        if (operation === 'connect') {
          act(() => actions?.startConnect('openai'));
          await act(async () => {
            await Promise.resolve();
          });
        }
      };
      const mutateCredential = () =>
        operation === 'connect'
          ? actions?.submitConnect('openai')
          : actions?.forgetProvider('openai');
      await prepareConnection();
      await act(async () => {
        await mutateCredential();
      });
      expect(observedConnected).toBe(operation === 'connect');
      expect(loadProviderDirectory).toHaveBeenCalledWith({
        runtimeId: 'opencode',
        summary: true,
        projectPath,
        query: null,
        filter: 'all',
        limit: 100,
        cursor: null,
        refresh: true,
      });
      expect(
        getRuntimeProviderDirectoryCacheSnapshot(projectPath)?.entries.map(
          (entry) => entry.providerId
        )
      ).toEqual(['openai', 'unrelated']);
      expect(getRuntimeProviderDirectoryCacheSnapshot(projectPath)?.authoritative).toBe(
        authoritative
      );
      expect(
        getRuntimeProviderDirectoryCacheSnapshot('/tmp/TEST-other-project')?.entries.find(
          (entry) => entry.providerId === 'unrelated'
        )?.state
      ).toBe('not-connected');
      expect(state?.providerQuery).toBe('openai');
      expect(state?.directoryEntries.map((entry) => entry.providerId)).toEqual(['openai']);

      // A response from the previous project must not overwrite either scope.
      const connectedSnapshot = getRuntimeProviderDirectoryCacheSnapshot(projectPath);
      let resolveSummary!: (response: RuntimeProviderManagementDirectoryResponse) => void;
      pendingSummary = new Promise((resolve) => {
        resolveSummary = resolve;
      });
      await prepareConnection();
      let submit!: Promise<unknown>;
      await act(async () => {
        submit = Promise.resolve(mutateCredential());
        await Promise.resolve();
      });
      await act(async () => {
        root.render(
          React.createElement(
            React.Fragment,
            null,
            React.createElement(ConfigurableHarness, {
              enabled: false,
              loadViewOnEnable: false,
              projectPath: '/tmp/TEST-other-project',
            }),
            React.createElement(CacheSubscriber)
          )
        );
      });
      await act(async () => {
        resolveSummary({
          ...createEmptyDirectoryResponse(),
          directory: {
            ...createEmptyDirectoryResponse().directory!,
            entries: [disconnected],
            fetchedAt: '2026-11-04T11:00:00.000Z',
          },
        });
        await submit;
      });
      expect(getRuntimeProviderDirectoryCacheSnapshot(projectPath)).toBe(connectedSnapshot);
      expect(getRuntimeProviderDirectoryCacheSnapshot('/tmp/TEST-other-project')?.entries).toEqual(
        initial.entries
      );
    }
  );

  it.each(['connect', 'forget'])(
    'skips unsupported shared directory reads after %s without a refresh warning',
    async (operation) => {
      const provider = createOpenAiLocalProvider();
      const unsupported: RuntimeProviderManagementDirectoryResponse = {
        schemaVersion: 1,
        runtimeId: 'opencode',
        error: { code: 'unsupported-action', message: 'Unknown command', recoverable: true },
      };
      let finishDirectory!: (response: RuntimeProviderManagementDirectoryResponse) => void;
      const loadProviderDirectory = vi
        .fn()
        .mockReturnValueOnce(
          new Promise<RuntimeProviderManagementDirectoryResponse>((resolve) => {
            finishDirectory = resolve;
          })
        )
        .mockResolvedValue(unsupported);
      Object.defineProperty(window, 'electronAPI', {
        configurable: true,
        value: {
          runtimeProviderManagement: {
            loadProviderDirectory,
            loadSetupForm: vi.fn(async () => ({
              schemaVersion: 1,
              runtimeId: 'opencode',
              setupForm: {
                runtimeId: 'opencode',
                providerId: 'openai',
                displayName: 'OpenAI',
                method: 'api',
                supported: true,
                title: 'Connect OpenAI',
                description: null,
                submitLabel: 'Connect',
                disabledReason: null,
                source: 'curated',
                secret: null,
                prompts: [],
              },
            })),
            connectProvider: vi.fn(async () => ({
              schemaVersion: 1,
              runtimeId: 'opencode',
              provider,
            })),
            forgetCredential: vi.fn(async () => ({
              schemaVersion: 1,
              runtimeId: 'opencode',
              provider,
            })),
          },
        },
      });
      const root = createRoot(host);
      await act(async () => {
        root.render(
          React.createElement(ConfigurableHarness, {
            enabled: true,
            loadViewOnEnable: false,
            projectPath: '/tmp/TEST-unsupported-directory',
          })
        );
      });
      await act(async () => {
        await vi.waitFor(() => expect(loadProviderDirectory).toHaveBeenCalledOnce());
        finishDirectory(unsupported);
      });
      expect(state?.directorySupported).toBe(false);
      const initialDirectoryCalls = loadProviderDirectory.mock.calls.length;
      if (operation === 'connect') {
        act(() => actions?.startConnect('openai'));
        await act(async () => {
          await Promise.resolve();
        });
      }
      await act(async () => {
        if (operation === 'connect') await actions?.submitConnect('openai');
        else await actions?.forgetProvider('openai');
      });
      expect(loadProviderDirectory).toHaveBeenCalledTimes(initialDirectoryCalls);
      expect(state?.warningMessage).toBeNull();
      expect(state?.successMessage).toBe(
        operation === 'connect'
          ? 'OpenAI connected. Model execution was not verified during setup.'
          : 'Managed credential removed. Provider remains connected through local OpenCode credentials.'
      );
    }
  );

  afterEach(async () => {
    // Removing DOM alone leaves effects alive and able to overwrite the next test's state.
    await act(async () => {
      for (const root of roots) root.unmount();
    });
    roots.clear();

    Reflect.deleteProperty(window, 'electronAPI');
    document.body.innerHTML = '';
    resetRuntimeProviderDirectoryCacheForTests();
    vi.unstubAllGlobals();
  });

  it.each(['startConnect', 'startReconnect', 'closeModelPicker', 'switchProvider'] as const)(
    'cancels all active probe attempts when %s closes the picker',
    async (action) => {
      let resolve!: (response: RuntimeProviderManagementModelTestResponse) => void;
      const onProviderChanged = vi.fn();
      const cancelModelTest = vi.fn(async () => ({ ok: true }));
      Object.defineProperty(window, 'electronAPI', {
        configurable: true,
        value: {
          runtimeProviderManagement: {
            testModel: vi.fn(
              () =>
                new Promise<RuntimeProviderManagementModelTestResponse>((done) => {
                  resolve = done;
                })
            ),
            cancelModelTest,
            loadSetupForm: vi.fn(async () => ({
              schemaVersion: 1,
              runtimeId: 'opencode',
              setupForm: null,
            })),
          },
        },
      });
      const root = createRoot(host);
      await act(async () => {
        root.render(
          React.createElement(ConfigurableHarness, {
            enabled: false,
            projectPath: '/tmp/TEST-same-project',
            onProviderChanged,
          })
        );
      });
      await act(async () => {
        void actions?.testModel('test', 'a');
      });
      await act(async () => {
        if (action === 'switchProvider') actions?.openModelPicker('next-provider', 'use');
        else actions?.[action]('test');
      });
      expect(cancelModelTest).toHaveBeenCalledExactlyOnceWith({
        requestGroupId: 'runtime-provider-management:opencode:model-test:test:a:1',
      });
      expect(state?.testingModelIds).toEqual([]);
      await act(async () => {
        resolve({
          schemaVersion: 1,
          runtimeId: 'opencode',
          result: {
            providerId: 'test',
            modelId: 'a',
            ok: true,
            availability: 'available',
            message: 'Late success',
            diagnostics: [],
          },
        });
      });
      expect(state?.modelResults.a).toBeUndefined();
      expect(onProviderChanged).toHaveBeenCalledExactlyOnceWith('model_tested');
    }
  );

  it('stops only one probe and ignores its late response after immediate restart', async () => {
    const pending: ((value: RuntimeProviderManagementModelTestResponse) => void)[] = [];
    const cancelModelTest = vi.fn(async () => ({ ok: true }));
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        runtimeProviderManagement: {
          testModel: vi.fn(
            () =>
              new Promise<RuntimeProviderManagementModelTestResponse>((resolve) =>
                pending.push(resolve)
              )
          ),
          cancelModelTest,
        },
      },
    });
    const root = createRoot(host);
    await act(async () => {
      root.render(React.createElement(Harness));
    });
    const response = (modelId: string): RuntimeProviderManagementModelTestResponse => ({
      schemaVersion: 1,
      runtimeId: 'opencode',
      result: {
        providerId: 'test',
        modelId,
        ok: true,
        availability: 'available',
        message: 'Passed',
        diagnostics: [],
      },
    });
    await act(async () => {
      void actions?.testModel('test', 'a');
      void actions?.testModel('test', 'b');
    });
    await act(async () => {
      expect(await actions?.stopModelTest?.('test', 'a')).toBe(true);
    });
    expect(cancelModelTest).toHaveBeenCalledWith({
      requestGroupId: 'runtime-provider-management:opencode:model-test:test:a:1',
    });
    expect(state?.testingModelIds).toEqual(['b']);
    expect(state?.cancelledModelTestIds).toEqual(['a']);
    expect(state?.modelResults.a).toBeUndefined();
    await act(async () => {
      void actions?.testModel('test', 'a');
    });
    expect(state?.cancelledModelTestIds).toEqual([]);
    const restartedAt = state?.modelTestStartedAt?.a;
    await act(async () => {
      pending[0](response('a'));
    });
    expect(state?.testingModelIds).toEqual(['b', 'a']);
    expect(state?.modelTestStartedAt?.a).toBe(restartedAt);
    expect(state?.modelResults.a).toBeUndefined();
    await act(async () => {
      pending[1](response('b'));
      pending[2](response('a'));
    });
    expect(state?.testingModelIds).toEqual([]);
    expect(state?.modelResults.a?.ok).toBe(true);
    await act(async () => {
      void actions?.testModel('test', 'a');
    });
    await act(async () => {
      expect(await actions?.stopModelTest?.('test', 'a')).toBe(true);
    });
    expect(state?.cancelledModelTestIds).toEqual(['a']);
    expect(state?.modelResults.a?.ok).toBe(true);
    await act(async () => {
      pending[3](response('a'));
    });
    expect(state?.cancelledModelTestIds).toEqual(['a']);

    await act(async () => root.unmount());
  });

  it('keeps the probe running when stop is rejected', async () => {
    let resolve!: (response: RuntimeProviderManagementModelTestResponse) => void;
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        runtimeProviderManagement: {
          testModel: vi.fn(
            () =>
              new Promise<RuntimeProviderManagementModelTestResponse>((done) => {
                resolve = done;
              })
          ),
          cancelModelTest: vi.fn(async () => ({ ok: false, error: 'Cannot stop' })),
        },
      },
    });
    const root = createRoot(host);
    await act(async () => {
      root.render(React.createElement(Harness));
    });
    await act(async () => {
      void actions?.testModel('test', 'a');
    });
    await act(async () => {
      expect(await actions?.stopModelTest?.('test', 'a')).toBe(false);
    });
    expect(state?.testingModelIds).toEqual(['a']);
    expect(state?.error).toBe('Cannot stop');
    await act(async () => {
      resolve({
        schemaVersion: 1,
        runtimeId: 'opencode',
        result: {
          providerId: 'test',
          modelId: 'a',
          ok: true,
          availability: 'available',
          message: 'Passed',
          diagnostics: [],
        },
      });
    });
    expect(state?.modelResults.a?.ok).toBe(true);
    await act(async () => root.unmount());
  });

  it('uses a clicked model as the app default for new teams without a global success banner', async () => {
    const modelId = 'openrouter/openai/gpt-oss-20b:free';
    const root = createRoot(host);
    await act(async () => {
      root.render(React.createElement(Harness));
      await Promise.resolve();
    });

    act(() => {
      actions?.useModelForNewTeams(modelId);
    });

    expect(state?.selectedModelId).toBe(modelId);
    expect(state?.successMessage).toBeNull();
    expect(getStoredCreateTeamProvider()).toBe('opencode');
    expect(getStoredCreateTeamModel('opencode')).toBe(modelId);
  });

  it('opens only the public GitHub device-login URL from OAuth progress', async () => {
    const openExternal = vi.fn(async () => ({ success: true }));
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: { openExternal } as unknown as ElectronAPI,
    });
    const root = createRoot(host);
    await act(async () => {
      root.render(React.createElement(Harness));
      await Promise.resolve();
    });

    await act(async () => {
      await actions?.openOAuthAuthorizationUrl('https://github.com/login/device');
      await actions?.openOAuthAuthorizationUrl('https://example.com/login/device?token=secret');
    });

    expect(openExternal).toHaveBeenCalledTimes(1);
    expect(openExternal).toHaveBeenCalledWith('https://github.com/login/device');
  });

  it('passes projectPath to the runtime provider management API', async () => {
    const loadView = vi.fn(() =>
      Promise.resolve({
        schemaVersion: 1,
        runtimeId: 'opencode',
        view: createRuntimeView(),
      })
    );
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        runtimeProviderManagement: {
          loadView,
        },
      } as unknown as ElectronAPI,
    });

    const root = createRoot(host);
    await act(async () => {
      root.render(React.createElement(EnabledHarness, { projectPath: '/tmp/project-a' }));
      await Promise.resolve();
    });

    expect(loadView).toHaveBeenCalledWith({
      runtimeId: 'opencode',
      projectPath: '/tmp/project-a',
    });

    await act(async () => {
      root.unmount();
    });
  });

  it('defers the full managed view until explicitly requested', async () => {
    const loadView = vi.fn(() =>
      Promise.resolve({
        schemaVersion: 1 as const,
        runtimeId: 'opencode' as const,
        view: createRuntimeView(),
      })
    );
    const loadProviderDirectory = vi.fn(() => Promise.resolve(createEmptyDirectoryResponse()));
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        runtimeProviderManagement: {
          loadView,
          loadProviderDirectory,
        },
      } as unknown as ElectronAPI,
    });

    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(ConfigurableHarness, {
          enabled: true,
          directoryPageSize: 100,
          loadViewOnEnable: false,
        })
      );
      await Promise.resolve();
    });
    await act(async () => {
      await vi.waitFor(() => expect(loadProviderDirectory).toHaveBeenCalledTimes(1));
    });

    expect(loadView).not.toHaveBeenCalled();
    expect(loadProviderDirectory).toHaveBeenLastCalledWith(expect.objectContaining({ limit: 100 }));

    await act(async () => {
      await actions?.refreshDirectory();
    });

    expect(loadView).not.toHaveBeenCalled();
    expect(loadProviderDirectory).toHaveBeenLastCalledWith(
      expect.objectContaining({ refresh: true })
    );

    await act(async () => {
      await actions?.refresh();
    });

    expect(loadView).toHaveBeenCalledTimes(1);
    expect(state?.view?.runtime.version).toBe('1.0.0');
  });

  it('opens a deep-linked provider setup after the directory row is ready', async () => {
    let resolveDirectory: ((response: RuntimeProviderManagementDirectoryResponse) => void) | null =
      null;
    const loadProviderDirectory = vi.fn(
      () =>
        new Promise<RuntimeProviderManagementDirectoryResponse>((resolve) => {
          resolveDirectory = resolve;
        })
    );
    const loadSetupForm = vi.fn(() =>
      Promise.resolve({
        schemaVersion: 1 as const,
        runtimeId: 'opencode' as const,
        setupForm: {
          runtimeId: 'opencode' as const,
          providerId: 'xai',
          displayName: 'xAI',
          method: 'oauth' as const,
          supported: true,
          title: 'Connect xAI',
          description: 'Sign in with SuperGrok',
          submitLabel: 'Continue in browser',
          disabledReason: null,
          source: 'oauth' as const,
          secret: null,
          prompts: [],
          authOptions: [
            {
              id: 'oauth:0',
              method: 'oauth' as const,
              methodIndex: 0,
              label: 'xAI Grok OAuth (SuperGrok Subscription)',
              supported: true,
              disabledReason: null,
              secret: null,
              prompts: [],
            },
          ],
          defaultAuthOptionId: 'oauth:0',
        },
      })
    );
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        runtimeProviderManagement: { loadProviderDirectory, loadSetupForm },
      } as unknown as ElectronAPI,
    });

    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(ConfigurableHarness, {
          enabled: true,
          loadViewOnEnable: false,
          directorySummaryOnEnable: true,
          searchDirectoryOnQueryChange: false,
          initialProviderId: 'xai',
          initialProviderAction: 'connect',
        })
      );
      await Promise.resolve();
    });
    await act(async () => {
      await vi.waitFor(() => expect(loadProviderDirectory).toHaveBeenCalledTimes(1));
    });
    expect(loadProviderDirectory).toHaveBeenCalledWith(expect.objectContaining({ summary: true }));
    expect(loadSetupForm).not.toHaveBeenCalled();

    await act(async () => {
      resolveDirectory?.({
        schemaVersion: 1,
        runtimeId: 'opencode',
        directory: {
          runtimeId: 'opencode',
          totalCount: 1,
          returnedCount: 1,
          query: null,
          filter: 'all',
          limit: 50,
          cursor: null,
          nextCursor: null,
          entries: [
            {
              providerId: 'xai',
              displayName: 'xAI',
              state: 'available',
              connectedAuthHint: null,
              setupKind: 'connect-oauth',
              ownership: [],
              recommended: false,
              modelCount: 9,
              authMethods: ['oauth'],
              defaultModelId: null,
              sources: ['opencode-provider'],
              sourceLabel: 'OpenCode catalog',
              providerSource: 'custom',
              detail: 'App-managed OAuth setup is available for this provider',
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
          fetchedAt: '2026-07-10T00:00:00.000Z',
        },
      });
      await Promise.resolve();
    });
    await act(async () => {
      await vi.waitFor(() => expect(loadSetupForm).toHaveBeenCalledTimes(1));
    });

    expect(loadSetupForm).toHaveBeenCalledWith({
      runtimeId: 'opencode',
      providerId: 'xai',
      projectPath: null,
    });
    expect(state?.activeFormProviderId).toBe('xai');
    expect(state?.setupForm?.defaultAuthOptionId).toBe('oauth:0');
    await act(async () => root.unmount());
  });

  it('reloads a requested Models view when native runtime identity settles', async () => {
    const loadView = vi.fn(() =>
      Promise.resolve({
        schemaVersion: 1 as const,
        runtimeId: 'opencode' as const,
        view: createRuntimeView(),
      })
    );
    const loadProviderDirectory = vi.fn(() => Promise.resolve(createEmptyDirectoryResponse()));
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        runtimeProviderManagement: { loadView, loadProviderDirectory },
      } as unknown as ElectronAPI,
    });
    const root = createRoot(host);
    const render = async (runtimeRevision: string | null) => {
      await act(async () => {
        root.render(
          React.createElement(ConfigurableHarness, {
            enabled: true,
            loadViewOnEnable: false,
            directorySummaryOnEnable: true,
            runtimeRevision,
          })
        );
        await Promise.resolve();
      });
    };
    await render(null);
    expect(loadView).not.toHaveBeenCalled();
    await act(async () => {
      await actions?.refresh();
    });
    expect(loadView).toHaveBeenCalledTimes(1);
    expect(state?.view).not.toBeNull();

    await render('["ready","1.19.4","/opencode"]');
    await act(async () => {
      await vi.waitFor(() => expect(loadView).toHaveBeenCalledTimes(2));
    });
    expect(state?.view?.title).toBe('OpenCode');
    await act(async () => root.unmount());
  });

  it('reopens a pending deep-linked Connect when native runtime identity settles', async () => {
    const entry: RuntimeProviderDirectoryEntryDto = {
      ...createOpenAiLocalDirectoryEntry(),
      providerId: 'xai',
      displayName: 'xAI',
      state: 'available',
      setupKind: 'connect-oauth',
      ownership: [],
      authMethods: ['oauth'],
    };
    const makeDirectoryResponse = (): RuntimeProviderManagementDirectoryResponse => ({
      schemaVersion: 1,
      runtimeId: 'opencode',
      directory: {
        runtimeId: 'opencode',
        totalCount: 1,
        returnedCount: 1,
        query: null,
        filter: 'all',
        limit: 50,
        cursor: null,
        nextCursor: null,
        entries: [entry],
        diagnostics: [],
        fetchedAt: '2026-07-20T10:00:00.000Z',
      },
    });
    const pendingDirectoryResolves: Array<
      (response: RuntimeProviderManagementDirectoryResponse) => void
    > = [];
    const loadProviderDirectory = vi.fn(
      () =>
        new Promise<RuntimeProviderManagementDirectoryResponse>((resolve) => {
          pendingDirectoryResolves.push(resolve);
        })
    );
    const loadSetupForm = vi.fn(() =>
      Promise.resolve({
        schemaVersion: 1 as const,
        runtimeId: 'opencode' as const,
        setupForm: {
          runtimeId: 'opencode' as const,
          providerId: 'xai',
          displayName: 'xAI',
          method: 'oauth' as const,
          supported: true,
          title: 'Connect xAI',
          description: 'Sign in',
          submitLabel: 'Continue',
          disabledReason: null,
          source: 'oauth' as const,
          secret: null,
          prompts: [],
        },
      })
    );
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        runtimeProviderManagement: { loadProviderDirectory, loadSetupForm },
      } as unknown as ElectronAPI,
    });
    const root = createRoot(host);
    const render = async (runtimeRevision: string | null) => {
      await act(async () => {
        root.render(
          React.createElement(ConfigurableHarness, {
            enabled: true,
            directorySummaryOnEnable: true,
            searchDirectoryOnQueryChange: false,
            loadViewOnEnable: false,
            initialProviderId: 'xai',
            initialProviderAction: 'connect',
            runtimeRevision,
          })
        );
        await Promise.resolve();
      });
    };
    await render(null);
    await act(async () => {
      await vi.waitFor(() => expect(loadProviderDirectory).toHaveBeenCalledTimes(1));
    });
    await act(async () => {
      pendingDirectoryResolves[0]?.(makeDirectoryResponse());
      await Promise.resolve();
    });
    await vi.waitFor(() => expect(loadSetupForm).toHaveBeenCalledTimes(1));
    expect(state?.activeFormProviderId).toBe('xai');

    await render('["ready","1.19.4","/opencode"]');
    await act(async () => {
      await vi.waitFor(() => expect(loadProviderDirectory).toHaveBeenCalledTimes(2));
    });
    await act(async () => {
      pendingDirectoryResolves[1]?.(makeDirectoryResponse());
      await Promise.resolve();
    });
    await vi.waitFor(() => expect(loadSetupForm).toHaveBeenCalledTimes(2));
    expect(state?.activeFormProviderId).toBe('xai');
    expect(state?.setupForm?.providerId).toBe('xai');
    await act(async () => root.unmount());
  });

  it('hydrates the full provider directory without a catalog refresh', async () => {
    const summaryEntry = {
      ...createOpenAiLocalDirectoryEntry(),
      providerId: 'xai',
      displayName: 'xAI',
    };
    const extraEntry = {
      ...createOpenAiLocalDirectoryEntry(),
      providerId: 'openrouter',
      displayName: 'OpenRouter',
    };
    let resolveFull: ((response: RuntimeProviderManagementDirectoryResponse) => void) | null = null;
    const loadProviderDirectory = vi.fn((input: { summary?: boolean; refresh?: boolean }) => {
      if (input.summary === true) {
        return Promise.resolve({
          schemaVersion: 1 as const,
          runtimeId: 'opencode' as const,
          directory: {
            runtimeId: 'opencode' as const,
            totalCount: 1,
            returnedCount: 1,
            query: null,
            filter: 'all' as const,
            limit: 50,
            cursor: null,
            nextCursor: null,
            entries: [summaryEntry],
            diagnostics: [],
            fetchedAt: '2026-07-10T00:00:00.000Z',
          },
        });
      }
      return new Promise<RuntimeProviderManagementDirectoryResponse>((resolve) => {
        resolveFull = resolve;
      });
    });
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        runtimeProviderManagement: { loadProviderDirectory },
      } as unknown as ElectronAPI,
    });

    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(ConfigurableHarness, {
          enabled: true,
          loadViewOnEnable: false,
          directorySummaryOnEnable: true,
        })
      );
      await Promise.resolve();
    });
    await act(async () => {
      await vi.waitFor(() => expect(loadProviderDirectory).toHaveBeenCalledTimes(1));
    });

    expect(loadProviderDirectory).toHaveBeenCalledWith(expect.objectContaining({ summary: true }));
    expect(state?.directoryLoaded).toBe(true);
    expect(state?.directorySummary).toBe(true);
    expect(state?.directoryEntries.map((entry) => entry.providerId)).toEqual(['xai']);
    expect(state?.directoryLoading).toBe(false);

    let hydratePromise: Promise<boolean> | null = null;
    await act(async () => {
      hydratePromise = actions?.hydrateDirectory() ?? null;
      await Promise.resolve();
    });
    await act(async () => {
      await vi.waitFor(() => expect(loadProviderDirectory).toHaveBeenCalledTimes(2));
    });

    expect(state?.directoryRefreshing).toBe(true);
    expect(state?.directoryLoading).toBe(false);
    expect(loadProviderDirectory).toHaveBeenLastCalledWith(
      expect.objectContaining({ runtimeId: 'opencode', refresh: false })
    );
    expect(loadProviderDirectory.mock.calls[1]?.[0]).not.toMatchObject({ summary: true });

    await act(async () => {
      resolveFull?.({
        schemaVersion: 1,
        runtimeId: 'opencode',
        directory: {
          runtimeId: 'opencode',
          totalCount: 2,
          returnedCount: 2,
          query: null,
          filter: 'all',
          limit: 50,
          cursor: null,
          nextCursor: null,
          entries: [summaryEntry, extraEntry],
          diagnostics: [],
          fetchedAt: '2026-07-10T00:00:01.000Z',
        },
      });
      await hydratePromise;
    });

    expect(state?.directorySummary).toBe(false);
    expect(state?.directoryRefreshing).toBe(false);
    expect(state?.directoryEntries.map((entry) => entry.providerId)).toEqual(['xai', 'openrouter']);
    expect(getRuntimeProviderDirectoryCacheSnapshot(null)?.authoritative).toBe(true);
    expect(getRuntimeProviderDirectoryCacheSnapshot(null)?.totalCount).toBe(2);
    expect(
      getRuntimeProviderDirectoryCacheSnapshot(null)?.entries.map((entry) => entry.providerId)
    ).toEqual(['xai', 'openrouter']);

    await act(async () => {
      await actions?.hydrateDirectory();
    });
    expect(loadProviderDirectory).toHaveBeenCalledTimes(2);
    await act(async () => root.unmount());
  });

  it('keeps summary providers when the full catalog comes back empty', async () => {
    const summaryEntry = {
      ...createOpenAiLocalDirectoryEntry(),
      providerId: 'xai',
      displayName: 'xAI',
    };
    const loadProviderDirectory = vi.fn((input: { summary?: boolean }) => {
      if (input.summary === true) {
        return Promise.resolve({
          schemaVersion: 1 as const,
          runtimeId: 'opencode' as const,
          directory: {
            runtimeId: 'opencode' as const,
            totalCount: 1,
            returnedCount: 1,
            query: null,
            filter: 'all' as const,
            limit: 50,
            cursor: null,
            nextCursor: null,
            entries: [summaryEntry],
            diagnostics: [],
            fetchedAt: '2026-07-10T00:00:00.000Z',
          },
        });
      }
      return Promise.resolve({
        schemaVersion: 1 as const,
        runtimeId: 'opencode' as const,
        directory: {
          runtimeId: 'opencode' as const,
          totalCount: 0,
          returnedCount: 0,
          query: null,
          filter: 'all' as const,
          limit: 50,
          cursor: null,
          nextCursor: null,
          entries: [],
          diagnostics: [],
          fetchedAt: '2026-07-10T00:00:02.000Z',
        },
      });
    });
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        runtimeProviderManagement: { loadProviderDirectory },
      } as unknown as ElectronAPI,
    });

    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(ConfigurableHarness, {
          enabled: true,
          loadViewOnEnable: false,
          directorySummaryOnEnable: true,
        })
      );
      await Promise.resolve();
    });
    await act(async () => {
      await vi.waitFor(() => expect(loadProviderDirectory).toHaveBeenCalledTimes(1));
    });
    await act(async () => {
      await actions?.hydrateDirectory();
    });

    expect(state?.directorySummary).toBe(true);
    expect(state?.directoryEntries.map((entry) => entry.providerId)).toEqual(['xai']);
    expect(state?.warningMessage).toContain('full OpenCode catalog came back empty');
    expect(getRuntimeProviderDirectoryCacheSnapshot(null)?.authoritative).not.toBe(true);
    await act(async () => root.unmount());
  });

  it('paints same-scope curated cache while summary IPC is pending and retains errors', async () => {
    const cachedEntry = {
      ...createOpenAiLocalDirectoryEntry(),
      providerId: 'project-a-cached',
    };
    publishRuntimeProviderDirectoryCache({
      projectPath: '/tmp/project-a',
      entries: [cachedEntry],
      fetchedAt: '2026-07-20T10:00:00.000Z',
      authoritative: false,
    });
    let resolveDirectory: ((response: RuntimeProviderManagementDirectoryResponse) => void) | null =
      null;
    const loadProviderDirectory = vi.fn(
      () =>
        new Promise<RuntimeProviderManagementDirectoryResponse>((resolve) => {
          resolveDirectory = resolve;
        })
    );
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: { runtimeProviderManagement: { loadProviderDirectory } } as unknown as ElectronAPI,
    });

    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(ConfigurableHarness, {
          enabled: true,
          projectPath: '/tmp/project-a',
          loadViewOnEnable: false,
          directorySummaryOnEnable: true,
          reuseCachedFullDirectory: true,
        })
      );
      await Promise.resolve();
    });

    expect(state?.directoryLoaded).toBe(true);
    expect(state?.directorySummary).toBe(true);
    expect(state?.directoryEntries.map((entry) => entry.providerId)).toEqual(['project-a-cached']);
    expect(state?.directoryRefreshing).toBe(true);
    expect(state?.directoryLoading).toBe(false);
    expect(loadProviderDirectory).toHaveBeenCalledWith(
      expect.objectContaining({ projectPath: '/tmp/project-a', summary: true, refresh: false })
    );

    await act(async () => {
      resolveDirectory?.({
        schemaVersion: 1,
        runtimeId: 'opencode',
        error: {
          code: 'runtime-unhealthy',
          message: 'OpenCode binary verification failed',
          recoverable: true,
        },
      });
      await Promise.resolve();
    });
    expect(state?.directoryEntries.map((entry) => entry.providerId)).toEqual(['project-a-cached']);
    expect(state?.directoryError).toContain('verification failed');
    expect(state?.directoryRefreshing).toBe(false);
    await act(async () => root.unmount());
  });

  it('never emits a previous-project provider in the transition render', async () => {
    publishRuntimeProviderDirectoryCache({
      projectPath: '/tmp/project-a',
      entries: [{ ...createOpenAiLocalDirectoryEntry(), providerId: 'project-a-only' }],
      fetchedAt: '2026-07-20T10:00:00.000Z',
      authoritative: false,
    });
    const loadProviderDirectory = vi.fn(
      () => new Promise<RuntimeProviderManagementDirectoryResponse>(() => undefined)
    );
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: { runtimeProviderManagement: { loadProviderDirectory } } as unknown as ElectronAPI,
    });
    const seen: string[][] = [];
    const ScopeHarness = ({ projectPath }: { projectPath: string }) => {
      const [snapshot] = useRuntimeProviderManagement({
        runtimeId: 'opencode',
        enabled: true,
        projectPath,
        loadViewOnEnable: false,
        reuseCachedFullDirectory: true,
        directorySummaryOnEnable: true,
      });
      seen.push(snapshot.directoryEntries.map((entry) => entry.providerId));
      return React.createElement('div');
    };
    const root = createRoot(host);
    await act(async () => {
      root.render(React.createElement(ScopeHarness, { projectPath: '/tmp/project-a' }));
      await Promise.resolve();
    });
    expect(seen.some((rows) => rows.includes('project-a-only'))).toBe(true);

    seen.length = 0;
    await act(async () => {
      root.render(React.createElement(ScopeHarness, { projectPath: '/tmp/project-b' }));
      await Promise.resolve();
    });
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((rows) => !rows.includes('project-a-only'))).toBe(true);
    await act(async () => root.unmount());
  });

  it('does not project cached summary credentials into another project or global scope', async () => {
    const entry = { ...createOpenAiLocalDirectoryEntry(), providerId: 'project-a-only' };
    publishRuntimeProviderDirectoryCache({
      projectPath: '/tmp/project-a',
      entries: [entry],
      fetchedAt: '2026-07-20T10:00:00.000Z',
      authoritative: false,
    });
    const loadProviderDirectory = vi.fn(
      () => new Promise<RuntimeProviderManagementDirectoryResponse>(() => undefined)
    );
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: { runtimeProviderManagement: { loadProviderDirectory } } as unknown as ElectronAPI,
    });
    const root = createRoot(host);
    const renderScope = async (projectPath: string | null) => {
      await act(async () => {
        root.render(
          React.createElement(ConfigurableHarness, {
            enabled: true,
            projectPath,
            loadViewOnEnable: false,
            directorySummaryOnEnable: true,
            reuseCachedFullDirectory: true,
          })
        );
        await Promise.resolve();
      });
    };

    await renderScope('/tmp/project-a');
    expect(state?.directoryEntries.map((provider) => provider.providerId)).toEqual([
      'project-a-only',
    ]);
    await renderScope('/tmp/project-b');
    expect(state?.directoryEntries).toEqual([]);
    // Let B's scheduled read actually start before transitioning to global:
    // otherwise the 0ms timer is correctly cancelled and no B IPC is required.
    await act(async () => {
      await vi.waitFor(() =>
        expect(loadProviderDirectory).toHaveBeenCalledWith(
          expect.objectContaining({ projectPath: '/tmp/project-b' })
        )
      );
    });
    await renderScope(null);
    expect(state?.directoryEntries).toEqual([]);
    // The global read is also scheduled on a 0ms timer; await that invocation
    // rather than assuming it ran during React's render/commit.
    await act(async () => {
      await vi.waitFor(() =>
        expect(loadProviderDirectory).toHaveBeenCalledWith(
          expect.objectContaining({ projectPath: null })
        )
      );
    });
    await act(async () => root.unmount());
  });

  it('recovers directory support when a newer OpenCode runtime replaces an unsupported one', async () => {
    const pending: Array<(response: RuntimeProviderManagementDirectoryResponse) => void> = [];
    const loadProviderDirectory = vi.fn(
      () =>
        new Promise<RuntimeProviderManagementDirectoryResponse>((resolve) => {
          pending.push(resolve);
        })
    );
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: { runtimeProviderManagement: { loadProviderDirectory } } as unknown as ElectronAPI,
    });
    const root = createRoot(host);
    const renderRevision = async (runtimeRevision: string) => {
      await act(async () => {
        root.render(
          React.createElement(ConfigurableHarness, {
            enabled: true,
            runtimeRevision,
            loadViewOnEnable: false,
            directorySummaryOnEnable: true,
          })
        );
        await Promise.resolve();
      });
    };
    await renderRevision('runtime-old');
    await act(async () => {
      await vi.waitFor(() => expect(loadProviderDirectory).toHaveBeenCalledTimes(1));
    });
    await act(async () => {
      pending[0]?.({
        schemaVersion: 1,
        runtimeId: 'opencode',
        error: {
          code: 'unsupported-action',
          message: 'Unknown command',
          recoverable: true,
        },
      });
      await Promise.resolve();
    });
    expect(state?.directorySupported).toBe(false);

    await renderRevision('runtime-new');
    await act(async () => {
      await vi.waitFor(() => expect(loadProviderDirectory).toHaveBeenCalledTimes(2));
    });
    await act(async () => {
      pending[1]?.(createEmptyDirectoryResponse());
      await Promise.resolve();
    });
    expect(state?.directorySupported).toBe(true);
    expect(state?.directoryError).toBeNull();
    expect(state?.directoryLoaded).toBe(true);
    await act(async () => root.unmount());
  });

  it('ignores a pre-mutation directory response without changing the project', async () => {
    const projectPath = '/tmp/TEST-stale-credential-directory';
    let resolveDirectory!: (response: RuntimeProviderManagementDirectoryResponse) => void;
    const loadProviderDirectory = vi.fn(
      () =>
        new Promise<RuntimeProviderManagementDirectoryResponse>((resolve) => {
          resolveDirectory = resolve;
        })
    );
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: { runtimeProviderManagement: { loadProviderDirectory } } as unknown as ElectronAPI,
    });

    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(ConfigurableHarness, {
          enabled: true,
          projectPath,
          loadViewOnEnable: false,
          directorySummaryOnEnable: true,
        })
      );
      await Promise.resolve();
    });
    await act(async () => {
      await vi.waitFor(() => expect(loadProviderDirectory).toHaveBeenCalledTimes(1));
    });
    // The confirmed mutation fences reads before the replacement request begins.
    invalidateRuntimeProviderDirectoryScopeReads(projectPath);
    await act(async () => {
      resolveDirectory({
        ...createEmptyDirectoryResponse(),
        directory: {
          ...createEmptyDirectoryResponse().directory!,
          totalCount: 1,
          returnedCount: 1,
          entries: [createOpenAiLocalDirectoryEntry()],
        },
      });
      await Promise.resolve();
    });

    expect(state?.directoryEntries).toEqual([]);
    expect(state?.directoryLoaded).toBe(false);
    expect(state?.directoryLoading).toBe(false);
    expect(getRuntimeProviderDirectoryCacheSnapshot(projectPath)).toBeNull();
    await act(async () => root.unmount());
  });

  it('ignores a credential response from a replaced runtime even after returning to its revision', async () => {
    const provider = createOpenAiLocalProvider();
    let resolveForget!: (response: RuntimeProviderManagementProviderResponse) => void;
    const forgetCredential = vi.fn(
      () =>
        new Promise<RuntimeProviderManagementProviderResponse>((resolve) => {
          resolveForget = resolve;
        })
    );
    const loadView = vi.fn(async () => ({
      schemaVersion: 1 as const,
      runtimeId: 'opencode' as const,
      view: createRuntimeView([provider]),
    }));
    const loadProviderDirectory = vi.fn(async () => createEmptyDirectoryResponse());
    const onProviderChanged = vi.fn();
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        runtimeProviderManagement: { loadView, loadProviderDirectory, forgetCredential },
      } as unknown as ElectronAPI,
    });
    const root = createRoot(host);
    const render = async (runtimeRevision: string) => {
      await act(async () => {
        root.render(
          React.createElement(ConfigurableHarness, {
            enabled: true,
            runtimeRevision,
            projectPath: '/tmp/TEST-runtime-credential-race',
            onProviderChanged,
          })
        );
      });
    };
    await render('runtime-a');
    let pending!: Promise<void>;
    await act(async () => {
      pending = actions!.forgetProvider('openai');
      await vi.waitFor(() => expect(forgetCredential).toHaveBeenCalledOnce());
    });
    await render('runtime-b');
    await render('runtime-a');
    expect(state?.view?.providers[0]?.state).toBe('connected');
    await act(async () => {
      resolveForget({
        schemaVersion: 1,
        runtimeId: 'opencode',
        provider: { ...provider, state: 'not-connected' },
      });
      await pending;
    });
    expect(state?.view?.providers[0]?.state).toBe('connected');
    expect(state?.successMessage).toBeNull();
    expect(state?.warningMessage).toBeNull();
    expect(onProviderChanged).not.toHaveBeenCalled();
    await act(async () => root.unmount());
  });

  it('masks cached rows and ignores pending responses when the OpenCode binary changes', async () => {
    observeRuntimeProviderDirectoryRevision('runtime-v1');
    const previousEntry = {
      ...createOpenAiLocalDirectoryEntry(),
      providerId: 'old-runtime-credential',
    };
    const newEntry = {
      ...createOpenAiLocalDirectoryEntry(),
      providerId: 'new-runtime-provider',
    };
    publishRuntimeProviderDirectoryCache({
      projectPath: null,
      entries: [previousEntry],
      fetchedAt: '2026-07-20T10:00:00.000Z',
      authoritative: true,
      runtimeRevision: 'runtime-v1',
    });
    const pending: Array<{
      resolve: (response: RuntimeProviderManagementDirectoryResponse) => void;
    }> = [];
    const loadProviderDirectory = vi.fn(
      () =>
        new Promise<RuntimeProviderManagementDirectoryResponse>((resolve) => {
          pending.push({ resolve });
        })
    );
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: { runtimeProviderManagement: { loadProviderDirectory } } as unknown as ElectronAPI,
    });
    const root = createRoot(host);
    const renderRevision = async (runtimeRevision: string) => {
      await act(async () => {
        root.render(
          React.createElement(ConfigurableHarness, {
            enabled: true,
            runtimeRevision,
            loadViewOnEnable: false,
            directorySummaryOnEnable: true,
            reuseCachedFullDirectory: true,
          })
        );
        await Promise.resolve();
      });
    };
    await renderRevision('runtime-v1');
    expect(state?.directoryEntries.map((entry) => entry.providerId)).toEqual([
      'old-runtime-credential',
    ]);
    await act(async () => {
      await vi.waitFor(() => expect(loadProviderDirectory).toHaveBeenCalledTimes(1));
    });
    await renderRevision('runtime-v2');
    expect(state?.directoryEntries).toEqual([]);
    await act(async () => {
      await vi.waitFor(() => expect(loadProviderDirectory).toHaveBeenCalledTimes(2));
    });
    const response = (
      entry: RuntimeProviderDirectoryEntryDto
    ): RuntimeProviderManagementDirectoryResponse => ({
      schemaVersion: 1,
      runtimeId: 'opencode',
      directory: {
        runtimeId: 'opencode',
        totalCount: 1,
        returnedCount: 1,
        query: null,
        filter: 'all',
        limit: 50,
        cursor: null,
        nextCursor: null,
        entries: [entry],
        diagnostics: [],
        fetchedAt: '2026-07-20T10:01:00.000Z',
      },
    });
    await act(async () => {
      pending[0]?.resolve(response(previousEntry));
      await Promise.resolve();
    });
    expect(state?.directoryEntries).toEqual([]);
    await act(async () => {
      pending[1]?.resolve(response(newEntry));
      await Promise.resolve();
    });
    expect(state?.directoryEntries.map((entry) => entry.providerId)).toEqual([
      'new-runtime-provider',
    ]);
    expect(getRuntimeProviderDirectoryCacheSnapshot(null)).toBeNull();
    await act(async () => root.unmount());
  });

  it('reopens a cached full catalog without flashing the 16-provider summary', async () => {
    const summaryEntry = {
      ...createOpenAiLocalDirectoryEntry(),
      providerId: 'xai',
      displayName: 'xAI',
    };
    const extraEntry = {
      ...createOpenAiLocalDirectoryEntry(),
      providerId: 'openrouter',
      displayName: 'OpenRouter',
    };
    const loadProviderDirectory = vi.fn((input: { summary?: boolean; refresh?: boolean }) => {
      if (input.summary === true) {
        return Promise.resolve({
          schemaVersion: 1 as const,
          runtimeId: 'opencode' as const,
          directory: {
            runtimeId: 'opencode' as const,
            totalCount: 1,
            returnedCount: 1,
            query: null,
            filter: 'all' as const,
            limit: 50,
            cursor: null,
            nextCursor: null,
            entries: [summaryEntry],
            diagnostics: [],
            fetchedAt: '2026-07-10T00:00:00.000Z',
          },
        });
      }
      return Promise.resolve({
        schemaVersion: 1 as const,
        runtimeId: 'opencode' as const,
        directory: {
          runtimeId: 'opencode' as const,
          totalCount: 2,
          returnedCount: 2,
          query: null,
          filter: 'all' as const,
          limit: 50,
          cursor: null,
          nextCursor: null,
          entries: [summaryEntry, extraEntry],
          diagnostics: [],
          fetchedAt: '2026-07-10T00:00:01.000Z',
        },
      });
    });
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        runtimeProviderManagement: { loadProviderDirectory },
      } as unknown as ElectronAPI,
    });

    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(ConfigurableHarness, {
          enabled: true,
          loadViewOnEnable: false,
          directorySummaryOnEnable: true,
          reuseCachedFullDirectory: true,
        })
      );
      await Promise.resolve();
    });
    await act(async () => {
      await vi.waitFor(() => expect(loadProviderDirectory).toHaveBeenCalledTimes(1));
    });
    await act(async () => {
      await actions?.hydrateDirectory();
    });
    expect(state?.directoryEntries.map((entry) => entry.providerId)).toEqual(['xai', 'openrouter']);

    await act(async () => {
      root.render(
        React.createElement(ConfigurableHarness, {
          enabled: false,
          loadViewOnEnable: false,
          directorySummaryOnEnable: true,
          reuseCachedFullDirectory: true,
        })
      );
      await Promise.resolve();
    });
    await act(async () => {
      root.render(
        React.createElement(ConfigurableHarness, {
          enabled: true,
          loadViewOnEnable: false,
          directorySummaryOnEnable: true,
          reuseCachedFullDirectory: true,
        })
      );
      await Promise.resolve();
    });
    await act(async () => {
      await vi.waitFor(() =>
        expect(state?.directoryEntries.map((entry) => entry.providerId)).toEqual([
          'xai',
          'openrouter',
        ])
      );
    });
    expect(state?.directorySummary).toBe(false);
    await act(async () => {
      await vi.waitFor(() =>
        expect(loadProviderDirectory).toHaveBeenCalledWith(
          expect.objectContaining({ refresh: false })
        )
      );
    });
    const reopenCalls = loadProviderDirectory.mock.calls.slice(2);
    expect(reopenCalls.some((call) => call[0]?.summary === true)).toBe(false);
    await act(async () => root.unmount());
  });

  it('does not replace the cached full catalog with search results', async () => {
    const summaryEntry = {
      ...createOpenAiLocalDirectoryEntry(),
      providerId: 'xai',
      displayName: 'xAI',
    };
    const extraEntry = {
      ...createOpenAiLocalDirectoryEntry(),
      providerId: 'openrouter',
      displayName: 'OpenRouter',
    };
    const loadProviderDirectory = vi.fn((input: { summary?: boolean; query?: string | null }) => {
      if (input.query?.trim()) {
        return Promise.resolve({
          schemaVersion: 1 as const,
          runtimeId: 'opencode' as const,
          directory: {
            runtimeId: 'opencode' as const,
            totalCount: 1,
            returnedCount: 1,
            query: input.query,
            filter: 'all' as const,
            limit: 50,
            cursor: null,
            nextCursor: null,
            entries: [extraEntry],
            diagnostics: [],
            fetchedAt: '2026-07-10T00:00:02.000Z',
          },
        });
      }
      if (input.summary === true) {
        return Promise.resolve({
          schemaVersion: 1 as const,
          runtimeId: 'opencode' as const,
          directory: {
            runtimeId: 'opencode' as const,
            totalCount: 1,
            returnedCount: 1,
            query: null,
            filter: 'all' as const,
            limit: 50,
            cursor: null,
            nextCursor: null,
            entries: [summaryEntry],
            diagnostics: [],
            fetchedAt: '2026-07-10T00:00:00.000Z',
          },
        });
      }
      return Promise.resolve({
        schemaVersion: 1 as const,
        runtimeId: 'opencode' as const,
        directory: {
          runtimeId: 'opencode' as const,
          totalCount: 2,
          returnedCount: 2,
          query: null,
          filter: 'all' as const,
          limit: 50,
          cursor: null,
          nextCursor: null,
          entries: [summaryEntry, extraEntry],
          diagnostics: [],
          fetchedAt: '2026-07-10T00:00:01.000Z',
        },
      });
    });
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        runtimeProviderManagement: { loadProviderDirectory },
      } as unknown as ElectronAPI,
    });

    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(ConfigurableHarness, {
          enabled: true,
          loadViewOnEnable: false,
          directorySummaryOnEnable: true,
        })
      );
      await Promise.resolve();
    });
    await act(async () => {
      await vi.waitFor(() => expect(loadProviderDirectory).toHaveBeenCalledTimes(1));
    });
    await act(async () => {
      await actions?.hydrateDirectory();
    });
    expect(
      getRuntimeProviderDirectoryCacheSnapshot(null)?.entries.map((entry) => entry.providerId)
    ).toEqual(['xai', 'openrouter']);

    act(() => {
      actions?.searchAllProviders('openrouter');
    });
    await act(async () => {
      await vi.waitFor(() => expect(loadProviderDirectory).toHaveBeenCalledTimes(3));
    });
    expect(loadProviderDirectory).toHaveBeenLastCalledWith(
      expect.objectContaining({ query: 'openrouter' })
    );
    expect(state?.directoryEntries.map((entry) => entry.providerId)).toEqual(['openrouter']);
    expect(
      getRuntimeProviderDirectoryCacheSnapshot(null)?.entries.map((entry) => entry.providerId)
    ).toEqual(['xai', 'openrouter']);
    expect(getRuntimeProviderDirectoryCacheSnapshot(null)?.authoritative).toBe(true);
    expect(getRuntimeProviderDirectoryCacheSnapshot(null)?.totalCount).toBe(2);
    await act(async () => root.unmount());
  });

  it('reuses setup while preserving the connected auth method for reconnect', async () => {
    const mixedProvider: RuntimeProviderConnectionDto = {
      providerId: 'mixed-provider',
      displayName: 'Mixed Provider',
      state: 'connected',
      connectedAuthHint: 'api',
      ownership: ['managed'],
      recommended: false,
      modelCount: 2,
      authMethods: ['oauth', 'api'],
      defaultModelId: 'mixed-provider/default',
      detail: 'Connected via app-managed OpenCode credential',
      actions: [],
    };
    const loadView = vi.fn(() =>
      Promise.resolve({
        schemaVersion: 1 as const,
        runtimeId: 'opencode' as const,
        view: createRuntimeView([mixedProvider]),
      })
    );
    const loadProviderDirectory = vi.fn(() =>
      Promise.resolve({
        schemaVersion: 1 as const,
        runtimeId: 'opencode' as const,
        directory: {
          runtimeId: 'opencode' as const,
          totalCount: 1,
          returnedCount: 1,
          query: null,
          filter: 'all' as const,
          limit: 50,
          cursor: null,
          nextCursor: null,
          entries: [
            {
              providerId: 'mixed-provider',
              displayName: 'Mixed Provider',
              state: 'connected' as const,
              connectedAuthHint: 'api',
              setupKind: 'connected' as const,
              ownership: ['managed' as const],
              recommended: false,
              modelCount: 2,
              authMethods: ['oauth' as const, 'api' as const],
              defaultModelId: 'mixed-provider/default',
              sources: ['opencode-provider' as const],
              sourceLabel: 'OpenCode catalog',
              providerSource: 'custom',
              detail: 'Connected via app-managed OpenCode credential',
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
          fetchedAt: '2026-07-13T00:00:00.000Z',
        },
      })
    );
    const loadSetupForm = vi.fn(() =>
      Promise.resolve({
        schemaVersion: 1 as const,
        runtimeId: 'opencode' as const,
        setupForm: {
          runtimeId: 'opencode' as const,
          providerId: 'mixed-provider',
          displayName: 'Mixed Provider',
          method: 'oauth' as const,
          supported: true,
          title: 'Connect Mixed Provider',
          description: null,
          submitLabel: 'Continue in browser',
          disabledReason: null,
          source: 'oauth' as const,
          secret: null,
          prompts: [],
          authOptions: [
            {
              id: 'oauth:0',
              method: 'oauth' as const,
              methodIndex: 0,
              label: 'Browser sign-in',
              supported: true,
              disabledReason: null,
              secret: null,
              prompts: [],
            },
            {
              id: 'api:1',
              method: 'api' as const,
              methodIndex: 1,
              label: 'API key',
              supported: true,
              disabledReason: null,
              secret: {
                key: 'key' as const,
                label: 'API key',
                placeholder: 'Paste API key',
                required: true,
              },
              prompts: [],
            },
          ],
          defaultAuthOptionId: 'oauth:0',
        },
      })
    );
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        runtimeProviderManagement: {
          loadView,
          loadProviderDirectory,
          loadSetupForm,
          loadModels: vi.fn(() =>
            Promise.resolve({
              schemaVersion: 1 as const,
              runtimeId: 'opencode' as const,
              models: {
                runtimeId: 'opencode' as const,
                providerId: 'mixed-provider',
                displayName: 'Mixed Provider',
                models: [],
                totalCount: 0,
                query: null,
                limit: 250,
                diagnostics: [],
              },
            })
          ),
        },
      } as unknown as ElectronAPI,
    });

    const root = createRoot(host);
    await act(async () => {
      root.render(React.createElement(EnabledHarness, {}));
      await Promise.resolve();
    });
    await act(async () => {
      await vi.waitFor(() => expect(loadView).toHaveBeenCalled());
      await vi.waitFor(() => expect(state?.view?.providers).toHaveLength(1));
    });
    await act(async () => {
      actions?.startReconnect('mixed-provider');
      await Promise.resolve();
    });
    await vi.waitFor(() => expect(loadSetupForm).toHaveBeenCalled());

    expect(state?.connectionIntent).toBe('reconnect');
    expect(state?.selectedAuthOptionId).toBe('api:1');
    expect(state?.apiKeyValue).toBe('');
    await act(async () => root.unmount());
  });

  it('keeps provider search local until full-catalog search is explicitly requested', async () => {
    const loadProviderDirectory = vi.fn((input: { query?: string | null }) =>
      Promise.resolve(createEmptyDirectoryResponse(input.query ?? null))
    );
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        runtimeProviderManagement: {
          loadProviderDirectory,
        },
      } as unknown as ElectronAPI,
    });

    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(ConfigurableHarness, {
          enabled: true,
          loadViewOnEnable: false,
          searchDirectoryOnQueryChange: false,
        })
      );
      await Promise.resolve();
    });
    await act(async () => {
      await vi.waitFor(() => expect(loadProviderDirectory).toHaveBeenCalledTimes(1));
    });

    act(() => {
      actions?.setProviderQuery('minimax-coding-plan');
    });
    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 350));
    });

    expect(loadProviderDirectory).toHaveBeenCalledTimes(1);

    act(() => {
      actions?.searchAllProviders('minimax-coding-plan');
    });
    await act(async () => {
      await vi.waitFor(() => expect(loadProviderDirectory).toHaveBeenCalledTimes(2));
    });

    expect(loadProviderDirectory).toHaveBeenLastCalledWith(
      expect.objectContaining({ query: 'minimax-coding-plan' })
    );
  });

  it('clears structured errors and stale provider state when disabled', async () => {
    const loadView = vi.fn(() =>
      Promise.resolve({
        schemaVersion: 1,
        runtimeId: 'opencode',
        error: {
          code: 'runtime-misconfigured',
          message: 'OpenCode provider settings are using the wrong runtime binary.',
          recoverable: true,
          diagnostics: {
            summary: 'OpenCode provider settings are using the wrong runtime binary.',
            likelyCause:
              'The app resolved the OpenCode CLI itself as the Agent Teams runtime binary.',
            binaryPath: '/opt/homebrew/bin/opencode',
            command:
              '/opt/homebrew/bin/opencode runtime providers view --runtime opencode --json --compact',
            projectPath: null,
            exitCode: null,
            stderrPreview: null,
            stdoutPreview: null,
            hints: ['Those environment variables must not point to opencode.'],
          },
        },
      })
    );
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        runtimeProviderManagement: {
          loadView,
        },
      } as unknown as ElectronAPI,
    });

    const root = createRoot(host);
    await act(async () => {
      root.render(React.createElement(ConfigurableHarness, { enabled: true }));
      await Promise.resolve();
    });

    await act(async () => {
      await vi.waitFor(() => {
        expect(state?.error ?? '').toContain('wrong runtime binary');
      });
    });

    expect(state?.errorDiagnostics?.binaryPath).toBe('/opt/homebrew/bin/opencode');

    await act(async () => {
      root.render(React.createElement(ConfigurableHarness, { enabled: false }));
      await Promise.resolve();
    });

    expect(state?.view).toBeNull();
    expect(state?.selectedProviderId).toBeNull();
    expect(state?.error).toBeNull();
    expect(state?.errorDiagnostics).toBeNull();
    expect(state?.loading).toBe(false);
  });

  it('ignores pending directory and setup-form responses after being disabled', async () => {
    let resolveDirectory: ((response: RuntimeProviderManagementDirectoryResponse) => void) | null =
      null;
    let resolveSetupForm: ((response: RuntimeProviderManagementSetupFormResponse) => void) | null =
      null;
    const directoryResponse = new Promise<RuntimeProviderManagementDirectoryResponse>((resolve) => {
      resolveDirectory = resolve;
    });
    const setupFormResponse = new Promise<RuntimeProviderManagementSetupFormResponse>((resolve) => {
      resolveSetupForm = resolve;
    });
    const loadView = vi.fn(() =>
      Promise.resolve({
        schemaVersion: 1,
        runtimeId: 'opencode',
        view: createRuntimeView(),
      })
    );
    const loadProviderDirectory = vi.fn(() => directoryResponse);
    const loadSetupForm = vi.fn(() => setupFormResponse);
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        runtimeProviderManagement: {
          loadView,
          loadProviderDirectory,
          loadSetupForm,
        },
      } as unknown as ElectronAPI,
    });

    const root = createRoot(host);
    await act(async () => {
      root.render(React.createElement(ConfigurableHarness, { enabled: true }));
      await Promise.resolve();
    });

    await act(async () => {
      await vi.waitFor(() => {
        expect(loadProviderDirectory).toHaveBeenCalled();
      });
      actions?.startConnect('openrouter');
    });
    await act(async () => {
      await vi.waitFor(() => {
        expect(loadSetupForm).toHaveBeenCalled();
      });
    });

    await act(async () => {
      root.render(React.createElement(ConfigurableHarness, { enabled: false }));
      await Promise.resolve();
    });

    await act(async () => {
      resolveDirectory?.({
        schemaVersion: 1,
        runtimeId: 'opencode',
        directory: {
          runtimeId: 'opencode',
          totalCount: 1,
          returnedCount: 1,
          query: null,
          filter: 'all',
          limit: 50,
          cursor: null,
          nextCursor: null,
          entries: [createOpenAiLocalDirectoryEntry()],
          diagnostics: [],
          fetchedAt: '2026-05-22T00:00:00.000Z',
        },
      });
      resolveSetupForm?.({
        schemaVersion: 1,
        runtimeId: 'opencode',
        setupForm: {
          runtimeId: 'opencode',
          providerId: 'openrouter',
          displayName: 'OpenRouter',
          method: 'api',
          supported: true,
          title: 'Connect OpenRouter',
          description: null,
          submitLabel: 'Connect',
          disabledReason: null,
          source: 'curated',
          secret: {
            key: 'key',
            label: 'API key',
            placeholder: 'Paste API key',
            required: true,
          },
          prompts: [],
        },
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(state?.directoryEntries).toEqual([]);
    expect(state?.directoryLoaded).toBe(false);
    expect(state?.setupForm).toBeNull();
    expect(state?.activeFormProviderId).toBeNull();
    expect(state?.setupFormLoading).toBe(false);
  });

  it.each(['current', 'unmounted'] as const)(
    'retains passive view-load observations while the original request is %s',
    async (outcome) => {
      const trace = captureViewLoadDiagnostics();
      try {
        let resolve!: (response: RuntimeProviderManagementViewResponse) => void;
        const response = new Promise<RuntimeProviderManagementViewResponse>((done) => {
          resolve = done;
        });
        const loadView = vi.fn(() => response);
        const projectPath = '/tmp/TEST-private-view-project';
        Object.defineProperty(window, 'electronAPI', {
          configurable: true,
          value: { runtimeProviderManagement: { loadView } } as unknown as ElectronAPI,
        });
        const root = createRoot(host);
        const props = { enabled: true, loadViewOnEnable: false, projectPath };
        await act(async () => {
          root.render(React.createElement(ConfigurableHarness, props));
        });
        const refresh = actions!.refresh;
        await act(async () => {
          root.render(React.createElement(ConfigurableHarness, props));
        });
        expect(actions!.refresh).toBe(refresh);
        let pending!: Promise<boolean>;
        let settled = false;
        await act(async () => {
          pending = refresh();
          void pending.then(() => {
            settled = true;
          });
        });
        expect(settled).toBe(false);
        expect(loadView).toHaveBeenCalledTimes(1);
        expect(loadView).toHaveBeenCalledWith(
          expect.objectContaining({ runtimeId: 'opencode', projectPath })
        );
        expect(state?.loading).toBe(true);
        expect(trace.rows().map((row) => row.phase)).toEqual(['start']);
        const beforeUnmount = state;
        if (outcome === 'unmounted') {
          await act(async () => {
            root.unmount();
          });
        }
        const view = {
          ...createRuntimeView(),
          projectPath,
          defaultModel: 'TEST-private-view-model',
        };
        await act(async () => {
          resolve({ schemaVersion: 1, runtimeId: 'opencode', view });
          expect(await pending).toBe(outcome === 'current');
        });
        expect(settled).toBe(true);
        expect(loadView).toHaveBeenCalledTimes(1);
        const rows = trace.rows();
        expect(new Set(rows.map((row) => row.owner)).size).toBe(1);
        expect(new Set(rows.map((row) => row.request)).size).toBe(1);
        expect(rows[0]!.owner).toBeGreaterThan(0);
        expect(rows.find((row) => row.phase === 'response-checked')).toMatchObject({
          sequenceCurrent: true,
          contextCurrent: outcome === 'current',
        });
        if (outcome === 'current') {
          expect(state?.view?.defaultModel).toBe(view.defaultModel);
          expect(state?.loading).toBe(false);
          expect(rows.find((row) => row.phase === 'view-set')).toMatchObject({
            viewPresent: true,
            inheritanceFields: 31,
          });
          expect(rows.at(-1)).toMatchObject({ phase: 'finished', loadingFalseSet: true });
        } else {
          expect(state).toBe(beforeUnmount);
          expect(rows.some((row) => row.phase === 'view-set')).toBe(false);
          expect(rows.at(-1)).toMatchObject({ phase: 'finished', loadingFalseSet: false });
        }
        expect(trace.raw.join('\n')).not.toContain('TEST-private');
        expect(trace.raw.every((line) => Buffer.byteLength(line, 'utf8') <= 1024)).toBe(true);
      } finally {
        trace.restore();
      }
    }
  );

  it('clears loading for the current silent refresh while retaining stale-response refusal and observations', async () => {
    const trace = captureViewLoadDiagnostics();
    try {
      let resolve!: (response: RuntimeProviderManagementViewResponse) => void;
      const first = new Promise<RuntimeProviderManagementViewResponse>((done) => {
        resolve = done;
      });
      const currentView = { ...createRuntimeView(), defaultModel: 'TEST-current-silent-model' };
      let calls = 0;
      const loadView = vi.fn(() => {
        calls++;
        return calls === 1
          ? first
          : Promise.resolve({
              schemaVersion: 1 as const,
              runtimeId: 'opencode' as const,
              view: currentView,
            });
      });
      Object.defineProperty(window, 'electronAPI', {
        configurable: true,
        value: {
          runtimeProviderManagement: {
            loadView,
            loadProviderDirectory: vi.fn(async () => createEmptyDirectoryResponse()),
          },
        } as unknown as ElectronAPI,
      });
      const root = createRoot(host);
      await act(async () => {
        root.render(
          React.createElement(ConfigurableHarness, { enabled: true, loadViewOnEnable: false })
        );
      });
      let pending!: Promise<boolean>;
      await act(async () => {
        pending = actions!.refresh();
      });
      expect(state?.loading).toBe(true);
      await act(async () => {
        await actions!.refreshDirectory();
      });
      expect(loadView).toHaveBeenCalledTimes(2);
      expect(state?.view?.defaultModel).toBe(currentView.defaultModel);
      expect(state?.loading).toBe(false);
      await act(async () => {
        resolve({
          schemaVersion: 1,
          runtimeId: 'opencode',
          view: { ...createRuntimeView(), defaultModel: 'TEST-stale-model' },
        });
        expect(await pending).toBe(false);
      });
      expect(state?.view?.defaultModel).toBe(currentView.defaultModel);
      // The stale completion cannot restore the loading state cleared by the current request.
      expect(state?.loading).toBe(false);
      const rows = trace.rows();
      expect(
        rows.find((row) => row.phase === 'response-checked' && row.silent === false)
      ).toMatchObject({
        sequenceCurrent: false,
        contextCurrent: null,
      });
      expect(rows.find((row) => row.phase === 'finished' && row.silent === true)).toMatchObject({
        sequenceCurrent: true,
        contextCurrent: true,
        loadingFalseSet: true,
      });
      expect(new Set(rows.map((row) => row.owner)).size).toBe(1);
      expect(new Set(rows.map((row) => row.request)).size).toBe(2);
      expect(loadView).toHaveBeenCalledTimes(2);
    } finally {
      trace.restore();
    }
  });

  it.each(['response-error', 'rejection'] as const)(
    'clears pending loading when the current silent refresh ends with %s',
    async (outcome) => {
      const trace = captureViewLoadDiagnostics();
      try {
        let resolveFirst!: (response: RuntimeProviderManagementViewResponse) => void;
        const first = new Promise<RuntimeProviderManagementViewResponse>((resolve) => {
          resolveFirst = resolve;
        });
        const failure = new Error('TEST-current-silent-view-error');
        const failedResponse: RuntimeProviderManagementViewResponse = {
          schemaVersion: 1,
          runtimeId: 'opencode',
          error: { code: 'runtime-misconfigured', message: failure.message, recoverable: true },
        };
        let calls = 0;
        const loadView = vi.fn(() => {
          calls++;
          if (calls === 1) return first;
          return outcome === 'rejection'
            ? Promise.reject(failure)
            : Promise.resolve(failedResponse);
        });
        Object.defineProperty(window, 'electronAPI', {
          configurable: true,
          value: {
            runtimeProviderManagement: {
              loadView,
              loadProviderDirectory: vi.fn(async () => createEmptyDirectoryResponse()),
            },
          } as unknown as ElectronAPI,
        });
        const root = createRoot(host);
        await act(async () => {
          root.render(
            React.createElement(ConfigurableHarness, { enabled: true, loadViewOnEnable: false })
          );
        });
        let pendingFirst!: Promise<boolean>;
        await act(async () => {
          pendingFirst = actions!.refresh();
        });
        expect(state?.loading).toBe(true);
        await act(async () => {
          await actions!.refreshDirectory();
        });
        expect(loadView).toHaveBeenCalledTimes(2);
        expect(state?.loading).toBe(false);
        expect(state?.view).toBeNull();
        expect(state?.error).toBe(failure.message);
        expect(state?.errorDiagnostics).toBeNull();
        expect(
          trace.rows().find((row) => row.phase === 'finished' && row.silent === true)
        ).toMatchObject({
          sequenceCurrent: true,
          contextCurrent: true,
          loadingFalseSet: true,
        });
        await act(async () => {
          resolveFirst({
            schemaVersion: 1,
            runtimeId: 'opencode',
            view: { ...createRuntimeView(), defaultModel: 'TEST-stale-after-silent-error' },
          });
          expect(await pendingFirst).toBe(false);
        });
        expect(state?.loading).toBe(false);
        expect(state?.view).toBeNull();
        expect(state?.error).toBe(failure.message);
        expect(loadView).toHaveBeenCalledTimes(2);
      } finally {
        trace.restore();
      }
    }
  );

  it.each(['newer-request', 'unmounted'] as const)(
    'keeps a silent view completion inert after %s',
    async (outcome) => {
      const trace = captureViewLoadDiagnostics();
      try {
        let resolveFirst!: (response: RuntimeProviderManagementViewResponse) => void;
        let resolveSilent!: (response: RuntimeProviderManagementViewResponse) => void;
        let resolveLatest!: (response: RuntimeProviderManagementViewResponse) => void;
        const first = new Promise<RuntimeProviderManagementViewResponse>((resolve) => {
          resolveFirst = resolve;
        });
        const silent = new Promise<RuntimeProviderManagementViewResponse>((resolve) => {
          resolveSilent = resolve;
        });
        const latest = new Promise<RuntimeProviderManagementViewResponse>((resolve) => {
          resolveLatest = resolve;
        });
        let calls = 0;
        const loadView = vi.fn(() => {
          calls++;
          return calls === 1 ? first : calls === 2 ? silent : latest;
        });
        Object.defineProperty(window, 'electronAPI', {
          configurable: true,
          value: {
            runtimeProviderManagement: {
              loadView,
              loadProviderDirectory: vi.fn(async () => createEmptyDirectoryResponse()),
            },
          } as unknown as ElectronAPI,
        });
        const root = createRoot(host);
        await act(async () => {
          root.render(
            React.createElement(ConfigurableHarness, { enabled: true, loadViewOnEnable: false })
          );
        });
        let pendingFirst!: Promise<boolean>;
        let pendingSilent!: Promise<void>;
        let pendingLatest!: Promise<boolean>;
        await act(async () => {
          pendingFirst = actions!.refresh();
        });
        await act(async () => {
          pendingSilent = actions!.refreshDirectory();
        });
        expect(state?.loading).toBe(true);
        const beforeUnmount = state;
        if (outcome === 'newer-request') {
          await act(async () => {
            pendingLatest = actions!.refresh();
          });
        } else {
          await act(async () => {
            root.unmount();
          });
        }
        await act(async () => {
          resolveSilent({
            schemaVersion: 1,
            runtimeId: 'opencode',
            view: { ...createRuntimeView(), defaultModel: 'TEST-refused-silent-view' },
          });
          await pendingSilent;
        });
        expect(loadView).toHaveBeenCalledTimes(outcome === 'newer-request' ? 3 : 2);
        expect(state?.loading).toBe(true);
        expect(state?.view).toBeNull();
        if (outcome === 'unmounted') expect(state).toBe(beforeUnmount);
        expect(
          trace.rows().find((row) => row.phase === 'finished' && row.silent === true)
        ).toMatchObject({
          sequenceCurrent: outcome === 'unmounted',
          contextCurrent: outcome === 'unmounted' ? false : null,
          loadingFalseSet: false,
        });
        await act(async () => {
          resolveFirst({ schemaVersion: 1, runtimeId: 'opencode', view: createRuntimeView() });
          expect(await pendingFirst).toBe(false);
        });
        expect(state?.loading).toBe(true);
        if (outcome === 'newer-request') {
          await act(async () => {
            resolveLatest({
              schemaVersion: 1,
              runtimeId: 'opencode',
              view: { ...createRuntimeView(), defaultModel: 'TEST-latest-view' },
            });
            expect(await pendingLatest).toBe(true);
          });
          expect(state?.loading).toBe(false);
          expect(state?.view?.defaultModel).toBe('TEST-latest-view');
        } else {
          expect(state).toBe(beforeUnmount);
        }
        expect(loadView).toHaveBeenCalledTimes(outcome === 'newer-request' ? 3 : 2);
      } finally {
        trace.restore();
      }
    }
  );

  it.each(['view', 'response-error', 'rejection'] as const)(
    'preserves the original %s when diagnostic emission throws',
    async (outcome) => {
      const raw: string[] = [];
      const diagnosticFailure = new Error('TEST-diagnostic-transport-failure');
      const debug = vi.spyOn(console, 'debug').mockImplementation((message: unknown) => {
        if (typeof message === 'string') raw.push(message);
        throw diagnosticFailure;
      });
      try {
        const realFailure = new Error('TEST-private-original-load-error');
        const success: RuntimeProviderManagementViewResponse = {
          schemaVersion: 1,
          runtimeId: 'opencode',
          view: { ...createRuntimeView(), defaultModel: 'TEST-private-original-model' },
        };
        const failure: RuntimeProviderManagementViewResponse = {
          schemaVersion: 1,
          runtimeId: 'opencode',
          error: {
            code: 'runtime-misconfigured',
            message: realFailure.message,
            recoverable: true,
            diagnostics: {
              summary: realFailure.message,
              likelyCause: 'TEST-private-original-cause',
              binaryPath: '/tmp/TEST-private-original-binary',
              command: 'TEST-private-original-command',
              projectPath: null,
              exitCode: null,
              stderrPreview: null,
              stdoutPreview: null,
              hints: [],
            },
          },
        };
        const loadView = vi.fn(() =>
          outcome === 'rejection'
            ? Promise.reject(realFailure)
            : Promise.resolve(outcome === 'response-error' ? failure : success)
        );
        Object.defineProperty(window, 'electronAPI', {
          configurable: true,
          value: { runtimeProviderManagement: { loadView } } as unknown as ElectronAPI,
        });
        const root = createRoot(host);
        await act(async () => {
          root.render(
            React.createElement(ConfigurableHarness, { enabled: true, loadViewOnEnable: false })
          );
        });
        await act(async () => {
          expect(await actions!.refresh()).toBe(outcome === 'view');
        });
        expect(loadView).toHaveBeenCalledTimes(1);
        expect(state?.loading).toBe(false);
        if (outcome === 'view') {
          expect(state?.view?.defaultModel).toBe(success.view!.defaultModel);
          expect(state?.error).toBeNull();
        } else {
          expect(state?.view).toBeNull();
          expect(state?.error).toBe(realFailure.message);
          expect(state?.errorDiagnostics).toBe(
            outcome === 'response-error' ? failure.error!.diagnostics : null
          );
        }
        expect(raw.length).toBeGreaterThan(0);
        expect(raw.join('\n')).not.toContain('TEST-private');
        expect(raw.join('\n')).not.toContain(diagnosticFailure.message);
      } finally {
        debug.mockRestore();
      }
    }
  );

  it('ignores stale provider views after project context changes', async () => {
    let resolveProjectA:
      | ((response: {
          schemaVersion: 1;
          runtimeId: 'opencode';
          view: RuntimeProviderManagementViewDto;
        }) => void)
      | null = null;
    const projectAResponse = new Promise<{
      schemaVersion: 1;
      runtimeId: 'opencode';
      view: RuntimeProviderManagementViewDto;
    }>((resolve) => {
      resolveProjectA = resolve;
    });
    const loadView = vi.fn((input: { projectPath?: string | null }) => {
      if (input.projectPath === '/tmp/project-a') {
        return projectAResponse;
      }
      return Promise.resolve({
        schemaVersion: 1,
        runtimeId: 'opencode',
        view: {
          ...createRuntimeView(),
          projectPath: '/tmp/project-b',
          defaultModel: 'opencode/project-b',
        },
      });
    });
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        runtimeProviderManagement: {
          loadView,
        },
      } as unknown as ElectronAPI,
    });

    const root = createRoot(host);
    await act(async () => {
      root.render(React.createElement(EnabledHarness, { projectPath: '/tmp/project-a' }));
      await Promise.resolve();
    });
    await act(async () => {
      root.render(React.createElement(EnabledHarness, { projectPath: '/tmp/project-b' }));
      await Promise.resolve();
    });

    expect(state?.view?.projectPath).toBe('/tmp/project-b');

    await act(async () => {
      resolveProjectA?.({
        schemaVersion: 1,
        runtimeId: 'opencode',
        view: {
          ...createRuntimeView(),
          projectPath: '/tmp/project-a',
          defaultModel: 'opencode/project-a',
        },
      });
      await Promise.resolve();
    });

    expect(state?.view?.projectPath).toBe('/tmp/project-b');
    expect(state?.view?.defaultModel).toBe('opencode/project-b');

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('reissues a requested view after temporary project-context hydration', async () => {
    const loadView = vi.fn((input: { projectPath?: string | null }) =>
      Promise.resolve({
        schemaVersion: 1 as const,
        runtimeId: 'opencode' as const,
        view: {
          ...createRuntimeView(),
          projectPath: input.projectPath ?? null,
          defaultModel: input.projectPath === '/tmp/project-b' ? 'opencode/project-b' : null,
        },
      })
    );
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: { runtimeProviderManagement: { loadView } } as unknown as ElectronAPI,
    });
    const root = createRoot(host);

    await act(async () => {
      root.render(
        React.createElement(ConfigurableHarness, {
          enabled: true,
          projectPath: '/tmp/project-a',
          loadViewOnEnable: false,
        })
      );
      await Promise.resolve();
    });
    await act(async () => {
      await actions?.refresh();
    });
    expect(state?.view?.projectPath).toBe('/tmp/project-a');

    await act(async () => {
      root.render(
        React.createElement(ConfigurableHarness, {
          enabled: false,
          projectPath: '/tmp/project-b',
          loadViewOnEnable: false,
          preserveViewRequestOnDisable: true,
        })
      );
      await Promise.resolve();
    });
    expect(state?.view).toBeNull();

    await act(async () => {
      root.render(
        React.createElement(ConfigurableHarness, {
          enabled: true,
          projectPath: '/tmp/project-b',
          loadViewOnEnable: false,
        })
      );
      await Promise.resolve();
    });
    await vi.waitFor(() => expect(state?.view?.projectPath).toBe('/tmp/project-b'));
    expect(state?.view?.defaultModel).toBe('opencode/project-b');
    expect(loadView).toHaveBeenCalledTimes(2);
  });

  it('restarts provider directory loading when project context changes while loading', async () => {
    let resolveProjectADirectory:
      | ((response: RuntimeProviderManagementDirectoryResponse) => void)
      | null = null;
    let resolveProjectBDirectory:
      | ((response: RuntimeProviderManagementDirectoryResponse) => void)
      | null = null;
    const projectBEntry: RuntimeProviderDirectoryEntryDto = {
      ...createOpenAiLocalDirectoryEntry(),
      providerId: 'project-b-provider',
      displayName: 'Project B Provider',
    };
    const loadView = vi.fn((input: { projectPath?: string | null }) =>
      Promise.resolve({
        schemaVersion: 1,
        runtimeId: 'opencode',
        view: {
          ...createRuntimeView(),
          projectPath: input.projectPath ?? null,
        },
      })
    );
    const loadProviderDirectory = vi.fn((input: { projectPath?: string | null }) => {
      if (input.projectPath === '/tmp/project-a') {
        return new Promise<RuntimeProviderManagementDirectoryResponse>((resolve) => {
          resolveProjectADirectory = resolve;
        });
      }
      return new Promise<RuntimeProviderManagementDirectoryResponse>((resolve) => {
        resolveProjectBDirectory = resolve;
      });
    });
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        runtimeProviderManagement: {
          loadView,
          loadProviderDirectory,
        },
      } as unknown as ElectronAPI,
    });

    const root = createRoot(host);
    await act(async () => {
      root.render(React.createElement(EnabledHarness, { projectPath: '/tmp/project-a' }));
      await Promise.resolve();
    });
    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 10));
      await vi.waitFor(() => {
        expect(loadProviderDirectory).toHaveBeenCalledWith({
          runtimeId: 'opencode',
          projectPath: '/tmp/project-a',
          query: null,
          filter: 'all',
          limit: 50,
          cursor: null,
          refresh: false,
        });
      });
    });

    await act(async () => {
      root.render(React.createElement(EnabledHarness, { projectPath: '/tmp/project-b' }));
      await Promise.resolve();
    });
    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 10));
      await vi.waitFor(() => {
        expect(loadProviderDirectory).toHaveBeenCalledWith({
          runtimeId: 'opencode',
          projectPath: '/tmp/project-b',
          query: null,
          filter: 'all',
          limit: 50,
          cursor: null,
          refresh: false,
        });
      });
    });

    await act(async () => {
      resolveProjectBDirectory?.({
        schemaVersion: 1,
        runtimeId: 'opencode',
        directory: {
          runtimeId: 'opencode',
          totalCount: 1,
          returnedCount: 1,
          query: null,
          filter: 'all',
          limit: 50,
          cursor: null,
          nextCursor: null,
          fetchedAt: '2026-05-22T00:00:00.000Z',
          entries: [projectBEntry],
          diagnostics: [],
        },
      });
      await Promise.resolve();
    });

    expect(state?.directoryEntries.map((entry) => entry.providerId)).toEqual([
      'project-b-provider',
    ]);

    await act(async () => {
      resolveProjectADirectory?.({
        schemaVersion: 1,
        runtimeId: 'opencode',
        directory: {
          runtimeId: 'opencode',
          totalCount: 1,
          returnedCount: 1,
          query: null,
          filter: 'all',
          limit: 50,
          cursor: null,
          nextCursor: null,
          fetchedAt: '2026-05-22T00:00:00.000Z',
          entries: [createOpenAiLocalDirectoryEntry()],
          diagnostics: [],
        },
      });
      await Promise.resolve();
    });

    expect(state?.directoryEntries.map((entry) => entry.providerId)).toEqual([
      'project-b-provider',
    ]);

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('drops stale model probe results after project context changes', async () => {
    const modelId = 'llama.cpp/qwen-test:0.5b';
    let resolveProbe: ((value: RuntimeProviderManagementModelTestResponse) => void) | null = null;
    const loadView = vi.fn((input: { projectPath?: string | null }) =>
      Promise.resolve({
        schemaVersion: 1,
        runtimeId: 'opencode',
        view: {
          ...createRuntimeView(),
          projectPath: input.projectPath ?? null,
          defaultModel: input.projectPath === '/tmp/project-b' ? 'opencode/project-b' : null,
        },
      })
    );
    const testModel = vi.fn(
      () =>
        new Promise<RuntimeProviderManagementModelTestResponse>((resolve) => {
          resolveProbe = resolve;
        })
    );
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        runtimeProviderManagement: {
          loadView,
          testModel,
        },
      } as unknown as ElectronAPI,
    });

    const root = createRoot(host);
    await act(async () => {
      root.render(React.createElement(EnabledHarness, { projectPath: '/tmp/project-a' }));
      await Promise.resolve();
    });

    let probe: ReturnType<RuntimeProviderManagementActions['testModel']> | null = null;
    await act(async () => {
      probe = actions?.testModel('llama.cpp', modelId) ?? null;
      await Promise.resolve();
    });

    expect(testModel).toHaveBeenCalledWith({
      runtimeId: 'opencode',
      providerId: 'llama.cpp',
      modelId,
      projectPath: '/tmp/project-a',
      requestGroupId:
        'runtime-provider-management:opencode:model-test:llama.cpp:llama.cpp/qwen-test:0.5b:1',
    });
    expect(state?.testingModelIds).toEqual([modelId]);

    await act(async () => {
      root.render(React.createElement(EnabledHarness, { projectPath: '/tmp/project-b' }));
      await Promise.resolve();
    });

    expect(state?.view?.projectPath).toBe('/tmp/project-b');
    expect(state?.testingModelIds).toEqual([]);

    await act(async () => {
      resolveProbe?.({
        schemaVersion: 1,
        runtimeId: 'opencode',
        result: {
          providerId: 'llama.cpp',
          modelId,
          ok: true,
          availability: 'available',
          message: 'Stale project A probe passed',
          diagnostics: [],
        },
      });
      await probe;
    });

    expect(state?.view?.projectPath).toBe('/tmp/project-b');
    expect(state?.modelResults[modelId]).toBeUndefined();

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('drops stale set-default responses after project context changes', async () => {
    const projectAModelId = 'llama.cpp/project-a:0.5b';
    let resolveSetDefault: ((value: RuntimeProviderManagementViewResponse) => void) | null = null;
    const loadView = vi.fn((input: { projectPath?: string | null }) =>
      Promise.resolve({
        schemaVersion: 1,
        runtimeId: 'opencode',
        view: {
          ...createRuntimeView(),
          projectPath: input.projectPath ?? null,
          defaultModel: input.projectPath === '/tmp/project-b' ? 'opencode/project-b' : null,
        },
      })
    );
    const setDefaultModel = vi.fn(
      () =>
        new Promise<RuntimeProviderManagementViewResponse>((resolve) => {
          resolveSetDefault = resolve;
        })
    );
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        runtimeProviderManagement: {
          loadView,
          setDefaultModel,
        },
      } as unknown as ElectronAPI,
    });

    const root = createRoot(host);
    await act(async () => {
      root.render(React.createElement(EnabledHarness, { projectPath: '/tmp/project-a' }));
      await Promise.resolve();
    });

    let setDefault: Promise<boolean> | null = null;
    await act(async () => {
      setDefault = actions?.setDefaultModel('llama.cpp', projectAModelId, 'project') ?? null;
      await Promise.resolve();
    });

    expect(setDefaultModel).toHaveBeenCalledWith({
      runtimeId: 'opencode',
      providerId: 'llama.cpp',
      modelId: projectAModelId,
      probe: false,
      scope: 'project',
      projectPath: '/tmp/project-a',
    });
    expect(state?.savingDefaultModelId).toBe(projectAModelId);

    await act(async () => {
      root.render(React.createElement(EnabledHarness, { projectPath: '/tmp/project-b' }));
      await Promise.resolve();
    });

    expect(state?.view?.projectPath).toBe('/tmp/project-b');
    expect(state?.savingDefaultModelId).toBe(projectAModelId);

    await act(async () => {
      resolveSetDefault?.({
        schemaVersion: 1,
        runtimeId: 'opencode',
        view: {
          ...createRuntimeView(),
          projectPath: '/tmp/project-a',
          defaultModel: projectAModelId,
        },
      });
      await setDefault;
    });

    expect(state?.view?.projectPath).toBe('/tmp/project-b');
    expect(state?.view?.defaultModel).toBe('opencode/project-b');
    expect(state?.selectedModelId).toBe('opencode/project-b');
    expect(state?.successMessage).toBeNull();
    expect(state?.savingDefaultModelId).toBeNull();

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it.each([
    ['response', 'replace'],
    ['response', 'aba'],
    ['response-error', 'replace'],
    ['rejection', 'aba'],
    ['external', 'replace'],
    ['refresh', 'aba'],
    ['response', 'project'],
    ['refresh', 'project'],
  ] as const)(
    'scopes all-projects default completion to its runtime (%s, %s)',
    async (phase, transition) => {
      const modelId = 'openai/new-default';
      const replacementModelId = 'openai/replacement-default';
      const sameRuntime = transition === 'project';
      let currentModelId: string | null = null;
      let resolveMutation!: (value: RuntimeProviderManagementViewResponse) => void;
      let rejectMutation!: (reason: Error) => void;
      let resolveExternal!: (value: boolean) => void;
      let resolveRefresh!: (value: RuntimeProviderManagementViewResponse) => void;
      let holdNextRefresh = false;
      const viewResponse = (
        projectPath: string | null,
        defaultModel: string | null
      ): RuntimeProviderManagementViewResponse => ({
        schemaVersion: 1,
        runtimeId: 'opencode',
        view: {
          ...createRuntimeView(),
          projectPath,
          defaultModel,
          allProjectsDefaultModel: defaultModel,
          defaultModelSource: defaultModel ? 'all_projects' : null,
        },
      });
      const loadView = vi.fn((input: { projectPath?: string | null }) => {
        if (holdNextRefresh) {
          holdNextRefresh = false;
          return new Promise<RuntimeProviderManagementViewResponse>((resolve) => {
            resolveRefresh = resolve;
          });
        }
        return Promise.resolve(viewResponse(input.projectPath ?? null, currentModelId));
      });
      const setDefaultModel = vi.fn(
        () =>
          new Promise<RuntimeProviderManagementViewResponse>((resolve, reject) => {
            resolveMutation = resolve;
            rejectMutation = reject;
          })
      );
      const onProviderChanged = vi.fn(() =>
        phase === 'external'
          ? new Promise<boolean>((resolve) => {
              resolveExternal = resolve;
            })
          : Promise.resolve(true)
      );
      Object.defineProperty(window, 'electronAPI', {
        configurable: true,
        value: {
          runtimeProviderManagement: {
            loadView,
            setDefaultModel,
            loadProviderDirectory: vi.fn(async () => createEmptyDirectoryResponse()),
          },
        } as unknown as ElectronAPI,
      });

      const root = createRoot(host);
      const render = async (runtimeRevision: string, projectPath: string) => {
        await act(async () => {
          root.render(
            React.createElement(ConfigurableHarness, {
              enabled: true,
              runtimeRevision,
              projectPath,
              onProviderChanged,
            })
          );
        });
      };
      const projectA = '/tmp/TEST-global-default-a';
      const projectB = '/tmp/TEST-global-default-b';
      await render('runtime-a', projectA);
      let pending!: Promise<boolean>;
      await act(async () => {
        pending = actions!.setDefaultModel('openai', modelId, 'all_projects');
      });
      expect(setDefaultModel).toHaveBeenCalledWith({
        runtimeId: 'opencode',
        providerId: 'openai',
        modelId,
        probe: false,
        scope: 'all_projects',
        projectPath: projectA,
      });

      if (phase === 'external' || phase === 'refresh') {
        holdNextRefresh = phase === 'refresh';
        await act(async () => resolveMutation(viewResponse(projectA, modelId)));
        expect(onProviderChanged).toHaveBeenCalledWith('configuration');
        if (phase === 'refresh') expect(resolveRefresh).toBeTypeOf('function');
      }

      currentModelId = sameRuntime ? modelId : replacementModelId;
      if (sameRuntime) {
        await render('runtime-a', projectB);
      } else {
        await render('runtime-b', projectA);
        if (transition === 'aba') await render('runtime-a', projectA);
      }
      const readsBeforeCompletion = loadView.mock.calls.length;
      let result: boolean | undefined;
      await act(async () => {
        if (phase === 'external') {
          resolveExternal(true);
        } else if (phase === 'refresh') {
          resolveRefresh(viewResponse(projectA, modelId));
        } else if (phase === 'response-error') {
          resolveMutation({
            schemaVersion: 1,
            runtimeId: 'opencode',
            error: { code: 'unsupported-action', message: 'Stale failure', recoverable: true },
          });
        } else if (phase === 'rejection') {
          rejectMutation(new Error('Stale rejection'));
        } else {
          resolveMutation(viewResponse(projectA, modelId));
        }
        result = await pending;
      });

      expect(result).toBe(sameRuntime);
      expect(state?.view?.projectPath).toBe(sameRuntime ? projectB : projectA);
      expect(state?.view?.defaultModel).toBe(currentModelId);
      expect(state?.selectedModelId).toBe(currentModelId);
      expect(state?.error).toBeNull();
      expect(state?.warningMessage).toBeNull();
      expect(state?.savingDefaultModelId).toBeNull();
      if (sameRuntime) {
        expect(state?.successMessage).toContain(modelId);
        expect(onProviderChanged).toHaveBeenCalledOnce();
        expect(loadView).toHaveBeenCalledTimes(readsBeforeCompletion + 1);
      } else {
        expect(state?.successMessage).toBeNull();
        expect(loadView).toHaveBeenCalledTimes(readsBeforeCompletion);
        expect(onProviderChanged).toHaveBeenCalledTimes(
          phase === 'external' || phase === 'refresh' ? 1 : 0
        );
      }

      await act(async () => root.unmount());
    }
  );

  it('clears pending provider save state after project context changes', async () => {
    const connectedProvider: RuntimeProviderConnectionDto = {
      ...createOpenAiLocalProvider(),
      ownership: ['managed'],
      detail: 'Connected via managed OpenCode credential',
    };
    let resolveConnect: ((value: RuntimeProviderManagementProviderResponse) => void) | null = null;
    const loadView = vi.fn((input: { projectPath?: string | null }) =>
      Promise.resolve({
        schemaVersion: 1,
        runtimeId: 'opencode',
        view: {
          ...createRuntimeView(),
          projectPath: input.projectPath ?? null,
          defaultModel: input.projectPath === '/tmp/project-b' ? 'opencode/project-b' : null,
        },
      })
    );
    const loadProviderDirectory = vi.fn(() =>
      Promise.resolve({
        schemaVersion: 1,
        runtimeId: 'opencode',
        directory: {
          runtimeId: 'opencode',
          totalCount: 1,
          returnedCount: 1,
          query: null,
          filter: 'all',
          limit: 50,
          cursor: null,
          nextCursor: null,
          fetchedAt: '2026-04-25T00:00:00.000Z',
          entries: [createOpenAiLocalDirectoryEntry()],
          diagnostics: [],
        },
      })
    );
    const loadSetupForm = vi.fn(() =>
      Promise.resolve({
        schemaVersion: 1,
        runtimeId: 'opencode',
        setupForm: {
          runtimeId: 'opencode',
          providerId: 'openai',
          displayName: 'OpenAI',
          method: 'api',
          supported: true,
          title: 'Connect OpenAI',
          description: null,
          submitLabel: 'Connect',
          disabledReason: null,
          source: 'curated',
          secret: {
            key: 'key',
            label: 'API key',
            placeholder: 'Paste API key',
            required: true,
          },
          prompts: [],
        },
      })
    );
    const connectProvider = vi.fn(
      (_input: { oauthOperationId?: string }) =>
        new Promise<RuntimeProviderManagementProviderResponse>((resolve) => {
          resolveConnect = resolve;
        })
    );
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        runtimeProviderManagement: {
          loadView,
          loadProviderDirectory,
          loadSetupForm,
          connectProvider,
        },
      } as unknown as ElectronAPI,
    });

    const root = createRoot(host);
    await act(async () => {
      root.render(React.createElement(EnabledHarness, { projectPath: '/tmp/project-a' }));
      await Promise.resolve();
    });

    await act(async () => {
      actions?.startConnect('openai');
      actions?.setApiKeyValue('sk-project-a');
      await vi.waitFor(() => {
        expect(loadSetupForm).toHaveBeenCalled();
      });
    });

    let submitPromise: ReturnType<RuntimeProviderManagementActions['submitConnect']> | null = null;
    await act(async () => {
      submitPromise = actions?.submitConnect('openai') ?? null;
      await vi.waitFor(() => {
        expect(connectProvider).toHaveBeenCalledWith({
          runtimeId: 'opencode',
          providerId: 'openai',
          method: 'api',
          apiKey: 'sk-project-a',
          metadata: {},
          projectPath: '/tmp/project-a',
        });
      });
      await Promise.resolve();
    });

    expect(state?.savingProviderId).toBe('openai');

    await act(async () => {
      root.render(React.createElement(EnabledHarness, { projectPath: '/tmp/project-b' }));
      await Promise.resolve();
      await Promise.resolve();
    });
    await vi.waitFor(() => {
      expect(loadView).toHaveBeenCalledWith({
        runtimeId: 'opencode',
        projectPath: '/tmp/project-b',
      });
    });

    expect(state?.savingProviderId).toBeNull();
    expect(state?.activeFormProviderId).toBeNull();

    await act(async () => {
      resolveConnect?.({
        schemaVersion: 1,
        runtimeId: 'opencode',
        provider: connectedProvider,
      });
      await submitPromise;
    });

    expect(state?.view?.providers).toEqual([]);
    expect(state?.savingProviderId).toBeNull();
    expect(state?.setupSubmitError).toBeNull();

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('refreshes view and catalog after forgetting managed auth while local auth remains', async () => {
    const localProvider = createOpenAiLocalProvider();
    const loadView = vi.fn(() =>
      Promise.resolve({
        schemaVersion: 1,
        runtimeId: 'opencode',
        view: createRuntimeView([localProvider]),
      })
    );
    const loadProviderDirectory = vi.fn(() =>
      Promise.resolve({
        schemaVersion: 1,
        runtimeId: 'opencode',
        directory: {
          runtimeId: 'opencode',
          totalCount: 1,
          returnedCount: 1,
          query: null,
          filter: 'all',
          limit: 50,
          cursor: null,
          nextCursor: null,
          fetchedAt: '2026-04-25T00:00:00.000Z',
          entries: [createOpenAiLocalDirectoryEntry()],
          diagnostics: [],
        },
      })
    );
    const forgetCredential = vi.fn(() =>
      Promise.resolve({
        schemaVersion: 1,
        runtimeId: 'opencode',
        provider: localProvider,
      })
    );
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        runtimeProviderManagement: {
          loadView,
          loadProviderDirectory,
          forgetCredential,
          loadModels: vi.fn(() =>
            Promise.resolve({
              schemaVersion: 1,
              runtimeId: 'opencode',
              models: {
                runtimeId: 'opencode',
                providerId: 'openai',
                models: [],
                defaultModelId: null,
                diagnostics: [],
              },
            })
          ),
        },
      } as unknown as ElectronAPI,
    });

    const root = createRoot(host);
    await act(async () => {
      root.render(React.createElement(EnabledHarness, { projectPath: '/tmp/project-a' }));
      await Promise.resolve();
    });
    await vi.waitFor(() => {
      expect(loadView).toHaveBeenCalledTimes(1);
    });

    await act(async () => {
      await actions?.forgetProvider('openai');
    });

    expect(forgetCredential).toHaveBeenCalledWith({
      runtimeId: 'opencode',
      providerId: 'openai',
      projectPath: '/tmp/project-a',
    });
    expect(loadView).toHaveBeenCalledTimes(2);
    const refreshDirectoryArgs = {
      runtimeId: 'opencode',
      projectPath: '/tmp/project-a',
      query: null,
      filter: 'all',
      limit: 50,
      cursor: null,
      refresh: true,
    };
    expect(loadProviderDirectory).toHaveBeenCalledWith(refreshDirectoryArgs);
    expect(state?.successMessage).toBe(
      'Managed credential removed. Provider remains connected through local OpenCode credentials.'
    );

    await act(async () => {
      await actions?.refreshDirectory();
    });

    expect(loadView).toHaveBeenCalledTimes(3);
    expect(
      loadProviderDirectory.mock.calls.filter((call) => {
        const input = (call as unknown[])[0] as
          | { refresh?: boolean; summary?: boolean }
          | undefined;
        return input?.refresh === true && !input.summary;
      })
    ).toHaveLength(2);
    expect(state?.successMessage).toBeNull();

    await act(async () => {
      root.unmount();
    });
  });

  it('refreshes the view and catalog after a confirmed connection', async () => {
    const disconnectedProvider: RuntimeProviderConnectionDto = {
      ...createOpenAiLocalProvider(),
      state: 'not-connected',
      ownership: [],
      modelCount: 0,
      actions: [
        {
          id: 'connect',
          label: 'Connect',
          enabled: true,
          disabledReason: null,
          requiresSecret: true,
          ownershipScope: 'managed',
        },
      ],
      detail: null,
    };
    const connectedProvider = {
      ...createOpenAiLocalProvider(),
      verifiedModelId: 'openai/gpt-4.1',
    };
    const initialViewResponse = {
      schemaVersion: 1 as const,
      runtimeId: 'opencode' as const,
      view: createRuntimeView([disconnectedProvider]),
    };
    const refreshedViewResponse = {
      schemaVersion: 1 as const,
      runtimeId: 'opencode' as const,
      view: createRuntimeView([connectedProvider]),
    };
    const directoryResponse = {
      schemaVersion: 1 as const,
      runtimeId: 'opencode' as const,
      directory: {
        runtimeId: 'opencode' as const,
        totalCount: 1,
        returnedCount: 1,
        query: null,
        filter: 'all' as const,
        limit: 50,
        cursor: null,
        nextCursor: null,
        fetchedAt: '2026-04-25T00:00:00.000Z',
        entries: [createOpenAiLocalDirectoryEntry()],
        diagnostics: [],
      },
    };
    const loadView = vi
      .fn()
      .mockResolvedValueOnce(initialViewResponse)
      .mockResolvedValue(refreshedViewResponse);
    const loadProviderDirectory = vi.fn().mockResolvedValue(directoryResponse);
    const loadSetupForm = vi.fn(() =>
      Promise.resolve({
        schemaVersion: 1,
        runtimeId: 'opencode',
        setupForm: {
          runtimeId: 'opencode',
          providerId: 'openai',
          displayName: 'OpenAI',
          method: 'api',
          supported: true,
          title: 'Connect OpenAI',
          description: null,
          submitLabel: 'Connect',
          disabledReason: null,
          source: 'curated',
          secret: {
            key: 'key',
            label: 'API key',
            placeholder: 'Paste API key',
            required: true,
          },
          prompts: [],
        },
      })
    );
    const connectProvider = vi.fn(() =>
      Promise.resolve({
        schemaVersion: 1,
        runtimeId: 'opencode',
        provider: connectedProvider,
      })
    );
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        runtimeProviderManagement: {
          loadView,
          loadProviderDirectory,
          loadSetupForm,
          connectProvider,
          loadModels: vi.fn(() =>
            Promise.resolve({
              schemaVersion: 1,
              runtimeId: 'opencode',
              models: {
                runtimeId: 'opencode',
                providerId: 'openai',
                models: [],
                defaultModelId: null,
                diagnostics: [],
              },
            })
          ),
        },
      } as unknown as ElectronAPI,
    });

    const root = createRoot(host);
    await act(async () => {
      root.render(React.createElement(EnabledHarness, { projectPath: '/tmp/project-a' }));
      await Promise.resolve();
    });
    await act(async () => {
      actions?.startConnect('openai');
      actions?.setApiKeyValue('sk-good-value');
    });
    await vi.waitFor(() => {
      expect(loadSetupForm).toHaveBeenCalled();
    });

    await act(async () => {
      expect(await actions?.submitConnect('openai')).toEqual({
        status: 'connected',
        verifiedModelId: 'openai/gpt-4.1',
      });
    });
    expect(state?.activeFormProviderId).toBeNull();

    expect(loadView).toHaveBeenCalledTimes(2);
    expect(
      loadProviderDirectory.mock.calls.filter((call) => {
        const input = (call as unknown[])[0] as
          | { refresh?: boolean; summary?: boolean }
          | undefined;
        return input?.refresh === true && !input.summary;
      })
    ).toHaveLength(1);
    expect(state?.savingProviderId).toBeNull();
    expect(state?.successMessage).toBe('OpenAI connected and verified with openai/gpt-4.1.');

    await act(async () => {
      root.unmount();
    });
  });

  it('keeps provider data visible during catalog refresh', async () => {
    const localProvider = { ...createOpenAiLocalProvider(), modelCount: 0 };
    const localDirectoryEntry = { ...createOpenAiLocalDirectoryEntry(), modelCount: 0 };
    const viewResponse = {
      schemaVersion: 1 as const,
      runtimeId: 'opencode' as const,
      view: createRuntimeView([localProvider]),
    };
    const directoryResponse = {
      schemaVersion: 1 as const,
      runtimeId: 'opencode' as const,
      directory: {
        runtimeId: 'opencode' as const,
        totalCount: 1,
        returnedCount: 1,
        query: null,
        filter: 'all' as const,
        limit: 50,
        cursor: null,
        nextCursor: null,
        fetchedAt: '2026-04-25T00:00:00.000Z',
        entries: [localDirectoryEntry],
        diagnostics: [],
      },
    };
    let resolveRefreshView: (() => void) | null = null;
    let resolveRefreshDirectory: (() => void) | null = null;
    const loadView = vi
      .fn()
      .mockResolvedValueOnce(viewResponse)
      .mockImplementation(
        () =>
          new Promise<typeof viewResponse>((resolve) => {
            resolveRefreshView = () => resolve(viewResponse);
          })
      );
    const loadProviderDirectory = vi
      .fn()
      .mockResolvedValueOnce(directoryResponse)
      .mockImplementation(
        () =>
          new Promise<typeof directoryResponse>((resolve) => {
            resolveRefreshDirectory = () => resolve(directoryResponse);
          })
      );
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        runtimeProviderManagement: {
          loadView,
          loadProviderDirectory,
          loadModels: vi.fn(() =>
            Promise.resolve({
              schemaVersion: 1,
              runtimeId: 'opencode',
              models: {
                runtimeId: 'opencode',
                providerId: 'openai',
                models: [],
                defaultModelId: null,
                diagnostics: [],
              },
            })
          ),
        },
      } as unknown as ElectronAPI,
    });

    const root = createRoot(host);
    await act(async () => {
      root.render(React.createElement(EnabledHarness, { projectPath: '/tmp/project-a' }));
      await Promise.resolve();
    });
    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 10));
    });
    await act(async () => {
      await vi.waitFor(() => {
        expect(state?.providers).toHaveLength(1);
        expect(state?.directoryEntries).toHaveLength(1);
      });
    });

    let refreshPromise: Promise<void> | null = null;
    await act(async () => {
      refreshPromise = actions?.refreshDirectory() ?? null;
      await Promise.resolve();
    });

    expect(state?.loading).toBe(false);
    expect(state?.directoryRefreshing).toBe(true);
    expect(state?.providers).toHaveLength(1);
    expect(state?.directoryEntries).toHaveLength(1);

    await act(async () => {
      resolveRefreshView?.();
      resolveRefreshDirectory?.();
      await refreshPromise;
    });

    expect(state?.loading).toBe(false);
    expect(state?.directoryRefreshing).toBe(false);

    await act(async () => {
      root.unmount();
    });
  });

  it('lazy-loads provider directory and ignores stale search responses', async () => {
    let resolveFirst: ((value: unknown) => void) | null = null;
    const loadView = vi.fn(() =>
      Promise.resolve({
        schemaVersion: 1,
        runtimeId: 'opencode',
        view: {
          runtimeId: 'opencode',
          title: 'OpenCode',
          runtime: {
            state: 'ready',
            cliPath: '/opt/homebrew/bin/opencode',
            version: '1.0.0',
            managedProfile: 'active',
            localAuth: 'synced',
          },
          providers: [],
          defaultModel: null,
          fallbackModel: null,
          diagnostics: [],
        },
      })
    );
    const deepseekDirectoryResponse = {
      schemaVersion: 1 as const,
      runtimeId: 'opencode' as const,
      directory: {
        runtimeId: 'opencode' as const,
        totalCount: 1,
        returnedCount: 1,
        query: 'deep',
        filter: 'all' as const,
        limit: 50,
        cursor: null,
        nextCursor: null,
        fetchedAt: '2026-04-25T00:00:00.000Z',
        entries: [
          {
            providerId: 'deepseek',
            displayName: 'DeepSeek',
            state: 'available' as const,
            setupKind: 'available-readonly' as const,
            ownership: [],
            recommended: false,
            modelCount: 62,
            authMethods: [],
            defaultModelId: null,
            sources: ['opencode-provider'] as const,
            sourceLabel: 'OpenCode catalog',
            providerSource: 'models.dev',
            detail: null,
            actions: [],
            metadata: {
              hasKnownModels: true,
              requiresManualConfig: false,
              supportedInlineAuth: false,
              configuredAuthless: false,
            },
          },
        ],
        diagnostics: [],
      },
    };
    const loadProviderDirectory = vi.fn().mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFirst = resolve;
        })
    );
    loadProviderDirectory.mockResolvedValue(deepseekDirectoryResponse);
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        runtimeProviderManagement: {
          loadView,
          loadProviderDirectory,
        },
      } as unknown as ElectronAPI,
    });

    const root = createRoot(host);
    await act(async () => {
      root.render(React.createElement(EnabledHarness, { projectPath: '/tmp/project-a' }));
      await Promise.resolve();
    });

    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 10));
    });
    await act(async () => {
      await vi.waitFor(() => {
        expect(loadProviderDirectory).toHaveBeenCalled();
      });
    });
    const callCountBeforeSearch = loadProviderDirectory.mock.calls.length;

    act(() => {
      actions?.setProviderQuery('deep');
    });
    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 300));
      await vi.waitFor(() => {
        expect(loadProviderDirectory.mock.calls.length).toBeGreaterThan(callCountBeforeSearch);
      });
    });

    await act(async () => {
      resolveFirst?.({
        schemaVersion: 1,
        runtimeId: 'opencode',
        directory: {
          runtimeId: 'opencode',
          totalCount: 1,
          returnedCount: 1,
          query: null,
          filter: 'all',
          limit: 50,
          cursor: null,
          nextCursor: null,
          fetchedAt: '2026-04-25T00:00:00.000Z',
          entries: [
            {
              providerId: 'openrouter',
              displayName: 'OpenRouter',
              state: 'connected',
              setupKind: 'connected',
              ownership: ['managed'],
              recommended: true,
              modelCount: 174,
              authMethods: ['api'],
              defaultModelId: null,
              sources: ['opencode-provider'],
              sourceLabel: 'OpenCode catalog',
              providerSource: 'models.dev',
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
        },
      });
      await Promise.resolve();
    });

    expect(loadProviderDirectory).toHaveBeenLastCalledWith({
      runtimeId: 'opencode',
      projectPath: '/tmp/project-a',
      query: 'deep',
      filter: 'all',
      limit: 50,
      cursor: null,
      refresh: false,
    });
    expect(state?.directoryEntries.map((entry) => entry.providerId)).toEqual(['deepseek']);
  });

  it('keeps the API key draft when provider connect fails', async () => {
    const loadSetupForm = vi.fn(() =>
      Promise.resolve({
        schemaVersion: 1,
        runtimeId: 'opencode',
        setupForm: {
          runtimeId: 'opencode',
          providerId: 'openrouter',
          displayName: 'OpenRouter',
          method: 'api',
          supported: true,
          title: 'Connect OpenRouter',
          description: null,
          submitLabel: 'Connect',
          disabledReason: null,
          source: 'curated',
          secret: {
            key: 'key',
            label: 'API key',
            placeholder: 'Paste API key',
            required: true,
          },
          prompts: [],
        },
      })
    );
    const connectProvider = vi.fn(() =>
      Promise.resolve({
        schemaVersion: 1,
        runtimeId: 'opencode',
        error: {
          code: 'auth-failed',
          message: 'Invalid API key',
        },
      })
    );
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        runtimeProviderManagement: {
          loadSetupForm,
          connectProvider,
        },
      } as unknown as ElectronAPI,
    });

    const root = createRoot(host);
    await act(async () => {
      root.render(React.createElement(Harness));
      await Promise.resolve();
    });

    act(() => {
      actions?.startConnect('openrouter');
      actions?.setApiKeyValue('sk-bad-value');
    });
    await act(async () => {
      await vi.waitFor(() => {
        expect(loadSetupForm).toHaveBeenCalled();
      });
    });

    await act(async () => {
      await actions?.submitConnect('openrouter');
    });

    expect(connectProvider).toHaveBeenCalledWith({
      runtimeId: 'opencode',
      providerId: 'openrouter',
      method: 'api',
      apiKey: 'sk-bad-value',
      metadata: {},
      projectPath: null,
    });
    expect(state?.error).toBeNull();
    expect(state?.setupSubmitError).toBe(
      'OpenRouter rejected this API key. Copy the key from the correct account or subscription plan, then try again.'
    );
    expect(state?.apiKeyValue).toBe('sk-bad-value');
    expect(posthogMocks.capturePostHogEvent).toHaveBeenCalledWith('provider_setup:connection_end', {
      event_schema_version: 2,
      runtime: 'opencode',
      provider: 'openrouter',
      auth_method: 'api_key',
      connection_intent: 'connect',
      outcome: 'failed',
      model_verified: false,
      success: false,
      error_class: 'auth',
      duration_ms_bucket: 'lt_1s',
    });
  });

  it('explains Copilot model access separately from GitHub authentication', async () => {
    const loadSetupForm = vi.fn(() =>
      Promise.resolve({
        schemaVersion: 1,
        runtimeId: 'opencode',
        setupForm: {
          runtimeId: 'opencode',
          providerId: 'github-copilot',
          displayName: 'GitHub Copilot',
          method: 'oauth',
          supported: true,
          title: 'Connect GitHub Copilot',
          description: null,
          submitLabel: 'Continue in browser',
          disabledReason: null,
          source: 'oauth',
          secret: null,
          prompts: [],
        },
      })
    );
    const connectProvider = vi.fn(() =>
      Promise.resolve({
        schemaVersion: 1,
        runtimeId: 'opencode',
        error: {
          code: 'model-access-unavailable' as const,
          message: 'GitHub sign-in succeeded, but no tested explicit Copilot model was usable.',
          recoverable: true,
        },
      })
    );
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        runtimeProviderManagement: {
          loadSetupForm,
          connectProvider,
        },
      } as unknown as ElectronAPI,
    });

    const root = createRoot(host);
    await act(async () => {
      root.render(React.createElement(Harness));
      await Promise.resolve();
    });

    act(() => actions?.startConnect('github-copilot'));
    await act(async () => {
      await vi.waitFor(() => expect(loadSetupForm).toHaveBeenCalled());
    });
    await act(async () => {
      await actions?.submitConnect('github-copilot');
    });

    expect(state?.setupSubmitError).toContain('GitHub sign-in succeeded');
    expect(state?.setupSubmitErrorDiagnostics).toMatchObject({
      errorCode: 'model-access-unavailable',
      summary: 'GitHub authentication succeeded, but no tested explicit Copilot model was usable.',
    });
    expect(state?.setupSubmitErrorDiagnostics?.likelyCause).toContain('plan name is not reported');
    expect(state?.setupSubmitErrorDiagnostics?.hints).toContain(
      'Copilot Free and Student accounts use Auto model selection, which Agent Teams does not support yet.'
    );

    await act(async () => root.unmount());
  });

  it('keeps setup form diagnostics available when submit is attempted after form load failure', async () => {
    const loadSetupForm = vi.fn(() =>
      Promise.resolve({
        schemaVersion: 1,
        runtimeId: 'opencode',
        error: {
          code: 'runtime-misconfigured',
          message: 'OpenCode provider settings are using the wrong runtime binary.',
          recoverable: true,
          diagnostics: {
            summary: 'OpenCode provider settings are using the wrong runtime binary.',
            likelyCause: 'The app resolved the OpenCode CLI itself as the runtime binary.',
            binaryPath: '/opt/homebrew/bin/opencode',
            command: '/opt/homebrew/bin/opencode runtime providers setup-form',
            projectPath: null,
            exitCode: null,
            stderrPreview: null,
            stdoutPreview: null,
            hints: ['Those environment variables must not point to opencode.'],
          },
        },
      })
    );
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        runtimeProviderManagement: {
          loadSetupForm,
        },
      } as unknown as ElectronAPI,
    });

    const root = createRoot(host);
    await act(async () => {
      root.render(React.createElement(Harness));
      await Promise.resolve();
    });

    act(() => {
      actions?.startConnect('openrouter');
    });
    await act(async () => {
      await vi.waitFor(() => {
        expect(loadSetupForm).toHaveBeenCalled();
      });
    });

    expect(state?.setupFormError).toBe(
      'OpenCode provider settings are using the wrong runtime binary.'
    );
    expect(state?.setupFormErrorDiagnostics?.binaryPath).toBe('/opt/homebrew/bin/opencode');

    await act(async () => {
      await actions?.submitConnect('openrouter');
    });

    expect(state?.setupSubmitError).toBe(
      'OpenCode provider settings are using the wrong runtime binary.'
    );
    expect(state?.setupSubmitErrorDiagnostics?.binaryPath).toBe('/opt/homebrew/bin/opencode');
  });

  it('submits a supported setup form without a secret as a null API key', async () => {
    const onProviderChanged = vi.fn(() => false);
    const loadSetupForm = vi.fn(() =>
      Promise.resolve({
        schemaVersion: 1,
        runtimeId: 'opencode',
        setupForm: {
          runtimeId: 'opencode',
          providerId: 'openai',
          displayName: 'OpenAI',
          method: 'oauth',
          supported: true,
          title: 'Connect OpenAI',
          description: null,
          submitLabel: 'Connect',
          disabledReason: null,
          source: 'oauth',
          secret: null,
          prompts: [],
        },
      })
    );
    const connectProvider = vi.fn(() =>
      Promise.resolve({
        schemaVersion: 1,
        runtimeId: 'opencode',
        provider: createOpenAiLocalProvider(),
      })
    );
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        runtimeProviderManagement: {
          loadSetupForm,
          connectProvider,
        },
      } as unknown as ElectronAPI,
    });

    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(ConfigurableHarness, {
          enabled: false,
          onProviderChanged,
        })
      );
      await Promise.resolve();
    });

    act(() => {
      actions?.startConnect('openai');
    });
    await act(async () => {
      await vi.waitFor(() => {
        expect(loadSetupForm).toHaveBeenCalled();
      });
    });

    await act(async () => {
      await actions?.submitConnect('openai');
    });

    expect(connectProvider).toHaveBeenCalledWith({
      runtimeId: 'opencode',
      providerId: 'openai',
      method: 'oauth',
      apiKey: null,
      metadata: {},
      oauthOperationId: expect.any(String),
      projectPath: null,
    });
    expect(state?.setupSubmitError).toBeNull();
    expect(state?.error).toBeNull();
    expect(state?.successMessage).toBeNull();
    expect(state?.warningMessage).toContain(
      'The change is saved, but the latest provider status could not be refreshed.'
    );
    expect(onProviderChanged).toHaveBeenCalledWith('connection');
    expect(posthogMocks.capturePostHogEvent).toHaveBeenCalledWith('provider_setup:connection_end', {
      event_schema_version: 2,
      runtime: 'opencode',
      provider: 'openai',
      auth_method: 'oauth',
      connection_intent: 'connect',
      outcome: 'connected_unverified',
      model_verified: false,
      success: true,
      error_class: 'none',
      duration_ms_bucket: 'lt_1s',
    });

    await act(async () => {
      root.unmount();
    });
  });

  it.each(['late-success', 'timeout'] as const)(
    'keeps OpenCode API connect pending beyond the old UI deadline: %s',
    async (outcome) => {
      vi.useFakeTimers();
      let resolveConnect!: (value: RuntimeProviderManagementProviderResponse) => void;
      const connectProvider = vi.fn(
        () =>
          new Promise<RuntimeProviderManagementProviderResponse>((resolve) => {
            resolveConnect = resolve;
          })
      );
      Object.defineProperty(window, 'electronAPI', {
        configurable: true,
        value: {
          runtimeProviderManagement: {
            connectProvider,
            loadProviderDirectory: vi.fn(async () => createEmptyDirectoryResponse()),
            loadSetupForm: vi.fn(async () => ({
              schemaVersion: 1,
              runtimeId: 'opencode',
              setupForm: {
                runtimeId: 'opencode',
                providerId: 'openai',
                displayName: 'OpenAI',
                method: 'api',
                supported: true,
                title: 'Connect OpenAI',
                description: null,
                submitLabel: 'Connect',
                disabledReason: null,
                source: 'curated',
                secret: { key: 'key', label: 'API key', placeholder: null, required: true },
                prompts: [],
              },
            })),
          },
        } as unknown as ElectronAPI,
      });
      const root = createRoot(host);
      try {
        await act(async () => {
          root.render(React.createElement(Harness));
        });
        await act(async () => {
          actions?.startConnect('openai');
        });
        act(() => actions?.setApiKeyValue('test-key'));
        let pending: ReturnType<RuntimeProviderManagementActions['submitConnect']> | undefined;
        await act(async () => {
          pending = actions?.submitConnect('openai');
        });
        expect(connectProvider).toHaveBeenCalledTimes(1);
        await act(async () => {
          await vi.advanceTimersByTimeAsync(250_000);
        });
        expect(state?.savingProviderId).toBe('openai');
        expect(state?.setupSubmitError).toBeNull();
        if (outcome === 'late-success') {
          await act(async () => {
            resolveConnect({
              schemaVersion: 1,
              runtimeId: 'opencode',
              provider: {
                ...createOpenAiLocalProvider(),
                authMethods: ['api'],
              },
            });
            await pending;
          });
          expect(state?.activeFormProviderId).toBeNull();
          expect(state?.setupSubmitError).toBeNull();
        } else {
          await act(async () => {
            await vi.advanceTimersByTimeAsync(119_999);
          });
          expect(state?.savingProviderId).toBe('openai');
          await act(async () => {
            await vi.advanceTimersByTimeAsync(1);
            await pending;
          });
          expect(state?.setupSubmitError).toBe('Provider connect timed out');
          expect(state?.activeFormProviderId).toBe('openai');
          await act(async () => {
            resolveConnect({
              schemaVersion: 1,
              runtimeId: 'opencode',
              provider: createOpenAiLocalProvider(),
            });
            await Promise.resolve();
          });
          expect(state?.setupSubmitError).toBe('Provider connect timed out');
        }
        expect(state?.savingProviderId).toBeNull();
      } finally {
        vi.useRealTimers();
        await act(async () => root.unmount());
      }
    }
  );

  it('keeps setup open when the backend does not confirm a connected provider', async () => {
    const loadSetupForm = vi.fn(() =>
      Promise.resolve({
        schemaVersion: 1,
        runtimeId: 'opencode',
        setupForm: {
          runtimeId: 'opencode',
          providerId: 'openai',
          displayName: 'OpenAI',
          method: 'oauth',
          supported: true,
          title: 'Connect OpenAI',
          description: null,
          submitLabel: 'Connect',
          disabledReason: null,
          source: 'oauth',
          secret: null,
          prompts: [],
        },
      })
    );
    const connectProvider = vi.fn(() =>
      Promise.resolve({ schemaVersion: 1, runtimeId: 'opencode' as const })
    );
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        runtimeProviderManagement: { loadSetupForm, connectProvider },
      } as unknown as ElectronAPI,
    });

    const root = createRoot(host);
    await act(async () => {
      root.render(React.createElement(Harness));
      await Promise.resolve();
    });
    act(() => actions?.startConnect('openai'));
    await act(async () => {
      await vi.waitFor(() => expect(loadSetupForm).toHaveBeenCalled());
    });
    await act(async () => {
      await actions?.submitConnect('openai');
    });

    expect(state?.activeFormProviderId).toBe('openai');
    expect(state?.setupSubmitError).toContain('did not confirm the connection');
    expect(posthogMocks.capturePostHogEvent).toHaveBeenCalledWith(
      'provider_setup:connection_end',
      expect.objectContaining({
        provider: 'openai',
        outcome: 'failed',
        success: false,
        error_class: 'unknown',
      })
    );

    await act(async () => root.unmount());
  });

  it('keeps the actual API credential hint when xAI refresh fails after connect', async () => {
    const xaiEntry: RuntimeProviderDirectoryEntryDto = {
      providerId: 'xai',
      displayName: 'xAI',
      state: 'available',
      connectedAuthHint: null,
      setupKind: 'connect-api-key',
      ownership: [],
      recommended: true,
      modelCount: 4,
      authMethods: ['oauth', 'api'],
      defaultModelId: 'xai/grok-4.3',
      sources: ['inventory'],
      sourceLabel: 'OpenCode',
      providerSource: null,
      detail: null,
      actions: [],
      metadata: {
        hasKnownModels: true,
        requiresManualConfig: false,
        supportedInlineAuth: true,
        configuredAuthless: false,
      },
    };
    const initialDirectoryResponse: RuntimeProviderManagementDirectoryResponse = {
      ...createEmptyDirectoryResponse(),
      directory: {
        ...createEmptyDirectoryResponse().directory!,
        totalCount: 1,
        returnedCount: 1,
        entries: [xaiEntry],
      },
    };
    const loadProviderDirectory = vi.fn((input: { refresh?: boolean }) =>
      Promise.resolve(
        input.refresh
          ? {
              schemaVersion: 1 as const,
              runtimeId: 'opencode' as const,
              error: {
                code: 'runtime-unhealthy' as const,
                message: 'Catalog refresh failed',
                recoverable: true,
              },
            }
          : initialDirectoryResponse
      )
    );
    const loadSetupForm = vi.fn(() =>
      Promise.resolve({
        schemaVersion: 1 as const,
        runtimeId: 'opencode' as const,
        setupForm: {
          runtimeId: 'opencode' as const,
          providerId: 'xai',
          displayName: 'xAI',
          method: 'api' as const,
          supported: true,
          title: 'Connect xAI API key',
          description: null,
          submitLabel: 'Connect',
          disabledReason: null,
          source: 'curated' as const,
          secret: {
            key: 'key' as const,
            label: 'API key',
            placeholder: 'xai-...',
            required: true,
          },
          prompts: [],
        },
      })
    );
    const connectProvider = vi.fn(() =>
      Promise.resolve({
        schemaVersion: 1 as const,
        runtimeId: 'opencode' as const,
        provider: {
          providerId: 'xai',
          displayName: 'xAI',
          state: 'connected' as const,
          ownership: ['managed'] as const,
          recommended: true,
          modelCount: 4,
          defaultModelId: 'xai/grok-4.3',
          authMethods: ['oauth', 'api'] as const,
          actions: [],
          detail: 'Connected with API key',
        },
      })
    );
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        runtimeProviderManagement: {
          loadProviderDirectory,
          loadSetupForm,
          connectProvider,
          loadModels: vi.fn(() =>
            Promise.resolve({
              schemaVersion: 1,
              runtimeId: 'opencode',
              models: {
                runtimeId: 'opencode',
                providerId: 'xai',
                models: [],
                defaultModelId: null,
                diagnostics: [],
              },
            })
          ),
        },
      } as unknown as ElectronAPI,
    });

    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(ConfigurableHarness, {
          enabled: true,
          loadViewOnEnable: false,
        })
      );
      await Promise.resolve();
    });
    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 100));
    });
    expect(state?.directoryLoaded).toBe(true);
    act(() => actions?.startConnect('xai'));
    await act(async () => {
      await vi.waitFor(() => expect(loadSetupForm).toHaveBeenCalledTimes(1));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(state?.setupForm?.providerId).toBe('xai');
    act(() => actions?.setApiKeyValue('xai-test-key'));
    await act(async () => {
      await actions?.submitConnect('xai');
    });

    expect(state?.directoryEntries[0]?.state).toBe('connected');
    expect(state?.directoryEntries[0]?.connectedAuthHint).toBe('api');
    expect(state?.directoryError).toBeNull();
    expect(state?.warningMessage).toContain(
      'The change is saved, but the latest provider status could not be refreshed.'
    );

    await act(async () => root.unmount());
  });

  it('refreshes provider status after a cancelled OAuth child settles', async () => {
    const loadSetupForm = vi.fn(() =>
      Promise.resolve({
        schemaVersion: 1 as const,
        runtimeId: 'opencode' as const,
        setupForm: {
          runtimeId: 'opencode' as const,
          providerId: 'xai',
          displayName: 'SuperGrok',
          method: 'oauth' as const,
          supported: true,
          title: 'Connect SuperGrok',
          description: null,
          submitLabel: 'Get browser code',
          disabledReason: null,
          source: 'oauth' as const,
          secret: null,
          prompts: [],
        },
      })
    );
    let resolveConnect: ((value: RuntimeProviderManagementProviderResponse) => void) | null = null;
    let capturedOperationId: string | undefined;
    const connectProvider = vi.fn((input: { oauthOperationId?: string }) => {
      capturedOperationId = input.oauthOperationId;
      return new Promise<RuntimeProviderManagementProviderResponse>((resolve) => {
        resolveConnect = resolve;
      });
    });
    let resolveCancel: (() => void) | null = null;
    const cancelOAuth = vi.fn(
      () =>
        new Promise<{ ok: true }>((resolve) => {
          resolveCancel = () => resolve({ ok: true });
        })
    );
    const onProviderChanged = vi.fn();
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        runtimeProviderManagement: {
          loadSetupForm,
          connectProvider,
          cancelOAuth,
        },
      } as unknown as ElectronAPI,
    });

    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(ConfigurableHarness, {
          enabled: false,
          onProviderChanged,
        })
      );
      await Promise.resolve();
    });
    act(() => actions?.startConnect('xai'));
    await act(async () => {
      await vi.waitFor(() => expect(loadSetupForm).toHaveBeenCalled());
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(state?.setupForm?.providerId).toBe('xai');

    let submitPromise: ReturnType<RuntimeProviderManagementActions['submitConnect']> | null = null;
    await act(async () => {
      submitPromise = actions?.submitConnect('xai') ?? null;
      await vi.waitFor(() => expect(connectProvider).toHaveBeenCalled());
    });
    const operationId = capturedOperationId;

    await act(async () => {
      actions?.cancelConnect();
      await Promise.resolve();
    });
    expect(cancelOAuth).toHaveBeenCalledWith({ operationId });
    expect(onProviderChanged).not.toHaveBeenCalled();

    await act(async () => {
      resolveCancel?.();
      await Promise.resolve();
    });
    await vi.waitFor(() => expect(onProviderChanged).toHaveBeenCalledWith('oauth_cancelled'));

    await act(async () => {
      resolveConnect?.({
        schemaVersion: 1,
        runtimeId: 'opencode',
        error: { code: 'auth-failed', message: 'Authorization cancelled', recoverable: true },
      });
      await submitPromise;
    });
    expect(posthogMocks.capturePostHogEvent).toHaveBeenCalledWith(
      'provider_setup:connection_end',
      expect.objectContaining({
        event_schema_version: 2,
        provider: 'xai',
        auth_method: 'oauth',
        outcome: 'cancelled',
        success: false,
        error_class: 'none',
      })
    );
    expect(posthogMocks.capturePostHogEvent).not.toHaveBeenCalledWith(
      'provider_setup:connection_end',
      expect.objectContaining({ outcome: 'failed' })
    );

    await act(async () => root.unmount());
  });

  it.each(['complete', 'timeout'] as const)(
    'preserves the full slow model-picker allowance: %s',
    async (outcome) => {
      vi.useFakeTimers();
      let finishModels!: (value: unknown) => void;
      const loadModels = vi.fn(
        () =>
          new Promise<unknown>((resolve) => {
            finishModels = resolve;
          })
      );
      const page = {
        schemaVersion: 1,
        runtimeId: 'opencode',
        models: {
          runtimeId: 'opencode',
          providerId: 'openai',
          models: [
            {
              modelId: 'openai/TEST-slow-model',
              providerId: 'openai',
              displayName: 'Slow model',
              sourceLabel: 'OpenCode catalog',
              free: false,
              default: false,
              availability: 'available',
            },
          ],
          defaultModelId: null,
          diagnostics: [],
        },
      };
      Object.defineProperty(window, 'electronAPI', {
        configurable: true,
        value: {
          runtimeProviderManagement: {
            loadView: vi.fn(async () => ({
              schemaVersion: 1,
              runtimeId: 'opencode',
              view: createRuntimeView([createOpenAiLocalProvider()]),
            })),
            loadProviderDirectory: vi.fn(async () => createEmptyDirectoryResponse()),
            loadModels,
          },
        } as unknown as ElectronAPI,
      });
      const root = createRoot(host);
      try {
        await act(async () => {
          root.render(React.createElement(EnabledHarness, { projectPath: '/TEST/slow-picker' }));
        });
        await act(async () => {
          await vi.waitFor(() => expect(loadModels).toHaveBeenCalledTimes(1));
        });
        await act(async () => {
          await vi.advanceTimersByTimeAsync(180_001);
        });
        expect(state?.modelsLoading).toBe(true);
        expect(state?.modelsError).toBeNull();
        if (outcome === 'timeout') {
          await act(async () => {
            await vi.advanceTimersByTimeAsync(150_000);
          });
          expect(state?.modelsLoading).toBe(false);
          expect(state?.modelsError).toBe('Provider models load timed out');
        }
        await act(async () => {
          finishModels(page);
          await Promise.resolve();
        });
        if (outcome === 'complete') {
          expect(state?.models.map((model) => model.modelId)).toEqual(['openai/TEST-slow-model']);
          expect(state?.modelsLoading).toBe(false);
          await act(async () => {
            await vi.advanceTimersByTimeAsync(330_000);
          });
          expect(state?.modelsError).toBeNull();
        } else {
          expect(state?.models).toEqual([]);
          expect(state?.modelsError).toBe('Provider models load timed out');
        }
      } finally {
        await act(async () => {
          root.unmount();
        });
        vi.useRealTimers();
      }
    }
  );

  it('clears model loading when switching from model picker to setup form', async () => {
    const localProvider = createOpenAiLocalProvider();
    let resolveModels: ((value: unknown) => void) | null = null;
    const loadView = vi.fn(() =>
      Promise.resolve({
        schemaVersion: 1,
        runtimeId: 'opencode',
        view: createRuntimeView([localProvider]),
      })
    );
    const loadProviderDirectory = vi.fn(() =>
      Promise.resolve({
        schemaVersion: 1,
        runtimeId: 'opencode',
        directory: {
          runtimeId: 'opencode',
          totalCount: 0,
          returnedCount: 0,
          query: null,
          filter: 'all',
          limit: 50,
          cursor: null,
          nextCursor: null,
          fetchedAt: '2026-04-25T00:00:00.000Z',
          entries: [],
          diagnostics: [],
        },
      })
    );
    const loadModels = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveModels = resolve;
        })
    );
    const loadSetupForm = vi.fn(() =>
      Promise.resolve({
        schemaVersion: 1,
        runtimeId: 'opencode',
        setupForm: {
          runtimeId: 'opencode',
          providerId: 'openrouter',
          displayName: 'OpenRouter',
          method: 'api',
          supported: true,
          title: 'Connect OpenRouter',
          description: null,
          submitLabel: 'Connect',
          disabledReason: null,
          source: 'curated',
          secret: {
            key: 'key',
            label: 'API key',
            placeholder: 'Paste API key',
            required: true,
          },
          prompts: [],
        },
      })
    );
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        runtimeProviderManagement: {
          loadView,
          loadProviderDirectory,
          loadModels,
          loadSetupForm,
        },
      } as unknown as ElectronAPI,
    });

    const root = createRoot(host);
    await act(async () => {
      root.render(React.createElement(EnabledHarness, { projectPath: '/tmp/project-a' }));
      await Promise.resolve();
    });
    await act(async () => {
      await vi.waitFor(() => {
        expect(loadModels).toHaveBeenCalled();
        expect(state?.modelsLoading).toBe(true);
      });
    });

    await act(async () => {
      actions?.startConnect('openrouter');
      await Promise.resolve();
    });

    expect(state?.modelPickerProviderId).toBeNull();
    expect(state?.activeFormProviderId).toBe('openrouter');
    expect(state?.modelsLoading).toBe(false);

    await act(async () => {
      resolveModels?.({
        schemaVersion: 1,
        runtimeId: 'opencode',
        models: {
          runtimeId: 'opencode',
          providerId: 'openai',
          models: [
            {
              modelId: 'openai/stale-model',
              providerId: 'openai',
              displayName: 'Stale model',
              sourceLabel: 'OpenCode catalog',
              free: false,
              default: false,
              availability: 'available',
            },
          ],
          defaultModelId: null,
          diagnostics: [],
        },
      });
      await Promise.resolve();
    });

    expect(state?.modelsLoading).toBe(false);
    expect(state?.models).toEqual([]);

    await act(async () => {
      root.unmount();
    });
  });

  it('debounces provider model search and groups superseded picker requests', async () => {
    const localProvider = createOpenAiLocalProvider();
    const loadModels = vi.fn(() =>
      Promise.resolve({
        schemaVersion: 1 as const,
        runtimeId: 'opencode' as const,
        models: {
          runtimeId: 'opencode' as const,
          providerId: 'openai',
          models: [],
          defaultModelId: null,
          diagnostics: [],
          totalCount: 0,
          returnedCount: 0,
          limit: 250,
          cursor: null,
          nextCursor: null,
        },
      })
    );
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        runtimeProviderManagement: {
          loadView: vi.fn(() =>
            Promise.resolve({
              schemaVersion: 1,
              runtimeId: 'opencode',
              view: createRuntimeView([localProvider]),
            })
          ),
          loadProviderDirectory: vi.fn(() => Promise.resolve(createEmptyDirectoryResponse())),
          loadModels,
        },
      } as unknown as ElectronAPI,
    });

    const root = createRoot(host);
    await act(async () => {
      root.render(React.createElement(EnabledHarness, { projectPath: '/tmp/project-a' }));
    });
    await act(async () => {
      await vi.waitFor(() => expect(loadModels).toHaveBeenCalledTimes(1));
    });
    loadModels.mockClear();

    await act(async () => {
      actions?.setModelQuery('g');
      actions?.setModelQuery('gp');
      actions?.setModelQuery('gpt');
    });
    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 100));
    });
    expect(loadModels).not.toHaveBeenCalled();

    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 250));
    });
    expect(loadModels).toHaveBeenCalledTimes(1);
    expect(loadModels).toHaveBeenLastCalledWith(
      expect.objectContaining({
        providerId: 'openai',
        projectPath: '/tmp/project-a',
        query: 'gpt',
        limit: 250,
        cursor: null,
        requestGroupId: 'provider-model-picker:opencode:/tmp/project-a:openai',
      })
    );

    await act(async () => root.unmount());
  });

  it('keeps Test results across a debounced catalog search reload', async () => {
    const localProvider = createOpenAiLocalProvider();
    const modelId = 'openai/gpt-5';
    const catalogPage = {
      schemaVersion: 1 as const,
      runtimeId: 'opencode' as const,
      models: {
        runtimeId: 'opencode' as const,
        providerId: 'openai',
        models: [
          {
            modelId,
            providerId: 'openai',
            displayName: 'GPT-5',
            sourceLabel: 'OpenCode catalog',
            free: false,
            default: false,
            availability: 'available' as const,
          },
        ],
        defaultModelId: null,
        diagnostics: [],
        totalCount: 1,
        returnedCount: 1,
        limit: 250,
        cursor: null,
        nextCursor: null,
      },
    };
    const loadModels = vi.fn(() => Promise.resolve(catalogPage));
    const testModel = vi.fn(() =>
      Promise.resolve({
        schemaVersion: 1 as const,
        runtimeId: 'opencode' as const,
        result: {
          providerId: 'openai',
          modelId,
          ok: true,
          availability: 'available' as const,
          message: 'Probe passed',
          diagnostics: [],
        },
      })
    );
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        runtimeProviderManagement: {
          loadView: vi.fn(() =>
            Promise.resolve({
              schemaVersion: 1,
              runtimeId: 'opencode',
              view: createRuntimeView([localProvider]),
            })
          ),
          loadProviderDirectory: vi.fn(() => Promise.resolve(createEmptyDirectoryResponse())),
          loadModels,
          testModel,
        },
      } as unknown as ElectronAPI,
    });

    const root = createRoot(host);
    await act(async () => {
      root.render(React.createElement(EnabledHarness, { projectPath: '/tmp/project-a' }));
    });
    await act(async () => {
      await vi.waitFor(() => expect(loadModels).toHaveBeenCalledTimes(1));
    });

    await act(async () => {
      await actions?.testModel('openai', modelId);
    });
    expect(state?.modelResults[modelId]?.ok).toBe(true);

    loadModels.mockClear();
    await act(async () => {
      actions?.setModelQuery('gpt');
    });
    await act(async () => {
      await new Promise((resolve) => window.setTimeout(resolve, 350));
    });
    expect(loadModels).toHaveBeenCalledTimes(1);
    expect(state?.modelResults[modelId]?.ok).toBe(true);
    expect(state?.modelResults[modelId]?.message).toBe('Probe passed');

    await act(async () => root.unmount());
  });

  it('appends paged provider models without duplicates', async () => {
    const localProvider = createOpenAiLocalProvider();
    const makeModel = (modelId: string) => ({
      modelId,
      providerId: 'openai',
      displayName: modelId,
      sourceLabel: 'OpenCode catalog',
      free: false,
      default: false,
      availability: 'available' as const,
    });
    const loadModels = vi.fn((input: { cursor?: string | null }) => {
      const secondPage = input.cursor === '2';
      return Promise.resolve({
        schemaVersion: 1 as const,
        runtimeId: 'opencode' as const,
        models: {
          runtimeId: 'opencode' as const,
          providerId: 'openai',
          models: secondPage
            ? [makeModel('openai/b'), makeModel('openai/c')]
            : [makeModel('openai/a'), makeModel('openai/b')],
          defaultModelId: null,
          diagnostics: [],
          totalCount: 3,
          returnedCount: 2,
          limit: 250,
          cursor: secondPage ? '2' : null,
          nextCursor: secondPage ? null : '2',
        },
      });
    });
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        runtimeProviderManagement: {
          loadView: vi.fn(() =>
            Promise.resolve({
              schemaVersion: 1,
              runtimeId: 'opencode',
              view: createRuntimeView([localProvider]),
            })
          ),
          loadProviderDirectory: vi.fn(() => Promise.resolve(createEmptyDirectoryResponse())),
          loadModels,
        },
      } as unknown as ElectronAPI,
    });

    const root = createRoot(host);
    await act(async () => {
      root.render(React.createElement(EnabledHarness, { projectPath: '/tmp/project-a' }));
    });
    await vi.waitFor(() => expect(state?.modelsNextCursor).toBe('2'));

    await act(async () => {
      await actions?.loadMoreModels();
    });

    expect(loadModels).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: '2' }));
    expect(state?.models.map((model) => model.modelId)).toEqual([
      'openai/a',
      'openai/b',
      'openai/c',
    ]);
    expect(state?.modelsTotalCount).toBe(3);
    expect(state?.modelsNextCursor).toBeNull();

    await act(async () => {
      await actions?.refreshDirectory();
    });

    expect(loadModels).toHaveBeenCalledTimes(3);
    expect(loadModels).toHaveBeenLastCalledWith(expect.objectContaining({ cursor: null }));
    expect(state?.models.map((model) => model.modelId)).toEqual(['openai/a', 'openai/b']);
    expect(state?.modelsNextCursor).toBe('2');

    await act(async () => root.unmount());
  });

  it('tracks concurrent model probes independently', async () => {
    const firstModelId = 'openrouter/anthropic/claude-3.5-haiku';
    const secondModelId = 'openrouter/openai/gpt-oss-20b:free';
    const resolvers = new Map<string, (value: unknown) => void>();
    const testModel = vi.fn(
      (input: { modelId: string }) =>
        new Promise((resolve) => {
          resolvers.set(input.modelId, resolve);
        })
    );
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        runtimeProviderManagement: {
          testModel,
        },
      } as unknown as ElectronAPI,
    });

    const root = createRoot(host);
    await act(async () => {
      root.render(React.createElement(Harness));
      await Promise.resolve();
    });

    let firstProbe: ReturnType<RuntimeProviderManagementActions['testModel']> | null = null;
    let secondProbe: ReturnType<RuntimeProviderManagementActions['testModel']> | null = null;
    await act(async () => {
      firstProbe = actions?.testModel('openrouter', firstModelId) ?? null;
      secondProbe = actions?.testModel('openrouter', secondModelId) ?? null;
      await Promise.resolve();
    });

    expect(state?.testingModelIds).toEqual([firstModelId, secondModelId]);

    await act(async () => {
      resolvers.get(firstModelId)?.({
        schemaVersion: 1,
        runtimeId: 'opencode',
        result: {
          providerId: 'openrouter',
          modelId: firstModelId,
          ok: true,
          availability: 'available',
          message: 'First passed',
          diagnostics: [],
        },
      });
      await firstProbe;
    });

    expect(state?.testingModelIds).toEqual([secondModelId]);

    await act(async () => {
      resolvers.get(secondModelId)?.({
        schemaVersion: 1,
        runtimeId: 'opencode',
        result: {
          providerId: 'openrouter',
          modelId: secondModelId,
          ok: true,
          availability: 'available',
          message: 'Second passed',
          diagnostics: [],
        },
      });
      await secondProbe;
    });

    expect(state?.testingModelIds).toEqual([]);
    expect(state?.modelResults[firstModelId]?.message).toBe('First passed');
    expect(state?.modelResults[secondModelId]?.message).toBe('Second passed');

    await act(async () => {
      root.unmount();
    });
  });

  it('drops stale model probe results after leaving the model picker', async () => {
    const modelId = 'openrouter/anthropic/claude-3.5-haiku';
    let resolveProbe: ((value: RuntimeProviderManagementModelTestResponse) => void) | null = null;
    const testModel = vi.fn(
      () =>
        new Promise<RuntimeProviderManagementModelTestResponse>((resolve) => {
          resolveProbe = resolve;
        })
    );
    const loadSetupForm = vi.fn(() =>
      Promise.resolve({
        schemaVersion: 1,
        runtimeId: 'opencode',
        setupForm: {
          runtimeId: 'opencode',
          providerId: 'openai',
          displayName: 'OpenAI',
          method: 'api',
          supported: true,
          title: 'Connect OpenAI',
          description: null,
          submitLabel: 'Connect',
          disabledReason: null,
          source: 'curated',
          secret: {
            key: 'key',
            label: 'API key',
            placeholder: 'Paste API key',
            required: true,
          },
          prompts: [],
        },
      })
    );
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        runtimeProviderManagement: {
          testModel,
          loadSetupForm,
        },
      } as unknown as ElectronAPI,
    });

    const root = createRoot(host);
    await act(async () => {
      root.render(React.createElement(Harness));
      await Promise.resolve();
    });

    act(() => {
      actions?.openModelPicker('openrouter', 'use');
    });

    let probe: ReturnType<RuntimeProviderManagementActions['testModel']> | null = null;
    await act(async () => {
      probe = actions?.testModel('openrouter', modelId) ?? null;
      await Promise.resolve();
    });

    expect(state?.testingModelIds).toEqual([modelId]);

    await act(async () => {
      actions?.startConnect('openai');
      await Promise.resolve();
    });

    expect(state?.modelPickerProviderId).toBeNull();
    expect(state?.testingModelIds).toEqual([]);

    await act(async () => {
      resolveProbe?.({
        schemaVersion: 1,
        runtimeId: 'opencode',
        result: {
          providerId: 'openrouter',
          modelId,
          ok: true,
          availability: 'available',
          message: 'Stale probe passed',
          diagnostics: [],
        },
      });
      await probe;
    });

    expect(state?.modelResults[modelId]).toBeUndefined();
    expect(state?.testingModelIds).toEqual([]);

    await act(async () => {
      root.unmount();
    });
  });

  it.each([true, false])(
    'refreshes global provider status after a current model test (ok=%s)',
    async (ok) => {
      const modelId = 'opencode/big-pickle';
      const onProviderChanged = vi.fn();
      installRuntimeProviderManagementApi({
        schemaVersion: 1,
        runtimeId: 'opencode',
        result: {
          providerId: 'opencode',
          modelId,
          ok,
          availability: ok ? 'available' : 'unavailable',
          message: 'Native test settled',
          diagnostics: [],
        },
      });
      const root = createRoot(host);
      await act(async () => {
        root.render(
          React.createElement(ConfigurableHarness, {
            enabled: false,
            projectPath: '/tmp/TEST-v2-project',
            onProviderChanged,
          })
        );
      });
      await act(async () => {
        await actions?.testModel('opencode', modelId);
      });
      expect(onProviderChanged).toHaveBeenCalledExactlyOnceWith('model_tested');
      expect(state?.modelResults[modelId]?.ok).toBe(ok);
    }
  );

  it('records an empty model test response as a row failure and refreshes provider status', async () => {
    const modelId = 'opencode/big-pickle';
    const onProviderChanged = vi.fn();
    installRuntimeProviderManagementApi({ schemaVersion: 1, runtimeId: 'opencode' });
    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(ConfigurableHarness, {
          enabled: false,
          projectPath: '/tmp/TEST-v2-project',
          onProviderChanged,
        })
      );
    });
    await act(async () => {
      expect(await actions?.testModel('opencode', modelId)).toMatchObject({
        providerId: 'opencode',
        modelId,
        ok: false,
        availability: 'unknown',
        message: 'Model test response was empty',
      });
    });
    expect(state?.modelResults[modelId]).toMatchObject({
      ok: false,
      availability: 'unknown',
      message: 'Model test response was empty',
    });
    expect(onProviderChanged).toHaveBeenCalledExactlyOnceWith('model_tested');
    expect(state?.testingModelIds).toEqual([]);
    expect(state?.modelTestStartedAt?.[modelId]).toBeUndefined();
    expect(state?.successMessage).toBeNull();
  });

  it('preserves successful model verification when its global status refresh rejects', async () => {
    const modelId = 'opencode/big-pickle';
    const onProviderChanged = vi.fn().mockRejectedValue(new Error('Status service unavailable'));
    installRuntimeProviderManagementApi({
      schemaVersion: 1,
      runtimeId: 'opencode',
      result: {
        providerId: 'opencode',
        modelId,
        ok: true,
        availability: 'available',
        message: 'Native execution and retirement verified',
        diagnostics: [],
      },
    });
    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(ConfigurableHarness, {
          enabled: false,
          projectPath: '/tmp/TEST-v2-project',
          onProviderChanged,
        })
      );
    });
    await act(async () => {
      expect((await actions?.testModel('opencode', modelId))?.ok).toBe(true);
    });
    expect(onProviderChanged).toHaveBeenCalledExactlyOnceWith('model_tested');
    expect(state?.modelResults[modelId]?.ok).toBe(true);
    expect(state?.testingModelIds).toEqual([]);
    expect(state?.error).toBeNull();
  });

  it.each(['project change', 'unmount'] as const)(
    'does not refresh global status from a model test after %s',
    async (change) => {
      let finish!: (value: RuntimeProviderManagementModelTestResponse) => void;
      const modelId = 'opencode/big-pickle';
      const onProviderChanged = vi.fn();
      Object.defineProperty(window, 'electronAPI', {
        configurable: true,
        value: {
          runtimeProviderManagement: {
            testModel: vi.fn(
              () =>
                new Promise<RuntimeProviderManagementModelTestResponse>((resolve) => {
                  finish = resolve;
                })
            ),
            cancelModelTest: vi.fn(async () => ({ ok: true })),
          },
        } as unknown as ElectronAPI,
      });
      const root = createRoot(host);
      await act(async () => {
        root.render(
          React.createElement(ConfigurableHarness, {
            enabled: false,
            projectPath: '/tmp/TEST-v2-old-project',
            onProviderChanged,
          })
        );
      });
      let pending: ReturnType<RuntimeProviderManagementActions['testModel']> | undefined;
      await act(async () => {
        pending = actions?.testModel('opencode', modelId);
      });
      await act(async () => {
        if (change === 'unmount') {
          root.unmount();
          roots.delete(root);
        } else
          root.render(
            React.createElement(ConfigurableHarness, {
              enabled: false,
              projectPath: '/tmp/TEST-v2-new-project',
              onProviderChanged,
            })
          );
      });
      await act(async () => {
        finish({
          schemaVersion: 1,
          runtimeId: 'opencode',
          result: {
            providerId: 'opencode',
            modelId,
            ok: true,
            availability: 'available',
            message: 'Previous project passed',
            diagnostics: [],
          },
        });
        await pending;
      });
      expect(onProviderChanged).not.toHaveBeenCalled();
      expect(state?.modelResults[modelId]).toBeUndefined();
    }
  );

  it('keeps failed model probes scoped to the model result instead of a global success banner', async () => {
    const modelId = 'openrouter/anthropic/claude-3.5-haiku';
    const message =
      'This request requires more credits, or fewer max_tokens. You requested up to 8192 tokens, but can only afford 381.';
    installRuntimeProviderManagementApi({
      schemaVersion: 1,
      runtimeId: 'opencode',
      result: {
        providerId: 'openrouter',
        modelId,
        ok: false,
        availability: 'unavailable',
        message,
        diagnostics: [],
      },
    });

    const root = createRoot(host);
    await act(async () => {
      root.render(React.createElement(Harness));
      await Promise.resolve();
    });

    await act(async () => {
      await actions?.testModel('openrouter', modelId);
    });

    expect(state?.successMessage).toBeNull();
    expect(state?.error).toBeNull();
    expect(state?.modelResults[modelId]?.ok).toBe(false);
    expect(state?.modelResults[modelId]?.message).toBe(message);
  });

  it('keeps structured runtime endpoint diagnostics on the model result', async () => {
    const modelId = 'ollama/llama3.2:latest';
    installRuntimeProviderManagementApi({
      schemaVersion: 1,
      runtimeId: 'opencode',
      result: {
        providerId: 'ollama',
        modelId,
        ok: false,
        availability: 'unavailable',
        message: 'Model verification failed',
        diagnostics: ['Cannot connect to API'],
        failureCode: 'provider_endpoint_unreachable',
        effectiveBaseUrl: 'http://127.0.0.1:11434/v1',
        providerSource: 'config',
      },
    });

    const root = createRoot(host);
    await act(async () => {
      root.render(React.createElement(Harness));
      await Promise.resolve();
    });

    await act(async () => {
      await actions?.testModel('ollama', modelId);
    });

    expect(state?.modelResults[modelId]).toMatchObject({
      failureCode: 'provider_endpoint_unreachable',
      effectiveBaseUrl: 'http://127.0.0.1:11434/v1',
      providerSource: 'config',
      diagnostics: ['Cannot connect to API'],
    });
  });

  it('keeps the model-test UI watchdog outside the runtime probe transport budget', async () => {
    vi.useFakeTimers();
    const modelId = 'ollama/llama3.2:latest';
    let resolveProbe: ((value: RuntimeProviderManagementModelTestResponse) => void) | null = null;
    const testModel = vi.fn(
      () =>
        new Promise<RuntimeProviderManagementModelTestResponse>((resolve) => {
          resolveProbe = resolve;
        })
    );
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        runtimeProviderManagement: { testModel },
      } as unknown as ElectronAPI,
    });

    const root = createRoot(host);
    try {
      await act(async () => {
        root.render(React.createElement(Harness));
        await Promise.resolve();
      });

      let probe: ReturnType<RuntimeProviderManagementActions['testModel']> | null = null;
      await act(async () => {
        probe = actions?.testModel('ollama', modelId) ?? null;
        await Promise.resolve();
      });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(100_001);
      });
      expect(state?.testingModelIds).toEqual([modelId]);

      await act(async () => {
        resolveProbe?.({
          schemaVersion: 1,
          runtimeId: 'opencode',
          result: {
            providerId: 'ollama',
            modelId,
            ok: true,
            availability: 'available',
            message: 'Verified',
            diagnostics: [],
          },
        });
        await probe;
      });
      expect(state?.modelResults[modelId]?.ok).toBe(true);
    } finally {
      vi.useRealTimers();
      await act(async () => {
        root.unmount();
      });
    }
  });

  it('promotes structured model probe failures to the global diagnostics alert state', async () => {
    const modelId = 'openrouter/anthropic/claude-3.5-haiku';
    installRuntimeProviderManagementApi({
      schemaVersion: 1,
      runtimeId: 'opencode',
      error: {
        code: 'runtime-misconfigured',
        message: 'OpenCode provider settings are using the wrong runtime binary.',
        recoverable: true,
        diagnostics: {
          summary: 'OpenCode provider settings are using the wrong runtime binary.',
          likelyCause: 'The app resolved the OpenCode CLI itself as the runtime binary.',
          binaryPath: '/opt/homebrew/bin/opencode',
          command: '/opt/homebrew/bin/opencode runtime providers test-model',
          projectPath: null,
          exitCode: null,
          stderrPreview: null,
          stdoutPreview: null,
          hints: ['Those environment variables must not point to opencode.'],
        },
      },
    });

    const root = createRoot(host);
    await act(async () => {
      root.render(React.createElement(Harness));
      await Promise.resolve();
    });

    await act(async () => {
      await actions?.testModel('openrouter', modelId);
    });

    expect(state?.error).toBe('OpenCode provider settings are using the wrong runtime binary.');
    expect(state?.errorDiagnostics?.binaryPath).toBe('/opt/homebrew/bin/opencode');
    expect(state?.modelResults[modelId]).toMatchObject({
      ok: false,
      message: 'OpenCode provider settings are using the wrong runtime binary.',
    });
  });

  it('keeps successful model probes scoped to the model card instead of a global success banner', async () => {
    const modelId = 'openrouter/openai/gpt-oss-20b:free';
    installRuntimeProviderManagementApi({
      schemaVersion: 1,
      runtimeId: 'opencode',
      result: {
        providerId: 'openrouter',
        modelId,
        ok: true,
        availability: 'available',
        message: 'Model probe passed',
        diagnostics: [],
      },
    });

    const root = createRoot(host);
    await act(async () => {
      root.render(React.createElement(Harness));
      await Promise.resolve();
    });

    await act(async () => {
      await actions?.testModel('openrouter', modelId);
    });

    expect(state?.successMessage).toBeNull();
    expect(state?.error).toBeNull();
    expect(state?.modelResults[modelId]?.ok).toBe(true);
    expect(state?.modelResults[modelId]?.message).toBe('Model probe passed');
  });

  it('saves a default without probing or fabricating verified model state', async () => {
    const modelId = 'llama.cpp/qwen-test:0.5b';
    const setDefaultModel = vi.fn(() =>
      Promise.resolve({
        schemaVersion: 1,
        runtimeId: 'opencode',
        view: {
          ...createRuntimeView(),
          defaultModel: modelId,
          configuredModels: [
            {
              providerId: 'llama.cpp',
              modelId,
              displayName: 'qwen-test:0.5b',
              sourceLabel: 'llama.cpp',
              free: false,
              default: true,
              availability: 'untested',
              accessKind: 'configured_authless',
              routeKind: 'configured_local',
              proofState: 'needs_probe',
              requiresExecutionProof: true,
              accessReason: 'Execution proof required',
            },
          ],
        },
      })
    );
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        runtimeProviderManagement: {
          setDefaultModel,
          loadView: vi.fn(() =>
            Promise.resolve({
              schemaVersion: 1 as const,
              runtimeId: 'opencode' as const,
              view: {
                ...createRuntimeView(),
                projectPath: '/tmp/project-a',
              },
            })
          ),
        },
      } as unknown as ElectronAPI,
    });

    const root = createRoot(host);
    await act(async () => {
      root.render(React.createElement(EnabledHarness, { projectPath: '/tmp/project-a' }));
      await Promise.resolve();
    });

    await act(async () => {
      await actions?.setDefaultModel('llama.cpp', modelId, 'project', '/tmp/project-a');
      await Promise.resolve();
    });

    expect(setDefaultModel).toHaveBeenCalledWith({
      runtimeId: 'opencode',
      providerId: 'llama.cpp',
      modelId,
      probe: false,
      scope: 'project',
      projectPath: '/tmp/project-a',
    });
    expect(state?.view?.configuredModels?.[0]).toMatchObject({
      modelId,
      default: true,
      availability: 'untested',
      accessKind: 'configured_authless',
      proofState: 'needs_probe',
      requiresExecutionProof: true,
    });
    expect(state?.modelResults[modelId]).toBeUndefined();
  });

  it('keeps the effective project default selected when an all-projects default is shadowed', async () => {
    const allProjectsModelId = 'llama.cpp/qwen-test:0.5b';
    const projectModelId = 'llama.cpp/project-test:1b';
    const setDefaultModel = vi.fn(() =>
      Promise.resolve({
        schemaVersion: 1,
        runtimeId: 'opencode',
        view: {
          ...createRuntimeView(),
          defaultModel: projectModelId,
          projectDefaultModel: projectModelId,
          allProjectsDefaultModel: allProjectsModelId,
          defaultModelSource: 'project',
          configuredModels: [
            {
              providerId: 'llama.cpp',
              modelId: allProjectsModelId,
              displayName: 'qwen-test:0.5b',
              sourceLabel: 'llama.cpp',
              free: false,
              default: false,
              availability: 'untested',
              accessKind: 'configured_authless',
              routeKind: 'configured_local',
              proofState: 'needs_probe',
              requiresExecutionProof: true,
              accessReason: 'Execution proof required',
            },
            {
              providerId: 'llama.cpp',
              modelId: projectModelId,
              displayName: 'project-test:1b',
              sourceLabel: 'llama.cpp',
              free: false,
              default: true,
              availability: 'available',
              accessKind: 'verified',
              routeKind: 'configured_local',
              proofState: 'verified',
              requiresExecutionProof: false,
              accessReason: null,
            },
          ],
        },
      })
    );
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        runtimeProviderManagement: {
          setDefaultModel,
          loadView: setDefaultModel,
        },
      } as unknown as ElectronAPI,
    });

    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(ConfigurableHarness, {
          enabled: true,
          loadViewOnEnable: true,
        })
      );
      await Promise.resolve();
    });

    await act(async () => {
      await actions?.setDefaultModel('llama.cpp', allProjectsModelId, 'all_projects');
      await Promise.resolve();
    });

    expect(state?.selectedModelId).toBe(projectModelId);
    expect(state?.view?.defaultModel).toBe(projectModelId);
    expect(state?.view?.defaultModelSource).toBe('project');
    expect(
      state?.view?.configuredModels?.find((model) => model.modelId === allProjectsModelId)
    ).toMatchObject({
      default: false,
      availability: 'untested',
      accessKind: 'configured_authless',
      proofState: 'needs_probe',
    });
    expect(
      state?.view?.configuredModels?.find((model) => model.modelId === projectModelId)
    ).toMatchObject({
      default: true,
      accessKind: 'verified',
    });
  });

  it('preserves project-scoped access evidence after a neutral all-projects probe', async () => {
    const modelId = 'openrouter/openai/gpt-oss-20b:free';
    const projectModel = {
      providerId: 'openrouter',
      modelId,
      displayName: 'GPT OSS 20B',
      sourceLabel: 'OpenRouter',
      free: true,
      default: true,
      availability: 'not-authenticated' as const,
      accessKind: 'not_authenticated' as const,
      routeKind: 'connected_provider' as const,
      proofState: 'failed' as const,
      requiresExecutionProof: false,
      accessReason: 'Selected project has no matching credential',
    };
    const projectView = {
      ...createRuntimeView(),
      projectPath: '/tmp/project-a',
      configuredModels: [projectModel],
      allProjectsDefaultModel: modelId,
      defaultModel: modelId,
      defaultModelSource: 'all_projects' as const,
    };
    const loadView = vi.fn(() =>
      Promise.resolve({
        schemaVersion: 1 as const,
        runtimeId: 'opencode' as const,
        view: projectView,
      })
    );
    const setDefaultModel = vi.fn(() =>
      Promise.resolve({
        schemaVersion: 1 as const,
        runtimeId: 'opencode' as const,
        view: { ...projectView, projectPath: null },
      })
    );
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        runtimeProviderManagement: { loadView, setDefaultModel },
      } as unknown as ElectronAPI,
    });

    const root = createRoot(host);
    await act(async () => {
      root.render(React.createElement(EnabledHarness, { projectPath: '/tmp/project-a' }));
      await Promise.resolve();
    });
    await vi.waitFor(() => expect(state?.view?.projectPath).toBe('/tmp/project-a'));

    await act(async () => {
      await actions?.setDefaultModel('openrouter', modelId, 'all_projects');
      await Promise.resolve();
    });

    expect(setDefaultModel).toHaveBeenCalledWith({
      runtimeId: 'opencode',
      providerId: 'openrouter',
      modelId,
      probe: false,
      scope: 'all_projects',
      projectPath: '/tmp/project-a',
    });
    expect(loadView).toHaveBeenCalledTimes(2);
    expect(state?.view?.configuredModels?.[0]).toMatchObject({
      modelId,
      availability: 'not-authenticated',
      accessKind: 'not_authenticated',
      proofState: 'failed',
      accessReason: 'Selected project has no matching credential',
    });
    expect(state?.modelResults[modelId]).toBeUndefined();
  });

  it('does not clear a project override before the bundled runtime supports scoped defaults', async () => {
    const clearProjectDefaultModel = vi.fn(() =>
      Promise.resolve({
        schemaVersion: 1 as const,
        runtimeId: 'opencode' as const,
        view: {
          ...createRuntimeView(),
          projectPath: '/tmp/project-a',
          projectDefaultModel: null,
          allProjectsDefaultModel: 'openrouter/base-model',
          defaultModel: 'openrouter/base-model',
          defaultModelSource: 'all_projects' as const,
        },
      })
    );
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        runtimeProviderManagement: {
          clearProjectDefaultModel,
          loadView: clearProjectDefaultModel,
        },
      } as unknown as ElectronAPI,
    });
    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(EnabledHarness, {
          projectPath: '/tmp/project-a',
          bundledRuntimeVersion: '0.0.74',
        })
      );
      await Promise.resolve();
    });

    clearProjectDefaultModel.mockClear();

    await act(async () => {
      await actions?.clearProjectDefault('/tmp/project-a');
      await Promise.resolve();
    });

    expect(clearProjectDefaultModel).not.toHaveBeenCalled();
  });

  it('clears a valid project override with a compatible bundled runtime', async () => {
    const loadView = vi.fn(() =>
      Promise.resolve({
        schemaVersion: 1 as const,
        runtimeId: 'opencode' as const,
        view: {
          ...createRuntimeView(),
          projectPath: '/tmp/project-a',
          projectDefaultModel: 'openrouter/project-model',
          allProjectsDefaultModel: 'openrouter/base-model',
          defaultModel: 'openrouter/project-model',
          defaultModelSource: 'project' as const,
        },
      })
    );
    const clearProjectDefaultModel = vi.fn(() =>
      Promise.resolve({
        schemaVersion: 1 as const,
        runtimeId: 'opencode' as const,
        view: {
          ...createRuntimeView(),
          projectPath: '/tmp/project-a',
          projectDefaultModel: null,
          allProjectsDefaultModel: 'openrouter/base-model',
          defaultModel: 'openrouter/base-model',
          defaultModelSource: 'all_projects' as const,
        },
      })
    );
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        runtimeProviderManagement: { loadView, clearProjectDefaultModel },
      } as unknown as ElectronAPI,
    });
    const clearHook: {
      state: RuntimeProviderManagementState | null;
      actions: RuntimeProviderManagementActions | null;
    } = { state: null, actions: null };
    function ClearHarness(): React.ReactElement {
      const hook = useRuntimeProviderManagement({
        runtimeId: 'opencode',
        enabled: true,
        projectPath: '/tmp/project-a',
        bundledRuntimeVersion: '0.0.75',
      });
      clearHook.state = hook[0];
      clearHook.actions = hook[1];
      return React.createElement('div');
    }
    const root = createRoot(host);
    try {
      await act(async () => {
        root.render(React.createElement(ClearHarness));
        await Promise.resolve();
      });
      await act(async () => {
        await vi.waitFor(() => expect(clearHook.state?.view?.projectPath).toBe('/tmp/project-a'));
      });

      await act(async () => {
        await clearHook.actions?.clearProjectDefault('/tmp/project-a');
        await Promise.resolve();
      });

      expect(clearProjectDefaultModel).toHaveBeenCalledWith({
        runtimeId: 'opencode',
        projectPath: '/tmp/project-a',
      });
      expect(clearHook.state?.view?.projectDefaultModel).toBeNull();
      expect(clearHook.state?.view?.defaultModel).toBe('openrouter/base-model');
      expect(clearHook.state?.selectedModelId).toBe('openrouter/base-model');
      expect(clearHook.state?.successMessage).toBe(
        'This project: Uses default openrouter/base-model'
      );
    } finally {
      await act(async () => {
        root.unmount();
      });
    }
  });

  it.each([
    ['project', 'success'],
    ['project', 'response-error'],
    ['project', 'rejection'],
    ['clear', 'success'],
    ['clear', 'response-error'],
    ['clear', 'rejection'],
    ['all_projects', 'success'],
    ['all_projects', 'response-error'],
    ['all_projects', 'rejection'],
  ] as const)(
    'keeps a confirmed %s default mutation when an older view read ends with %s',
    async (mutation, outcome) => {
      const projectPath = '/tmp/TEST-default-view-fence';
      const baseModel = 'openrouter/base-model';
      const oldModel = 'openrouter/old-model';
      const newModel = 'openrouter/new-model';
      const isGlobal = mutation === 'all_projects';
      const originalView: RuntimeProviderManagementViewDto = {
        ...createRuntimeView(),
        projectPath,
        defaultModel: isGlobal ? baseModel : oldModel,
        projectDefaultModel: isGlobal ? null : oldModel,
        allProjectsDefaultModel: baseModel,
        defaultModelSource: isGlobal ? 'all_projects' : 'project',
      };
      const nextView: RuntimeProviderManagementViewDto = {
        ...originalView,
        defaultModel: mutation === 'clear' ? baseModel : newModel,
        projectDefaultModel: mutation === 'project' ? newModel : null,
        allProjectsDefaultModel: isGlobal ? newModel : baseModel,
        defaultModelSource: mutation === 'project' ? 'project' : 'all_projects',
      };
      const response = (
        view: RuntimeProviderManagementViewDto
      ): RuntimeProviderManagementViewResponse => ({
        schemaVersion: 1,
        runtimeId: 'opencode',
        view,
      });
      let resolveRead!: (value: RuntimeProviderManagementViewResponse) => void;
      let rejectRead!: (error: Error) => void;
      let resolveExternal!: (value: boolean) => void;
      let currentView = originalView;
      const loadView = vi.fn(async () => response(currentView));
      const setDefaultModel = vi.fn(async () => {
        currentView = nextView;
        return response(nextView);
      });
      const clearProjectDefaultModel = vi.fn(async () => {
        currentView = nextView;
        return response(nextView);
      });
      const onProviderChanged = vi.fn(
        () =>
          new Promise<boolean>((resolve) => {
            resolveExternal = resolve;
          })
      );
      Object.defineProperty(window, 'electronAPI', {
        configurable: true,
        value: {
          runtimeProviderManagement: {
            loadView,
            setDefaultModel,
            clearProjectDefaultModel,
            loadProviderDirectory: vi.fn(async () => createEmptyDirectoryResponse()),
          },
        } as unknown as ElectronAPI,
      });
      const root = createRoot(host);
      await act(async () => {
        root.render(
          React.createElement(ConfigurableHarness, {
            enabled: true,
            projectPath,
            bundledRuntimeVersion: '0.0.75',
            loadViewOnEnable: false,
            onProviderChanged,
          })
        );
      });
      await act(async () => {
        expect(await actions!.refresh()).toBe(true);
      });
      expect(state?.view?.defaultModel).toBe(originalView.defaultModel);
      loadView.mockImplementationOnce(
        () =>
          new Promise<RuntimeProviderManagementViewResponse>((resolve, reject) => {
            resolveRead = resolve;
            rejectRead = reject;
          })
      );
      let pendingRead!: Promise<boolean>;
      await act(async () => {
        pendingRead = actions!.refresh();
      });
      expect(state?.loading).toBe(true);
      let pendingMutation!: Promise<boolean | void>;
      await act(async () => {
        pendingMutation =
          mutation === 'clear'
            ? actions!.clearProjectDefault(projectPath)
            : actions!.setDefaultModel('openrouter', newModel, mutation, projectPath);
      });
      expect(onProviderChanged).toHaveBeenCalledWith('configuration');
      expect(state?.view?.defaultModel).toBe(nextView.defaultModel);
      expect(state?.loading).toBe(false);
      await act(async () => {
        if (outcome === 'success') {
          resolveRead(response(originalView));
        } else if (outcome === 'response-error') {
          resolveRead({
            schemaVersion: 1,
            runtimeId: 'opencode',
            error: { code: 'runtime-misconfigured', message: 'Stale read', recoverable: true },
          });
        } else {
          rejectRead(new Error('Stale read'));
        }
        expect(await pendingRead).toBe(false);
      });
      expect(state?.view?.projectDefaultModel).toBe(nextView.projectDefaultModel);
      expect(state?.view?.allProjectsDefaultModel).toBe(nextView.allProjectsDefaultModel);
      expect(state?.view?.defaultModel).toBe(nextView.defaultModel);
      expect(state?.selectedModelId).toBe(nextView.defaultModel);
      expect(state?.loading).toBe(false);
      expect(state?.error).toBeNull();
      await act(async () => {
        resolveExternal(true);
        await pendingMutation;
      });
      expect(setDefaultModel).toHaveBeenCalledTimes(mutation === 'clear' ? 0 : 1);
      expect(clearProjectDefaultModel).toHaveBeenCalledTimes(mutation === 'clear' ? 1 : 0);
      expect(onProviderChanged).toHaveBeenCalledOnce();
      await act(async () => {
        expect(await actions!.refresh()).toBe(true);
      });
      expect(state?.view?.defaultModel).toBe(nextView.defaultModel);
      expect(state?.loading).toBe(false);
    }
  );

  it('keeps the clear-project watchdog beyond the 300-second main-process timeout', async () => {
    vi.useFakeTimers();
    const loadView = vi.fn(() =>
      Promise.resolve({
        schemaVersion: 1 as const,
        runtimeId: 'opencode' as const,
        view: {
          ...createRuntimeView(),
          projectPath: '/tmp/project-a',
          projectDefaultModel: 'openrouter/project-model',
          allProjectsDefaultModel: 'openrouter/base-model',
          defaultModel: 'openrouter/project-model',
          defaultModelSource: 'project' as const,
        },
      })
    );
    const clearProjectDefaultModel = vi.fn(
      () => new Promise<RuntimeProviderManagementViewResponse>(() => undefined)
    );
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        runtimeProviderManagement: { loadView, clearProjectDefaultModel },
      } as unknown as ElectronAPI,
    });
    const clearHook: {
      state: RuntimeProviderManagementState | null;
      actions: RuntimeProviderManagementActions | null;
    } = { state: null, actions: null };
    function ClearTimeoutHarness(): React.ReactElement {
      const hook = useRuntimeProviderManagement({
        runtimeId: 'opencode',
        enabled: true,
        projectPath: '/tmp/project-a',
        bundledRuntimeVersion: '0.0.75',
      });
      clearHook.state = hook[0];
      clearHook.actions = hook[1];
      return React.createElement('div');
    }
    const root = createRoot(host);
    try {
      await act(async () => {
        root.render(React.createElement(ClearTimeoutHarness));
        await Promise.resolve();
      });
      await act(async () => {
        await vi.waitFor(() => expect(clearHook.state?.view?.projectPath).toBe('/tmp/project-a'));
      });

      let clearPromise: Promise<void> | null = null;
      await act(async () => {
        clearPromise = clearHook.actions?.clearProjectDefault('/tmp/project-a') ?? null;
        await Promise.resolve();
      });

      await act(async () => {
        await vi.advanceTimersByTimeAsync(300_001);
      });
      expect(clearHook.state?.clearingProjectDefault).toBe(true);
      expect(clearHook.state?.error).toBeNull();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(29_999);
        await clearPromise;
      });
      expect(clearHook.state?.clearingProjectDefault).toBe(false);
      expect(clearHook.state?.error).toBe('Clear project default timed out');
    } finally {
      vi.useRealTimers();
      await act(async () => {
        root.unmount();
      });
    }
  });

  it('does not clear project B while its view is still refreshing after switching from A', async () => {
    const clearProjectDefaultModel = vi.fn();
    const projectBView = new Promise<RuntimeProviderManagementViewResponse>(() => undefined);
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        runtimeProviderManagement: {
          clearProjectDefaultModel,
          loadView: vi.fn((input: { projectPath?: string | null }) => {
            if (input.projectPath === '/tmp/project-b') return projectBView;
            return Promise.resolve({
              schemaVersion: 1 as const,
              runtimeId: 'opencode' as const,
              view: {
                ...createRuntimeView(),
                configuredModels: [],
                projectPath: '/tmp/project-a',
                projectDefaultModel: 'openrouter/project-a',
                allProjectsDefaultModel: 'openrouter/base',
                defaultModelSource: 'project' as const,
              },
            });
          }),
        },
      } as unknown as ElectronAPI,
    });
    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(EnabledHarness, {
          projectPath: '/tmp/project-a',
          bundledRuntimeVersion: '0.0.75',
        })
      );
      await Promise.resolve();
    });
    expect(state?.view?.projectPath).toBe('/tmp/project-a');

    await act(async () => {
      root.render(
        React.createElement(EnabledHarness, {
          projectPath: '/tmp/project-b',
          bundledRuntimeVersion: '0.0.75',
        })
      );
      await Promise.resolve();
    });
    expect(state?.view).toBeNull();

    await act(async () => {
      await actions?.clearProjectDefault('/tmp/project-b');
    });

    expect(clearProjectDefaultModel).not.toHaveBeenCalled();
  });

  it('clears loading for the current silent refresh and refuses a stale response', async () => {
    let resolve!: (response: RuntimeProviderManagementViewResponse) => void;
    const first = new Promise<RuntimeProviderManagementViewResponse>((done) => {
      resolve = done;
    });
    const currentView = { ...createRuntimeView(), defaultModel: 'TEST-current-silent-model' };
    let calls = 0;
    const loadView = vi.fn(() => {
      calls++;
      return calls === 1
        ? first
        : Promise.resolve({
            schemaVersion: 1 as const,
            runtimeId: 'opencode' as const,
            view: currentView,
          });
    });
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        runtimeProviderManagement: {
          loadView,
          loadProviderDirectory: vi.fn(async () => createEmptyDirectoryResponse()),
        },
      } as unknown as ElectronAPI,
    });
    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(ConfigurableHarness, { enabled: true, loadViewOnEnable: false })
      );
    });
    let pending!: Promise<boolean>;
    await act(async () => {
      pending = actions!.refresh();
    });
    expect(state?.loading).toBe(true);
    await act(async () => {
      await actions!.refreshDirectory();
    });
    expect(loadView).toHaveBeenCalledTimes(2);
    expect(state?.view?.defaultModel).toBe(currentView.defaultModel);
    expect(state?.error).toBeNull();
    expect(state?.loading).toBe(false);
    await act(async () => {
      resolve({
        schemaVersion: 1,
        runtimeId: 'opencode',
        view: { ...createRuntimeView(), defaultModel: 'TEST-stale-model' },
      });
      expect(await pending).toBe(false);
    });
    expect(state?.view?.defaultModel).toBe(currentView.defaultModel);
    expect(state?.error).toBeNull();
    // The stale completion cannot restore the loading state cleared by the current request.
    expect(state?.loading).toBe(false);
    expect(loadView).toHaveBeenCalledTimes(2);
  });

  it.each(['response-error', 'rejection'] as const)(
    'clears pending loading when the current silent refresh ends with %s',
    async (outcome) => {
      let resolveFirst!: (response: RuntimeProviderManagementViewResponse) => void;
      const first = new Promise<RuntimeProviderManagementViewResponse>((resolve) => {
        resolveFirst = resolve;
      });
      const failure = new Error('TEST-current-silent-view-error');
      const failedResponse: RuntimeProviderManagementViewResponse = {
        schemaVersion: 1,
        runtimeId: 'opencode',
        error: { code: 'runtime-misconfigured', message: failure.message, recoverable: true },
      };
      let calls = 0;
      const loadView = vi.fn(() => {
        calls++;
        if (calls === 1) return first;
        return outcome === 'rejection' ? Promise.reject(failure) : Promise.resolve(failedResponse);
      });
      Object.defineProperty(window, 'electronAPI', {
        configurable: true,
        value: {
          runtimeProviderManagement: {
            loadView,
            loadProviderDirectory: vi.fn(async () => createEmptyDirectoryResponse()),
          },
        } as unknown as ElectronAPI,
      });
      const root = createRoot(host);
      await act(async () => {
        root.render(
          React.createElement(ConfigurableHarness, { enabled: true, loadViewOnEnable: false })
        );
      });
      let pendingFirst!: Promise<boolean>;
      await act(async () => {
        pendingFirst = actions!.refresh();
      });
      expect(state?.loading).toBe(true);
      await act(async () => {
        await actions!.refreshDirectory();
      });
      expect(loadView).toHaveBeenCalledTimes(2);
      expect(state?.loading).toBe(false);
      expect(state?.view).toBeNull();
      expect(state?.error).toBe(failure.message);
      expect(state?.errorDiagnostics).toBeNull();
      await act(async () => {
        resolveFirst({
          schemaVersion: 1,
          runtimeId: 'opencode',
          view: { ...createRuntimeView(), defaultModel: 'TEST-stale-after-silent-error' },
        });
        expect(await pendingFirst).toBe(false);
      });
      expect(state?.loading).toBe(false);
      expect(state?.view).toBeNull();
      expect(state?.error).toBe(failure.message);
      expect(loadView).toHaveBeenCalledTimes(2);
    }
  );

  it.each(['newer-request', 'unmounted'] as const)(
    'keeps a silent view completion inert after %s',
    async (outcome) => {
      let resolveFirst!: (response: RuntimeProviderManagementViewResponse) => void;
      let resolveSilent!: (response: RuntimeProviderManagementViewResponse) => void;
      let resolveLatest!: (response: RuntimeProviderManagementViewResponse) => void;
      const first = new Promise<RuntimeProviderManagementViewResponse>((resolve) => {
        resolveFirst = resolve;
      });
      const silent = new Promise<RuntimeProviderManagementViewResponse>((resolve) => {
        resolveSilent = resolve;
      });
      const latest = new Promise<RuntimeProviderManagementViewResponse>((resolve) => {
        resolveLatest = resolve;
      });
      let calls = 0;
      const loadView = vi.fn(() => {
        calls++;
        return calls === 1 ? first : calls === 2 ? silent : latest;
      });
      Object.defineProperty(window, 'electronAPI', {
        configurable: true,
        value: {
          runtimeProviderManagement: {
            loadView,
            loadProviderDirectory: vi.fn(async () => createEmptyDirectoryResponse()),
          },
        } as unknown as ElectronAPI,
      });
      const root = createRoot(host);
      await act(async () => {
        root.render(
          React.createElement(ConfigurableHarness, { enabled: true, loadViewOnEnable: false })
        );
      });
      let pendingFirst!: Promise<boolean>;
      let pendingSilent!: Promise<void>;
      let pendingLatest!: Promise<boolean>;
      await act(async () => {
        pendingFirst = actions!.refresh();
      });
      await act(async () => {
        pendingSilent = actions!.refreshDirectory();
      });
      expect(state?.loading).toBe(true);
      const beforeUnmount = state;
      if (outcome === 'newer-request') {
        await act(async () => {
          pendingLatest = actions!.refresh();
        });
      } else {
        await act(async () => {
          root.unmount();
        });
      }
      await act(async () => {
        resolveSilent({
          schemaVersion: 1,
          runtimeId: 'opencode',
          view: { ...createRuntimeView(), defaultModel: 'TEST-refused-silent-view' },
        });
        await pendingSilent;
      });
      expect(loadView).toHaveBeenCalledTimes(outcome === 'newer-request' ? 3 : 2);
      expect(state?.loading).toBe(true);
      expect(state?.view).toBeNull();
      if (outcome === 'unmounted') expect(state).toBe(beforeUnmount);
      await act(async () => {
        resolveFirst({
          schemaVersion: 1,
          runtimeId: 'opencode',
          view: createRuntimeView(),
        });
        expect(await pendingFirst).toBe(false);
      });
      expect(state?.loading).toBe(true);
      if (outcome === 'newer-request') {
        await act(async () => {
          resolveLatest({
            schemaVersion: 1,
            runtimeId: 'opencode',
            view: { ...createRuntimeView(), defaultModel: 'TEST-latest-view' },
          });
          expect(await pendingLatest).toBe(true);
        });
        expect(state?.loading).toBe(false);
        expect(state?.view?.defaultModel).toBe('TEST-latest-view');
      } else {
        expect(state).toBe(beforeUnmount);
      }
      expect(loadView).toHaveBeenCalledTimes(outcome === 'newer-request' ? 3 : 2);
    }
  );
  async function originalCompletionHarness() {
    const entry: RuntimeProviderDirectoryEntryDto = {
      ...createOpenAiLocalDirectoryEntry(),
      state: 'available',
      setupKind: 'connect-oauth',
      ownership: [],
      actions: [
        {
          id: 'connect',
          label: 'Connect',
          enabled: true,
          disabledReason: null,
          requiresSecret: false,
          ownershipScope: 'runtime',
        },
      ],
    };
    let entries: readonly RuntimeProviderDirectoryEntryDto[] = [entry];
    const loadProviderDirectory = vi.fn(async () => ({
      ...createEmptyDirectoryResponse(),
      directory: {
        ...createEmptyDirectoryResponse().directory!,
        totalCount: entries.length,
        returnedCount: entries.length,
        entries,
      },
    }));
    const loadSetupForm = vi.fn(async () => ({
      schemaVersion: 1,
      runtimeId: 'opencode',
      setupForm: {
        runtimeId: 'opencode',
        providerId: 'openai',
        displayName: 'OpenAI',
        method: 'oauth',
        supported: true,
        title: 'Sign in',
        description: null,
        submitLabel: 'Connect',
        disabledReason: null,
        source: 'curated',
        secret: null,
        authOptions: [
          {
            id: 'oauth:2',
            label: 'OAuth',
            method: 'oauth',
            methodIndex: 2,
            supported: true,
            disabledReason: null,
            secret: null,
            prompts: [],
          },
        ],
        defaultAuthOptionId: 'oauth:2',
        prompts: [],
      },
    }));
    const submitted: {
      input: RuntimeProviderManagementConnectInput;
      done: ReturnType<typeof Promise.withResolvers<RuntimeProviderManagementConnectResponse>>;
    }[] = [];
    const connectProvider = vi.fn((input: RuntimeProviderManagementConnectInput) => {
      const done = Promise.withResolvers<RuntimeProviderManagementConnectResponse>();
      submitted.push({ input, done });
      return done.promise;
    });
    const loadModels = vi.fn(),
      testModel = vi.fn(),
      changed = vi.fn();
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        runtimeProviderManagement: {
          loadProviderDirectory,
          loadSetupForm,
          connectProvider,
          loadModels,
          testModel,
          cancelOAuth: vi.fn(async () => ({ ok: true })),
          onOAuthProgress: vi.fn(() => () => {}),
        },
      } as unknown as ElectronAPI,
    });
    const root = createRoot(host);
    await act(async () =>
      root.render(
        React.createElement(ConfigurableHarness, {
          enabled: true,
          loadViewOnEnable: false,
          onProviderChanged: changed,
          runtimeRevision: 'TEST-r1',
        })
      )
    );
    await vi.waitFor(async () => {
      await act(async () => new Promise((resolve) => window.setTimeout(resolve, 0)));
      expect(state?.directoryLoaded).toBe(true);
      expect(state?.directoryEntries.map((row) => row.providerId)).toEqual(['openai']);
    });
    await act(async () => actions?.startConnect('openai'));
    expect(state?.setupForm?.providerId).toBe('openai');
    const completion = (index = 0): RuntimeProviderManagementConnectResponse => ({
      schemaVersion: 1,
      runtimeId: 'opencode',
      completion: {
        kind: 'completed-original',
        operationId: submitted[index]!.input.oauthOperationId!,
        providerId: 'openai',
        methodIndex: 2,
        authOptionId: 'oauth:2',
      },
    });
    const submit = async () => {
      let pending: ReturnType<RuntimeProviderManagementActions['submitConnect']> | undefined;
      await act(async () => {
        pending = actions?.submitConnect('openai');
      });
      return { pending: pending! };
    };
    return {
      root,
      entry,
      submitted,
      completion,
      submit,
      loadProviderDirectory,
      loadSetupForm,
      loadModels,
      testModel,
      changed,
      setEntries: (value: readonly RuntimeProviderDirectoryEntryDto[]) => {
        entries = value;
      },
    };
  }

  it('shows completed-original without current provider mutation, refresh, model work or connection telemetry', async () => {
    const f = await originalCompletionHarness();
    const rows = state?.directoryEntries;
    const initialReads = f.loadProviderDirectory.mock.calls.length;
    const { pending } = await f.submit();
    await act(async () => {
      f.submitted[0]!.done.resolve(f.completion());
      expect(await pending).toEqual({ status: 'completed-needs-refresh', verifiedModelId: null });
    });
    expect(state?.completedConnection).toMatchObject({ needsRefresh: true });
    expect(state?.warningMessage).toBe(completedOriginalConnectionNotice);
    expect(state?.directoryEntries).toBe(rows);
    expect(state?.activeFormProviderId).toBeNull();
    expect(state?.setupForm).toBeNull();
    expect(state?.apiKeyValue).toBe('');
    expect(state?.oauthCodeValue).toBe('');
    expect(state?.savingProviderId).toBeNull();
    expect(f.loadProviderDirectory).toHaveBeenCalledTimes(initialReads);
    expect(f.changed).not.toHaveBeenCalled();
    expect(f.loadModels).not.toHaveBeenCalled();
    expect(f.testModel).not.toHaveBeenCalled();
    expect(
      posthogMocks.capturePostHogEvent.mock.calls.filter(
        ([event]) => event === 'provider_setup:connection_end'
      )
    ).toEqual([]);
    await act(async () => actions?.openModelPicker('openai', 'use'));
    expect(state?.modelPickerProviderId).toBeNull();
  });

  it('only an actual explicit replacement with the same provider clears needsRefresh and preserves the completed marker', async () => {
    const f = await originalCompletionHarness();
    const { pending } = await f.submit();
    await act(async () => {
      f.submitted[0]!.done.resolve(f.completion());
      await pending;
    });
    f.setEntries([]);
    await act(async () => actions?.refreshDirectory());
    expect(state?.completedConnection?.needsRefresh).toBe(true);
    f.setEntries([{ ...f.entry, providerId: 'foreign' }]);
    await act(async () => actions?.refreshDirectory());
    expect(state?.completedConnection?.needsRefresh).toBe(true);
    f.setEntries([f.entry]);
    await act(async () => actions?.refreshDirectory());
    expect(state?.completedConnection?.needsRefresh).toBe(false);
    expect(state?.completedConnection?.completion.providerId).toBe('openai');
    expect(f.loadSetupForm).toHaveBeenCalledTimes(1);
    expect(f.loadModels).not.toHaveBeenCalled();
    act(() => expect(actions?.acknowledgeCompletedConnection('openai')).toBe(false));
    expect(state?.completedConnection).not.toBeNull();
    await act(async () => actions?.startConnect('openai'));
    expect(state?.completedConnection).toBeNull();
    expect(f.loadSetupForm).toHaveBeenCalledTimes(2);
  });

  it('opens the Advanced model picker only after fresh original status and explicit verification continuation', async () => {
    const f = await originalCompletionHarness();
    const { pending } = await f.submit();
    await act(async () => {
      f.submitted[0]!.done.resolve(f.completion());
      await pending;
    });
    f.setEntries([createOpenAiLocalDirectoryEntry()]);
    f.loadModels.mockResolvedValue({
      schemaVersion: 1,
      runtimeId: 'opencode',
      models: {
        runtimeId: 'opencode',
        providerId: 'openai',
        models: [
          {
            modelId: 'openai/TEST-refreshed-model',
            providerId: 'openai',
            displayName: 'Refreshed model',
            sourceLabel: 'OpenCode catalog',
            free: false,
            default: false,
            availability: 'unknown',
          },
        ],
        defaultModelId: null,
        diagnostics: [],
      },
    });
    await act(async () => actions?.refreshDirectory());
    expect(state?.completedConnection?.needsRefresh).toBe(false);
    expect(state?.completedConnection?.completion.providerId).toBe('openai');
    expect(state?.modelPickerProviderId).toBeNull();
    expect(f.loadModels).not.toHaveBeenCalled();
    expect(f.testModel).not.toHaveBeenCalled();
    expect(f.changed).not.toHaveBeenCalled();

    await act(async () => actions?.openModelPicker('openai', 'use'));
    await vi.waitFor(() => expect(state?.models).toHaveLength(1));
    expect(state?.completedConnection).toBeNull();
    expect(state?.warningMessage).toBeNull();
    expect(state?.modelPickerProviderId).toBe('openai');
    expect(state?.modelPickerMode).toBe('use');
    expect(state?.models[0]?.modelId).toBe('openai/TEST-refreshed-model');
    expect(f.loadModels).toHaveBeenCalledTimes(1);
    expect(f.loadModels).toHaveBeenCalledWith(
      expect.objectContaining({ runtimeId: 'opencode', providerId: 'openai' })
    );
    expect(f.loadSetupForm).toHaveBeenCalledTimes(1);
    expect(f.testModel).not.toHaveBeenCalled();
    expect(f.changed).not.toHaveBeenCalled();
  });

  it.each(['current', 'runtime-replaced'] as const)(
    'refreshes the independently selected provider without verifying a completed original: %s',
    async (scope) => {
      const f = await originalCompletionHarness();
      const { pending } = await f.submit();
      await act(async () => {
        f.submitted[0]!.done.resolve(f.completion());
        await pending;
      });
      const independent = {
        ...createOpenAiLocalDirectoryEntry(),
        providerId: 'anthropic',
        displayName: 'Anthropic',
      };
      f.setEntries([createOpenAiLocalDirectoryEntry(), independent]);
      await act(async () => actions?.refreshDirectory());
      expect(state?.completedConnection).toMatchObject({
        needsRefresh: false,
        completion: { providerId: 'openai' },
      });
      const completed = state?.completedConnection;
      await act(async () => actions?.selectDirectoryProvider('openai'));
      await act(async () => actions?.refreshDirectory());
      expect(state?.modelPickerProviderId).toBeNull();
      expect(state?.completedConnection).toEqual(completed);
      expect(f.loadModels).not.toHaveBeenCalled();

      const models = (version: string): RuntimeProviderManagementModelsResponse => ({
        schemaVersion: 1,
        runtimeId: 'opencode',
        models: {
          runtimeId: 'opencode',
          providerId: 'anthropic',
          models: [
            {
              modelId: `anthropic/TEST-catalog-${version}`,
              providerId: 'anthropic',
              displayName: `Catalog ${version}`,
              sourceLabel: 'OpenCode catalog',
              free: false,
              default: false,
              availability: 'unknown',
            },
          ],
          defaultModelId: null,
          diagnostics: [],
        },
      });
      const refreshed = Promise.withResolvers<RuntimeProviderManagementModelsResponse>();
      f.loadModels.mockResolvedValueOnce(models('before')).mockReturnValueOnce(refreshed.promise);
      await act(async () => actions?.selectDirectoryProvider('anthropic'));
      await vi.waitFor(() =>
        expect(state?.models.map((model) => model.modelId)).toEqual([
          'anthropic/TEST-catalog-before',
        ])
      );
      expect(state?.modelPickerProviderId).toBe('anthropic');
      expect(state?.completedConnection).toEqual(completed);
      let refreshPending: Promise<void> | undefined;
      await act(async () => {
        refreshPending = actions?.refreshDirectory();
      });
      await vi.waitFor(() => expect(f.loadModels).toHaveBeenCalledTimes(2));
      expect(f.loadModels.mock.calls.map(([input]) => input.providerId)).toEqual([
        'anthropic',
        'anthropic',
      ]);
      if (scope === 'runtime-replaced') {
        f.setEntries([]);
        await act(async () =>
          f.root.render(
            React.createElement(ConfigurableHarness, {
              enabled: true,
              loadViewOnEnable: false,
              onProviderChanged: f.changed,
              runtimeRevision: 'TEST-r2',
            })
          )
        );
      }
      await act(async () => {
        refreshed.resolve(models('after'));
        await refreshPending;
      });
      if (scope === 'current') {
        expect(state?.models.map((model) => model.modelId)).toEqual([
          'anthropic/TEST-catalog-after',
        ]);
        expect(state?.modelPickerProviderId).toBe('anthropic');
        expect(state?.completedConnection).toEqual(completed);
        expect(state?.warningMessage).toBe(completedOriginalConnectionNotice);
      } else {
        expect(state?.models).toEqual([]);
        expect(state?.modelPickerProviderId).toBeNull();
        expect(state?.completedConnection).toBeNull();
      }
      expect(f.loadModels).toHaveBeenCalledTimes(2);
      expect(f.loadSetupForm).toHaveBeenCalledTimes(1);
      expect(f.testModel).not.toHaveBeenCalled();
      expect(f.changed).not.toHaveBeenCalled();
    }
  );

  it('a stale original response and finally cannot clear or publish over a successor attempt', async () => {
    const f = await originalCompletionHarness();
    const first = await f.submit();
    await act(async () => actions?.startConnect('openai'));
    const second = await f.submit();
    await act(async () => {
      f.submitted[0]!.done.resolve(f.completion(0));
      expect(await first.pending).toBeNull();
    });
    expect(state?.savingProviderId).toBe('openai');
    expect(state?.completedConnection).toBeNull();
    expect(state?.activeFormProviderId).toBe('openai');
    await act(async () => {
      f.submitted[1]!.done.resolve(f.completion(1));
      await second.pending;
    });
    expect(state?.completedConnection?.completion.operationId).toBe(
      f.submitted[1]!.input.oauthOperationId
    );
    expect(state?.savingProviderId).toBeNull();
  });

  it.each([
    'provider',
    'error',
    'extra',
    'operation',
    'option',
    'runtime',
    'missing',
    'undefined',
  ] as const)('strictly refuses mixed or uncorrelated completed responses: %s', async (variant) => {
    const f = await originalCompletionHarness();
    const { pending } = await f.submit();
    const response = f.completion() as unknown as Record<string, unknown>;
    const tuple = response.completion as Record<string, unknown>;
    if (variant === 'provider') response.provider = createOpenAiLocalProvider();
    if (variant === 'error') response.error = { message: 'mixed' };
    if (variant === 'extra') tuple.extra = true;
    if (variant === 'operation') tuple.operationId = 'TEST-foreign';
    if (variant === 'option') tuple.authOptionId = 'oauth:1';
    if (variant === 'runtime') response.runtimeId = 'claude';
    if (variant === 'missing') delete tuple.methodIndex;
    if (variant === 'undefined') response.completion = undefined;
    expect(() => decodeCompletedProviderConnection(response, f.submitted[0]!.input)).toThrow();
    await act(async () => {
      f.submitted[0]!.done.resolve(response as unknown as RuntimeProviderManagementConnectResponse);
      expect(await pending).toBeNull();
    });
    expect(state?.completedConnection).toBeNull();
    expect(state?.setupSubmitError).not.toBeNull();
    expect(f.changed).not.toHaveBeenCalled();
    expect(f.loadModels).not.toHaveBeenCalled();
  });

  it.each([
    { operation: 'connect', external: 'refreshed' },
    { operation: 'connect', external: 'failed' },
    { operation: 'forget', external: 'refreshed' },
    { operation: 'forget', external: 'failed' },
  ] as const)(
    'retires a pre-mutation Claude directory read after $operation while external refresh is $external',
    async ({ operation, external }) => {
      const projectPath = '/tmp/TEST-original-claude-account';
      const revision = 'TEST-independent-opencode-source';
      observeRuntimeProviderDirectoryRevision(revision);
      publishRuntimeProviderDirectoryCache({
        projectPath,
        entries: [createOpenAiLocalDirectoryEntry()],
        fetchedAt: new Date().toISOString(),
        authoritative: true,
        totalCount: 1,
        nextCursor: null,
        runtimeRevision: revision,
      });
      const openCodeSnapshot = getRuntimeProviderDirectoryCacheSnapshot(projectPath, revision);
      const openCodeReadToken = getRuntimeProviderDirectoryReadToken(projectPath);
      const original: RuntimeProviderDirectoryEntryDto = {
        ...createOpenAiLocalDirectoryEntry(),
        providerId: 'anthropic',
        displayName: 'Claude',
        state: operation === 'connect' ? 'not-connected' : 'connected',
        authMethods: ['oauth'],
        sourceLabel: 'Claude account',
        providerSource: 'native',
        sources: ['inventory'],
      };
      const changed: RuntimeProviderDirectoryEntryDto = {
        ...original,
        state: operation === 'connect' ? 'connected' : 'not-connected',
      };
      const directory = (
        entries: readonly RuntimeProviderDirectoryEntryDto[]
      ): RuntimeProviderManagementDirectoryResponse => ({
        schemaVersion: 1,
        runtimeId: 'claude',
        directory: {
          runtimeId: 'claude',
          totalCount: entries.length,
          returnedCount: entries.length,
          query: null,
          filter: 'all',
          limit: 1,
          cursor: null,
          nextCursor: null,
          entries,
          diagnostics: [],
          fetchedAt: new Date().toISOString(),
        },
      });
      const staleRead = Promise.withResolvers<RuntimeProviderManagementDirectoryResponse>();
      const externalRefresh = Promise.withResolvers<boolean | void>();
      const onProviderChanged = vi.fn(() => externalRefresh.promise);
      const loadProviderDirectory = vi
        .fn<() => Promise<RuntimeProviderManagementDirectoryResponse>>()
        .mockResolvedValueOnce(directory([original]))
        .mockReturnValueOnce(staleRead.promise)
        .mockResolvedValue(directory([changed]));
      const loadSetupForm = vi.fn(
        async (): Promise<RuntimeProviderManagementSetupFormResponse> => ({
          schemaVersion: 1,
          runtimeId: 'claude',
          setupForm: {
            runtimeId: 'claude',
            connectionContextToken: 'TEST-original-claude-form',
            providerId: 'anthropic',
            displayName: 'Claude',
            method: 'oauth',
            supported: true,
            title: 'Sign in to Claude',
            description: null,
            submitLabel: 'Sign in with browser',
            disabledReason: null,
            source: 'oauth',
            secret: null,
            prompts: [],
            authOptions: [
              {
                id: 'oauth:0',
                label: 'Claude subscription',
                method: 'oauth',
                methodIndex: 0,
                supported: true,
                disabledReason: null,
                secret: null,
                prompts: [],
              },
            ],
            defaultAuthOptionId: 'oauth:0',
            verification: null,
          },
        })
      );
      const mutate = vi.fn(
        async (): Promise<RuntimeProviderManagementProviderResponse> => ({
          schemaVersion: 1,
          runtimeId: 'claude',
          provider: {
            ...createOpenAiLocalProvider(),
            providerId: changed.providerId,
            displayName: changed.displayName,
            state: changed.state,
            modelCount: 0,
          },
        })
      );
      Object.defineProperty(window, 'electronAPI', {
        configurable: true,
        value: {
          runtimeProviderManagement: {
            loadProviderDirectory,
            loadSetupForm,
            connectProvider: mutate,
            forgetCredential: mutate,
            onOAuthProgress: vi.fn(() => () => {}),
            cancelOAuth: vi.fn(async () => ({ ok: true })),
          },
        },
      });
      const root = createRoot(host);
      let pendingRead: Promise<void> | undefined;
      let pendingMutation: Promise<unknown> | undefined;
      try {
        await act(async () =>
          root.render(
            React.createElement(ConfigurableHarness, {
              enabled: true,
              runtimeId: 'claude',
              connectionContextToken: 'TEST-original-claude-form',
              projectPath,
              loadViewOnEnable: false,
              onProviderChanged,
            })
          )
        );
        await act(async () => {
          await vi.waitFor(() => expect(loadProviderDirectory).toHaveBeenCalledTimes(1));
        });
        expect(state?.directoryLoaded).toBe(true);
        if (operation === 'connect') {
          await act(async () => actions!.startConnect('anthropic'));
          await act(async () => {
            await vi.waitFor(() => expect(loadSetupForm).toHaveBeenCalledTimes(1));
          });
          expect(state?.setupForm?.providerId).toBe('anthropic');
        }
        await act(async () => {
          pendingRead = actions!.refreshDirectory();
        });
        expect(state?.directoryRefreshing).toBe(true);
        await act(async () => {
          pendingMutation =
            operation === 'connect'
              ? actions!.submitConnect('anthropic')
              : actions!.forgetProvider('anthropic');
        });
        await act(async () => {
          await vi.waitFor(() =>
            expect(onProviderChanged).toHaveBeenCalledExactlyOnceWith(
              operation === 'connect' ? 'connection' : 'credential_removed'
            )
          );
        });
        const confirmedRows = state?.directoryEntries;
        await act(async () => {
          staleRead.resolve(
            directory([{ ...original, displayName: 'TEST pre-mutation response' }])
          );
          await pendingRead;
        });
        expect(state?.directoryEntries).toBe(confirmedRows);
        expect(state?.directoryLoading).toBe(false);
        expect(state?.directoryRefreshing).toBe(false);
        expect(loadProviderDirectory).toHaveBeenCalledTimes(2);
        expect(getRuntimeProviderDirectoryCacheSnapshot(projectPath, revision)).toBe(
          openCodeSnapshot
        );
        expect(getRuntimeProviderDirectoryReadToken(projectPath)).toBe(openCodeReadToken);
        await act(async () => {
          if (external === 'failed')
            externalRefresh.reject(new Error('TEST status refresh unavailable'));
          else externalRefresh.resolve(true);
          await pendingMutation;
        });
        if (external === 'failed') {
          expect(state?.warningMessage).toContain('The change is saved');
          expect(state?.directoryEntries).toBe(confirmedRows);
          expect(loadProviderDirectory).toHaveBeenCalledTimes(2);
        } else {
          expect(state?.directoryEntries).toEqual([{ ...changed, displayName: 'Anthropic' }]);
          expect(state?.warningMessage).toBeNull();
          expect(loadProviderDirectory).toHaveBeenCalledTimes(3);
        }
        expect(state?.directoryLoading).toBe(false);
        expect(state?.directoryRefreshing).toBe(false);
        expect(state?.savingProviderId).toBeNull();
        expect(mutate).toHaveBeenCalledTimes(1);
        expect(getRuntimeProviderDirectoryCacheSnapshot(projectPath, revision)).toBe(
          openCodeSnapshot
        );
        expect(getRuntimeProviderDirectoryReadToken(projectPath)).toBe(openCodeReadToken);
      } finally {
        await act(async () => {
          staleRead.resolve(directory([original]));
          externalRefresh.resolve(false);
          await Promise.allSettled([pendingRead, pendingMutation]);
        });
      }
    }
  );
});
