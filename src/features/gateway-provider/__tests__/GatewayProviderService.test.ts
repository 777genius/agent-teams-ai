import { mkdtemp, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { describe, expect, it, vi } from 'vitest';

import { GatewayCredentialStore } from '../main/adapters/output/GatewayCredentialStore';
import { GatewayProviderService } from '../main/application/GatewayProviderService';
import { JsonGatewayProviderStore } from '../main/infrastructure/JsonGatewayProviderStore';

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
    'keeps a replacement provisional unless the previous managed route was saved (%s)',
    async (previousSaved) => {
      const dir = await mkdtemp(join(tmpdir(), 'gateway-managed-replacement-'));
      try {
        const store = new JsonGatewayProviderStore(join(dir, 'store.json'));
        const isManagedModelSaved = vi
          .fn()
          .mockResolvedValueOnce(previousSaved)
          .mockResolvedValue(false);
        const service = new GatewayProviderService({
          store,
          credentials: new GatewayCredentialStore(new FakeApiKeys(), new FakeApiKeys()),
          clock: { now: () => new Date('2026-10-19T12:00:00.000Z') },
          validateManagedBinding: async () => undefined,
          drafts: {
            isMemberSaved: async () => true,
            isManagedModelSaved,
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
          'draft-1',
          managed,
          null,
          undefined,
          profile.baseUrl
        );
        const second = await service.bindMember(
          { ...owner, apiKey: 'TEST-managed-second' },
          'draft-1',
          { ...managed, bindingId: 'binding-2', keyId: '101', modelId: 'second-model' },
          first,
          undefined,
          profile.baseUrl
        );
        expect(Boolean(first.managedSaved)).toBe(previousSaved);
        expect(Boolean(second.managedSaved)).toBe(previousSaved);
        expect((await store.read()).bindings[0].draftOwner).toBe(
          previousSaved ? undefined : 'draft-1'
        );
        expect(isManagedModelSaved).toHaveBeenCalledTimes(previousSaved ? 1 : 2);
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
  await service.unbindMember({ ...owner, expectedBinding: first });
  expect((await service.listBindings('team'))[0].gatewayUsageRef).toBe(second.gatewayUsageRef);
  await service.unbindMember({ ...owner, expectedBinding: { ...second, boundAt: 'stale-time' } });
  expect((await store.read()).bindings).toHaveLength(1);
  await service.unbindMember({ ...owner, expectedBinding: second });
  expect((await store.read()).bindings).toHaveLength(0);
});
