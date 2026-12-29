import {
  reconcileCliProviderSnapshot,
  revokeProviderLaunchAuthority,
  shouldRetryCliProviderStatusCheck,
} from '@renderer/store/slices/cliInstallerStatusReconciliation';
import { describe, expect, it } from 'vitest';

import type { CliProviderStatus } from '@shared/types';

const catalog = {
  schemaVersion: 1,
  providerId: 'anthropic',
  source: 'anthropic-models-api',
  status: 'ready',
  models: [
    {
      id: 'claude-3-5-haiku-latest',
      launchModel: 'claude-3-5-haiku-latest',
      displayName: 'Claude 3.5 Haiku',
      hidden: false,
      supportedReasoningEfforts: [],
      defaultReasoningEffort: null,
      inputModalities: ['text'],
      supportsPersonality: false,
      isDefault: true,
      upgrade: false,
      source: 'anthropic-models-api',
    },
  ],
  staleAt: '2026-09-03T00:00:00.000Z',
  fetchedAt: '2026-09-02T00:00:00.000Z',
  defaultModelId: 'claude-3-5-haiku-latest',
  defaultLaunchModel: 'claude-3-5-haiku-latest',
  diagnostics: { configReadState: 'ready', appServerState: 'healthy' },
} as CliProviderStatus['modelCatalog'];

function provider(overrides: Partial<CliProviderStatus> = {}): CliProviderStatus {
  return {
    providerId: 'anthropic',
    displayName: 'Anthropic',
    supported: true,
    authenticated: true,
    authMethod: 'api_key',
    verificationState: 'verified',
    statusCheckOutcome: 'authoritative',
    modelVerificationState: 'verified',
    modelCatalogRefreshState: 'ready',
    statusMessage: null,
    detailMessage: null,
    models: ['claude-3-5-haiku-latest'],
    modelAvailability: [],
    canLoginFromUi: false,
    capabilities: { teamLaunch: true, oneShot: true },
    selectedBackendId: 'anthropic',
    resolvedBackendId: 'anthropic',
    availableBackends: [],
    externalRuntimeDiagnostics: [],
    backend: { kind: 'anthropic-api', label: 'Anthropic API' },
    connection: null,
    modelCatalog: catalog,
    runtimeCapabilities: null,
    subscriptionRateLimits: null,
    ...overrides,
  } as CliProviderStatus;
}

describe('cli provider status reconciliation', () => {
  it('clears previous refresh provenance when the response provider does not match', () => {
    const current = provider({
      modelCatalogRefreshState: 'loading',
      teamLaunchAuthorityRestriction: 'catalog-refresh',
    });
    const result = reconcileCliProviderSnapshot(current, provider({ providerId: 'codex' }));
    expect(result.providerId).toBe('anthropic');
    expect(result.capabilities.teamLaunch).toBe(false);
    expect(result.teamLaunchAuthorityRestriction).toBeUndefined();
  });
  it('preserves only incoming refresh provenance and clears it for failures or new unsupported snapshots', () => {
    const incoming = provider({
      modelCatalogRefreshState: 'loading',
      teamLaunchAuthorityRestriction: 'catalog-refresh',
    });
    incoming.capabilities.teamLaunch = false;
    const first = reconcileCliProviderSnapshot(provider(), incoming);
    expect(first.teamLaunchAuthorityRestriction).toBe('catalog-refresh');
    expect(reconcileCliProviderSnapshot(first, first).teamLaunchAuthorityRestriction).toBe(
      'catalog-refresh'
    );
    for (const next of [
      { ...incoming, teamLaunchAuthorityRestriction: undefined },
      { ...incoming, authenticated: false },
      { ...incoming, modelCatalogRefreshState: 'error' as const },
    ])
      expect(
        reconcileCliProviderSnapshot(first, next).teamLaunchAuthorityRestriction
      ).toBeUndefined();
  });
  it('keeps a retained catalog loading during an authoritative partial refresh', () => {
    const current = provider();
    const incoming = provider({
      authenticated: false,
      authMethod: null,
      statusCheckOutcome: 'pending',
      statusCheckErrorCode: 'partial_response',
      modelVerificationState: 'verifying',
      modelCatalogRefreshState: 'error',
      models: [],
      modelCatalog: null,
      capabilities: {
        teamLaunch: false,
        oneShot: false,
        extensions: {} as CliProviderStatus['capabilities']['extensions'],
      },
    });

    const reconciled = reconcileCliProviderSnapshot(current, incoming);

    expect(reconciled.modelCatalog?.status).toBe('stale');
    expect(reconciled.modelCatalogRefreshState).toBe('loading');
    expect(reconciled.capabilities.teamLaunch).toBe(false);
  });
  // A compatible endpoint has no launch authority until its model is tested; its verified
  // runtime default is status evidence that Create resolves Default to and checks.
  it('keeps the verified runtime default of a status without launch authority', () => {
    const compatible = (overrides: Partial<CliProviderStatus> = {}) =>
      provider({
        effectiveDefaultModel: 'gateway/qwen-default',
        capabilities: {
          teamLaunch: false,
          oneShot: false,
          extensions: {} as CliProviderStatus['capabilities']['extensions'],
        },
        backend: { kind: 'anthropic-compatible', label: 'Anthropic-compatible' },
        ...overrides,
      });
    const first = reconcileCliProviderSnapshot(undefined, compatible());
    expect(first.capabilities.teamLaunch).toBe(false);
    expect(first.effectiveDefaultModel).toBe('gateway/qwen-default');
    expect(reconcileCliProviderSnapshot(first, compatible()).effectiveDefaultModel).toBe(
      'gateway/qwen-default'
    );
    const pending = reconcileCliProviderSnapshot(
      first,
      compatible({ statusCheckOutcome: 'pending', statusCheckErrorCode: 'partial_response' })
    );
    expect(pending.effectiveDefaultModel).toBeNull();
  });

  it('treats a fresh status of another catalog scope like a first read of that scope', () => {
    // A saved connection changes the captured target, so the same project's next read carries
    // another scope. Its catalog must not merge with the old one, but it is fresh evidence of its
    // own scope: revoking it dropped the runtime default and left the Create dialog without one.
    const compatible = (catalogScope: string) =>
      provider({
        effectiveDefaultModel: 'gateway/qwen-default',
        catalogScope,
        capabilities: {
          teamLaunch: false,
          oneShot: false,
          extensions: {} as CliProviderStatus['capabilities']['extensions'],
        },
        backend: { kind: 'anthropic-compatible', label: 'Anthropic-compatible' },
      });
    const first = reconcileCliProviderSnapshot(undefined, compatible('a'.repeat(64)));
    const next = reconcileCliProviderSnapshot(first, compatible('b'.repeat(64)));
    expect(next).toEqual(reconcileCliProviderSnapshot(undefined, compatible('b'.repeat(64))));
    expect(next.effectiveDefaultModel).toBe('gateway/qwen-default');
    expect(next.capabilities.teamLaunch).toBe(false);
  });

  it('still revokes another catalog scope of a provider other than Anthropic', () => {
    const now = Date.now();
    const opencode = (catalogScope: string) =>
      provider({
        providerId: 'opencode',
        catalogScope,
        modelCatalog: {
          ...catalog!,
          providerId: 'opencode',
          fetchedAt: new Date(now - 60_000).toISOString(),
          staleAt: new Date(now + 3_600_000).toISOString(),
        },
      });
    const first = reconcileCliProviderSnapshot(undefined, opencode('a'.repeat(64)));
    const next = reconcileCliProviderSnapshot(first, opencode('b'.repeat(64)));
    expect(next).toEqual(revokeProviderLaunchAuthority(opencode('b'.repeat(64))));
    expect(next.capabilities.teamLaunch).toBe(false);
  });
});

describe('cli provider status reconciliation of a fresh catalog without launch authority', () => {
  // An Anthropic-compatible endpoint verifies its catalog and default before any model test
  // grants launch. That fresh catalog is display evidence: marking it stale with a refresh error
  // left the Create dialog's inherited Default without its model.
  const fresh = (catalogScope = 'a'.repeat(64)) => {
    const now = Date.now();
    return provider({
      effectiveDefaultModel: 'gateway/qwen-default',
      catalogScope,
      capabilities: {
        teamLaunch: false,
        oneShot: false,
        extensions: {} as CliProviderStatus['capabilities']['extensions'],
      },
      backend: { kind: 'anthropic-compatible', label: 'Anthropic-compatible' },
      modelCatalog: {
        ...catalog!,
        fetchedAt: new Date(now - 60_000).toISOString(),
        staleAt: new Date(now + 3_600_000).toISOString(),
      },
    });
  };

  it('keeps the catalog ready on the first read and on a revalidation of the same scope', () => {
    const first = reconcileCliProviderSnapshot(undefined, fresh());
    expect(first.modelCatalog?.status).toBe('ready');
    expect(first.modelCatalogRefreshState).toBe('ready');
    expect(first.capabilities.teamLaunch).toBe(false);
    const next = reconcileCliProviderSnapshot(first, fresh());
    expect(next.modelCatalog?.status).toBe('ready');
    expect(next.modelCatalogRefreshState).toBe('ready');
    expect(next.effectiveDefaultModel).toBe('gateway/qwen-default');
    expect(next.capabilities.teamLaunch).toBe(false);
  });

  it('still marks a retained catalog stale when the incoming status has none', () => {
    const first = reconcileCliProviderSnapshot(undefined, fresh());
    const next = reconcileCliProviderSnapshot(first, { ...fresh(), modelCatalog: null });
    expect(next.modelCatalog?.status).toBe('stale');
    expect(next.modelCatalogRefreshState).toBe('error');
  });
});

describe('cli provider status retry', () => {
  const timedOut = {
    statusCheckOutcome: 'transient_error',
    statusCheckErrorCode: 'timeout',
  } as const satisfies Partial<CliProviderStatus>;

  it('does not retry a project-scoped OpenCode full-status timeout right away', () => {
    expect(
      shouldRetryCliProviderStatusCheck(
        'opencode',
        false,
        provider({ providerId: 'opencode', ...timedOut }),
        { projectPath: '/tmp/opencode-full-status' }
      )
    ).toBe(false);
  });

  it('still retries one global OpenCode summary timeout', () => {
    expect(
      shouldRetryCliProviderStatusCheck(
        'opencode',
        false,
        provider({ providerId: 'opencode', ...timedOut })
      )
    ).toBe(true);
  });

  it.each(['anthropic', 'codex'] as const)('still retries one %s timeout', (providerId) => {
    expect(
      shouldRetryCliProviderStatusCheck(providerId, false, provider({ providerId, ...timedOut }))
    ).toBe(true);
  });

  it('still retries one partial OpenCode response', () => {
    expect(
      shouldRetryCliProviderStatusCheck(
        'opencode',
        false,
        provider({
          providerId: 'opencode',
          statusCheckOutcome: 'pending',
          statusCheckErrorCode: 'partial_response',
        })
      )
    ).toBe(true);
  });
});
