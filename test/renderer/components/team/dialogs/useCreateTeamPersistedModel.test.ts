import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';

import { useCreateTeamPersistedModel } from '@renderer/components/team/dialogs/useCreateTeamPersistedModel';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { CliProviderStatus, TeamCreateRequest } from '@shared/types';

function compatibleStatus(catalog: 'ready' | 'loading'): CliProviderStatus {
  return {
    providerId: 'anthropic',
    supported: true,
    authenticated: true,
    verificationState: 'verified',
    statusCheckOutcome: 'authoritative',
    effectiveDefaultModel: 'gateway/qwen-default',
    modelCatalogRefreshState: catalog,
    models: ['gateway/qwen-default'],
    modelAvailability: [],
    modelCatalog: {
      schemaVersion: 1,
      providerId: 'anthropic',
      source: 'anthropic-compatible-api',
      status: 'ready',
      fetchedAt: new Date(Date.now() - 1000).toISOString(),
      staleAt: new Date(Date.now() + 30_000).toISOString(),
      defaultModelId: null,
      defaultLaunchModel: null,
      models: [],
      diagnostics: { configReadState: 'ready', appServerState: 'healthy' },
    },
  } as unknown as CliProviderStatus;
}

describe('useCreateTeamPersistedModel', () => {
  let root: ReturnType<typeof createRoot>;
  let result: ReturnType<typeof useCreateTeamPersistedModel> | undefined;
  let input: Parameters<typeof useCreateTeamPersistedModel>[0];
  const request = { teamName: 'TEST-team', providerId: 'anthropic', cwd: '/test/project' } as
    TeamCreateRequest;
  function Probe() {
    result = useCreateTeamPersistedModel(input);
    return null;
  }
  const render = () => act(async () => root.render(createElement(Probe)));
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    root = createRoot(document.createElement('div'));
    input = {
      request,
      selectedModel: '',
      projectSelectionReady: true,
      cwd: '/test/project',
      limitContext: false,
      globalStatus: compatibleStatus('ready'),
      scopedStatus: compatibleStatus('ready'),
    };
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  });

  it('checks the confirmed project default that an inherited Default saves', async () => {
    await render();
    expect(result!.preflightRequest.model).toBe('gateway/qwen-default');
    expect(result!.resolve('/test/project')).toBe('gateway/qwen-default');
  });

  it('keeps the confirmed model while the unchanged selection refreshes its catalog', async () => {
    await render();
    input = { ...input, scopedStatus: compatibleStatus('loading') };
    await render();
    expect(result!.preflightRequest.model).toBe('gateway/qwen-default');
    // A changed selection drops the earlier confirmation.
    input = { ...input, cwd: '/test/other', request: { ...request, cwd: '/test/other' } };
    await render();
    expect(result!.preflightRequest.model).toBeUndefined();
  });

  it('leaves an explicit model unchanged', async () => {
    input = { ...input, selectedModel: 'gateway/legacy-fast',
      request: { ...request, model: 'gateway/legacy-fast' } };
    await render();
    expect(result!.preflightRequest).toBe(input.request);
  });
});
