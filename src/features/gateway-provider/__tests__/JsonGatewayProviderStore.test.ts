import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { JsonGatewayProviderStore } from '../main/infrastructure/JsonGatewayProviderStore';

const managed = {
  kind: 'gettok',
  accountId: 'TEST-account',
  grantId: 'TEST-grant',
  bindingId: 'TEST-binding',
  keyId: 'TEST-key',
  revision: 1,
  runtimeId: 'opencode',
  modelId: 'TEST-model',
};

function source(overrides: Record<string, unknown> = {}) {
  return {
    gatewayUsageRef: 'TEST-retained-usage-ref',
    canonicalEndpoint: 'https://gettok.example',
    keyFingerprint: '0'.repeat(64),
    secretStorageRef: 'gettok:TEST-record',
    managed,
    fundingSource: 'gettok',
    teamName: 'TEST-team',
    memberName: 'TEST-member',
    firstUsageDay: '2026-12-09',
    createdAt: '2026-12-09T12:00:00.000Z',
    lastBoundAt: '2026-12-09T12:00:00.000Z',
    hasActiveBinding: true,
    hasRuntimeArtifact: true,
    ...overrides,
  };
}

describe('JsonGatewayProviderStore retained credential ownership', () => {
  let directory: string;
  let storePath: string;

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), 'TEST-gateway-store-ownership-'));
    storePath = join(directory, 'store.json');
  });

  afterEach(async () => {
    await rm(directory, { recursive: true, force: true });
  });

  it.each([
    ['missing ownership', { managed: undefined }],
    ['null ownership', { managed: null }],
    ['malformed ownership', { managed: { ...managed, keyId: '' } }],
    ['ordinary reference with managed ownership', { secretStorageRef: 'TEST-ordinary-record' }],
    ['empty managed reference', { secretStorageRef: 'gettok:' }],
    ['missing managed reference', { secretStorageRef: undefined }],
    ['missing managed fingerprint', { keyFingerprint: undefined }],
    ['missing managed usage reference', { gatewayUsageRef: undefined }],
    ['missing managed member', { memberName: undefined }],
    ['null KDF', { keyFingerprintKdf: null }],
    ['false KDF', { keyFingerprintKdf: false }],
    ['unsupported KDF', { keyFingerprintKdf: { version: 2, salt: '0'.repeat(32) } }],
  ] satisfies [string, Record<string, unknown>][])(
    'rejects %s without dropping or rewriting the original source',
    async (_name, overrides) => {
      const retained = `${JSON.stringify({
        schemaVersion: 1,
        profiles: [],
        bindings: [],
        sources: [source(overrides)],
      })}\n`;
      await writeFile(storePath, retained);
      const store = new JsonGatewayProviderStore(storePath);
      await expect(store.read()).rejects.toThrow();
      const mutate = vi.fn();
      await expect(store.mutate(mutate)).rejects.toThrow();
      expect(mutate).not.toHaveBeenCalled();
      expect(await readFile(storePath, 'utf8')).toBe(retained);
    }
  );

  it('retains both ordinary and managed markerless sources on a cold read', async () => {
    const retained = `${JSON.stringify({
      schemaVersion: 1,
      profiles: [],
      bindings: [],
      sources: [
        source(),
        source({
          gatewayUsageRef: 'TEST-ordinary-usage-ref',
          secretStorageRef: 'TEST-ordinary-record',
          managed: undefined,
          fundingSource: 'other',
        }),
      ],
    })}\n`;
    await writeFile(storePath, retained);
    const state = await new JsonGatewayProviderStore(storePath).read();
    expect(state.sources).toHaveLength(2);
    expect(state.sources[0]).toMatchObject({
      managed,
      secretStorageRef: 'gettok:TEST-record',
      gatewayUsageRef: 'TEST-retained-usage-ref',
    });
    expect(state.sources[1].managed).toBeUndefined();
    expect(state.sources.every((entry) => entry.keyFingerprintKdf === undefined)).toBe(true);
    expect(await readFile(storePath, 'utf8')).toBe(retained);
  });
});
