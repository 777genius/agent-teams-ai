import { runtimeSourceRefusalSchema } from '@agent-teams/legacy-agent-host/runtime-sources';
import { CapturedRuntimeSourceError } from '@features/agent-backend/main';
import { createLogger } from '@shared/utils/logger';

import type * as Dto from '../../../contracts';
import type {
  ProviderAuthenticationMethod,
  ProviderManagementCatalog,
} from '@agent-teams/legacy-agent-host/management/contracts';

export type CatalogProvider = ProviderManagementCatalog['providers'][number] & {
  /** Derived from the validated catalog envelope, never a renderer-selected capability. */
  runtimeGeneration?: 'v1' | 'v2';
};

/** Largest single-provider model list accepted from the Host catalog. */
export const MAX_CATALOG_PROVIDER_MODELS = 4096;

const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid management response');
  return value as Record<string, unknown>;
};
const text = (value: unknown): string => {
  if (typeof value !== 'string' || !value || value.length > 2048 || value.includes('\0'))
    throw new Error('Invalid management response');
  return value;
};
const positive = (value: unknown): number | null => {
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0)
    throw new Error('Invalid management response');
  return value;
};
const nullableText = (value: unknown): string | null =>
  value === null ? null : value === '' ? '' : text(value);
function declaredInputs(value: unknown): readonly string[] | null {
  return Array.isArray(value) &&
    value.length <= 64 &&
    value.every(
      (item) => typeof item === 'string' && !!item && item.trim() === item && item.length <= 128
    )
    ? [...value]
    : null;
}
function variants(value: unknown): readonly string[] {
  if (
    !Array.isArray(value) ||
    value.length > 256 ||
    value.some(
      (item) =>
        typeof item !== 'string' ||
        !item ||
        item.length > 256 ||
        item.trim() !== item ||
        item.includes('\0')
    ) ||
    new Set(value).size !== value.length
  )
    throw new Error('Invalid management response');
  return [...value];
}
function authOptions(value: unknown): ProviderAuthenticationMethod[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 128) throw new Error('Invalid management response');
  return value.map((raw): ProviderAuthenticationMethod => {
    const option = object(raw);
    if (
      !Number.isSafeInteger(option.methodIndex) ||
      Number(option.methodIndex) < 0 ||
      (option.type !== 'api' && option.type !== 'oauth') ||
      typeof option.supported !== 'boolean' ||
      !Array.isArray(option.prompts) ||
      option.prompts.length > 64
    )
      throw new Error('Invalid management response');
    return {
      methodIndex: Number(option.methodIndex),
      type: option.type,
      label: text(option.label),
      supported: option.supported,
      prompts: option.prompts.map((rawPrompt): ProviderAuthenticationMethod['prompts'][number] => {
        const prompt = object(rawPrompt),
          when = prompt.when === null ? null : object(prompt.when);
        if (
          (prompt.type !== 'text' && prompt.type !== 'select') ||
          !Array.isArray(prompt.options) ||
          prompt.options.length > 256
        )
          throw new Error('Invalid management response');
        return {
          key: text(prompt.key),
          type: prompt.type,
          label: text(prompt.label),
          placeholder: nullableText(prompt.placeholder),
          options: prompt.options.map((rawOption) => {
            const entry = object(rawOption);
            return {
              label: text(entry.label),
              value: text(entry.value),
              hint: nullableText(entry.hint),
            };
          }),
          when: when ? { key: text(when.key), op: text(when.op), value: text(when.value) } : null,
        };
      }),
    };
  });
}
export type ManagementOutcomeCode = 'invalid' | 'conflict' | 'busy' | 'held' | 'unavailable';

/** A refused Host management outcome. Only the finite code survives; no Host text reaches the UI. */
export class CapturedManagementOutcomeError extends Error {
  constructor(readonly code: ManagementOutcomeCode) {
    super('Provider management outcome unavailable');
  }
}

export function managementValue(
  value: unknown,
  operation: 'management' | 'catalog' = 'management'
): unknown {
  const result = object(value);
  if (result.ok !== true) {
    try {
      const rawCode = Object.getOwnPropertyDescriptor(result, 'code')?.value;
      const code = ['invalid', 'conflict', 'busy', 'held', 'unavailable'].includes(rawCode)
        ? rawCode
        : 'unavailable';
      const reason = runtimeSourceRefusalSchema.safeParse(
        Object.getOwnPropertyDescriptor(result, 'reason')?.value
      );
      createLogger('RuntimeProvider:Management').diagnostic('Management outcome', {
        operation: operation === 'catalog' ? 'catalog' : 'management',
        stage: 'outcome',
        code,
        reason: reason.success ? reason.data : 'unavailable',
      });
    } catch {
      /* Observations cannot replace the original management outcome. */
    }
    if (result.reason === 'configuration-invalid' || result.reason === 'configuration-changed')
      throw new CapturedRuntimeSourceError(result.reason);
    const outcome = Object.getOwnPropertyDescriptor(result, 'code')?.value;
    throw new CapturedManagementOutcomeError(
      outcome === 'invalid' || outcome === 'conflict' || outcome === 'busy' || outcome === 'held'
        ? outcome
        : 'unavailable'
    );
  }
  return result.value;
}

/** Missing or malformed native identity can never authorize legacy installer fallback. */
export function parseManagementRuntime(
  value: unknown,
  target: { profileId: string; configRevision: string }
): NonNullable<ProviderManagementCatalog['runtime']> {
  parseManagementCatalog(value, target);
  const runtime = object(object(managementValue(value)).runtime);
  const keys = Object.keys(runtime);
  if (runtime.generation === 'v1' && keys.length === 1) return { generation: 'v1' };
  if (runtime.generation === 'v2' && runtime.version === '2.1.4' && keys.length === 2)
    return { generation: 'v2', version: '2.1.4' };
  throw new Error('Native runtime identity is unavailable');
}

/** Validate and allowlist the wire response; no backend/account/config metadata enters DTOs. */
export function parseManagementCatalog(
  value: unknown,
  target: { profileId: string; configRevision: string }
): CatalogProvider[] {
  const catalog = object(managementValue(value, 'catalog'));
  if (
    catalog.profileId !== target.profileId ||
    catalog.configRevision !== target.configRevision ||
    !Array.isArray(catalog.providers) ||
    catalog.providers.length > 1024
  )
    throw new Error('Invalid management response');
  const providers = catalog.providers.map((raw): CatalogProvider => {
    const provider = object(raw);
    if (
      (provider.configuredAuthless !== undefined &&
        typeof provider.configuredAuthless !== 'boolean') ||
      typeof provider.connected !== 'boolean' ||
      typeof provider.configured !== 'boolean' ||
      !Number.isSafeInteger(provider.modelCount) ||
      Number(provider.modelCount) < 0 ||
      !Array.isArray(provider.models) ||
      provider.models.length > MAX_CATALOG_PROVIDER_MODELS ||
      !Array.isArray(provider.authMethods) ||
      provider.authMethods.some((method) => method !== 'api' && method !== 'oauth') ||
      ![null, 'env', 'config', 'custom', 'api'].includes(provider.source as string | null)
    )
      throw new Error('Invalid management response');
    return {
      ...(catalog.runtime &&
      typeof catalog.runtime === 'object' &&
      !Array.isArray(catalog.runtime) &&
      'generation' in catalog.runtime &&
      catalog.runtime.generation === 'v2' &&
      'version' in catalog.runtime &&
      catalog.runtime.version === '2.1.4'
        ? { runtimeGeneration: 'v2' as const }
        : {}),
      providerId: text(provider.providerId),
      displayName: text(provider.displayName),
      connected: provider.connected,
      configured: provider.configured,
      configuredAuthless: provider.configuredAuthless === true,
      modelCount: Number(provider.modelCount),
      source: provider.source as CatalogProvider['source'],
      defaultModelId: provider.defaultModelId === null ? null : text(provider.defaultModelId),
      authMethods: [...new Set(provider.authMethods)] as CatalogProvider['authMethods'],
      ...(provider.authOptions === undefined
        ? {}
        : { authOptions: authOptions(provider.authOptions) }),
      models: provider.models.map((rawModel) => {
        const model = object(rawModel);
        if (model.free !== null && typeof model.free !== 'boolean')
          throw new Error('Invalid management response');
        return {
          modelId: text(model.modelId),
          displayName: text(model.displayName),
          contextTokens: positive(model.contextTokens),
          outputTokens: positive(model.outputTokens),
          free: model.free,
          ...(model.variants === undefined ? {} : { variants: variants(model.variants) }),
          ...(model.declaredInputModalities === undefined
            ? {}
            : {
                declaredInputModalities: declaredInputs(model.declaredInputModalities),
              }),
        };
      }),
    };
  });
  if (new Set(providers.map((provider) => provider.providerId)).size !== providers.length)
    throw new Error('Invalid management response');
  return providers;
}

export function connection(provider: CatalogProvider): Dto.RuntimeProviderConnectionDto {
  const ownership: Dto.RuntimeProviderOwnershipDto[] =
    provider.source === 'env'
      ? ['env']
      : provider.source === 'config' || provider.source === 'custom'
        ? ['project']
        : provider.connected || provider.source === 'api'
          ? ['local']
          : [];
  return {
    providerId: provider.providerId,
    displayName: provider.displayName,
    state: provider.connected ? 'connected' : 'not-connected',
    ownership,
    recommended: false,
    modelCount: provider.modelCount,
    defaultModelId: provider.defaultModelId,
    authMethods: provider.authMethods,
    actions: [
      {
        id: 'connect',
        label: 'Connect',
        enabled: provider.authMethods.length > 0,
        disabledReason: provider.authMethods.length ? null : 'No native authentication method',
        requiresSecret: false,
        ownershipScope: 'runtime',
      },
      ...(provider.configured && provider.modelCount > 0
        ? [
            {
              id: 'test',
              label: 'Test',
              enabled: true,
              disabledReason: null,
              requiresSecret: false,
              ownershipScope: 'runtime',
            } as const,
          ]
        : []),
      ...(provider.runtimeGeneration === 'v2'
        ? provider.source === 'api'
          ? [
              {
                id: 'forget',
                label: 'Remove saved key',
                enabled: true,
                disabledReason: null,
                requiresSecret: false,
                ownershipScope: 'local',
              } as const,
            ]
          : []
        : [
            {
              id: 'forget',
              label: 'Forget credential',
              enabled: provider.connected,
              disabledReason: provider.connected ? null : 'No connected credential reported',
              requiresSecret: false,
              ownershipScope: 'local',
            } as const,
          ]),
    ],
    detail: provider.connected
      ? provider.runtimeGeneration === 'v2'
        ? 'Connected. One model check succeeded for this saved key.'
        : 'Native provider is connected; model execution has not been verified.'
      : provider.source === 'api'
        ? 'An API key is saved in this scope. Test a model to verify access.'
        : null,
  };
}

export function directoryEntry(provider: CatalogProvider): Dto.RuntimeProviderDirectoryEntryDto {
  const row = connection(provider);
  return {
    ...row,
    setupKind: provider.connected
      ? 'connected'
      : provider.authMethods.includes('oauth')
        ? 'connect-oauth'
        : provider.authMethods.includes('api')
          ? 'connect-api-key'
          : 'configure-manually',
    sources: provider.configured ? ['opencode-provider', 'config-provider'] : ['opencode-provider'],
    sourceLabel: 'OpenCode',
    providerSource: provider.source,
    metadata: {
      hasKnownModels: provider.modelCount > 0,
      requiresManualConfig: !provider.authMethods.length,
      supportedInlineAuth: provider.authMethods.length > 0,
      configuredAuthless: provider.configuredAuthless === true,
    },
  };
}

/** Catalog/credential presence is never an execution proof, including free models. */
export function models(provider: CatalogProvider): Dto.RuntimeProviderModelDto[] {
  return provider.models.map((model) => ({
    // Host model IDs are native and may themselves start with the provider prefix.
    modelId: `${provider.providerId}/${model.modelId}`,
    providerId: provider.providerId,
    displayName: model.displayName,
    sourceLabel: 'OpenCode',
    free: model.free === true,
    default: false,
    availability: 'untested',
    routeKind: provider.configuredAuthless
      ? 'configured_local'
      : provider.connected
        ? 'connected_provider'
        : 'catalog_provider',
    proofState: 'needs_probe',
    requiresExecutionProof: true,
    catalogContextTokens: model.contextTokens,
    catalogOutputTokens: model.outputTokens,
    ...(model.declaredInputModalities === undefined
      ? {}
      : {
          declaredInputModalities: model.declaredInputModalities,
        }),
  }));
}
