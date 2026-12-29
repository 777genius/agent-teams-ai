import { shouldInheritCompatibleLeadDefault } from '@renderer/components/team/dialogs/useCompatibleLeadModelNormalization';
import { describe, expect, it } from 'vitest';

import type { CliProviderStatus } from '@shared/types';

const catalogModel = (id: string) => ({
  id,
  launchModel: id,
  displayName: id,
  hidden: false,
  supportedReasoningEfforts: [],
  defaultReasoningEffort: null,
  inputModalities: [],
  supportsPersonality: false,
  isDefault: false,
  upgrade: false,
  source: 'anthropic-compatible-api',
});

function compatibleStatus(
  catalogStatus: 'ready' | 'stale' = 'ready',
  refresh: 'ready' | 'loading' = 'ready'
): CliProviderStatus {
  return {
    providerId: 'anthropic',
    supported: true,
    authenticated: true,
    verificationState: 'verified',
    statusCheckOutcome: 'authoritative',
    modelCatalogRefreshState: refresh,
    models: ['gateway/qwen-default'],
    modelAvailability: [],
    backend: { kind: 'anthropic-compatible', label: 'Anthropic-compatible' },
    runtimeCapabilities: { modelCatalog: { dynamic: true, source: 'anthropic-compatible-api' } },
    modelCatalog: {
      schemaVersion: 1,
      providerId: 'anthropic',
      source: 'anthropic-compatible-api',
      status: catalogStatus,
      fetchedAt: new Date(Date.now() - 1000).toISOString(),
      staleAt: new Date(Date.now() + 30_000).toISOString(),
      defaultModelId: null,
      defaultLaunchModel: null,
      models: [catalogModel('gateway/qwen-default'), catalogModel('gateway/legacy-fast')],
      diagnostics: { configReadState: 'ready', appServerState: 'healthy' },
    },
  } as unknown as CliProviderStatus;
}

describe('shouldInheritCompatibleLeadDefault', () => {
  const base = {
    providerId: 'anthropic' as const,
    selectedModel: 'opus',
    providerStatus: compatibleStatus(),
    managedRoute: false,
  };

  it('inherits Default when a ready compatible catalog does not list the explicit lead model', () => {
    expect(shouldInheritCompatibleLeadDefault(base)).toBe(true);
  });

  it('keeps listed models, Default, managed routes and non-Anthropic leads', () => {
    expect(
      shouldInheritCompatibleLeadDefault({ ...base, selectedModel: 'gateway/legacy-fast' })
    ).toBe(false);
    expect(shouldInheritCompatibleLeadDefault({ ...base, selectedModel: '' })).toBe(false);
    expect(shouldInheritCompatibleLeadDefault({ ...base, managedRoute: true })).toBe(false);
    expect(shouldInheritCompatibleLeadDefault({ ...base, providerId: 'codex' })).toBe(false);
  });

  it('uses a ready or stale listing, waits while loading and never clears first-party status', () => {
    // A stale listing withholds launch authority but still shows the endpoint omits the model.
    expect(
      shouldInheritCompatibleLeadDefault({ ...base, providerStatus: compatibleStatus('stale') })
    ).toBe(true);
    expect(
      shouldInheritCompatibleLeadDefault({
        ...base,
        providerStatus: compatibleStatus('ready', 'loading'),
      })
    ).toBe(false);
    expect(shouldInheritCompatibleLeadDefault({ ...base, providerStatus: null })).toBe(false);
    const firstParty = {
      ...compatibleStatus(),
      backend: null,
      runtimeCapabilities: null,
      modelCatalog: { ...compatibleStatus().modelCatalog!, source: 'anthropic-models-api' },
    } as unknown as CliProviderStatus;
    expect(shouldInheritCompatibleLeadDefault({ ...base, providerStatus: firstParty })).toBe(false);
  });
});
