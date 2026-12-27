import { readOpenCodeInputModalities } from './readOpenCodeInputModalities.js';
import { OpenCodeManagementError } from './OpenCodeManagementHost.js';
import { isConfiguredAuthless } from './openCodeConfiguredAuthless.js';
import { readProviderAuthMethods } from './readProviderAuthMethods.js';

import type { OpenCodeManagementClient } from './OpenCodeManagementHost.js';
import type { ProviderManagementCatalog } from '../../management/contracts.js';

const BUILT_IN_PROVIDER_ID = 'opencode';
const MAX_CATALOG_MODELS = 4096;
/** Distinct diagnostic code (`catalog_model_limit`); the caller still sees `unavailable`. */
export class OpenCodeCatalogModelLimitError extends Error {
  readonly code = 'catalog_model_limit';
  constructor() {
    super('OpenCode catalog model limit exceeded');
  }
}
const row = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new OpenCodeManagementError('unavailable');
  return value as Record<string, unknown>;
};
const text = (value: unknown): string => {
  if (typeof value !== 'string' || !value || value.length > 2048 || value.includes('\0'))
    throw new OpenCodeManagementError('unavailable');
  return value;
};
const positive = (value: unknown): number | null =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null;
const variants = (value: unknown): readonly string[] => {
  const entries = Object.entries(row(value));
  if (entries.length > 256) throw new OpenCodeManagementError('unavailable');
  return entries.flatMap(([id, settings]) => {
    if (id.length > 256 || id.trim() !== id) throw new OpenCodeManagementError('unavailable');
    const selected = text(id);
    return row(settings).disabled === true ? [] : [selected];
  });
};

const readModel = (
  modelId: string,
  raw: unknown
): ProviderManagementCatalog['providers'][number]['models'][number] => {
  const model = row(raw),
    limit = model.limit === undefined ? {} : row(model.limit);
  const cost = model.cost === undefined ? {} : row(model.cost);
  const costsKnown = ['input', 'output'].every(
    (key) => typeof cost[key] === 'number' && Number.isFinite(cost[key]) && Number(cost[key]) >= 0
  );
  return {
    modelId: text(modelId),
    displayName: text(model.name ?? modelId),
    contextTokens: positive(limit.context),
    outputTokens: positive(limit.output),
    free: costsKnown ? cost.input === 0 && cost.output === 0 : null,
    declaredInputModalities: readOpenCodeInputModalities(model),
    ...(model.variants === undefined ? {} : { variants: variants(model.variants) }),
  };
};
/** Usable sources list models in the status catalog; other directory rows keep only their count. */
const isUsableModelSource = (
  providerId: string,
  access: { connected: boolean; configured: boolean; configuredAuthless: boolean }
): boolean =>
  access.connected ||
  access.configured ||
  access.configuredAuthless ||
  providerId === BUILT_IN_PROVIDER_ID;

const readConfiguredDefaultModel = (config: unknown): string | null => {
  const nativeModel = row(config).model;
  return typeof nativeModel === 'string' && nativeModel.includes('/') ? text(nativeModel) : null;
};

/**
 * Runtime identity read: proves the selected native server answers with one small `/config`
 * GET and never reads the provider directory, which is about 8 MB on OpenCode 1.19.4.
 */
export async function readOpenCodeRuntimeCatalog(
  client: OpenCodeManagementClient,
  binding: Pick<ProviderManagementCatalog, 'profileId' | 'configRevision'>
): Promise<ProviderManagementCatalog> {
  const config = await client.getConfig();
  return { ...binding, configuredDefaultModelId: readConfiguredDefaultModel(config), providers: [] };
}

/**
 * Drop provider options, credential values and unknown extensions before leaving Host.
 *
 * `/provider` lists the whole provider directory (327 providers and 9 853 models on
 * OpenCode 1.19.4), so every provider keeps its row and model count, but `includeModels`
 * returns models only for usable sources: connected, configured, configured authless and
 * the built-in `opencode` provider. This matches the model list the CLI runtime showed
 * (`opencode models` over connected providers). An explicit provider read returns all of
 * that provider's models.
 */
export async function readOpenCodeCatalog(
  client: OpenCodeManagementClient,
  binding: Pick<ProviderManagementCatalog, 'profileId' | 'configRevision'>,
  selectedProviderId?: string,
  includeModels = false
): Promise<ProviderManagementCatalog> {
  const [native, configured, auth, config] = await Promise.all([
    client.getProviders(),
    client.getConfigProviders(),
    client.getProviderAuth(),
    client.getConfig(),
  ]);
  if (
    !Array.isArray(native.all) ||
    !Array.isArray(native.connected) ||
    !Array.isArray(configured.providers) ||
    native.all.length > 1024 ||
    configured.providers.length > 1024
  )
    throw new OpenCodeManagementError('unavailable');
  const providerConfig = row(config).provider;
  const nativeConfigProviders = providerConfig === undefined ? {} : row(providerConfig);
  const connected = new Set(native.connected.map(text));
  const configuredIds = new Set(configured.providers.map((entry) => text(entry.id)));
  const entries = new Map<string, NonNullable<typeof native.all>[number]>();
  // Preserve configured-only native providers; the effective configured row takes precedence.
  for (const entry of [...native.all, ...configured.providers]) entries.set(text(entry.id), entry);
  let modelCount = 0;
  const providers: ProviderManagementCatalog['providers'] = [];
  for (const [providerId, entry] of entries) {
    if (selectedProviderId !== undefined && providerId !== selectedProviderId) continue;
    const nativeModels = Object.entries(entry.models ?? {});
    const isConnected = connected.has(providerId);
    const isConfigured = configuredIds.has(providerId);
    const configuredAuthless =
      isConfiguredAuthless(entry) ||
      (Object.hasOwn(nativeConfigProviders, providerId) &&
        isConfiguredAuthless({ ...row(nativeConfigProviders[providerId]), id: providerId }));
    const listsModels =
      selectedProviderId !== undefined ||
      (includeModels &&
        isUsableModelSource(providerId, {
          connected: isConnected,
          configured: isConfigured,
          configuredAuthless,
        }));
    const models = (listsModels ? nativeModels : []).map(([modelId, raw]) => {
      if (++modelCount > MAX_CATALOG_MODELS) throw new OpenCodeCatalogModelLimitError();
      return readModel(modelId, raw);
    });
    const methods = auth[providerId] ?? [];
    if (!Array.isArray(methods)) throw new OpenCodeManagementError('unavailable');
    const authMethods: ('api' | 'oauth')[] = [
      ...new Set(
        methods.flatMap((method) =>
          method.type === 'api' || method.type === 'oauth' ? [method.type as 'api' | 'oauth'] : []
        )
      ),
    ];
    providers.push({
      providerId,
      displayName: text(entry.name ?? providerId),
      source:
        entry.source === 'env' ||
        entry.source === 'api' ||
        entry.source === 'custom' ||
        entry.source === 'config'
          ? entry.source
          : null,
      connected: isConnected,
      configured: isConfigured,
      configuredAuthless,
      modelCount: nativeModels.length,
      defaultModelId:
        native.default?.[providerId] === undefined ? null : text(native.default[providerId]),
      models,
      authMethods,
      ...(selectedProviderId === undefined
        ? {}
        : { authOptions: readProviderAuthMethods(methods) }),
    });
  }
  const result = { ...binding, configuredDefaultModelId: readConfiguredDefaultModel(config), providers };
  if (Buffer.byteLength(JSON.stringify(result)) > 512 * 1024)
    throw new OpenCodeManagementError('unavailable');
  return result;
}
