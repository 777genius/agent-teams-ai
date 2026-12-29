import {
  getAvailableTeamProviderModelOptions,
  getAvailableTeamProviderModels,
  getTeamModelSelectionError,
  getTeamModelUiDisabledReason,
  GPT_5_1_CODEX_MINI_UI_DISABLED_REASON,
  GPT_5_2_CODEX_UI_DISABLED_REASON,
  GPT_5_3_CODEX_SPARK_UI_DISABLED_REASON,
  isTeamModelAvailableForUi,
  isTeamProviderModelCatalogFresh,
  isTeamProviderModelCatalogSettled,
  isTeamProviderModelVerificationPending,
  normalizeExplicitTeamModelForUi,
  normalizeTeamModelForUi,
  type TeamModelRuntimeProviderStatus,
} from '@renderer/utils/teamModelAvailability';
import { isTeamProviderRuntimeStatusLoading } from '@renderer/utils/teamProviderRuntimeStatusLoading';
import { describe, expect, it } from 'vitest';

function createCodexProviderStatus(
  models: string[],
  overrides: Partial<TeamModelRuntimeProviderStatus> = {}
): TeamModelRuntimeProviderStatus {
  return {
    providerId: 'codex',
    models,
    authMethod: 'api_key',
    backend: {
      kind: 'codex-native',
      label: 'Codex native',
      endpointLabel: 'codex exec --json',
    },
    authenticated: true,
    supported: true,
    modelVerificationState: 'idle',
    modelAvailability: [],
    ...overrides,
  };
}

function createOpenCodeProviderStatus(
  models: string[],
  overrides: Partial<TeamModelRuntimeProviderStatus> = {}
): TeamModelRuntimeProviderStatus {
  return {
    providerId: 'opencode',
    models,
    authMethod: 'opencode_managed',
    backend: {
      kind: 'opencode-cli',
      label: 'OpenCode CLI',
    },
    authenticated: true,
    supported: true,
    modelVerificationState: 'idle',
    modelAvailability: [],
    ...overrides,
  };
}

function createAnthropicCompatibleProviderStatus(
  overrides: Partial<TeamModelRuntimeProviderStatus> = {}
): TeamModelRuntimeProviderStatus {
  return {
    providerId: 'anthropic',
    models: [],
    authMethod: 'api_key',
    backend: null,
    authenticated: true,
    supported: true,
    modelVerificationState: 'idle',
    modelAvailability: [],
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
    ...overrides,
  };
}

describe('teamModelAvailability', () => {
  it.each(['runtime', 'catalog'] as const)(
    'filters retired MiniMax text choices from the %s picker without adding routes',
    (source) => {
      const expected = [
        'minimax-coding-plan/MiniMax-M3',
        'minimax-cn/MiniMax-M3.1-Flash',
        'openrouter/minimax/minimax-m3',
        'openrouter/minimax/minimax-m3.1-flash:free',
        'opencode/minimax-m3-free',
        'opencode/minimax-m3.1-flash',
        'minimax/speech-2.8-hd',
        'openrouter/minimax/minimax-hailuo-02',
        'opencode/minimax-music-2.6',
        'custom/MiniMax-M2.7',
        'custom/minimax/minimax-m2.7',
        'openai/gpt-5.4',
      ];
      const retired = [
        'minimax-coding-plan/MiniMax-M2.7',
        'minimax-coding-plan/MiniMax-M3-highspeed',
        'minimax/MiniMax-M3:free',
        'minimax/MiniMax-Text-01',
        'openrouter/minimax/minimax-m2.7',
        'openrouter/minimax/minimax-m3-preview:free',
        'openrouter/minimax/minimax-m3.1-flash-highspeed',
        'opencode/minimax-m2.5-free',
        'opencode/minimax-m3-preview-free',
        'opencode/minimax-m3.1-flash-highspeed',
      ];
      const models = [...retired, ...expected];
      const providerStatus = createOpenCodeProviderStatus(source === 'runtime' ? models : [], {
        ...(source === 'catalog'
          ? {
              modelCatalog: {
                schemaVersion: 1,
                providerId: 'opencode',
                source: 'app-server',
                status: 'ready',
                fetchedAt: '2026-10-19T00:00:00.000Z',
                staleAt: '2026-10-19T00:10:00.000Z',
                defaultModelId: models[0],
                defaultLaunchModel: models[0],
                models: models.map((model) => ({
                  id: model,
                  launchModel: model,
                  displayName: model,
                  hidden: false,
                  supportedReasoningEfforts: [],
                  defaultReasoningEffort: null,
                  inputModalities: ['text'],
                  supportsPersonality: false,
                  isDefault: model === models[0],
                  upgrade: false,
                  source: 'app-server',
                  badgeLabel: null,
                })),
                diagnostics: { configReadState: 'ready', appServerState: 'healthy' },
              },
            }
          : {}),
      });

      expect(new Set(getAvailableTeamProviderModels('opencode', providerStatus))).toEqual(
        new Set(expected)
      );
      expect(
        new Set(
          getAvailableTeamProviderModelOptions('opencode', providerStatus).map(
            (option) => option.value
          )
        )
      ).toEqual(new Set(['', ...expected]));
      for (const absentRoute of [
        'minimax-coding-plan/MiniMax-M3.1-Flash',
        'openrouter/minimax/minimax-m3.1-flash',
        'opencode/minimax-m3.1-flash-free',
      ]) {
        expect(getAvailableTeamProviderModels('opencode', providerStatus)).not.toContain(
          absentRoute
        );
      }
      for (const savedModel of [...retired, 'custom/MiniMax-M2.7']) {
        expect(normalizeExplicitTeamModelForUi('opencode', savedModel)).toBe(savedModel);
      }
    }
  );

  it.each(['cursor-acp/auto', 'kiro/auto'])(
    'keeps extension-bound model %s visible but unavailable for team launch',
    (modelId) => {
      const providerStatus = createOpenCodeProviderStatus([modelId]);

      expect(getAvailableTeamProviderModelOptions('opencode', providerStatus)).toEqual(
        expect.arrayContaining([expect.objectContaining({ value: modelId })])
      );
      expect(isTeamModelAvailableForUi('opencode', modelId, providerStatus)).toBe(false);
      expect(getTeamModelSelectionError('opencode', modelId, providerStatus)).toContain(
        'not supported by the current Agent Teams launch runtime'
      );
    }
  );

  it('keeps Codex pending while its runtime checks a settled cached catalog', () => {
    const providerStatus = createCodexProviderStatus(['gpt-5.4'], {
      modelCatalogRefreshState: 'ready',
      statusMessage: 'Checking...',
      modelCatalog: {
        schemaVersion: 1,
        providerId: 'codex',
        source: 'app-server',
        status: 'ready',
        fetchedAt: '2026-07-20T12:00:00.000Z',
        staleAt: '2026-07-20T12:10:00.000Z',
        defaultModelId: 'gpt-5.4',
        defaultLaunchModel: 'gpt-5.4',
        diagnostics: {
          configReadState: 'ready',
          appServerState: 'healthy',
        },
        models: [],
      },
    });

    expect(isTeamProviderModelCatalogSettled('codex', providerStatus)).toBe(true);
    expect(isTeamProviderModelVerificationPending('codex', providerStatus)).toBe(true);
    expect(isTeamProviderRuntimeStatusLoading('codex', providerStatus, false)).toBe(true);
  });

  it('keeps a hydrated OpenCode runtime ready while its catalog refreshes in the background', () => {
    const providerStatus = createOpenCodeProviderStatus(['openrouter/openai/gpt-5.4'], {
      modelCatalogRefreshState: 'loading',
      statusMessage: 'Checking...',
    });

    expect(isTeamProviderModelVerificationPending('opencode', providerStatus)).toBe(false);
    expect(isTeamProviderRuntimeStatusLoading('opencode', providerStatus, false)).toBe(false);
  });

  it('keeps an explicit provider or auth refresh loading even with cached models', () => {
    const providerStatus = createOpenCodeProviderStatus(['openrouter/openai/gpt-5.4'], {
      modelCatalogRefreshState: 'loading',
      statusMessage: 'Checking...',
    });

    expect(isTeamProviderRuntimeStatusLoading('opencode', providerStatus, true)).toBe(true);
  });

  it('keeps the OpenCode runtime pending until its first model snapshot arrives', () => {
    const providerStatus = createOpenCodeProviderStatus([], {
      modelCatalogRefreshState: 'loading',
      statusMessage: 'Checking...',
    });

    expect(isTeamProviderModelVerificationPending('opencode', providerStatus)).toBe(true);
    expect(isTeamProviderRuntimeStatusLoading('opencode', providerStatus, true)).toBe(true);
    expect(isTeamProviderRuntimeStatusLoading('opencode', null, true)).toBe(true);
  });

  it('keeps a passive app-server summary pending until its provider-scoped catalog settles', () => {
    const providerStatus = createOpenCodeProviderStatus([], {
      modelCatalogRefreshState: 'loading',
      runtimeCapabilities: {
        modelCatalog: { dynamic: true, source: 'app-server' },
      },
      statusMessage: 'Passive summary loaded',
    });

    expect(isTeamProviderModelVerificationPending('opencode', providerStatus)).toBe(true);
    expect(isTeamProviderRuntimeStatusLoading('opencode', providerStatus, false)).toBe(true);
    expect(isTeamProviderRuntimeStatusLoading('opencode', providerStatus, true)).toBe(true);
  });

  it('treats only ready, unexpired provider catalogs as fresh', () => {
    const providerStatus = createOpenCodeProviderStatus(['openrouter/openai/gpt-5.4'], {
      modelCatalogRefreshState: 'ready',
      modelCatalog: {
        schemaVersion: 1,
        providerId: 'opencode',
        source: 'app-server',
        status: 'ready',
        fetchedAt: '2026-07-20T12:00:00.000Z',
        staleAt: '2026-07-20T12:10:00.000Z',
        defaultModelId: 'openrouter/openai/gpt-5.4',
        defaultLaunchModel: 'openrouter/openai/gpt-5.4',
        diagnostics: {
          configReadState: 'ready',
          appServerState: 'healthy',
        },
        models: [],
      },
    });

    expect(
      isTeamProviderModelCatalogFresh(
        'opencode',
        providerStatus,
        Date.parse('2026-07-20T12:05:00.000Z')
      )
    ).toBe(true);
    expect(
      isTeamProviderModelCatalogFresh(
        'opencode',
        providerStatus,
        Date.parse('2026-07-20T12:11:00.000Z')
      )
    ).toBe(false);
    expect(
      isTeamProviderModelCatalogFresh('opencode', {
        ...providerStatus,
        modelCatalogRefreshState: 'error',
      })
    ).toBe(false);
    expect(
      isTeamProviderModelCatalogFresh('opencode', {
        ...providerStatus,
        modelCatalog: providerStatus.modelCatalog
          ? { ...providerStatus.modelCatalog, status: 'stale' }
          : null,
      })
    ).toBe(false);
  });

  it('treats a terminal OpenCode catalog as settled without calling it fresh', () => {
    const providerStatus = createOpenCodeProviderStatus([], {
      modelCatalogRefreshState: 'ready',
      statusMessage: 'Model catalog unavailable',
      modelCatalog: {
        schemaVersion: 1,
        providerId: 'opencode',
        source: 'app-server',
        status: 'unavailable',
        fetchedAt: '2026-07-20T12:00:00.000Z',
        staleAt: '2026-07-20T12:00:00.000Z',
        defaultModelId: null,
        defaultLaunchModel: null,
        diagnostics: {
          configReadState: 'failed',
          appServerState: 'degraded',
          message: 'OpenCode app server did not return a catalog',
        },
        models: [],
      },
    });

    expect(isTeamProviderModelCatalogFresh('opencode', providerStatus)).toBe(false);
    expect(isTeamProviderModelCatalogSettled('opencode', providerStatus)).toBe(true);
    expect(isTeamProviderModelVerificationPending('opencode', providerStatus)).toBe(false);
    expect(isTeamProviderRuntimeStatusLoading('opencode', providerStatus, false)).toBe(false);
  });

  it('uses runtime-reported Codex models as the source of truth', () => {
    const providerStatus = createCodexProviderStatus(['gpt-5.4', 'gpt-5.3-codex']);

    expect(getAvailableTeamProviderModels('codex', providerStatus)).toEqual([
      'gpt-5.4',
      'gpt-5.3-codex',
    ]);
  });

  it('filters only the Codex models that remain UI-disabled on the native runtime path', () => {
    const providerStatus = createCodexProviderStatus([
      'gpt-5.4',
      'gpt-5.3-codex-spark',
      'gpt-5.2-codex',
      'gpt-5.1-codex-mini',
      'gpt-5.1-codex-max',
    ]);

    expect(getAvailableTeamProviderModels('codex', providerStatus)).toEqual([
      'gpt-5.4',
      'gpt-5.1-codex-max',
    ]);
  });

  it('keeps 5.1 Codex Max available on the native runtime path', () => {
    const providerStatus = createCodexProviderStatus(['gpt-5.4', 'gpt-5.1-codex-max'], {
      authMethod: 'api_key',
      backend: {
        kind: 'codex-native',
        label: 'Codex native',
        endpointLabel: 'codex exec --json',
      },
    });

    expect(getAvailableTeamProviderModels('codex', providerStatus)).toEqual([
      'gpt-5.4',
      'gpt-5.1-codex-max',
    ]);
  });

  it('hides 5.1 Codex Max on the ChatGPT subscription-backed path', () => {
    const providerStatus = createCodexProviderStatus(['gpt-5.4', 'gpt-5.1-codex-max'], {
      authMethod: 'chatgpt',
      backend: {
        kind: 'codex-native',
        label: 'Codex native',
        endpointLabel: 'codex exec --json',
        authMethodDetail: 'chatgpt',
      },
    });

    expect(getAvailableTeamProviderModels('codex', providerStatus)).toEqual(['gpt-5.4']);
    expect(normalizeTeamModelForUi('codex', 'gpt-5.1-codex-max', providerStatus)).toBe('');
    expect(getTeamModelSelectionError('codex', 'gpt-5.1-codex-max', providerStatus)).toContain(
      'Temporarily disabled for team agents - this model is not currently available on the Codex native runtime.'
    );
  });

  it('builds Codex model options from the runtime list plus disabled safety entries', () => {
    const providerStatus = createCodexProviderStatus(['gpt-5.4', 'gpt-5.3-codex']);

    expect(getAvailableTeamProviderModelOptions('codex', providerStatus)).toEqual([
      { value: '', label: 'Default', badgeLabel: 'Default' },
      {
        value: 'gpt-5.4',
        label: '5.4',
        badgeLabel: undefined,
        availabilityStatus: 'available',
        availabilityReason: null,
      },
      {
        value: 'gpt-5.3-codex',
        label: '5.3 Codex',
        badgeLabel: undefined,
        availabilityStatus: 'available',
        availabilityReason: null,
      },
      {
        value: 'gpt-5.3-codex-spark',
        label: '5.3 Codex Spark',
        badgeLabel: undefined,
        availabilityStatus: null,
        availabilityReason: null,
      },
      {
        value: 'gpt-5.2-codex',
        label: '5.2 Codex',
        badgeLabel: undefined,
        availabilityStatus: null,
        availabilityReason: null,
      },
      {
        value: 'gpt-5.1-codex-mini',
        label: '5.1 Codex Mini',
        badgeLabel: undefined,
        availabilityStatus: null,
        availabilityReason: null,
      },
    ]);
  });

  it('treats runtime-reported unavailable models as non-selectable', () => {
    const providerStatus = createCodexProviderStatus(['gpt-5.4'], {
      modelAvailability: [
        {
          modelId: 'gpt-5.4',
          status: 'unavailable',
          reason: 'No access for this account',
          checkedAt: null,
        },
      ],
    });

    expect(getAvailableTeamProviderModels('codex', providerStatus)).toEqual([]);
    expect(normalizeTeamModelForUi('codex', 'gpt-5.4', providerStatus)).toBe('');
    expect(getTeamModelSelectionError('codex', 'gpt-5.4', providerStatus)).toContain(
      'No access for this account'
    );
    expect(getAvailableTeamProviderModelOptions('codex', providerStatus)).toEqual([
      { value: '', label: 'Default', badgeLabel: 'Default' },
      {
        value: 'gpt-5.4',
        label: '5.4',
        badgeLabel: undefined,
        availabilityStatus: 'unavailable',
        availabilityReason: 'No access for this account',
      },
      {
        value: 'gpt-5.3-codex-spark',
        label: '5.3 Codex Spark',
        badgeLabel: undefined,
        availabilityStatus: null,
        availabilityReason: null,
      },
      {
        value: 'gpt-5.2-codex',
        label: '5.2 Codex',
        badgeLabel: undefined,
        availabilityStatus: null,
        availabilityReason: null,
      },
      {
        value: 'gpt-5.1-codex-mini',
        label: '5.1 Codex Mini',
        badgeLabel: undefined,
        availabilityStatus: null,
        availabilityReason: null,
      },
    ]);
  });

  it('keeps OpenCode raw ids intact while exposing readable labels and source badges', () => {
    const providerStatus = createOpenCodeProviderStatus([
      'openai/gpt-5.4',
      'openrouter/moonshotai/kimi-k2',
      'opencode/big-pickle',
    ]);

    expect(getAvailableTeamProviderModels('opencode', providerStatus)).toEqual([
      'opencode/big-pickle',
      'openai/gpt-5.4',
      'openrouter/moonshotai/kimi-k2',
    ]);

    expect(getAvailableTeamProviderModelOptions('opencode', providerStatus)).toEqual([
      { value: '', label: 'Default', badgeLabel: 'Default' },
      {
        value: 'opencode/big-pickle',
        label: 'big-pickle',
        badgeLabel: 'OpenCode Zen',
        availabilityStatus: 'available',
        availabilityReason: null,
      },
      {
        value: 'openai/gpt-5.4',
        label: 'GPT-5.4',
        badgeLabel: 'OpenAI',
        availabilityStatus: 'available',
        availabilityReason: null,
      },
      {
        value: 'openrouter/moonshotai/kimi-k2',
        label: 'moonshotai/kimi-k2',
        badgeLabel: 'OpenRouter',
        availabilityStatus: 'available',
        availabilityReason: null,
      },
    ]);
    expect(
      normalizeTeamModelForUi('opencode', 'openrouter/moonshotai/kimi-k2', providerStatus)
    ).toBe('openrouter/moonshotai/kimi-k2');
  });

  it('keeps the live OpenCode model list authoritative when the catalog is broader', () => {
    const providerStatus = createOpenCodeProviderStatus(['opencode/big-pickle'], {
      modelCatalog: {
        schemaVersion: 1,
        providerId: 'opencode',
        source: 'app-server',
        status: 'ready',
        fetchedAt: '2026-05-12T00:00:00.000Z',
        staleAt: '2026-05-12T00:10:00.000Z',
        defaultModelId: 'opencode/big-pickle',
        defaultLaunchModel: 'opencode/big-pickle',
        models: [
          {
            id: 'opencode/minimax-m3-free',
            launchModel: 'opencode/minimax-m3-free',
            displayName: 'opencode/minimax-m3-free',
            hidden: false,
            supportedReasoningEfforts: [],
            defaultReasoningEffort: null,
            inputModalities: ['text'],
            supportsPersonality: true,
            isDefault: false,
            upgrade: false,
            source: 'app-server',
            badgeLabel: 'Free',
          },
          {
            id: 'opencode/big-pickle',
            launchModel: 'opencode/big-pickle',
            displayName: 'opencode/big-pickle',
            hidden: false,
            supportedReasoningEfforts: [],
            defaultReasoningEffort: null,
            inputModalities: ['text'],
            supportsPersonality: true,
            isDefault: true,
            upgrade: false,
            source: 'app-server',
            badgeLabel: 'Free',
          },
          {
            id: 'openrouter/hidden-model',
            launchModel: 'openrouter/hidden-model',
            displayName: 'openrouter/hidden-model',
            hidden: true,
            supportedReasoningEfforts: [],
            defaultReasoningEffort: null,
            inputModalities: ['text'],
            supportsPersonality: true,
            isDefault: false,
            upgrade: false,
            source: 'app-server',
            badgeLabel: null,
          },
        ],
        diagnostics: {
          configReadState: 'ready',
          appServerState: 'healthy',
        },
      },
    });

    expect(getAvailableTeamProviderModels('opencode', providerStatus)).toEqual([
      'opencode/big-pickle',
    ]);
    expect(getAvailableTeamProviderModelOptions('opencode', providerStatus)).toEqual([
      { value: '', label: 'Default', badgeLabel: 'Default' },
      {
        value: 'opencode/big-pickle',
        label: 'big-pickle',
        badgeLabel: 'OpenCode Zen',
        availabilityStatus: 'available',
        availabilityReason: null,
      },
    ]);
    expect(normalizeTeamModelForUi('opencode', 'opencode/minimax-m3-free', providerStatus)).toBe(
      ''
    );
    expect(
      getTeamModelSelectionError('opencode', 'opencode/minimax-m3-free', providerStatus)
    ).toContain('is not available for the current OpenCode runtime');
  });

  it('uses the OpenCode model catalog when runtime models are empty', () => {
    const providerStatus = createOpenCodeProviderStatus([], {
      modelCatalog: {
        schemaVersion: 1,
        providerId: 'opencode',
        source: 'app-server',
        status: 'ready',
        fetchedAt: '2026-05-12T00:00:00.000Z',
        staleAt: '2026-05-12T00:10:00.000Z',
        defaultModelId: 'opencode/big-pickle',
        defaultLaunchModel: 'opencode/big-pickle',
        models: [
          {
            id: 'opencode/big-pickle',
            launchModel: 'opencode/big-pickle',
            displayName: 'opencode/big-pickle',
            hidden: false,
            supportedReasoningEfforts: [],
            defaultReasoningEffort: null,
            inputModalities: ['text'],
            supportsPersonality: true,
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
            supportsPersonality: true,
            isDefault: false,
            upgrade: false,
            source: 'app-server',
            badgeLabel: null,
          },
        ],
        diagnostics: {
          configReadState: 'ready',
          appServerState: 'healthy',
        },
      },
    });

    expect(getAvailableTeamProviderModels('opencode', providerStatus)).toEqual([
      'opencode/big-pickle',
      'openai/gpt-5.4',
    ]);
    expect(
      getAvailableTeamProviderModelOptions('opencode', providerStatus).map((option) => option.value)
    ).toEqual(['', 'opencode/big-pickle', 'openai/gpt-5.4']);
  });

  it('does not reject stale OpenCode selections when the runtime exposes only Default', () => {
    const providerStatus = createOpenCodeProviderStatus([], {
      modelCatalogRefreshState: 'ready',
      modelCatalog: {
        schemaVersion: 1,
        providerId: 'opencode',
        source: 'app-server',
        status: 'ready',
        fetchedAt: '2026-05-12T00:00:00.000Z',
        staleAt: '2026-05-12T00:10:00.000Z',
        defaultModelId: null,
        defaultLaunchModel: null,
        models: [],
        diagnostics: {
          configReadState: 'ready',
          appServerState: 'healthy',
        },
      },
      modelAvailability: [
        {
          modelId: 'opencode/big-pickle',
          status: 'unavailable',
          reason: 'Selected model was not found in the live OpenCode catalog',
          checkedAt: null,
        },
      ],
    });

    expect(getAvailableTeamProviderModelOptions('opencode', providerStatus)).toEqual([
      { value: '', label: 'Default', badgeLabel: 'Default' },
    ]);
    expect(
      getTeamModelSelectionError('opencode', 'opencode/big-pickle', providerStatus)
    ).toBeNull();
  });

  it('reports OpenCode openai routes unavailable when OpenAI auth is invalid', () => {
    const providerStatus = createOpenCodeProviderStatus(['openai/gpt-5.4', 'opencode/big-pickle'], {
      statusMessage: 'OpenAI token invalid',
      detailMessage: 'OpenAI token refresh failed: 401',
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
    });

    expect(getTeamModelSelectionError('opencode', 'openai/gpt-5.4', providerStatus)).toContain(
      'OpenCode OpenAI provider authentication failed'
    );
    expect(
      getTeamModelSelectionError('opencode', 'opencode/big-pickle', providerStatus)
    ).toBeNull();
  });

  it('clears stale Codex selections when runtime no longer reports that model', () => {
    const providerStatus = createCodexProviderStatus(['gpt-5.4', 'gpt-5.3-codex']);

    expect(normalizeTeamModelForUi('codex', 'gpt-5.2-codex', providerStatus)).toBe('');
    expect(normalizeTeamModelForUi('codex', 'gpt-5.4', providerStatus)).toBe('gpt-5.4');
  });

  it('reports an explicit error when a Codex model is unsupported by the current runtime', () => {
    const providerStatus = createCodexProviderStatus(['gpt-5.4', 'gpt-5.3-codex']);

    expect(getTeamModelSelectionError('codex', 'gpt-5.2-codex', providerStatus)).toContain(
      'Temporarily disabled for team agents'
    );
    expect(getTeamModelSelectionError('codex', 'gpt-5.4', providerStatus)).toBeNull();
  });

  it('does not raise a hard validation error while explicit Codex models are still loading', () => {
    expect(getTeamModelSelectionError('codex', 'gpt-5.4')).toBeNull();
    expect(getTeamModelSelectionError('codex', '')).toBeNull();
  });

  it('keeps known Codex selections stable while the runtime is still on placeholder checking state', () => {
    const providerStatus = createCodexProviderStatus([], {
      authMethod: null,
      backend: null,
      authenticated: false,
      supported: false,
      verificationState: 'unknown',
      modelVerificationState: 'idle',
      statusMessage: 'Checking...',
    });

    expect(normalizeTeamModelForUi('codex', 'gpt-5.4', providerStatus)).toBe('gpt-5.4');
    expect(getTeamModelSelectionError('codex', 'gpt-5.4', providerStatus)).toBeNull();
    expect(getAvailableTeamProviderModelOptions('codex', providerStatus)).toEqual([
      { value: '', label: 'Default', badgeLabel: 'Default' },
      { value: 'gpt-5.5', label: '5.5', badgeLabel: '5.5' },
      { value: 'gpt-5.4', label: '5.4', badgeLabel: '5.4' },
      { value: 'gpt-5.4-mini', label: '5.4 Mini', badgeLabel: '5.4-mini' },
      { value: 'gpt-5.3-codex', label: '5.3 Codex', badgeLabel: '5.3-codex' },
      {
        value: 'gpt-5.3-codex-spark',
        label: '5.3 Codex Spark',
        badgeLabel: '5.3-codex-spark',
        uiDisabledReason: GPT_5_3_CODEX_SPARK_UI_DISABLED_REASON,
      },
      { value: 'gpt-5.2', label: '5.2', badgeLabel: '5.2' },
      {
        value: 'gpt-5.2-codex',
        label: '5.2 Codex',
        badgeLabel: '5.2-codex',
        uiDisabledReason: GPT_5_2_CODEX_UI_DISABLED_REASON,
      },
      {
        value: 'gpt-5.1-codex-mini',
        label: '5.1 Codex Mini',
        badgeLabel: '5.1-codex-mini',
        uiDisabledReason: GPT_5_1_CODEX_MINI_UI_DISABLED_REASON,
      },
      { value: 'gpt-5.1-codex-max', label: '5.1 Codex Max', badgeLabel: '5.1-codex-max' },
    ]);
  });

  it('keeps known Codex selections stable while Codex native account truth is loaded before the runtime model catalog', () => {
    const providerStatus = createCodexProviderStatus([], {
      authMethod: 'chatgpt',
      backend: {
        kind: 'codex-native',
        label: 'Codex native',
        endpointLabel: 'codex exec --json',
      },
      authenticated: true,
      supported: true,
      verificationState: 'verified',
      modelVerificationState: 'idle',
      statusMessage: 'ChatGPT account ready',
    });

    expect(normalizeTeamModelForUi('codex', 'gpt-5.4', providerStatus)).toBe('gpt-5.4');
    expect(getTeamModelSelectionError('codex', 'gpt-5.4', providerStatus)).toBeNull();
  });

  it('keeps runtime models selectable without per-model verification state', () => {
    const providerStatus = createCodexProviderStatus(['gpt-5.4']);
    expect(normalizeTeamModelForUi('codex', 'gpt-5.4', providerStatus)).toBe('gpt-5.4');
    expect(getAvailableTeamProviderModels('codex', providerStatus)).toEqual(['gpt-5.4']);
    expect(getTeamModelSelectionError('codex', 'gpt-5.4', providerStatus)).toBeNull();
  });

  it('does not require runtime verification for Anthropic curated models', () => {
    expect(normalizeTeamModelForUi('anthropic', 'opus')).toBe('opus');
    expect(getTeamModelSelectionError('anthropic', 'opus')).toBeNull();
  });

  it('keeps Anthropic Fable, Sonnet 5, Opus 4.8, explicit 4.7, and explicit 4.6 in the fallback selector options', () => {
    expect(getAvailableTeamProviderModelOptions('anthropic')).toEqual([
      {
        value: '',
        label: 'Default',
        badgeLabel: 'Default',
        availabilityStatus: undefined,
        availabilityReason: undefined,
      },
      {
        value: 'fable',
        label: 'Fable 5',
        badgeLabel: 'Fable 5',
        availabilityStatus: 'available',
        availabilityReason: null,
      },
      {
        value: 'opus',
        label: 'Opus 4.8',
        badgeLabel: 'Opus 4.8',
        availabilityStatus: 'available',
        availabilityReason: null,
      },
      {
        value: 'claude-sonnet-5',
        label: 'Sonnet 5',
        badgeLabel: 'Sonnet 5',
        availabilityStatus: 'available',
        availabilityReason: null,
      },
      {
        value: 'claude-opus-4-7',
        label: 'Opus 4.7',
        badgeLabel: 'Opus 4.7',
        availabilityStatus: 'available',
        availabilityReason: null,
      },
      {
        value: 'claude-opus-4-6',
        label: 'Opus 4.6',
        badgeLabel: 'Opus 4.6',
        availabilityStatus: 'available',
        availabilityReason: null,
      },
      {
        value: 'sonnet',
        label: 'Sonnet 4.6',
        badgeLabel: 'Sonnet 4.6',
        availabilityStatus: 'available',
        availabilityReason: null,
      },
      {
        value: 'haiku',
        label: 'Haiku 4.5',
        badgeLabel: 'Haiku 4.5',
        availabilityStatus: 'available',
        availabilityReason: null,
      },
    ]);
  });

  it('does not let stale first-party Anthropic runtime labels downgrade the Opus alias', () => {
    const providerStatus: TeamModelRuntimeProviderStatus = {
      providerId: 'anthropic',
      models: ['opus', 'claude-opus-4-7'],
      authMethod: 'oauth',
      backend: null,
      authenticated: true,
      supported: true,
      modelVerificationState: 'idle',
      modelAvailability: [],
      modelCatalog: {
        schemaVersion: 1,
        providerId: 'anthropic',
        source: 'anthropic-models-api',
        status: 'ready',
        fetchedAt: '2026-05-31T00:00:00.000Z',
        staleAt: '2026-05-31T00:10:00.000Z',
        defaultModelId: 'opus',
        defaultLaunchModel: 'opus',
        diagnostics: {
          configReadState: 'ready',
          appServerState: 'healthy',
        },
        models: [
          {
            id: 'claude-sonnet-5',
            launchModel: 'claude-sonnet-5',
            displayName: 'Sonnet 5',
            hidden: false,
            supportedReasoningEfforts: ['low', 'medium', 'high', 'max'],
            defaultReasoningEffort: 'high',
            inputModalities: ['text', 'image'],
            supportsPersonality: false,
            isDefault: false,
            upgrade: false,
            source: 'anthropic-models-api',
          },
          {
            id: 'opus',
            launchModel: 'opus',
            displayName: 'Opus 4.7',
            hidden: false,
            supportedReasoningEfforts: ['low', 'medium', 'high', 'max'],
            defaultReasoningEffort: 'high',
            inputModalities: ['text', 'image'],
            supportsPersonality: false,
            isDefault: true,
            upgrade: false,
            source: 'anthropic-models-api',
          },
        ],
      },
    };

    const options = getAvailableTeamProviderModelOptions('anthropic', providerStatus);

    expect(options.find((option) => option.value === 'opus')).toMatchObject({
      label: 'Opus 4.8',
      badgeLabel: 'Opus 4.8',
    });
    expect(options.find((option) => option.value === 'claude-opus-4-7')).toBeUndefined();
  });

  it('uses first-party Anthropic catalog models without curated fallback rows', () => {
    const providerStatus: TeamModelRuntimeProviderStatus = {
      providerId: 'anthropic',
      models: ['opus', 'claude-sonnet-4-7'],
      authMethod: 'oauth',
      backend: null,
      authenticated: true,
      supported: true,
      modelVerificationState: 'idle',
      modelAvailability: [],
      modelCatalog: {
        schemaVersion: 1,
        providerId: 'anthropic',
        source: 'anthropic-models-api',
        status: 'ready',
        fetchedAt: '2026-06-20T00:00:00.000Z',
        staleAt: '2026-06-20T00:10:00.000Z',
        defaultModelId: 'opus',
        defaultLaunchModel: 'opus',
        diagnostics: {
          configReadState: 'ready',
          appServerState: 'healthy',
        },
        models: [
          {
            id: 'claude-sonnet-5',
            launchModel: 'claude-sonnet-5',
            displayName: 'Sonnet 5',
            hidden: false,
            supportedReasoningEfforts: ['low', 'medium', 'high', 'max'],
            defaultReasoningEffort: 'high',
            inputModalities: ['text', 'image'],
            supportsPersonality: false,
            isDefault: false,
            upgrade: false,
            source: 'anthropic-models-api',
          },
          {
            id: 'opus',
            launchModel: 'opus',
            displayName: 'Opus 4.9',
            hidden: false,
            supportedReasoningEfforts: ['low', 'medium', 'high', 'max'],
            defaultReasoningEffort: 'high',
            inputModalities: ['text', 'image'],
            supportsPersonality: false,
            isDefault: true,
            upgrade: false,
            source: 'anthropic-models-api',
          },
          {
            id: 'claude-sonnet-4-7',
            launchModel: 'claude-sonnet-4-7',
            displayName: 'Sonnet 4.7',
            hidden: false,
            supportedReasoningEfforts: ['low', 'medium', 'high', 'max'],
            defaultReasoningEffort: 'high',
            inputModalities: ['text', 'image'],
            supportsPersonality: false,
            isDefault: false,
            upgrade: false,
            source: 'anthropic-models-api',
          },
          {
            id: 'claude-sonnet-4-7[1m]',
            launchModel: 'claude-sonnet-4-7[1m]',
            displayName: 'Sonnet 4.7 (1M)',
            hidden: true,
            supportedReasoningEfforts: ['low', 'medium', 'high', 'max'],
            defaultReasoningEffort: 'high',
            inputModalities: ['text', 'image'],
            supportsPersonality: false,
            isDefault: false,
            upgrade: false,
            source: 'anthropic-models-api',
          },
        ],
      },
    };

    const options = getAvailableTeamProviderModelOptions('anthropic', providerStatus);
    const values = options.map((option) => option.value);

    expect(values).not.toContain('fable');
    expect(values).not.toContain('claude-mythos-5');
    expect(options.find((option) => option.value === 'opus')).toMatchObject({
      label: 'Opus 4.9',
      badgeLabel: 'Opus 4.9',
    });
    expect(options.find((option) => option.value === 'claude-sonnet-5')).toMatchObject({
      label: 'Sonnet 5',
      badgeLabel: 'Sonnet 5',
      availabilityStatus: 'available',
    });
    expect(values.indexOf('claude-sonnet-5')).toBeLessThan(values.indexOf('opus'));
    expect(values).toContain('claude-sonnet-4-7');
    expect(values).not.toContain('claude-opus-4-7');
    expect(values).not.toContain('claude-sonnet-4-7[1m]');
    expect(normalizeTeamModelForUi('anthropic', 'claude-sonnet-4-7', providerStatus)).toBe(
      'claude-sonnet-4-7'
    );
    expect(getTeamModelSelectionError('anthropic', 'claude-sonnet-4-7', providerStatus)).toBeNull();
  });

  it('hides Claude Code removed Anthropic models even when the API catalog still lists them', () => {
    const providerStatus: TeamModelRuntimeProviderStatus = {
      providerId: 'anthropic',
      models: ['claude-fable-5', 'claude-opus-4-1-20250805'],
      authMethod: 'oauth',
      backend: null,
      authenticated: true,
      supported: true,
      modelVerificationState: 'idle',
      modelAvailability: [],
      modelCatalogRefreshState: 'ready',
      modelCatalog: {
        schemaVersion: 1,
        providerId: 'anthropic',
        source: 'anthropic-models-api',
        status: 'ready',
        fetchedAt: '2026-07-04T00:00:00.000Z',
        staleAt: '2999-01-01T00:00:00.000Z',
        defaultModelId: 'claude-fable-5',
        defaultLaunchModel: 'claude-fable-5',
        diagnostics: {
          configReadState: 'ready',
          appServerState: 'healthy',
        },
        models: [
          {
            id: 'claude-fable-5',
            launchModel: 'claude-fable-5',
            displayName: 'Fable 5',
            hidden: false,
            supportedReasoningEfforts: ['low', 'medium', 'high', 'max'],
            defaultReasoningEffort: 'high',
            inputModalities: ['text', 'image'],
            supportsPersonality: false,
            isDefault: true,
            upgrade: false,
            source: 'anthropic-models-api',
          },
          {
            id: 'claude-opus-4-1-20250805',
            launchModel: 'claude-opus-4-1-20250805',
            displayName: 'Opus 4.1',
            hidden: false,
            supportedReasoningEfforts: ['low', 'medium', 'high'],
            defaultReasoningEffort: 'high',
            inputModalities: ['text', 'image'],
            supportsPersonality: false,
            isDefault: false,
            upgrade: false,
            source: 'anthropic-models-api',
          },
        ],
      },
    };

    const values = getAvailableTeamProviderModelOptions('anthropic', providerStatus).map(
      (option) => option.value
    );

    expect(values).toContain('claude-fable-5');
    expect(values).not.toContain('claude-opus-4-1-20250805');
    expect(normalizeTeamModelForUi('anthropic', 'claude-opus-4-1-20250805', providerStatus)).toBe(
      ''
    );
    expect(
      getTeamModelSelectionError('anthropic', 'claude-opus-4-1-20250805', providerStatus)
    ).toContain('not available');
  });

  it('makes Mythos selectable when the first-party Anthropic catalog reports account access', () => {
    const providerStatus: TeamModelRuntimeProviderStatus = {
      providerId: 'anthropic',
      models: ['claude-mythos-5'],
      authMethod: 'oauth',
      backend: null,
      authenticated: true,
      supported: true,
      modelVerificationState: 'idle',
      modelAvailability: [],
      modelCatalog: {
        schemaVersion: 1,
        providerId: 'anthropic',
        source: 'anthropic-models-api',
        status: 'ready',
        fetchedAt: '2026-06-20T00:00:00.000Z',
        staleAt: '2026-06-20T00:10:00.000Z',
        defaultModelId: 'claude-fable-5',
        defaultLaunchModel: 'claude-fable-5',
        diagnostics: {
          configReadState: 'ready',
          appServerState: 'healthy',
        },
        models: [
          {
            id: 'claude-fable-5',
            launchModel: 'claude-fable-5',
            displayName: 'Fable 5',
            hidden: false,
            supportedReasoningEfforts: ['low', 'medium', 'high', 'max'],
            defaultReasoningEffort: 'high',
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
            supportedReasoningEfforts: ['low', 'medium', 'high', 'max'],
            defaultReasoningEffort: 'high',
            inputModalities: ['text', 'image'],
            supportsPersonality: false,
            isDefault: false,
            upgrade: false,
            source: 'anthropic-models-api',
          },
        ],
      },
    };

    expect(getTeamModelUiDisabledReason('anthropic', 'claude-mythos-5', providerStatus)).toBeNull();
    expect(normalizeTeamModelForUi('anthropic', 'claude-mythos-5', providerStatus)).toBe(
      'claude-mythos-5'
    );
    expect(getTeamModelSelectionError('anthropic', 'claude-mythos-5', providerStatus)).toBeNull();
    expect(getAvailableTeamProviderModelOptions('anthropic', providerStatus)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          value: 'claude-mythos-5',
          label: 'Mythos 5',
          badgeLabel: 'Mythos 5',
          availabilityStatus: 'available',
        }),
      ])
    );
  });

  it('keeps known Anthropic full model ids selectable without runtime verification', () => {
    expect(normalizeTeamModelForUi('anthropic', 'fable')).toBe('fable');
    expect(normalizeTeamModelForUi('anthropic', 'claude-fable-5')).toBe('claude-fable-5');
    expect(normalizeTeamModelForUi('anthropic', 'claude-sonnet-5')).toBe('claude-sonnet-5');
    expect(normalizeTeamModelForUi('anthropic', 'claude-opus-4-8')).toBe('claude-opus-4-8');
    expect(normalizeTeamModelForUi('anthropic', 'claude-opus-4-8[1m]')).toBe('claude-opus-4-8[1m]');
    expect(normalizeTeamModelForUi('anthropic', 'claude-opus-4-7')).toBe('claude-opus-4-7');
    expect(normalizeTeamModelForUi('anthropic', 'claude-opus-4-7[1m]')).toBe('claude-opus-4-7[1m]');
    expect(normalizeTeamModelForUi('anthropic', 'claude-haiku-4-5-20251001')).toBe(
      'claude-haiku-4-5-20251001'
    );
    expect(getTeamModelSelectionError('anthropic', 'claude-opus-4-8')).toBeNull();
    expect(getTeamModelSelectionError('anthropic', 'claude-opus-4-7')).toBeNull();
    expect(getTeamModelSelectionError('anthropic', 'claude-haiku-4-5-20251001')).toBeNull();
  });

  it('uses Anthropic-compatible runtime catalog models instead of curated Claude aliases', () => {
    const providerStatus = createAnthropicCompatibleProviderStatus({
      modelCatalogRefreshState: 'ready',
      modelCatalog: {
        schemaVersion: 1,
        providerId: 'anthropic',
        source: 'anthropic-compatible-api',
        status: 'ready',
        fetchedAt: '2026-05-21T00:00:00.000Z',
        staleAt: '2999-01-01T00:00:00.000Z',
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
          {
            id: 'hidden-local',
            launchModel: 'hidden-local',
            displayName: 'Hidden',
            hidden: true,
            supportedReasoningEfforts: [],
            defaultReasoningEffort: null,
            inputModalities: ['text'],
            supportsPersonality: true,
            isDefault: false,
            upgrade: false,
            source: 'anthropic-compatible-api',
            badgeLabel: null,
          },
        ],
        diagnostics: {
          configReadState: 'ready',
          appServerState: 'healthy',
        },
      },
    });

    expect(getAvailableTeamProviderModels('anthropic', providerStatus)).toEqual([
      'openai/gpt-oss-20b',
    ]);
    expect(getAvailableTeamProviderModelOptions('anthropic', providerStatus)).toEqual([
      { value: '', label: 'Default', badgeLabel: 'Default' },
      {
        value: 'openai/gpt-oss-20b',
        label: 'GPT OSS 20B',
        badgeLabel: 'Local',
        availabilityStatus: 'available',
        availabilityReason: null,
      },
    ]);
    expect(normalizeTeamModelForUi('anthropic', 'openai/gpt-oss-20b', providerStatus)).toBe(
      'openai/gpt-oss-20b'
    );
    expect(normalizeTeamModelForUi('anthropic', 'opus', providerStatus)).toBe('');
  });

  it('keeps custom Anthropic-compatible model ids selectable when the catalog is degraded', () => {
    const providerStatus = createAnthropicCompatibleProviderStatus({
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
    });

    expect(normalizeTeamModelForUi('anthropic', 'openai/gpt-oss-20b', providerStatus)).toBe(
      'openai/gpt-oss-20b'
    );
    expect(
      getTeamModelSelectionError('anthropic', 'openai/gpt-oss-20b', providerStatus)
    ).toBeNull();
    expect(getAvailableTeamProviderModelOptions('anthropic', providerStatus)).toEqual([
      { value: '', label: 'Default', badgeLabel: 'Default' },
    ]);
  });

  it('allows custom Anthropic-compatible model ids before a runtime catalog is available', () => {
    const providerStatus = createAnthropicCompatibleProviderStatus({
      modelCatalog: null,
      runtimeCapabilities: {
        modelCatalog: {
          dynamic: true,
          source: 'anthropic-compatible-api',
        },
        reasoningEffort: {
          supported: false,
          values: [],
          configPassthrough: true,
        },
      },
    });

    expect(getAvailableTeamProviderModelOptions('anthropic', providerStatus)).toEqual([
      { value: '', label: 'Default', badgeLabel: 'Default' },
    ]);
    expect(normalizeTeamModelForUi('anthropic', 'qwen/qwen3-coder', providerStatus)).toBe(
      'qwen/qwen3-coder'
    );
    expect(getTeamModelSelectionError('anthropic', 'qwen/qwen3-coder', providerStatus)).toBeNull();
  });

  it('keeps stale Anthropic-compatible catalog models visible while allowing custom ids', () => {
    const providerStatus = createAnthropicCompatibleProviderStatus({
      modelCatalog: {
        schemaVersion: 1,
        providerId: 'anthropic',
        source: 'anthropic-compatible-api',
        status: 'stale',
        fetchedAt: '2026-05-21T00:00:00.000Z',
        staleAt: '2026-05-21T00:10:00.000Z',
        defaultModelId: 'local-default',
        defaultLaunchModel: 'local-default',
        models: [
          {
            id: 'local-default',
            launchModel: 'local-default',
            displayName: 'Local Default',
            hidden: false,
            supportedReasoningEfforts: [],
            defaultReasoningEffort: null,
            inputModalities: ['text'],
            supportsPersonality: true,
            isDefault: true,
            upgrade: false,
            source: 'anthropic-compatible-api',
            badgeLabel: 'Stale',
          },
        ],
        diagnostics: {
          configReadState: 'ready',
          appServerState: 'degraded',
          message: 'Using stale local catalog',
        },
      },
    });

    expect(getAvailableTeamProviderModelOptions('anthropic', providerStatus)).toEqual([
      { value: '', label: 'Default', badgeLabel: 'Default' },
      {
        value: 'local-default',
        label: 'Local Default',
        badgeLabel: 'Stale',
        availabilityStatus: 'available',
        availabilityReason: null,
      },
    ]);
    expect(normalizeTeamModelForUi('anthropic', 'openai/gpt-oss-20b', providerStatus)).toBe(
      'openai/gpt-oss-20b'
    );
  });

  it('rejects custom Anthropic-compatible ids when a ready compatible catalog has visible models', () => {
    const providerStatus = createAnthropicCompatibleProviderStatus({
      modelCatalogRefreshState: 'ready',
      modelCatalog: {
        schemaVersion: 1,
        providerId: 'anthropic',
        source: 'anthropic-compatible-api',
        status: 'ready',
        fetchedAt: '2026-05-21T00:00:00.000Z',
        staleAt: '2999-01-01T00:00:00.000Z',
        defaultModelId: 'local-default',
        defaultLaunchModel: 'local-default',
        models: [
          {
            id: 'local-default',
            launchModel: 'local-default',
            displayName: 'Local Default',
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
    });

    expect(normalizeTeamModelForUi('anthropic', 'openai/gpt-oss-20b', providerStatus)).toBe('');
    expect(getTeamModelSelectionError('anthropic', 'openai/gpt-oss-20b', providerStatus)).toContain(
      'not available'
    );
  });
});

describe('captured Claude SDK team model catalog', () => {
  type Catalog = NonNullable<TeamModelRuntimeProviderStatus['modelCatalog']>;

  const offeredModel: Catalog['models'][number] = {
    id: 'sonnet',
    launchModel: 'TEST-claude-sonnet',
    displayName: 'TEST Claude Sonnet',
    hidden: false,
    supportedReasoningEfforts: [],
    defaultReasoningEffort: null,
    inputModalities: ['text'],
    supportsPersonality: false,
    isDefault: true,
    upgrade: false,
    source: 'claude-sdk',
    badgeLabel: null,
  };
  const catalog: Catalog = {
    schemaVersion: 1,
    providerId: 'anthropic',
    source: 'claude-sdk',
    status: 'ready',
    fetchedAt: '2026-11-17T00:00:00.000Z',
    staleAt: '2999-01-01T00:00:00.000Z',
    defaultModelId: offeredModel.id,
    defaultLaunchModel: offeredModel.launchModel,
    models: [offeredModel],
    diagnostics: { configReadState: 'ready', appServerState: 'healthy' },
  };
  const baseStatus: TeamModelRuntimeProviderStatus = {
    providerId: 'anthropic',
    models: [],
    authMethod: 'oauth',
    backend: null,
    authenticated: false,
    supported: true,
    modelVerificationState: 'idle',
    modelAvailability: [],
    verificationState: 'unknown',
    modelCatalog: catalog,
    modelCatalogRefreshState: 'ready',
  };

  it('uses only the resolved SDK offer without promoting its alias or authentication facts', () => {
    const providerStatus: TeamModelRuntimeProviderStatus = { ...baseStatus };
    const options = getAvailableTeamProviderModelOptions('anthropic', providerStatus);

    expect(options.map((option) => option.value)).toEqual(['', 'TEST-claude-sonnet']);
    expect(options[1]).toMatchObject({
      value: 'TEST-claude-sonnet',
      label: 'TEST Claude Sonnet',
      availabilityStatus: 'available',
    });
    expect(getAvailableTeamProviderModels('anthropic', providerStatus)).toEqual([
      'TEST-claude-sonnet',
    ]);
    expect(isTeamModelAvailableForUi('anthropic', 'TEST-claude-sonnet', providerStatus)).toBe(
      true
    );
    expect(normalizeTeamModelForUi('anthropic', 'TEST-claude-sonnet', providerStatus)).toBe(
      'TEST-claude-sonnet'
    );
    expect(getTeamModelSelectionError('anthropic', 'TEST-claude-sonnet', providerStatus)).toBeNull();

    for (const unoffered of ['sonnet', 'opus', 'claude-opus-4-6']) {
      expect(isTeamModelAvailableForUi('anthropic', unoffered, providerStatus)).toBe(false);
      expect(normalizeTeamModelForUi('anthropic', unoffered, providerStatus)).toBe('');
      expect(getTeamModelSelectionError('anthropic', unoffered, providerStatus)).toContain(
        'not available'
      );
    }
    expect(providerStatus.authenticated).toBe(false);
    expect(providerStatus.verificationState).toBe('unknown');
    expect(providerStatus.modelVerificationState).toBe('idle');
  });

  it('keeps hidden and unavailable SDK rows refused without falling back when all offers are unavailable', () => {
    const hiddenModel: Catalog['models'][number] = {
      ...offeredModel,
      id: 'hidden-sonnet',
      launchModel: 'TEST-hidden-claude',
      displayName: 'Hidden TEST Claude',
      hidden: true,
      isDefault: false,
    };
    const unavailableModel: Catalog['models'][number] = {
      ...offeredModel,
      id: 'unavailable-sonnet',
      launchModel: 'TEST-unavailable-claude',
      displayName: 'Unavailable TEST Claude',
      isDefault: false,
    };
    const reason = 'Captured runtime refused this model';
    const providerStatus: TeamModelRuntimeProviderStatus = {
      ...baseStatus,
      modelCatalog: { ...catalog, models: [offeredModel, hiddenModel, unavailableModel] },
      modelAvailability: [
        { modelId: unavailableModel.launchModel, status: 'unavailable', reason, checkedAt: null },
      ],
    };
    const options = getAvailableTeamProviderModelOptions('anthropic', providerStatus);

    expect(options.map((option) => option.value)).toEqual([
      '',
      offeredModel.launchModel,
      unavailableModel.launchModel,
    ]);
    expect(options[2]).toMatchObject({
      value: unavailableModel.launchModel,
      availabilityStatus: 'unavailable',
      availabilityReason: reason,
    });
    expect(getAvailableTeamProviderModels('anthropic', providerStatus)).toEqual([
      offeredModel.launchModel,
    ]);
    expect(normalizeTeamModelForUi('anthropic', offeredModel.launchModel, providerStatus)).toBe(
      offeredModel.launchModel
    );
    for (const refused of [
      hiddenModel.launchModel,
      unavailableModel.launchModel,
      'TEST-unoffered-claude',
    ]) {
      expect(isTeamModelAvailableForUi('anthropic', refused, providerStatus)).toBe(false);
      expect(normalizeTeamModelForUi('anthropic', refused, providerStatus)).toBe('');
      expect(getTeamModelSelectionError('anthropic', refused, providerStatus)).toContain(
        'not available'
      );
    }

    const allUnavailable: TeamModelRuntimeProviderStatus = {
      ...providerStatus,
      modelCatalog: { ...catalog, models: [hiddenModel, unavailableModel] },
    };
    const unavailableOptions = getAvailableTeamProviderModelOptions('anthropic', allUnavailable);
    expect(unavailableOptions.map((option) => option.value)).toEqual([
      '',
      unavailableModel.launchModel,
    ]);
    expect(unavailableOptions[1]).toMatchObject({
      availabilityStatus: 'unavailable',
      availabilityReason: reason,
    });
    expect(getAvailableTeamProviderModels('anthropic', allUnavailable)).toEqual([]);
    expect(normalizeTeamModelForUi('anthropic', unavailableModel.launchModel, allUnavailable)).toBe(
      ''
    );
  });

  it('retains curated fallback for unavailable SDK catalogs or ready catalogs without visible values', () => {
    const fallbackValues = getAvailableTeamProviderModelOptions('anthropic').map(
      (option) => option.value
    );
    const fallbackCatalogs: Catalog[] = [
      { ...catalog, status: 'unavailable' },
      { ...catalog, models: [] },
      { ...catalog, models: [{ ...offeredModel, hidden: true }] },
      { ...catalog, models: [{ ...offeredModel, id: ' ', launchModel: ' ' }] },
    ];

    for (const modelCatalog of fallbackCatalogs) {
      const providerStatus: TeamModelRuntimeProviderStatus = { ...baseStatus, modelCatalog };
      expect(
        getAvailableTeamProviderModelOptions('anthropic', providerStatus).map(
          (option) => option.value
        )
      ).toEqual(fallbackValues);
      expect(isTeamModelAvailableForUi('anthropic', 'sonnet', providerStatus)).toBe(true);
      expect(normalizeTeamModelForUi('anthropic', 'sonnet', providerStatus)).toBe('sonnet');
      expect(getTeamModelSelectionError('anthropic', 'sonnet', providerStatus)).toBeNull();
      expect(
        isTeamModelAvailableForUi('anthropic', offeredModel.launchModel, providerStatus)
      ).toBe(false);
      // Only a fresh ready catalog may reset an explicit selection; an unavailable one keeps it.
      expect(normalizeTeamModelForUi('anthropic', offeredModel.launchModel, providerStatus)).toBe(
        modelCatalog.status === 'ready' ? '' : offeredModel.launchModel
      );
      expect(
        getTeamModelSelectionError('anthropic', offeredModel.launchModel, providerStatus)
      ).toContain('not available');
    }
  });
});
