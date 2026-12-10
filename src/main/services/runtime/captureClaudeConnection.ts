import {
  assertClaudeConnectionFile,
  captureClaudeConnectionFile,
  claudeConnectionMaterialSchema,
} from '@agent-teams/legacy-agent-host/runtime-sources';

import { getAnthropicCompatibleEndpointIssue, isUsableAnthropicCompatibleEndpoint } from './anthropicCompatibleEndpoint';

import type { ApiKeyService } from '../extensions/apikeys/ApiKeyService';
import type { ConfigManager } from '../infrastructure/ConfigManager';
import type { CapturedClaudeConnection, ClaudeConnectionReference } from '@agent-teams/legacy-agent-host/runtime-sources';

/** Existing Main owners produce one immutable original; Host never reads/decrypts vault contents. */
export async function captureClaudeConnection(options: {
  keys: ApiKeyService;
  config: ConfigManager;
  projectPath: string | null;
  original?: ClaudeConnectionReference;
  externalToken(): string | undefined;
}): Promise<CapturedClaudeConnection | undefined> {
  const endpoint = options.config.getConfig().providerConnections.anthropic.compatibleEndpoint;
  const issue = getAnthropicCompatibleEndpointIssue(endpoint);
  if (issue) throw new Error(issue);
  if (!isUsableAnthropicCompatibleEndpoint(endpoint)) return undefined;
  const baseUrl = endpoint.baseUrl.trim();
  const configFile = captureClaudeConnectionFile(options.config.getConfigPath());
  const currentEndpoint = () => {
    assertClaudeConnectionFile(configFile);
    const actual = options.config.getConfig().providerConnections.anthropic.compatibleEndpoint;
    if (!isUsableAnthropicCompatibleEndpoint(actual) || actual.baseUrl.trim() !== baseUrl)
      throw new Error('Captured Claude connection changed');
  };
  currentEndpoint();
  if (options.original && options.original.projectPath !== options.projectPath)
    throw new Error('Captured credential scope changed');
  const originalId = options.original
    ? options.original.credential.source === 'app-vault' ? options.original.credential.id : null
    : undefined;
  const key = await options.keys.capturePreferredOriginal('ANTHROPIC_AUTH_TOKEN', options.projectPath ?? undefined, originalId);
  currentEndpoint();
  const external = options.externalToken()?.trim() ?? '';
  const stored = key.value?.trim() ?? '';
  const material = claudeConnectionMaterialSchema.parse({
    version: 1, mode: 'compatible', projectPath: options.projectPath, baseUrl,
    credential: stored && key.id ? { source: 'app-vault', id: key.id }
      : external ? { source: 'environment' } : { source: 'none' },
    authToken: stored || external, configFile, keyFile: key.file,
  });
  let lost = false;
  const assertCurrent = () => {
    if (lost) throw new Error('Captured Claude connection changed');
    try {
      currentEndpoint(); assertClaudeConnectionFile(material.keyFile);
      if (!stored && (options.externalToken()?.trim() ?? '') !== external)
        throw new Error('Captured Claude connection changed');
    } catch (error) { lost = true; throw error; }
  };
  assertCurrent();
  Object.freeze(material.configFile); Object.freeze(material.keyFile); Object.freeze(material.credential);
  return Object.freeze({ material: Object.freeze(material), assertCurrent });
}
