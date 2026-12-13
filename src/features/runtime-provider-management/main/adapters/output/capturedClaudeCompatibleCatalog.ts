import { createDefaultProviderStatus } from '@main/services/runtime/providerStatusCheckContract';
import { buildAnthropicModelsUrl } from '@main/utils/anthropicApiKeyVerification';

import type { CapturedClaudeConnection } from '@agent-teams/legacy-agent-host/runtime-sources';
import type { CapturedProviderManagement } from '@features/agent-backend/main';
import type { CliProviderStatus } from '@shared/types';

function unavailable(): never {
  throw new Error('Captured compatible catalog is unavailable');
}

/** Catalog projection of the same private original used by the Host probe/member; no launch proof. */
export async function readCapturedClaudeCompatibleStatus(
  target: CapturedProviderManagement,
  connection: CapturedClaudeConnection,
  now: number
): Promise<CliProviderStatus> {
  const current = () => {
    connection.assertCurrent();
    if (!target.isCurrent() || !Number.isFinite(now)) unavailable();
  };
  current();
  const material = connection.material;
  if (material.mode !== 'compatible') unavailable();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    const response = await fetch(buildAnthropicModelsUrl(material.baseUrl), {
      method: 'GET',
      redirect: 'error',
      signal: controller.signal,
      headers: {
        'anthropic-version': '2023-06-01',
        ...(material.apiKey ? { 'x-api-key': material.apiKey } : {}),
        ...(material.authToken ? { Authorization: `Bearer ${material.authToken}` } : {}),
      },
    });
    current();
    if (!response.ok || !response.body) unavailable();
    reader = response.body.getReader();
    let size = 0;
    const chunks: Uint8Array[] = [];
    for (;;) {
      const chunk = await reader.read();
      current();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > 256 * 1024) unavailable();
      chunks.push(chunk.value);
    }
    const raw: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (
      !raw ||
      typeof raw !== 'object' ||
      Array.isArray(raw) ||
      !('data' in raw) ||
      !Array.isArray(raw.data) ||
      raw.data.length > 256
    )
      unavailable();
    const models = raw.data.map((entry: unknown) => {
      if (
        !entry ||
        typeof entry !== 'object' ||
        Array.isArray(entry) ||
        !('id' in entry) ||
        typeof entry.id !== 'string' ||
        !entry.id ||
        entry.id.length > 256 ||
        /[\0\r\n]/u.test(entry.id)
      )
        unavailable();
      const label = 'display_name' in entry ? entry.display_name : entry.id;
      if (typeof label !== 'string' || label.length > 4096 || /[\0\r\n]/u.test(label))
        unavailable();
      return {
        id: entry.id,
        launchModel: entry.id,
        displayName: label || entry.id,
        hidden: false,
        supportedReasoningEfforts: [],
        defaultReasoningEffort: null,
        inputModalities: [],
        supportsPersonality: false,
        isDefault: false,
        upgrade: false,
        source: 'anthropic-compatible-api' as const,
      };
    });
    if (new Set(models.map((row) => row.id)).size !== models.length) unavailable();
    current();
    return {
      ...createDefaultProviderStatus('anthropic'),
      supported: true,
      authenticated: true,
      authMethod: material.authToken || material.apiKey ? 'api_key' : null,
      canLoginFromUi: false,
      verificationState: 'verified',
      statusCheckOutcome: 'authoritative',
      statusCheckErrorCode: undefined,
      effectiveDefaultModel: material.model ?? null,
      backend: { kind: 'anthropic-compatible', label: 'Anthropic-compatible' },
      models: models.map((row) => row.launchModel),
      modelCatalogRefreshState: 'ready',
      modelCatalog: {
        schemaVersion: 1,
        providerId: 'anthropic',
        source: 'anthropic-compatible-api',
        status: models.length ? 'ready' : 'unavailable',
        fetchedAt: new Date(now).toISOString(),
        staleAt: new Date(now + 30000).toISOString(),
        defaultModelId: null,
        defaultLaunchModel: null,
        models,
        diagnostics: { configReadState: 'ready', appServerState: 'healthy' },
      },
      runtimeCapabilities: { modelCatalog: { dynamic: true, source: 'anthropic-compatible-api' } },
      statusMessage:
        'Compatible endpoint catalog verified. Test the selected model before launching.',
    };
  } catch {
    return unavailable();
  } finally {
    clearTimeout(timer);
    controller.abort();
    await reader?.cancel().catch(() => {});
    reader?.releaseLock();
  }
}
