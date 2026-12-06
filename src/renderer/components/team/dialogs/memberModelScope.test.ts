import {
  hasSettledOpenCodeScopedPreparation,
  isTeamProviderRuntimeStatusLoading,
} from '@renderer/utils/teamProviderRuntimeStatusLoading';
import { describe, expect, it } from 'vitest';

import { resolveLaunchDialogPrefill } from './launchDialogPrefill';
import {
  clearInheritedMemberModelsUnavailableForProvider,
  getDialogTeamModelValidationError,
  resolveProviderScopedMemberModel,
} from './memberModelScope';
import { canResolveOpenCodeLaunchBlockers, createLaunchGuard } from './providerLaunchAuthority';

import type { MemberDraft } from '@renderer/components/team/members/membersEditorTypes';
import type { CliProviderStatus, TeamProviderId } from '@shared/types';

function createOpenCodeProviderStatus(): CliProviderStatus {
  const model = {
    id: 'openrouter/auto',
    launchModel: 'openrouter/auto',
    displayName: 'OpenRouter Auto',
    hidden: false,
    supportedReasoningEfforts: [],
    defaultReasoningEffort: null,
    inputModalities: ['text'],
    supportsPersonality: false,
    isDefault: true,
    upgrade: false,
    source: 'app-server' as const,
  };
  return {
    providerId: 'opencode',
    displayName: 'OpenCode',
    supported: true,
    authenticated: true,
    authMethod: 'api_key',
    verificationState: 'verified',
    models: [model.launchModel],
    modelCatalog: {
      schemaVersion: 1,
      providerId: 'opencode',
      source: 'app-server',
      status: 'ready',
      fetchedAt: '2026-07-26T00:00:00.000Z',
      staleAt: '2026-07-26T00:10:00.000Z',
      defaultModelId: model.id,
      defaultLaunchModel: model.launchModel,
      models: [model],
      diagnostics: { configReadState: 'ready', appServerState: 'healthy' },
    },
    modelAvailability: [],
    runtimeCapabilities: {
      modelCatalog: { dynamic: true, source: 'app-server' },
      reasoningEffort: { supported: false, values: [], configPassthrough: false },
    },
    canLoginFromUi: true,
    capabilities: {
      teamLaunch: true,
      oneShot: true,
      extensions: {
        plugins: { status: 'supported', ownership: 'shared', reason: null },
        mcp: { status: 'supported', ownership: 'shared', reason: null },
        skills: { status: 'supported', ownership: 'shared', reason: null },
        apiKeys: { status: 'supported', ownership: 'shared', reason: null },
      },
    },
  };
}

function member(input: Partial<MemberDraft>): MemberDraft {
  return {
    id: input.id ?? 'member-1',
    name: input.name ?? 'bob',
    roleSelection: input.roleSelection ?? 'implementer',
    customRole: input.customRole ?? '',
    ...input,
  };
}

const providerStatusById = new Map<TeamProviderId, CliProviderStatus>([
  ['opencode', createOpenCodeProviderStatus()],
]);
const providerLoadingById = new Map<TeamProviderId, boolean>();

describe('getDialogTeamModelValidationError', () => {
  it('preserves the exact current GetTok lead route through saved relaunch validation', () => {
    const modelId = 'native/only';
    const currentRoute = `gateway-alpha-team-lead-0123456789ab/${modelId}`;
    const prefill = resolveLaunchDialogPrefill({
      members: [
        {
          name: 'team-lead',
          agentType: 'team-lead',
          providerId: 'opencode',
          model: currentRoute,
          status: 'idle',
          currentTaskId: null,
          taskCount: 0,
          lastActiveAt: null,
          messageCount: 0,
        },
      ],
      savedRequest: {
        teamName: 'alpha',
        cwd: '/sandbox/test-project',
        runtimeSelectionVersion: 1,
        providerId: 'opencode',
        model: modelId,
        members: [],
      },
      multimodelEnabled: true,
      storedProviderId: 'anthropic',
      storedEffort: '',
      storedFastMode: 'off',
      storedLimitContext: false,
      getStoredModel: () => 'unrelated-default',
    });
    expect(prefill).toMatchObject({ providerId: 'opencode', model: currentRoute });
    const input = {
      selectedProviderId: prefill.providerId,
      selectedModel: prefill.model,
      members: [],
      validateMembers: true,
      runtimeProviderStatusById: providerStatusById,
      runtimeProviderLoadingById: providerLoadingById,
      gatewayBindingsPending: false,
      getTokLeadModel: modelId,
      getTokLeadModelRoute: currentRoute,
    };
    expect(getDialogTeamModelValidationError(input)).toBeNull();
    expect(getDialogTeamModelValidationError({ ...input, selectedModel: modelId })).toBeNull();
    for (const selectedModel of [
      `gateway-alpha-team-lead-ffffffffffff/${modelId}`,
      'gateway-alpha-team-lead-0123456789ab/another-model',
      'another-model',
      '',
      undefined,
    ]) {
      expect(getDialogTeamModelValidationError({ ...input, selectedModel })).toContain(
        'bound to this lead'
      );
    }
    expect(
      getDialogTeamModelValidationError({ ...input, selectedProviderId: 'anthropic' })
    ).toContain('bound to this lead');
    expect(
      getDialogTeamModelValidationError({ ...input, getTokLeadModelRoute: undefined })
    ).toContain('bound to this lead');
  });

  it('uses the authoritative managed lead model without requiring an ordinary catalog entry', () => {
    const input = {
      selectedProviderId: 'opencode' as const,
      selectedModel: 'native-only',
      members: [],
      validateMembers: true,
      runtimeProviderStatusById: providerStatusById,
      runtimeProviderLoadingById: providerLoadingById,
      gatewayBindingsPending: false,
    };
    expect(getDialogTeamModelValidationError(input)).toContain('not available');
    expect(
      getDialogTeamModelValidationError({ ...input, getTokLeadModel: 'native-only' })
    ).toBeNull();
    expect(
      getDialogTeamModelValidationError({
        ...input,
        getTokLeadModel: 'different-native-model',
      })
    ).toContain('bound to this lead');
    expect(
      getDialogTeamModelValidationError({
        ...input,
        selectedProviderId: 'anthropic',
        getTokLeadModel: 'native-only',
      })
    ).toContain('bound to this lead');
  });
  it.each(['cursor-acp/auto', 'kiro/auto'])(
    'blocks unsupported extension-bound model %s without scheduling it for preflight',
    (modelId) => {
      expect(
        getDialogTeamModelValidationError({
          selectedProviderId: 'opencode',
          selectedModel: modelId,
          members: [],
          validateMembers: true,
          runtimeProviderStatusById: new Map(),
          runtimeProviderLoadingById: providerLoadingById,
        })
      ).toContain('not supported by the current Agent Teams launch runtime');
      expect(
        resolveProviderScopedMemberModel({
          selectedProviderId: 'codex',
          memberProviderId: 'opencode',
          memberModel: modelId,
          runtimeProviderStatusById: new Map(),
        })
      ).toEqual({ providerId: 'opencode', model: '' });
    }
  );

  it('allows a built-in Ollama lead route outside the general OpenCode catalog', () => {
    expect(
      getDialogTeamModelValidationError({
        selectedProviderId: 'opencode',
        selectedModel: 'ollama/qwen3:8b',
        members: [],
        validateMembers: true,
        runtimeProviderStatusById: providerStatusById,
        runtimeProviderLoadingById: providerLoadingById,
        openCodeLocalProviderIds: new Set(),
        openCodeLocalProviderLookupAuthoritative: true,
      })
    ).toBeNull();
  });

  it('allows an authoritative custom local teammate route outside the general catalog', () => {
    expect(
      getDialogTeamModelValidationError({
        selectedProviderId: 'opencode',
        selectedModel: 'openrouter/auto',
        members: [member({ providerId: 'opencode', model: 'local-lab/team-model' })],
        validateMembers: true,
        runtimeProviderStatusById: providerStatusById,
        runtimeProviderLoadingById: providerLoadingById,
        openCodeLocalProviderIds: new Set(['local-lab']),
        openCodeLocalProviderLookupAuthoritative: true,
      })
    ).toBeNull();
  });

  it('defers a saved custom route when the local-provider lookup is not authoritative', () => {
    expect(
      getDialogTeamModelValidationError({
        selectedProviderId: 'opencode',
        selectedModel: 'openrouter/auto',
        members: [member({ providerId: 'opencode', model: 'local-lab/team-model' })],
        validateMembers: true,
        runtimeProviderStatusById: providerStatusById,
        runtimeProviderLoadingById: providerLoadingById,
        openCodeLocalProviderIds: new Set(),
        openCodeLocalProviderLookupAuthoritative: false,
      })
    ).toBeNull();
  });

  it('preserves an inherited custom member route while project lookup is not authoritative', () => {
    const savedMember = member({ model: 'project-local/team-model' });

    expect(
      clearInheritedMemberModelsUnavailableForProvider({
        members: [savedMember],
        selectedProviderId: 'opencode',
        runtimeProviderStatusById: providerStatusById,
        openCodeLocalProviderIds: new Set(),
        openCodeLocalProviderLookupAuthoritative: false,
      })
    ).toEqual({ members: [savedMember], changed: false });
  });

  it('keeps an unproven custom route blocked by renderer validation', () => {
    expect(
      getDialogTeamModelValidationError({
        selectedProviderId: 'opencode',
        selectedModel: 'openrouter/auto',
        members: [member({ providerId: 'opencode', model: 'unknown-route/team-model' })],
        validateMembers: true,
        runtimeProviderStatusById: providerStatusById,
        runtimeProviderLoadingById: providerLoadingById,
        openCodeLocalProviderIds: new Set(['local-lab']),
        openCodeLocalProviderLookupAuthoritative: true,
      })
    ).toContain('bob: Model "unknown-route/team-model" is not available');
  });

  it('keeps an inherited OpenCode route even after empty-catalog verification is terminal', () => {
    const savedMember = member({ model: 'openrouter/auto' });
    const pending = {
      ...createOpenCodeProviderStatus(),
      models: [],
      verificationState: 'unknown' as const,
      statusCheckOutcome: 'pending' as const,
      modelCatalogRefreshState: 'loading' as const,
      modelCatalog: {
        ...createOpenCodeProviderStatus().modelCatalog!,
        status: 'degraded' as const,
        models: [],
        defaultModelId: null,
        defaultLaunchModel: null,
      },
    };
    const authoritative = {
      ...pending,
      verificationState: 'verified' as const,
      statusCheckOutcome: 'authoritative' as const,
      modelCatalogRefreshState: 'ready' as const,
      modelCatalog: {
        ...pending.modelCatalog,
        status: 'ready' as const,
        fetchedAt: '2026-01-01T00:00:00.000Z',
        staleAt: '2099-01-01T00:10:00.000Z',
      },
    };

    expect(
      clearInheritedMemberModelsUnavailableForProvider({
        members: [savedMember],
        selectedProviderId: 'opencode',
        runtimeProviderStatusById: new Map([['opencode', pending]]),
      })
    ).toEqual({ members: [savedMember], changed: false });

    const scoped = createOpenCodeProviderStatus();
    scoped.modelCatalogRefreshState = 'ready';
    scoped.modelCatalog = {
      ...scoped.modelCatalog!,
      fetchedAt: '2026-01-01T00:00:00.000Z',
      staleAt: '2099-01-01T00:10:00.000Z',
    };
    expect(
      clearInheritedMemberModelsUnavailableForProvider({
        members: [savedMember],
        selectedProviderId: 'opencode',
        runtimeProviderStatusById: new Map([['opencode', pending]]),
        openCodeProviderScopedStatusBySourceId: new Map([['openrouter', scoped]]),
      })
    ).toEqual({ members: [savedMember], changed: false });

    // Clearing would turn the route into Default, which the dialogs launch as
    // a concrete model. The route stays and validation blocks it instead.
    expect(
      clearInheritedMemberModelsUnavailableForProvider({
        members: [savedMember],
        selectedProviderId: 'opencode',
        runtimeProviderStatusById: new Map([['opencode', authoritative]]),
      })
    ).toEqual({ members: [savedMember], changed: false });
  });

  it('settles non-authoritative OpenCode preparation only with every selected scoped catalog fresh', () => {
    const passive = {
      ...createOpenCodeProviderStatus(),
      models: [],
      statusCheckOutcome: 'model_only' as const,
      verificationState: 'unknown' as const,
      modelCatalogRefreshState: 'loading' as const,
      backend: { kind: 'opencode-cli', label: 'OpenCode' },
      statusMessage: 'Checking...',
      modelCatalog: {
        ...createOpenCodeProviderStatus().modelCatalog!,
        status: 'degraded' as const,
        models: [],
        defaultModelId: null,
        defaultLaunchModel: null,
      },
    };
    const scoped = createOpenCodeProviderStatus();
    scoped.modelCatalogRefreshState = 'ready';
    scoped.modelCatalog = {
      ...scoped.modelCatalog!,
      fetchedAt: '2026-01-01T00:00:00.000Z',
      staleAt: '2099-01-01T00:10:00.000Z',
    };
    const evidence = {
      selectedModels: ['openrouter/auto'],
      scopedStatusBySourceId: new Map([['openrouter', scoped]]),
    };

    expect(hasSettledOpenCodeScopedPreparation(passive, evidence)).toBe(true);
    expect(
      hasSettledOpenCodeScopedPreparation(passive, {
        ...evidence,
        selectedModels: ['openrouter/auto', 'anthropic/claude-sonnet'],
      })
    ).toBe(false);
    expect(
      hasSettledOpenCodeScopedPreparation(passive, evidence, Date.parse('2100-01-01T00:00:00.000Z'))
    ).toBe(false);
    expect(isTeamProviderRuntimeStatusLoading('opencode', passive, false, evidence)).toBe(false);
    expect(
      createLaunchGuard(['opencode'], new Map([['opencode', passive]]), evidence).blocked(true)
    ).toBe(false);

    const authoritativeRefresh = {
      ...passive,
      authenticated: true,
      verificationState: 'verified' as const,
      statusCheckOutcome: 'authoritative' as const,
    };
    expect(hasSettledOpenCodeScopedPreparation(authoritativeRefresh, evidence)).toBe(true);
    expect(
      isTeamProviderRuntimeStatusLoading('opencode', authoritativeRefresh, false, evidence)
    ).toBe(false);
    expect(
      createLaunchGuard(
        ['opencode'],
        new Map([['opencode', authoritativeRefresh]]),
        evidence
      ).blocked(true)
    ).toBe(false);

    for (const fallback of [
      {
        statusCheckOutcome: 'pending' as const,
        statusCheckErrorCode: 'partial_response' as const,
      },
      {
        statusCheckOutcome: 'transient_error' as const,
        statusCheckErrorCode: 'runtime_missing' as const,
      },
    ]) {
      const fallbackStatus = { ...passive, ...fallback };
      expect(hasSettledOpenCodeScopedPreparation(fallbackStatus, evidence)).toBe(true);
      expect(isTeamProviderRuntimeStatusLoading('opencode', fallbackStatus, false, evidence)).toBe(
        false
      );
      expect(
        createLaunchGuard(['opencode'], new Map([['opencode', fallbackStatus]]), evidence).blocked(
          true
        )
      ).toBe(false);
      expect(
        canResolveOpenCodeLaunchBlockers([
          {
            providerId: 'opencode',
            providerStatus: fallbackStatus,
            detail: 'Passive status is still settling.',
          },
        ])
      ).toBe(true);
    }

    const timedOut = {
      ...passive,
      statusCheckOutcome: 'transient_error' as const,
      statusCheckErrorCode: 'timeout' as const,
    };
    expect(hasSettledOpenCodeScopedPreparation(timedOut, evidence)).toBe(false);
    expect(
      canResolveOpenCodeLaunchBlockers([
        {
          providerId: 'opencode',
          providerStatus: timedOut,
          detail: 'Provider status timed out.',
        },
      ])
    ).toBe(false);

    const failedScoped = {
      ...scoped,
      modelCatalogRefreshState: 'error' as const,
      modelCatalog: {
        ...scoped.modelCatalog,
        status: 'stale' as const,
        diagnostics: {
          ...scoped.modelCatalog.diagnostics,
          message: 'Provider catalog refresh failed.',
        },
      },
    };
    const failedEvidence = {
      ...evidence,
      scopedStatusBySourceId: new Map([['openrouter', failedScoped]]),
    };
    expect(isTeamProviderRuntimeStatusLoading('opencode', passive, false, failedEvidence)).toBe(
      false
    );
    expect(
      createLaunchGuard(['opencode'], new Map([['opencode', passive]]), failedEvidence).blockers(
        true
      )
    ).toEqual([
      expect.objectContaining({
        providerId: 'opencode',
        providerStatus: failedScoped,
        detail: 'Provider catalog refresh failed.',
      }),
    ]);

    const missingEvidence = { ...evidence, scopedStatusBySourceId: new Map() };
    expect(isTeamProviderRuntimeStatusLoading('opencode', passive, false, missingEvidence)).toBe(
      true
    );
    expect(
      createLaunchGuard(['opencode'], new Map([['opencode', passive]]), missingEvidence).blocked(
        true
      )
    ).toBe(true);
    expect(
      hasSettledOpenCodeScopedPreparation(passive, {
        ...evidence,
        selectedModels: ['unqualified-model'],
      })
    ).toBe(false);
    expect(
      hasSettledOpenCodeScopedPreparation(passive, {
        ...evidence,
        selectedModels: [],
      })
    ).toBe(false);
    expect(
      hasSettledOpenCodeScopedPreparation(passive, {
        ...missingEvidence,
        selectedModels: ['ollama/local-model'],
      })
    ).toBe(true);
    expect(
      hasSettledOpenCodeScopedPreparation(passive, {
        ...missingEvidence,
        selectedModels: ['local-lab/model'],
        localSourceIds: new Set(['local-lab']),
        localProviderLookupAuthoritative: true,
      })
    ).toBe(true);
    expect(
      hasSettledOpenCodeScopedPreparation(passive, {
        ...missingEvidence,
        selectedModels: ['local-lab/model'],
        localSourceIds: new Set(['local-lab']),
        localProviderLookupAuthoritative: false,
      })
    ).toBe(true);
    expect(
      hasSettledOpenCodeScopedPreparation(passive, {
        ...missingEvidence,
        selectedModels: ['unknown-local/model'],
        localSourceIds: new Set(['local-lab']),
        localProviderLookupAuthoritative: true,
      })
    ).toBe(false);
  });
});
