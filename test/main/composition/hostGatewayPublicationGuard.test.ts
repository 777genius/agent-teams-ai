// @vitest-environment node
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createHostOpenCodeGatewayConnector } from '../../../src/main/composition/createHostOpenCodeGatewayConnector';

import type { RuntimeLocalProviderConfigureInput } from '@features/runtime-provider-management/contracts';

const publication = vi.hoisted(() => ({
  before: undefined as ((path: string) => void) | undefined,
}));
vi.mock('@features/runtime-provider-management/main', async () => ({
  OpenCodeLocalProviderConnector: (
    await import('../../../src/features/runtime-provider-management/main/infrastructure/OpenCodeLocalProviderConnector')
  ).OpenCodeLocalProviderConnector,
}));
vi.mock('@main/utils/atomicWrite', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@main/utils/atomicWrite')>();
  return {
    ...actual,
    atomicWriteAsync: (
      path: string,
      data: string | Buffer,
      options: import('@main/utils/atomicWrite').AtomicWriteOptions = {}
    ) =>
      actual.atomicWriteAsync(path, data, {
        ...options,
        beforeCommitSync() {
          publication.before?.(path);
          options.beforeCommitSync?.();
        },
      }),
  };
});

const roots: string[] = [];
beforeEach(() => {
  publication.before = undefined;
});
afterEach(async () => {
  publication.before = undefined;
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'host-publication-guard-'));
  roots.push(root);
  let current = true;
  let model = 'TEST-model';
  const fetchImpl = vi.fn<typeof fetch>(
    async () => new Response(JSON.stringify({ data: [{ id: model }] }))
  );
  const host = createHostOpenCodeGatewayConnector(root, fetchImpl);
  const target = { teamName: 'alpha', memberName: 'alice', gatewayUsageRef: 'TEST-source' };
  const providerId = `gateway-alpha-alice-${createHash('sha256')
    .update(JSON.stringify([target.teamName, target.memberName, target.gatewayUsageRef]))
    .digest('hex')
    .slice(0, 12)}`;
  const input = (): RuntimeLocalProviderConfigureInput => ({
    runtimeId: 'opencode',
    scope: 'global',
    presetId: 'custom',
    providerId,
    baseUrl: 'https://gateway.example/v1',
    apiKey: 'TEST-secret',
    defaultModelId: model,
    modelIds: [model],
    setAsDefault: false,
    setAsSmallModel: false,
  });
  const guard = vi.fn(() => {
    if (!current) throw new Error('Original context changed');
  });
  return {
    host,
    target,
    providerId,
    input,
    guard,
    fetchImpl,
    path: join(host.configHome, 'opencode', 'opencode.json'),
    expire() {
      current = false;
    },
    model(value: string) {
      model = value;
    },
  };
}

describe('Original Host private artifact publication', () => {
  it('refuses a context change during provider preparation before private publication', async () => {
    const f = await fixture();
    f.fetchImpl.mockImplementationOnce(async () => {
      f.expire();
      return new Response(JSON.stringify({ data: [{ id: 'TEST-model' }] }));
    });
    await expect(
      f.host.connector.configureGatewayProvider(f.input(), f.target, f.guard)
    ).rejects.toThrow();
    await expect(readFile(f.path)).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it.each([false, true])(
    'checks the same guard at config rename (existing=%s)',
    async (existing) => {
      const f = await fixture();
      if (existing) {
        await f.host.connector.configureGatewayProvider(f.input(), f.target, f.guard);
        f.model('TEST-next-model');
      }
      const before = await readFile(f.path, 'utf8').catch(() => undefined);
      let reachedPublication = false;
      publication.before = (path) => {
        if (path === f.path) {
          reachedPublication = true;
          f.expire();
        }
      };
      await expect(
        f.host.connector.configureGatewayProvider(f.input(), f.target, f.guard)
      ).rejects.toThrow();
      expect(reachedPublication).toBe(true);
      expect(await readFile(f.path, 'utf8').catch(() => undefined)).toBe(before);
      if (existing) {
        const config = JSON.parse(before!) as {
          provider: Record<string, { options: { apiKey: string } }>;
        };
        const reference = config.provider[f.providerId].options.apiKey;
        expect(await readFile(reference.slice('{file:'.length, -1), 'utf8')).toBe('TEST-secret');
      }
    }
  );

  it('publishes the private config and retains its credential when original authority remains current', async () => {
    const f = await fixture();
    const result = await f.host.connector.configureGatewayProvider(f.input(), f.target, f.guard);
    expect(result.modelRoute).toBe(`${f.providerId}/TEST-model`);
    const config = JSON.parse(await readFile(f.path, 'utf8')) as {
      provider: Record<string, { options: { apiKey: string } }>;
    };
    const reference = config.provider[f.providerId].options.apiKey;
    expect(await readFile(reference.slice('{file:'.length, -1), 'utf8')).toBe('TEST-secret');
    expect(f.guard).toHaveBeenCalled();
  });
});
