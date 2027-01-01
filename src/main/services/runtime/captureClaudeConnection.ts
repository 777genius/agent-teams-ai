import {
  assertClaudeConnectionFile,
  captureClaudeConnectionFile,
  claudeConnectionMaterialSchema,
} from '@agent-teams/legacy-agent-host/runtime-sources';

import {
  getAnthropicCompatibleEndpointIssue,
  isAnthropicCompatibleBaseUrl,
} from './anthropicCompatibleEndpoint';
import { resolveAnthropicConnectionMode } from './providerRuntimeEnv';

import type { ApiKeyService } from '../extensions/apikeys/ApiKeyService';
import type { ConfigManager } from '../infrastructure/ConfigManager';
import type {
  CapturedClaudeConnection,
  ClaudeConnectionReference,
} from '@agent-teams/legacy-agent-host/runtime-sources';

/** Existing Main owners produce one immutable original; Host never reads/decrypts vault contents. */
export async function captureClaudeConnection(options: {
  keys: ApiKeyService;
  config: ConfigManager;
  projectPath: string | null;
  original?: ClaudeConnectionReference;
  externalEnv(
    name:
      | 'ANTHROPIC_BASE_URL'
      | 'ANTHROPIC_AUTH_TOKEN'
      | 'ANTHROPIC_API_KEY'
      | 'ANTHROPIC_MODEL'
      | 'ANTHROPIC_SMALL_FAST_MODEL'
  ): string | undefined;
}): Promise<CapturedClaudeConnection | undefined> {
  const readRoute = () => {
    const preference = options.config.getConfig().providerConnections.anthropic;
    const issue = getAnthropicCompatibleEndpointIssue(preference.compatibleEndpoint);
    if (issue) throw new Error(issue);
    const mode = resolveAnthropicConnectionMode(preference);
    const baseUrl =
      mode === 'compatible'
        ? preference.compatibleEndpoint.baseUrl.trim()
        : mode === 'auto'
          ? options.externalEnv('ANTHROPIC_BASE_URL')?.trim()
          : undefined;
    return { mode, baseUrl };
  };
  const { mode, baseUrl } = readRoute();
  const direct = mode === 'api_key';
  if (!direct && (!baseUrl || !isAnthropicCompatibleBaseUrl(baseUrl))) return undefined;
  const model = direct ? undefined : options.externalEnv('ANTHROPIC_MODEL')?.trim() || undefined;
  const smallFastModel = direct
    ? undefined
    : options.externalEnv('ANTHROPIC_SMALL_FAST_MODEL')?.trim() || undefined;
  const external = direct ? '' : (options.externalEnv('ANTHROPIC_AUTH_TOKEN')?.trim() ?? '');
  const apiKey =
    direct || mode === 'auto' ? (options.externalEnv('ANTHROPIC_API_KEY')?.trim() ?? '') : '';
  const configFile = captureClaudeConnectionFile(options.config.getConfigPath());
  const currentEndpoint = () => {
    assertClaudeConnectionFile(configFile);
    const actual = readRoute();
    if (
      actual.mode !== mode ||
      actual.baseUrl !== baseUrl ||
      (!direct &&
        ((options.externalEnv('ANTHROPIC_MODEL')?.trim() || undefined) !== model ||
          (options.externalEnv('ANTHROPIC_SMALL_FAST_MODEL')?.trim() || undefined) !==
            smallFastModel))
    )
      throw new Error('Captured Claude connection changed');
  };
  currentEndpoint();
  // An inherited Auto route never reads a stored key, so one connection serves every project.
  // A project stamp would make a source shared by projects change, and its Windows launch
  // admission refuse, whenever another project refreshed it in between.
  const originalProject = options.original?.projectPath;
  if (mode === 'auto' && originalProject != null && originalProject !== options.projectPath)
    throw new Error('Captured credential scope changed');
  const projectPath = mode === 'auto' ? (originalProject ?? null) : options.projectPath;
  if (options.original && options.original.projectPath !== projectPath)
    throw new Error('Captured credential scope changed');
  const originalId =
    mode !== 'compatible' && !direct
      ? null
      : options.original
        ? options.original.credential.source === 'app-vault'
          ? options.original.credential.id
          : null
        : undefined;
  const key = await options.keys.capturePreferredOriginal(
    direct ? 'ANTHROPIC_API_KEY' : 'ANTHROPIC_AUTH_TOKEN',
    direct ? undefined : (options.projectPath ?? undefined),
    originalId
  );
  currentEndpoint();
  const stored = key.value?.trim() ?? '';
  if (direct && !stored && !apiKey) throw new Error('Configured Anthropic API key unavailable');
  const material = claudeConnectionMaterialSchema.parse(
    direct
      ? {
          version: 1,
          mode: 'api_key',
          projectPath,
          credential:
            stored && key.id ? { source: 'app-vault', id: key.id } : { source: 'environment' },
          apiKey: stored || apiKey,
          configFile,
          keyFile: key.file,
        }
      : {
          version: 1,
          mode: 'compatible',
          projectPath,
          baseUrl,
          credential:
            stored && key.id
              ? { source: 'app-vault', id: key.id }
              : external || apiKey
                ? { source: 'environment' }
                : { source: 'none' },
          authToken: stored || external,
          configFile,
          keyFile: key.file,
          ...(apiKey ? { apiKey } : {}),
          ...(model ? { model } : {}),
          ...(smallFastModel ? { smallFastModel } : {}),
        }
  );
  let lost = false;
  const assertCurrent = () => {
    if (lost) throw new Error('Captured Claude connection changed');
    try {
      currentEndpoint();
      assertClaudeConnectionFile(material.keyFile);
      if (
        !direct &&
        !stored &&
        (options.externalEnv('ANTHROPIC_AUTH_TOKEN')?.trim() ?? '') !== external
      )
        throw new Error('Captured Claude connection changed');
      if (
        (mode === 'auto' || (direct && !stored)) &&
        (options.externalEnv('ANTHROPIC_API_KEY')?.trim() ?? '') !== apiKey
      )
        throw new Error('Captured Claude connection changed');
    } catch (error) {
      lost = true;
      throw error;
    }
  };
  assertCurrent();
  Object.freeze(material.configFile);
  Object.freeze(material.keyFile);
  Object.freeze(material.credential);
  return Object.freeze({ material: Object.freeze(material), assertCurrent });
}
