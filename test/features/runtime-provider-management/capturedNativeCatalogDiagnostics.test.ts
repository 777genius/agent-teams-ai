// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { CapturedRuntimeSourceError } from '../../../src/features/agent-backend/main';
import { HostClientError } from '../../../src/features/agent-backend/main/infrastructure/selectedHostProfile';
import { createCapturedRuntimeProviderManagementClient } from '../../../src/features/runtime-provider-management/main/adapters/output/CapturedRuntimeProviderManagementClient';
import { addLogSink } from '../../../src/shared/utils/logger';

import { assertExpectedNativeCatalogReports } from './assertExpectedNativeCatalogReports';

import type { CapturedProviderManagement } from '../../../src/features/agent-backend/main';
import type { LogSinkEntry } from '../../../src/shared/utils/logger';
import type { JsonValue } from '@agent-teams/legacy-agent-host/contracts';

let sinkEntries: LogSinkEntry[] = [];
let removeSink = () => {};
beforeEach(() => {
  sinkEntries = [];
  removeSink = addLogSink((entry) => sinkEntries.push(entry));
});
afterEach(() => removeSink());

const providers = ['opencode', 'anthropic', 'google', 'openrouter'];
const privateText = 'TEST native api_key=DO_NOT_COPY_THIS_SECRET';
function fixture() {
  let failure: Error | undefined = new Error(privateText);
  let current = true;
  let barrier = Promise.resolve();
  const binding = { profileId: 'TEST-native-catalog', configRevision: 'TEST-original' };
  const request = vi.fn(async (_operation: string, payload: Record<string, JsonValue>) => {
    await barrier;
    if (failure) throw failure;
    return {
      ok: true,
      value: {
        ...binding,
        runtime: { generation: 'v1' },
        providers: providers.map((providerId) => ({
          providerId,
          displayName: providerId,
          source: 'config',
          connected: true,
          configured: true,
          modelCount: 1,
          authMethods: ['api'],
          defaultModelId: 'TEST-model',
          models: payload.providerId
            ? [
                {
                  modelId: 'TEST-model',
                  displayName: 'TEST model',
                  contextTokens: 4096,
                  outputTokens: 1024,
                  free: true,
                },
              ]
            : [],
        })),
      },
    } as JsonValue;
  });
  const target: CapturedProviderManagement = {
    ...binding,
    targetId: 'a'.repeat(64),
    isCurrent: () => current,
    request,
  };
  const capture = vi.fn(async () => target);
  return {
    port: createCapturedRuntimeProviderManagementClient({ capture }),
    request,
    capture,
    setFailure: (value?: Error) => {
      failure = value;
    },
    retire: () => {
      current = false;
    },
    block: () => {
      let release!: () => void;
      barrier = new Promise<void>((resolve) => {
        release = resolve;
      });
      return release;
    },
  };
}
const reports = () =>
  sinkEntries
    .filter((entry) => entry.level === 'warn' && entry.namespace === 'OpenCodeCatalog')
    .map((entry) => entry.args);

it('correlates actual native directory and four provider failures without invented CLI or timeout evidence', async () => {
  const f = fixture();
  const responses = [await f.port.loadProviderDirectory({ runtimeId: 'opencode' })];
  const modelResponses = await Promise.all(
    providers.map((providerId) => f.port.loadModels({ runtimeId: 'opencode', providerId }))
  );
  const diagnostics = [...responses, ...modelResponses].map(
    (response) => response.error?.diagnostics
  );
  expect(f.request.mock.calls).toEqual([
    ['catalog', {}],
    ...providers.map((providerId) => ['catalog', { providerId }]),
  ]);
  expect(reports()).toHaveLength(5);
  expect(new Set(diagnostics.map((value) => value?.reportId)).size).toBe(5);
  for (const [index, detail] of diagnostics.entries()) {
    expect(detail).toMatchObject({
      reportId: expect.stringMatching(/^oc-[a-f0-9]{32}$/),
      stage: 'unknown',
      binaryRole: 'opencode',
      binarySource: 'unknown',
      operation: 'management.catalog',
      durationMs: expect.any(Number),
      command: null,
      binaryPath: null,
      exitCode: null,
      stdoutPreview: null,
      stderrPreview: null,
    });
    expect(detail!.durationMs).toBeGreaterThanOrEqual(0);
    for (const key of ['timeoutMs', 'timedOut', 'signal', 'httpMethod', 'endpoint', 'httpStatus'])
      expect(detail).not.toHaveProperty(key);
    const logged = reports().find(([message]) => String(message).endsWith(detail!.reportId!));
    expect(logged?.[1]).toMatchObject({
      sourceProviderId: index === 0 ? null : providers[index - 1],
      diagnostics: detail,
    });
  }
  expect(JSON.stringify([...responses, ...modelResponses, ...reports()])).not.toContain(
    'DO_NOT_COPY_THIS_SECRET'
  );
  assertExpectedNativeCatalogReports([
    { operation: 'provider_directory', sourceProviderId: null, error: responses[0].error },
    ...modelResponses.map((response, index) => ({
      operation: 'provider_models' as const,
      sourceProviderId: providers[index],
      error: response.error,
    })),
  ]);
});

it('returns fresh successful native retry data without the previous report or another failure log', async () => {
  const f = fixture();
  const first = await f.port.loadModels({ runtimeId: 'opencode', providerId: 'opencode' });
  expect(first.error?.diagnostics?.reportId).toMatch(/^oc-/);
  f.setFailure();
  const retry = await f.port.loadModels({
    runtimeId: 'opencode',
    providerId: 'opencode',
    refresh: true,
  });
  expect(retry.error).toBeUndefined();
  expect(retry.models).toMatchObject({ providerId: 'opencode', catalogState: 'fresh' });
  expect(retry.models?.models[0]?.modelId).toBe('opencode/TEST-model');
  expect(f.request).toHaveBeenCalledTimes(2);
  expect(reports()).toHaveLength(1);
  assertExpectedNativeCatalogReports([
    { operation: 'provider_models', sourceProviderId: 'opencode', error: first.error },
  ]);
});

it('keeps the scoped capture refusal and sanitized Main correlation without dispatch', async () => {
  const f = fixture();
  f.capture.mockRejectedValueOnce(new CapturedRuntimeSourceError('configuration-invalid'));
  const result = await f.port.loadProviderDirectory({
    runtimeId: 'opencode',
    projectPath: '/TEST/api_key=DO_NOT_COPY_THIS_SECRET',
  });
  expect(result.error).toMatchObject({
    code: 'runtime-misconfigured',
    recoverable: true,
    message:
      'OpenCode configuration could not be applied. Check the selected provider and model settings, then refresh.',
    diagnostics: { stage: 'unknown', projectPath: '/TEST/api_key=[redacted]' },
  });
  expect(f.request).not.toHaveBeenCalled();
  expect(reports()).toHaveLength(1);
  expect(JSON.stringify([result, reports()])).not.toContain('DO_NOT_COPY_THIS_SECRET');
  assertExpectedNativeCatalogReports([
    { operation: 'provider_directory', sourceProviderId: null, error: result.error },
  ]);
});

it('does not publish a failure report for an explicitly cancelled native subscriber', async () => {
  const f = fixture(),
    release = f.block();
  const pending = f.port.loadModels({
    runtimeId: 'opencode',
    providerId: 'opencode',
    requestGroupId: 'TEST-cancelled',
  });
  try {
    await vi.waitFor(() => expect(f.request).toHaveBeenCalledTimes(1));
    expect(await f.port.cancelModelLoad({ requestGroupId: 'TEST-cancelled' })).toEqual({
      ok: true,
    });
  } finally {
    release();
  }
  const result = await pending;
  expect(result.models).toBeUndefined();
  expect(result.error?.code).toBe('runtime-unhealthy');
  expect(result.error?.diagnostics).toBeUndefined();
  expect(reports()).toHaveLength(0);
  expect(f.request).toHaveBeenCalledTimes(1);
});

it('refuses a retired original after the real pending read and never classifies opaque transport errors as native timeout', async () => {
  const f = fixture();
  f.setFailure();
  const release = f.block();
  const pending = f.port.loadModels({ runtimeId: 'opencode', providerId: 'opencode' });
  try {
    await vi.waitFor(() => expect(f.request).toHaveBeenCalledTimes(1));
    f.retire();
  } finally {
    release();
  }
  const result = await pending;
  expect(result.models).toBeUndefined();
  expect(result.error?.code).toBe('runtime-unhealthy');
  expect(result.error?.diagnostics?.stage).toBe('unknown');
  expect(f.request).toHaveBeenCalledTimes(1);
  const next = fixture();
  next.setFailure(new HostClientError('request-timeout', 'unknown'));
  const failed = await next.port.loadProviderDirectory({ runtimeId: 'opencode' });
  expect(failed.error?.diagnostics).toMatchObject({
    stage: 'unknown',
    operation: 'management.catalog',
  });
  expect(failed.error?.diagnostics).not.toHaveProperty('timedOut');
  expect(failed.error?.diagnostics).not.toHaveProperty('timeoutMs');
  expect(reports()).toHaveLength(2);
  assertExpectedNativeCatalogReports([
    { operation: 'provider_models', sourceProviderId: 'opencode', error: result.error },
    { operation: 'provider_directory', sourceProviderId: null, error: failed.error },
  ]);
});
