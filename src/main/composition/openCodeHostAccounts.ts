import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';

import { resolveClaudeMultimodelDataHomePath } from '@features/token-usage/main';
import { validManagedModelId } from '@features/runtime-provider-management/core/domain/managedProviderPreferences';
import { parse as parseJsonc } from 'jsonc-parser';

const SECRET_FIELD = /key|token|secret|password|authorization|credential|header|cookie/iu;
const providerId = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/u;

/** Credentials stay in their selected original store. Profiles contain public configuration only. */
export function stripProviderSecrets(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripProviderSecrets);
  if (typeof value === 'string') return value;
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(
        ([key, entry]) =>
          !SECRET_FIELD.test(key) && !(typeof entry === 'string' && entry.includes('{file:'))
      )
      .map(([key, entry]) => [key, stripProviderSecrets(entry)])
  );
}

function readObject(file: string, jsonc = false): Record<string, unknown> | null {
  try {
    const stat = statSync(file);
    if (!stat.isFile() || stat.size > 16 * 1024 * 1024)
      throw new Error('Invalid OpenCode metadata');
    const raw = readFileSync(file, 'utf8');
    const value: unknown = jsonc ? parseJsonc(raw) : JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value))
      throw new Error('Invalid OpenCode metadata');
    return value as Record<string, unknown>;
  } catch (error) {
    if (['ENOENT', 'EACCES', 'EPERM'].includes((error as NodeJS.ErrnoException).code ?? ''))
      return null;
    if (
      error instanceof SyntaxError ||
      (error instanceof Error && error.message === 'Invalid OpenCode metadata')
    )
      return null;
    throw error;
  }
}

export interface OpenCodeHostAccountSettings {
  model: { providerId: string; model: string } | null;
  providerIds: string[];
  providers: Record<string, unknown>;
}

export function readUserOpenCodeSettings(home: string): OpenCodeHostAccountSettings {
  return readOpenCodeSettings(
    process.env.XDG_CONFIG_HOME || join(home, '.config'),
    process.env.XDG_DATA_HOME || join(home, '.local', 'share')
  );
}

function readOpenCodeSettings(configHome: string, dataHome: string): OpenCodeHostAccountSettings {
  const ids = new Set<string>(),
    providers: Record<string, unknown> = {};
  let model: OpenCodeHostAccountSettings['model'] = null;
  for (const name of ['opencode.json', 'opencode.jsonc']) {
    const config = readObject(join(configHome, 'opencode', name), true);
    if (typeof config?.model === 'string' && config.model.includes('/') && !model) {
      const slash = config.model.indexOf('/');
      model = { providerId: config.model.slice(0, slash), model: config.model.slice(slash + 1) };
    }
    if (config?.provider && typeof config.provider === 'object' && !Array.isArray(config.provider))
      for (const [id, definition] of Object.entries(config.provider)) {
        if (!providerId.test(id)) continue;
        ids.add(id);
        providers[id] = stripProviderSecrets(definition);
      }
  }
  for (const id of Object.keys(readObject(join(dataHome, 'opencode', 'auth.json')) ?? {}))
    if (providerId.test(id)) ids.add(id);
  if (model) ids.add(model.providerId);
  return { model, providerIds: [...ids], providers };
}

export interface OpenCodeHostAccount {
  kind: 'native' | 'managed';
  label: string;
  dataHome: string;
  settings: OpenCodeHostAccountSettings;
  connected: boolean;
}

/** Keep original stores separate, including when the same provider is connected in both. */
export function discoverOpenCodeHostAccounts(
  home: string,
  publicProviders: Record<string, unknown> = {}
): OpenCodeHostAccount[] {
  const configHome = process.env.XDG_CONFIG_HOME || join(home, '.config');
  const dataHome = process.env.XDG_DATA_HOME || join(home, '.local', 'share');
  const native = readOpenCodeSettings(configHome, dataHome);
  const nativeAuth = readObject(join(dataHome, 'opencode', 'auth.json'));
  const accounts: OpenCodeHostAccount[] = [
    {
      kind: 'native',
      label: 'OpenCode on this computer',
      dataHome,
      settings: native,
      connected: Object.keys(nativeAuth ?? {}).some((id) => providerId.test(id)),
    },
  ];
  const managedHome = resolveClaudeMultimodelDataHomePath({ homeDir: home });
  const auth = readObject(join(managedHome, 'opencode', 'auth.json'));
  if (!auth || !Object.keys(auth).some((id) => providerId.test(id))) return accounts;
  if (existsSync(dataHome) && realpathSync(managedHome) === realpathSync(dataHome)) return accounts;
  const settings: OpenCodeHostAccountSettings = {
    model: null,
    providerIds: Object.keys(auth).filter((id) => providerId.test(id)),
    providers: {},
  };
  const preferences = readObject(join(managedHome, 'opencode', 'global-runtime-preferences.json'));
  if (validManagedModelId(preferences?.defaultModelId)) {
    const slash = preferences.defaultModelId.indexOf('/');
    settings.model = {
      providerId: preferences.defaultModelId.slice(0, slash),
      model: preferences.defaultModelId.slice(slash + 1),
    };
    if (!settings.providerIds.includes(settings.model.providerId))
      settings.providerIds.push(settings.model.providerId);
  }
  for (const id of settings.providerIds)
    if (!settings.providers[id] && publicProviders[id])
      settings.providers[id] = publicProviders[id];
  accounts.push({
    kind: 'managed',
    label: 'Saved in Agent Teams',
    dataHome: managedHome,
    settings,
    connected: true,
  });
  return accounts;
}

/** The native public catalog supplies custom route definitions without reading or transporting keys. */
export async function loadSavedOpenCodeProviderDefinitions(
  home: string,
  options: { allowNetwork?: boolean } = {}
): Promise<Record<string, unknown>> {
  const managed = resolveClaudeMultimodelDataHomePath({ homeDir: home });
  const auth = readObject(join(managed, 'opencode', 'auth.json'));
  const ids = Object.keys(auth ?? {}).filter((id) => providerId.test(id));
  if (!ids.length) return {};
  const cachedCatalog =
    readObject(join(process.env.XDG_CACHE_HOME || join(home, '.cache'), 'opencode', 'models.json')) ??
    {};
  let catalog = cachedCatalog;
  if (options.allowNetwork !== false && ids.some((id) => !catalog[id])) {
    try {
      const response = await fetch('https://models.dev/api.json', {
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok || !response.body)
        throw new Error('OpenCode public provider catalog unavailable');
      const reader = response.body.getReader(),
        chunks: Uint8Array[] = [];
      let length = 0;
      try {
        for (;;) {
          const item = await reader.read();
          if (item.done) break;
          length += item.value.byteLength;
          if (length > 16 * 1024 * 1024) throw new Error('OpenCode public catalog exceeds limit');
          chunks.push(item.value);
        }
      } finally {
        await reader.cancel();
      }
      const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
        throw new Error('OpenCode public catalog invalid');
      // Offline starts retain every verified cached route; remote data fills only cache misses.
      catalog = { ...(parsed as Record<string, unknown>), ...cachedCatalog };
    } catch {
      catalog = cachedCatalog;
    }
  }
  const preferences = readObject(join(managed, 'opencode', 'global-runtime-preferences.json'));
  const defaultModelId =
    typeof preferences?.defaultModelId === 'string' ? preferences.defaultModelId : undefined;
  const defaultSlash = defaultModelId?.indexOf('/') ?? -1;
  const defaultProvider = defaultSlash > 0 ? defaultModelId!.slice(0, defaultSlash) : undefined;
  const defaultModel = defaultSlash > 0 ? defaultModelId!.slice(defaultSlash + 1) : undefined;
  const orderedIds = [...ids].sort((left, right) =>
    Number(right === defaultProvider) - Number(left === defaultProvider)
  );
  const result: Record<string, unknown> = {};
  // The Host profile has a 64 KiB environment-value limit; leave headroom for its other fields.
  const maximumProjectedBytes = 48 * 1024;
  for (const id of orderedIds) {
    const row = catalog[id];
    if (!row || typeof row !== 'object' || Array.isArray(row)) continue;
    const value = row as Record<string, unknown>;
    if (
      typeof value.npm !== 'string' ||
      typeof value.api !== 'string' ||
      !value.models ||
      typeof value.models !== 'object' ||
      Array.isArray(value.models)
    )
      continue;
    const modelIds = Object.keys(value.models);
    const orderedModels =
      id === defaultProvider && defaultModel && modelIds.includes(defaultModel)
        ? [defaultModel, ...modelIds.filter((model) => model !== defaultModel)]
        : modelIds;
    const projected = {
      npm: value.npm,
      options: { baseURL: value.api },
      models: {} as Record<string, Record<string, never>>,
    };
    for (const model of orderedModels) {
      projected.models[model] = {};
      if (
        Buffer.byteLength(JSON.stringify({ ...result, [id]: projected }), 'utf8') >
        maximumProjectedBytes
      ) {
        delete projected.models[model];
        break;
      }
    }
    result[id] = projected;
  }
  return result;
}
