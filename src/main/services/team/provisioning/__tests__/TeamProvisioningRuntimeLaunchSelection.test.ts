import { describe, expect, it } from 'vitest';

import { TeamLaunchValidationError } from '../TeamLaunchValidationError';
import { validateRuntimeLaunchSelection } from '../TeamProvisioningRuntimeLaunchSelection';

import type { RuntimeProviderLaunchFacts } from '../TeamProvisioningRuntimeLaunchSelection';

function createKiroFacts(): RuntimeProviderLaunchFacts {
  return {
    defaultModel: 'kiro/auto',
    modelIds: new Set(['kiro/auto']),
    modelListParsed: true,
    modelCatalog: {
      schemaVersion: 1,
      providerId: 'opencode',
      source: 'app-server',
      status: 'ready',
      fetchedAt: '2026-07-19T10:00:00.000Z',
      staleAt: '2026-07-19T10:10:00.000Z',
      defaultModelId: 'kiro/auto',
      defaultLaunchModel: 'kiro/auto',
      models: [
        {
          id: 'kiro/auto',
          launchModel: 'kiro/auto',
          displayName: 'Kiro Auto',
          hidden: false,
          supportedReasoningEfforts: ['low', 'medium', 'high', 'xhigh', 'max'],
          defaultReasoningEffort: 'high',
          inputModalities: ['text', 'image'],
          supportsPersonality: false,
          isDefault: true,
          upgrade: false,
          source: 'app-server',
        },
      ],
      diagnostics: { configReadState: 'ready', appServerState: 'healthy' },
    },
    runtimeCapabilities: null,
  };
}

function createKimiK3Facts(): RuntimeProviderLaunchFacts {
  return {
    defaultModel: 'kimi-for-coding/k3',
    modelIds: new Set(['kimi-for-coding/k3']),
    modelListParsed: true,
    modelCatalog: {
      schemaVersion: 1,
      providerId: 'opencode',
      source: 'app-server',
      status: 'ready',
      fetchedAt: '2026-07-20T10:00:00.000Z',
      staleAt: '2026-07-20T10:10:00.000Z',
      defaultModelId: 'kimi-for-coding/k3',
      defaultLaunchModel: 'kimi-for-coding/k3',
      models: [
        {
          id: 'kimi-for-coding/k3',
          launchModel: 'kimi-for-coding/k3',
          displayName: 'Kimi K3',
          hidden: false,
          supportedReasoningEfforts: ['low', 'high', 'max'],
          defaultReasoningEffort: 'high',
          inputModalities: ['text', 'image', 'video'],
          supportsPersonality: true,
          isDefault: true,
          upgrade: false,
          source: 'app-server',
        },
      ],
      diagnostics: { configReadState: 'ready', appServerState: 'healthy' },
    },
    runtimeCapabilities: null,
  };
}

describe('validateRuntimeLaunchSelection OpenCode catalog effort', () => {
  it.each(['xhigh', 'max'] as const)('accepts exact Kiro catalog effort %s', (effort) => {
    expect(() =>
      validateRuntimeLaunchSelection({
        actorLabel: 'Kiro teammate',
        providerId: 'opencode',
        model: 'kiro/auto',
        effort,
        facts: createKiroFacts(),
        anthropicFastModeDefault: false,
        getProviderLabel: () => 'OpenCode',
      })
    ).not.toThrow();
  });

  it('rejects an effort omitted by the exact Kiro catalog model', () => {
    expect(() =>
      validateRuntimeLaunchSelection({
        actorLabel: 'Kiro teammate',
        providerId: 'opencode',
        model: 'kiro/auto',
        effort: 'ultra',
        facts: createKiroFacts(),
        anthropicFastModeDefault: false,
        getProviderLabel: () => 'OpenCode',
      })
    ).toThrow('Kiro Auto does not support it');
  });

  it('accepts Kimi K3 max and rejects its redundant medium alias', () => {
    expect(() =>
      validateRuntimeLaunchSelection({
        actorLabel: 'Kimi teammate',
        providerId: 'opencode',
        model: 'kimi-for-coding/k3',
        effort: 'max',
        facts: createKimiK3Facts(),
        anthropicFastModeDefault: false,
        getProviderLabel: () => 'OpenCode',
      })
    ).not.toThrow();
    expect(() =>
      validateRuntimeLaunchSelection({
        actorLabel: 'Kimi teammate',
        providerId: 'opencode',
        model: 'kimi-for-coding/k3',
        effort: 'medium',
        facts: createKimiK3Facts(),
        anthropicFastModeDefault: false,
        getProviderLabel: () => 'OpenCode',
      })
    ).toThrow('Kimi K3 does not support it');
  });

  it('rejects catalog effort mismatches with a typed validation error', () => {
    expect(() =>
      validateRuntimeLaunchSelection({
        actorLabel: 'Kiro teammate',
        providerId: 'opencode',
        model: 'kiro/auto',
        effort: 'ultra',
        facts: createKiroFacts(),
        anthropicFastModeDefault: false,
        getProviderLabel: () => 'OpenCode',
      })
    ).toThrow(TeamLaunchValidationError);
  });
});

describe('validateRuntimeLaunchSelection typed validation errors', () => {
  const emptyFacts: RuntimeProviderLaunchFacts = {
    defaultModel: null,
    modelIds: new Set(),
    modelListParsed: true,
    modelCatalog: null,
    runtimeCapabilities: null,
  };

  it('rejects a Codex model missing from the live catalog with a typed validation error', () => {
    const run = () =>
      validateRuntimeLaunchSelection({
        actorLabel: 'Team lead',
        providerId: 'codex',
        model: 'gpt-6-codex',
        facts: {
          ...emptyFacts,
          defaultModel: 'gpt-5-codex',
          modelIds: new Set(['gpt-5-codex']),
        },
        anthropicFastModeDefault: false,
        getProviderLabel: () => 'Codex',
      });
    expect(run).toThrow(TeamLaunchValidationError);
    expect(run).toThrow('not present in the live Codex model catalog');
  });

  it('rejects an unverifiable Anthropic effort with a typed validation error', () => {
    const run = () =>
      validateRuntimeLaunchSelection({
        actorLabel: 'Team lead',
        providerId: 'anthropic',
        model: 'claude-sonnet-4-5',
        effort: 'xhigh',
        facts: emptyFacts,
        anthropicFastModeDefault: false,
        getProviderLabel: () => 'Claude',
      });
    expect(run).toThrow(TeamLaunchValidationError);
    expect(run).toThrow('uses Anthropic effort "xhigh"');
  });
});

describe('validateRuntimeLaunchSelection explicit Anthropic model ids', () => {
  function createAnthropicFacts(
    source: 'anthropic-models-api' | 'anthropic-compatible-api' = 'anthropic-models-api'
  ): RuntimeProviderLaunchFacts {
    return {
      defaultModel: 'claude-opus-4-8',
      modelIds: new Set(['claude-opus-4-8']),
      modelListParsed: true,
      modelCatalog: {
        schemaVersion: 1,
        providerId: 'anthropic',
        source,
        status: 'ready',
        fetchedAt: '2026-12-20T10:00:00.000Z',
        staleAt: '2026-12-20T10:10:00.000Z',
        defaultModelId: 'claude-opus-4-8',
        defaultLaunchModel: 'claude-opus-4-8',
        models: [
          {
            id: 'claude-opus-4-8',
            launchModel: 'claude-opus-4-8',
            displayName: 'Opus 4.8',
            hidden: false,
            supportedReasoningEfforts: ['low', 'medium', 'high'],
            defaultReasoningEffort: null,
            inputModalities: ['text', 'image'],
            supportsPersonality: false,
            isDefault: true,
            upgrade: false,
            source,
          },
        ],
        diagnostics: { configReadState: 'ready', appServerState: 'healthy' },
      },
      runtimeCapabilities: null,
    };
  }

  it('accepts an explicit Anthropic model id the live catalog does not list yet', () => {
    expect(() =>
      validateRuntimeLaunchSelection({
        actorLabel: 'Team lead',
        providerId: 'anthropic',
        model: 'claude-opus-5-5',
        facts: createAnthropicFacts(),
        anthropicFastModeDefault: false,
        getProviderLabel: () => 'Claude',
      })
    ).not.toThrow();
  });

  it('rejects a removed Anthropic model id even when the catalog omits it', () => {
    const run = (): void =>
      validateRuntimeLaunchSelection({
        actorLabel: 'Team lead',
        providerId: 'anthropic',
        model: 'claude-opus-4-1-20250805',
        facts: createAnthropicFacts(),
        anthropicFastModeDefault: false,
        getProviderLabel: () => 'Claude',
      });

    expect(run).toThrow(TeamLaunchValidationError);
    expect(run).toThrow('which Claude Code no longer supports');
  });

  it('rejects a removed Anthropic id that carries the [1m] suffix', () => {
    const run = (): void =>
      validateRuntimeLaunchSelection({
        actorLabel: 'Team lead',
        providerId: 'anthropic',
        model: 'claude-sonnet-4-20250514[1m]',
        facts: createAnthropicFacts(),
        anthropicFastModeDefault: false,
        getProviderLabel: () => 'Claude',
      });

    expect(run).toThrow('which Claude Code no longer supports');
  });

  it('keeps a removed id listed by an Anthropic-compatible endpoint launchable', () => {
    const facts = createAnthropicFacts('anthropic-compatible-api');
    facts.modelIds = new Set(['claude-opus-4-1-20250805']);
    facts.modelCatalog = {
      ...facts.modelCatalog!,
      models: [
        {
          ...facts.modelCatalog!.models[0],
          id: 'claude-opus-4-1-20250805',
          launchModel: 'claude-opus-4-1-20250805',
          displayName: 'Opus 4.1',
        },
      ],
    };

    expect(() =>
      validateRuntimeLaunchSelection({
        actorLabel: 'Team lead',
        providerId: 'anthropic',
        model: 'claude-opus-4-1-20250805',
        facts,
        anthropicFastModeDefault: false,
        getProviderLabel: () => 'Claude',
      })
    ).not.toThrow();
  });

  it('keeps the compatible endpoint restricted to its listed models', () => {
    const run = (): void =>
      validateRuntimeLaunchSelection({
        actorLabel: 'Team lead',
        providerId: 'anthropic',
        model: 'claude-opus-5-5',
        facts: createAnthropicFacts('anthropic-compatible-api'),
        anthropicFastModeDefault: false,
        getProviderLabel: () => 'Claude',
      });

    expect(run).toThrow('does not list it as launchable');
  });
});

describe('validateRuntimeLaunchSelection Codex ChatGPT model gate', () => {
  const emptyFacts: RuntimeProviderLaunchFacts = {
    defaultModel: null,
    modelIds: new Set(),
    modelListParsed: true,
    modelCatalog: null,
    runtimeCapabilities: null,
  };

  it('rejects a catalog-listed Codex model flagged as ChatGPT-unsupported by the probe', () => {
    const run = (): void =>
      validateRuntimeLaunchSelection({
        actorLabel: 'Member Reviewer',
        providerId: 'codex',
        model: 'gpt-5.2',
        facts: {
          ...emptyFacts,
          defaultModel: 'gpt-5.6-sol',
          // The gated model stays visible in the live catalog (live repro).
          modelIds: new Set(['gpt-5.6-sol', 'gpt-5.2']),
          providerStatus: {
            providerId: 'codex',
            authMethod: 'chatgpt',
            modelAvailability: [
              {
                modelId: 'gpt-5.2',
                status: 'unavailable',
                reason:
                  "The 'gpt-5.2' model is not supported when using Codex with a ChatGPT account.",
              },
            ],
          },
        },
        anthropicFastModeDefault: false,
        getProviderLabel: () => 'Codex',
      });
    expect(run).toThrow('not supported when using Codex with a ChatGPT account');
  });

  it('keeps the same selection launchable when Codex authenticates with an API key', () => {
    expect(() =>
      validateRuntimeLaunchSelection({
        actorLabel: 'Member Reviewer',
        providerId: 'codex',
        model: 'gpt-5.2',
        facts: {
          ...emptyFacts,
          defaultModel: 'gpt-5.6-sol',
          modelIds: new Set(['gpt-5.6-sol', 'gpt-5.2']),
          providerStatus: {
            providerId: 'codex',
            authMethod: 'api_key',
            modelAvailability: [
              {
                modelId: 'gpt-5.2',
                status: 'unavailable',
                reason:
                  "The 'gpt-5.2' model is not supported when using Codex with a ChatGPT account.",
              },
            ],
          },
        },
        anthropicFastModeDefault: false,
        getProviderLabel: () => 'Codex',
      })
    ).not.toThrow();
  });
});
