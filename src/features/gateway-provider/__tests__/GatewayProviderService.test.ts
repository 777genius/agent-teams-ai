import { createHash } from 'node:crypto';

import { mkdtemp, readFile, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { describe, expect, it, vi } from 'vitest';

import {
  GatewayCredentialStore,
  hashGatewayUsageRef,
} from '../main/adapters/output/GatewayCredentialStore';
import { GatewayProviderService } from '../main/application/GatewayProviderService';
import { JsonGatewayProviderStore } from '../main/infrastructure/JsonGatewayProviderStore';

import type { GatewayProviderStorePort } from '../core/application/ports';
import type { ApiKeyEntry } from '@shared/types/extensions/apikey';

class FakeApiKeys {
  private sequence = 0;
  readonly records = new Map<string, string>();

  async save(input: { value: string }): Promise<ApiKeyEntry> {
    const id = `key-${++this.sequence}`;
    this.records.set(id, input.value);
    return {
      id,
      name: id,
      envVarName: 'GATEWAY_API_KEY',
      maskedValue: '***',
      scope: 'user',
      createdAt: new Date().toISOString(),
    };
  }

  async readValueById(id: string): Promise<string | null> {
    return this.records.get(id) ?? null;
  }

  async delete(id: string): Promise<void> {
    this.records.delete(id);
  }
}

async function createService(
  now: () => Date = () => new Date('2026-10-19T12:00:00.000Z')
): Promise<{
  service: GatewayProviderService;
  apiKeys: FakeApiKeys;
  store: JsonGatewayProviderStore;
}> {
  const dir = await mkdtemp(join(tmpdir(), 'gateway-service-'));
  const store = new JsonGatewayProviderStore(join(dir, 'store.json'));
  const apiKeys = new FakeApiKeys();
  const service = new GatewayProviderService({
    store,
    credentials: new GatewayCredentialStore(apiKeys),
    clock: { now: () => new Date(now()) },
    probeModels: async () => ['claude-sonnet-4-5'],
    readUsageDay: async () => [],
  });
  return { service, apiKeys, store };
}

describe('GatewayProviderService', () => {
  it('retains both independent Gateway store owners’ writes', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'gateway-concurrent-'));
    const filename = join(dir, 'store.json');
    const first = new JsonGatewayProviderStore(filename);
    const second = new JsonGatewayProviderStore(filename);
    const profile = (id: string) => ({
      id,
      displayName: id,
      baseUrl: 'http://127.0.0.1:8080',
      allowPrivateNetwork: false,
      createdAt: '2026-12-06T00:00:00Z',
      updatedAt: '2026-12-06T00:00:00Z',
    });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let entered!: () => void;
    const firstEntered = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const firstWrite = first.mutate(async (draft) => {
      entered();
      await gate;
      draft.profiles.push(profile('first'));
    });
    try {
      await firstEntered;
      const secondWrite = second.mutate((draft) => {
        draft.profiles.push(profile('second'));
      });
      // A separate store instance must wait while the first owns the lock.
      const early = await Promise.race([
        secondWrite.then(() => true),
        new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 100)),
      ]);
      release();
      await Promise.all([firstWrite, secondWrite]);
      expect(early).toBe(false);
      expect((await second.read()).profiles.map((value) => value.id).sort()).toEqual([
        'first',
        'second',
      ]);
    } finally {
      release();
      await firstWrite.catch(() => undefined);
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('rechecks binding authority after deriving the fingerprint and before writing the credential', async () => {
    const { service, store, apiKeys } = await createService();
    const profile = await service.saveProfile({
      displayName: 'TEST delayed binding',
      baseUrl: 'http://127.0.0.1:8080',
    });
    const state = await store.read();
    const capturedStore: GatewayProviderStorePort = {
      async read() {
        return structuredClone(state);
      },
      async mutate(mutator, assertCurrent) {
        assertCurrent?.();
        const draft = structuredClone(state);
        const result = await mutator(draft);
        assertCurrent?.();
        Object.assign(state, draft);
        return result;
      },
    };
    const captured = new GatewayProviderService({
      store: capturedStore,
      credentials: new GatewayCredentialStore(apiKeys),
      clock: { now: () => new Date('2026-12-09T00:00:00.000Z') },
    });
    let current = true;
    const binding = captured.bindMember(
      {
        teamName: 'TEST-team',
        memberName: 'TEST-member',
        profileId: profile.id,
        apiKey: 'TEST-synthetic-delayed-binding-key',
      },
      undefined,
      undefined,
      undefined,
      () => {
        if (!current) throw new Error('TEST binding authority expired');
      }
    );
    current = false;
    await expect(binding).rejects.toThrow('TEST binding authority expired');
    expect(apiKeys.records.size).toBe(0);
    expect(state.bindings).toEqual([]);
    expect(state.sources).toEqual([]);
  });

  it('retires all deleted-team bindings while retaining history, credentials and other teams', async () => {
    const { service, store, apiKeys } = await createService();
    const profile = await service.saveProfile({
      displayName: 'Deleted team',
      baseUrl: 'http://127.0.0.1:8080',
    });
    const otherProfile = await service.saveProfile({
      displayName: 'Other team',
      baseUrl: 'http://127.0.0.1:8080',
    });
    const first = await service.bindMember({
      teamName: 'deleted',
      memberName: 'alice',
      profileId: profile.id,
      apiKey: 'deleted-alice-key',
    });
    await service.bindMember({
      teamName: 'deleted',
      memberName: 'bob',
      profileId: profile.id,
      apiKey: 'deleted-bob-key',
    });
    await service.bindMember({
      teamName: 'survivor',
      memberName: 'alice',
      profileId: otherProfile.id,
      apiKey: 'survivor-alice-key',
    });
    await service.markRuntimeArtifactActive(first.gatewayUsageRef);
    await service.unbindTeam(' deleted ');
    const retired = await store.read();
    expect(retired.bindings).toHaveLength(1);
    expect(retired.bindings[0].teamName).toBe('survivor');
    expect(retired.sources).toHaveLength(3);
    expect(
      retired.sources
        .filter((source) => source.teamName === 'deleted')
        .every(
          (source) =>
            !source.hasActiveBinding && source.lastUnboundAt === '2026-10-19T12:00:00.000Z'
        )
    ).toBe(true);
    expect(
      retired.sources.find((source) => source.gatewayUsageRef === first.gatewayUsageRef)
        ?.hasRuntimeArtifact
    ).toBe(true);
    expect(apiKeys.records.size).toBe(3);
    await service.unbindTeam('deleted');
    expect(await store.read()).toEqual(retired);
    await expect(
      service.bindMember({
        teamName: 'survivor',
        memberName: 'bob',
        profileId: profile.id,
        apiKey: 'deleted-alice-key',
      })
    ).rejects.toThrow('belongs to another teammate');
    await service.deleteProfile(profile.id);
    expect(
      (await service.listUsageSources()).filter((source) => source.teamName === 'deleted')
    ).toHaveLength(2);
    expect(await service.resolveMemberConnection('survivor', 'alice')).not.toBeNull();
  });

  it('never reuses a same-source receipt after unbind and rebind in the same clock tick', async () => {
    const { service, store } = await createService();
    const profile = await service.saveProfile({
      displayName: 'Local',
      baseUrl: 'http://127.0.0.1:8080',
    });
    const input = {
      teamName: 'team',
      memberName: 'alice',
      profileId: profile.id,
      apiKey: 'same-synthetic-key',
    };
    const first = await service.bindMember(input);
    await service.unbindMember({ ...input, expectedBinding: first });
    const renewed = await service.bindMember(input);
    expect(renewed.gatewayUsageRef).toBe(first.gatewayUsageRef);
    expect(Date.parse(renewed.boundAt)).toBeGreaterThan(Date.parse(first.boundAt));
    await service.retireMemberBindings('team', [first], () => undefined);
    expect(await service.listBindings('team')).toEqual([renewed]);
    await service.unbindMember({ ...input, expectedBinding: renewed });
    const third = await service.bindMember(input);
    expect(Date.parse(third.boundAt)).toBeGreaterThan(Date.parse(renewed.boundAt));
    await service.retireMemberBindings('team', [renewed], () => undefined);
    expect(await service.listBindings('team')).toEqual([third]);
    const source = (await store.read()).sources.find(
      (item) => item.gatewayUsageRef === third.gatewayUsageRef
    );
    expect(source?.lastBoundAt).toBe('2026-10-19T12:00:00.000Z');
    expect(source?.lastIssuedBoundAt).toBe(third.boundAt);
    expect(await service.listUsageSources()).toEqual([
      expect.objectContaining({
        gatewayUsageRef: third.gatewayUsageRef,
        lastBoundAt: '2026-10-19T12:00:00.000Z',
        lastIssuedBoundAt: third.boundAt,
      }),
    ]);
  });

  it('keeps real bind chronology separate from monotonic receipts after a clock correction', async () => {
    let now = new Date('2026-10-19T12:00:02.000Z');
    const { service, store } = await createService(() => now);
    const profile = await service.saveProfile({
      displayName: 'Local',
      baseUrl: 'http://127.0.0.1:8080',
    });
    const input = {
      teamName: 'team',
      memberName: 'alice',
      profileId: profile.id,
      apiKey: 'same-synthetic-key',
    };
    const first = await service.bindMember(input);
    now = new Date('2026-10-19T12:00:00.000Z');
    const rebound = await service.bindMember(input);
    const source = (await store.read()).sources.find(
      (item) => item.gatewayUsageRef === rebound.gatewayUsageRef
    );
    expect(Date.parse(rebound.boundAt)).toBeGreaterThan(Date.parse(first.boundAt));
    expect(source?.lastBoundAt).toBe('2026-10-19T12:00:00.000Z');
  });

  it('retires a confirmed member receipt without removing a newer binding or its neighbors', async () => {
    const { service, store } = await createService();
    const profile = await service.saveProfile({
      displayName: 'Local',
      baseUrl: 'http://127.0.0.1:8080',
    });
    const owner = { teamName: 'team', memberName: 'alice', profileId: profile.id };
    const first = await service.bindMember({ ...owner, apiKey: 'original-key' });
    const neighbor = await service.bindMember({
      ...owner,
      memberName: 'bob',
      apiKey: 'neighbor-key',
    });
    const current = await service.bindMember({ ...owner, apiKey: 'original-key' });
    expect(current.boundAt).not.toBe(first.boundAt);
    await service.markRuntimeArtifactActive(current.gatewayUsageRef);
    await service.retireMemberBindings('team', [first], () => undefined);
    expect((await service.listBindings('team')).map((binding) => binding.boundAt)).toEqual([
      current.boundAt,
      neighbor.boundAt,
    ]);
    await service.retireMemberBindings('team', [current], () => undefined);
    expect(await service.listBindings('team')).toEqual([neighbor]);
    expect((await store.read()).sources).toContainEqual(
      expect.objectContaining({
        gatewayUsageRef: current.gatewayUsageRef,
        hasActiveBinding: false,
        hasRuntimeArtifact: true,
      })
    );
  });

  it('persists the default agent identity and exposes it for older source records', async () => {
    const { service, store } = await createService();
    const profile = await service.saveProfile({
      displayName: 'Local',
      baseUrl: 'http://127.0.0.1:8080',
    });
    const owner = {
      teamName: 'team',
      memberName: 'alice',
      profileId: profile.id,
      apiKey: 'gw-key-alice',
    };
    await service.bindMember(owner);
    expect((await store.read()).sources[0].agentId).toBe('team:alice');
    await store.mutate(async (state) => {
      delete state.sources[0].agentId;
    });
    expect((await service.listUsageSources())[0].agentId).toBe('team:alice');
    await service.bindMember(owner);
    expect((await store.read()).sources[0].agentId).toBe('team:alice');
  });

  it('retires the previous binding on a key switch while keeping same-source rebinds active', async () => {
    const { service, store } = await createService();
    const profile = await service.saveProfile({
      displayName: 'Local',
      baseUrl: 'http://127.0.0.1:8080',
    });
    const owner = { teamName: 'team', memberName: 'alice', profileId: profile.id };
    const first = await service.bindMember({ ...owner, apiKey: 'gw-key-before' });
    await service.markRuntimeArtifactActive(first.gatewayUsageRef);

    const second = await service.bindMember({ ...owner, apiKey: 'gw-key-after' });
    const switched = await store.read();
    expect(switched.bindings).toHaveLength(1);
    expect(switched.bindings[0].gatewayUsageRef).toBe(second.gatewayUsageRef);
    const retired = switched.sources.find(
      (source) => source.gatewayUsageRef === first.gatewayUsageRef
    );
    expect(retired).toMatchObject({
      hasActiveBinding: false,
      lastUnboundAt: '2026-10-19T12:00:00.000Z',
      hasRuntimeArtifact: true,
    });

    await service.bindMember({ ...owner, apiKey: 'gw-key-after' });
    const rebound = await store.read();
    expect(rebound.sources).toHaveLength(2);
    const current = rebound.sources.find(
      (source) => source.gatewayUsageRef === second.gatewayUsageRef
    );
    expect(current?.hasActiveBinding).toBe(true);
    expect(current?.lastUnboundAt).toBeUndefined();
    expect(
      rebound.sources.find((source) => source.gatewayUsageRef === first.gatewayUsageRef)
        ?.hasActiveBinding
    ).toBe(false);
  });

  it('reuses the usage source for the same key and restores a deleted secret', async () => {
    const { service, apiKeys, store } = await createService();
    const profile = await service.saveProfile({
      displayName: 'Local',
      baseUrl: 'http://127.0.0.1:8080/v1',
    });
    const first = await service.bindMember({
      teamName: 'team',
      memberName: 'alice',
      profileId: profile.id,
      apiKey: 'gw-key-alice',
    });
    const state = await store.read();
    expect(state.sources).toHaveLength(1);
    expect(state.sources[0].allowPrivateNetwork).toBe(false);
    expect(state.sources[0].canonicalEndpoint).toBe('http://127.0.0.1:8080');

    await service.unbindMember({ teamName: 'team', memberName: 'alice' });
    expect((await store.read()).sources[0].hasActiveBinding).toBe(false);

    apiKeys.records.delete('key-1');
    const second = await service.bindMember({
      teamName: 'team',
      memberName: 'alice',
      profileId: profile.id,
      apiKey: 'gw-key-alice',
    });
    const restored = await store.read();
    expect(second.gatewayUsageRef).toBe(first.gatewayUsageRef);
    expect(restored.sources).toHaveLength(1);
    expect(restored.sources[0].secretStorageRef).toBe('key-2');
  });

  it('migrates a legacy fast fingerprint only after exact re-entry of the stored key', async () => {
    const { service, store } = await createService();
    const profile = await service.saveProfile({
      displayName: 'Local',
      baseUrl: 'http://127.0.0.1:8080',
    });
    const owner = {
      teamName: 'team',
      memberName: 'alice',
      profileId: profile.id,
      apiKey: 'gw-key-alice',
    };
    const original = await service.bindMember(owner);
    await store.mutate(async (state) => {
      const source = state.sources[0];
      if (!source) throw new Error('TEST legacy gateway source missing');
      source.keyFingerprint = createHash('sha256').update(owner.apiKey, 'utf8').digest('hex');
      delete source.keyFingerprintKdf;
    });

    expect((await service.listBindings())[0].credentialStatus).toBe('credential_changed');
    const migrated = await service.bindMember(owner);
    const state = await store.read();
    expect(migrated.gatewayUsageRef).toBe(original.gatewayUsageRef);
    expect(state.sources).toHaveLength(1);
    expect(state.sources[0]?.keyFingerprintKdf).toMatchObject({ version: 1 });
    expect(await service.resolveMemberConnection('team', 'alice')).toMatchObject({
      gatewayUsageRef: original.gatewayUsageRef,
      apiKey: 'gw-key-alice',
    });
  });

  it('does not migrate a legacy usage source when its stored secret was edited', async () => {
    const { service, store, apiKeys } = await createService();
    const profile = await service.saveProfile({
      displayName: 'Local',
      baseUrl: 'http://127.0.0.1:8080',
    });
    const owner = {
      teamName: 'team',
      memberName: 'alice',
      profileId: profile.id,
      apiKey: 'gw-key-original',
    };
    const original = await service.bindMember(owner);
    const originalFingerprint = createHash('sha256').update(owner.apiKey, 'utf8').digest('hex');
    await store.mutate(async (state) => {
      const source = state.sources[0];
      if (!source) throw new Error('TEST original gateway source missing');
      source.keyFingerprint = originalFingerprint;
      delete source.keyFingerprintKdf;
    });
    // Simulate a user editing the shared API-key record outside the gateway binding.
    apiKeys.records.set('key-1', 'gw-key-replacement');

    const replacement = await service.bindMember({ ...owner, apiKey: 'gw-key-replacement' });
    const state = await store.read();
    expect(replacement.gatewayUsageRef).not.toBe(original.gatewayUsageRef);
    expect(state.sources).toHaveLength(2);
    expect(
      state.sources.find((source) => source.gatewayUsageRef === original.gatewayUsageRef)
    ).toMatchObject({
      keyFingerprint: originalFingerprint,
      secretStorageRef: 'key-1',
      hasActiveBinding: false,
    });
    expect(
      state.sources.find((source) => source.gatewayUsageRef === replacement.gatewayUsageRef)
    ).toMatchObject({
      secretStorageRef: 'key-2',
      hasActiveBinding: true,
      keyFingerprintKdf: { version: 1 },
    });
  });

  it('keeps saved legacy GetTok routes usable after restart and migrates only on explicit rebind', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'TEST-gateway-managed-legacy-cold-'));
    try {
      const storePath = join(dir, 'store.json');
      const store = new JsonGatewayProviderStore(storePath);
      const apiKeys = new FakeApiKeys();
      const ordinaryRead = vi.spyOn(apiKeys, 'readValueById');
      const ordinarySave = vi.spyOn(apiKeys, 'save');
      const managedKeys = new FakeApiKeys();
      const managed = {
        kind: 'gettok' as const,
        accountId: 'TEST-account',
        grantId: 'TEST-grant',
        bindingId: 'TEST-binding',
        keyId: 'TEST-key',
        revision: 1,
        runtimeId: 'opencode' as const,
        modelId: 'TEST-model',
      };
      const validateManagedBinding = vi.fn(async () => undefined);
      const create = () =>
        new GatewayProviderService({
          store: new JsonGatewayProviderStore(storePath),
          credentials: new GatewayCredentialStore(apiKeys, managedKeys),
          clock: { now: () => new Date('2026-12-09T12:00:00.000Z') },
          validateManagedBinding,
        });
      const service = create();
      const profile = await service.saveProfile({
        displayName: 'TEST GetTok',
        baseUrl: 'https://gettok.example',
      });
      const request = {
        teamName: 'TEST-team',
        memberName: 'team-lead',
        profileId: profile.id,
        apiKey: 'TEST-synthetic-cold-managed-key',
      };
      await service.bindMember(request, undefined, managed, undefined, undefined, profile.baseUrl);
      const fingerprint = createHash('sha256').update(request.apiKey, 'utf8').digest('hex');
      const legacyUsageRef = hashGatewayUsageRef(profile.baseUrl, fingerprint);
      await store.mutate((state) => {
        state.sources[0].keyFingerprint = fingerprint;
        delete state.sources[0].keyFingerprintKdf;
        state.sources[0].gatewayUsageRef = legacyUsageRef;
        state.sources[0].hasRuntimeArtifact = true;
        state.bindings[0].gatewayUsageRef = legacyUsageRef;
      });
      const retainedBytes = await readFile(storePath, 'utf8');
      const retainedSource = (await store.read()).sources[0];
      const cold = create();
      const binding = (await cold.listBindings(request.teamName))[0];
      expect(binding).toMatchObject({
        credentialStatus: 'ready',
        gatewayUsageRef: legacyUsageRef,
        managedSaved: true,
        managed,
      });
      await expect(
        cold.resolveMemberConnection(request.teamName, request.memberName, managed.modelId, {
          managedOnly: true,
          submittedManagedRoute: binding.managedModelRoute,
        })
      ).resolves.toMatchObject({
        apiKey: request.apiKey,
        gatewayUsageRef: legacyUsageRef,
        fundingSource: 'gettok',
        managed,
      });
      expect(validateManagedBinding).toHaveBeenLastCalledWith(managed);
      expect(await readFile(storePath, 'utf8')).toBe(retainedBytes);
      managedKeys.records.set('key-1', 'TEST-synthetic-wrong-managed-key');
      expect((await cold.listBindings(request.teamName))[0].credentialStatus).toBe(
        'credential_changed'
      );
      await expect(
        cold.resolveMemberConnection(request.teamName, request.memberName, managed.modelId)
      ).rejects.toThrow('changed outside this binding');
      expect(await readFile(storePath, 'utf8')).toBe(retainedBytes);
      managedKeys.records.set('key-1', request.apiKey);

      const rebound = await cold.bindMember(
        request,
        undefined,
        managed,
        binding,
        undefined,
        profile.baseUrl
      );
      expect(rebound.gatewayUsageRef).toBe(legacyUsageRef);
      expect(rebound.managedModelRoute).toBe(binding.managedModelRoute);
      const migrated = await store.read();
      expect(migrated.sources).toHaveLength(1);
      expect(migrated.sources[0]).toMatchObject({
        ...retainedSource,
        keyFingerprint: expect.any(String),
        keyFingerprintKdf: { version: 1 },
        lastIssuedBoundAt: rebound.boundAt,
      });
      expect(Date.parse(rebound.boundAt)).toBeGreaterThan(Date.parse(binding.boundAt));
      expect(migrated.sources[0].keyFingerprint).not.toBe(fingerprint);
      expect(managedKeys.records.size).toBe(1);
      expect(ordinaryRead).not.toHaveBeenCalled();
      expect(ordinarySave).not.toHaveBeenCalled();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('verifies large binding lists without exhausting the fingerprint KDF queue', async () => {
    const { service, store } = await createService();
    const profile = await service.saveProfile({
      displayName: 'Local',
      baseUrl: 'http://127.0.0.1:8080',
    });
    const seeded = await store.read();
    // Create each valid row with the real binding/KDF path, without scanning earlier keys.
    // Ten status checks exceed the KDF queue's one active plus eight pending requests.
    for (let index = 0; index < 10; index += 1) {
      await service.bindMember({
        teamName: 'team',
        memberName: `member-${index}`,
        profileId: profile.id,
        apiKey: `gw-key-${index}`,
      });
      await store.mutate((state) => {
        seeded.sources.push(...state.sources);
        seeded.bindings.push(...state.bindings);
        state.sources = [];
        state.bindings = [];
      });
    }
    await store.mutate((state) => {
      state.sources = seeded.sources;
      state.bindings = seeded.bindings;
    });

    const bindings = await service.listBindings();
    expect(bindings).toHaveLength(10);
    expect(bindings.every((binding) => binding.credentialStatus === 'ready')).toBe(true);
  }, 30_000);

  it('rejects another owner and a different endpoint before probing', async () => {
    const { service } = await createService();
    const profile = await service.saveProfile({
      displayName: 'Local',
      baseUrl: 'http://127.0.0.1:8080',
    });
    await service.bindMember({
      teamName: 'team',
      memberName: 'alice',
      profileId: profile.id,
      apiKey: 'gw-key-alice',
    });
    await expect(
      service.bindMember({
        teamName: 'team',
        memberName: 'bob',
        profileId: profile.id,
        apiKey: 'gw-key-alice',
      })
    ).rejects.toThrow(/another teammate/i);

    const other = await service.saveProfile({
      displayName: 'Other',
      baseUrl: 'http://127.0.0.1:9090',
    });
    await expect(
      service.probeModels({ profileId: other.id, apiKey: 'gw-key-alice' })
    ).rejects.toThrow(/another gateway endpoint/i);
  });

  it('keeps the approval snapshot after profile removal and blocks URL edits while bound', async () => {
    const { service, store } = await createService();
    const profile = await service.saveProfile({
      displayName: 'LAN',
      baseUrl: 'https://192.168.1.20',
      allowPrivateNetwork: true,
    });
    const binding = await service.bindMember({
      teamName: 'team',
      memberName: 'alice',
      profileId: profile.id,
      apiKey: 'gw-key-alice',
    });
    await expect(
      service.saveProfile({
        id: profile.id,
        displayName: 'LAN',
        baseUrl: 'https://192.168.1.21',
        allowPrivateNetwork: true,
      })
    ).rejects.toThrow(/Unbind teammates/i);

    await service.unbindMember({ teamName: 'team', memberName: 'alice' });
    await service.deleteProfile(profile.id);
    const sources = await service.listUsageSources();
    expect(sources).toHaveLength(1);
    expect(sources[0].gatewayUsageRef).toBe(binding.gatewayUsageRef);
    expect(sources[0].canonicalEndpoint).toBe('https://192.168.1.20');
    expect(sources[0].allowPrivateNetwork).toBe(true);
    expect((await store.read()).profiles).toHaveLength(0);
  });

  it('removes a newly stored managed key when its grant is rejected before binding publication', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'gateway-managed-rollback-'));
    const store = new JsonGatewayProviderStore(join(dir, 'store.json'));
    const apiKeys = new FakeApiKeys();
    const managedKeys = new FakeApiKeys();
    const service = new GatewayProviderService({
      store,
      credentials: new GatewayCredentialStore(apiKeys, managedKeys),
      clock: { now: () => new Date('2026-10-19T12:00:00.000Z') },
      validateManagedBinding: async () => {
        throw new Error('TEST GetTok grant withdrawn');
      },
    });
    const profile = await service.saveProfile({
      displayName: 'GetTok',
      baseUrl: 'https://gettok.example/v1',
    });
    const managed = {
      kind: 'gettok' as const,
      accountId: '1',
      grantId: 'grant-1',
      bindingId: 'binding-1',
      keyId: '100',
      revision: 1,
      runtimeId: 'opencode' as const,
      modelId: 'fixture-model',
    };
    await expect(
      service.bindMember(
        {
          teamName: 'team',
          memberName: 'alice',
          profileId: profile.id,
          apiKey: 'TEST-managed-secret',
        },
        undefined,
        managed,
        null,
        undefined,
        profile.baseUrl
      )
    ).rejects.toThrow('TEST GetTok grant withdrawn');
    expect(managedKeys.records.size).toBe(0);
    expect((await store.read()).bindings).toEqual([]);
    expect((await store.read()).sources).toEqual([]);
  });

  it('retains a managed credential when the store rejects after publishing its binding', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'gateway-managed-publication-'));
    const store = new JsonGatewayProviderStore(join(dir, 'store.json'));
    const managedKeys = new FakeApiKeys();
    const service = new GatewayProviderService({
      store,
      credentials: new GatewayCredentialStore(new FakeApiKeys(), managedKeys),
      clock: { now: () => new Date('2026-10-19T12:00:00.000Z') },
      validateManagedBinding: async () => undefined,
    });
    const profile = await service.saveProfile({
      displayName: 'GetTok',
      baseUrl: 'https://gettok.example/v1',
    });
    const mutate = store.mutate.bind(store);
    vi.spyOn(store, 'mutate').mockImplementationOnce(async (mutator, guard) => {
      await mutate(mutator, guard);
      throw new Error('TEST stale after publication');
    });
    await expect(
      service.bindMember(
        {
          teamName: 'team',
          memberName: 'alice',
          profileId: profile.id,
          apiKey: 'TEST-managed-secret',
        },
        undefined,
        {
          kind: 'gettok',
          accountId: '1',
          grantId: 'grant-1',
          bindingId: 'binding-1',
          keyId: '100',
          revision: 1,
          runtimeId: 'opencode',
          modelId: 'fixture-model',
        },
        null,
        undefined,
        profile.baseUrl
      )
    ).rejects.toThrow('TEST stale after publication');
    expect(managedKeys.records.size).toBe(1);
    expect((await store.read()).sources).toHaveLength(1);
    expect(await service.listBindings('team')).toEqual([
      expect.objectContaining({ credentialStatus: 'ready', managedSaved: true }),
    ]);
  });

  it.each([false, true])(
    'keeps a replacement provisional while retaining its predecessor (saved=%s)',
    async (previousSaved) => {
      const dir = await mkdtemp(join(tmpdir(), 'gateway-managed-replacement-'));
      try {
        const store = new JsonGatewayProviderStore(join(dir, 'store.json'));
        let savedModel: string | undefined;
        const getMemberModel = vi.fn(async () => ({ saved: true, model: savedModel }));
        const service = new GatewayProviderService({
          store,
          credentials: new GatewayCredentialStore(new FakeApiKeys(), new FakeApiKeys()),
          clock: { now: () => new Date('2026-10-19T12:00:00.000Z') },
          validateManagedBinding: async () => undefined,
          drafts: {
            isMemberSaved: async () => true,
            getMemberModel,
            hasSourceHistory: async () => false,
            configurationOperation: async (_team, operation) => operation(),
          },
        });
        const profile = await service.saveProfile({
          displayName: 'GetTok',
          baseUrl: 'https://gettok.example/v1',
        });
        const owner = { teamName: 'team', memberName: 'alice', profileId: profile.id };
        const managed = {
          kind: 'gettok' as const,
          accountId: '1',
          grantId: 'grant-1',
          bindingId: 'binding-1',
          keyId: '100',
          revision: 1,
          runtimeId: 'opencode' as const,
          modelId: 'fixture-model',
        };
        const first = await service.bindMember(
          { ...owner, apiKey: 'TEST-managed-first' },
          previousSaved ? undefined : 'draft-1',
          managed,
          null,
          undefined,
          profile.baseUrl
        );
        if (previousSaved) savedModel = first.managedModelRoute;
        const second = await service.bindMember(
          { ...owner, apiKey: 'TEST-managed-second' },
          'draft-1',
          { ...managed, bindingId: 'binding-2', keyId: '101', modelId: 'second-model' },
          first,
          undefined,
          profile.baseUrl
        );
        expect(Boolean(first.managedSaved)).toBe(previousSaved);
        expect(second.managedSaved).toBeUndefined();
        const state = await store.read();
        expect(state.bindings[0].draftOwner).toBe('draft-1');
        expect(state.bindings[0].draftChange?.previous?.gatewayUsageRef).toBe(
          first.gatewayUsageRef
        );
        expect(
          state.sources.find((source) => source.gatewayUsageRef === first.gatewayUsageRef)
            ?.hasActiveBinding
        ).toBe(true);
        expect(getMemberModel).toHaveBeenLastCalledWith('team', 'alice', {
          requireModel: previousSaved,
        });
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    }
  );

  it('serializes concurrent binds without creating duplicate sources', async () => {
    const { service, store } = await createService();
    const profile = await service.saveProfile({
      displayName: 'Local',
      baseUrl: 'http://127.0.0.1:8080',
    });
    await Promise.all([
      service.bindMember({
        teamName: 'team',
        memberName: 'alice',
        profileId: profile.id,
        apiKey: 'gw-key-alice',
      }),
      service.bindMember({
        teamName: 'team',
        memberName: 'alice',
        profileId: profile.id,
        apiKey: 'gw-key-alice',
      }),
    ]);
    const state = await store.read();
    expect(state.bindings).toHaveLength(1);
    expect(state.sources).toHaveLength(1);
  });

  it('conditionally unbinds only the expected draft binding, retaining a newer owner selection', async () => {
    const { service, store } = await createService();
    const profile = await service.saveProfile({
      displayName: 'Local',
      baseUrl: 'http://127.0.0.1:8080',
    });
    const owner = { teamName: 'team', memberName: 'alice', profileId: profile.id };
    const first = await service.bindMember({ ...owner, apiKey: 'gw-before' });
    const second = await service.bindMember({ ...owner, apiKey: 'gw-after' });
    for (const action of [{ discardDraft: true }, { retireSaved: true }]) {
      await expect(service.unbindMember({ ...owner, ...action })).rejects.toThrow(
        'An exact gateway binding is required'
      );
      expect((await service.listBindings('team'))[0].gatewayUsageRef).toBe(second.gatewayUsageRef);
    }
    await service.unbindMember({ ...owner, expectedBinding: first });
    expect((await service.listBindings('team'))[0].gatewayUsageRef).toBe(second.gatewayUsageRef);
    await service.unbindMember({ ...owner, expectedBinding: { ...second, boundAt: 'stale-time' } });
    expect((await store.read()).bindings).toHaveLength(1);
    await service.unbindMember({ ...owner, expectedBinding: second });
    expect((await store.read()).bindings).toHaveLength(0);
  });

  it('allows provisional managed model reselection when the saved roster uses an inherited default', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'gateway-managed-provisional-rebind-'));
    const storePath = join(dir, 'store.json');
    const apiKeys = new FakeApiKeys();
    const managedKeys = new FakeApiKeys();
    const requireModelReads: boolean[] = [];
    const drafts = {
      isMemberSaved: async () => true,
      getMemberModel: async (
        _teamName: string,
        _memberName: string,
        options?: { requireModel?: boolean }
      ) => {
        const requireModel = options?.requireModel === true;
        requireModelReads.push(requireModel);
        if (requireModel)
          throw new Error(
            'Cannot recover managed gateway binding without the persisted member model.'
          );
        return { saved: true };
      },
      hasSourceHistory: async () => false,
      configurationOperation: async (_team: string, operation: () => Promise<void>) => operation(),
    };
    const service = new GatewayProviderService({
      store: new JsonGatewayProviderStore(storePath),
      credentials: new GatewayCredentialStore(apiKeys, managedKeys),
      clock: { now: () => new Date('2026-10-19T12:00:00.000Z') },
      validateManagedBinding: async () => undefined,
      drafts,
    });
    const profile = await service.saveProfile({
      displayName: 'GetTok',
      baseUrl: 'https://gettok.example',
    });
    const request = {
      teamName: 'team',
      memberName: 'alice',
      profileId: profile.id,
    };
    const managed = (bindingId: string, keyId: string, modelId: string) => ({
      kind: 'gettok' as const,
      accountId: '1',
      grantId: 'grant-1',
      bindingId,
      keyId,
      revision: 1,
      runtimeId: 'opencode' as const,
      modelId,
    });

    const first = await service.bindMember(
      { ...request, apiKey: 'managed-key-first' },
      'renderer',
      managed('binding-first', 'key-first', 'model-first'),
      undefined,
      undefined,
      'https://gettok.example'
    );
    const second = await service.bindMember(
      { ...request, apiKey: 'managed-key-second' },
      'renderer',
      managed('binding-second', 'key-second', 'model-second'),
      { gatewayUsageRef: first.gatewayUsageRef, boundAt: first.boundAt },
      undefined,
      'https://gettok.example'
    );
    const third = await service.bindMember(
      { ...request, apiKey: 'managed-key-third' },
      'renderer',
      managed('binding-third', 'key-third', 'model-third'),
      { gatewayUsageRef: second.gatewayUsageRef, boundAt: second.boundAt },
      undefined,
      'https://gettok.example'
    );

    expect(second.managedDraftChange).toBe('replacement');
    expect(third.managedDraftChange).toBe('replacement');
    expect(requireModelReads).toEqual([false, false, false]);

    await service.unbindMember(
      {
        ...request,
        expectedBinding: { gatewayUsageRef: third.gatewayUsageRef, boundAt: third.boundAt },
        discardDraft: true,
      },
      undefined,
      undefined,
      'renderer'
    );

    expect(requireModelReads).toEqual([false, false, false, false]);
    expect(await service.listBindings('team')).toEqual([]);
  });

  it.each([false, true])(
    'preserves a live lead binding until its selected model is persisted (saved=%s)',
    async (initiallySaved) => {
      const dir = await mkdtemp(join(tmpdir(), 'gateway-new-team-launch-draft-'));
      const store = new JsonGatewayProviderStore(join(dir, 'store.json'));
      const apiKeys = new FakeApiKeys();
      const managedKeys = new FakeApiKeys();
      let saved = initiallySaved;
      let savedModel: string | undefined = initiallySaved ? 'ordinary/model' : undefined;
      const drafts = {
        isMemberSaved: async () => saved,
        getMemberModel: async (
          _teamName: string,
          _memberName: string,
          options?: { requireModel?: boolean }
        ) => {
          if (options?.requireModel && !savedModel) {
            throw new Error(
              'Cannot recover managed gateway binding without the persisted member model.'
            );
          }
          return { saved, ...(savedModel ? { model: savedModel } : {}) };
        },
        hasSourceHistory: async () => false,
        configurationOperation: async (_team: string, operation: () => Promise<void>) =>
          operation(),
      };
      const service = new GatewayProviderService({
        store,
        credentials: new GatewayCredentialStore(apiKeys, managedKeys),
        clock: { now: () => new Date('2026-10-19T12:00:00.000Z') },
        validateManagedBinding: async () => undefined,
        drafts,
      });
      const profile = await service.saveProfile({
        displayName: 'GetTok',
        baseUrl: 'https://gettok.example',
      });
      const managed = {
        kind: 'gettok' as const,
        accountId: '1',
        grantId: 'grant-new-team',
        bindingId: 'binding-new-team',
        keyId: 'key-new-team',
        revision: 1,
        runtimeId: 'opencode' as const,
        modelId: 'model-new-team',
      };
      const binding = await service.bindMember(
        {
          teamName: 'new-team',
          memberName: 'team-lead',
          profileId: profile.id,
          apiKey: 'new-team-managed-key',
        },
        'new-team-renderer',
        managed,
        null,
        undefined,
        'https://gettok.example'
      );

      expect(binding.managedDraftChange).toBe('replacement');
      expect(binding.managedModelRoute).toBeTruthy();
      const readManagedCredential = vi.spyOn(managedKeys, 'readValueById');
      for (const ordinaryModel of [managed.modelId, 'different-ordinary-model']) {
        expect(
          await service.resolveMemberConnection('new-team', 'team-lead', ordinaryModel)
        ).toBeNull();
      }
      expect(readManagedCredential).not.toHaveBeenCalled();
      expect((await store.read()).bindings[0]).toMatchObject({
        gatewayUsageRef: binding.gatewayUsageRef,
        draftOwner: 'new-team-renderer',
        draftChange: { kind: 'replacement' },
      });
      if (initiallySaved) {
        await expect(
          service.resolveMemberConnection('new-team', 'team-lead', managed.modelId, {
            managedOnly: true,
            submittedManagedRoute: 'gateway-team-lead-000000000000/model-new-team',
          })
        ).rejects.toThrow('The submitted Agent Teams AI subscription lead route changed');
      }
      const resolved = await service.resolveMemberConnection(
        'new-team',
        'team-lead',
        managed.modelId,
        { managedOnly: true, submittedManagedRoute: binding.managedModelRoute }
      );
      expect(resolved?.gatewayUsageRef).toBe(binding.gatewayUsageRef);
      expect((await service.listBindings('new-team'))[0]).toMatchObject({
        gatewayUsageRef: binding.gatewayUsageRef,
        managedDraftChange: 'replacement',
      });

      // Creation preparation has now completed and the ordinary team definition is durable.
      if (!initiallySaved) {
        await service.reconcileGatewayDraftBindings('new-team', ['team-lead']);
        expect((await service.listBindings('new-team'))[0]).toMatchObject({
          gatewayUsageRef: binding.gatewayUsageRef,
          managedDraftChange: 'replacement',
        });
      }

      saved = true;
      savedModel = binding.managedModelRoute;
      await service.reconcileGatewayDraftBindings('new-team', ['team-lead'], 'new-team-renderer');
      expect((await service.listBindings('new-team'))[0]).toMatchObject({
        gatewayUsageRef: binding.gatewayUsageRef,
        managedSaved: true,
      });
      expect((await service.listBindings('new-team'))[0]?.managedDraftChange).toBeUndefined();
      expect(
        (await service.resolveMemberConnection('new-team', 'team-lead', managed.modelId))
          ?.gatewayUsageRef
      ).toBe(binding.gatewayUsageRef);
    }
  );

  it('preserves a submitted lead detach during ordinary launch preparation until the model is saved', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'gateway-managed-lead-detach-launch-'));
    const store = new JsonGatewayProviderStore(join(dir, 'store.json'));
    const apiKeys = new FakeApiKeys();
    const managedKeys = new FakeApiKeys();
    const draftOwner = `${process.pid}-renderer-detach`;
    let savedModel: string | undefined;
    const drafts = {
      isMemberSaved: async () => true,
      getMemberModel: async () => ({ saved: true, ...(savedModel ? { model: savedModel } : {}) }),
      hasSourceHistory: async () => false,
      configurationOperation: async (_team: string, operation: () => Promise<void>) => operation(),
    };
    const service = new GatewayProviderService({
      store,
      credentials: new GatewayCredentialStore(apiKeys, managedKeys),
      clock: { now: () => new Date('2026-10-19T12:00:00.000Z') },
      validateManagedBinding: async () => undefined,
      drafts,
    });
    const profile = await service.saveProfile({
      displayName: 'GetTok',
      baseUrl: 'https://gettok.example',
    });
    const binding = await service.bindMember(
      {
        teamName: 'team',
        memberName: 'team-lead',
        profileId: profile.id,
        apiKey: 'managed-lead-key',
      },
      undefined,
      {
        kind: 'gettok',
        accountId: '1',
        grantId: 'grant-1',
        bindingId: 'binding-lead',
        keyId: 'key-lead',
        revision: 1,
        runtimeId: 'opencode',
        modelId: 'managed-model',
      },
      undefined,
      undefined,
      'https://gettok.example'
    );
    savedModel = binding.managedModelRoute;
    await service.unbindMember(
      {
        teamName: 'team',
        memberName: 'team-lead',
        expectedBinding: { gatewayUsageRef: binding.gatewayUsageRef, boundAt: binding.boundAt },
      },
      undefined,
      undefined,
      draftOwner
    );
    expect((await store.read()).bindings[0].draftChange).toMatchObject({ kind: 'detach' });

    // Another Main has no local owner registration and must respect the live PID.
    const otherMain = new GatewayProviderService({
      store,
      credentials: new GatewayCredentialStore(apiKeys, managedKeys),
      clock: { now: () => new Date('2026-10-19T12:00:00.000Z') },
      validateManagedBinding: async () => undefined,
      drafts,
    });
    expect(
      (await otherMain.resolveMemberConnection('team', 'team-lead', 'managed-model'))
        ?.gatewayUsageRef
    ).toBe(binding.gatewayUsageRef);
    expect((await store.read()).bindings[0].draftChange).toMatchObject({ kind: 'detach' });

    // An existing runtime may resolve its saved funding while this editor is open.
    expect(
      (await service.resolveMemberConnection('team', 'team-lead', 'managed-model'))?.gatewayUsageRef
    ).toBe(binding.gatewayUsageRef);
    expect((await store.read()).bindings[0].draftChange).toMatchObject({ kind: 'detach' });

    const resolved = await service.resolveMemberConnection('team', 'team-lead', 'ordinary/model', {
      managedOnly: true,
    });
    expect(resolved).toBeNull();
    expect((await store.read()).bindings[0]).toMatchObject({
      gatewayUsageRef: binding.gatewayUsageRef,
      draftOwner,
      draftChange: { kind: 'detach' },
    });
    expect((await store.read()).sources[0].hasActiveBinding).toBe(true);

    savedModel = undefined; // An explicitly saved ordinary provider default has no model override.
    await service.reconcileGatewayDraftBindings('team', ['team-lead'], draftOwner);
    expect(await service.listBindings('team')).toEqual([]);
    expect((await store.read()).sources[0].hasActiveBinding).toBe(false);
  });

  it('restores a saved managed source after replacement cancellation and commits only persisted detach', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'gateway-managed-draft-'));
    const storePath = join(dir, 'store.json');
    const apiKeys = new FakeApiKeys();
    const managedKeys = new FakeApiKeys();
    let savedModel: string | undefined;
    const requireModelReads: boolean[] = [];
    const drafts = {
      isMemberSaved: async () => true,
      getMemberModel: async (
        _teamName: string,
        _memberName: string,
        options?: { requireModel?: boolean }
      ) => {
        requireModelReads.push(options?.requireModel === true);
        return { saved: true, ...(savedModel ? { model: savedModel } : {}) };
      },
      hasSourceHistory: async () => false,
      configurationOperation: async (_team: string, operation: () => Promise<void>) => operation(),
    };
    const create = (store: JsonGatewayProviderStore) =>
      new GatewayProviderService({
        store,
        credentials: new GatewayCredentialStore(apiKeys, managedKeys),
        clock: { now: () => new Date('2026-10-19T12:00:00.000Z') },
        validateManagedBinding: async () => undefined,
        drafts,
      });
    const store = new JsonGatewayProviderStore(storePath);
    const service = create(store);
    const profile = await service.saveProfile({
      displayName: 'GetTok',
      baseUrl: 'https://gettok.example',
    });
    const request = {
      teamName: 'team',
      memberName: 'alice',
      profileId: profile.id,
      apiKey: 'managed-key-old',
    };
    const oldManaged = {
      kind: 'gettok' as const,
      accountId: '1',
      grantId: 'grant-1',
      bindingId: 'binding-old',
      keyId: 'key-old',
      revision: 1,
      runtimeId: 'opencode' as const,
      modelId: 'old-model',
    };
    const previous = await service.bindMember(
      request,
      undefined,
      oldManaged,
      undefined,
      undefined,
      'https://gettok.example'
    );
    savedModel = previous.managedModelRoute;
    const intermediateManaged = {
      ...oldManaged,
      bindingId: 'binding-intermediate',
      keyId: 'key-intermediate',
      modelId: 'intermediate-model',
    };
    const intermediate = await service.bindMember(
      { ...request, apiKey: 'managed-key-intermediate' },
      'renderer-replacement',
      intermediateManaged,
      { gatewayUsageRef: previous.gatewayUsageRef, boundAt: previous.boundAt },
      undefined,
      'https://gettok.example'
    );
    const newManaged = {
      ...oldManaged,
      bindingId: 'binding-new',
      keyId: 'key-new',
      modelId: 'new-model',
    };
    const replacement = await service.bindMember(
      { ...request, apiKey: 'managed-key-new' },
      'renderer-replacement',
      newManaged,
      { gatewayUsageRef: intermediate.gatewayUsageRef, boundAt: intermediate.boundAt },
      undefined,
      'https://gettok.example'
    );
    const finalManaged = {
      ...oldManaged,
      bindingId: 'binding-final',
      keyId: 'key-final',
      modelId: 'final-model',
    };
    const finalReplacement = await service.bindMember(
      { ...request, apiKey: 'managed-key-final' },
      'renderer-replacement',
      finalManaged,
      { gatewayUsageRef: replacement.gatewayUsageRef, boundAt: replacement.boundAt },
      undefined,
      'https://gettok.example'
    );
    expect(intermediate.managedDraftChange).toBe('replacement');
    expect(replacement.managedDraftChange).toBe('replacement');
    expect(finalReplacement.managedDraftChange).toBe('replacement');
    expect(finalReplacement.managedSaved).toBeUndefined();
    expect(
      requireModelReads.slice(0, 3),
      'a committed previous managed route keeps exact saved-model evidence through repeated draft rebinds'
    ).toEqual([true, true, true]);

    // Explicitly choosing an ordinary model while a replacement is provisional
    // stages a detach; it must not be mistaken for cancellation of that replacement.
    await service.unbindMember(
      {
        teamName: 'team',
        memberName: 'alice',
        expectedBinding: {
          gatewayUsageRef: finalReplacement.gatewayUsageRef,
          boundAt: finalReplacement.boundAt,
        },
      },
      undefined,
      undefined,
      'renderer-replacement'
    );
    expect(await service.listBindings('team', 'renderer-replacement')).toEqual([]);
    const staged = (await service.listBindings('team'))[0];
    expect(staged).toMatchObject({
      gatewayUsageRef: finalReplacement.gatewayUsageRef,
      managedDraftChange: 'detach',
    });
    expect((await store.read()).bindings[0].draftChange).toMatchObject({
      kind: 'detach',
      previous: { gatewayUsageRef: previous.gatewayUsageRef },
    });
    expect(
      (await service.resolveMemberConnection('team', 'alice', oldManaged.modelId))?.gatewayUsageRef
    ).toBe(previous.gatewayUsageRef);
    expect((await store.read()).bindings[0]).toMatchObject({
      gatewayUsageRef: finalReplacement.gatewayUsageRef,
      draftChange: { kind: 'detach', previous: { gatewayUsageRef: previous.gatewayUsageRef } },
    });

    // The separate discard path still cancels the draft and restores its original source.
    await service.unbindMember(
      {
        teamName: 'team',
        memberName: 'alice',
        expectedBinding: {
          gatewayUsageRef: finalReplacement.gatewayUsageRef,
          boundAt: finalReplacement.boundAt,
        },
        discardDraft: true,
      },
      undefined,
      undefined,
      'renderer-replacement'
    );
    const afterDiscard = (await service.listBindings('team'))[0];
    expect(afterDiscard).toMatchObject({
      gatewayUsageRef: previous.gatewayUsageRef,
      managedModelRoute: previous.managedModelRoute,
    });
    expect(afterDiscard.managedDraftChange).toBeUndefined();

    // A fresh Main instance models renderer/app restart before the edit was saved.
    const restartedStore = new JsonGatewayProviderStore(storePath);
    const restarted = create(restartedStore);
    await restarted.recoverDraftBindings();
    const restored = (await restarted.listBindings('team'))[0];
    expect(restored).toMatchObject({
      gatewayUsageRef: previous.gatewayUsageRef,
      managedModelRoute: previous.managedModelRoute,
    });
    expect((await restartedStore.read()).bindings[0].draftChange).toBeUndefined();

    // A new replacement is committed only when the saved roster contains its exact route.
    const committedCandidate = await restarted.bindMember(
      { ...request, apiKey: 'managed-key-new' },
      'renderer-commit',
      newManaged,
      { gatewayUsageRef: restored.gatewayUsageRef, boundAt: restored.boundAt },
      undefined,
      'https://gettok.example'
    );
    savedModel = committedCandidate.managedModelRoute;
    await restarted.reconcileGatewayDraftBindings('team', ['alice']);
    const committed = (await restarted.listBindings('team'))[0];
    expect(committed).toMatchObject({
      gatewayUsageRef: committedCandidate.gatewayUsageRef,
      managedModelRoute: committedCandidate.managedModelRoute,
    });
    expect(committed.managedDraftChange).toBeUndefined();

    // Detach remains invisible only to its editor and is reversible until the ordinary model is saved.
    await restarted.unbindMember(
      {
        teamName: 'team',
        memberName: 'alice',
        expectedBinding: {
          gatewayUsageRef: committed.gatewayUsageRef,
          boundAt: committed.boundAt,
        },
      },
      undefined,
      undefined,
      'renderer-detach'
    );
    expect(await restarted.listBindings('team', 'renderer-detach')).toEqual([]);
    expect((await restarted.listBindings('team'))[0].managedDraftChange).toBe('detach');
    await restarted.unbindMember(
      {
        teamName: 'team',
        memberName: 'alice',
        discardDraft: true,
        expectedBinding: {
          gatewayUsageRef: committed.gatewayUsageRef,
          boundAt: committed.boundAt,
        },
      },
      undefined,
      undefined,
      'renderer-detach'
    );
    expect((await restarted.listBindings('team'))[0].gatewayUsageRef).toBe(
      committed.gatewayUsageRef
    );

    await restarted.unbindMember(
      {
        teamName: 'team',
        memberName: 'alice',
        expectedBinding: {
          gatewayUsageRef: committed.gatewayUsageRef,
          boundAt: committed.boundAt,
        },
      },
      undefined,
      undefined,
      'renderer-detach-commit'
    );
    savedModel = 'claude-sonnet-4-5';
    await restarted.reconcileGatewayDraftBindings('team', ['alice']);
    expect(await restarted.listBindings('team')).toEqual([]);
    expect(requireModelReads.slice(0, 3)).toEqual([true, true, true]);
    expect(requireModelReads.at(-1)).toBe(false);
  });

  it('allows roster retirement only for committed managed bindings', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'gateway-retire-saved-'));
    const store = new JsonGatewayProviderStore(join(dir, 'store.json'));
    const apiKeys = new FakeApiKeys();
    const managedKeys = new FakeApiKeys();
    const drafts = {
      isMemberSaved: async () => false,
      getMemberModel: async () => ({ saved: false }),
      hasSourceHistory: async () => false,
      configurationOperation: async (_team: string, operation: () => Promise<void>) => operation(),
    };
    const service = new GatewayProviderService({
      store,
      credentials: new GatewayCredentialStore(apiKeys, managedKeys),
      clock: { now: () => new Date('2026-10-19T12:00:00.000Z') },
      validateManagedBinding: async () => undefined,
      drafts,
    });
    const profile = await service.saveProfile({
      displayName: 'GetTok',
      baseUrl: 'https://gettok.example',
    });
    const manual = await service.bindMember({
      teamName: 'manual-team',
      memberName: 'alice',
      profileId: profile.id,
      apiKey: 'manual-key',
    });
    await expect(
      service.unbindMember(
        {
          teamName: 'manual-team',
          memberName: 'alice',
          expectedBinding: {
            gatewayUsageRef: manual.gatewayUsageRef,
            boundAt: manual.boundAt,
          },
          retireSaved: true,
        },
        undefined,
        undefined,
        'renderer-manual'
      )
    ).rejects.toThrow('A committed managed binding is required');
    expect(await service.listBindings('manual-team')).toHaveLength(1);

    const managed = await service.bindMember(
      {
        teamName: 'managed-team',
        memberName: 'alice',
        profileId: profile.id,
        apiKey: 'managed-key',
      },
      undefined,
      {
        kind: 'gettok',
        accountId: '1',
        grantId: 'grant-1',
        bindingId: 'binding-1',
        keyId: 'key-1',
        revision: 1,
        runtimeId: 'opencode',
        modelId: 'model-1',
      },
      undefined,
      undefined,
      'https://gettok.example'
    );
    await service.unbindMember(
      {
        teamName: 'managed-team',
        memberName: 'alice',
        expectedBinding: {
          gatewayUsageRef: managed.gatewayUsageRef,
          boundAt: managed.boundAt,
        },
        retireSaved: true,
      },
      undefined,
      undefined,
      'renderer-managed'
    );
    expect(await service.listBindings('managed-team')).toEqual([]);
    expect(
      (await store.read()).sources.find(
        (source) => source.gatewayUsageRef === managed.gatewayUsageRef
      )
    ).toMatchObject({ hasActiveBinding: false, lastUnboundAt: '2026-10-19T12:00:00.000Z' });

    const provisional = await service.bindMember(
      {
        teamName: 'provisional-team',
        memberName: 'alice',
        profileId: profile.id,
        apiKey: 'provisional-key',
      },
      'renderer-provisional',
      {
        kind: 'gettok',
        accountId: '1',
        grantId: 'grant-1',
        bindingId: 'binding-provisional',
        keyId: 'key-provisional',
        revision: 1,
        runtimeId: 'opencode',
        modelId: 'model-provisional',
      },
      undefined,
      undefined,
      'https://gettok.example'
    );
    await expect(
      service.unbindMember(
        {
          teamName: 'provisional-team',
          memberName: 'alice',
          expectedBinding: {
            gatewayUsageRef: provisional.gatewayUsageRef,
            boundAt: provisional.boundAt,
          },
          retireSaved: true,
        },
        undefined,
        undefined,
        'renderer-provisional'
      )
    ).rejects.toThrow('A committed managed binding is required');
    expect(await service.listBindings('provisional-team')).toHaveLength(1);
  });
});
