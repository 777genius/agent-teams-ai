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
    [
      'complete ordinary source with null ownership',
      { secretStorageRef: 'TEST-ordinary-record', managed: null },
    ],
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

  it.each([undefined, null])(
    'skips an incomplete ordinary source with %s ownership',
    async (ownership) => {
      const retained = `${JSON.stringify({
        schemaVersion: 1,
        profiles: [],
        bindings: [],
        sources: [
          source(),
          source({
            gatewayUsageRef: undefined,
            secretStorageRef: 'TEST-ordinary-record',
            managed: ownership,
            fundingSource: 'other',
          }),
        ],
      })}\n`;
      await writeFile(storePath, retained);
      const store = new JsonGatewayProviderStore(storePath);
      expect((await store.read()).sources).toEqual([expect.objectContaining({ managed })]);
      expect(await readFile(storePath, 'utf8')).toBe(retained);
      await store.mutate(() => undefined);
      expect((await store.read()).sources).toEqual([expect.objectContaining({ managed })]);
    }
  );

  it('retains both ordinary and managed markerless sources on a cold read', async () => {
    const ownershipSelection = `host-team:${encodeURIComponent('я'.repeat(256))}`;
    expect(ownershipSelection.length).toBeGreaterThan(1024);
    const retained = `${JSON.stringify({
      schemaVersion: 1,
      profiles: [],
      bindings: [],
      sources: [
        source({ ownershipSelection }),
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
      ownershipSelection,
      managed,
      secretStorageRef: 'gettok:TEST-record',
      gatewayUsageRef: 'TEST-retained-usage-ref',
    });
    expect(state.sources[1].managed).toBeUndefined();
    expect(state.sources.every((entry) => entry.keyFingerprintKdf === undefined)).toBe(true);
    expect(await readFile(storePath, 'utf8')).toBe(retained);
  });

  it('reads v1 without rewriting and publishes a v2 barrier before retaining purge intent', async () => {
    const old = JSON.stringify({ schemaVersion: 1, profiles: [], bindings: [], sources: [] });
    await writeFile(storePath, old);
    const store = new JsonGatewayProviderStore(storePath);
    expect((await store.read()).schemaVersion).toBe(2);
    expect(await readFile(storePath, 'utf8')).toBe(old);
    const intent = {
      commandId: 'TEST-purge',
      teamName: 'TEST-team',
      expectedRevision: 'TEST-revision',
      ownerResourceRef: 'TEST-owner',
      contextId: 'TEST-context',
      handleId: 'TEST-handle',
      receipts: [],
    };
    await store.mutate((state) => {
      state.pendingTeamRetirements = [intent];
    });
    const durable = await readFile(storePath, 'utf8');
    // The original schema-1 writer refuses before its lossy normalization/mutation.
    const legacyWrite = vi.fn();
    const oldWriter = () => {
      const value = JSON.parse(durable) as { schemaVersion: unknown };
      if (value.schemaVersion !== 1) throw new Error('Invalid gateway provider store schema');
      legacyWrite();
    };
    expect(oldWriter).toThrow('Invalid gateway provider store schema');
    expect(legacyWrite).not.toHaveBeenCalled();
    expect(await readFile(storePath, 'utf8')).toBe(durable);
    const restarted = new JsonGatewayProviderStore(storePath);
    expect((await restarted.read()).pendingTeamRetirements).toEqual([intent]);
    await restarted.mutate((state) => {
      delete state.pendingTeamRetirements;
    });
    expect((await restarted.read()).pendingTeamRetirements).toBeUndefined();
  });

  it.each([0, 3])('rejects unsupported schema %s without changing bytes', async (schemaVersion) => {
    const raw = JSON.stringify({ schemaVersion, profiles: [], bindings: [], sources: [] });
    await writeFile(storePath, raw);
    const store = new JsonGatewayProviderStore(storePath);
    await expect(store.read()).rejects.toThrow('schema');
    await expect(store.mutate(() => undefined)).rejects.toThrow('schema');
    expect(await readFile(storePath, 'utf8')).toBe(raw);
  });
});
