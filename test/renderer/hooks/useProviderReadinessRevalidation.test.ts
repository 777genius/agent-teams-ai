import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';

import { useProviderReadinessRevalidation } from '@renderer/hooks/useProviderReadinessRevalidation';

import type { CodexAccountSnapshotDto } from '@features/codex-account/contracts';
import { createLoadingMultimodelCliStatus, getCliProviderStatusScopeKey } from '@renderer/store/slices/cliInstallerSlice';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CliInstallationStatus, CliProviderId, CliProviderStatus } from '@shared/types';

let accountChanged: ((event: unknown, snapshot: CodexAccountSnapshotDto) => void) | null = null;
vi.mock('@renderer/api', () => ({
  api: {
    onCodexAccountSnapshotChanged: (
      listener: (event: unknown, snapshot: CodexAccountSnapshotDto) => void
    ) => {
      accountChanged = listener;
      return () => { accountChanged = null; };
    },
  },
}));

const state = {
  fetchCliProviderStatus: vi.fn().mockResolvedValue(false),
  cliProviderStatusLoading: {} as Partial<Record<CliProviderId, boolean>>,
  cliStatusLoading: false,
  cliProviderStatusByScope: {} as Record<string, CliProviderStatus>,
  bootstrapCliStatus: vi.fn().mockResolvedValue(undefined),
  fetchCliStatus: vi.fn().mockResolvedValue(undefined),
  appConfig: { general: { multimodelEnabled: true } },
};
vi.mock('@renderer/store', () => ({
  useStore: (selector: (value: typeof state) => unknown) => selector(state),
}));

function catalogProvider(providerId: CliProviderId, expiry: number): CliProviderStatus {
  const base = createLoadingMultimodelCliStatus().providers.find(
    (p) => p.providerId === providerId
  )!;
  return {
    ...base,
    authenticated: true,
    verificationState: 'verified',
    statusCheckOutcome: 'authoritative',
    statusCheckErrorCode: undefined,
    modelCatalogRefreshState: 'ready',
    capabilities: { ...base.capabilities, teamLaunch: true },
    modelCatalog: {
      schemaVersion: 1,
      providerId,
      source: 'app-server',
      status: 'ready',
      fetchedAt: new Date(Date.now() - 1000).toISOString(),
      staleAt: new Date(expiry).toISOString(),
      defaultModelId: 'model',
      defaultLaunchModel: 'model',
      diagnostics: { configReadState: 'ready', appServerState: 'healthy' },
      models: [
        {
          id: 'model',
          launchModel: 'model',
          displayName: 'Model',
          hidden: false,
          supportedReasoningEfforts: [],
          defaultReasoningEffort: null,
          inputModalities: ['text'],
          supportsPersonality: false,
          isDefault: true,
          upgrade: false,
          source: 'app-server',
        },
      ],
    },
  };
}

describe('selected provider readiness revalidation', () => {
  let root: ReturnType<typeof createRoot>;
  let status: CliInstallationStatus;
  let enabled: boolean;
  let selected: CliProviderId[];
  let projectPath: string | null;
  function Probe() {
    useProviderReadinessRevalidation(enabled, selected, status, { projectPath });
    return null;
  }
  const render = () =>
    act(async () => {
      root.render(createElement(Probe));
    });
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-09-04T12:00:00.000Z'));
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.clearAllMocks();
    accountChanged = null;
    state.cliProviderStatusLoading = {};
    state.cliStatusLoading = false;
    state.cliProviderStatusByScope = {};
    projectPath = null;
    status = {
      ...createLoadingMultimodelCliStatus(),
      installed: true,
      providers: [
        catalogProvider('codex', Date.now() + 1000),
        catalogProvider('anthropic', Date.now() + 5000),
      ],
    };
    enabled = true;
    selected = ['codex'];
    root = createRoot(document.createElement('div'));
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('revalidates a fresh catalog without launch authority at its expiry instead of never again', async () => {
    // A compatible endpoint keeps teamLaunch false until its model is tested, yet its catalog expires.
    const untested = (expiry: number): CliProviderStatus => {
      const provider = catalogProvider('anthropic', expiry);
      return { ...provider, capabilities: { ...provider.capabilities, teamLaunch: false } };
    };
    selected = ['anthropic'];
    projectPath = '/test/project-a';
    const scope = getCliProviderStatusScopeKey('anthropic', projectPath);
    state.cliProviderStatusByScope = { [scope]: untested(Date.now() - 1) };
    await render();
    expect(state.fetchCliProviderStatus).toHaveBeenCalledTimes(1);
    state.cliProviderStatusByScope = { [scope]: untested(Date.now() + 30_000) };
    await render();
    expect(state.fetchCliProviderStatus).toHaveBeenCalledTimes(1);
    await act(async () => vi.advanceTimersByTime(30_000));
    await render();
    expect(state.fetchCliProviderStatus).toHaveBeenCalledTimes(2);
    // Still one attempt per episode: the expired catalog is not retried in a loop.
    await render();
    expect(state.fetchCliProviderStatus).toHaveBeenCalledTimes(2);
  });

  it('keeps the attempt of a fresh catalog without launch authority through a refresh in flight', async () => {
    // A loading refresh is not an expired catalog. Ending the episode on it re-requested the status
    // as soon as each refresh settled, in a loop.
    const untested = (expiry: number, refresh: CliProviderStatus['modelCatalogRefreshState'] = 'ready') => {
      const provider = catalogProvider('anthropic', expiry);
      return { ...provider, modelCatalogRefreshState: refresh,
        capabilities: { ...provider.capabilities, teamLaunch: false } };
    };
    selected = ['anthropic'];
    projectPath = '/test/project-a';
    const scope = getCliProviderStatusScopeKey('anthropic', projectPath);
    state.cliProviderStatusByScope = { [scope]: untested(Date.now() - 1) };
    await render();
    expect(state.fetchCliProviderStatus).toHaveBeenCalledTimes(1);
    state.cliProviderStatusByScope = { [scope]: untested(Date.now() + 30_000) };
    await render();
    state.cliProviderStatusByScope = { [scope]: untested(Date.now() + 30_000, 'loading') };
    await render();
    state.cliProviderStatusByScope = { [scope]: untested(Date.now() + 30_000) };
    await render();
    expect(state.fetchCliProviderStatus).toHaveBeenCalledTimes(1);
  });

  it('revalidates the project Anthropic catalog at its own TTL despite fresh global evidence', async () => {
    selected = ['anthropic'];
    projectPath = '/test/project-a';
    status = { ...status, providers: [catalogProvider('anthropic', Date.now() + 60_000)] };
    const scopeA = getCliProviderStatusScopeKey('anthropic', projectPath);
    state.cliProviderStatusByScope = { [scopeA]: catalogProvider('anthropic', Date.now() + 1000) };
    await render();
    expect(state.fetchCliProviderStatus).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTime(1000));
    expect(state.fetchCliProviderStatus).toHaveBeenCalledExactlyOnceWith('anthropic', {
      projectPath: '/test/project-a', silent: true, checkReason: 'launch_preflight',
    });

    // Refreshing the dashboard must not conceal or repeatedly retry stale
    // project evidence. Only new scoped evidence re-arms its expiry check.
    status = { ...status, providers: [catalogProvider('anthropic', Date.now() + 60_000)] };
    await render();
    expect(state.fetchCliProviderStatus).toHaveBeenCalledTimes(1);
    state.cliProviderStatusByScope = { [scopeA]: catalogProvider('anthropic', Date.now() + 1000) };
    await render();
    await act(async () => vi.advanceTimersByTime(1000));
    expect(state.fetchCliProviderStatus).toHaveBeenCalledTimes(2);

    projectPath = '/test/project-b';
    const scopeB = getCliProviderStatusScopeKey('anthropic', projectPath);
    state.cliProviderStatusByScope = { ...state.cliProviderStatusByScope,
      [scopeB]: catalogProvider('anthropic', Date.now() - 1) };
    await render();
    expect(state.fetchCliProviderStatus).toHaveBeenLastCalledWith('anthropic', {
      projectPath: '/test/project-b', silent: true, checkReason: 'launch_preflight',
    });
    expect(state.fetchCliProviderStatus).toHaveBeenCalledTimes(3);
    enabled = false;
    await render();
    await act(async () => vi.advanceTimersByTime(60_000));
    expect(state.fetchCliProviderStatus).toHaveBeenCalledTimes(3);
  });

  it('rechecks scoped Codex after sign-in even when global Codex looks ready, including project switches', async () => {
    const staleCodex = {
      ...catalogProvider('codex', Date.now() - 1),
      authenticated: false,
      modelCatalogRefreshState: 'error' as const,
    };
    projectPath = '/test/project-a';
    state.cliProviderStatusByScope = {
      [getCliProviderStatusScopeKey('codex', projectPath)]: staleCodex,
    };
    await render();
    const scopedA = {
      projectPath: '/test/project-a', silent: true, checkReason: 'launch_preflight',
    };
    expect(state.fetchCliProviderStatus).toHaveBeenCalledExactlyOnceWith('codex', scopedA);

    const signedIn = {
      managedAccount: { type: 'chatgpt' }, login: { status: 'idle' },
    } as CodexAccountSnapshotDto;
    await act(async () => { accountChanged?.({}, signedIn); });
    expect(state.fetchCliProviderStatus).toHaveBeenCalledTimes(2);
    expect(state.fetchCliProviderStatus).toHaveBeenLastCalledWith('codex', scopedA);

    projectPath = '/test/project-b';
    state.cliProviderStatusByScope = {
      ...state.cliProviderStatusByScope,
      [getCliProviderStatusScopeKey('codex', projectPath)]: staleCodex,
    };
    await render();
    expect(state.fetchCliProviderStatus).toHaveBeenCalledTimes(3);
    const scopedB = {
      projectPath: '/test/project-b', silent: true, checkReason: 'launch_preflight',
    };
    expect(state.fetchCliProviderStatus).toHaveBeenLastCalledWith('codex', scopedB);
    await act(async () => { accountChanged?.({}, signedIn); });
    expect(state.fetchCliProviderStatus).toHaveBeenCalledTimes(4);
    expect(state.fetchCliProviderStatus).toHaveBeenLastCalledWith('codex', scopedB);
  });

  it('defers a scoped Codex account recheck and resumes in the same project', async () => {
    projectPath = '/test/pending-codex';
    state.cliProviderStatusByScope = {
      [getCliProviderStatusScopeKey('codex', projectPath)]: {
        ...catalogProvider('codex', Date.now() - 1),
        authenticated: false,
        modelCatalogRefreshState: 'error',
      },
    };
    await render();
    state.cliProviderStatusLoading = { codex: true };
    await render();
    const signedIn = {
      managedAccount: { type: 'chatgpt' }, login: { status: 'idle' },
    } as CodexAccountSnapshotDto;
    await act(async () => { accountChanged?.({}, signedIn); });
    expect(state.fetchCliProviderStatus).toHaveBeenCalledTimes(1);
    state.cliProviderStatusLoading = {};
    status = { ...status };
    await render();
    expect(state.fetchCliProviderStatus).toHaveBeenCalledTimes(2);
    expect(state.fetchCliProviderStatus).toHaveBeenLastCalledWith('codex', {
      projectPath, silent: true, checkReason: 'launch_preflight',
    });
  });

  it('rechecks selected Codex once when account sign-in completes after failed preflight', async () => {
    status = {
      ...status,
      providers: [{
        ...catalogProvider('codex', Date.now() - 1),
        authenticated: false,
        modelCatalogRefreshState: 'error',
      }],
    };
    await render();
    expect(state.fetchCliProviderStatus).toHaveBeenCalledTimes(1);
    const snapshot = {
      managedAccount: { type: 'chatgpt' },
      login: { status: 'idle' },
    } as CodexAccountSnapshotDto;
    await act(async () => { accountChanged?.({}, snapshot); });
    expect(state.fetchCliProviderStatus).toHaveBeenCalledTimes(2);
    await act(async () => { accountChanged?.({}, snapshot); });
    expect(state.fetchCliProviderStatus).toHaveBeenCalledTimes(2);
  });

  it('defers Codex revalidation until an in-progress provider status check settles', async () => {
    status = {
      ...status,
      providers: [{
        ...catalogProvider('codex', Date.now() - 1),
        authenticated: false,
        modelCatalogRefreshState: 'error',
      }],
    };
    await render();
    expect(state.fetchCliProviderStatus).toHaveBeenCalledTimes(1);
    state.cliProviderStatusLoading = { codex: true };
    await render();
    const snapshot = {
      managedAccount: { type: 'chatgpt' },
      login: { status: 'idle' },
    } as CodexAccountSnapshotDto;
    await act(async () => { accountChanged?.({}, snapshot); });
    expect(state.fetchCliProviderStatus).toHaveBeenCalledTimes(1);

    state.cliProviderStatusLoading = {};
    status = { ...status };
    await render();
    expect(state.fetchCliProviderStatus).toHaveBeenCalledTimes(2);
    await act(async () => { accountChanged?.({}, snapshot); });
    expect(state.fetchCliProviderStatus).toHaveBeenCalledTimes(2);
  });

  it('refreshes at the exact expiry despite unrelated provider polling', async () => {
    await render();
    await act(async () => vi.advanceTimersByTime(500));
    status = { ...status, providers: [...status.providers] };
    await render();
    await act(async () => vi.advanceTimersByTime(500));
    expect(state.fetchCliProviderStatus).toHaveBeenCalledExactlyOnceWith('codex');
    await act(async () => vi.advanceTimersByTime(60_000));
    status = { ...status };
    await render();
    expect(state.fetchCliProviderStatus).toHaveBeenCalledTimes(1);
  });

  it.each(['error', 'missing', 'expired'] as const)(
    'refreshes %s evidence once on open and allows reopening',
    async (kind) => {
      const provider = catalogProvider('codex', Date.now() - 1);
      if (kind === 'error') provider.modelCatalogRefreshState = 'error';
      if (kind === 'missing') provider.modelCatalog = null;
      status = { ...status, providers: [provider] };
      await render();
      status = { ...status };
      await render();
      expect(state.fetchCliProviderStatus).toHaveBeenCalledTimes(1);
      enabled = false;
      await render();
      enabled = true;
      await render();
      expect(state.fetchCliProviderStatus).toHaveBeenCalledTimes(2);
    }
  );

  it('does not duplicate loading catalogs and retries only after loading settles', async () => {
    status.providers[0]!.modelCatalogRefreshState = 'loading';
    await render();
    expect(state.fetchCliProviderStatus).not.toHaveBeenCalled();
    status = {
      ...status,
      providers: [{ ...status.providers[0]!, modelCatalogRefreshState: 'error' }],
    };
    await render();
    expect(state.fetchCliProviderStatus).toHaveBeenCalledTimes(1);
  });

  it('re-arms after genuinely fresh evidence without refreshing another provider', async () => {
    status.providers[0] = catalogProvider('codex', Date.now() - 1);
    await render();
    status = { ...status, providers: [catalogProvider('codex', Date.now() + 500)] };
    await render();
    await act(async () => vi.advanceTimersByTime(500));
    expect(state.fetchCliProviderStatus).toHaveBeenCalledTimes(2);
    expect(state.fetchCliProviderStatus.mock.calls.every(([id]) => id === 'codex')).toBe(true);
  });
});
