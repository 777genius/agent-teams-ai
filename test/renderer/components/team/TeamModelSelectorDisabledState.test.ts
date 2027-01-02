import React, { act } from 'react';
import { createRoot as createReactRoot, type Root } from 'react-dom/client';

import { appI18n } from '@features/localization/renderer/composition/createI18nextInstance';
import {
  publishRuntimeProviderDirectoryCache,
  resetRuntimeProviderDirectoryCacheForTests,
} from '@features/runtime-provider-management/renderer/runtimeProviderDirectoryCache';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CodexAccountSnapshotDto } from '@features/codex-account/contracts';
import type { CodexRuntimeStatus } from '@features/codex-runtime-installer/contracts';
import type { GatewayMemberBindingDto, GetTokSnapshot } from '@features/gateway-provider/contracts';
import type {
  RuntimeLocalProviderListInput,
  RuntimeLocalProviderListResponse,
  RuntimeProviderManagementLoadModelsInput,
  RuntimeProviderManagementModelsResponse,
} from '@features/runtime-provider-management/contracts';
import type { OpenCodeRuntimeStatus } from '@shared/types';
import type { ElectronAPI } from '@shared/types/api';

const mountedRoots = new Set<Root>();
let nativeSnapshot: GetTokSnapshot | undefined;
const nativeOpenPortal = vi.fn(async () => undefined);
const nativeConnectionRefresh = vi.fn(async () => undefined);

// Keep the Host notice's background read on its own fixture port; model and
// provider operations below still exercise the actual Electron API adapter.
vi.mock('@renderer/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@renderer/api')>();
  const agentBackend = {
    getConnections: vi.fn(async () => ({ state: 'unconfigured', bindings: [] })),
  };
  return {
    ...actual,
    api: new Proxy(actual.api, {
      get(target, property, receiver) {
        return property === 'agentBackend' ? agentBackend : Reflect.get(target, property, receiver);
      },
    }),
  };
});

// These mounted tests own picker eligibility, not the separately tested main connection subscription.
vi.mock('@features/gateway-provider/renderer/hooks/useGetTokConnection', () => ({
  useGetTokConnection: () => ({
    supported: Boolean(nativeSnapshot),
    snapshot: nativeSnapshot ?? {
      sequence: 0,
      phase: 'unavailable',
      status: null,
      models: [],
      refreshing: false,
      stale: true,
      message: null,
    },
    signIn: async () => undefined,
    cancel: async () => undefined,
    disconnect: async () => undefined,
    refresh: nativeConnectionRefresh,
    openPortal: nativeOpenPortal,
  }),
}));

// Startup owner/context diagnostics have their own mounted suite. These cases
// exercise picker eligibility in both browser and partial Desktop fixtures.
vi.mock('@renderer/components/runtime/HostRuntimeSetupNotice', () => ({
  HostRuntimeSetupNotice: () => null,
}));

function createRoot(container: Element | DocumentFragment): Root {
  const reactRoot = createReactRoot(container);
  let mounted = true;
  const trackedRoot: Root = {
    render: (children) => reactRoot.render(children),
    unmount: () => {
      if (!mounted) return;
      mounted = false;
      mountedRoots.delete(trackedRoot);
      reactRoot.unmount();
    },
  };
  mountedRoots.add(trackedRoot);
  return trackedRoot;
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T | PromiseLike<T>) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T | PromiseLike<T>) => void;
  const promise = new Promise<T>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

function providerModelsResponse(
  providerId: string,
  modelIds: readonly string[] = [],
  options: {
    catalogState?: 'fresh' | 'stale';
    error?: string;
  } = {}
): RuntimeProviderManagementModelsResponse {
  if (options.error) {
    return {
      schemaVersion: 1,
      runtimeId: 'opencode',
      error: { code: 'runtime-unhealthy', message: options.error, recoverable: true },
    };
  }
  return {
    schemaVersion: 1,
    runtimeId: 'opencode',
    models: {
      runtimeId: 'opencode',
      providerId,
      models: modelIds.map((modelId, index) => ({
        modelId,
        providerId,
        displayName: modelId.slice(modelId.indexOf('/') + 1),
        sourceLabel: providerId === 'opencode' ? 'OpenCode Zen' : providerId,
        free: providerId === 'opencode',
        default: index === 0,
        availability: 'available',
        accessKind: providerId === 'opencode' ? 'builtin_free' : 'credentialed',
        routeKind: providerId === 'opencode' ? 'builtin_free' : 'connected_provider',
        accessReason: null,
      })),
      defaultModelId: modelIds[0] ?? null,
      diagnostics: [],
      catalogState: options.catalogState ?? 'fresh',
      nextCursor: null,
    },
  };
}

function installLoadModelsApi(
  loadModels: (
    input: RuntimeProviderManagementLoadModelsInput
  ) => Promise<RuntimeProviderManagementModelsResponse>,
  listLocalProviders: (
    input: RuntimeLocalProviderListInput
  ) => Promise<RuntimeLocalProviderListResponse> = async (input) => ({
    schemaVersion: 1,
    runtimeId: 'opencode',
    scope: input.scope,
    providers: [],
  })
): void {
  Object.defineProperty(window, 'electronAPI', {
    configurable: true,
    value: {
      runtimeProviderManagement: { listLocalProviders, loadModels },
    } as unknown as ElectronAPI,
  });
}

async function resolveDeferred<T>(deferred: Deferred<T>, value: T): Promise<void> {
  await act(async () => {
    deferred.resolve(value);
    await deferred.promise;
    await Promise.resolve();
  });
}

async function hydrateFailClosedAuthorityClocks(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
  await act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
}

// Real-timer counterpart for tests that keep real timers: the fail-closed
// authority clocks publish their first reading from a setTimeout(0) callback,
// and that dispatch only flushes when awaited inside act().
async function flushFailClosedAuthorityClocks(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

vi.mock('@renderer/components/ui/tabs', () => {
  let currentValue = '';
  let currentOnValueChange: ((value: string) => void) | null = null;

  return {
    Tabs: ({
      children,
      value,
      onValueChange,
    }: {
      children: React.ReactNode;
      value: string;
      onValueChange?: (value: string) => void;
    }) => {
      currentValue = value;
      currentOnValueChange = onValueChange ?? null;
      return React.createElement('div', { 'data-tabs-value': value }, children);
    },
    TabsList: React.forwardRef<HTMLDivElement, React.HTMLAttributes<HTMLDivElement>>(
      ({ children, ...props }, ref) => React.createElement('div', { ...props, ref }, children)
    ),
    TabsContent: ({
      children,
      value,
      ...props
    }: React.HTMLAttributes<HTMLDivElement> & { value: string }) =>
      currentValue === value
        ? React.createElement('div', { ...props, role: 'tabpanel' }, children)
        : null,
    TabsTrigger: ({
      children,
      value,
      disabled,
      onClick,
      ...props
    }: React.ButtonHTMLAttributes<HTMLButtonElement> & { value: string }) =>
      React.createElement(
        'button',
        {
          ...props,
          type: 'button',
          role: 'tab',
          disabled,
          'data-state': currentValue === value ? 'active' : 'inactive',
          onClick: (event: React.MouseEvent<HTMLButtonElement>) => {
            onClick?.(event);
            if (!disabled) {
              currentOnValueChange?.(value);
            }
          },
        },
        children
      ),
  };
});

const storeState = {
  activeContextId: 'TEST-local',
  isContextSwitching: false,
  cliStatus: null as unknown,
  cliStatusLoading: false,
  cliStatusError: null as string | null,
  cliProviderStatusLoading: {} as Record<string, boolean>,
  cliProviderStatusByScope: {} as Record<string, unknown>,
  cliProviderStatusScopeRevision: 0,
  appConfig: { general: { multimodelEnabled: true } },
  fetchCliProviderStatus: vi.fn().mockResolvedValue(undefined),
  fetchCliStatus: vi.fn().mockResolvedValue(undefined),
  invalidateCliStatus: vi.fn().mockResolvedValue(undefined),
  invalidateOpenCodeRuntimeStatus: vi.fn().mockResolvedValue(undefined),
  invalidateCodexRuntimeStatus: vi.fn().mockResolvedValue(undefined),
  openSettingsTab: vi.fn(),
  openCodeRuntimeStatus: null as OpenCodeRuntimeStatus | null,
  openCodeRuntimeStatusLoading: false,
  openCodeRuntimeError: null as string | null,
  fetchOpenCodeRuntimeStatus: vi.fn().mockResolvedValue(undefined),
  codexRuntimeStatus: null as CodexRuntimeStatus | null,
  codexRuntimeStatusLoading: false,
  codexRuntimeError: null as string | null,
  fetchCodexRuntimeStatus: vi.fn().mockResolvedValue(undefined),
  installCodexRuntime: vi.fn().mockResolvedValue(undefined),
};
const codexAccountHookState = {
  snapshot: null as CodexAccountSnapshotDto | null,
  loading: false,
  error: null as string | null,
  refresh: vi.fn(() => Promise.resolve(undefined)),
  startChatgptLogin: vi.fn(() => Promise.resolve(true)),
  cancelChatgptLogin: vi.fn(() => Promise.resolve(true)),
  logout: vi.fn(() => Promise.resolve(true)),
};

vi.mock('@renderer/store', () => ({
  useStore: Object.assign((selector: (state: unknown) => unknown) => selector(storeState), {
    getState: () => storeState,
  }),
}));

vi.mock('@features/codex-account/renderer', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@features/codex-account/renderer')>();
  return {
    ...actual,
    useCodexAccountSnapshot: () => codexAccountHookState,
  };
});

const useVirtualizerMock = vi.fn(
  (options: {
    count: number;
    rangeExtractor?: (range: {
      startIndex: number;
      endIndex: number;
      overscan: number;
      count: number;
    }) => number[];
  }) =>
    ({
      getVirtualItems: () =>
        (
          options.rangeExtractor?.({
            startIndex: 0,
            endIndex: Math.min(options.count - 1, 8),
            overscan: 0,
            count: options.count,
          }) ?? Array.from({ length: Math.min(options.count, 9) }, (_, index) => index)
        ).map((index) => ({ index, key: index, start: index * 92, size: 92 })),
      getTotalSize: () => options.count * 92,
      measureElement: () => undefined,
    }) as const
);

vi.mock('@tanstack/react-virtual', () => ({
  defaultRangeExtractor: (range: {
    startIndex: number;
    endIndex: number;
    overscan: number;
    count: number;
  }) => {
    const start = Math.max(range.startIndex - range.overscan, 0);
    const end = Math.min(range.endIndex + range.overscan, range.count - 1);
    return Array.from({ length: Math.max(0, end - start + 1) }, (_, index) => start + index);
  },
  useVirtualizer: (options: { count: number }) => useVirtualizerMock(options),
}));

import { OpenCodeDefaultMaterializationContext } from '@renderer/components/team/dialogs/openCodeDefaultMaterialization';
import {
  OpenCodeSourceDirectoryContext,
  OpenCodeSourceDirectoryProvider,
  useOpenCodeSourceDirectory,
} from '@renderer/components/team/dialogs/OpenCodeSourceDirectoryProvider';
import { TeamModelSelector } from '@renderer/components/team/dialogs/TeamModelSelector';
import { LeadModelRow } from '@renderer/components/team/members/LeadModelRow';
import {
  getCliProviderStatusScopeKey,
  MULTIMODEL_PROVIDER_IDS,
} from '@renderer/store/slices/cliInstallerSlice';
import { invalidateContextScopedRequestEpoch } from '@renderer/store/utils/contextScopedRequestEpoch';

/** Renders inside the Create/Launch roster, where OpenCode Default names its route. */
const inMaterializingRoster = (element: React.ReactElement): React.ReactElement =>
  React.createElement(
    OpenCodeDefaultMaterializationContext.Provider,
    { value: { inheritsLeadModel: false } },
    element
  );

describe('TeamModelSelector disabled Codex models', () => {
  it('restores the saved native profile when the mounted lead picker reopens', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.cliStatus = { flavor: 'agent_teams_orchestrator', providers: [] };
    storeState.openCodeRuntimeStatus = {
      installed: true,
      state: 'ready',
      source: 'path',
      version: '1.17.18',
      binaryPath: '/TEST/opencode',
    };
    const receipt: GatewayMemberBindingDto = {
      teamName: 'TEST-profile-reopen',
      memberName: 'team-lead',
      profileId: 'gettok',
      profileDisplayName: 'GetTok',
      gatewayUsageRef: 'saved-gettok-ref',
      boundAt: '2026-12-13T00:00:00Z',
      credentialStatus: 'ready',
      managedModelRoute: 'gateway-team-lead/fixture-model',
      managed: {
        kind: 'gettok',
        accountId: '1',
        grantId: 'grant-1',
        bindingId: 'binding-1',
        keyId: '100',
        revision: 1,
        runtimeId: 'opencode',
        modelId: 'fixture-model',
        groupId: '20',
        subscriptionId: '100',
      },
    };
    nativeSnapshot = {
      sequence: 1,
      phase: 'connected',
      accountId: '1',
      status: null,
      refreshing: false,
      stale: false,
      message: null,
      models: [
        { groupId: '10', groupName: 'Economy' },
        { groupId: '20', groupName: 'Standard' },
      ].map((profile) => ({
        ...profile,
        id: 'fixture-model',
        displayName: 'Fixture',
        subscriptionId: '100',
        runtimeId: 'opencode',
        available: true,
        reason: null,
      })),
    };
    const ensureRecipient = vi.fn();
    const unbind = vi.fn();
    const onRuntimeSelectionChange = vi.fn();
    const onModelChange = vi.fn();
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        gatewayProvider: {
          nativeGetTok: { ensureRecipient },
          unbindGatewayMember: unbind,
        },
      },
    });
    let rejectPortal!: () => void;
    nativeOpenPortal.mockImplementationOnce(
      () =>
        new Promise<undefined>((_resolve, reject) => {
          rejectPortal = () => reject(new Error('TEST delayed portal failure'));
        })
    );
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const render = () =>
      root.render(
        React.createElement(LeadModelRow, {
          providerId: 'opencode',
          model: receipt.managedModelRoute!,
          limitContext: false,
          syncModelsWithTeammates: false,
          providerReadyById: { opencode: true },
          onProviderChange: vi.fn(),
          onRuntimeSelectionChange,
          onModelChange,
          onEffortChange: vi.fn(),
          onLimitContextChange: vi.fn(),
          onSyncModelsWithTeammatesChange: vi.fn(),
          gatewayBindings: {
            teamName: receipt.teamName,
            bindings: [receipt],
            boundMemberNames: new Set(['team-lead']),
            pending: false,
            error: null,
            refresh: vi.fn(async () => [receipt]),
          },
        })
      );
    await act(async () => render());
    const trigger = host.querySelector<HTMLButtonElement>('button[aria-label*="provider,"]')!;
    expect(trigger).not.toBeNull();
    await act(async () => trigger.click());
    const pane = host.querySelector('[aria-label="Agent Teams AI subscription models"]');
    const subscription = host.querySelector('[data-testid="gettok-subscription-card"]');
    const activeGroup = () =>
      host.querySelector('[data-testid="gettok-model-option"]')?.getAttribute('data-group-id');
    expect(activeGroup()).toBe('20');
    await act(async () => {
      host
        .querySelector<HTMLButtonElement>(
          '[data-testid="gettok-profile-option"][data-group-id="10"]'
        )!
        .click();
    });
    expect(activeGroup()).toBe('10');
    nativeSnapshot = {
      ...nativeSnapshot,
      models: nativeSnapshot.models.map((model) => ({ ...model })),
    };
    await act(async () => render());
    expect(activeGroup()).toBe('10');
    const expectedReceipt = structuredClone(receipt);
    const refresh = createDeferred<undefined>();
    nativeConnectionRefresh.mockReturnValueOnce(refresh.promise);
    const refreshButton = subscription!.querySelector<HTMLButtonElement>(
      'button[aria-label="Refresh Agent Teams AI subscription"]'
    )!;
    await act(async () => refreshButton.click());
    expect(nativeConnectionRefresh).toHaveBeenCalledOnce();
    expect(host.textContent).toContain(
      'Preparing Agent Teams AI subscription for this participant'
    );
    expect(activeGroup()).toBe('10');
    expect(receipt).toEqual(expectedReceipt);
    await act(async () => refresh.resolve(undefined));
    expect(host.textContent).not.toContain(
      'Preparing Agent Teams AI subscription for this participant'
    );
    expect(nativeConnectionRefresh).toHaveBeenCalledOnce();
    expect(activeGroup()).toBe('10');
    expect(receipt).toEqual(expectedReceipt);
    await act(async () => {
      Array.from(subscription!.querySelectorAll('button'))
        .find((button) => button.textContent === 'Manage subscription')!
        .click();
    });
    expect(nativeOpenPortal).toHaveBeenCalledOnce();
    await act(async () => trigger.click());
    expect(pane?.closest('[hidden]')).not.toBeNull();
    await act(async () => rejectPortal());
    await act(async () => trigger.click());
    expect(host.querySelector('[aria-label="Agent Teams AI subscription models"]')).toBe(pane);
    expect(host.querySelector('[data-testid="gettok-subscription-card"]')).toBe(subscription);
    expect(pane?.closest('[hidden]')).toBeNull();
    expect(subscription?.textContent).toContain(
      'Could not complete the Agent Teams AI subscription action.'
    );
    expect(ensureRecipient).not.toHaveBeenCalled();
    expect(unbind).not.toHaveBeenCalled();
    expect(onRuntimeSelectionChange).not.toHaveBeenCalled();
    expect(onModelChange).not.toHaveBeenCalled();
    expect(activeGroup()).toBe('20');
  });

  it('defers display-only OpenCode discovery until the original lead model picker opens', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.useFakeTimers();
    storeState.cliStatus = { flavor: 'agent_teams_orchestrator', providers: [] };
    storeState.openCodeRuntimeStatus = {
      installed: true,
      state: 'ready',
      source: 'path',
      version: '1.17.18',
      binaryPath: '/TEST/opencode',
    };
    const loadModels = vi.fn(async (input: RuntimeProviderManagementLoadModelsInput) =>
      providerModelsResponse(input.providerId, [input.providerId + '/TEST-model'])
    );
    installLoadModelsApi(loadModels);
    const loadProviderDirectory = vi.fn(async () => ({
      schemaVersion: 1,
      runtimeId: 'opencode',
      directory: {
        runtimeId: 'opencode',
        entries: [],
        totalCount: 0,
        returnedCount: 0,
        filter: 'all',
        query: null,
        limit: 100,
        cursor: null,
        nextCursor: null,
        diagnostics: [],
        fetchedAt: new Date().toISOString(),
      },
    }));
    Object.assign(window.electronAPI!.runtimeProviderManagement, { loadProviderDirectory });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(OpenCodeSourceDirectoryProvider, {
          enabled: true,
          deferDiscovery: true,
          projectPath: '/TEST/original-project',
          children: React.createElement(LeadModelRow, {
            providerId: 'opencode',
            model: 'test-local/TEST-model',
            limitContext: false,
            projectPath: '/TEST/original-project',
            syncModelsWithTeammates: false,
            onProviderChange: vi.fn(),
            onModelChange: vi.fn(),
            onEffortChange: vi.fn(),
            onLimitContextChange: vi.fn(),
            onSyncModelsWithTeammatesChange: vi.fn(),
          }),
        })
      );
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(loadProviderDirectory).not.toHaveBeenCalled();
    expect(host.querySelector('[data-testid="team-model-selector-refresh-providers"]')).toBeNull();
    const picker = host.querySelector<HTMLButtonElement>(
      'button[aria-label="OpenCode provider, TEST-model"]'
    );
    expect(picker).not.toBeNull();
    await act(async () => {
      picker!.click();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(
      host.querySelector('[data-testid="team-model-selector-refresh-providers"]')
    ).not.toBeNull();
    expect(loadProviderDirectory).toHaveBeenCalledExactlyOnceWith({
      runtimeId: 'opencode',
      summary: true,
      projectPath: '/TEST/original-project',
      query: null,
      filter: 'all',
      limit: 100,
      cursor: null,
      refresh: false,
    });
    await act(async () => {
      picker!.click();
    });
    // Keep the opened editor mounted for pending GetTok receipts, but hidden on collapse.
    const collapsedRefresh = host.querySelector(
      '[data-testid="team-model-selector-refresh-providers"]'
    );
    expect(collapsedRefresh).not.toBeNull();
    expect(collapsedRefresh?.closest('[hidden]')).not.toBeNull();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(loadProviderDirectory).toHaveBeenCalledTimes(1);
  });

  it('binds deferred discovery refresh to the current project and owner epoch and ignores late old replies', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.useFakeTimers();
    storeState.openCodeRuntimeStatus = {
      installed: true,
      state: 'ready',
      source: 'path',
      version: '1.17.18',
      binaryPath: '/TEST/opencode',
    };
    installLoadModelsApi(async (input) => providerModelsResponse(input.providerId));
    const first = createDeferred<unknown>();
    const second = createDeferred<unknown>();
    const loadProviderDirectory = vi
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise)
      .mockResolvedValue({
        schemaVersion: 1,
        runtimeId: 'opencode',
        directory: {
          runtimeId: 'opencode',
          entries: [],
          totalCount: 0,
          returnedCount: 0,
          filter: 'all',
          query: null,
          limit: 100,
          cursor: null,
          nextCursor: null,
          diagnostics: [],
          fetchedAt: new Date().toISOString(),
        },
      });
    Object.assign(window.electronAPI!.runtimeProviderManagement, { loadProviderDirectory });
    let observed!: NonNullable<ReturnType<typeof useOpenCodeSourceDirectory>>;
    const Observe = ({ path }: { path: string }) => {
      const directory = useOpenCodeSourceDirectory(path);
      if (directory) observed = directory;
      return null;
    };
    const root = createRoot(document.createElement('div'));
    const render = (path: string, enabled = true) =>
      root.render(
        React.createElement(OpenCodeSourceDirectoryProvider, {
          enabled,
          deferDiscovery: true,
          projectPath: path,
          children: React.createElement(Observe, { path }),
        })
      );
    await act(async () => {
      render('/TEST/project-A');
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(loadProviderDirectory).not.toHaveBeenCalled();
    const oldProject = observed;
    await act(async () => {
      observed.refresh();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(loadProviderDirectory).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        projectPath: '/TEST/project-A',
        summary: true,
        refresh: true,
      })
    );
    await act(async () => {
      render('/TEST/project-B');
    });
    await act(async () => {
      oldProject.refresh();
      oldProject.retainDiscovery?.()();
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(loadProviderDirectory).toHaveBeenCalledTimes(1);
    await act(async () => {
      observed.refresh();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(loadProviderDirectory).toHaveBeenLastCalledWith(
      expect.objectContaining({
        projectPath: '/TEST/project-B',
        summary: true,
        refresh: true,
      })
    );
    const oldOwner = observed;
    await act(async () => {
      invalidateContextScopedRequestEpoch();
    });
    await act(async () => {
      oldOwner.refresh();
      oldOwner.retainDiscovery?.()();
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(loadProviderDirectory).toHaveBeenCalledTimes(2);
    const oldFailure = {
      schemaVersion: 1,
      runtimeId: 'opencode',
      error: { code: 'runtime-unhealthy', message: 'TEST old owner reply', recoverable: true },
    };
    await resolveDeferred(first, oldFailure);
    await resolveDeferred(second, oldFailure);
    expect(observed.error).toBeNull();
    await act(async () => {
      observed.refresh();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(loadProviderDirectory).toHaveBeenCalledTimes(3);
    expect(observed.loaded).toBe(true);
    expect(observed.error).toBeNull();
    await act(async () => {
      render('/TEST/project-B', false);
    });
    await act(async () => {
      render('/TEST/project-B');
    });
    await act(async () => {
      render('/TEST/project-A');
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
    });
    expect(loadProviderDirectory).toHaveBeenCalledTimes(3);
  });

  it.each(['multimodel-disabled', 'provider-disabled', 'selection-locked'] as const)(
    'keeps GetTok inspectable but prevents enrollment when %s',
    async (gate) => {
      vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
      storeState.appConfig.general.multimodelEnabled = gate !== 'multimodel-disabled';
      const ensureRecipient = vi.fn();
      const onRuntimeSelectionChange = vi.fn();
      const snapshot: GetTokSnapshot = {
        sequence: 1,
        phase: 'connected',
        status: null,
        refreshing: false,
        stale: false,
        message: null,
        models: [
          {
            id: 'native-only',
            displayName: 'Native fixture',
            groupId: '1',
            subscriptionId: '10',
            runtimeId: 'opencode',
            available: true,
            reason: null,
          },
        ],
      };
      nativeSnapshot = snapshot;
      Object.defineProperty(window, 'electronAPI', {
        configurable: true,
        value: {
          gatewayProvider: {
            nativeGetTok: {
              getSnapshot: async () => snapshot,
              onChanged: () => () => undefined,
              ensureRecipient,
            },
          },
        },
      });
      const host = document.createElement('div');
      document.body.appendChild(host);
      const root = createRoot(host);
      try {
        await act(async () => {
          root.render(
            React.createElement(TeamModelSelector, {
              providerId: 'anthropic',
              value: '',
              onProviderChange: vi.fn(),
              onValueChange: vi.fn(),
              onRuntimeSelectionChange,
              initiallyInspectGetTok: true,
              selectionDisabledReason:
                gate === 'selection-locked' ? 'This participant is synced with the lead' : null,
              providerReadyById: { opencode: true },
              providerDisabledReasonById:
                gate === 'provider-disabled'
                  ? { opencode: 'This participant cannot use OpenCode' }
                  : undefined,
              getTokRecipient: {
                memberName: 'team-lead',
                bindings: {
                  teamName: 'alpha',
                  bindings: [],
                  boundMemberNames: new Set<string>(),
                  pending: false,
                  error: null,
                  refresh: async () => undefined,
                },
              },
            })
          );
          await Promise.resolve();
        });
        const option = host.querySelector<HTMLButtonElement>('[data-testid="gettok-model-option"]');
        expect(option).not.toBeNull();
        expect(option?.disabled).toBe(true);
        await act(async () => option?.click());
        expect(ensureRecipient).not.toHaveBeenCalled();
        expect(onRuntimeSelectionChange).not.toHaveBeenCalled();
        expect(
          host.querySelector('[aria-label="Agent Teams AI subscription models"]')
        ).not.toBeNull();
      } finally {
        storeState.appConfig.general.multimodelEnabled = true;
        await act(async () => root.unmount());
      }
    }
  );
  it.each(['pending', 'failed'] as const)(
    'shows a recoverable %s funding guard while the ordinary model pane stays open',
    async (state) => {
      vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
      storeState.cliStatus = {
        flavor: 'agent_teams_orchestrator',
        providers: [
          {
            providerId: 'anthropic',
            authenticated: true,
            supported: true,
            verificationState: 'verified',
            statusCheckOutcome: 'authoritative',
            models: ['sonnet'],
            capabilities: { teamLaunch: true, oneShot: true },
          },
        ],
      };
      const host = document.createElement('div');
      document.body.appendChild(host);
      const root = createRoot(host);
      const onValueChange = vi.fn();
      let pending = state === 'pending';
      let error = state === 'failed' ? 'Fixture funding read failed' : null;
      const refresh = vi.fn(async () => {
        pending = false;
        error = null;
        render();
      });
      const render = (): void => {
        root.render(
          React.createElement(TeamModelSelector, {
            providerId: 'anthropic',
            value: '',
            onProviderChange: vi.fn(),
            onValueChange,
            getTokRecipient: {
              memberName: 'alice',
              bindings: {
                teamName: 'alpha',
                bindings: [],
                boundMemberNames: new Set<string>(),
                pending,
                error,
                refresh,
              },
            },
          })
        );
      };
      await act(async () => render());
      const option = (): HTMLButtonElement | null =>
        host.querySelector(
          '[data-testid="team-model-selector-model-option"][data-model-id="sonnet"]'
        );
      expect(option()).not.toBeNull();
      expect(option()?.disabled).toBe(false);
      await act(async () => option()?.click());
      expect(onValueChange).not.toHaveBeenCalled();
      expect(host.querySelector('[aria-label="Agent Teams AI subscription models"]')).toBeNull();
      expect(host.querySelector('[role="alert"]')?.textContent).toContain(
        'funding must be checked'
      );
      const retry = Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find(
        (button) => button.textContent === 'Refresh participant funding'
      );
      expect(retry).toBeDefined();
      await act(async () => retry?.click());
      expect(refresh).toHaveBeenCalledOnce();
      expect(host.querySelector('[role="alert"]')).toBeNull();
      expect(host.querySelector('[aria-label="Agent Teams AI subscription models"]')).toBeNull();
      await act(async () => option()?.click());
      expect(onValueChange).toHaveBeenCalledExactlyOnceWith('sonnet');
    }
  );
  it('invalidates the selected Create Team preflight before opening provider Settings', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.cliStatus = {
      flavor: 'agent_teams_orchestrator',
      providers: [
        {
          providerId: 'anthropic',
          authenticated: true,
          supported: true,
          verificationState: 'verified',
          statusCheckOutcome: 'authoritative',
          models: ['sonnet'],
          capabilities: { teamLaunch: true, oneShot: true },
        },
      ],
    };
    const onManageProviders = vi.fn();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'anthropic',
          onProviderChange: () => undefined,
          value: '',
          onValueChange: () => undefined,
          onManageProviders,
        })
      );
      await Promise.resolve();
    });
    const manage = host.querySelector<HTMLButtonElement>(
      '[data-testid="team-model-selector-manage-providers"]'
    );
    expect(manage).not.toBeNull();
    await act(async () => manage?.click());
    expect(onManageProviders).toHaveBeenCalledExactlyOnceWith('anthropic');
    expect(storeState.openSettingsTab).toHaveBeenCalledExactlyOnceWith('providers');
    await act(async () => root.unmount());
  });

  it('refreshes every provider and the selected project without editing the selected model', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.cliStatus = {
      flavor: 'agent_teams_orchestrator',
      providers: [
        {
          providerId: 'anthropic',
          authenticated: true,
          supported: true,
          verificationState: 'verified',
          statusCheckOutcome: 'authoritative',
          models: ['sonnet'],
          capabilities: { teamLaunch: true, oneShot: true },
        },
      ],
    };
    const projectPath = '/tmp/provider-refresh-project';
    const metadataRead = createDeferred<void>();
    storeState.fetchCliStatus.mockReturnValueOnce(metadataRead.promise);
    storeState.fetchCliProviderStatus.mockResolvedValue(true);
    const onProviderChange = vi.fn();
    const onValueChange = vi.fn();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'anthropic',
          onProviderChange,
          value: '',
          onValueChange,
          projectPath,
        })
      );
      await Promise.resolve();
    });
    const refresh = host.querySelector<HTMLButtonElement>(
      '[data-testid="team-model-selector-refresh-providers"]'
    );
    expect(refresh).not.toBeNull();
    expect(refresh?.getAttribute('aria-label')).toBe('Refresh');
    await act(async () => {
      refresh?.click();
      await Promise.resolve();
    });
    expect(storeState.invalidateCliStatus).toHaveBeenCalledTimes(1);
    expect(storeState.fetchCliStatus).toHaveBeenCalledTimes(1);
    expect(storeState.invalidateOpenCodeRuntimeStatus).toHaveBeenCalledTimes(1);
    expect(storeState.invalidateCodexRuntimeStatus).toHaveBeenCalledTimes(1);
    expect(storeState.fetchOpenCodeRuntimeStatus).toHaveBeenCalledTimes(1);
    expect(storeState.fetchCodexRuntimeStatus).toHaveBeenCalledTimes(1);
    expect(refresh?.disabled).toBe(true);
    await act(async () => refresh?.click());
    expect(storeState.invalidateCliStatus).toHaveBeenCalledTimes(1);
    expect(
      storeState.fetchCliProviderStatus.mock.calls.filter(
        ([, options]) => options?.checkReason === 'manual_refresh'
      )
    ).toHaveLength(0);

    await resolveDeferred(metadataRead, undefined);
    await vi.waitFor(() => expect(refresh?.disabled).toBe(false));
    expect(
      storeState.fetchCliProviderStatus.mock.calls.filter(
        ([, options]) => options?.checkReason === 'manual_refresh'
      )
    ).toEqual([
      ...MULTIMODEL_PROVIDER_IDS.map((id) => [id, { checkReason: 'manual_refresh' }]),
      ['opencode', { checkReason: 'manual_refresh', projectPath }],
      ['anthropic', { checkReason: 'manual_refresh', projectPath }],
    ]);
    expect(onProviderChange).not.toHaveBeenCalled();
    expect(onValueChange).not.toHaveBeenCalled();
    await act(async () => root.unmount());
  });

  it('keeps checking Codex and CLI providers when OpenCode cache invalidation fails', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.cliStatus = { flavor: 'agent_teams_orchestrator', providers: [] };
    storeState.fetchCliProviderStatus.mockResolvedValue(true);
    storeState.invalidateOpenCodeRuntimeStatus.mockRejectedValueOnce(new Error('runtime offline'));
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'anthropic',
          onProviderChange: () => undefined,
          value: '',
          onValueChange: () => undefined,
        })
      );
      await Promise.resolve();
    });
    await act(async () => {
      host
        .querySelector<HTMLButtonElement>('[data-testid="team-model-selector-refresh-providers"]')
        ?.click();
      await Promise.resolve();
    });
    expect(storeState.invalidateOpenCodeRuntimeStatus).toHaveBeenCalledTimes(1);
    expect(storeState.invalidateCodexRuntimeStatus).toHaveBeenCalledTimes(1);
    expect(storeState.fetchCodexRuntimeStatus).toHaveBeenCalledTimes(1);
    expect(storeState.fetchCliStatus).toHaveBeenCalledTimes(1);
    expect(storeState.fetchCliProviderStatus).toHaveBeenCalledWith('codex', {
      checkReason: 'manual_refresh',
    });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Error');
    await act(async () => root.unmount());
  });

  it('keeps native CLI auth untouched instead of checking orchestrator providers', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.cliStatus = { flavor: 'claude', installed: true, providers: [] };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'anthropic',
          onProviderChange: () => undefined,
          value: '',
          onValueChange: () => undefined,
          projectPath: '/tmp/native-cli-refresh',
        })
      );
      await Promise.resolve();
    });
    await act(async () => {
      host
        .querySelector<HTMLButtonElement>('[data-testid="team-model-selector-refresh-providers"]')
        ?.click();
      await Promise.resolve();
    });
    expect(storeState.invalidateCliStatus).toHaveBeenCalledTimes(1);
    expect(storeState.fetchCliStatus).toHaveBeenCalledTimes(1);
    expect(
      storeState.fetchCliProviderStatus.mock.calls.filter(
        ([, options]) => options?.checkReason === 'manual_refresh'
      )
    ).toHaveLength(0);
    expect(host.querySelector('[role="alert"]')).toBeNull();
    await act(async () => root.unmount());
  });

  it('reports a provider that resolves to an unsuccessful status check', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.cliStatus = { flavor: 'agent_teams_orchestrator', providers: [] };
    storeState.fetchCliProviderStatus.mockResolvedValue(false);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'anthropic',
          onProviderChange: () => undefined,
          value: '',
          onValueChange: () => undefined,
        })
      );
      await Promise.resolve();
    });
    await act(async () => {
      host
        .querySelector<HTMLButtonElement>('[data-testid="team-model-selector-refresh-providers"]')
        ?.click();
      await Promise.resolve();
    });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Error');
    expect(storeState.fetchCliProviderStatus).toHaveBeenCalledWith('anthropic', {
      checkReason: 'manual_refresh',
    });
    await act(async () => root.unmount());
  });

  it('reports metadata errors even when status checks succeed', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.cliStatus = { flavor: 'agent_teams_orchestrator', providers: [] };
    storeState.fetchCliStatus.mockImplementationOnce(async () => {
      storeState.cliStatusError = 'metadata refresh failed';
    });
    storeState.fetchCliProviderStatus.mockResolvedValue(true);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'anthropic',
          onProviderChange: () => undefined,
          value: '',
          onValueChange: () => undefined,
        })
      );
      await Promise.resolve();
    });
    await act(async () => {
      host
        .querySelector<HTMLButtonElement>('[data-testid="team-model-selector-refresh-providers"]')
        ?.click();
      await Promise.resolve();
    });
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Error');
    await act(async () => root.unmount());
  });

  it('keeps the refresh control usable after a status invalidation failure', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.cliStatus = { flavor: 'agent_teams_orchestrator', providers: [] };
    storeState.invalidateCliStatus.mockRejectedValueOnce(new Error('unavailable'));
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'anthropic',
          onProviderChange: () => undefined,
          value: '',
          onValueChange: () => undefined,
        })
      );
      await Promise.resolve();
    });
    const refresh = host.querySelector<HTMLButtonElement>(
      '[data-testid="team-model-selector-refresh-providers"]'
    );
    await act(async () => {
      refresh?.click();
      await Promise.resolve();
    });
    expect(refresh?.disabled).toBe(false);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Error');
    expect(storeState.fetchCliStatus).not.toHaveBeenCalled();
    await act(async () => root.unmount());
  });

  it('keeps legacy Anthropic status global without requesting a project scope', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.cliStatus = {
      flavor: 'agent_teams_orchestrator',
      providers: [
        {
          providerId: 'anthropic',
          supported: true,
          authenticated: true,
          verificationState: 'verified',
          statusCheckOutcome: 'authoritative',
          models: ['sonnet'],
          capabilities: { teamLaunch: true, oneShot: true },
          modelCatalogRefreshState: 'ready',
          modelCatalog: {
            schemaVersion: 1,
            providerId: 'anthropic',
            source: 'static-fallback',
            status: 'degraded',
            fetchedAt: '2026-10-20T00:00:00.000Z',
            staleAt: '2099-10-20T00:00:00.000Z',
            defaultModelId: 'sonnet',
            defaultLaunchModel: 'sonnet',
            models: [{ id: 'sonnet', launchModel: 'sonnet', displayName: 'Sonnet' }],
            diagnostics: { configReadState: 'ready', appServerState: 'healthy' },
          },
        },
      ],
    };
    const onValueChange = vi.fn();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'anthropic',
          onProviderChange: () => undefined,
          value: '',
          onValueChange,
          projectPath: '/tmp/legacy-project',
        })
      );
      await Promise.resolve();
    });
    expect(
      storeState.fetchCliProviderStatus.mock.calls.filter(
        ([providerId, options]) => providerId === 'anthropic' && options?.projectPath
      )
    ).toEqual([]);
    expect(storeState.fetchCliProviderStatus).toHaveBeenCalledTimes(1);
    expect(storeState.fetchCliProviderStatus).toHaveBeenCalledWith('anthropic', {
      silent: false,
      checkReason: 'launch_preflight',
    });
    expect(
      host.querySelector('[data-testid="team-model-selector-model-option"][aria-pressed="true"]')
        ?.textContent
    ).toContain('Default');
    expect(onValueChange).not.toHaveBeenCalled();
    await act(async () => root.unmount());
  });

  it.each([null, 'global/wrong-default'])(
    'keeps the Anthropic project default unknown until its scope answers and ignores late previous-project truth when the global effective model is %s',
    async (globalDefault) => {
      vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
      const status = (model: string) => ({
        providerId: 'anthropic',
        supported: true,
        authenticated: true,
        verificationState: 'verified',
        statusCheckOutcome: 'authoritative',
        effectiveDefaultModel: model,
        models: ['sonnet'],
        capabilities: { teamLaunch: true, oneShot: true },
        modelCatalogRefreshState: 'ready',
        modelCatalog: {
          schemaVersion: 1,
          providerId: 'anthropic',
          source: 'anthropic-compatible-api',
          status: 'ready',
          fetchedAt: '2026-10-20T00:00:00.000Z',
          staleAt: '2099-10-20T00:00:00.000Z',
          defaultModelId: model,
          defaultLaunchModel: model,
          models: [{ id: model, launchModel: model, displayName: model }],
          diagnostics: { configReadState: 'ready', appServerState: 'healthy' },
        },
      });
      storeState.cliStatus = {
        flavor: 'agent_teams_orchestrator',
        providers: [{ ...status('global/wrong-default'), effectiveDefaultModel: globalDefault }],
      };
      const onValueChange = vi.fn();
      const requests = new Map<string, Deferred<void>>();
      storeState.fetchCliProviderStatus.mockImplementation(
        (_providerId, options: { projectPath?: string }) => {
          const deferred = createDeferred<void>();
          requests.set(options.projectPath ?? '', deferred);
          return deferred.promise;
        }
      );
      const host = document.createElement('div');
      document.body.appendChild(host);
      const root = createRoot(host);
      const render = (projectPath: string) =>
        root.render(
          React.createElement(TeamModelSelector, {
            providerId: 'anthropic',
            onProviderChange: () => undefined,
            value: '',
            onValueChange,
            projectPath,
          })
        );
      await act(async () => {
        render('/tmp/project-a');
        await Promise.resolve();
      });
      expect(requests.has('/tmp/project-a')).toBe(true);
      expect(host.textContent).not.toContain('global/wrong-default');
      await act(async () => {
        render('/tmp/project-b');
        await Promise.resolve();
      });
      expect(requests.has('/tmp/project-b')).toBe(true);
      storeState.cliProviderStatusByScope[
        getCliProviderStatusScopeKey('anthropic', '/tmp/project-a')
      ] = status('project-a/model');
      await resolveDeferred(requests.get('/tmp/project-a')!, undefined);
      await act(async () => {
        render('/tmp/project-b');
        await Promise.resolve();
      });
      expect(host.textContent).not.toContain('project-a/model');
      storeState.cliProviderStatusByScope[
        getCliProviderStatusScopeKey('anthropic', '/tmp/project-b')
      ] = status('project-b/model');
      await resolveDeferred(requests.get('/tmp/project-b')!, undefined);
      await act(async () => {
        render('/tmp/project-b');
        await Promise.resolve();
      });
      expect(host.textContent).toContain('Defaultproject-b/model');
      expect(host.textContent).not.toContain('project-a/model');
      expect(onValueChange).not.toHaveBeenCalled();

      const scopedFallback = status('project-b/model');
      storeState.cliProviderStatusByScope[
        getCliProviderStatusScopeKey('anthropic', '/tmp/project-b')
      ] = {
        ...scopedFallback,
        modelCatalog: {
          ...scopedFallback.modelCatalog,
          source: 'static-fallback',
          status: 'degraded',
        },
      };
      storeState.cliProviderStatusScopeRevision++;
      await act(async () => {
        render('/tmp/project-b');
        await Promise.resolve();
      });
      expect(
        storeState.fetchCliProviderStatus.mock.calls.map(([requestedProvider, options]) => [
          requestedProvider,
          options?.projectPath ?? null,
        ])
      ).toEqual([
        ['anthropic', '/tmp/project-a'],
        ['anthropic', '/tmp/project-b'],
        ['anthropic', '/tmp/project-b'],
      ]);
      expect(requests.has('')).toBe(false);
      storeState.cliProviderStatusByScope[
        getCliProviderStatusScopeKey('anthropic', '/tmp/project-b')
      ] = status('project-b/model');
      await resolveDeferred(requests.get('/tmp/project-b')!, undefined);
      await act(async () => {
        render('/tmp/project-b');
        await Promise.resolve();
      });
      expect(host.textContent).toContain('Defaultproject-b/model');
      expect(onValueChange).not.toHaveBeenCalled();
      await act(async () => root.unmount());
    }
  );

  it.each([
    ['en', 'Default - gateway/custom-default'],
    ['ru', 'По умолчанию - gateway/custom-default'],
  ])(
    'shows the confirmed default in %s without changing its empty value',
    async (locale, label) => {
      vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
      await appI18n.changeLanguage(locale);
      const onValueChange = vi.fn();
      storeState.cliStatus = {
        flavor: 'agent_teams_orchestrator',
        providers: [
          {
            providerId: 'anthropic',
            supported: true,
            authenticated: true,
            verificationState: 'verified',
            statusCheckOutcome: 'authoritative',
            effectiveDefaultModel: 'gateway/custom-default',
            models: ['gateway/custom-default', 'sonnet'],
            capabilities: { teamLaunch: true, oneShot: true },
          },
        ],
      };
      const host = document.createElement('div');
      document.body.appendChild(host);
      const root = createRoot(host);
      const render = (value: string, providerId: 'anthropic' | 'codex' = 'anthropic') =>
        root.render(
          React.createElement(TeamModelSelector, {
            providerId,
            value,
            onProviderChange: () => undefined,
            onValueChange,
          })
        );
      try {
        await act(async () => {
          render('');
          await Promise.resolve();
        });
        const defaultOption = host.querySelector<HTMLButtonElement>(
          '[data-testid="team-model-selector-model-option"][aria-pressed="true"]'
        );
        expect(defaultOption?.textContent).toContain(label.replace(' - ', ''));
        expect(
          Array.from(
            defaultOption?.querySelectorAll('[data-testid="team-model-selector-model-name"]') ?? []
          ).map((element) => element.textContent)
        ).toEqual(label.split(' - '));
        expect(defaultOption?.getAttribute('aria-label')).toContain(label);
        expect(onValueChange).not.toHaveBeenCalled();
        await act(async () => defaultOption?.click());
        expect(onValueChange).toHaveBeenLastCalledWith('');
        onValueChange.mockClear();
        await act(async () => {
          render('sonnet');
          await Promise.resolve();
        });
        expect(host.querySelector('[aria-pressed="true"]')?.textContent).toContain('Sonnet');
        expect(onValueChange).not.toHaveBeenCalled();
        await act(async () => {
          render('', 'codex');
          await Promise.resolve();
        });
        expect(host.textContent).not.toContain('gateway/custom-default');
      } finally {
        await act(async () => root.unmount());
        await appI18n.changeLanguage('en');
      }
    }
  );

  beforeEach(() => {
    vi.stubGlobal('EventSource', undefined);

    nativeSnapshot = undefined;
    nativeOpenPortal.mockReset().mockResolvedValue(undefined);
    nativeConnectionRefresh.mockReset().mockResolvedValue(undefined);
  });

  afterEach(async () => {
    await act(async () => {
      for (const root of [...mountedRoots]) {
        root.unmount();
      }
      await Promise.resolve();
    });
    if (vi.isFakeTimers()) {
      vi.clearAllTimers();
    }
    resetRuntimeProviderDirectoryCacheForTests();
    document.body.innerHTML = '';
    Reflect.deleteProperty(window, 'electronAPI');
    storeState.cliStatus = null;
    storeState.cliStatusLoading = false;
    storeState.cliStatusError = null;
    storeState.cliProviderStatusLoading = {};
    storeState.cliProviderStatusByScope = {};
    storeState.cliProviderStatusScopeRevision = 0;
    storeState.fetchCliProviderStatus.mockReset().mockResolvedValue(undefined);
    storeState.fetchCliStatus.mockReset().mockResolvedValue(undefined);
    storeState.invalidateCliStatus.mockReset().mockResolvedValue(undefined);
    storeState.invalidateOpenCodeRuntimeStatus.mockReset().mockResolvedValue(undefined);
    storeState.invalidateCodexRuntimeStatus.mockReset().mockResolvedValue(undefined);
    storeState.openSettingsTab.mockClear();
    storeState.openCodeRuntimeStatus = null;
    storeState.openCodeRuntimeStatusLoading = false;
    storeState.openCodeRuntimeError = null;
    storeState.fetchOpenCodeRuntimeStatus.mockReset().mockResolvedValue(undefined);
    storeState.codexRuntimeStatus = null;
    storeState.codexRuntimeStatusLoading = false;
    storeState.codexRuntimeError = null;
    storeState.fetchCodexRuntimeStatus.mockClear();
    storeState.installCodexRuntime.mockClear();
    codexAccountHookState.snapshot = null;
    codexAccountHookState.loading = false;
    codexAccountHookState.error = null;
    codexAccountHookState.refresh.mockClear();
    codexAccountHookState.startChatgptLogin.mockClear();
    codexAccountHookState.cancelChatgptLogin.mockClear();
    codexAccountHookState.logout.mockClear();
    useVirtualizerMock.mockClear();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('shows OpenCode source discovery while Codex is selected and clears it when loading ends', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.cliStatus = { flavor: 'agent_teams_orchestrator', providers: [] };
    storeState.cliProviderStatusLoading = { opencode: true };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const render = () =>
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'codex',
          onProviderChange: () => undefined,
          value: '',
          onValueChange: () => undefined,
        })
      );

    await act(async () => {
      render();
      await Promise.resolve();
    });
    expect(
      host.querySelector('[data-testid="team-model-selector-opencode-source-loading-skeleton"]')
    ).not.toBeNull();

    storeState.cliProviderStatusLoading = {};
    await act(async () => {
      render();
      await Promise.resolve();
    });
    expect(
      host.querySelector('[data-testid="team-model-selector-opencode-source-loading-skeleton"]')
    ).toBeNull();
    await act(async () => root.unmount());
  });

  it('settles source discovery, failures, and empty state without switching away from Codex', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.cliStatus = { flavor: 'agent_teams_orchestrator', providers: [] };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const projectPath = '/tmp/sidebar-directory-project';
    const directory = {
      enabled: true,
      projectPath,
      entries: [],
      loading: true,
      loaded: false,
      authoritativeLoaded: false,
      authoritativePending: true,
      error: null as string | null,
      refresh: vi.fn(),
    };
    const render = (state: typeof directory, providerId: 'codex' | 'opencode' = 'codex') =>
      root.render(
        React.createElement(
          OpenCodeSourceDirectoryContext.Provider,
          { value: state },
          React.createElement(TeamModelSelector, {
            providerId,
            projectPath,
            onProviderChange: () => undefined,
            onValueChange: () => undefined,
            value: '',
          })
        )
      );

    try {
      await act(async () => {
        render(directory);
        await Promise.resolve();
      });
      expect(
        host.querySelector('[data-testid="team-model-selector-opencode-source-loading-skeleton"]')
      ).not.toBeNull();

      await act(async () => {
        render({
          ...directory,
          loading: false,
          authoritativePending: false,
          error: 'Directory lookup failed',
        });
        await Promise.resolve();
      });
      expect(host.textContent).toContain('Directory lookup failed');
      expect(
        host.querySelector('[data-testid="team-model-selector-opencode-source-loading-skeleton"]')
      ).toBeNull();

      const settled = { ...directory, loading: false, authoritativePending: false, loaded: true };
      await act(async () => {
        render(settled);
        await Promise.resolve();
      });
      expect(host.textContent).toContain('No sources found.');

      await act(async () => {
        render(settled, 'opencode');
        await Promise.resolve();
      });
      expect(host.textContent).toContain('No sources found.');
    } finally {
      await act(async () => root.unmount());
    }
  });

  it('does not apply an in-flight project A directory to project B', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.cliStatus = { flavor: 'agent_teams_orchestrator', providers: [] };
    storeState.cliProviderStatusLoading = { opencode: true };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const oldProjectDirectory = {
      enabled: true,
      projectPath: '/tmp/source-project-A',
      entries: [],
      loading: true,
      loaded: false,
      authoritativeLoaded: false,
      authoritativePending: true,
      error: null,
      refresh: vi.fn(),
    };
    try {
      await act(async () => {
        root.render(
          React.createElement(
            OpenCodeSourceDirectoryContext.Provider,
            { value: oldProjectDirectory },
            React.createElement(TeamModelSelector, {
              providerId: 'codex',
              projectPath: '/tmp/source-project-B',
              onProviderChange: () => undefined,
              onValueChange: () => undefined,
              value: '',
            })
          )
        );
        await Promise.resolve();
      });
      expect(
        host.querySelector('[data-testid="team-model-selector-opencode-source-loading-skeleton"]')
      ).toBeNull();
    } finally {
      await act(async () => root.unmount());
    }
  });

  it('requests only the selected deferred Codex provider once across rerenders', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const providers = ['anthropic', 'codex', 'opencode'].map((providerId) => ({
      providerId,
      supported: false,
      authenticated: false,
      authMethod: null,
      verificationState: 'unknown',
      statusMessage: 'Provider status will refresh when needed.',
      models: [],
      capabilities: { teamLaunch: false, oneShot: false },
      modelCatalogRefreshState: 'idle',
      runtimeCapabilities: null,
      backend: null,
    }));
    storeState.cliStatus = { flavor: 'agent_teams_orchestrator', installed: true, providers };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const props = {
      providerId: 'codex' as const,
      onProviderChange: () => undefined,
      value: '',
      onValueChange: () => undefined,
    };
    await act(async () => {
      root.render(React.createElement(TeamModelSelector, props));
      await Promise.resolve();
    });
    await flushFailClosedAuthorityClocks();
    await act(async () => {
      root.render(React.createElement(TeamModelSelector, props));
      await Promise.resolve();
    });
    expect(storeState.fetchCliProviderStatus).toHaveBeenCalledTimes(1);
    expect(storeState.fetchCliProviderStatus).toHaveBeenCalledWith('codex', {
      silent: false,
      checkReason: 'launch_preflight',
    });
    expect(
      providers.every((provider) => !provider.capabilities.teamLaunch && !provider.authenticated)
    ).toBe(true);
  });

  it('shows only Default while Codex runtime models are still loading', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    Object.defineProperty(window, 'electronAPI', { value: {}, configurable: true });
    storeState.cliStatusLoading = true;
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'codex',
          onProviderChange: () => undefined,
          value: '',
          onValueChange: () => undefined,
        })
      );
      await Promise.resolve();
    });

    expect(host.textContent).toContain('Default');
    expect(host.querySelector('[data-testid="provider-activity-status-codex"]')).not.toBeNull();
    expect(host.textContent).not.toContain('5.1 Codex Mini');
    expect(host.textContent).not.toContain('5.3 Codex Spark');
    const defaultButton = Array.from(host.querySelectorAll('button')).find((button) =>
      button.textContent?.trim().startsWith('Default')
    );
    expect(defaultButton?.getAttribute('aria-label')).toContain(
      'Uses the runtime default for the selected provider.'
    );

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('shows the Codex update notice and reuses the shared update dialog', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.codexRuntimeStatus = {
      installed: true,
      binaryPath: '/usr/local/bin/codex',
      version: 'codex-cli 0.139.0',
      latestVersion: '0.144.1',
      updateAvailable: true,
      source: 'path',
      state: 'ready',
    };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'codex',
          onProviderChange: () => undefined,
          value: '',
          onValueChange: () => undefined,
        })
      );
      await Promise.resolve();
    });

    const notice = host.querySelector('[data-testid="codex-runtime-update-notice"]');
    expect(notice?.textContent).toContain('Update available');
    const noticeButton = Array.from(notice?.querySelectorAll('button') ?? []).find((button) =>
      button.textContent?.includes('Update v0.139.0 → v0.144.1')
    );

    await act(async () => {
      noticeButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });

    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    const updateButton = Array.from(dialog?.querySelectorAll('button') ?? []).find((button) =>
      button.textContent?.includes('Update v0.139.0 → v0.144.1')
    );
    await act(async () => {
      updateButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });

    expect(storeState.installCodexRuntime).toHaveBeenCalledTimes(1);
    await act(async () => root.unmount());
  });

  it('explains static fallback models even when Codex is already current', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.codexRuntimeStatus = {
      installed: true,
      binaryPath: '/usr/local/bin/codex',
      version: 'codex-cli 0.144.1',
      latestVersion: '0.144.1',
      updateAvailable: false,
      source: 'path',
      state: 'ready',
    };
    storeState.cliStatus = {
      providers: [
        {
          providerId: 'codex',
          models: ['gpt-5.6-sol'],
          modelCatalog: {
            schemaVersion: 1,
            providerId: 'codex',
            source: 'static-fallback',
            status: 'degraded',
            fetchedAt: '2026-07-10T00:00:00.000Z',
            staleAt: '2026-07-10T00:10:00.000Z',
            defaultModelId: 'gpt-5.6-sol',
            defaultLaunchModel: 'gpt-5.6-sol',
            models: [
              {
                id: 'gpt-5.6-sol',
                launchModel: 'gpt-5.6-sol',
                displayName: 'GPT-5.6-Sol',
                hidden: false,
                supportedReasoningEfforts: ['low', 'medium', 'high'],
                defaultReasoningEffort: 'low',
                inputModalities: ['text', 'image'],
                supportsPersonality: false,
                isDefault: true,
                upgrade: false,
                source: 'static-fallback',
                badgeLabel: '5.6-sol',
              },
            ],
            diagnostics: {
              configReadState: 'skipped',
              appServerState: 'degraded',
              message: 'model/list timed out',
              code: null,
            },
          },
          runtimeCapabilities: {
            modelCatalog: {
              dynamic: true,
              source: 'app-server',
            },
          },
        },
      ],
    };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'codex',
          onProviderChange: () => undefined,
          value: '',
          onValueChange: () => undefined,
        })
      );
      await Promise.resolve();
    });

    const notice = host.querySelector('[data-testid="codex-model-catalog-fallback-notice"]');
    expect(notice?.textContent).toContain('Live Codex models unavailable');
    expect(notice?.textContent).toContain('newly released models may be missing');
    expect(host.querySelector('[data-testid="codex-runtime-update-notice"]')).toBeNull();
    expect(host.textContent).toContain('5.6-Sol');

    await act(async () => root.unmount());
  });

  it('normalizes a stale disabled selection back to default', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const onValueChange = vi.fn();

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'codex',
          onProviderChange: () => undefined,
          value: 'gpt-5.1-codex-mini',
          onValueChange,
        })
      );
      await Promise.resolve();
    });

    expect(onValueChange).toHaveBeenCalledWith('');

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('does not change a saved model while an edit dialog inspects it', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const onValueChange = vi.fn();

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'codex',
          onProviderChange: () => undefined,
          value: 'gpt-5.1-codex-mini',
          onValueChange,
          preserveSelectedModel: true,
        })
      );
      await Promise.resolve();
    });

    expect(onValueChange).not.toHaveBeenCalled();

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('normalizes a stale 5.3 Codex Spark selection back to default', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const onValueChange = vi.fn();

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'codex',
          onProviderChange: () => undefined,
          value: 'gpt-5.3-codex-spark',
          onValueChange,
        })
      );
      await Promise.resolve();
    });

    expect(onValueChange).toHaveBeenCalledWith('');

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('hides recommendation badges for Anthropic and Codex model tiles', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.cliStatus = {
      providers: [
        {
          providerId: 'codex',
          models: ['gpt-5.5', 'gpt-5.4', 'gpt-5.4-mini', 'gpt-5.3-codex', 'gpt-5.2'],
          modelVerificationState: 'idle',
          modelAvailability: [],
        },
      ],
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'anthropic',
          onProviderChange: () => undefined,
          value: '',
          onValueChange: () => undefined,
        })
      );
      await Promise.resolve();
    });

    const anthropicButton = Array.from(host.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('Opus 4.6')
    );
    expect(anthropicButton).toBeDefined();
    expect(anthropicButton?.textContent).not.toContain('Recommended');

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'codex',
          onProviderChange: () => undefined,
          value: '',
          onValueChange: () => undefined,
        })
      );
      await Promise.resolve();
    });

    const codexButton = Array.from(host.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('5.2')
    );
    expect(codexButton).toBeDefined();
    expect(codexButton?.textContent).not.toContain('Recommended');

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('does not synthesize a New ribbon without release metadata', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'anthropic',
          onProviderChange: () => undefined,
          value: 'opus',
          onValueChange: () => undefined,
        })
      );
      await Promise.resolve();
    });

    const opus48Button = Array.from(host.querySelectorAll('button')).find((button) =>
      button.textContent?.trim().startsWith('Opus 4.8')
    );
    expect(opus48Button?.textContent).not.toContain('New');

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('shows a New ribbon for a model with a recent runtime release date', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const dateNowSpy = vi.spyOn(Date, 'now').mockReturnValue(Date.UTC(2026, 6, 12));
    storeState.cliStatus = {
      flavor: 'agent_teams_orchestrator',
      providers: [
        {
          providerId: 'opencode',
          supported: true,
          authenticated: true,
          detailMessage: null,
          statusMessage: null,
          capabilities: { teamLaunch: true },
          models: ['zai-coding-plan/glm-5.2', 'zai-coding-plan/glm-5.1'],
          modelCatalog: {
            schemaVersion: 1,
            providerId: 'opencode',
            source: 'app-server',
            status: 'ready',
            fetchedAt: '2026-07-12T00:00:00.000Z',
            staleAt: '2026-07-12T00:10:00.000Z',
            defaultModelId: null,
            defaultLaunchModel: null,
            models: [
              {
                id: 'zai-coding-plan/glm-5.2',
                launchModel: 'zai-coding-plan/glm-5.2',
                displayName: 'GLM-5.2',
                hidden: false,
                supportedReasoningEfforts: [],
                defaultReasoningEffort: null,
                inputModalities: ['text'],
                supportsPersonality: false,
                isDefault: false,
                upgrade: false,
                source: 'app-server',
                metadata: {
                  releaseDate: '2026-07-01',
                  opencode: {
                    providerId: 'zai-coding-plan',
                    modelId: 'glm-5.2',
                    sourceLabel: 'Z.AI Coding Plan',
                    accessKind: 'credentialed',
                    routeKind: 'connected_provider',
                    proofState: 'not_required',
                    requiresExecutionProof: false,
                    reason: null,
                  },
                },
              },
              {
                id: 'zai-coding-plan/glm-5.1',
                launchModel: 'zai-coding-plan/glm-5.1',
                displayName: 'GLM-5.1',
                hidden: false,
                supportedReasoningEfforts: [],
                defaultReasoningEffort: null,
                inputModalities: ['text'],
                supportsPersonality: false,
                isDefault: false,
                upgrade: false,
                source: 'app-server',
                metadata: {
                  releaseDate: '2026-05-01',
                  opencode: {
                    providerId: 'zai-coding-plan',
                    modelId: 'glm-5.1',
                    sourceLabel: 'Z.AI Coding Plan',
                    accessKind: 'credentialed',
                    routeKind: 'connected_provider',
                    proofState: 'not_required',
                    requiresExecutionProof: false,
                    reason: null,
                  },
                },
              },
            ],
            diagnostics: { configReadState: 'ready', appServerState: 'healthy' },
          },
        },
      ],
    };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'opencode',
          onProviderChange: () => undefined,
          value: 'zai-coding-plan/glm-5.2',
          onValueChange: () => undefined,
        })
      );
      await Promise.resolve();
    });

    const glmButton = Array.from(host.querySelectorAll('button')).find((button) =>
      button.textContent?.toLowerCase().includes('glm-5.2')
    );
    expect(glmButton).toBeDefined();
    expect(glmButton?.textContent).toContain('New');
    expect(host.textContent).toContain('glm-5.1');

    const newOnlyFilter = host.querySelector<HTMLButtonElement>('#opencode-team-model-new-only');
    expect(newOnlyFilter).not.toBeNull();
    expect(newOnlyFilter?.textContent).toContain('New');
    expect(newOnlyFilter?.textContent).toContain('1');

    await act(async () => {
      newOnlyFilter?.click();
      await Promise.resolve();
    });

    expect(newOnlyFilter?.getAttribute('aria-pressed')).toBe('true');
    expect(host.textContent).toContain('glm-5.2');
    expect(host.textContent).not.toContain('glm-5.1');

    const clearFilters = host.querySelector<HTMLButtonElement>(
      '[data-testid="team-model-selector-clear-filters"]'
    );
    expect(clearFilters).not.toBeNull();
    await act(async () => {
      clearFilters?.click();
      await Promise.resolve();
    });
    expect(host.textContent).toContain('glm-5.1');

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
    dateNowSpy.mockRestore();
  });

  it('uses the runtime-reported Codex list and clears stale unsupported selections', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.cliStatus = {
      providers: [
        {
          providerId: 'codex',
          models: ['gpt-5.4', 'gpt-5.3-codex'],
        },
      ],
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const onValueChange = vi.fn();

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'codex',
          onProviderChange: () => undefined,
          value: 'gpt-5.2-codex',
          onValueChange,
        })
      );
      await Promise.resolve();
    });

    expect(onValueChange).toHaveBeenCalledWith('');
    expect(host.textContent).toContain('5.4');
    expect(host.textContent).toContain('5.3 Codex');
    const disabledCodexButton = Array.from(host.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('5.2 Codex')
    );
    expect(disabledCodexButton).not.toBeNull();
    expect(disabledCodexButton?.getAttribute('aria-disabled')).toBe('true');

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('renders Anthropic-compatible catalog models instead of Claude fallback aliases', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const onValueChange = vi.fn();
    storeState.cliStatus = {
      providers: [
        {
          providerId: 'anthropic',
          models: [],
          authMethod: 'auth_token',
          authenticated: true,
          supported: true,
          capabilities: {
            teamLaunch: true,
            oneShot: true,
          },
          connection: {
            supportsOAuth: true,
            supportsApiKey: true,
            configurableAuthModes: ['auto', 'oauth', 'api_key'],
            configuredAuthMode: 'auto',
            apiKeyConfigured: false,
            apiKeySource: null,
            apiKeySourceLabel: null,
            compatibleEndpoint: {
              enabled: true,
              baseUrl: 'http://localhost:1234',
              tokenConfigured: true,
              tokenSource: 'stored',
              tokenSourceLabel: 'Stored in app',
            },
          },
          modelCatalog: {
            schemaVersion: 1,
            providerId: 'anthropic',
            source: 'anthropic-compatible-api',
            status: 'ready',
            fetchedAt: '2026-05-21T00:00:00.000Z',
            staleAt: '2026-05-21T00:10:00.000Z',
            defaultModelId: 'openai/gpt-oss-20b',
            defaultLaunchModel: 'openai/gpt-oss-20b',
            models: [
              {
                id: 'openai/gpt-oss-20b',
                launchModel: 'openai/gpt-oss-20b',
                displayName: 'GPT OSS 20B',
                hidden: false,
                supportedReasoningEfforts: [],
                defaultReasoningEffort: null,
                inputModalities: ['text'],
                supportsPersonality: true,
                isDefault: true,
                upgrade: false,
                source: 'anthropic-compatible-api',
                badgeLabel: 'Local',
              },
            ],
            diagnostics: {
              configReadState: 'ready',
              appServerState: 'healthy',
            },
          },
        },
      ],
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'anthropic',
          onProviderChange: () => undefined,
          value: '',
          onValueChange,
        })
      );
      await Promise.resolve();
    });

    expect(host.textContent).toContain('GPT OSS 20B');
    expect(host.textContent).not.toContain('Opus 4.7');
    expect(
      host.querySelector('[data-testid="team-model-selector-anthropic-compatible-custom-model"]')
    ).toBeNull();
    const defaultModelButton = Array.from(host.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('Default')
    );
    expect(defaultModelButton?.getAttribute('aria-label')).toContain(
      'Anthropic-compatible endpoint default model'
    );
    expect(defaultModelButton?.getAttribute('aria-label')).not.toContain('openai/gpt-oss-20b');
    const localModelButton = Array.from(host.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('GPT OSS 20B')
    );
    expect(localModelButton).toBeDefined();

    await act(async () => {
      localModelButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });

    expect(onValueChange).toHaveBeenCalledWith('openai/gpt-oss-20b');

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('renders Anthropic-compatible custom model input for degraded catalogs', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const onValueChange = vi.fn();
    storeState.cliStatus = {
      providers: [
        {
          providerId: 'anthropic',
          models: [],
          authMethod: 'auth_token',
          authenticated: true,
          supported: true,
          capabilities: {
            teamLaunch: true,
            oneShot: true,
          },
          connection: {
            supportsOAuth: true,
            supportsApiKey: true,
            configurableAuthModes: ['auto', 'oauth', 'api_key'],
            configuredAuthMode: 'auto',
            apiKeyConfigured: false,
            apiKeySource: null,
            apiKeySourceLabel: null,
            compatibleEndpoint: {
              enabled: true,
              baseUrl: 'http://localhost:1234',
              tokenConfigured: true,
              tokenSource: 'stored',
              tokenSourceLabel: 'Stored in app',
            },
          },
          modelCatalog: {
            schemaVersion: 1,
            providerId: 'anthropic',
            source: 'anthropic-compatible-api',
            status: 'degraded',
            fetchedAt: '2026-05-21T00:00:00.000Z',
            staleAt: '2026-05-21T00:10:00.000Z',
            defaultModelId: null,
            defaultLaunchModel: null,
            models: [],
            diagnostics: {
              configReadState: 'failed',
              appServerState: 'degraded',
              message: 'Local catalog unavailable',
            },
          },
        },
      ],
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'anthropic',
          onProviderChange: () => undefined,
          value: 'openai/gpt-oss-20b',
          onValueChange,
        })
      );
      await Promise.resolve();
    });

    const customInput = host.querySelector<HTMLInputElement>(
      '[data-testid="team-model-selector-anthropic-compatible-custom-model"]'
    );
    expect(customInput).toBeTruthy();
    expect(customInput?.value).toBe('openai/gpt-oss-20b');
    expect(host.textContent).toContain('Local catalog unavailable');

    await act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        'value'
      )?.set;
      setValue?.call(customInput, 'qwen/qwen3-coder');
      customInput?.dispatchEvent(new Event('input', { bubbles: true }));
      await Promise.resolve();
    });

    expect(onValueChange).toHaveBeenCalledWith('qwen/qwen3-coder');

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('hides auth-required OpenCode models and links to provider settings', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const openProviderSettings = vi.fn();
    const onValueChange = vi.fn();
    storeState.cliStatus = {
      flavor: 'agent_teams_orchestrator',
      providers: [
        {
          providerId: 'opencode',
          supported: true,
          authenticated: false,
          statusCheckOutcome: 'authoritative',
          verificationState: 'verified',
          capabilities: { teamLaunch: true, oneShot: false },
          modelCatalogRefreshState: 'ready',
          models: ['opencode/space-bunny-free', 'opencode/paid-model'],
          modelCatalog: {
            providerId: 'opencode',
            status: 'ready',
            staleAt: '2099-01-01T00:00:00.000Z',
            defaultLaunchModel: 'opencode/space-bunny-free',
            models: [
              {
                id: 'opencode/space-bunny-free',
                launchModel: 'opencode/space-bunny-free',
                metadata: {
                  free: true,
                  opencode: {
                    providerId: 'opencode',
                    routeKind: 'builtin_free',
                    accessKind: 'builtin_free',
                  },
                },
              },
              {
                id: 'opencode/paid-model',
                launchModel: 'opencode/paid-model',
                metadata: {
                  free: false,
                  opencode: {
                    providerId: 'opencode',
                    routeKind: 'catalog_provider',
                    accessKind: 'not_authenticated',
                    reason: 'Connect OpenCode Zen',
                  },
                },
              },
            ],
          },
          modelAvailability: [],
        },
      ],
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'opencode',
          onProviderChange: () => undefined,
          value: '',
          onValueChange,
          onOpenProviderSettings: openProviderSettings,
        })
      );
      await Promise.resolve();
    });

    const modelLabels = (): string[] =>
      Array.from(
        host.querySelectorAll<HTMLButtonElement>('[data-testid="team-model-selector-model-option"]')
      ).map((button) => button.textContent ?? '');
    expect(modelLabels().join(' ')).toContain('space-bunny-free');
    expect(modelLabels().join(' ')).not.toContain('paid-model');
    const authNotice = host.querySelector(
      '[data-testid="team-model-selector-opencode-auth-required"]'
    );
    expect(authNotice?.textContent).toContain(
      '1 OpenCode catalog models require an account or API key'
    );

    await act(async () => {
      Array.from(authNotice?.querySelectorAll('button') ?? [])
        .find((button) => button.textContent?.includes('Show unavailable models'))
        ?.click();
      await Promise.resolve();
    });
    expect(modelLabels().join(' ')).toContain('paid-model');
    const paidOption = Array.from(
      host.querySelectorAll<HTMLButtonElement>('[data-testid="team-model-selector-model-option"]')
    ).find((button) => button.textContent?.includes('paid-model'));
    expect(paidOption?.getAttribute('aria-disabled')).toBe('true');

    await act(async () => {
      Array.from(authNotice?.querySelectorAll('button') ?? [])
        .find((button) => button.textContent?.includes('Open OpenCode settings'))
        ?.click();
      await Promise.resolve();
    });
    expect(openProviderSettings).toHaveBeenCalledWith('opencode');

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'opencode',
          onProviderChange: () => undefined,
          value: 'opencode/paid-model',
          onValueChange,
          onOpenProviderSettings: openProviderSettings,
        })
      );
      await Promise.resolve();
    });
    await act(async () => {
      Array.from(authNotice?.querySelectorAll('button') ?? [])
        .find((button) => button.textContent?.includes('Hide unavailable models'))
        ?.click();
      await Promise.resolve();
    });
    const selectedPaidOption = Array.from(
      host.querySelectorAll<HTMLButtonElement>('[data-testid="team-model-selector-model-option"]')
    ).find((button) => button.textContent?.includes('paid-model'));
    expect(selectedPaidOption?.getAttribute('aria-pressed')).toBe('true');
    expect(selectedPaidOption?.getAttribute('aria-disabled')).toBe('true');
    expect(selectedPaidOption?.getAttribute('aria-label')).toContain('Connect OpenCode Zen');
    expect(onValueChange).not.toHaveBeenCalledWith('');
  });

  it('shows the saved retired MiniMax selection without offering other retired models', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.cliStatus = {
      flavor: 'agent_teams_orchestrator',
      providers: [
        {
          providerId: 'opencode',
          authMethod: 'api_key',
          backend: { kind: 'opencode-cli', label: 'OpenCode CLI', endpointLabel: 'opencode' },
          authenticated: true,
          supported: true,
          capabilities: { teamLaunch: true },
          models: [
            'opencode/minimax-m2.5-free',
            'opencode/minimax-m3-free',
            'openrouter/minimax/minimax-m2.7',
          ],
          modelVerificationState: 'idle',
          modelAvailability: [],
        },
      ],
    };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const onValueChange = vi.fn();
    const render = (value: string) =>
      React.createElement(TeamModelSelector, {
        providerId: 'opencode',
        onProviderChange: () => undefined,
        providerReadyById: { opencode: true },
        value,
        onValueChange,
      });

    await act(async () => {
      root.render(render('opencode/minimax-m2.5-free'));
      await Promise.resolve();
    });
    const selected = host.querySelector(
      '[data-testid="team-model-selector-model-option"][aria-pressed="true"]'
    );
    expect(selected?.textContent).toContain('minimax-m2.5-free');
    expect(selected?.getAttribute('aria-disabled')).toBe('false');
    expect(selected?.textContent).toContain('Not recommended');
    expect(host.textContent).not.toContain('minimax-m2.7');
    expect(onValueChange).not.toHaveBeenCalled();

    await act(async () => {
      root.render(render('opencode/minimax-m3-free'));
      await Promise.resolve();
    });
    expect(host.textContent).not.toContain('minimax-m2.5-free');
    expect(
      host.querySelector('[data-testid="team-model-selector-model-option"][aria-pressed="true"]')
        ?.textContent
    ).toContain('minimax-m3-free');
  });

  it('keeps recommendation badges and filters while sorting free models first', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.cliStatus = {
      flavor: 'agent_teams_orchestrator',
      providers: [
        {
          providerId: 'opencode',
          authMethod: 'api_key',
          backend: {
            kind: 'opencode-cli',
            label: 'OpenCode CLI',
            endpointLabel: 'opencode',
          },
          authenticated: true,
          supported: true,
          capabilities: {
            teamLaunch: true,
          },
          models: [
            'openrouter/openai/gpt-oss-20b:free',
            'openrouter/qwen/qwen3-coder-plus',
            'opencode/big-pickle',
            'opencode/minimax-m2.5-free',
            'opencode/minimax-m3-free',
            'openrouter/minimax/minimax-m2.7',
            'openrouter/minimax/minimax-m3.1-flash:free',
            'openrouter/openai/gpt-oss-120b:free',
            'openrouter/mistralai/codestral-2508',
            'openrouter/anthropic/claude-sonnet-4.6',
          ],
          modelVerificationState: 'idle',
          modelAvailability: [],
        },
      ],
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'opencode',
          onProviderChange: () => undefined,
          value: '',
          onValueChange: () => undefined,
        })
      );
      await Promise.resolve();
    });

    expect(host.textContent).toContain('anthropic/claude-sonnet-4.6');
    expect(host.textContent).toContain('Tested');
    expect(host.textContent).toContain('mistralai/codestral-2508');
    expect(host.textContent).toContain('Tested');
    expect(host.textContent).not.toContain('minimax-m2.5-free');
    expect(host.textContent).not.toContain('minimax-m2.7');
    expect(host.textContent).toContain('minimax-m3-free');
    expect(host.textContent).toContain('minimax-m3.1-flash:free');
    expect(host.textContent).not.toContain('Tested with limits');
    const flashOption = Array.from(
      host.querySelectorAll('[data-testid="team-model-selector-model-option"]')
    ).find((option) => option.textContent?.includes('minimax-m3.1-flash:free'));
    expect(flashOption).toBeDefined();
    expect(flashOption?.textContent).not.toContain('Tested');
    expect(flashOption?.textContent).not.toContain('Recommended');
    expect(host.textContent).toContain('openai/gpt-oss-120b:free');
    expect(host.textContent).toContain('big-pickle');
    expect(host.textContent).toContain('qwen/qwen3-coder-plus');
    expect(host.textContent).toContain('Not verified in OpenCode');
    expect(host.textContent).toContain('openai/gpt-oss-20b:free');
    expect(host.textContent).toContain('Not recommended');
    const groupLabels = Array.from(
      host.querySelectorAll('[data-testid="team-model-selector-opencode-group"] h4')
    ).map((heading) => heading.textContent ?? '');
    expect(groupLabels).toContain('OpenCode Zen');
    expect(groupLabels).toContain('OpenRouter');
    expect(host.textContent).toContain('OpenCode');
    expect(host.textContent).toContain('OpenRouter');

    const buttonTexts = Array.from(host.querySelectorAll('button')).map(
      (button) => button.textContent ?? ''
    );
    const sonnetIndex = buttonTexts.findIndex((text) =>
      text.includes('anthropic/claude-sonnet-4.6')
    );
    const testedIndex = buttonTexts.findIndex((text) => text.includes('mistralai/codestral-2508'));
    const recommendedIndex = buttonTexts.findIndex((text) => text.includes('big-pickle'));
    const currentMiniMaxIndex = buttonTexts.findIndex((text) => text.includes('minimax-m3-free'));
    const notRecommendedIndex = buttonTexts.findIndex((text) =>
      text.includes('openai/gpt-oss-20b:free')
    );
    const unavailableIndex = buttonTexts.findIndex((text) =>
      text.includes('qwen/qwen3-coder-plus')
    );
    expect(sonnetIndex).toBeGreaterThanOrEqual(0);
    expect(recommendedIndex).toBeGreaterThanOrEqual(0);
    expect(currentMiniMaxIndex).toBeGreaterThanOrEqual(0);
    expect(testedIndex).toBeGreaterThanOrEqual(0);
    expect(currentMiniMaxIndex).toBeLessThan(recommendedIndex);
    expect(testedIndex).toBeGreaterThan(recommendedIndex);
    expect(unavailableIndex).toBeGreaterThan(currentMiniMaxIndex);
    expect(notRecommendedIndex).toBeLessThan(unavailableIndex);

    expect(host.textContent).toContain('Recommended only');
    expect(host.textContent).toContain('Free only');

    const freeOnlyToggle = host.querySelector<HTMLElement>('#opencode-team-model-free-only');
    expect(freeOnlyToggle).not.toBeNull();

    await act(async () => {
      freeOnlyToggle?.click();
      await Promise.resolve();
    });

    expect(host.textContent).toContain('openai/gpt-oss-120b:free');
    expect(host.textContent).toContain('big-pickle');
    expect(host.textContent).toContain('openai/gpt-oss-20b:free');
    expect(host.textContent).not.toContain('qwen/qwen3-coder-plus');
    expect(host.textContent).not.toContain('anthropic/claude-sonnet-4.6');

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('keeps search and filters usable while an empty filtered OpenCode catalog is loading', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const loadModels = vi.fn(
      () => new Promise<RuntimeProviderManagementModelsResponse>(() => undefined)
    );
    installLoadModelsApi(loadModels, async (input) => ({
      schemaVersion: 1,
      runtimeId: 'opencode',
      scope: input.scope,
      providers: [
        {
          preset: {
            id: 'ollama',
            providerId: 'ollama',
            displayName: 'Ollama',
            defaultBaseUrl: 'http://127.0.0.1:11434',
            description: 'Test local provider',
            scannable: true,
          },
          providerId: 'ollama',
          baseUrl: 'http://127.0.0.1:11434',
          configuredModelIds: ['local-a', 'local-b', 'local-c', 'local-d'],
          defaultModelId: 'local-a',
          isDefault: false,
          state: 'available',
          liveModels: [],
          latencyMs: 1,
          message: 'Connected',
        },
      ],
    }));
    storeState.cliStatus = {
      flavor: 'agent_teams_orchestrator',
      providers: [
        {
          providerId: 'opencode',
          authMethod: 'opencode_managed',
          backend: {
            kind: 'opencode-cli',
            label: 'OpenCode CLI',
            endpointLabel: 'opencode',
          },
          authenticated: true,
          supported: true,
          capabilities: {
            teamLaunch: true,
          },
          models: ['opencode/big-pickle'],
          modelCatalog: null,
          modelCatalogRefreshState: 'idle',
          runtimeCapabilities: {
            modelCatalog: {
              dynamic: true,
              source: 'app-server',
            },
          },
          modelVerificationState: 'idle',
          modelAvailability: [],
        },
      ],
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'opencode',
          onProviderChange: () => undefined,
          value: 'opencode/big-pickle',
          onValueChange: () => undefined,
        })
      );
      await Promise.resolve();
    });

    const zenTab = host.querySelector<HTMLButtonElement>(
      '[data-testid="team-model-selector-provider-nav-opencode"]'
    );
    await act(async () => {
      zenTab?.click();
      await Promise.resolve();
    });
    expect(
      host.querySelector('[data-testid="team-model-selector-provider-nav-local-models"]')
        ?.textContent
    ).toContain('4 configured');
    const search = host.querySelector<HTMLInputElement>(
      '[data-testid="team-model-selector-model-search"]'
    );
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(
        search,
        'no-matching-local-model'
      );
      search?.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(
      host.querySelector('[data-testid="team-model-selector-opencode-loading-skeleton"]')
    ).not.toBeNull();

    expect(host.textContent).toContain('Loading OpenCode models...');
    expect(host.textContent).toContain('Checking connected providers');
    expect(host.textContent).toContain('Models will appear automatically.');
    expect(host.textContent).not.toContain('big-pickle');
    expect(host.textContent).toContain('Recommended only');
    expect(loadModels).toHaveBeenCalledWith(
      expect.objectContaining({ runtimeId: 'opencode', providerId: 'opencode' })
    );

    const pendingSearch = host.querySelector<HTMLInputElement>(
      '[data-testid="team-model-selector-model-search"]'
    );
    expect(pendingSearch).not.toBeNull();
    expect(pendingSearch?.value).toBe('no-matching-local-model');
    await act(async () => {
      host
        .querySelector<HTMLButtonElement>('[data-testid="team-model-selector-model-search-clear"]')
        ?.click();
      host
        .querySelector<HTMLButtonElement>(
          '[data-testid="team-model-selector-provider-nav-local-models"]'
        )
        ?.click();
    });
    expect(host.textContent).toContain('local-a');
    expect(
      host.querySelector('[data-testid="team-model-selector-opencode-loading-skeleton"]')
    ).toBeNull();

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('replaces anonymous OpenCode source skeletons with cached connected providers', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const loadModels = vi.fn(
      () => new Promise<RuntimeProviderManagementModelsResponse>(() => undefined)
    );
    installLoadModelsApi(loadModels);
    storeState.cliStatus = {
      flavor: 'agent_teams_orchestrator',
      providers: [
        {
          providerId: 'opencode',
          authenticated: true,
          supported: true,
          capabilities: { teamLaunch: true },
          models: ['opencode/big-pickle'],
          modelCatalog: null,
          modelCatalogRefreshState: 'idle',
          runtimeCapabilities: {
            modelCatalog: {
              dynamic: true,
              source: 'app-server',
            },
          },
          modelVerificationState: 'idle',
          modelAvailability: [],
        },
      ],
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const projectPath = '/tmp/warm-provider-directory-project';

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'opencode',
          onProviderChange: () => undefined,
          value: 'opencode/big-pickle',
          onValueChange: () => undefined,
          projectPath,
        })
      );
      await Promise.resolve();
    });

    expect(
      host.querySelector('[data-testid="team-model-selector-opencode-source-loading-skeleton"]')
    ).not.toBeNull();

    await act(async () => {
      publishRuntimeProviderDirectoryCache({
        projectPath: null,
        fetchedAt: '2026-07-20T00:00:00.000Z',
        authoritative: true,
        entries: [
          {
            providerId: 'xai',
            displayName: 'xAI',
            state: 'connected',
            connectedAuthHint: 'oauth',
            setupKind: 'connected',
            ownership: ['managed'],
            recommended: false,
            modelCount: 5,
            authMethods: ['oauth'],
            defaultModelId: 'grok-4.5',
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
          },
          {
            providerId: 'cursor-acp',
            displayName: 'Cursor',
            state: 'connected',
            connectedAuthHint: null,
            setupKind: 'connected',
            ownership: ['managed'],
            recommended: false,
            modelCount: 1,
            authMethods: [],
            defaultModelId: 'auto',
            sources: ['config-provider'],
            sourceLabel: 'OpenCode',
            providerSource: null,
            detail: null,
            actions: [],
            metadata: {
              hasKnownModels: true,
              requiresManualConfig: false,
              supportedInlineAuth: false,
              configuredAuthless: true,
            },
          },
          {
            providerId: 'project-only',
            displayName: 'Project-only provider',
            state: 'connected',
            connectedAuthHint: 'api',
            setupKind: 'connected',
            ownership: ['project'],
            recommended: false,
            modelCount: 1,
            authMethods: ['api'],
            defaultModelId: null,
            sources: ['config-provider'],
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
          },
          {
            providerId: 'google',
            displayName: 'Google',
            state: 'connected',
            connectedAuthHint: 'api',
            setupKind: 'connected',
            ownership: ['managed'],
            recommended: false,
            modelCount: 12,
            authMethods: ['api'],
            defaultModelId: null,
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
          },
        ],
      });
      await Promise.resolve();
    });

    expect(
      host.querySelector('[data-testid="team-model-selector-opencode-source-loading-skeleton"]')
    ).toBeNull();
    const cachedProvider = host.querySelector(
      '[data-testid="team-model-selector-provider-nav-xai"]'
    );
    expect(cachedProvider?.textContent).toContain('SuperGrok');
    expect(cachedProvider?.getAttribute('data-connection-status')).toBe('connected');
    const cachedCursor = host.querySelector(
      '[data-testid="team-model-selector-provider-nav-cursor-acp"]'
    );
    expect(cachedCursor?.getAttribute('data-connection-status')).toBe('connected');
    expect(
      host.querySelector('[data-testid="team-model-selector-provider-nav-project-only"]')
    ).toBeNull();
    expect(
      host.querySelector('[data-testid="team-model-selector-provider-nav-google"]')?.textContent
    ).toContain('Google Gemini API');
    expect(host.textContent).toContain('Syncing models');

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('refreshes stale passive OpenCode status while keeping local models visible without remote catalog loading', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const loadModels = vi.fn(async () => providerModelsResponse('ollama'));
    installLoadModelsApi(loadModels);
    const staleModel = 'ollama/stale-local-model';
    const provider = {
      providerId: 'opencode',
      authMethod: 'opencode_managed',
      backend: {
        kind: 'opencode-cli',
        label: 'OpenCode CLI',
        endpointLabel: 'opencode',
      },
      authenticated: true,
      supported: true,
      capabilities: {
        teamLaunch: true,
      },
      models: [staleModel],
      modelCatalogRefreshState: 'ready',
      modelCatalog: {
        schemaVersion: 1,
        providerId: 'opencode',
        source: 'app-server',
        status: 'ready',
        fetchedAt: '2026-07-20T00:00:00.000Z',
        staleAt: '2026-07-20T00:01:00.000Z',
        defaultModelId: staleModel,
        defaultLaunchModel: staleModel,
        models: [],
        diagnostics: {
          configReadState: 'ready',
          appServerState: 'healthy',
        },
      },
      modelVerificationState: 'idle',
      modelAvailability: [],
    };
    storeState.cliStatus = {
      flavor: 'agent_teams_orchestrator',
      providers: [provider],
    };
    storeState.cliProviderStatusByScope = {
      [getCliProviderStatusScopeKey('opencode', '/tmp/stale-project')]: provider,
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        inMaterializingRoster(
          React.createElement(TeamModelSelector, {
            providerId: 'opencode',
            onProviderChange: () => undefined,
            value: staleModel,
            onValueChange: () => undefined,
            projectPath: '/tmp/stale-project',
          })
        )
      );
      await Promise.resolve();
    });

    expect(loadModels).not.toHaveBeenCalled();
    expect(storeState.fetchCliProviderStatus).toHaveBeenCalledExactlyOnceWith('opencode', {
      silent: true,
      checkReason: 'launch_preflight',
      projectPath: '/tmp/stale-project',
    });
    expect(
      host.querySelector('[data-testid="team-model-selector-opencode-loading-skeleton"]')
    ).toBeNull();
    expect(host.textContent).toContain('stale-local-model');

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it.each([
    {
      sourceId: 'ollama',
      model: 'qwen',
      catalogScope: undefined,
      routeTag: 'local',
      projectPath: undefined,
    },
    {
      sourceId: 'test-local',
      model: 'TEST-model',
      catalogScope: 'TEST-captured-host',
      routeTag: 'configured',
      projectPath: undefined,
    },
    {
      sourceId: 'test-local',
      model: 'TEST-model',
      catalogScope: 'TEST-captured-project',
      routeTag: 'configured',
      projectPath: '/tmp/TEST-captured-project',
    },
  ])(
    'keeps $sourceId catalog models visible after an empty app-local overlay lookup ($catalogScope)',
    async ({ sourceId, model, catalogScope, routeTag, projectPath }) => {
      vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
      const loadModels = vi.fn(async () => {
        const response = providerModelsResponse(sourceId, [`${sourceId}/${model}`]);
        response.models!.models.forEach((entry) => {
          entry.routeKind = 'configured_local';
          entry.accessKind = 'configured_authless';
        });
        return response;
      });
      installLoadModelsApi(loadModels);
      const localModelId = `${sourceId}/${model}`;
      const provider = {
        providerId: 'opencode',
        catalogScope,
        authenticated: !catalogScope,
        supported: true,
        verificationState: catalogScope ? 'unknown' : 'verified',
        statusCheckOutcome: catalogScope ? 'model_only' : 'authoritative',
        detailMessage: null,
        statusMessage: null,
        capabilities: { teamLaunch: !catalogScope },
        models: [localModelId],
        modelCatalogRefreshState: 'ready',
        modelCatalog: {
          schemaVersion: 1,
          providerId: 'opencode',
          source: 'app-server',
          status: 'ready',
          fetchedAt: '2026-07-20T12:00:00.000Z',
          staleAt: '2099-07-20T12:10:00.000Z',
          defaultModelId: localModelId,
          defaultLaunchModel: localModelId,
          models: [
            {
              id: localModelId,
              launchModel: localModelId,
              displayName: model,
              hidden: false,
              supportedReasoningEfforts: [],
              defaultReasoningEffort: null,
              inputModalities: ['text'],
              supportsPersonality: false,
              isDefault: true,
              upgrade: false,
              source: 'app-server',
              metadata: {
                opencode: {
                  providerId: sourceId,
                  modelId: model,
                  sourceLabel: sourceId,
                  accessKind: 'configured_authless',
                  routeKind: 'configured_local',
                  proofState: 'needs_probe',
                  requiresExecutionProof: true,
                  reason: null,
                },
              },
            },
          ],
          diagnostics: { configReadState: 'ready', appServerState: 'healthy' },
        },
        modelVerificationState: 'idle',
        modelAvailability: [],
      };
      storeState.cliStatus = {
        flavor: 'agent_teams_orchestrator',
        providers: [provider],
      };
      if (projectPath) {
        storeState.cliProviderStatusByScope = {
          [getCliProviderStatusScopeKey('opencode', projectPath)]: provider,
        };
      }

      const host = document.createElement('div');
      document.body.appendChild(host);
      const root = createRoot(host);

      await act(async () => {
        root.render(
          React.createElement(TeamModelSelector, {
            providerId: 'opencode',
            onProviderChange: () => undefined,
            value: catalogScope ? localModelId : '',
            onValueChange: () => undefined,
            projectPath,
          })
        );
        await Promise.resolve();
      });
      await flushFailClosedAuthorityClocks();

      await vi.waitFor(() => {
        expect(
          host.querySelector(
            `[data-testid="team-model-selector-model-option"][aria-label^="${model}"]`
          )
        ).not.toBeNull();
      });
      expect(
        host.querySelector(`[data-testid="team-model-selector-provider-nav-${sourceId}"]`)
      ).toBeNull();
      expect(
        host.querySelector(`[data-testid="team-model-selector-opencode-route-tag-${routeTag}"]`)
      ).not.toBeNull();
      if (catalogScope) {
        expect(loadModels).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({
            runtimeId: 'opencode',
            providerId: sourceId,
            projectPath: projectPath ?? null,
          })
        );
        expect(provider).toMatchObject({
          authenticated: false,
          statusCheckOutcome: 'model_only',
          capabilities: { teamLaunch: false },
        });
      } else expect(loadModels).not.toHaveBeenCalled();

      await act(async () => {
        root.unmount();
        await Promise.resolve();
      });
    }
  );

  it('never dispatches a remote catalog load for a custom local provider route', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const localLookup = createDeferred<RuntimeLocalProviderListResponse>();
    const loadModels = vi.fn(async () => providerModelsResponse('corp-local'));
    installLoadModelsApi(loadModels, () => localLookup.promise);
    const localModelId = 'corp-local/model';
    const provider = {
      providerId: 'opencode',
      authenticated: true,
      supported: true,
      verificationState: 'verified',
      statusCheckOutcome: 'authoritative',
      capabilities: { teamLaunch: true },
      models: [localModelId],
      modelCatalogRefreshState: 'ready',
      modelCatalog: {
        schemaVersion: 1,
        providerId: 'opencode',
        source: 'app-server',
        status: 'ready',
        fetchedAt: '2026-07-20T12:00:00.000Z',
        staleAt: '2099-07-20T12:10:00.000Z',
        defaultModelId: localModelId,
        defaultLaunchModel: localModelId,
        models: [
          {
            id: localModelId,
            launchModel: localModelId,
            displayName: 'model',
            hidden: false,
            supportedReasoningEfforts: [],
            defaultReasoningEffort: null,
            inputModalities: ['text'],
            supportsPersonality: false,
            isDefault: true,
            upgrade: false,
            source: 'app-server',
            metadata: {
              opencode: {
                providerId: 'corp-local',
                modelId: 'model',
                sourceLabel: 'Corporate Local',
                accessKind: 'configured_authless',
                routeKind: 'configured_local',
                proofState: 'needs_probe',
                requiresExecutionProof: true,
                reason: null,
              },
            },
          },
        ],
        diagnostics: { configReadState: 'ready', appServerState: 'healthy' },
      },
      modelVerificationState: 'idle',
      modelAvailability: [],
    };
    storeState.cliStatus = {
      flavor: 'agent_teams_orchestrator',
      providers: [provider],
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'opencode',
          onProviderChange: () => undefined,
          value: localModelId,
          onValueChange: () => undefined,
        })
      );
      await Promise.resolve();
    });
    expect(loadModels).not.toHaveBeenCalled();

    await resolveDeferred(localLookup, {
      schemaVersion: 1,
      runtimeId: 'opencode',
      scope: 'global',
      providers: [
        {
          preset: {
            id: 'custom',
            providerId: 'corp-local',
            displayName: 'Corporate Local',
            defaultBaseUrl: 'http://127.0.0.1:4444/v1',
            description: 'Test-only custom local provider',
            scannable: false,
          },
          providerId: 'corp-local',
          baseUrl: 'http://127.0.0.1:4444/v1',
          configuredModelIds: ['model'],
          defaultModelId: 'model',
          isDefault: true,
          state: 'available',
          liveModels: [{ id: 'model', displayName: 'model' }],
          latencyMs: 1,
          message: 'Connected',
        },
      ],
    });
    await vi.waitFor(() => expect(host.textContent).toContain('model'));

    expect(loadModels).not.toHaveBeenCalled();
    expect(host.querySelector('[data-tabs-value="opencode-local-models"]')).not.toBeNull();

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('reloads the selected provider catalog when the scoped status revision changes', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const projectPath = '/tmp/catalog-ttl-project';
    const modelId = 'deepinfra/qwen2.5:0.5b';
    const loadModels = vi.fn(async () => providerModelsResponse('deepinfra', [modelId]));
    installLoadModelsApi(loadModels);
    const provider = {
      providerId: 'opencode',
      authenticated: true,
      supported: true,
      verificationState: 'verified',
      statusCheckOutcome: 'authoritative',
      capabilities: { teamLaunch: true },
      models: [modelId],
      modelCatalogRefreshState: 'ready',
      modelCatalog: {
        schemaVersion: 1,
        providerId: 'opencode',
        source: 'app-server',
        status: 'ready',
        fetchedAt: '2026-07-20T12:00:00.000Z',
        staleAt: '2026-07-20T12:01:00.000Z',
        defaultModelId: modelId,
        defaultLaunchModel: modelId,
        models: [
          {
            id: modelId,
            launchModel: modelId,
            displayName: 'qwen2.5:0.5b',
          },
        ],
        diagnostics: {
          configReadState: 'ready',
          appServerState: 'healthy',
        },
      },
      modelVerificationState: 'idle',
      modelAvailability: [],
    };
    storeState.cliStatus = {
      flavor: 'agent_teams_orchestrator',
      providers: [provider],
    };
    storeState.cliProviderStatusByScope = {
      [getCliProviderStatusScopeKey('opencode', projectPath)]: provider,
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const render = async (): Promise<void> => {
      await act(async () => {
        root.render(
          React.createElement(TeamModelSelector, {
            providerId: 'opencode',
            onProviderChange: () => undefined,
            value: modelId,
            onValueChange: () => undefined,
            projectPath,
          })
        );
        await Promise.resolve();
      });
    };

    await render();
    await vi.waitFor(() => expect(loadModels).toHaveBeenCalledTimes(1));
    expect(loadModels).toHaveBeenLastCalledWith(
      expect.objectContaining({ providerId: 'deepinfra', projectPath })
    );
    storeState.cliProviderStatusScopeRevision += 1;
    await render();
    await vi.waitFor(() => expect(loadModels).toHaveBeenCalledTimes(2));
    expect(storeState.fetchCliProviderStatus).toHaveBeenCalledWith('opencode', {
      silent: true,
      checkReason: 'launch_preflight',
      projectPath,
    });

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('virtualizes large OpenCode model lists instead of rendering every model tile', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const models = [
      ...Array.from(
        { length: 160 },
        (_, index) => `openrouter/test/model-${String(index).padStart(3, '0')}`
      ),
      'zai/glm-next',
    ];
    storeState.cliStatus = {
      flavor: 'agent_teams_orchestrator',
      providers: [
        {
          providerId: 'opencode',
          authMethod: 'opencode_managed',
          backend: {
            kind: 'opencode-cli',
            label: 'OpenCode CLI',
            endpointLabel: 'opencode',
          },
          authenticated: true,
          supported: true,
          capabilities: {
            teamLaunch: true,
          },
          models,
          modelVerificationState: 'idle',
          modelAvailability: [],
        },
      ],
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'opencode',
          onProviderChange: () => undefined,
          value: '',
          onValueChange: () => undefined,
        })
      );
      await Promise.resolve();
    });

    const virtualizerOptions = useVirtualizerMock.mock.calls.at(-1)?.[0] as
      | {
          count: number;
          estimateSize?: (index: number) => number;
          getItemKey?: (index: number) => string | number;
          rangeExtractor?: (range: {
            startIndex: number;
            endIndex: number;
            overscan: number;
            count: number;
          }) => number[];
        }
      | undefined;
    expect(virtualizerOptions?.count).toBeGreaterThan(80);
    const headingIndexes = Array.from(
      { length: virtualizerOptions?.count ?? 0 },
      (_, index) => index
    ).filter((index) => String(virtualizerOptions?.getItemKey?.(index)).startsWith('heading:'));
    expect(headingIndexes).toHaveLength(2);
    const headingIndex = headingIndexes[0];
    expect(virtualizerOptions?.estimateSize?.(headingIndex ?? 0)).toBe(38);
    expect(virtualizerOptions?.estimateSize?.((headingIndex ?? 0) + 1)).toBe(74);
    const extractedIndexes = virtualizerOptions?.rangeExtractor?.({
      startIndex: (headingIndex ?? 0) + 4,
      endIndex: (headingIndex ?? 0) + 8,
      overscan: 2,
      count: virtualizerOptions?.count ?? 0,
    });
    expect(extractedIndexes).toEqual(expect.arrayContaining(headingIndexes));
    expect(host.textContent).toContain('OpenRouter');
    expect(host.textContent).toContain('test/model-159');
    expect(host.textContent).not.toContain('test/model-000');

    const groups = Array.from(
      host.querySelectorAll<HTMLElement>('[data-testid="team-model-selector-opencode-group"]')
    );
    const stickyHeaders = host.querySelectorAll<HTMLElement>(
      '[data-testid="team-model-selector-sticky-group-header"]'
    );
    expect(groups).toHaveLength(2);
    expect(stickyHeaders).toHaveLength(groups.length);
    for (const [index, group] of groups.entries()) {
      const start = headingIndexes[index] ?? 0;
      const end = headingIndexes[index + 1] ?? virtualizerOptions?.count ?? 0;
      expect(stickyHeaders[index]?.parentElement).toBe(group);
      expect(group.style.top).toBe(`${start * 92}px`);
      expect(group.style.height).toBe(`${(end - start) * 92}px`);
      expect(group.querySelectorAll('h4')).toHaveLength(1);
    }

    const unselectedModelCells = Array.from(
      host.querySelectorAll<HTMLElement>(
        '[data-testid="team-model-selector-model-option"][aria-pressed="false"]'
      )
    );
    expect(unselectedModelCells.length).toBeGreaterThan(1);
    expect(
      unselectedModelCells.every(
        (cell) => !cell.closest<HTMLElement>('[data-index]')?.className.includes('z-30')
      )
    ).toBe(true);
    expect(
      unselectedModelCells.every((cell) =>
        cell.className.includes(
          'bg-[color-mix(in_srgb,var(--color-surface-raised)_58%,var(--color-surface)_42%)]'
        )
      )
    ).toBe(true);
    expect(unselectedModelCells.every((cell) => cell.dataset.checkerboardTone == null)).toBe(true);

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('shows short-lived OpenCode preflight failures as unavailable model tiles', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.cliStatus = {
      flavor: 'agent_teams_orchestrator',
      providers: [
        {
          providerId: 'opencode',
          authMethod: 'opencode_managed',
          backend: {
            kind: 'opencode-cli',
            label: 'OpenCode CLI',
            endpointLabel: 'opencode',
          },
          authenticated: true,
          supported: true,
          capabilities: {
            teamLaunch: true,
          },
          models: ['openai/gpt-5.4', 'opencode/big-pickle'],
          modelVerificationState: 'idle',
          modelAvailability: [],
        },
      ],
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const onValueChange = vi.fn();

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'opencode',
          onProviderChange: () => undefined,
          value: '',
          onValueChange,
          modelUnavailableReasonByValue: {
            'openai/gpt-5.4': 'OpenCode provider authentication failed',
          },
        })
      );
      await Promise.resolve();
    });

    const unavailableButton = Array.from(host.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('GPT-5.4')
    );
    expect(unavailableButton).not.toBeNull();
    expect(unavailableButton?.getAttribute('aria-disabled')).toBe('true');
    expect(unavailableButton?.textContent).toContain('Unavailable');
    expect(unavailableButton?.getAttribute('aria-label')).toContain(
      'OpenCode provider authentication failed'
    );

    await act(async () => {
      unavailableButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });

    expect(onValueChange).not.toHaveBeenCalled();

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('localizes structured preflight reasons on unavailable model tiles', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.cliStatus = {
      flavor: 'agent_teams_orchestrator',
      providers: [
        {
          providerId: 'opencode',
          authMethod: 'opencode_managed',
          backend: { kind: 'opencode-cli', label: 'OpenCode CLI', endpointLabel: 'opencode' },
          authenticated: true,
          supported: true,
          capabilities: { teamLaunch: true },
          models: ['openai/gpt-5.4', 'opencode/big-pickle'],
          modelVerificationState: 'idle',
          modelAvailability: [],
        },
      ],
    };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    await appI18n.changeLanguage('ru');

    try {
      await act(async () => {
        root.render(
          React.createElement(TeamModelSelector, {
            providerId: 'opencode',
            onProviderChange: () => undefined,
            value: '',
            onValueChange: vi.fn(),
            modelUnavailableReasonByValue: {
              'openai/gpt-5.4':
                'OpenCode refused this free model request. Pick a paid model or another provider, or try again later',
            },
          })
        );
        await Promise.resolve();
      });

      const tile = Array.from(host.querySelectorAll('button')).find((button) =>
        button.textContent?.includes('GPT-5.4')
      );
      expect(tile?.getAttribute('aria-label')).toContain(
        'OpenCode отклонил запрос к бесплатной модели'
      );
      expect(tile?.getAttribute('aria-label')).not.toContain('OpenCode refused');
    } finally {
      await act(async () => {
        root.unmount();
        await Promise.resolve();
      });
      await appI18n.changeLanguage('en');
    }
  });

  it('shows short-lived OpenCode preflight notes as selectable advisory tiles', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.useFakeTimers();
    storeState.cliStatus = {
      flavor: 'agent_teams_orchestrator',
      providers: [
        {
          providerId: 'opencode',
          authMethod: 'opencode_managed',
          backend: {
            kind: 'opencode-cli',
            label: 'OpenCode CLI',
            endpointLabel: 'opencode',
          },
          authenticated: true,
          supported: true,
          verificationState: 'verified',
          statusCheckOutcome: 'authoritative',
          capabilities: {
            teamLaunch: true,
          },
          models: ['openai/gpt-5.4', 'opencode/big-pickle'],
          modelCatalogRefreshState: 'ready',
          modelCatalog: {
            schemaVersion: 1,
            providerId: 'opencode',
            source: 'app-server',
            status: 'ready',
            fetchedAt: '2026-08-01T00:00:00.000Z',
            staleAt: '2099-08-01T00:00:00.000Z',
            defaultModelId: null,
            defaultLaunchModel: null,
            models: [
              {
                id: 'openai/gpt-5.4',
                launchModel: 'openai/gpt-5.4',
                displayName: 'GPT-5.4',
              },
              {
                id: 'opencode/big-pickle',
                launchModel: 'opencode/big-pickle',
                displayName: 'big-pickle',
              },
            ],
          },
          modelVerificationState: 'idle',
          modelAvailability: [],
        },
      ],
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const onValueChange = vi.fn();

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'opencode',
          onProviderChange: () => undefined,
          value: '',
          onValueChange,
          modelAdvisoryReasonByValue: {
            'opencode/big-pickle': 'big-pickle - ping not confirmed',
          },
        })
      );
      await Promise.resolve();
    });
    await hydrateFailClosedAuthorityClocks();

    const issueButton = Array.from(host.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('big-pickle')
    );
    expect(issueButton).not.toBeNull();
    expect(issueButton?.getAttribute('aria-disabled')).toBe('false');
    expect(issueButton?.textContent).toContain('Ping not confirmed');
    expect(issueButton?.className).toContain('bg-amber-300/5');
    expect(issueButton?.className).toContain('border-0');
    expect(issueButton?.className).not.toContain('border-red-500');
    expect(issueButton?.getAttribute('aria-label')).toContain('ping not confirmed');

    await act(async () => {
      issueButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });

    expect(onValueChange).toHaveBeenCalledWith('opencode/big-pickle');

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('dynamically disables OpenCode openai routes when OpenAI auth is invalid', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.cliStatus = {
      flavor: 'agent_teams_orchestrator',
      providers: [
        {
          providerId: 'opencode',
          authMethod: 'opencode_managed',
          backend: {
            kind: 'opencode-cli',
            label: 'OpenCode CLI',
            endpointLabel: 'opencode',
          },
          authenticated: true,
          supported: true,
          verificationState: 'verified',
          statusCheckOutcome: 'authoritative',
          capabilities: {
            teamLaunch: true,
          },
          statusMessage: 'OpenAI token invalid',
          detailMessage: 'OpenAI token refresh failed: 401',
          models: ['openai/gpt-5.4', 'opencode/big-pickle'],
          modelCatalogRefreshState: 'ready',
          modelCatalog: {
            schemaVersion: 1,
            providerId: 'opencode',
            source: 'app-server',
            status: 'ready',
            fetchedAt: '2026-08-01T00:00:00.000Z',
            staleAt: '2099-08-01T00:00:00.000Z',
            defaultModelId: null,
            defaultLaunchModel: null,
            models: [
              {
                id: 'openai/gpt-5.4',
                launchModel: 'openai/gpt-5.4',
                displayName: 'GPT-5.4',
              },
              {
                id: 'opencode/big-pickle',
                launchModel: 'opencode/big-pickle',
                displayName: 'big-pickle',
              },
            ],
          },
          availableBackends: [
            {
              id: 'openai',
              label: 'OpenAI',
              description: 'OpenAI route',
              selectable: false,
              recommended: false,
              available: false,
              state: 'authentication-required',
              statusMessage: 'Authentication required',
              detailMessage: 'Token refresh failed: 401',
            },
          ],
          modelVerificationState: 'idle',
          modelAvailability: [],
        },
      ],
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const onValueChange = vi.fn();

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'opencode',
          onProviderChange: () => undefined,
          value: '',
          onValueChange,
        })
      );
      await Promise.resolve();
    });

    const openAiButton = Array.from(host.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('GPT-5.4')
    );
    const bigPickleButton = Array.from(host.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('big-pickle')
    );

    expect(openAiButton).not.toBeNull();
    expect(openAiButton?.getAttribute('aria-disabled')).toBe('true');
    expect(openAiButton?.textContent).toContain('Unavailable');
    expect(bigPickleButton).not.toBeNull();
    await flushFailClosedAuthorityClocks();
    expect(bigPickleButton?.getAttribute('aria-disabled')).toBe('false');

    await act(async () => {
      openAiButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });

    expect(onValueChange).not.toHaveBeenCalled();

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('constrains long runtime model lists so the selector scrolls', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.cliStatus = {
      providers: [
        {
          providerId: 'codex',
          models: [
            'gpt-5.4',
            'gpt-5.4-mini',
            'gpt-5.3-codex',
            'gpt-5.3-codex-spark',
            'gpt-5.2',
            'gpt-5.1-codex',
            'gpt-5.1-codex-mini',
            'gpt-5',
            'gpt-4.1',
          ],
        },
      ],
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'codex',
          onProviderChange: () => undefined,
          value: '',
          onValueChange: () => undefined,
        })
      );
      await Promise.resolve();
    });

    const modelGrid = host.querySelector<HTMLElement>(
      '[data-testid="team-model-selector-model-grid"]'
    );

    expect(modelGrid).toBeTruthy();
    expect(modelGrid?.style.maxHeight).toBe('');
    expect(modelGrid?.style.height).toBe('');
    expect(modelGrid?.className).toContain('h-[clamp(320px,calc(100vh-300px),520px)]');
    expect(modelGrid?.className).toContain('-mx-4');
    expect(modelGrid?.className).toContain('w-[calc(100%+2rem)]');
    expect(modelGrid?.className).toContain('flex-none');
    expect(modelGrid?.className).toContain('overflow-y-auto');
    const searchInput = host.querySelector<HTMLInputElement>(
      '[data-testid="team-model-selector-model-search"]'
    );
    expect(searchInput).toBeTruthy();

    await act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        'value'
      )?.set;
      setValue?.call(searchInput, '5.3');
      searchInput?.dispatchEvent(new Event('input', { bubbles: true }));
      await Promise.resolve();
    });

    expect(host.textContent).toContain('5.3 Codex');
    expect(host.textContent).not.toContain('5.4 Mini');
    const clearSearch = host.querySelector<HTMLButtonElement>(
      '[data-testid="team-model-selector-model-search-clear"]'
    );
    expect(clearSearch).not.toBeNull();

    await act(async () => {
      clearSearch?.click();
      await Promise.resolve();
    });

    expect(host.textContent).toContain('5.4 Mini');
    expect(host.querySelector('[data-testid="team-model-selector-model-search-clear"]')).toBeNull();

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('keeps OpenCode search full-width above a responsive filter row', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.cliStatus = {
      providers: [
        {
          providerId: 'opencode',
          supported: true,
          authenticated: true,
          capabilities: { teamLaunch: true },
          models: [
            ...Array.from({ length: 9 }, (_, index) => `openrouter/test/model-${index}`),
            'opencode/big-pickle',
          ],
        },
      ],
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'opencode',
          onProviderChange: () => undefined,
          value: '',
          onValueChange: () => undefined,
        })
      );
      await Promise.resolve();
    });

    const controls = host.querySelector<HTMLElement>(
      '[data-testid="team-model-selector-model-controls"]'
    );
    expect(controls?.className).toContain('space-y-2.5');
    expect(controls?.className).not.toContain('sm:flex-row');
    const searchInput = controls?.querySelector<HTMLElement>(
      '[data-testid="team-model-selector-model-search"]'
    );
    expect(searchInput).not.toBeNull();
    expect(searchInput?.parentElement?.className).toContain('w-full');
    expect(
      controls?.querySelector('[data-testid="team-model-selector-opencode-provider-filter"]')
    ).not.toBeNull();
    const newOnlyFilter = controls?.querySelector<HTMLButtonElement>(
      '[data-testid="team-model-selector-opencode-new-only"]'
    );
    expect(newOnlyFilter).not.toBeNull();
    expect(newOnlyFilter?.disabled).toBe(true);
    expect(newOnlyFilter?.textContent).toContain('New');
    expect(newOnlyFilter?.textContent).toContain('0');

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('keeps the runtime-reported Codex model list visible during a background refresh', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.cliStatus = {
      providers: [
        {
          providerId: 'codex',
          models: ['gpt-5.4', 'gpt-5.3-codex'],
        },
      ],
    };
    storeState.cliStatusLoading = true;

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'codex',
          onProviderChange: () => undefined,
          value: '',
          onValueChange: () => undefined,
        })
      );
      await Promise.resolve();
    });

    expect(host.textContent).toContain('5.4');
    expect(host.textContent).toContain('5.3 Codex');
    expect(host.textContent).not.toContain('Explicit models load from the current runtime');
    expect(host.querySelector('[data-testid="team-model-selector-model-search"]')).toBeNull();

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('does not normalize a selected Codex model while the account snapshot is pending', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.cliStatus = {
      providers: [
        {
          providerId: 'codex',
          supported: false,
          authenticated: false,
          verificationState: 'unknown',
          statusMessage: 'Codex CLI not found',
          models: [],
          modelVerificationState: 'idle',
          modelAvailability: [],
        },
      ],
    };
    codexAccountHookState.loading = true;
    codexAccountHookState.snapshot = {
      preferredAuthMode: 'chatgpt',
      effectiveAuthMode: null,
      launchAllowed: false,
      launchIssueMessage: 'Codex CLI not found',
      launchReadinessState: 'runtime_missing',
      appServerState: 'runtime-missing',
      appServerStatusMessage: 'Codex CLI not found',
      managedAccount: null,
      apiKey: { available: false, source: null, sourceLabel: null },
      requiresOpenaiAuth: null,
      login: { status: 'idle', error: null, startedAt: null },
      rateLimits: null,
      updatedAt: '2026-07-21T10:00:00.000Z',
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const onValueChange = vi.fn();

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'codex',
          onProviderChange: () => undefined,
          value: 'gpt-5.4',
          onValueChange,
        })
      );
      await Promise.resolve();
    });

    expect(onValueChange).not.toHaveBeenCalled();
    expect(host.textContent).toContain('Explicit models load from the current runtime');

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('shows 5.2 Codex as a disabled tile when the runtime still reports it', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.cliStatus = {
      providers: [
        {
          providerId: 'codex',
          models: ['gpt-5.4', 'gpt-5.2-codex'],
          modelVerificationState: 'idle',
          modelAvailability: [],
        },
      ],
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const onValueChange = vi.fn();

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'codex',
          onProviderChange: () => undefined,
          value: '',
          onValueChange,
        })
      );
      await Promise.resolve();
    });

    const disabledButton = Array.from(host.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('5.2 Codex')
    );

    expect(disabledButton).not.toBeNull();
    expect(disabledButton?.getAttribute('aria-disabled')).toBe('true');
    expect(disabledButton?.textContent).toContain('Disabled');
    expect(disabledButton?.getAttribute('aria-label')).toContain(
      'Temporarily disabled for team agents - this model is not currently available on the Codex native runtime.'
    );

    await act(async () => {
      disabledButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });

    expect(onValueChange).not.toHaveBeenCalled();

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('keeps known disabled Codex tiles visible when the runtime omits them', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.cliStatus = {
      providers: [
        {
          providerId: 'codex',
          models: ['gpt-5.5', 'gpt-5.4', 'gpt-5.4-mini', 'gpt-5.3-codex', 'gpt-5.2'],
          modelVerificationState: 'idle',
          modelAvailability: [],
        },
      ],
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const onValueChange = vi.fn();

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'codex',
          onProviderChange: () => undefined,
          value: '',
          onValueChange,
        })
      );
      await Promise.resolve();
    });

    const disabledButtons = ['5.3 Codex Spark', '5.2 Codex', '5.1 Codex Mini'].map((label) => {
      const button = Array.from(host.querySelectorAll('button')).find((candidate) =>
        candidate.textContent?.includes(label)
      );
      expect(button, `${label} should stay visible as a disabled option`).not.toBeNull();
      expect(button?.getAttribute('aria-disabled')).toBe('true');
      expect(button?.textContent).toContain('Disabled');
      expect(button?.getAttribute('aria-label')).toContain('Temporarily disabled for team agents');
      return button;
    });

    const activeButton = Array.from(host.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('5.2')
    );
    expect(activeButton?.textContent).not.toContain('Recommended');
    expect(activeButton?.getAttribute('aria-disabled')).toBe('false');

    await act(async () => {
      disabledButtons[0]?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });

    expect(onValueChange).not.toHaveBeenCalled();

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('keeps 5.1 Codex Max selectable on the native Codex path', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.cliStatus = {
      providers: [
        {
          providerId: 'codex',
          authMethod: 'api_key',
          backend: {
            kind: 'codex-native',
            label: 'Codex native',
            endpointLabel: 'codex exec --json',
          },
          models: ['gpt-5.4', 'gpt-5.1-codex-max'],
          modelVerificationState: 'idle',
          modelAvailability: [],
        },
      ],
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const onValueChange = vi.fn();

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'codex',
          onProviderChange: () => undefined,
          value: '',
          onValueChange,
        })
      );
      await Promise.resolve();
    });

    const button = Array.from(host.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('5.1 Codex Max')
    );

    expect(button).not.toBeNull();
    expect(button?.getAttribute('aria-disabled')).toBe('false');
    expect(button?.textContent).not.toContain('Disabled');

    await act(async () => {
      button?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });

    expect(onValueChange).toHaveBeenCalledWith('gpt-5.1-codex-max');

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('disables 5.1 Codex Max when the live Codex snapshot says ChatGPT account mode', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.cliStatus = {
      providers: [
        {
          providerId: 'codex',
          authMethod: null,
          backend: null,
          models: ['gpt-5.4', 'gpt-5.1-codex-max'],
          modelVerificationState: 'idle',
          modelAvailability: [],
        },
      ],
    };
    codexAccountHookState.snapshot = {
      preferredAuthMode: 'chatgpt',
      effectiveAuthMode: 'chatgpt',
      launchAllowed: true,
      launchIssueMessage: null,
      launchReadinessState: 'ready_chatgpt',
      appServerState: 'healthy',
      appServerStatusMessage: null,
      managedAccount: {
        type: 'chatgpt',
        email: 'user@example.com',
        planType: 'pro',
      },
      apiKey: {
        available: false,
        source: null,
        sourceLabel: null,
      },
      requiresOpenaiAuth: false,
      localAccountArtifactsPresent: false,
      login: {
        status: 'idle',
        error: null,
        startedAt: null,
      },
      rateLimits: null,
      updatedAt: new Date().toISOString(),
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'codex',
          onProviderChange: () => undefined,
          value: '',
          onValueChange: () => undefined,
        })
      );
      await Promise.resolve();
    });

    expect(host.textContent).toContain('5.4');
    const disabledButton = Array.from(host.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('5.1 Codex Max')
    );
    expect(disabledButton).not.toBeNull();
    expect(disabledButton?.getAttribute('aria-disabled')).toBe('true');
    expect(disabledButton?.textContent).toContain('Disabled');
    expect(disabledButton?.getAttribute('aria-label')).toContain(
      'Temporarily disabled for team agents - this model is not currently available on the Codex native runtime.'
    );

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('keeps runtime model buttons selectable without starting automatic model probes', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.cliStatus = {
      providers: [
        {
          providerId: 'codex',
          models: ['gpt-5.4', 'gpt-5.4-mini'],
          modelVerificationState: 'idle',
          modelAvailability: [],
        },
      ],
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const onValueChange = vi.fn();

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'codex',
          onProviderChange: () => undefined,
          value: '',
          onValueChange,
        })
      );
      await Promise.resolve();
    });

    expect(storeState.fetchCliProviderStatus).not.toHaveBeenCalled();

    const gpt54Button = Array.from(host.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('5.4')
    );
    expect(gpt54Button?.getAttribute('aria-disabled')).toBe('false');

    await act(async () => {
      gpt54Button?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });

    expect(onValueChange).toHaveBeenCalledWith('gpt-5.4');

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('highlights the specific model tile when preflight found a model issue', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.cliStatus = {
      providers: [
        {
          providerId: 'codex',
          models: ['gpt-5.4', 'gpt-5.2-codex'],
          modelVerificationState: 'idle',
          modelAvailability: [],
        },
      ],
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'codex',
          onProviderChange: () => undefined,
          value: 'gpt-5.2-codex',
          onValueChange: () => undefined,
          modelIssueReasonByValue: {
            'gpt-5.2-codex': 'Not available on this Codex native runtime',
          },
        })
      );
      await Promise.resolve();
    });

    expect(host.textContent).toContain('Issue');
    const issueButton = Array.from(host.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('5.2 Codex')
    );
    expect(issueButton?.className).toContain('border-red-500/40');
    expect(issueButton?.getAttribute('aria-label')).toContain(
      'Not available on this Codex native runtime'
    );

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('keeps the curated Anthropic picker surface while showing runtime-backed labels', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.cliStatus = {
      providers: [
        {
          providerId: 'anthropic',
          models: ['opus', 'claude-opus-4-6', 'sonnet', 'haiku'],
          modelCatalog: {
            schemaVersion: 1,
            providerId: 'anthropic',
            source: 'anthropic-models-api',
            status: 'ready',
            fetchedAt: '2026-04-21T00:00:00.000Z',
            staleAt: '2026-04-21T00:10:00.000Z',
            defaultModelId: 'opus[1m]',
            defaultLaunchModel: 'opus[1m]',
            models: [
              {
                id: 'opus',
                launchModel: 'opus',
                displayName: 'Opus 4.8',
                hidden: false,
                supportedReasoningEfforts: ['low', 'medium', 'high'],
                defaultReasoningEffort: null,
                inputModalities: ['text', 'image'],
                supportsPersonality: false,
                isDefault: false,
                upgrade: false,
                source: 'anthropic-models-api',
                badgeLabel: 'Opus 4.8',
              },
              {
                id: 'opus[1m]',
                launchModel: 'opus[1m]',
                displayName: 'Opus 4.8 (1M)',
                hidden: true,
                supportedReasoningEfforts: ['low', 'medium', 'high'],
                defaultReasoningEffort: null,
                inputModalities: ['text', 'image'],
                supportsPersonality: false,
                isDefault: true,
                upgrade: false,
                source: 'anthropic-models-api',
              },
              {
                id: 'claude-opus-4-6',
                launchModel: 'claude-opus-4-6',
                displayName: 'Opus 4.6',
                hidden: false,
                supportedReasoningEfforts: ['low', 'medium', 'high'],
                defaultReasoningEffort: null,
                inputModalities: ['text', 'image'],
                supportsPersonality: false,
                isDefault: false,
                upgrade: false,
                source: 'anthropic-models-api',
                badgeLabel: 'Opus 4.6',
              },
              {
                id: 'sonnet',
                launchModel: 'sonnet',
                displayName: 'Sonnet 4.7',
                hidden: false,
                supportedReasoningEfforts: ['low', 'medium', 'high'],
                defaultReasoningEffort: null,
                inputModalities: ['text', 'image'],
                supportsPersonality: false,
                isDefault: false,
                upgrade: false,
                source: 'anthropic-models-api',
                badgeLabel: 'Sonnet 4.7',
              },
              {
                id: 'haiku',
                launchModel: 'haiku',
                displayName: 'Haiku 4.6',
                hidden: false,
                supportedReasoningEfforts: [],
                defaultReasoningEffort: null,
                inputModalities: ['text', 'image'],
                supportsPersonality: false,
                isDefault: false,
                upgrade: false,
                source: 'anthropic-models-api',
                badgeLabel: 'Haiku 4.6',
              },
            ],
            diagnostics: {
              configReadState: 'ready',
              appServerState: 'healthy',
              message: null,
              code: null,
            },
          },
          runtimeCapabilities: {
            modelCatalog: {
              dynamic: true,
              source: 'anthropic-models-api',
            },
            reasoningEffort: {
              supported: true,
              values: ['low', 'medium', 'high'],
              configPassthrough: false,
            },
          },
        },
      ],
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'anthropic',
          onProviderChange: () => undefined,
          value: '',
          onValueChange: () => undefined,
        })
      );
      await Promise.resolve();
    });

    const modelButtons = Array.from(host.querySelectorAll('button')).map(
      (button) => button.textContent?.trim() ?? ''
    );
    const hasModelButtonStartingWith = (label: string): boolean =>
      modelButtons.some((text) => text.startsWith(label));

    expect(hasModelButtonStartingWith('Default')).toBe(true);
    expect(hasModelButtonStartingWith('Opus 4.8')).toBe(true);
    expect(hasModelButtonStartingWith('Opus 4.6')).toBe(true);
    expect(hasModelButtonStartingWith('Sonnet 4.7')).toBe(true);
    expect(hasModelButtonStartingWith('Haiku 4.6')).toBe(true);
    expect(hasModelButtonStartingWith('Opus 4.8 (1M)')).toBe(false);

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('fail-closes static Anthropic catalogs before accepting live-only selections', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.useFakeTimers();
    const onValueChange = vi.fn();
    const staticAnthropicProvider = {
      providerId: 'anthropic',
      models: ['opus', 'claude-opus-4-6', 'sonnet', 'haiku'],
      modelCatalogRefreshState: 'ready',
      modelCatalog: {
        schemaVersion: 1,
        providerId: 'anthropic',
        source: 'static-fallback',
        status: 'degraded',
        fetchedAt: '2026-07-03T00:00:00.000Z',
        staleAt: '2026-07-03T00:10:00.000Z',
        defaultModelId: 'opus',
        defaultLaunchModel: 'opus',
        models: [
          {
            id: 'opus',
            launchModel: 'opus',
            displayName: 'Opus 4.8',
            hidden: false,
            supportedReasoningEfforts: ['low', 'medium', 'high'],
            defaultReasoningEffort: null,
            inputModalities: ['text', 'image'],
            supportsPersonality: false,
            isDefault: true,
            upgrade: false,
            source: 'static-fallback',
          },
        ],
        diagnostics: {
          configReadState: 'failed',
          appServerState: 'degraded',
          message: 'Using fallback Anthropic model list',
        },
      },
      runtimeCapabilities: {
        modelCatalog: {
          dynamic: true,
          source: 'anthropic-models-api',
        },
      },
    };
    const liveAnthropicProvider = {
      ...staticAnthropicProvider,
      supported: true,
      authenticated: true,
      verificationState: 'verified',
      statusCheckOutcome: 'authoritative',
      capabilities: { teamLaunch: true, oneShot: true },
      models: ['claude-fable-5', 'claude-mythos-5', 'claude-sonnet-5'],
      modelCatalogRefreshState: 'ready',
      modelCatalog: {
        ...staticAnthropicProvider.modelCatalog,
        source: 'anthropic-models-api',
        status: 'ready',
        fetchedAt: '2026-07-03T00:00:00.000Z',
        staleAt: '2099-07-03T00:10:00.000Z',
        defaultModelId: 'claude-fable-5',
        defaultLaunchModel: 'claude-fable-5',
        models: [
          {
            id: 'claude-fable-5',
            launchModel: 'claude-fable-5',
            displayName: 'Fable 5',
            hidden: false,
            supportedReasoningEfforts: ['low', 'medium', 'high'],
            defaultReasoningEffort: null,
            inputModalities: ['text', 'image'],
            supportsPersonality: false,
            isDefault: true,
            upgrade: false,
            source: 'anthropic-models-api',
          },
          {
            id: 'claude-mythos-5',
            launchModel: 'claude-mythos-5',
            displayName: 'Mythos 5',
            hidden: false,
            supportedReasoningEfforts: ['low', 'medium', 'high'],
            defaultReasoningEffort: null,
            inputModalities: ['text', 'image'],
            supportsPersonality: false,
            isDefault: false,
            upgrade: false,
            source: 'anthropic-models-api',
          },
          {
            id: 'claude-sonnet-5',
            launchModel: 'claude-sonnet-5',
            displayName: 'Sonnet 5',
            hidden: false,
            supportedReasoningEfforts: ['low', 'medium', 'high'],
            defaultReasoningEffort: null,
            inputModalities: ['text', 'image'],
            supportsPersonality: false,
            isDefault: false,
            upgrade: false,
            source: 'anthropic-models-api',
          },
        ],
        diagnostics: {
          configReadState: 'ready',
          appServerState: 'healthy',
          message: null,
        },
      },
    };
    storeState.cliStatus = {
      flavor: 'agent_teams_orchestrator',
      providers: [staticAnthropicProvider],
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'anthropic',
          onProviderChange: () => undefined,
          value: 'claude-mythos-5',
          onValueChange,
        })
      );
      await Promise.resolve();
    });
    await hydrateFailClosedAuthorityClocks();

    expect(storeState.fetchCliProviderStatus).toHaveBeenCalledWith('anthropic', {
      silent: false,
      checkReason: 'launch_preflight',
    });
    // A degraded static catalog cannot disprove an explicit selection; it is kept, never offered.
    expect(onValueChange).not.toHaveBeenCalledWith('');
    expect(host.textContent).not.toContain('Mythos 5');
    onValueChange.mockClear();

    storeState.cliStatus = {
      flavor: 'agent_teams_orchestrator',
      providers: [liveAnthropicProvider],
    };

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'anthropic',
          onProviderChange: () => undefined,
          value: 'claude-mythos-5',
          onValueChange,
        })
      );
      await Promise.resolve();
    });
    await hydrateFailClosedAuthorityClocks();
    expect(host.textContent).toContain('Fable 5');
    expect(host.textContent).toContain('Mythos 5');
    expect(host.textContent).toContain('Sonnet 5');
    expect(onValueChange).not.toHaveBeenCalledWith('');

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('opens readiness-gated OpenCode as diagnostics without selecting it', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.cliStatus = {
      flavor: 'agent_teams_orchestrator',
      installed: true,
      providers: [],
    };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const onProviderChange = vi.fn();

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'anthropic',
          onProviderChange,
          value: '',
          onValueChange: () => undefined,
          disableGeminiOption: true,
          projectPath: '/tmp/opencode-inspection-project',
        })
      );
      await Promise.resolve();
    });

    expect(host.textContent).toContain('OpenCode');
    expect(host.textContent).not.toContain('Gemini in development');

    const buttons = Array.from(host.querySelectorAll('button'));
    const openCodeButton = buttons.find((button) => button.textContent?.includes('OpenCode'));
    expect(openCodeButton).not.toBeNull();
    expect(openCodeButton?.hasAttribute('disabled')).toBe(false);
    expect(openCodeButton?.getAttribute('aria-disabled')).toBeNull();
    expect(openCodeButton?.getAttribute('aria-description')).toContain(
      'OpenCode runtime status is still loading.'
    );

    await act(async () => {
      openCodeButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });

    expect(onProviderChange).not.toHaveBeenCalled();
    await vi.waitFor(() =>
      expect(storeState.fetchCliProviderStatus).toHaveBeenCalledWith('opencode', {
        silent: true,
        checkReason: 'launch_preflight',
        projectPath: '/tmp/opencode-inspection-project',
      })
    );
    await act(async () => {
      await vi.waitFor(() => {
        const activeOpenCodeButton = Array.from(host.querySelectorAll('button')).find((button) =>
          button.textContent?.includes('OpenCode')
        );
        expect(activeOpenCodeButton?.getAttribute('data-state')).toBe('active');
      });
    });
    expect(host.textContent).not.toContain('OpenCode is not ready for team launch');
    expect(
      host
        .querySelector('[data-testid="team-model-selector-provider-status"]')
        ?.getAttribute('data-tone')
    ).toBe('info');
    expect(host.textContent).toContain('OpenCode status: checking runtime');
    expect(host.textContent).toContain(
      'The app is still checking the OpenCode runtime. Wait for provider status to finish, then try again.'
    );

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('shows an accessible spinner instead of Install while OpenCode readiness is pending', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.cliStatus = {
      providers: [
        {
          providerId: 'opencode',
          supported: false,
          authenticated: false,
          authMethod: null,
          verificationState: 'unknown',
          modelVerificationState: 'idle',
          modelCatalogRefreshState: 'idle',
          statusMessage: 'Checking...',
          models: [],
          modelAvailability: [],
          capabilities: { teamLaunch: false, oneShot: false },
          backend: null,
        },
      ],
    };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'anthropic',
          onProviderChange: () => undefined,
          value: '',
          onValueChange: () => undefined,
        })
      );
      await Promise.resolve();
    });

    const openCodeButton = Array.from(host.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('OpenCode')
    );
    const pendingStatus = openCodeButton?.querySelector(
      '[data-testid="team-model-selector-provider-nav-status-opencode"]'
    );
    const loadingAnnouncement = openCodeButton?.querySelector('[role="status"]');
    expect(loadingAnnouncement?.textContent).toBe('OpenCode status: checking runtime');
    expect(pendingStatus?.getAttribute('aria-label')).toBe('OpenCode status: checking runtime');
    expect(pendingStatus?.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
    expect(openCodeButton?.textContent).not.toContain('Install');
    expect(openCodeButton?.getAttribute('aria-description')).toBe(
      'OpenCode runtime status is still loading.'
    );

    await act(async () => {
      openCodeButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });

    expect(host.textContent).toContain('OpenCode status: checking runtime');
    expect(host.textContent).toContain(
      'The app is still checking the OpenCode runtime. Wait for provider status to finish, then try again.'
    );
    expect(host.textContent).not.toContain('runtime missing');

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'opencode',
          onProviderChange: () => undefined,
          value: '',
          onValueChange: () => undefined,
          providerReadyById: { opencode: true },
        })
      );
      await Promise.resolve();
    });

    expect(host.querySelector('[data-testid="team-model-selector-provider-status"]')).toBeNull();
    expect(
      host.querySelector('[data-testid="team-model-selector-provider-nav-opencode"]')?.textContent
    ).not.toContain('Check');

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('shows Retry, not Install, when an installed OpenCode runtime check times out', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.openCodeRuntimeStatus = {
      installed: true,
      binaryPath: '/usr/local/bin/opencode',
      source: 'path',
      state: 'failed',
      error: 'OpenCode runtime status check timed out',
    };
    storeState.openCodeRuntimeError = 'OpenCode runtime status check timed out';
    storeState.cliStatus = {
      providers: [
        {
          providerId: 'opencode',
          supported: false,
          authenticated: false,
          statusCheckOutcome: 'transient_error',
          statusCheckErrorCode: 'timeout',
          verificationState: 'error',
          statusMessage: 'OpenCode runtime status check timed out',
          capabilities: { teamLaunch: false },
          models: [],
        },
      ],
    };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'anthropic',
          onProviderChange: () => undefined,
          value: '',
          onValueChange: () => undefined,
        })
      );
      await Promise.resolve();
    });

    const openCodeButton = host.querySelector<HTMLButtonElement>(
      '[data-testid="team-model-selector-provider-nav-opencode"]'
    );
    expect(openCodeButton?.textContent).toContain('Retry');
    expect(openCodeButton?.textContent).not.toContain('Install');

    await act(async () => {
      openCodeButton?.click();
      await Promise.resolve();
    });

    expect(host.textContent).toContain('runtime temporarily unavailable');
    expect(host.textContent).not.toContain('runtime missing');
    const retryButton = host.querySelector<HTMLButtonElement>(
      '[data-testid="team-model-selector-opencode-runtime-retry"]'
    );
    expect(retryButton?.textContent).toContain('Retry');

    await act(async () => {
      retryButton?.click();
      await Promise.resolve();
    });

    expect(storeState.fetchOpenCodeRuntimeStatus).toHaveBeenCalledTimes(1);
    expect(storeState.fetchCliProviderStatus).toHaveBeenCalledWith('opencode', {
      silent: true,
      checkReason: 'launch_preflight',
      projectPath: null,
    });

    await act(async () => root.unmount());
  });

  it('does not infer a missing runtime from a cold OpenCode timeout', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.openCodeRuntimeStatus = {
      installed: false,
      source: 'missing',
      state: 'failed',
      error: 'OpenCode runtime status check timed out',
    };
    storeState.openCodeRuntimeError = 'OpenCode runtime status check timed out';
    storeState.cliStatus = {
      providers: [
        {
          providerId: 'opencode',
          supported: false,
          authenticated: false,
          statusCheckOutcome: 'transient_error',
          statusCheckErrorCode: 'timeout',
          verificationState: 'error',
          statusMessage: 'OpenCode runtime status check timed out',
          capabilities: { teamLaunch: false },
          models: [],
        },
      ],
    };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'anthropic',
          onProviderChange: () => undefined,
          value: '',
          onValueChange: () => undefined,
        })
      );
      await Promise.resolve();
    });

    const openCodeButton = host.querySelector<HTMLButtonElement>(
      '[data-testid="team-model-selector-provider-nav-opencode"]'
    );
    expect(openCodeButton?.textContent).toContain('Retry');
    expect(openCodeButton?.textContent).not.toContain('Install');

    await act(async () => {
      openCodeButton?.click();
      await Promise.resolve();
    });

    expect(host.textContent).toContain('runtime temporarily unavailable');
    expect(host.textContent).not.toContain('runtime missing');

    await act(async () => root.unmount());
  });

  it('keeps scoped cached OpenCode models selectable after a transient preflight error', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const projectPath = '/tmp/opencode-scoped-timeout';
    const globalModel = {
      id: 'openrouter/global-model',
      launchModel: 'openrouter/global-model',
      displayName: 'Global model',
      hidden: false,
      supportedReasoningEfforts: [],
      defaultReasoningEffort: null,
      inputModalities: ['text'],
      supportsPersonality: false,
      isDefault: false,
      upgrade: false,
      source: 'app-server',
    };
    const scopedModel = {
      ...globalModel,
      id: 'ollama/scoped-cached-model',
      launchModel: 'ollama/scoped-cached-model',
      displayName: 'Scoped cached model',
    };
    const globalProvider = {
      providerId: 'opencode',
      supported: true,
      authenticated: true,
      authMethod: 'opencode_managed',
      statusCheckOutcome: 'authoritative',
      verificationState: 'verified',
      modelVerificationState: 'verified',
      modelCatalogRefreshState: 'ready',
      statusMessage: 'OpenCode ready',
      models: [globalModel.launchModel],
      modelAvailability: [],
      canLoginFromUi: false,
      capabilities: { teamLaunch: true, oneShot: true },
      backend: { kind: 'opencode-cli', label: 'OpenCode CLI' },
      modelCatalog: {
        schemaVersion: 1,
        providerId: 'opencode',
        source: 'app-server',
        status: 'ready',
        fetchedAt: '2026-08-02T00:00:00.000Z',
        staleAt: '2099-08-02T00:00:00.000Z',
        defaultModelId: null,
        defaultLaunchModel: null,
        models: [globalModel],
        diagnostics: { configReadState: 'ready', appServerState: 'healthy' },
      },
    };
    const scopedProvider = {
      ...globalProvider,
      supported: false,
      authenticated: false,
      authMethod: null,
      statusCheckOutcome: 'transient_error',
      statusCheckErrorCode: 'timeout',
      verificationState: 'error',
      modelCatalogRefreshState: 'error',
      statusMessage: 'Scoped OpenCode preflight timed out',
      models: [scopedModel.launchModel],
      modelCatalog: {
        ...globalProvider.modelCatalog,
        models: [scopedModel],
      },
    };
    storeState.openCodeRuntimeStatus = {
      installed: true,
      binaryPath: '/usr/local/bin/opencode',
      source: 'path',
      state: 'ready',
    };
    storeState.cliStatus = {
      flavor: 'agent_teams_orchestrator',
      providers: [globalProvider],
    };
    storeState.cliProviderStatusByScope[getCliProviderStatusScopeKey('opencode', projectPath)] =
      scopedProvider;
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const onValueChange = vi.fn();

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'opencode',
          onProviderChange: () => undefined,
          value: '',
          onValueChange,
          projectPath,
        })
      );
      await Promise.resolve();
    });

    expect(host.textContent).toContain('scoped-cached-model');
    expect(host.textContent).not.toContain('Global model');
    expect(host.textContent).toContain('runtime temporarily unavailable');
    const cachedModelButton = Array.from(host.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('scoped-cached-model')
    );
    expect(cachedModelButton?.hasAttribute('disabled')).toBe(false);
    expect(cachedModelButton?.getAttribute('aria-disabled')).not.toBe('true');

    await act(async () => {
      cachedModelButton?.click();
      await Promise.resolve();
    });

    expect(onValueChange).toHaveBeenCalledWith('ollama/scoped-cached-model');
    await act(async () => root.unmount());
  });

  it('keeps cold cached OpenCode models selectable without authoritative readiness', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const cachedModel = {
      id: 'opencode/cold-cached-model',
      launchModel: 'opencode/cold-cached-model',
      displayName: 'Cold cached model',
      hidden: false,
      supportedReasoningEfforts: [],
      defaultReasoningEffort: null,
      inputModalities: ['text'],
      supportsPersonality: false,
      isDefault: false,
      upgrade: false,
      source: 'app-server',
    };
    storeState.cliStatus = {
      flavor: 'agent_teams_orchestrator',
      providers: [
        {
          providerId: 'opencode',
          supported: false,
          authenticated: false,
          statusCheckOutcome: 'transient_error',
          statusCheckErrorCode: 'timeout',
          verificationState: 'error',
          modelVerificationState: 'unknown',
          modelCatalogRefreshState: 'error',
          statusMessage: 'OpenCode preflight timed out',
          models: [cachedModel.launchModel],
          modelAvailability: [],
          capabilities: { teamLaunch: false },
          modelCatalog: {
            schemaVersion: 1,
            providerId: 'opencode',
            source: 'app-server',
            status: 'ready',
            fetchedAt: '2026-08-02T00:00:00.000Z',
            staleAt: '2099-08-02T00:00:00.000Z',
            defaultModelId: null,
            defaultLaunchModel: null,
            models: [cachedModel],
            diagnostics: { configReadState: 'ready', appServerState: 'healthy' },
          },
        },
      ],
    };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const onValueChange = vi.fn();

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'opencode',
          onProviderChange: () => undefined,
          value: '',
          onValueChange,
        })
      );
      await Promise.resolve();
    });

    expect(host.textContent).toContain('cold-cached-model');
    expect(host.textContent).toContain('runtime temporarily unavailable');
    const cachedModelButton = Array.from(host.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('cold-cached-model')
    );
    expect(cachedModelButton?.hasAttribute('disabled')).toBe(false);
    expect(cachedModelButton?.getAttribute('aria-disabled')).not.toBe('true');

    onValueChange.mockClear();
    await act(async () => {
      cachedModelButton?.click();
      await Promise.resolve();
    });

    expect(onValueChange).toHaveBeenCalledWith('opencode/cold-cached-model');
    await act(async () => root.unmount());
  });

  it('points missing OpenCode runtime users to the home page install button', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.openCodeRuntimeStatus = {
      installed: false,
      source: 'missing',
      state: 'idle',
    };
    storeState.cliStatus = {
      providers: [
        {
          providerId: 'opencode',
          supported: false,
          authenticated: false,
          statusCheckOutcome: 'authoritative',
          statusCheckErrorCode: 'runtime_missing',
          statusMessage: 'OpenCode runtime missing',
          detailMessage: 'No JSON object found in CLI output',
          capabilities: { teamLaunch: false },
          models: [],
        },
      ],
    };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const onProviderChange = vi.fn();

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'anthropic',
          onProviderChange,
          value: '',
          onValueChange: () => undefined,
        })
      );
      await Promise.resolve();
    });

    const openCodeButton = Array.from(host.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('OpenCode')
    );
    expect(openCodeButton?.textContent).toContain('Install');
    expect(openCodeButton?.textContent).not.toContain('Check');

    await act(async () => {
      openCodeButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });

    expect(onProviderChange).not.toHaveBeenCalled();
    expect(host.textContent).toContain('OpenCode is not ready for team launch');
    expect(host.textContent).toContain(
      'OpenCode is not installed, not found, or the detected runtime is not supported. Install or update OpenCode, then refresh provider status. You can also use the Install button on the home page.'
    );
    expect(host.textContent).toContain('Reason: No JSON object found in CLI output');

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('uses backend OpenCode readiness detail as the disabled reason', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.cliStatus = {
      providers: [
        {
          providerId: 'opencode',
          supported: true,
          authenticated: true,
          statusMessage: 'OpenCode team launch is gated',
          detailMessage: 'OpenCode runtime store needs recovery',
          capabilities: { teamLaunch: false },
          models: [],
        },
      ],
    };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'anthropic',
          onProviderChange: () => undefined,
          value: '',
          onValueChange: () => undefined,
        })
      );
      await Promise.resolve();
    });

    const openCodeButton = Array.from(host.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('OpenCode')
    );
    expect(openCodeButton?.hasAttribute('disabled')).toBe(false);
    expect(openCodeButton?.getAttribute('aria-disabled')).toBeNull();
    expect(openCodeButton?.getAttribute('aria-description')).toContain(
      'OpenCode runtime store needs recovery'
    );
    expect(openCodeButton?.textContent).toContain('Setup');

    await act(async () => {
      openCodeButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });

    expect(host.textContent).toContain('OpenCode is not ready for team launch');
    expect(host.textContent).toContain(
      'OpenCode status: runtime detected · provider connected · team launch blocked'
    );
    expect(host.textContent).toContain(
      'OpenCode is installed and authenticated, but Agent Teams launch readiness is blocked.'
    );
    expect(host.textContent).toContain('Reason: OpenCode runtime store needs recovery');

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it.each(['anthropic', 'codex'] as const)(
    'keeps the selected %s model when returning from GetTok inspection',
    async (providerId) => {
      vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
      nativeSnapshot = {
        sequence: 1,
        phase: 'connected',
        accountId: '1',
        status: null,
        models: [],
        refreshing: false,
        stale: false,
        message: null,
      };
      const host = document.createElement('div');
      document.body.appendChild(host);
      const root = createRoot(host);
      const onProviderChange = vi.fn();
      const onValueChange = vi.fn();
      await act(async () => {
        root.render(
          React.createElement(TeamModelSelector, {
            providerId,
            onProviderChange,
            value: providerId === 'anthropic' ? 'opus' : 'gpt-5.4',
            onValueChange,
            preserveSelectedModel: true,
            providerReadyById: { anthropic: true, codex: true },
            getTokRecipient: {
              memberName: 'team-lead',
              bindings: {
                teamName: 'alpha',
                bindings: [],
                boundMemberNames: new Set<string>(),
                pending: false,
                error: null,
                refresh: async () => [],
              },
            },
          })
        );
        await Promise.resolve();
      });
      // Agent Teams AI is a regular provider row and comes first in the list.
      const providerRows = [
        ...host.querySelectorAll('[data-testid^="team-model-selector-provider-nav-"]'),
      ].map((row) => row.getAttribute('data-testid'));
      expect(providerRows.slice(0, 2)).toEqual([
        'team-model-selector-provider-nav-gettok',
        'team-model-selector-provider-nav-anthropic',
      ]);
      await act(async () => {
        host
          .querySelector<HTMLButtonElement>(
            '[data-testid="team-model-selector-provider-nav-gettok"]'
          )!
          .click();
        await Promise.resolve();
      });
      expect(
        host.querySelector('[aria-label="Agent Teams AI subscription models"]')
      ).not.toBeNull();
      await act(async () => {
        host
          .querySelector<HTMLButtonElement>(
            `[data-testid="team-model-selector-provider-nav-${providerId}"]`
          )!
          .click();
        await Promise.resolve();
      });
      expect(onProviderChange).not.toHaveBeenCalled();
      expect(onValueChange).not.toHaveBeenCalled();
      expect(host.querySelector('[aria-label="Agent Teams AI subscription models"]')).toBeNull();
      await act(async () => root.unmount());
    }
  );

  it.each([
    ['anthropic', 'Use Claude', 'anthropic'],
    ['codex', 'Use Codex', 'codex'],
    ['opencode', 'Use OpenCode', 'local-models'],
    ['opencode', 'Use OpenCode', 'opencode'],
  ] as const)(
    'requires explicit %s confirmation (%s on %s) before GetTok funding detaches',
    async (provider, label, tabId) => {
      vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
      const host = document.createElement('div');
      document.body.appendChild(host);
      const root = createRoot(host);
      const onProviderChange = vi.fn();
      const unbind = vi.fn(async () => undefined);
      const refresh = vi.fn(async (): Promise<GatewayMemberBindingDto[]> => []);
      const receipt: GatewayMemberBindingDto = {
        teamName: 'alpha',
        memberName: 'team-lead',
        profileId: 'gettok',
        profileDisplayName: 'GetTok',
        gatewayUsageRef: 'saved-gettok-ref',
        boundAt: '2026-12-06T00:00:00Z',
        credentialStatus: 'ready',
        managedModelRoute: 'gateway-team-lead/model',
        managed: {
          kind: 'gettok',
          accountId: '1',
          grantId: 'grant-1',
          bindingId: 'binding-1',
          keyId: '100',
          revision: 1,
          runtimeId: 'opencode',
          modelId: 'model',
        },
      };
      Object.defineProperty(window, 'electronAPI', {
        configurable: true,
        value: { gatewayProvider: { unbindGatewayMember: unbind } },
      });
      await act(async () => {
        root.render(
          React.createElement(TeamModelSelector, {
            providerId: 'opencode',
            onProviderChange,
            value: receipt.managedModelRoute ?? '',
            onValueChange: () => undefined,
            providerReadyById: { opencode: true },
            getTokRecipient: {
              memberName: receipt.memberName,
              bindings: {
                teamName: 'alpha',
                bindings: [receipt],
                boundMemberNames: new Set(['team-lead']),
                pending: false,
                error: null,
                refresh,
              },
            },
          })
        );
        await Promise.resolve();
      });
      const tab = host.querySelector<HTMLButtonElement>(
        `[data-testid="team-model-selector-provider-nav-${tabId}"]`
      );
      expect(tab?.disabled).toBe(false);
      await act(async () => {
        tab?.click();
        await Promise.resolve();
      });
      expect(unbind).not.toHaveBeenCalled();
      expect(onProviderChange).not.toHaveBeenCalled();
      const activate = host.querySelector<HTMLButtonElement>(
        '[data-testid="gettok-ordinary-provider-activation"] button'
      );
      expect(activate?.textContent).toBe(label);
      expect(activate?.disabled).toBe(false);
      expect(
        Array.from(host.querySelectorAll('button')).filter(
          (button) => button.textContent?.trim() === label
        )
      ).toHaveLength(1);
      await act(async () => {
        activate?.click();
        await Promise.resolve();
      });
      expect(unbind).toHaveBeenCalledExactlyOnceWith({
        teamName: receipt.teamName,
        memberName: receipt.memberName,
        expectedBinding: {
          gatewayUsageRef: receipt.gatewayUsageRef,
          boundAt: receipt.boundAt,
        },
      });
      expect(refresh).toHaveBeenCalledOnce();
      expect(onProviderChange).toHaveBeenCalledExactlyOnceWith(provider);
      await act(async () => {
        root.unmount();
        await Promise.resolve();
      });
    }
  );

  it.each([false, true])(
    'activates inspected OpenCode through source transition after readiness recovers (managed: %s)',
    async (managed) => {
      vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
      storeState.cliStatus = {
        providers: [
          {
            providerId: 'opencode',
            supported: true,
            authenticated: true,
            statusMessage: 'OpenCode team launch is gated',
            detailMessage: 'OpenCode runtime store needs recovery',
            capabilities: { teamLaunch: false },
            models: [],
          },
        ],
      };
      const host = document.createElement('div');
      document.body.appendChild(host);
      const root = createRoot(host);
      const onProviderChange = vi.fn();
      const unbind = vi.fn(async () => undefined);
      const refresh = vi.fn(async (): Promise<GatewayMemberBindingDto[]> => []);
      const receipt: GatewayMemberBindingDto = {
        teamName: 'alpha',
        memberName: 'team-lead',
        profileId: 'gettok',
        profileDisplayName: 'GetTok',
        gatewayUsageRef: 'lead-ref',
        boundAt: '2026-12-06T00:00:00Z',
        credentialStatus: 'ready',
        managed: {
          kind: 'gettok',
          accountId: '1',
          grantId: 'grant',
          bindingId: 'binding',
          keyId: '100',
          revision: 1,
          runtimeId: 'opencode',
          modelId: 'native-only',
        },
      };
      if (managed)
        Object.defineProperty(window, 'electronAPI', {
          configurable: true,
          value: { gatewayProvider: { unbindGatewayMember: unbind } },
        });
      const render = (): void => {
        root.render(
          React.createElement(TeamModelSelector, {
            providerId: 'anthropic',
            onProviderChange,
            value: '',
            onValueChange: () => undefined,
            getTokRecipient: managed
              ? {
                  memberName: 'team-lead',
                  bindings: {
                    teamName: 'alpha',
                    bindings: [receipt],
                    boundMemberNames: new Set(['team-lead']),
                    pending: false,
                    error: null,
                    refresh,
                  },
                }
              : undefined,
          })
        );
      };

      await act(async () => {
        render();
        await Promise.resolve();
      });

      const openCodeButton = Array.from(host.querySelectorAll('button')).find((button) =>
        button.textContent?.includes('OpenCode')
      );
      await act(async () => {
        openCodeButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await Promise.resolve();
      });

      expect(onProviderChange).not.toHaveBeenCalled();
      expect(host.textContent).toContain('OpenCode is not ready for team launch');

      storeState.cliStatus = {
        providers: [
          {
            providerId: 'opencode',
            supported: true,
            authenticated: true,
            verificationState: 'verified',
            statusCheckOutcome: 'authoritative',
            detailMessage: null,
            statusMessage: null,
            capabilities: {
              teamLaunch: true,
            },
            models: ['openrouter/minimax/minimax-m3.1-flash:free'],
            modelCatalogRefreshState: 'ready',
            modelCatalog: {
              schemaVersion: 1,
              providerId: 'opencode',
              source: 'app-server',
              status: 'ready',
              fetchedAt: '2026-08-01T00:00:00.000Z',
              staleAt: '2099-08-01T00:00:00.000Z',
              defaultModelId: null,
              defaultLaunchModel: null,
              models: [
                {
                  id: 'openrouter/minimax/minimax-m3.1-flash:free',
                  launchModel: 'openrouter/minimax/minimax-m3.1-flash:free',
                  displayName: 'minimax/minimax-m3.1-flash:free',
                },
              ],
            },
          },
        ],
      };

      await act(async () => {
        render();
        await Promise.resolve();
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });

      expect(onProviderChange).not.toHaveBeenCalled();
      expect(host.textContent).toContain('OpenCode is ready');
      expect(host.textContent).toContain('Use OpenCode');
      expect(unbind).not.toHaveBeenCalled();

      const useOpenCodeButton = Array.from(host.querySelectorAll('button')).find(
        (button) => button.textContent?.trim() === 'Use OpenCode'
      );
      await act(async () => {
        useOpenCodeButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        await Promise.resolve();
      });

      expect(onProviderChange).toHaveBeenCalledWith('opencode');
      if (managed) {
        expect(unbind).toHaveBeenCalledExactlyOnceWith({
          teamName: 'alpha',
          memberName: 'team-lead',
          expectedBinding: { gatewayUsageRef: 'lead-ref', boundAt: receipt.boundAt },
        });
        expect(refresh).toHaveBeenCalledOnce();
        expect(unbind.mock.invocationCallOrder[0]).toBeLessThan(
          onProviderChange.mock.invocationCallOrder[0]
        );
      }
      expect(
        host.querySelector('[data-testid="team-model-selector-opencode-provider-filter"]')
      ).toBeNull();

      await act(async () => {
        root.unmount();
        await Promise.resolve();
      });
    }
  );

  it('allows selecting unauthenticated OpenCode when free models are available', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.cliStatus = {
      providers: [
        {
          providerId: 'opencode',
          supported: true,
          authenticated: false,
          statusMessage: 'Provider not connected',
          detailMessage: null,
          capabilities: { teamLaunch: false },
          models: ['opencode/big-pickle'],
          modelVerificationState: 'idle',
          modelAvailability: [],
        },
      ],
    };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const onProviderChange = vi.fn();

    const ControlledSelector = (): React.JSX.Element => {
      const [provider, setProvider] = React.useState<'anthropic' | 'opencode'>('anthropic');
      return React.createElement(TeamModelSelector, {
        providerId: provider,
        onProviderChange: (nextProvider) => {
          onProviderChange(nextProvider);
          if (nextProvider === 'anthropic' || nextProvider === 'opencode') {
            setProvider(nextProvider);
          }
        },
        value: '',
        onValueChange: () => undefined,
      });
    };

    await act(async () => {
      root.render(React.createElement(ControlledSelector));
      await Promise.resolve();
    });

    const openCodeButton = Array.from(host.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('OpenCode')
    );
    expect(openCodeButton?.hasAttribute('disabled')).toBe(false);
    expect(openCodeButton?.getAttribute('aria-disabled')).toBeNull();
    expect(openCodeButton?.textContent).not.toContain('Auth');

    await act(async () => {
      openCodeButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });

    expect(onProviderChange).toHaveBeenCalledWith('opencode');
    expect(host.textContent).toContain('Free models are in OpenCode Zen');
    expect(
      host
        .querySelector('[data-testid="team-model-selector-provider-status"]')
        ?.getAttribute('data-tone')
    ).toBe('info');
    expect(host.textContent).not.toContain('provider connection optional');
    expect(host.textContent).toContain(
      'Choose OpenCode Zen in the sidebar to use free models without connecting a provider.'
    );
    expect(host.textContent).not.toContain('OpenCode is not ready for team launch');
    expect(host.textContent).not.toContain('team launch available');
    expect(host.textContent).toContain('big-pickle');

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('keeps unauthenticated OpenCode selectable but does not promise free models when none are listed', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.cliStatus = {
      providers: [
        {
          providerId: 'opencode',
          supported: true,
          authenticated: false,
          verificationState: 'verified',
          statusCheckOutcome: 'authoritative',
          statusMessage: 'Provider not connected',
          detailMessage: null,
          capabilities: { teamLaunch: false },
          models: ['openai/gpt-5.4-mini'],
          modelVerificationState: 'idle',
          modelAvailability: [],
        },
      ],
    };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'opencode',
          onProviderChange: () => undefined,
          value: '',
          onValueChange: () => undefined,
        })
      );
      await Promise.resolve();
    });

    const openCodeButton = Array.from(host.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('OpenCode')
    );
    expect(openCodeButton?.hasAttribute('disabled')).toBe(false);
    expect(host.textContent).toContain('OpenCode provider is not connected');
    expect(host.textContent).toContain('no free OpenCode model is listed yet');
    expect(host.textContent).toContain('provider-backed models need setup');
    expect(host.textContent).not.toContain('team launch available');
    expect(host.textContent).not.toContain('OpenCode free models are available');
    expect(
      host
        .querySelector('[data-testid="team-model-selector-provider-status"]')
        ?.getAttribute('data-tone')
    ).toBe('warning');

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('does not normalize the selected model when unknown OpenCode readiness stays fail closed', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const onValueChange = vi.fn();

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'anthropic',
          onProviderChange: () => undefined,
          value: 'claude-opus-4-7[1m]',
          onValueChange,
        })
      );
      await Promise.resolve();
    });

    const openCodeButton = Array.from(host.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('OpenCode')
    );
    await act(async () => {
      openCodeButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });

    expect(openCodeButton?.getAttribute('aria-disabled')).toBeNull();
    expect(host.textContent).not.toContain('OpenCode is not ready for team launch');
    expect(host.textContent).toContain('OpenCode runtime status is still loading.');
    expect(onValueChange).not.toHaveBeenCalled();

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('can leave OpenCode diagnostics for another provider tab', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.cliStatus = {
      providers: [
        {
          providerId: 'opencode',
          supported: true,
          authenticated: true,
          statusMessage: 'OpenCode team launch is gated',
          detailMessage: 'OpenCode runtime store needs recovery',
          capabilities: { teamLaunch: false },
          models: [],
        },
      ],
    };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const onProviderChange = vi.fn();

    const ControlledSelector = (): React.JSX.Element => {
      const [provider, setProvider] = React.useState<'anthropic' | 'codex'>('anthropic');
      return React.createElement(TeamModelSelector, {
        providerId: provider,
        onProviderChange: (nextProvider) => {
          onProviderChange(nextProvider);
          if (nextProvider === 'anthropic' || nextProvider === 'codex') {
            setProvider(nextProvider);
          }
        },
        value: '',
        onValueChange: () => undefined,
      });
    };

    await act(async () => {
      root.render(React.createElement(ControlledSelector));
      await Promise.resolve();
    });

    const getTab = (label: string): HTMLButtonElement | undefined =>
      Array.from(host.querySelectorAll('button')).find((button) =>
        button.textContent?.includes(label)
      );

    await act(async () => {
      getTab('OpenCode')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });

    expect(getTab('OpenCode')?.getAttribute('data-state')).toBe('active');
    expect(host.textContent).toContain('OpenCode is not ready for team launch');

    await act(async () => {
      getTab('Codex')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });

    expect(onProviderChange).toHaveBeenCalledWith('codex');
    expect(getTab('Codex')?.getAttribute('data-state')).toBe('active');
    expect(host.textContent).not.toContain('OpenCode is not ready for team launch');

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('returns from OpenCode diagnostics to the selected provider without reselecting it', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const onProviderChange = vi.fn();
    const onValueChange = vi.fn();

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'anthropic',
          onProviderChange,
          value: 'claude-opus-4-7[1m]',
          onValueChange,
        })
      );
      await Promise.resolve();
    });

    const getTab = (label: string): HTMLButtonElement | undefined =>
      Array.from(host.querySelectorAll('button')).find((button) =>
        button.textContent?.includes(label)
      );

    await act(async () => {
      getTab('OpenCode')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });

    expect(getTab('OpenCode')?.getAttribute('data-state')).toBe('active');

    await act(async () => {
      getTab('Anthropic')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });

    expect(getTab('Anthropic')?.getAttribute('data-state')).toBe('active');
    expect(onProviderChange).not.toHaveBeenCalled();
    expect(onValueChange).not.toHaveBeenCalled();

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('commits the Anthropic fallback when a frozen Gemini selection is corrected', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const onProviderChange = vi.fn();

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'gemini',
          onProviderChange,
          value: '',
          onValueChange: () => undefined,
          disableGeminiOption: true,
        })
      );
      await Promise.resolve();
    });

    const anthropicTab = Array.from(host.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('Anthropic')
    );
    expect(anthropicTab?.getAttribute('data-state')).toBe('active');

    await act(async () => {
      anthropicTab?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });

    expect(onProviderChange).toHaveBeenCalledWith('anthropic');

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('renders active provider notices inside the provider tab panel', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.cliStatus = {
      providers: [
        {
          providerId: 'opencode',
          supported: true,
          authenticated: true,
          detailMessage: null,
          statusMessage: null,
          capabilities: {
            teamLaunch: true,
          },
          models: ['opencode/minimax-m3-free'],
        },
      ],
    };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'opencode',
          onProviderChange: () => undefined,
          value: '',
          onValueChange: () => undefined,
          providerNoticeById: {
            opencode: React.createElement('p', null, 'OpenCode cannot lead mixed-provider teams'),
          },
        })
      );
      await Promise.resolve();
    });

    const notice = host.querySelector('[data-testid="team-model-selector-provider-notice"]');
    const modelGrid = host.querySelector('[data-testid="team-model-selector-model-grid"]');
    expect(notice?.textContent).toContain('OpenCode cannot lead mixed-provider teams');
    expect(modelGrid).not.toBeNull();
    if (!notice || !modelGrid) {
      throw new Error('Expected provider notice and model grid to render.');
    }
    expect(
      Boolean(notice.compareDocumentPosition(modelGrid) & Node.DOCUMENT_POSITION_FOLLOWING)
    ).toBe(true);

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('uses role-specific provider disabled copy before OpenCode readiness gating', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.openCodeRuntimeStatusLoading = true;
    storeState.cliStatus = {
      providers: [
        {
          providerId: 'opencode',
          supported: true,
          authenticated: true,
          detailMessage: null,
          statusMessage: null,
          capabilities: {
            teamLaunch: true,
          },
          models: ['openrouter/minimax/minimax-m3.1-flash:free'],
        },
      ],
    };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const onProviderChange = vi.fn();

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'anthropic',
          onProviderChange,
          value: '',
          onValueChange: () => undefined,
          providerDisabledReasonById: {
            opencode:
              'OpenCode team launch is available for normal teams, but scheduled one-shot prompts still run through claude -p. Choose Anthropic or Codex for one-shot schedules.',
          },
          providerDisabledBadgeLabelById: {
            opencode: 'team only',
          },
        })
      );
      await Promise.resolve();
    });

    const openCodeButton = Array.from(host.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('OpenCode')
    );
    expect(openCodeButton?.hasAttribute('disabled')).toBe(true);
    expect(openCodeButton?.getAttribute('aria-description')).toBe(
      'OpenCode team launch is available for normal teams, but scheduled one-shot prompts still run through claude -p. Choose Anthropic or Codex for one-shot schedules.'
    );
    expect(openCodeButton?.textContent).toContain('team only');
    expect(
      openCodeButton?.querySelector(
        '[data-testid="team-model-selector-provider-nav-status-opencode"] svg'
      )
    ).toBeNull();
    expect(openCodeButton?.querySelector('[role="status"]')?.textContent).toBe('');

    await act(async () => {
      openCodeButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });

    expect(onProviderChange).not.toHaveBeenCalled();

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('keeps ready OpenCode selectable when no role-specific disable is provided', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.useFakeTimers();
    storeState.cliStatus = {
      providers: [
        {
          providerId: 'opencode',
          supported: true,
          authenticated: true,
          verificationState: 'verified',
          statusCheckOutcome: 'authoritative',
          detailMessage: null,
          statusMessage: null,
          capabilities: {
            teamLaunch: true,
          },
          models: ['openrouter/minimax/minimax-m3.1-flash:free'],
          modelCatalogRefreshState: 'ready',
          modelCatalog: {
            schemaVersion: 1,
            providerId: 'opencode',
            source: 'app-server',
            status: 'ready',
            fetchedAt: '2026-08-01T00:00:00.000Z',
            staleAt: '2099-08-01T00:00:00.000Z',
            defaultModelId: null,
            defaultLaunchModel: null,
            models: [
              {
                id: 'openrouter/minimax/minimax-m3.1-flash:free',
                launchModel: 'openrouter/minimax/minimax-m3.1-flash:free',
                displayName: 'minimax/minimax-m3.1-flash:free',
              },
            ],
          },
        },
      ],
    };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const onProviderChange = vi.fn();

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'anthropic',
          onProviderChange,
          value: '',
          onValueChange: () => undefined,
        })
      );
      await Promise.resolve();
    });
    await hydrateFailClosedAuthorityClocks();

    const openCodeButton = host.querySelector<HTMLButtonElement>(
      '[data-testid="team-model-selector-provider-nav-opencode"]'
    );
    expect(openCodeButton).not.toBeNull();
    expect(openCodeButton?.hasAttribute('disabled')).toBe(false);
    expect(openCodeButton?.getAttribute('aria-disabled')).toBeNull();

    await act(async () => {
      openCodeButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });

    expect(onProviderChange).toHaveBeenCalledWith('opencode');

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('switches providers through tabs instead of a dropdown', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const onProviderChange = vi.fn();

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'anthropic',
          onProviderChange,
          value: '',
          onValueChange: () => undefined,
        })
      );
      await Promise.resolve();
    });

    const buttons = Array.from(host.querySelectorAll('button'));
    const codexTab = buttons.find((button) => button.textContent?.trim() === 'Codex');
    expect(codexTab).not.toBeNull();
    expect(host.textContent).toContain('Anthropic');
    expect(host.textContent).toContain('Codex');
    expect(host.textContent).toContain('OpenCode');
    expect(host.textContent).not.toContain('Gemini');

    await act(async () => {
      codexTab?.click();
      await Promise.resolve();
    });

    expect(onProviderChange).toHaveBeenCalledWith('codex');

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('shows connected dashboard OpenCode providers as model tabs', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const catalogModelByProvider: Record<string, string> = {
      'cursor-acp': 'cursor-acp/auto',
      'github-copilot': 'github-copilot/gpt-4.1',
      openrouter: 'openrouter/moonshotai/kimi-k2',
      'xiaomi-token-plan-ams': 'xiaomi-token-plan-ams/mimo-v2.5',
    };
    const sourceLabelByProvider: Record<string, string> = {
      'cursor-acp': 'Cursor',
      'github-copilot': 'GitHub Copilot',
      openrouter: 'OpenRouter',
      'xiaomi-token-plan-ams': 'Xiaomi Token Plan',
    };
    const loadModels = vi.fn(async (input: RuntimeProviderManagementLoadModelsInput) => {
      const response = providerModelsResponse(input.providerId, [
        catalogModelByProvider[input.providerId]!,
      ]);
      return response.models
        ? {
            ...response,
            models: {
              ...response.models,
              models: response.models.models.map((catalogModel) => ({
                ...catalogModel,
                sourceLabel: sourceLabelByProvider[input.providerId] ?? catalogModel.sourceLabel,
                ...(input.providerId === 'cursor-acp'
                  ? {
                      accessKind: 'configured_authless' as const,
                      routeKind: 'configured_local' as const,
                    }
                  : {}),
              })),
            },
          }
        : response;
    });
    installLoadModelsApi(loadModels);
    storeState.cliStatus = {
      flavor: 'agent_teams_orchestrator',
      providers: [
        {
          providerId: 'opencode',
          supported: true,
          authenticated: true,
          verificationState: 'verified',
          statusCheckOutcome: 'authoritative',
          detailMessage: null,
          statusMessage: null,
          capabilities: { teamLaunch: true },
          models: [
            'cursor-acp/auto',
            'github-copilot/gpt-4.1',
            'openrouter/moonshotai/kimi-k2',
            'xiaomi-token-plan-ams/mimo-v2.5',
            'xai/grok-4',
          ],
          modelCatalogRefreshState: 'ready',
          modelCatalog: {
            schemaVersion: 1,
            providerId: 'opencode',
            source: 'app-server',
            status: 'ready',
            fetchedAt: '2026-07-12T00:00:00.000Z',
            staleAt: '2099-07-12T00:10:00.000Z',
            defaultModelId: null,
            defaultLaunchModel: null,
            models: [
              {
                id: 'cursor-acp/auto',
                launchModel: 'cursor-acp/auto',
                displayName: 'auto',
                hidden: false,
                supportedReasoningEfforts: [],
                defaultReasoningEffort: null,
                inputModalities: ['text'],
                supportsPersonality: false,
                isDefault: false,
                upgrade: false,
                source: 'app-server',
                metadata: {
                  opencode: {
                    providerId: 'cursor-acp',
                    modelId: 'auto',
                    sourceLabel: 'Cursor ACP',
                    accessKind: 'configured_authless',
                    routeKind: 'configured_local',
                    proofState: 'verified',
                    requiresExecutionProof: true,
                    reason: null,
                  },
                },
              },
              {
                id: 'github-copilot/gpt-4.1',
                launchModel: 'github-copilot/gpt-4.1',
                displayName: 'GPT-4.1',
                hidden: false,
                supportedReasoningEfforts: [],
                defaultReasoningEffort: null,
                inputModalities: ['text'],
                supportsPersonality: false,
                isDefault: false,
                upgrade: false,
                source: 'app-server',
                metadata: {
                  opencode: {
                    providerId: 'github-copilot',
                    modelId: 'gpt-4.1',
                    sourceLabel: 'GitHub Copilot',
                    accessKind: 'credentialed',
                    routeKind: 'connected_provider',
                    proofState: 'not_required',
                    requiresExecutionProof: false,
                    reason: null,
                  },
                },
              },
              {
                id: 'xai/grok-4',
                launchModel: 'xai/grok-4',
                displayName: 'Grok 4',
                hidden: false,
                supportedReasoningEfforts: [],
                defaultReasoningEffort: null,
                inputModalities: ['text'],
                supportsPersonality: false,
                isDefault: false,
                upgrade: false,
                source: 'app-server',
                metadata: {
                  opencode: {
                    providerId: 'xai',
                    modelId: 'grok-4',
                    sourceLabel: 'xAI',
                    accessKind: 'not_authenticated',
                    routeKind: 'catalog_provider',
                    proofState: 'not_required',
                    requiresExecutionProof: false,
                    reason: null,
                  },
                },
              },
              {
                id: 'openrouter/moonshotai/kimi-k2',
                launchModel: 'openrouter/moonshotai/kimi-k2',
                displayName: 'Kimi K2',
                hidden: false,
                supportedReasoningEfforts: [],
                defaultReasoningEffort: null,
                inputModalities: ['text'],
                supportsPersonality: false,
                isDefault: false,
                upgrade: false,
                source: 'app-server',
                metadata: {
                  opencode: {
                    providerId: 'openrouter',
                    modelId: 'moonshotai/kimi-k2',
                    sourceLabel: 'openrouter',
                    accessKind: 'credentialed',
                    routeKind: 'connected_provider',
                    proofState: 'not_required',
                    requiresExecutionProof: false,
                    reason: null,
                  },
                },
              },
              {
                id: 'xiaomi-token-plan-ams/mimo-v2.5',
                launchModel: 'xiaomi-token-plan-ams/mimo-v2.5',
                displayName: 'MiMo V2.5',
                hidden: false,
                supportedReasoningEfforts: [],
                defaultReasoningEffort: null,
                inputModalities: ['text'],
                supportsPersonality: false,
                isDefault: false,
                upgrade: false,
                source: 'app-server',
                metadata: {
                  opencode: {
                    providerId: 'xiaomi-token-plan-ams',
                    modelId: 'mimo-v2.5',
                    sourceLabel: 'Xiaomi Token Plan Ams',
                    accessKind: 'credentialed',
                    routeKind: 'connected_provider',
                    proofState: 'not_required',
                    requiresExecutionProof: false,
                    reason: null,
                  },
                },
              },
            ],
            diagnostics: { configReadState: 'ready', appServerState: 'healthy' },
          },
        },
      ],
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const onProviderChange = vi.fn();

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'anthropic',
          onProviderChange,
          value: '',
          onValueChange: () => undefined,
        })
      );
      await Promise.resolve();
    });

    const copilotTab = host.querySelector<HTMLButtonElement>(
      '[data-testid="team-model-selector-provider-nav-github-copilot"]'
    );
    const openRouterTab = host.querySelector<HTMLButtonElement>(
      '[data-testid="team-model-selector-provider-nav-openrouter"]'
    );
    const cursorTabBeforeRemount = host.querySelector<HTMLButtonElement>(
      '[data-testid="team-model-selector-provider-nav-cursor-acp"]'
    );
    expect(copilotTab).not.toBeNull();
    expect(openRouterTab).not.toBeNull();
    expect(openRouterTab?.textContent).toContain('OpenRouter');
    expect(cursorTabBeforeRemount).not.toBeNull();
    expect(openRouterTab?.getAttribute('data-connection-status')).toBe('connected');
    expect(
      openRouterTab?.querySelector('[data-testid="runtime-provider-logo-openrouter"]')
    ).not.toBeNull();
    expect(
      openRouterTab?.querySelector(
        '[data-testid="team-model-selector-provider-nav-connected-openrouter"]'
      )
    ).not.toBeNull();
    expect(
      Boolean(
        copilotTab!.compareDocumentPosition(cursorTabBeforeRemount!) &
        Node.DOCUMENT_POSITION_FOLLOWING
      )
    ).toBe(true);
    expect(
      Boolean(
        openRouterTab!.compareDocumentPosition(cursorTabBeforeRemount!) &
        Node.DOCUMENT_POSITION_FOLLOWING
      )
    ).toBe(true);
    expect(host.textContent).not.toContain('SuperGrok');

    await flushFailClosedAuthorityClocks();
    expect(copilotTab?.hasAttribute('disabled')).toBe(false);
    expect(copilotTab?.getAttribute('aria-disabled')).toBeNull();

    await act(async () => {
      copilotTab?.click();
      await Promise.resolve();
    });

    expect(onProviderChange).toHaveBeenCalledWith('opencode');

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });

    const remountedRoot = createRoot(host);
    const remountedOnValueChange = vi.fn();
    await act(async () => {
      remountedRoot.render(
        React.createElement(TeamModelSelector, {
          providerId: 'opencode',
          onProviderChange,
          value: 'openrouter/moonshotai/kimi-k2',
          onValueChange: remountedOnValueChange,
        })
      );
      await Promise.resolve();
    });
    await vi.waitFor(() =>
      expect(loadModels).toHaveBeenCalledWith(expect.objectContaining({ providerId: 'openrouter' }))
    );

    const restoredOpenRouterTab = host.querySelector<HTMLButtonElement>(
      '[data-testid="team-model-selector-provider-nav-openrouter"]'
    );
    const restoredOpenCodeTab = host.querySelector<HTMLButtonElement>(
      '[data-testid="team-model-selector-provider-nav-opencode"]'
    );
    expect(restoredOpenRouterTab?.getAttribute('data-state')).toBe('active');
    expect(restoredOpenCodeTab?.getAttribute('data-state')).toBe('inactive');
    expect(host.textContent).toContain('moonshotai/kimi-k2');
    expect(host.textContent).not.toContain('gpt-4.1');
    expect(host.textContent).not.toContain('auto');

    remountedOnValueChange.mockClear();
    const restoredCopilotTab = host.querySelector<HTMLButtonElement>(
      '[data-testid="team-model-selector-provider-nav-github-copilot"]'
    );
    await act(async () => {
      restoredCopilotTab?.click();
      await Promise.resolve();
    });
    await vi.waitFor(() =>
      expect(loadModels).toHaveBeenCalledWith(
        expect.objectContaining({ providerId: 'github-copilot' })
      )
    );
    expect(host.querySelector('[data-tabs-value="opencode-source:github-copilot"]')).not.toBeNull();
    // Browsing another source keeps the OpenRouter selection; only picking a model changes it.
    expect(remountedOnValueChange).not.toHaveBeenCalledWith('');

    const cursorTab = host.querySelector<HTMLButtonElement>(
      '[data-testid="team-model-selector-provider-nav-cursor-acp"]'
    );
    await act(async () => {
      cursorTab?.click();
      await Promise.resolve();
    });
    await vi.waitFor(() =>
      expect(loadModels).toHaveBeenCalledWith(expect.objectContaining({ providerId: 'cursor-acp' }))
    );

    const openCodeTab = Array.from(host.querySelectorAll('button')).find(
      (button) => button.textContent?.trim() === 'OpenCode'
    );
    expect(cursorTab?.getAttribute('data-state')).toBe('active');
    expect(openCodeTab?.getAttribute('data-state')).toBe('inactive');
    expect(host.textContent).toContain('auto');
    expect(host.textContent).not.toContain('gpt-4.1');
    expect(
      Array.from(
        host.querySelectorAll<HTMLElement>('[data-testid="team-model-selector-opencode-group"] h4')
      ).map((heading) => heading.textContent)
    ).toContain('Cursor');

    const xiaomiTab = host.querySelector<HTMLButtonElement>(
      '[data-testid="team-model-selector-provider-nav-xiaomi-token-plan-ams"]'
    );
    await act(async () => {
      xiaomiTab?.click();
      await Promise.resolve();
    });
    await vi.waitFor(() =>
      expect(loadModels).toHaveBeenCalledWith(
        expect.objectContaining({ providerId: 'xiaomi-token-plan-ams' })
      )
    );

    expect(xiaomiTab?.getAttribute('data-state')).toBe('active');
    expect(host.textContent).toContain('mimo-v2.5');
    expect(host.textContent).not.toContain('gpt-4.1');
    expect(host.textContent).not.toContain('auto');

    await act(async () => {
      remountedRoot.unmount();
      await Promise.resolve();
    });
  });

  it('keeps all OpenCode sources visible through deferred catalog hydration and model sync', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const cursorModel = {
      id: 'cursor-acp/auto',
      launchModel: 'cursor-acp/auto',
      displayName: 'auto',
      hidden: false,
      supportedReasoningEfforts: [],
      defaultReasoningEffort: null,
      inputModalities: ['text'],
      supportsPersonality: false,
      isDefault: false,
      upgrade: false,
      source: 'app-server',
      metadata: {
        free: false,
        opencode: {
          providerId: 'cursor-acp',
          modelId: 'auto',
          sourceLabel: 'Cursor ACP',
          accessKind: 'configured_authless',
          routeKind: 'configured_local',
          proofState: 'verified',
          requiresExecutionProof: true,
          reason: null,
        },
      },
    };
    const kiroModel = {
      ...cursorModel,
      id: 'kiro/auto',
      launchModel: 'kiro/auto',
      metadata: {
        free: false,
        opencode: {
          ...cursorModel.metadata.opencode,
          providerId: null,
          modelId: 'auto',
          sourceLabel: 'Kiro',
        },
      },
    };
    const kiroLegacyModel = {
      ...kiroModel,
      id: 'kiro/legacy',
      launchModel: 'kiro/legacy',
      displayName: 'legacy',
      metadata: {
        free: false,
      },
    };
    const freeModel = {
      ...cursorModel,
      id: 'opencode/big-pickle',
      launchModel: 'opencode/big-pickle',
      displayName: 'Big Pickle',
      metadata: {
        free: true,
        opencode: {
          ...cursorModel.metadata.opencode,
          providerId: 'opencode',
          modelId: 'big-pickle',
          sourceLabel: 'OpenCode',
          accessKind: 'builtin_free',
          routeKind: 'builtin_free',
          proofState: 'not_required',
          requiresExecutionProof: false,
        },
      },
    };
    storeState.cliStatus = {
      flavor: 'agent_teams_orchestrator',
      providers: [
        {
          providerId: 'opencode',
          supported: true,
          authenticated: true,
          capabilities: { teamLaunch: true },
          models: ['cursor-acp/auto'],
          modelCatalog: null,
          modelCatalogRefreshState: 'loading',
          runtimeCapabilities: { modelCatalog: { dynamic: true, source: 'app-server' } },
          modelVerificationState: 'idle',
          modelAvailability: [],
        },
      ],
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const renderSelector = async (value: string): Promise<void> => {
      await act(async () => {
        root.render(
          React.createElement(TeamModelSelector, {
            providerId: 'opencode',
            onProviderChange: () => undefined,
            value,
            onValueChange: () => undefined,
          })
        );
        await Promise.resolve();
      });
    };

    await renderSelector('cursor-acp/auto');
    expect(host.querySelector('[data-tabs-value="opencode"]')).not.toBeNull();

    storeState.cliStatus = {
      flavor: 'agent_teams_orchestrator',
      providers: [
        {
          providerId: 'opencode',
          supported: true,
          authenticated: true,
          capabilities: { teamLaunch: true },
          models: ['cursor-acp/auto', 'kiro/auto', 'kiro/legacy', 'opencode/big-pickle'],
          modelCatalogRefreshState: 'ready',
          modelCatalog: {
            schemaVersion: 1,
            providerId: 'opencode',
            source: 'app-server',
            status: 'ready',
            fetchedAt: '2026-07-13T00:00:00.000Z',
            staleAt: '2026-07-13T00:10:00.000Z',
            defaultModelId: null,
            defaultLaunchModel: null,
            models: [cursorModel, kiroModel, kiroLegacyModel, freeModel],
            diagnostics: { configReadState: 'ready', appServerState: 'healthy' },
          },
        },
      ],
    };

    await renderSelector('cursor-acp/auto');
    expect(host.querySelector('[data-tabs-value="opencode-source:cursor-acp"]')).not.toBeNull();

    const tabsList = host.querySelector<HTMLElement>(
      '[data-testid="team-model-selector-provider-tabs"]'
    );
    const kiroTab = host.querySelector<HTMLElement>(
      '[data-testid="team-model-selector-provider-nav-kiro"]'
    );
    expect(tabsList).not.toBeNull();
    expect(kiroTab).not.toBeNull();
    expect(tabsList?.className).toContain('flex-col');
    expect(tabsList?.className).toContain('min-h-full');
    expect(tabsList?.className).toContain('overflow-visible');
    expect(tabsList?.className).not.toContain('overflow-y-auto');
    expect(tabsList?.className).not.toContain('max-h-');
    expect(host.textContent).not.toContain('More');
    expect(
      host.querySelector('[data-testid="team-model-selector-provider-tabs-scroll-left"]')
    ).toBeNull();
    expect(
      host.querySelector('[data-testid="team-model-selector-provider-tabs-scroll-right"]')
    ).toBeNull();

    await renderSelector('kiro/auto');
    expect(
      host.querySelector('[data-testid="team-model-selector-provider-nav-cursor-acp"]')
    ).not.toBeNull();
    expect(
      host.querySelector('[data-testid="team-model-selector-provider-nav-kiro"]')
    ).not.toBeNull();
    expect(host.querySelector('[data-tabs-value="opencode-source:kiro"]')).not.toBeNull();
    const kiroGroup = Array.from(
      host.querySelectorAll<HTMLElement>('[data-testid="team-model-selector-opencode-group"]')
    ).find((group) => group.querySelector('h4')?.textContent === 'Kiro');
    expect(
      kiroGroup?.querySelector('[data-testid="team-model-selector-opencode-group-status"]')
        ?.textContent
    ).toContain('Configured');
    expect(kiroGroup?.querySelector('[data-testid="runtime-provider-logo-kiro"]')).not.toBeNull();
    expect(kiroGroup?.textContent).not.toContain('Local');
    expect(
      host.querySelector('[data-testid="team-model-selector-opencode-route-tag-configured"]')
        ?.textContent
    ).toContain('Configured');
    expect(
      host.querySelector('[data-testid="team-model-selector-opencode-route-tag-local"]')
    ).toBeNull();

    await renderSelector('');
    expect(host.querySelector('[data-tabs-value="opencode"]')).not.toBeNull();

    const freeOnlyToggle = host.querySelector<HTMLElement>('#opencode-team-model-free-only');
    expect(freeOnlyToggle).not.toBeNull();
    await act(async () => {
      freeOnlyToggle?.click();
      await Promise.resolve();
    });
    expect(host.querySelector('[data-tabs-value="opencode"]')).not.toBeNull();

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('renders OpenCode source groups and keeps raw model ids on selection', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.useFakeTimers();
    storeState.cliStatus = {
      providers: [
        {
          providerId: 'opencode',
          supported: true,
          authenticated: true,
          verificationState: 'verified',
          statusCheckOutcome: 'authoritative',
          detailMessage: null,
          statusMessage: null,
          capabilities: {
            teamLaunch: true,
          },
          models: ['openai/gpt-5.4', 'openrouter/moonshotai/kimi-k2'],
          modelCatalogRefreshState: 'ready',
          modelCatalog: {
            schemaVersion: 1,
            providerId: 'opencode',
            source: 'app-server',
            status: 'ready',
            fetchedAt: '2026-08-01T00:00:00.000Z',
            staleAt: '2099-08-01T00:00:00.000Z',
            defaultModelId: null,
            defaultLaunchModel: null,
            models: [
              {
                id: 'openai/gpt-5.4',
                launchModel: 'openai/gpt-5.4',
                displayName: 'GPT-5.4',
              },
              {
                id: 'openrouter/moonshotai/kimi-k2',
                launchModel: 'openrouter/moonshotai/kimi-k2',
                displayName: 'moonshotai/kimi-k2',
              },
            ],
          },
        },
      ],
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const onValueChange = vi.fn();

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'opencode',
          onProviderChange: () => undefined,
          value: '',
          onValueChange,
        })
      );
      await Promise.resolve();
    });
    await hydrateFailClosedAuthorityClocks();

    expect(host.textContent).toContain('GPT-5.4');
    expect(host.textContent).toContain('OpenAI');
    expect(host.textContent).toContain('moonshotai/kimi-k2');
    expect(host.textContent).toContain('OpenRouter');
    const openRouterGroup = Array.from(
      host.querySelectorAll<HTMLElement>('[data-testid="team-model-selector-opencode-group"]')
    ).find((group) => group.querySelector('h4')?.textContent === 'OpenRouter');
    expect(
      openRouterGroup?.querySelector('[data-testid="runtime-provider-logo-openrouter"]')
    ).not.toBeNull();

    const openRouterButton = Array.from(host.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('moonshotai/kimi-k2')
    );

    expect(openRouterButton).toBeTruthy();
    expect(openRouterButton?.textContent).not.toContain('OpenRouter');
    expect(openRouterButton?.getAttribute('aria-disabled')).toBe('false');

    await act(async () => {
      openRouterButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });

    expect(onValueChange).toHaveBeenCalledWith('openrouter/moonshotai/kimi-k2');

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('keeps configured OpenCode sources with zero selectable models disabled', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const cursorModel = {
      id: 'cursor-acp/auto',
      launchModel: 'cursor-acp/auto',
      displayName: 'auto',
      hidden: true,
      supportedReasoningEfforts: [],
      defaultReasoningEffort: null,
      inputModalities: ['text'],
      supportsPersonality: false,
      isDefault: false,
      upgrade: false,
      source: 'app-server',
      metadata: {
        free: false,
        opencode: {
          providerId: 'cursor-acp',
          modelId: 'auto',
          sourceLabel: 'Cursor ACP',
          accessKind: 'credentialed',
          routeKind: 'configured_local',
          proofState: 'verified',
          requiresExecutionProof: true,
          reason: null,
        },
      },
    };
    const freeModel = {
      ...cursorModel,
      id: 'opencode/big-pickle',
      launchModel: 'opencode/big-pickle',
      displayName: 'Big Pickle',
      hidden: false,
      metadata: {
        free: true,
        opencode: {
          ...cursorModel.metadata.opencode,
          providerId: 'opencode',
          modelId: 'big-pickle',
          sourceLabel: 'OpenCode',
          accessKind: 'builtin_free',
          routeKind: 'builtin_free',
          proofState: 'not_required',
          requiresExecutionProof: false,
        },
      },
    };
    storeState.cliStatus = {
      flavor: 'agent_teams_orchestrator',
      providers: [
        {
          providerId: 'opencode',
          supported: true,
          authenticated: true,
          capabilities: { teamLaunch: true },
          models: ['opencode/big-pickle'],
          modelCatalogRefreshState: 'ready',
          modelCatalog: {
            schemaVersion: 1,
            providerId: 'opencode',
            source: 'app-server',
            status: 'ready',
            fetchedAt: '2026-07-13T00:00:00.000Z',
            staleAt: '2026-07-13T00:10:00.000Z',
            defaultModelId: null,
            defaultLaunchModel: null,
            models: [cursorModel, freeModel],
            diagnostics: { configReadState: 'ready', appServerState: 'healthy' },
          },
        },
      ],
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const onValueChange = vi.fn();

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'opencode',
          onProviderChange: () => undefined,
          value: '',
          onValueChange,
        })
      );
      await Promise.resolve();
    });

    const openCodeTab = host.querySelector<HTMLButtonElement>(
      '[data-testid="team-model-selector-provider-nav-opencode"]'
    );
    const cursorTab = host.querySelector<HTMLButtonElement>(
      '[data-testid="team-model-selector-provider-nav-cursor-acp"]'
    );
    const localModelsTab = host.querySelector<HTMLButtonElement>(
      '[data-testid="team-model-selector-provider-nav-local-models"]'
    );
    expect(openCodeTab?.getAttribute('data-state')).toBe('active');
    expect(cursorTab?.disabled).toBe(true);
    expect(cursorTab?.textContent).toContain('0');
    expect(cursorTab?.getAttribute('aria-description')).toContain('no available models');
    expect(localModelsTab?.textContent).toContain('None');

    await act(async () => {
      cursorTab?.click();
      await Promise.resolve();
    });

    expect(openCodeTab?.getAttribute('data-state')).toBe('active');
    expect(cursorTab?.getAttribute('data-state')).toBe('inactive');
    expect(onValueChange).not.toHaveBeenCalled();

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('renders OpenCode free badges and tiny model pricing from runtime catalog metadata', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.cliStatus = {
      providers: [
        {
          providerId: 'opencode',
          supported: true,
          authenticated: true,
          detailMessage: null,
          statusMessage: null,
          capabilities: {
            teamLaunch: true,
          },
          models: ['community/community-model', 'opencode/minimax-m3', 'openai/gpt-5.6'],
          modelCatalog: {
            schemaVersion: 1,
            providerId: 'opencode',
            source: 'app-server',
            status: 'ready',
            fetchedAt: '2026-05-13T00:00:00.000Z',
            staleAt: '2026-05-13T00:10:00.000Z',
            defaultModelId: null,
            defaultLaunchModel: null,
            models: [
              {
                id: 'community/community-model',
                launchModel: 'community/community-model',
                displayName: 'community-model',
                hidden: false,
                supportedReasoningEfforts: [],
                defaultReasoningEffort: null,
                inputModalities: ['text'],
                supportsPersonality: false,
                isDefault: false,
                upgrade: false,
                source: 'app-server',
                metadata: {
                  cost: { input: 0, output: 0, cache_read: 0, cache_write: 0 },
                  context: 200000,
                  limits: null,
                  free: true,
                },
              },
              {
                id: 'opencode/minimax-m3',
                launchModel: 'opencode/minimax-m3',
                displayName: 'minimax-m3',
                hidden: false,
                supportedReasoningEfforts: [],
                defaultReasoningEffort: null,
                inputModalities: ['text'],
                supportsPersonality: false,
                isDefault: false,
                upgrade: false,
                source: 'app-server',
                metadata: {
                  cost: { input: 0.3, output: 1.2, cache_read: 0.06, cache_write: 0.375 },
                  context: 200000,
                  limits: null,
                  free: false,
                },
              },
              {
                id: 'openai/gpt-5.6',
                launchModel: 'openai/gpt-5.6',
                displayName: 'gpt-5.6',
                hidden: false,
                supportedReasoningEfforts: [],
                defaultReasoningEffort: null,
                inputModalities: ['text'],
                supportsPersonality: false,
                isDefault: false,
                upgrade: false,
                source: 'app-server',
                badgeLabel: 'Free',
                metadata: {
                  cost: { input: 0, output: 0, cache_read: 0, cache_write: 0 },
                  context: 200000,
                  limits: null,
                  free: true,
                  opencode: {
                    providerId: 'openai',
                    modelId: 'gpt-5.6',
                    sourceLabel: 'OpenAI',
                    accessKind: 'credentialed',
                    routeKind: 'connected_provider',
                    proofState: 'not_required',
                    requiresExecutionProof: false,
                    reason: null,
                  },
                },
              },
            ],
            diagnostics: {
              configReadState: 'ready',
              appServerState: 'healthy',
              message: null,
              code: null,
            },
          },
        },
      ],
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'opencode',
          onProviderChange: () => undefined,
          value: '',
          onValueChange: () => undefined,
        })
      );
      await Promise.resolve();
    });

    expect(host.textContent).toContain('in Free · out Free / 1M');
    expect(host.textContent).toContain('in $0.30 · out $1.20 / 1M');
    expect(host.textContent).toContain('Free');
    const communityGroup = Array.from(
      host.querySelectorAll<HTMLElement>('[data-testid="team-model-selector-opencode-group"]')
    ).find((group) => group.querySelector('h4')?.textContent === 'Community');
    expect(
      communityGroup?.querySelector('[data-testid="team-model-selector-opencode-group-status"]')
        ?.textContent
    ).toContain('Free');
    const connectedOpenAiButton = Array.from(host.querySelectorAll('button')).find((button) =>
      button.textContent?.includes('gpt-5.6')
    );
    expect(connectedOpenAiButton?.textContent).not.toContain('Free');
    expect(
      connectedOpenAiButton?.querySelector('[data-testid="team-model-selector-model-pricing"]')
    ).toBeNull();

    const pricingRows = Array.from(
      host.querySelectorAll<HTMLElement>('[data-testid="team-model-selector-model-pricing"]')
    );
    expect(pricingRows).toHaveLength(2);
    expect(pricingRows[0]?.className).toContain('text-[10px]');
    expect(pricingRows[1]?.getAttribute('aria-description')).toContain(
      'Cache write: $0.375 per 1M tokens'
    );

    const freeBadges = host.querySelectorAll(
      '[data-testid="team-model-selector-model-free-badge"]'
    );
    expect(freeBadges).toHaveLength(1);
    expect(freeBadges[0]?.className).toContain('w-[40px]');
    expect(freeBadges[0]?.className).toContain('text-[5px]');

    const freeOnlyFilter = host.querySelector<HTMLElement>('#opencode-team-model-free-only');
    expect(freeOnlyFilter).not.toBeNull();
    await act(async () => {
      freeOnlyFilter?.click();
      await Promise.resolve();
    });
    expect(host.textContent).toContain('community-model');
    expect(host.textContent).not.toContain('minimax-m3');
    expect(host.textContent).not.toContain('gpt-5.6');

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('renders OpenCode model options from a ready catalog when runtime models are empty', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.cliStatus = {
      providers: [
        {
          providerId: 'opencode',
          supported: true,
          authenticated: true,
          detailMessage: null,
          statusMessage: null,
          capabilities: {
            teamLaunch: true,
          },
          models: [],
          modelCatalog: {
            schemaVersion: 1,
            providerId: 'opencode',
            source: 'app-server',
            status: 'ready',
            fetchedAt: '2026-05-13T00:00:00.000Z',
            staleAt: '2026-05-13T00:10:00.000Z',
            defaultModelId: 'opencode/big-pickle',
            defaultLaunchModel: 'opencode/big-pickle',
            models: [
              {
                id: 'opencode/big-pickle',
                launchModel: 'opencode/big-pickle',
                displayName: 'big-pickle',
                hidden: false,
                supportedReasoningEfforts: [],
                defaultReasoningEffort: null,
                inputModalities: ['text'],
                supportsPersonality: false,
                isDefault: true,
                upgrade: false,
                source: 'app-server',
                badgeLabel: 'Free',
              },
              {
                id: 'openai/gpt-5.4',
                launchModel: 'openai/gpt-5.4',
                displayName: 'openai/gpt-5.4',
                hidden: false,
                supportedReasoningEfforts: [],
                defaultReasoningEffort: null,
                inputModalities: ['text'],
                supportsPersonality: false,
                isDefault: false,
                upgrade: false,
                source: 'app-server',
                badgeLabel: null,
              },
            ],
            diagnostics: {
              configReadState: 'ready',
              appServerState: 'healthy',
              message: null,
              code: null,
            },
          },
        },
      ],
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        inMaterializingRoster(
          React.createElement(TeamModelSelector, {
            providerId: 'opencode',
            onProviderChange: () => undefined,
            value: '',
            onValueChange: () => undefined,
          })
        )
      );
      await Promise.resolve();
    });

    expect(host.textContent).toContain('big-pickle');
    expect(host.textContent).toContain('Defaultbig-pickle');
    expect(host.textContent).toContain('GPT-5.4');
    expect(host.textContent).not.toContain('Loading models');

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'opencode',
          onProviderChange: () => undefined,
          value: 'openai/gpt-5.4',
          onValueChange: () => undefined,
        })
      );
      await Promise.resolve();
    });
    const selectedModel = host.querySelector(
      '[data-testid="team-model-selector-model-option"][aria-pressed="true"]'
    );
    expect(selectedModel?.textContent).toContain('GPT-5.4');
    expect(selectedModel?.textContent).not.toContain('Explicit choice');
    expect(selectedModel?.getAttribute('aria-label')).not.toContain('Explicit choice');

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('keeps OpenCode runtime models visible when catalog metadata is partial', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.cliStatus = {
      providers: [
        {
          providerId: 'opencode',
          supported: true,
          authenticated: true,
          detailMessage: null,
          statusMessage: null,
          capabilities: {
            teamLaunch: true,
          },
          models: ['openai/gpt-5.4', 'openrouter/moonshotai/kimi-k2', 'opencode/big-pickle'],
          modelCatalog: {
            schemaVersion: 1,
            providerId: 'opencode',
            source: 'app-server',
            status: 'ready',
            fetchedAt: '2026-05-13T00:00:00.000Z',
            staleAt: '2026-05-13T00:10:00.000Z',
            defaultModelId: 'opencode/big-pickle',
            defaultLaunchModel: 'opencode/big-pickle',
            models: [
              {
                id: 'opencode/big-pickle',
                launchModel: 'opencode/big-pickle',
                displayName: 'big-pickle',
                hidden: false,
                supportedReasoningEfforts: [],
                defaultReasoningEffort: null,
                inputModalities: ['text'],
                supportsPersonality: false,
                isDefault: true,
                upgrade: false,
                source: 'app-server',
                badgeLabel: 'Free',
                metadata: {
                  free: true,
                  opencode: {
                    providerId: 'opencode',
                    modelId: 'big-pickle',
                    sourceLabel: 'opencode',
                    accessKind: 'builtin_free',
                    routeKind: 'builtin_free',
                    proofState: 'not_required',
                    requiresExecutionProof: false,
                    reason: null,
                  },
                },
              },
            ],
            diagnostics: {
              configReadState: 'ready',
              appServerState: 'healthy',
              message: null,
              code: null,
            },
          },
        },
      ],
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'opencode',
          onProviderChange: () => undefined,
          value: '',
          onValueChange: () => undefined,
        })
      );
      await Promise.resolve();
    });

    expect(host.textContent).toContain('big-pickle');
    expect(host.textContent).toContain('GPT-5.4');
    expect(host.textContent).toContain('moonshotai/kimi-k2');
    expect(host.textContent).toContain('OpenCode');
    expect(host.textContent).toContain('OpenAI');
    expect(host.textContent).toContain('OpenRouter');

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('renders flat OpenCode groups with shared route status and individual proof badges', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.cliStatus = {
      providers: [
        {
          providerId: 'opencode',
          supported: true,
          authenticated: true,
          detailMessage: null,
          statusMessage: null,
          capabilities: {
            teamLaunch: true,
          },
          models: [
            'cursor-acp/auto',
            'llama.cpp/qwen-test:0.5b',
            'opencode/big-pickle',
            'openrouter/moonshotai/kimi-k2',
            'deepseek/deepseek-chat',
          ],
          modelCatalog: {
            schemaVersion: 1,
            providerId: 'opencode',
            source: 'app-server',
            status: 'ready',
            fetchedAt: '2026-05-13T00:00:00.000Z',
            staleAt: '2026-05-13T00:10:00.000Z',
            defaultModelId: 'llama.cpp/qwen-test:0.5b',
            defaultLaunchModel: 'llama.cpp/qwen-test:0.5b',
            models: [
              {
                id: 'cursor-acp/auto',
                launchModel: 'cursor-acp/auto',
                displayName: 'auto',
                hidden: false,
                supportedReasoningEfforts: [],
                defaultReasoningEffort: null,
                inputModalities: ['text'],
                supportsPersonality: false,
                isDefault: false,
                upgrade: false,
                source: 'app-server',
                metadata: {
                  free: false,
                  opencode: {
                    providerId: 'cursor-acp',
                    modelId: 'auto',
                    sourceLabel: 'Cursor',
                    accessKind: 'configured_authless',
                    routeKind: 'configured_local',
                    proofState: 'verified',
                    requiresExecutionProof: false,
                    reason: null,
                  },
                },
              },
              {
                id: 'llama.cpp/qwen-test:0.5b',
                launchModel: 'llama.cpp/qwen-test:0.5b',
                displayName: 'qwen-test:0.5b',
                hidden: false,
                supportedReasoningEfforts: [],
                defaultReasoningEffort: null,
                inputModalities: ['text'],
                supportsPersonality: false,
                isDefault: true,
                upgrade: false,
                source: 'app-server',
                metadata: {
                  free: false,
                  opencode: {
                    providerId: 'llama.cpp',
                    modelId: 'qwen-test:0.5b',
                    sourceLabel: 'llama.cpp',
                    accessKind: 'configured_authless',
                    routeKind: 'configured_local',
                    proofState: 'needs_probe',
                    requiresExecutionProof: true,
                    reason: 'Execution proof required',
                  },
                },
              },
              {
                id: 'opencode/big-pickle',
                launchModel: 'opencode/big-pickle',
                displayName: 'big-pickle',
                hidden: false,
                supportedReasoningEfforts: [],
                defaultReasoningEffort: null,
                inputModalities: ['text'],
                supportsPersonality: false,
                isDefault: false,
                upgrade: false,
                source: 'app-server',
                metadata: {
                  free: true,
                  opencode: {
                    providerId: 'opencode',
                    modelId: 'big-pickle',
                    sourceLabel: 'opencode',
                    accessKind: 'builtin_free',
                    routeKind: 'builtin_free',
                    proofState: 'not_required',
                    requiresExecutionProof: false,
                    reason: null,
                  },
                },
              },
              {
                id: 'openrouter/moonshotai/kimi-k2',
                launchModel: 'openrouter/moonshotai/kimi-k2',
                displayName: 'moonshotai/kimi-k2',
                hidden: false,
                supportedReasoningEfforts: [],
                defaultReasoningEffort: null,
                inputModalities: ['text'],
                supportsPersonality: false,
                isDefault: false,
                upgrade: false,
                source: 'app-server',
                metadata: {
                  free: false,
                  opencode: {
                    providerId: 'openrouter',
                    modelId: 'moonshotai/kimi-k2',
                    sourceLabel: 'OpenRouter',
                    accessKind: 'credentialed',
                    routeKind: 'connected_provider',
                    proofState: 'not_required',
                    requiresExecutionProof: false,
                    reason: null,
                  },
                },
              },
              {
                id: 'deepseek/deepseek-chat',
                launchModel: 'deepseek/deepseek-chat',
                displayName: 'deepseek-chat',
                hidden: false,
                supportedReasoningEfforts: [],
                defaultReasoningEffort: null,
                inputModalities: ['text'],
                supportsPersonality: false,
                isDefault: false,
                upgrade: false,
                source: 'app-server',
                metadata: {
                  free: false,
                  opencode: {
                    providerId: 'deepseek',
                    modelId: 'deepseek-chat',
                    sourceLabel: 'DeepSeek',
                    accessKind: 'not_authenticated',
                    routeKind: 'catalog_provider',
                    proofState: 'not_required',
                    requiresExecutionProof: false,
                    reason: 'Provider is not connected',
                  },
                },
              },
            ],
            diagnostics: {
              configReadState: 'ready',
              appServerState: 'healthy',
              message: null,
              code: null,
            },
          },
        },
      ],
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const renderValue = async (nextValue: string): Promise<void> => {
      await act(async () => {
        root.render(
          React.createElement(TeamModelSelector, {
            providerId: 'opencode',
            onProviderChange: () => undefined,
            value: nextValue,
            onValueChange: () => undefined,
          })
        );
        await Promise.resolve();
      });
    };

    await renderValue('');

    const getSourceGroupLabels = (): string[] =>
      Array.from(
        host.querySelectorAll('[data-testid="team-model-selector-opencode-group"] h4')
      ).map((heading) => heading.textContent ?? '');
    const sourceGroupLabels = getSourceGroupLabels();
    expect(sourceGroupLabels).toEqual(
      expect.arrayContaining(['llama.cpp', 'OpenCode Zen', 'OpenRouter', 'DeepSeek'])
    );
    expect(sourceGroupLabels).not.toContain('OpenCode config');
    expect(sourceGroupLabels).not.toContain('Connected providers');
    expect(
      host.querySelector('[data-testid="team-model-selector-provider-nav-openrouter"]')
    ).not.toBeNull();
    expect(
      host.querySelector('[data-testid="team-model-selector-provider-nav-llama.cpp"]')
    ).toBeNull();

    const sourceGroups = Array.from(
      host.querySelectorAll<HTMLElement>('[data-testid="team-model-selector-opencode-group"]')
    );
    const findSourceGroup = (label: string): HTMLElement | undefined =>
      sourceGroups.find((group) => group.querySelector('h4')?.textContent === label);
    const llamaGroup = findSourceGroup('llama.cpp');
    const openCodeGroup = findSourceGroup('OpenCode Zen');
    const openRouterGroup = findSourceGroup('OpenRouter');
    const deepSeekGroup = findSourceGroup('DeepSeek');

    expect(
      llamaGroup?.querySelector('[data-testid="team-model-selector-opencode-group-status"]')
        ?.textContent
    ).toContain('Local');
    expect(llamaGroup?.querySelector('button')?.textContent).not.toContain('Local');
    expect(llamaGroup?.querySelector('button')?.textContent).not.toContain('Needs test');
    expect(
      openCodeGroup?.querySelector('[data-testid="team-model-selector-opencode-group-status"]')
        ?.textContent
    ).toContain('Free');
    expect(
      openRouterGroup?.querySelector('[data-testid="team-model-selector-opencode-group-status"]')
        ?.textContent
    ).toContain('Connected');
    expect(openRouterGroup?.querySelector('button')?.textContent).not.toContain('Connected');
    expect(
      deepSeekGroup?.querySelector('[data-testid="team-model-selector-opencode-group-status"]')
    ).toBeNull();

    const filterButton = host.querySelector<HTMLElement>(
      '[data-testid="team-model-selector-opencode-provider-filter"]'
    );
    expect(filterButton?.getAttribute('aria-label')).toBe('Filter OpenCode sources');
    expect(filterButton?.textContent).toContain('All OpenCode sources');

    const localTagFilter = host.querySelector<HTMLButtonElement>(
      '[data-testid="team-model-selector-opencode-route-tag-local"]'
    );
    const connectedTagFilter = host.querySelector<HTMLButtonElement>(
      '[data-testid="team-model-selector-opencode-route-tag-connected"]'
    );
    expect(localTagFilter?.getAttribute('aria-label')).toBe('Local: 1');
    expect(connectedTagFilter?.getAttribute('aria-label')).toBe('Connected models: 1');
    expect(localTagFilter?.getAttribute('aria-pressed')).toBe('false');

    await act(async () => {
      localTagFilter?.click();
      await Promise.resolve();
    });
    expect(getSourceGroupLabels()).toEqual(['llama.cpp']);
    expect(localTagFilter?.getAttribute('aria-pressed')).toBe('true');

    await act(async () => {
      connectedTagFilter?.click();
      await Promise.resolve();
    });
    expect(getSourceGroupLabels()).toEqual(['llama.cpp', 'OpenRouter']);

    await act(async () => {
      localTagFilter?.click();
      await Promise.resolve();
    });
    expect(getSourceGroupLabels()).toEqual(['OpenRouter']);

    await act(async () => {
      connectedTagFilter?.click();
      await Promise.resolve();
    });
    expect(getSourceGroupLabels()).toEqual(
      expect.arrayContaining(['llama.cpp', 'OpenCode Zen', 'OpenRouter', 'DeepSeek'])
    );

    await renderValue('openrouter/moonshotai/kimi-k2');

    const restoredOpenRouterGroup = Array.from(
      host.querySelectorAll<HTMLElement>('[data-testid="team-model-selector-opencode-group"]')
    ).find((group) => group.querySelector('h4')?.textContent === 'OpenRouter');
    const selectedModelButton = restoredOpenRouterGroup?.querySelector<HTMLButtonElement>(
      '[data-testid="team-model-selector-model-option"]'
    );
    expect(getSourceGroupLabels()).toEqual(['OpenRouter']);
    expect(selectedModelButton?.getAttribute('aria-pressed')).toBe('true');
    expect(selectedModelButton?.className).toContain('ring-1');
    expect(selectedModelButton?.className).toContain('ring-inset');
    expect(selectedModelButton?.className).toContain('ring-emerald-300');
    expect(selectedModelButton?.className).not.toContain('before:bg-emerald-300');
    expect(selectedModelButton?.className).toContain('border-0');
    expect(selectedModelButton?.getAttribute('title')).toBeNull();
    expect(
      selectedModelButton?.querySelector('[data-testid="team-model-selector-model-name"]')
    ).not.toBeNull();
    expect(host.querySelector('[title]')).toBeNull();

    await renderValue('llama.cpp/qwen-test:0.5b');
    const manualLocalTag = host.querySelector<HTMLButtonElement>(
      '[data-testid="team-model-selector-opencode-route-tag-local"]'
    );
    expect(manualLocalTag).not.toBeNull();
    await act(async () => {
      manualLocalTag?.click();
      await Promise.resolve();
      host
        .querySelector<HTMLButtonElement>(
          '[data-testid="team-model-selector-opencode-route-tag-local"]'
        )
        ?.click();
      await Promise.resolve();
    });
    expect(getSourceGroupLabels()).toEqual(['llama.cpp']);
    await renderValue('');
    expect(getSourceGroupLabels()).toEqual(['llama.cpp']);

    const listSourceFilterLocalProviders = vi.fn(
      async (input: RuntimeLocalProviderListInput): Promise<RuntimeLocalProviderListResponse> => ({
        schemaVersion: 1,
        runtimeId: 'opencode',
        scope: input.scope,
        providers: [
          {
            preset: {
              id: 'ollama',
              providerId: 'cursor-acp',
              displayName: 'Cursor',
              defaultBaseUrl: 'http://127.0.0.1:11434/v1',
              description: 'Source classification fixture',
              scannable: true,
            },
            providerId: 'cursor-acp',
            baseUrl: 'http://127.0.0.1:11434/v1',
            configuredModelIds: [],
            defaultModelId: null,
            isDefault: false,
            state: 'unavailable',
            liveModels: [],
            latencyMs: null,
            message: 'Unavailable',
          },
        ],
      })
    );
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        runtimeProviderManagement: {
          listLocalProviders: listSourceFilterLocalProviders,
          loadModels: vi.fn(async (input: RuntimeProviderManagementLoadModelsInput) =>
            providerModelsResponse(input.providerId)
          ),
          scanLocalProviders: vi.fn(async () => ({
            schemaVersion: 1,
            runtimeId: 'opencode',
            error: { code: 'scan-failed', message: 'Scan unavailable', recoverable: true },
          })),
        },
      } as unknown as ElectronAPI,
    });
    await renderValue('cursor-acp/auto');
    await act(async () => {
      await vi.waitFor(() => expect(listSourceFilterLocalProviders).toHaveBeenCalled());
      await Promise.resolve();
    });
    const initialOpenCodeStatus = (
      storeState.cliStatus as {
        providers: Array<{
          models: string[];
          modelCatalog: {
            models: Array<{
              launchModel: string;
              metadata: { [key: string]: unknown; opencode: Record<string, unknown> };
            }>;
          };
        }>;
      }
    ).providers[0]!;
    storeState.cliStatus = {
      providers: [
        {
          ...initialOpenCodeStatus,
          modelCatalog: {
            ...initialOpenCodeStatus.modelCatalog,
            models: initialOpenCodeStatus.modelCatalog.models.map((model) =>
              model.launchModel === 'cursor-acp/auto'
                ? {
                    ...model,
                    metadata: {
                      ...model.metadata,
                      opencode: { ...model.metadata.opencode, routeKind: 'catalog_provider' },
                    },
                  }
                : model
            ),
          },
        },
      ],
    };
    await renderValue('');
    await renderValue('cursor-acp/auto');
    await act(async () => {
      await vi.waitFor(() =>
        expect(
          host.querySelector('[data-testid="team-model-selector-opencode-provider-filter"]')
        ).not.toBeNull()
      );
    });
    const manualSourceFilter = host.querySelector<HTMLElement>(
      '[data-testid="team-model-selector-opencode-provider-filter"]'
    );
    await act(async () => {
      manualSourceFilter?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });
    const manualOpenRouterSource = document.body.querySelector<HTMLElement>(
      '[aria-label="Filter OpenRouter"]'
    );
    await act(async () => {
      manualOpenRouterSource?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });
    await renderValue('');
    expect(getSourceGroupLabels()).toEqual(['OpenRouter']);

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('refreshes the OpenCode catalog for the selected project and again when it changes', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const loadModels = vi.fn(async () =>
      providerModelsResponse('opencode', ['opencode/big-pickle'])
    );
    installLoadModelsApi(loadModels);
    const provider = {
      providerId: 'opencode',
      supported: true,
      authenticated: true,
      verificationState: 'verified',
      statusCheckOutcome: 'authoritative',
      detailMessage: null,
      statusMessage: null,
      capabilities: { teamLaunch: true, oneShot: false },
      models: [],
    };
    storeState.cliStatus = {
      flavor: 'agent_teams_orchestrator',
      providers: [provider],
    };
    storeState.cliProviderStatusByScope = {
      [getCliProviderStatusScopeKey('opencode', '/tmp/local-model-project-a')]: provider,
      [getCliProviderStatusScopeKey('opencode', '/tmp/local-model-project-b')]: provider,
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const renderForProject = async (projectPath: string): Promise<void> => {
      await act(async () => {
        root.render(
          React.createElement(TeamModelSelector, {
            providerId: 'opencode',
            onProviderChange: () => undefined,
            value: 'opencode/big-pickle',
            onValueChange: () => undefined,
            projectPath,
          })
        );
        await Promise.resolve();
      });
    };

    await renderForProject('/tmp/local-model-project-a');
    await vi.waitFor(() => expect(loadModels).toHaveBeenCalledTimes(1));
    expect(loadModels).toHaveBeenLastCalledWith(
      expect.objectContaining({
        runtimeId: 'opencode',
        providerId: 'opencode',
        projectPath: '/tmp/local-model-project-a',
      })
    );

    await renderForProject('/tmp/local-model-project-b');
    await vi.waitFor(() => expect(loadModels).toHaveBeenCalledTimes(2));
    expect(loadModels).toHaveBeenLastCalledWith(
      expect.objectContaining({
        runtimeId: 'opencode',
        providerId: 'opencode',
        projectPath: '/tmp/local-model-project-b',
      })
    );
    expect(storeState.fetchCliProviderStatus).not.toHaveBeenCalled();

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('loads OpenCode models from a healthy model-only runtime with no project selected', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const localProviderRequest = createDeferred<RuntimeLocalProviderListResponse>();
    const loadModels = vi.fn(async () =>
      providerModelsResponse('opencode', ['opencode/space-bunny-free'])
    );
    installLoadModelsApi(loadModels, () => localProviderRequest.promise);
    storeState.openCodeRuntimeStatus = {
      installed: true,
      state: 'ready',
      source: 'path',
    } as OpenCodeRuntimeStatus;
    storeState.cliStatus = {
      flavor: 'agent_teams_orchestrator',
      providers: [
        {
          providerId: 'opencode',
          supported: true,
          authenticated: false,
          verificationState: 'unknown',
          statusCheckOutcome: 'model_only',
          statusCheckErrorCode: undefined,
          modelVerificationState: 'idle',
          modelCatalogRefreshState: 'idle',
          capabilities: { teamLaunch: false, oneShot: false },
          models: [],
          modelCatalog: null,
        },
      ],
    };
    publishRuntimeProviderDirectoryCache({
      projectPath: null,
      fetchedAt: '2026-09-27T00:00:00.000Z',
      authoritative: true,
      entries: [
        {
          providerId: 'opencode',
          displayName: 'OpenCode Zen',
          state: 'connected',
          connectedAuthHint: null,
          setupKind: 'connected',
          ownership: ['managed'],
          recommended: true,
          modelCount: 1,
          authMethods: [],
          defaultModelId: null,
          sources: ['inventory'],
          sourceLabel: 'OpenCode',
          providerSource: null,
          detail: null,
          actions: [],
          metadata: {
            hasKnownModels: true,
            requiresManualConfig: false,
            supportedInlineAuth: false,
            configuredAuthless: true,
          },
        },
      ],
    });

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const onValueChange = vi.fn();
    const renderSelector = async (value: string): Promise<void> => {
      await act(async () => {
        root.render(
          React.createElement(TeamModelSelector, {
            providerId: 'opencode',
            onProviderChange: () => undefined,
            value,
            onValueChange,
          })
        );
        await Promise.resolve();
      });
    };
    await renderSelector('');
    await vi.waitFor(() =>
      expect(loadModels).toHaveBeenCalledWith(
        expect.objectContaining({ runtimeId: 'opencode', providerId: 'opencode' })
      )
    );
    await vi.waitFor(() => expect(host.textContent).toContain('space-bunny-free'));
    expect(host.textContent).not.toContain('OpenCode provider is not connected');
    expect(host.textContent).not.toContain('OpenCode status: checking runtime');
    const freeModel = Array.from(
      host.querySelectorAll<HTMLButtonElement>('[data-testid="team-model-selector-model-option"]')
    ).find((button) => button.textContent?.includes('space-bunny-free'));
    expect(freeModel).toBeDefined();
    await act(async () => {
      freeModel?.click();
      await Promise.resolve();
    });
    expect(onValueChange).toHaveBeenCalledWith('opencode/space-bunny-free');
    await renderSelector('opencode/space-bunny-free');
    expect(host.textContent).toContain('space-bunny-free');
    expect(loadModels).toHaveBeenLastCalledWith(
      expect.objectContaining({ providerId: 'opencode' })
    );
  });

  it('loads a cold connected provider only after that provider tab is selected', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const projectPath = '/tmp/empty-scoped-catalog-project';
    const catalogRequest = createDeferred<RuntimeProviderManagementModelsResponse>();
    const loadModels = vi.fn((input: RuntimeProviderManagementLoadModelsInput) =>
      input.providerId === 'opencode'
        ? Promise.resolve(providerModelsResponse('opencode', []))
        : catalogRequest.promise
    );
    installLoadModelsApi(loadModels);
    const emptyScopedProvider = {
      providerId: 'opencode',
      supported: true,
      authenticated: true,
      verificationState: 'verified',
      statusCheckOutcome: 'authoritative',
      capabilities: { teamLaunch: true, oneShot: false },
      models: [],
      modelCatalogRefreshState: 'ready',
      modelCatalog: {
        schemaVersion: 1,
        providerId: 'opencode',
        source: 'app-server',
        status: 'ready',
        fetchedAt: '2026-07-20T12:00:00.000Z',
        staleAt: '2099-07-20T12:10:00.000Z',
        defaultModelId: null,
        defaultLaunchModel: null,
        models: [],
        diagnostics: { configReadState: 'ready', appServerState: 'healthy' },
      },
      modelVerificationState: 'verified',
      modelAvailability: [],
    };
    storeState.cliStatus = {
      flavor: 'agent_teams_orchestrator',
      providers: [emptyScopedProvider],
    };
    storeState.cliProviderStatusByScope[getCliProviderStatusScopeKey('opencode', projectPath)] =
      emptyScopedProvider;
    publishRuntimeProviderDirectoryCache({
      projectPath: null,
      fetchedAt: '2026-07-20T12:00:00.000Z',
      authoritative: true,
      entries: [
        {
          providerId: 'openrouter',
          displayName: 'OpenRouter',
          state: 'connected',
          connectedAuthHint: 'api',
          setupKind: 'connected',
          ownership: ['managed'],
          recommended: false,
          modelCount: 268,
          authMethods: ['api'],
          defaultModelId: null,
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
        },
      ],
    });

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'opencode',
          onProviderChange: () => undefined,
          value: '',
          onValueChange: () => undefined,
          projectPath,
        })
      );
      await Promise.resolve();
    });
    const openRouterTab = host.querySelector<HTMLButtonElement>(
      '[data-testid="team-model-selector-provider-nav-openrouter"]'
    );
    expect(openRouterTab).not.toBeNull();
    expect(openRouterTab?.hasAttribute('disabled')).toBe(false);
    expect(loadModels).toHaveBeenCalledWith(
      expect.objectContaining({ runtimeId: 'opencode', providerId: 'opencode', projectPath })
    );
    expect(loadModels).not.toHaveBeenCalledWith(
      expect.objectContaining({ providerId: 'openrouter' })
    );
    expect(openRouterTab?.textContent).toContain('?');
    expect(openRouterTab?.getAttribute('aria-description')).toContain(
      'model count is available after opening this source'
    );

    await act(async () => {
      openRouterTab?.click();
      await Promise.resolve();
    });
    expect(loadModels).toHaveBeenCalledWith(
      expect.objectContaining({
        runtimeId: 'opencode',
        providerId: 'openrouter',
        projectPath,
      })
    );
    expect(host.querySelector('[data-tabs-value="opencode-source:openrouter"]')).not.toBeNull();
    expect(host.textContent).toContain('Syncing models');
    expect(storeState.fetchCliProviderStatus).not.toHaveBeenCalled();

    await resolveDeferred(catalogRequest, providerModelsResponse('openrouter', []));
    await vi.waitFor(() => expect(openRouterTab?.disabled).toBe(true));
    expect(openRouterTab?.textContent).toContain('0');
    expect(openRouterTab?.getAttribute('aria-description')).toContain('no available models');

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('keeps the dashboard OpenCode catalog visible while the project-scoped probe is still loading', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const catalogRequest = createDeferred<RuntimeProviderManagementModelsResponse>();
    installLoadModelsApi(vi.fn(() => catalogRequest.promise));
    const openRouterModel = {
      id: 'openrouter/moonshotai/kimi-k2.6',
      launchModel: 'openrouter/moonshotai/kimi-k2.6',
      displayName: 'moonshotai/kimi-k2.6',
      hidden: false,
      supportedReasoningEfforts: [],
      defaultReasoningEffort: null,
      inputModalities: ['text'],
      supportsPersonality: false,
      isDefault: false,
      upgrade: false,
      source: 'app-server',
      metadata: {
        free: false,
        opencode: {
          providerId: 'openrouter',
          modelId: 'moonshotai/kimi-k2.6',
          sourceLabel: 'OpenRouter',
          accessKind: 'connected',
          routeKind: 'connected_provider',
          proofState: 'not_required',
          requiresExecutionProof: false,
          reason: null,
        },
      },
    };
    storeState.openCodeRuntimeStatus = {
      installed: true,
      binaryPath: '/usr/local/bin/opencode',
      source: 'path',
      state: 'ready',
    };
    storeState.cliStatus = {
      flavor: 'agent_teams_orchestrator',
      providers: [
        {
          providerId: 'opencode',
          supported: true,
          authenticated: true,
          verificationState: 'verified',
          statusCheckOutcome: 'authoritative',
          capabilities: { teamLaunch: true, oneShot: false },
          models: [openRouterModel.launchModel],
          modelCatalogRefreshState: 'ready',
          modelCatalog: {
            schemaVersion: 1,
            providerId: 'opencode',
            source: 'app-server',
            status: 'ready',
            fetchedAt: '2026-07-20T11:59:00.000Z',
            staleAt: '2099-07-20T12:10:00.000Z',
            defaultModelId: null,
            defaultLaunchModel: null,
            models: [openRouterModel],
            diagnostics: { configReadState: 'ready', appServerState: 'healthy' },
          },
          modelVerificationState: 'idle',
          modelAvailability: [],
        },
      ],
    };
    publishRuntimeProviderDirectoryCache({
      projectPath: null,
      fetchedAt: '2026-07-20T12:00:00.000Z',
      authoritative: true,
      entries: [
        {
          providerId: 'openrouter',
          displayName: 'OpenRouter',
          state: 'connected',
          connectedAuthHint: 'api',
          setupKind: 'connected',
          ownership: ['managed'],
          recommended: false,
          modelCount: 12,
          authMethods: ['api'],
          defaultModelId: null,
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
        },
      ],
    });

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'opencode',
          onProviderChange: () => undefined,
          value: openRouterModel.launchModel,
          onValueChange: () => undefined,
          projectPath: '/tmp/project-probe-pending',
        })
      );
      await Promise.resolve();
    });

    const openRouterTab = host.querySelector<HTMLButtonElement>(
      '[data-testid="team-model-selector-provider-nav-openrouter"]'
    );
    expect(openRouterTab).not.toBeNull();
    expect(openRouterTab?.textContent).toContain('1');
    expect(openRouterTab?.textContent).not.toContain('0');
    expect(host.textContent).toContain('moonshotai/kimi-k2.6');
    expect(host.textContent).not.toContain('OpenCode is not ready for team launch');
    expect(storeState.fetchCliProviderStatus).toHaveBeenCalledWith('opencode', {
      silent: true,
      checkReason: 'launch_preflight',
      projectPath: '/tmp/project-probe-pending',
    });

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('does not flash connected OpenCode source zeros when the dashboard catalog is still missing', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    installLoadModelsApi(vi.fn().mockResolvedValue(providerModelsResponse('openrouter', [])));
    storeState.openCodeRuntimeStatus = {
      installed: true,
      binaryPath: '/opt/homebrew/bin/opencode',
      source: 'path',
      state: 'ready',
    };
    storeState.cliStatus = {
      flavor: 'agent_teams_orchestrator',
      providers: [
        {
          providerId: 'opencode',
          supported: false,
          authenticated: false,
          verificationState: 'error',
          statusCheckOutcome: 'transient_error',
          statusCheckErrorCode: 'runtime_missing',
          capabilities: { teamLaunch: false, oneShot: false },
          models: [],
          modelCatalogRefreshState: 'idle',
          modelCatalog: null,
          modelVerificationState: 'idle',
          modelAvailability: [],
        },
      ],
    };
    publishRuntimeProviderDirectoryCache({
      projectPath: null,
      fetchedAt: '2026-07-20T12:00:00.000Z',
      authoritative: true,
      entries: [
        {
          providerId: 'openrouter',
          displayName: 'OpenRouter',
          state: 'connected',
          connectedAuthHint: 'api',
          setupKind: 'connected',
          ownership: ['managed'],
          recommended: false,
          modelCount: 12,
          authMethods: ['api'],
          defaultModelId: null,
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
        },
      ],
    });

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'anthropic',
          onProviderChange: () => undefined,
          value: 'claude-opus-4-8',
          onValueChange: () => undefined,
          projectPath: '/tmp/sandbox-project',
        })
      );
      await Promise.resolve();
    });

    const openRouterTab = host.querySelector<HTMLButtonElement>(
      '[data-testid="team-model-selector-provider-nav-openrouter"]'
    );
    expect(openRouterTab).not.toBeNull();
    expect(openRouterTab?.querySelector('.animate-spin')).not.toBeNull();
    expect(openRouterTab?.textContent).toContain('Loading models');
    expect(openRouterTab?.textContent).not.toMatch(/Connected provider,\s*0/);
    expect(openRouterTab?.getAttribute('aria-description')).toContain('Loading models');

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('keeps the global OpenCode catalog visible and offers retry when a project refresh fails', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const retryRequest = createDeferred<RuntimeProviderManagementModelsResponse>();
    const loadModels = vi
      .fn()
      .mockRejectedValueOnce(new Error('provider catalog timed out'))
      .mockImplementationOnce(() => retryRequest.promise);
    installLoadModelsApi(loadModels);
    const openRouterModel = {
      id: 'openrouter/moonshotai/kimi-k2.6',
      launchModel: 'openrouter/moonshotai/kimi-k2.6',
      displayName: 'moonshotai/kimi-k2.6',
      hidden: false,
      supportedReasoningEfforts: [],
      defaultReasoningEffort: null,
      inputModalities: ['text'],
      supportsPersonality: false,
      isDefault: false,
      upgrade: false,
      source: 'app-server',
      metadata: {
        free: false,
        opencode: {
          providerId: 'openrouter',
          modelId: 'moonshotai/kimi-k2.6',
          sourceLabel: 'OpenRouter',
          accessKind: 'connected',
          routeKind: 'connected_provider',
          proofState: 'not_required',
          requiresExecutionProof: false,
          reason: null,
        },
      },
    };
    const globalProvider = {
      providerId: 'opencode',
      supported: true,
      authenticated: true,
      verificationState: 'verified',
      statusCheckOutcome: 'authoritative',
      capabilities: { teamLaunch: true, oneShot: false },
      models: [openRouterModel.launchModel],
      modelCatalogRefreshState: 'ready',
      modelCatalog: {
        schemaVersion: 1,
        providerId: 'opencode',
        source: 'app-server',
        status: 'ready',
        fetchedAt: '2026-07-20T11:59:00.000Z',
        staleAt: '2026-07-20T12:10:00.000Z',
        defaultModelId: null,
        defaultLaunchModel: null,
        models: [openRouterModel],
        diagnostics: { configReadState: 'ready', appServerState: 'healthy' },
      },
      modelVerificationState: 'idle',
      modelAvailability: [],
    };
    storeState.cliStatus = {
      flavor: 'agent_teams_orchestrator',
      providers: [globalProvider],
    };
    storeState.cliProviderStatusByScope[
      getCliProviderStatusScopeKey('opencode', '/tmp/failed-project-refresh')
    ] = {
      ...globalProvider,
      supported: false,
      authenticated: false,
      verificationState: 'error',
      statusCheckOutcome: 'transient_error',
      statusCheckErrorCode: 'partial_response',
      capabilities: { ...globalProvider.capabilities, teamLaunch: false },
      modelCatalogRefreshState: 'error',
    };
    publishRuntimeProviderDirectoryCache({
      projectPath: null,
      fetchedAt: '2026-07-20T12:00:00.000Z',
      authoritative: true,
      entries: [
        {
          providerId: 'github-copilot',
          displayName: 'GitHub Copilot',
          state: 'connected',
          connectedAuthHint: 'oauth',
          setupKind: 'connected',
          ownership: ['managed'],
          recommended: false,
          modelCount: 4,
          authMethods: ['oauth'],
          defaultModelId: null,
          sources: ['inventory'],
          sourceLabel: 'OpenCode',
          providerSource: null,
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
    });

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'opencode',
          onProviderChange: () => undefined,
          value: openRouterModel.launchModel,
          onValueChange: () => undefined,
          projectPath: '/tmp/failed-project-refresh',
        })
      );
      await Promise.resolve();
    });
    await vi.waitFor(() =>
      expect(
        host.querySelector('[data-testid="team-model-selector-opencode-catalog-refresh-error"]')
      ).not.toBeNull()
    );

    expect(
      host.querySelector('[data-testid="team-model-selector-provider-nav-openrouter"]')
    ).not.toBeNull();
    const copilotTab = host.querySelector<HTMLButtonElement>(
      '[data-testid="team-model-selector-provider-nav-github-copilot"]'
    );
    expect(copilotTab?.getAttribute('aria-description')).toContain(
      'model count is available after opening this source'
    );
    expect(copilotTab?.textContent).toContain('?');
    expect(host.textContent).toContain('moonshotai/kimi-k2.6');

    expect(loadModels).toHaveBeenCalledTimes(1);
    expect(loadModels).toHaveBeenCalledWith(
      expect.objectContaining({
        providerId: 'openrouter',
        projectPath: '/tmp/failed-project-refresh',
      })
    );
    expect(storeState.fetchCliProviderStatus).not.toHaveBeenCalled();
    expect(
      host.querySelector('[data-testid="team-model-selector-provider-nav-openrouter"]')
    ).not.toBeNull();
    expect(host.textContent).toContain('moonshotai/kimi-k2.6');
    const refreshError = host.querySelector(
      '[data-testid="team-model-selector-opencode-catalog-refresh-error"]'
    );
    expect(refreshError?.textContent).toContain('OpenCode models could not be refreshed');
    expect(refreshError?.textContent).toContain(
      'Provider connections are known from the dashboard'
    );
    expect(refreshError?.textContent).toContain('The last loaded model catalog remains visible');

    const retryButton = Array.from(refreshError?.querySelectorAll('button') ?? []).find(
      (button) => button.textContent?.trim() === 'Retry'
    );
    await act(async () => {
      retryButton?.click();
      await Promise.resolve();
    });
    expect(loadModels).toHaveBeenCalledTimes(2);
    expect(
      host.querySelector('[data-testid="team-model-selector-opencode-catalog-refresh-error"]')
    ).toBeNull();

    await resolveDeferred(
      retryRequest,
      providerModelsResponse('openrouter', [openRouterModel.launchModel])
    );
    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it.each([
    ['confirms', true],
    ['does not confirm', false],
  ])(
    'fences a custom local selection while the next project authority %s it',
    async (_authority, projectBHasCustomProvider) => {
      vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
      const localModelId = 'corp-local/model';
      const customLocalProvider = {
        preset: {
          id: 'custom' as const,
          providerId: 'corp-local',
          displayName: 'Corporate Local',
          defaultBaseUrl: 'http://127.0.0.1:4444/v1',
          description: 'Test-only custom local provider',
          scannable: false,
        },
        providerId: 'corp-local',
        baseUrl: 'http://127.0.0.1:4444/v1',
        configuredModelIds: ['model'],
        defaultModelId: 'model',
        isDefault: true,
        state: 'available' as const,
        liveModels: [{ id: 'model', displayName: 'model' }],
        latencyMs: 1,
        message: 'Connected',
      };
      const loadModels = vi.fn(
        () => new Promise<RuntimeProviderManagementModelsResponse>(() => undefined)
      );
      const projectBLocalLookup = createDeferred<RuntimeLocalProviderListResponse>();
      const listLocalProviders = vi.fn(
        async (input: { scope: 'global' | 'project'; projectPath?: string | null }) => {
          if (input.scope === 'project' && input.projectPath === '/tmp/local-model-project-b') {
            return projectBLocalLookup.promise;
          }
          return {
            schemaVersion: 1 as const,
            runtimeId: 'opencode' as const,
            scope: input.scope,
            providers:
              input.scope === 'project' && input.projectPath === '/tmp/local-model-project-a'
                ? [
                    {
                      preset: {
                        id: 'lm-studio' as const,
                        providerId: 'lmstudio',
                        displayName: 'LM Studio',
                        defaultBaseUrl: 'http://127.0.0.1:1234/v1',
                        description: 'Local test provider',
                        scannable: true,
                      },
                      providerId: 'lmstudio',
                      baseUrl: 'http://127.0.0.1:1234/v1',
                      configuredModelIds: [
                        'qwen-test:0.5b',
                        'nomic-embed-text:latest',
                        'stale-chat:latest',
                      ],
                      defaultModelId: 'qwen-test:0.5b',
                      isDefault: true,
                      state: 'available' as const,
                      liveModels: [{ id: 'qwen-test:0.5b', displayName: 'qwen-test:0.5b' }],
                      latencyMs: 4,
                      message: 'Connected',
                    },
                    customLocalProvider,
                  ]
                : [],
          };
        }
      );
      Object.defineProperty(window, 'electronAPI', {
        configurable: true,
        value: { runtimeProviderManagement: { listLocalProviders, loadModels } },
      });
      storeState.cliStatus = {
        flavor: 'agent_teams_orchestrator',
        providers: [
          {
            providerId: 'opencode',
            supported: true,
            authenticated: true,
            detailMessage: null,
            statusMessage: null,
            capabilities: { teamLaunch: true, oneShot: false },
            models: [localModelId, 'openrouter/moonshotai/kimi-k2'],
            modelCatalogRefreshState: 'ready',
            modelCatalog: {
              schemaVersion: 1,
              providerId: 'opencode',
              source: 'app-server',
              status: 'ready',
              fetchedAt: '2026-07-19T00:00:00.000Z',
              staleAt: '2026-07-19T00:10:00.000Z',
              defaultModelId: localModelId,
              defaultLaunchModel: localModelId,
              models: [
                {
                  id: localModelId,
                  launchModel: localModelId,
                  displayName: 'model',
                  hidden: false,
                  supportedReasoningEfforts: [],
                  defaultReasoningEffort: null,
                  inputModalities: ['text'],
                  supportsPersonality: false,
                  isDefault: true,
                  upgrade: false,
                  source: 'app-server',
                  metadata: {
                    opencode: {
                      providerId: 'corp-local',
                      modelId: 'model',
                      sourceLabel: 'Corporate Local',
                      accessKind: 'configured_authless',
                      routeKind: 'configured_local',
                      proofState: 'needs_probe',
                      requiresExecutionProof: true,
                      reason: null,
                    },
                  },
                },
                {
                  id: 'openrouter/moonshotai/kimi-k2',
                  launchModel: 'openrouter/moonshotai/kimi-k2',
                  displayName: 'moonshotai/kimi-k2',
                  hidden: false,
                  supportedReasoningEfforts: [],
                  defaultReasoningEffort: null,
                  inputModalities: ['text'],
                  supportsPersonality: false,
                  isDefault: false,
                  upgrade: false,
                  source: 'app-server',
                  metadata: {
                    opencode: {
                      providerId: 'openrouter',
                      modelId: 'moonshotai/kimi-k2',
                      sourceLabel: 'OpenRouter',
                      accessKind: 'connected',
                      routeKind: 'remote',
                      proofState: 'verified',
                      requiresExecutionProof: false,
                      reason: null,
                    },
                  },
                },
              ],
              diagnostics: {
                configReadState: 'ready',
                appServerState: 'healthy',
                message: null,
                code: null,
              },
            },
          },
        ],
      };
      const openCodeProvider = (storeState.cliStatus as { providers: [unknown] }).providers[0];
      storeState.cliProviderStatusByScope = {
        [getCliProviderStatusScopeKey('opencode', '/tmp/local-model-project-a')]: openCodeProvider,
        [getCliProviderStatusScopeKey('opencode', '/tmp/local-model-project-b')]: openCodeProvider,
      };

      const onValueChange = vi.fn();
      const host = document.createElement('div');
      document.body.appendChild(host);
      const root = createRoot(host);
      const renderForProject = async (
        projectPath: string,
        providerId: 'anthropic' | 'opencode' = 'opencode',
        value = localModelId
      ): Promise<void> => {
        await act(async () => {
          root.render(
            React.createElement(TeamModelSelector, {
              providerId,
              onProviderChange: () => undefined,
              value,
              onValueChange,
              projectPath,
            })
          );
          await Promise.resolve();
          await Promise.resolve();
        });
      };

      await renderForProject('/tmp/local-model-project-a', 'anthropic', '');
      expect(
        host.querySelector('[data-testid="team-model-selector-provider-nav-local-models"]')
          ?.textContent
      ).toContain('2 detected · 4 configured');

      await renderForProject('/tmp/local-model-project-a');
      expect(host.textContent).toContain('qwen-test:0.5b');
      expect(
        host.querySelector('[data-testid="team-model-selector-opencode-source-loading-skeleton"]')
      ).toBeNull();
      expect(loadModels).not.toHaveBeenCalled();
      expect(host.textContent).toContain('nomic-embed-text:latest');
      expect(host.textContent).toContain('stale-chat:latest');
      expect(
        host.querySelector(
          '[data-testid="team-model-selector-local-model-status-needs_verification"]'
        )
      ).not.toBeNull();
      expect(
        host.querySelectorAll('[data-testid="team-model-selector-local-model-status-incompatible"]')
      ).toHaveLength(2);
      await renderForProject(
        '/tmp/local-model-project-a',
        'opencode',
        'lmstudio/stale-chat:latest'
      );
      const selectedRetryModel = Array.from(
        host.querySelectorAll<HTMLButtonElement>('[data-testid="team-model-selector-model-option"]')
      ).find((option) => option.textContent?.includes('stale-chat:latest'));
      expect(selectedRetryModel?.getAttribute('aria-pressed')).toBeNull();
      expect(selectedRetryModel?.getAttribute('aria-current')).toBe('true');
      await renderForProject('/tmp/local-model-project-a');
      expect(host.textContent).not.toContain('Needs test');
      expect(onValueChange).not.toHaveBeenCalledWith('');
      expect(
        host
          .querySelector('[data-testid="runtime-provider-logo-lmstudio"] img')
          ?.getAttribute('src')
      ).toContain('lm-studio-icon-color.svg');
      const localModelsTab = host.querySelector<HTMLButtonElement>(
        '[data-testid="team-model-selector-provider-nav-local-models"]'
      );
      const openCodeTab = host.querySelector<HTMLButtonElement>(
        '[data-testid="team-model-selector-provider-nav-opencode"]'
      );
      expect(localModelsTab?.getAttribute('data-state')).toBe('active');
      expect(openCodeTab?.getAttribute('data-state')).toBe('inactive');
      expect(host.querySelector('[data-testid="team-model-selector-model-search"]')).not.toBeNull();
      expect(
        host
          .querySelector('[data-testid="team-model-selector-opencode-route-tag-local"]')
          ?.getAttribute('aria-pressed')
      ).toBe('true');
      expect(host.textContent).not.toContain('More');

      await act(async () => {
        openCodeTab?.click();
        await Promise.resolve();
      });
      expect(host.querySelector('[data-tabs-value="opencode"]')).not.toBeNull();

      await act(async () => {
        localModelsTab?.click();
        await Promise.resolve();
      });
      expect(host.querySelector('[data-tabs-value="opencode-local-models"]')).not.toBeNull();
      expect(onValueChange).not.toHaveBeenCalledWith('');

      await renderForProject(
        '/tmp/local-model-project-a',
        'opencode',
        'openrouter/moonshotai/kimi-k2'
      );
      onValueChange.mockClear();
      const localModelsTabWithRemoteSelection = host.querySelector<HTMLButtonElement>(
        '[data-testid="team-model-selector-provider-nav-local-models"]'
      );
      await act(async () => {
        localModelsTabWithRemoteSelection?.click();
        await Promise.resolve();
      });
      expect(host.querySelector('[data-tabs-value="opencode-local-models"]')).not.toBeNull();
      expect(onValueChange).not.toHaveBeenCalledWith('');

      await renderForProject('/tmp/local-model-project-a');
      const selectedLocalRouteTag = host.querySelector<HTMLButtonElement>(
        '[data-testid="team-model-selector-opencode-route-tag-local"]'
      );
      expect(selectedLocalRouteTag?.getAttribute('aria-pressed')).toBe('true');
      await act(async () => {
        selectedLocalRouteTag?.click();
        await Promise.resolve();
      });
      expect(selectedLocalRouteTag?.getAttribute('aria-pressed')).toBe('false');
      loadModels.mockClear();
      await renderForProject('/tmp/local-model-project-b');
      const pendingLocalOption = Array.from(
        host.querySelectorAll<HTMLElement>('[data-testid="team-model-selector-model-option"]')
      ).find((option) => option.textContent?.includes('Corporate Local'));
      expect(pendingLocalOption).toBeUndefined();
      expect(loadModels).not.toHaveBeenCalled();
      expect(onValueChange).not.toHaveBeenCalledWith('');

      await resolveDeferred(projectBLocalLookup, {
        schemaVersion: 1,
        runtimeId: 'opencode',
        scope: 'project',
        providers: projectBHasCustomProvider ? [customLocalProvider] : [],
      });
      if (projectBHasCustomProvider) {
        expect(onValueChange).not.toHaveBeenCalledWith('');
        expect(loadModels).not.toHaveBeenCalled();
      } else {
        await vi.waitFor(() => expect(loadModels).toHaveBeenCalledTimes(1));
        await vi.waitFor(() => expect(onValueChange).toHaveBeenCalledWith(''));
      }

      await act(async () => {
        root.unmount();
        await Promise.resolve();
      });
    }
  );

  it('discovers, deep-tests, and assigns a custom Ollama Qwen without a duplicate probe', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const qwenProjectPath = '/workspace/ollama-qwen-e2e';
    const lanBaseUrl = ['http', '://ollama.local:11434/v1'].join('');
    const ollamaProvider = {
      preset: {
        id: 'ollama' as const,
        providerId: 'ollama',
        displayName: 'Ollama',
        defaultBaseUrl: 'http://127.0.0.1:11434/v1',
        description: 'Local Ollama',
        scannable: true,
      },
      providerId: 'ollama',
      baseUrl: lanBaseUrl,
      configuredModelIds: ['llama3.2:latest'],
      defaultModelId: 'llama3.2:latest',
      isDefault: false,
      state: 'available' as const,
      liveModels: [
        { id: 'llama3.2:latest', displayName: 'llama3.2:latest' },
        { id: 'qwen3-30b-32k', displayName: 'qwen3-30b-32k' },
        { id: 'gemma3:27b', displayName: 'gemma3:27b' },
      ],
      latencyMs: 5,
      message: 'Connected.',
      privateNetworkApproved: true,
    };
    let projectConfigured = false;
    const listLocalProviders = vi.fn(
      (input: { scope: 'global' | 'project'; projectPath?: string | null }) =>
        Promise.resolve({
          schemaVersion: 1 as const,
          runtimeId: 'opencode' as const,
          scope: input.scope,
          providers:
            input.scope === 'global'
              ? [ollamaProvider]
              : projectConfigured
                ? [
                    {
                      ...ollamaProvider,
                      configuredModelIds: ['llama3.2:latest', 'qwen3-30b-32k'],
                      defaultModelId: 'qwen3-30b-32k',
                      privateNetworkApproved: true,
                    },
                  ]
                : [],
        })
    );
    const scanLocalProviders = vi.fn(() =>
      Promise.resolve({
        schemaVersion: 1 as const,
        runtimeId: 'opencode' as const,
        probes: [
          {
            preset: ollamaProvider.preset,
            providerId: ollamaProvider.providerId,
            baseUrl: ollamaProvider.baseUrl,
            state: 'available' as const,
            models: ollamaProvider.liveModels,
            latencyMs: 5,
            message: 'Connected.',
          },
        ],
      })
    );
    const configureLocalProvider = vi.fn(() => {
      projectConfigured = true;
      return Promise.resolve({
        schemaVersion: 1 as const,
        runtimeId: 'opencode' as const,
        configuration: {
          providerId: 'ollama',
          baseUrl: ollamaProvider.baseUrl,
          modelIds: ['llama3.2:latest', 'qwen3-30b-32k'],
          defaultModelId: 'qwen3-30b-32k',
          modelRoute: 'ollama/qwen3-30b-32k',
          configPath: `${qwenProjectPath}/opencode.json`,
          scope: 'project' as const,
          setAsDefault: false,
        },
      });
    });
    const prepareProvisioning = vi.fn(() => Promise.resolve({ ready: true, message: 'Ready.' }));
    const testModel = vi.fn(() =>
      Promise.resolve({
        schemaVersion: 1 as const,
        runtimeId: 'opencode' as const,
        result: {
          providerId: 'ollama',
          modelId: 'ollama/qwen3-30b-32k',
          ok: true,
          availability: 'available' as const,
          message: 'Verified.',
          diagnostics: [],
        },
      })
    );
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        runtimeProviderManagement: {
          listLocalProviders,
          scanLocalProviders,
          configureLocalProvider,
          testModel,
        },
        teams: { prepareProvisioning },
      },
    });
    storeState.cliStatus = {
      flavor: 'agent_teams_orchestrator',
      providers: [
        {
          providerId: 'opencode',
          supported: true,
          authenticated: true,
          capabilities: { teamLaunch: true, oneShot: false },
          models: [],
          modelCatalogRefreshState: 'ready',
          modelCatalog: {
            schemaVersion: 1,
            providerId: 'opencode',
            source: 'app-server',
            status: 'ready',
            fetchedAt: '2026-07-29T00:00:00.000Z',
            staleAt: '2099-07-29T00:10:00.000Z',
            defaultModelId: null,
            defaultLaunchModel: null,
            models: [],
            diagnostics: { configReadState: 'ready', appServerState: 'healthy' },
          },
        },
      ],
    };

    const onValueChange = vi.fn();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const renderSelector = async (selectedProjectPath: string): Promise<void> => {
      await act(async () => {
        root.render(
          React.createElement(TeamModelSelector, {
            providerId: 'opencode',
            onProviderChange: () => undefined,
            value: '',
            onValueChange,
            projectPath: selectedProjectPath,
          })
        );
        await Promise.resolve();
      });
    };
    await renderSelector(qwenProjectPath);
    await vi.waitFor(() => expect(host.textContent).toContain('qwen3-30b-32k'));

    expect(host.textContent).toContain('gemma3:27b');
    expect(host.textContent).toContain('Installed in Ollama · Not added to this project');
    expect(host.textContent).toContain('Add and test');
    expect(
      host.querySelector('[data-testid="team-model-selector-provider-nav-local-models"]')
        ?.textContent
    ).toContain('3 detected · 1 configured');
    let qwenButton = Array.from(
      host.querySelectorAll<HTMLButtonElement>('[data-testid="team-model-selector-model-option"]')
    ).find((button) => button.textContent?.includes('qwen3-30b-32k'));
    storeState.fetchCliProviderStatus.mockClear();

    await act(async () => {
      qwenButton?.click();
      await Promise.resolve();
    });
    expect(configureLocalProvider).not.toHaveBeenCalled();
    const privateNetworkDialog = document.body.querySelector(
      '[data-testid="team-model-selector-private-network-dialog"]'
    );
    expect(privateNetworkDialog?.textContent).toContain('Allow this local network server?');
    expect(privateNetworkDialog?.textContent).toContain(lanBaseUrl);
    const confirmPrivateNetworkTarget = async (): Promise<void> => {
      const approveButton = document.body.querySelector<HTMLButtonElement>(
        '[data-testid="team-model-selector-private-network-approve"]'
      );
      expect(approveButton?.disabled).toBe(true);
      const approvalCheckbox = document.body.querySelector<HTMLElement>(
        '#runtime-local-provider-private-network'
      );
      await act(async () => {
        approvalCheckbox?.click();
        await Promise.resolve();
      });
      expect(approveButton?.disabled).toBe(false);
      await act(async () => {
        approveButton?.click();
        await Promise.resolve();
      });
    };

    await renderSelector(`${qwenProjectPath}-other`);
    await confirmPrivateNetworkTarget();
    expect(configureLocalProvider).not.toHaveBeenCalled();

    await renderSelector(qwenProjectPath);
    await vi.waitFor(() => expect(host.textContent).toContain('qwen3-30b-32k'));
    storeState.fetchCliProviderStatus.mockClear();
    qwenButton = Array.from(
      host.querySelectorAll<HTMLButtonElement>('[data-testid="team-model-selector-model-option"]')
    ).find((button) => button.textContent?.includes('qwen3-30b-32k'));
    await act(async () => {
      qwenButton?.click();
      await Promise.resolve();
    });
    await confirmPrivateNetworkTarget();
    await vi.waitFor(() => expect(onValueChange).toHaveBeenCalledWith('ollama/qwen3-30b-32k'));

    expect(configureLocalProvider).toHaveBeenCalledWith(
      expect.objectContaining({
        scope: 'project',
        projectPath: qwenProjectPath,
        defaultModelId: 'qwen3-30b-32k',
        modelIds: ['llama3.2:latest', 'qwen3-30b-32k'],
        preserveAvailableConfiguredModels: true,
        setAsDefault: false,
        allowPrivateNetwork: true,
      })
    );
    expect(prepareProvisioning).toHaveBeenCalledWith(
      qwenProjectPath,
      'opencode',
      ['opencode'],
      ['ollama/qwen3-30b-32k'],
      false,
      'deep'
    );
    expect(testModel).not.toHaveBeenCalled();
    expect(storeState.fetchCliProviderStatus).toHaveBeenCalled();

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  it('filters OpenCode model groups by selected source providers', async () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    storeState.cliStatus = {
      providers: [
        {
          providerId: 'opencode',
          supported: true,
          authenticated: true,
          detailMessage: null,
          statusMessage: null,
          capabilities: {
            teamLaunch: true,
          },
          models: ['openai/gpt-5.4', 'openrouter/moonshotai/kimi-k2', 'opencode/big-pickle'],
        },
      ],
    };

    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);

    await act(async () => {
      root.render(
        React.createElement(TeamModelSelector, {
          providerId: 'opencode',
          onProviderChange: () => undefined,
          value: '',
          onValueChange: () => undefined,
        })
      );
      await Promise.resolve();
    });

    const filterButton = host.querySelector(
      '[data-testid="team-model-selector-opencode-provider-filter"]'
    );
    expect(filterButton).toBeTruthy();

    await act(async () => {
      filterButton?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });

    const openRouterCheckbox = document.body.querySelector<HTMLElement>(
      '[aria-label="Filter OpenRouter"]'
    );
    expect(openRouterCheckbox).toBeTruthy();
    expect(
      openRouterCheckbox?.parentElement?.querySelector(
        '[data-testid="runtime-provider-logo-openrouter"]'
      )
    ).not.toBeNull();
    const openAiCheckbox = document.body.querySelector<HTMLElement>('[aria-label="Filter OpenAI"]');
    expect(
      openAiCheckbox?.parentElement?.querySelector('[data-testid="runtime-provider-logo-openai"]')
    ).not.toBeNull();

    await act(async () => {
      openRouterCheckbox?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });

    expect(host.textContent).toContain('moonshotai/kimi-k2');
    expect(host.textContent).toContain('OpenRouter');
    expect(host.textContent).not.toContain('GPT-5.4');
    expect(host.textContent).not.toContain('OpenAI');
    const optionTexts = Array.from(
      host.querySelectorAll('[data-testid="team-model-selector-model-option"]')
    ).map((option) => option.textContent?.trim() ?? '');
    expect(optionTexts.some((text) => text.startsWith('big-pickle'))).toBe(false);
    // Default stays in view under the filter: it is the current selection.
    expect(optionTexts.some((text) => text.startsWith('Default'))).toBe(true);

    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
  });

  const findOpenCodeDefaultCard = (host: HTMLElement): HTMLElement | undefined =>
    Array.from(
      host.querySelectorAll<HTMLElement>('[data-testid="team-model-selector-model-option"]')
    ).find((option) => option.textContent?.trim().startsWith('Default'));

  const renderOpenCodeDefaultCard = async (defaultRoute: {
    accessKind: string;
    /** Render inside the Create/Launch roster, which launches Default. */
    materializesDefault?: boolean;
  }): Promise<{
    host: HTMLElement;
    defaultCard: HTMLElement | undefined;
    unmount: () => Promise<void>;
  }> => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const catalogModel = (id: string, accessKind: string) => ({
      id,
      launchModel: id,
      displayName: id.slice(id.indexOf('/') + 1),
      hidden: false,
      supportedReasoningEfforts: [],
      defaultReasoningEffort: null,
      inputModalities: ['text'],
      supportsPersonality: false,
      isDefault: id === 'opencode/big-pickle',
      upgrade: false,
      source: 'app-server',
      metadata: {
        free: id.startsWith('opencode/'),
        opencode: {
          providerId: id.slice(0, id.indexOf('/')),
          modelId: id.slice(id.indexOf('/') + 1),
          sourceLabel: id.startsWith('opencode/') ? 'OpenCode Zen' : 'OpenRouter',
          accessKind,
          routeKind: id.startsWith('opencode/') ? 'builtin_free' : 'connected_provider',
          proofState: 'not_required',
          requiresExecutionProof: false,
          reason: null,
        },
      },
    });
    storeState.cliStatus = {
      flavor: 'agent_teams_orchestrator',
      providers: [
        {
          providerId: 'opencode',
          supported: true,
          authenticated: true,
          detailMessage: null,
          statusMessage: null,
          capabilities: { teamLaunch: true },
          models: [
            'opencode/big-pickle',
            'opencode/space-bunny-free',
            'openrouter/moonshotai/kimi-k2',
          ],
          modelCatalog: {
            schemaVersion: 1,
            providerId: 'opencode',
            source: 'app-server',
            status: 'ready',
            fetchedAt: '2026-09-25T00:00:00.000Z',
            staleAt: '2026-09-25T00:10:00.000Z',
            defaultModelId: 'opencode/big-pickle',
            defaultLaunchModel: 'opencode/big-pickle',
            models: [
              catalogModel('opencode/big-pickle', defaultRoute.accessKind),
              catalogModel('opencode/space-bunny-free', 'builtin_free'),
              catalogModel('openrouter/moonshotai/kimi-k2', 'credentialed'),
            ],
            diagnostics: { configReadState: 'ready', appServerState: 'healthy' },
          },
        },
      ],
    };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const selector = React.createElement(TeamModelSelector, {
      providerId: 'opencode',
      onProviderChange: () => undefined,
      value: '',
      onValueChange: () => undefined,
      providerReadyById: { opencode: true },
    });
    await act(async () => {
      root.render(defaultRoute.materializesDefault ? inMaterializingRoster(selector) : selector);
      await Promise.resolve();
    });
    return {
      host,
      defaultCard: findOpenCodeDefaultCard(host),
      unmount: async () => {
        await act(async () => {
          root.unmount();
          await Promise.resolve();
        });
      },
    };
  };

  it('labels the OpenCode Default card with the concrete project default route', async () => {
    const { defaultCard, unmount } = await renderOpenCodeDefaultCard({
      accessKind: 'builtin_free',
      materializesDefault: true,
    });

    expect(defaultCard?.textContent).toContain('Defaultbig-pickle (OpenCode Zen)');
    expect(defaultCard?.getAttribute('aria-disabled')).toBe('false');
    expect(defaultCard?.getAttribute('aria-label')).toContain('opencode/big-pickle');

    await unmount();
  });

  it('keeps the OpenCode Default card next to its route when the Zen source is filtered', async () => {
    const { host, unmount } = await renderOpenCodeDefaultCard({
      accessKind: 'builtin_free',
      materializesDefault: true,
    });

    await act(async () => {
      host
        .querySelector('[data-testid="team-model-selector-opencode-provider-filter"]')
        ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });
    const zenFilter = document.body.querySelector<HTMLElement>(
      '[aria-label="Filter OpenCode Zen"]'
    );
    expect(zenFilter).toBeTruthy();
    await act(async () => {
      zenFilter?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });

    expect(host.textContent).not.toContain('kimi-k2');
    expect(host.textContent).toContain('space-bunny-free');
    expect(findOpenCodeDefaultCard(host)?.textContent).toContain(
      'Defaultbig-pickle (OpenCode Zen)'
    );

    await unmount();
  });

  it('disables the OpenCode Default card when the project default cannot launch', async () => {
    const { defaultCard, unmount } = await renderOpenCodeDefaultCard({
      accessKind: 'not_authenticated',
      materializesDefault: true,
    });

    expect(defaultCard).toBeDefined();
    expect(defaultCard?.getAttribute('aria-disabled')).toBe('true');
    expect(defaultCard?.getAttribute('aria-label')).toContain('no usable default model');

    await unmount();
  });

  it('keeps a plain Default card in dialogs that save Default rather than launch it', async () => {
    const { defaultCard, unmount } = await renderOpenCodeDefaultCard({
      accessKind: 'builtin_free',
    });

    expect(defaultCard?.textContent?.trim()).toBe('Default');
    expect(defaultCard?.getAttribute('aria-label')).not.toContain('big-pickle');

    await unmount();
  });

  it('keeps Default selectable in dialogs that save it rather than launch it', async () => {
    const { defaultCard, unmount } = await renderOpenCodeDefaultCard({
      accessKind: 'not_authenticated',
    });

    expect(defaultCard).toBeDefined();
    expect(defaultCard?.getAttribute('aria-disabled')).not.toBe('true');

    await unmount();
  });
});
