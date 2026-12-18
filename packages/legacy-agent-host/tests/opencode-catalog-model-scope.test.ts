import assert from 'node:assert/strict';
import test from 'node:test';

import { hostMethodFrameLimit } from '../dist/contracts.js';
import { projectOpenCodeNativeFailure } from '../dist/adapters/providers/createClaudeCloseDiagnostic.js';
import {
  readOpenCodeCatalog,
  readOpenCodeRuntimeCatalog,
} from '../dist/adapters/providers/readOpenCodeCatalog.js';

import type { OpenCodeManagementClient } from '../dist/adapters/providers/OpenCodeManagementHost.js';

/**
 * OpenCode `/provider` lists the whole provider directory: 327 providers and 9 853
 * models on OpenCode 1.19.4. The status catalog must keep every provider row but
 * list models only for usable sources, so it fits one Host frame.
 */
const binding = { profileId: 'TEST-profile', configRevision: 'TEST-revision' };
const model = (index: number) => ({
  id: `TEST-model-${index}`,
  name: `TEST Model ${index}`,
  limit: { context: 983_616, output: 65_536 },
  cost: { input: 0.5, output: 3 },
  variants: { low: { reasoningEffort: 'low' }, high: { reasoningEffort: 'high' } },
});
const provider = (id: string, models: number, extra: Record<string, unknown> = {}) => ({
  id,
  name: `TEST ${id}`,
  source: 'custom',
  env: [],
  options: {},
  models: Object.fromEntries(
    Array.from({ length: models }, (_, index) => [`TEST-model-${index}`, model(index)])
  ),
  ...extra,
});

function directoryClient(): OpenCodeManagementClient {
  // 330 directory providers with 30 models each, plus the built-in provider: 9 902 models.
  const all = [
    ...Array.from({ length: 330 }, (_, index) => provider(`TEST-provider-${index}`, 30)),
    provider('opencode', 2),
  ];
  const connected = all.slice(0, 11).map((entry) => entry.id);
  // A configured authless local provider that is neither connected nor in /config/providers.
  all.push(
    provider('TEST-local', 3, {
      npm: '@ai-sdk/openai-compatible',
      options: { baseURL: 'http://127.0.0.1:1/v1' },
    })
  );
  const unexpected = async (): Promise<never> => {
    throw new Error('unexpected management write');
  };
  return {
    getProviders: async () => ({ all, connected, default: {} }),
    getConfigProviders: async () => ({ providers: all.slice(0, 11), default: {} }),
    getProviderAuth: async () => ({}),
    getConfig: async () => ({}),
    authorizeProviderOAuth: unexpected,
    completeProviderOAuth: unexpected,
    setProviderAuth: unexpected,
    deleteProviderAuth: unexpected,
  } as unknown as OpenCodeManagementClient;
}

test('status catalog keeps the full provider directory but lists models only for usable sources', async () => {
  const catalog = await readOpenCodeCatalog(directoryClient(), binding, undefined, true);
  assert.equal(catalog.providers.length, 332);
  const withModels = catalog.providers.filter((entry) => entry.models.length > 0);
  assert.deepEqual(
    withModels.map((entry) => entry.providerId).sort(),
    [
      ...Array.from({ length: 11 }, (_, index) => `TEST-provider-${index}`),
      'TEST-local',
      'opencode',
    ].sort()
  );
  assert.equal(
    withModels.reduce((count, entry) => count + entry.models.length, 0),
    11 * 30 + 3 + 2
  );
  const unconnected = catalog.providers.find((entry) => entry.providerId === 'TEST-provider-200');
  assert.equal(unconnected?.connected, false);
  assert.equal(unconnected?.modelCount, 30);
  assert.deepEqual(unconnected?.models, []);
  assert.ok(
    Buffer.byteLength(JSON.stringify(catalog)) < hostMethodFrameLimit('management.catalog'),
    'the status catalog fits one Host method frame'
  );
});

test('directory read lists no models and an explicit provider read lists all of its models', async () => {
  const directory = await readOpenCodeCatalog(directoryClient(), binding);
  assert.equal(directory.providers.length, 332);
  assert.ok(directory.providers.every((entry) => entry.models.length === 0));
  const explicit = await readOpenCodeCatalog(directoryClient(), binding, 'TEST-provider-200');
  assert.equal(explicit.providers.length, 1);
  assert.equal(explicit.providers[0]?.models.length, 30);
});

test('runtime identity read issues one small GET and never reads the provider directory', async () => {
  const calls: string[] = [];
  const client = directoryClient();
  const counted = Object.fromEntries(
    Object.entries(client).map(([name, method]) => [
      name,
      (...args: unknown[]) => {
        calls.push(name);
        return (method as (...values: unknown[]) => unknown)(...args);
      },
    ])
  ) as unknown as OpenCodeManagementClient;
  const runtime = await readOpenCodeRuntimeCatalog(counted, binding);
  assert.deepEqual(calls, ['getConfig']);
  assert.deepEqual(runtime, { ...binding, configuredDefaultModelId: null, providers: [] });
  calls.length = 0;
  await readOpenCodeCatalog(counted, binding, undefined, true);
  assert.equal(calls.filter((name) => name === 'getProviders').length, 1);
});

test('usable models past the Host limit fail with a distinct diagnostic code', async () => {
  const all = Array.from({ length: 5 }, (_, index) => provider(`TEST-big-${index}`, 1000));
  const client = {
    ...directoryClient(),
    getProviders: async () => ({ all, connected: all.map((entry) => entry.id), default: {} }),
    getConfigProviders: async () => ({ providers: [], default: {} }),
  } as unknown as OpenCodeManagementClient;
  const failure = await readOpenCodeCatalog(client, binding, undefined, true).then(
    () => undefined,
    (error: unknown) => error
  );
  assert.ok(failure instanceof Error);
  assert.equal(projectOpenCodeNativeFailure('catalog-action', failure).code, 'catalog_model_limit');
});
