// @vitest-environment node
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createTeamRegistryPayloadSchema } from '@agent-teams/legacy-agent-host/team-registry/contracts';
import { hostTeamSelectionKey } from '@features/agent-backend/contracts';
import { BackendRoutingError } from '@features/agent-backend/main';
import {
  createGatewayProviderFeature,
  getManagedModelRoute,
} from '@features/gateway-provider/main';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { openProjectTeamFixture } from '../../../../packages/legacy-agent-host/tests/projectTeamFixture';
import { createConfiguredTeamOperation } from '../../../features/agent-backend/main/application/HostTeamOperations';
import { createGatewaySavedModelReader } from '../../../main/services/gateway/GatewayDraftOwnershipReaders';
import { GatewayRunMetadataStore } from '../../../main/services/gateway/GatewayRunMetadataStore';
import { configuredHostGatewayMembers } from '../../../main/services/gateway/HostGatewayModelSelection';
import { createHostGatewayRuntime } from '../../../main/services/gateway/HostGatewayRuntime';
import { GatewayStorePublicationError } from '../core/application/ports';
import { retainHostTeamCreation } from '../main/application/GatewayHostCreation';
import { JsonGatewayProviderStore } from '../main/infrastructure/JsonGatewayProviderStore';

import type { GatewayProviderStorePort } from '../core/application/ports';
import type { HostTeamOperation } from '@features/agent-backend/main';
import type { ApiKeySaveRequest } from '@shared/types/extensions/apikey';

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const dispose of cleanup.splice(0)) await dispose();
});

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'TEST-host-funded-save-'));
  let host = openProjectTeamFixture(root);
  cleanup.push(async () => {
    host.close();
    await rm(root, { recursive: true, force: true });
  });
  const storePath = join(root, 'gateway.json');
  const secrets = new Map<string, string>();
  const vault = {
    async save(input: ApiKeySaveRequest) {
      const id = `TEST-key-${secrets.size}`;
      secrets.set(id, input.value);
      return {
        id,
        name: input.name,
        envVarName: input.envVarName,
        scope: input.scope,
        maskedValue: '***',
        createdAt: new Date().toISOString(),
      };
    },
    async readValueById(id: string) {
      return secrets.get(id) ?? null;
    },
    async delete(id: string) {
      secrets.delete(id);
    },
  };
  const legacy = vi.fn(async () => ({ saved: false }));
  const readOperation = vi.fn(async (operation: HostTeamOperation) => {
    if (
      operation.ownerResourceRef !== 'TEST-owner' ||
      operation.contextId !== host.contextId ||
      operation.method !== 'team.registry.create'
    )
      throw new Error('Wrong original owner.');
    const original = createTeamRegistryPayloadSchema.parse(operation.payload);
    return host.registry.lookup(operation.commandId, operation.contextId, original);
  });
  // This boundary reads the real persisted registry and Team owner's saved roster.
  const ownership = {
    async getMemberModel(
      teamName: string,
      memberName: string,
      options: { ownershipSelection?: string } = {}
    ) {
      const team = host.registry
        .list(host.contextId)
        .teams.find(
          (entry) =>
            entry.teamName === teamName &&
            hostTeamSelectionKey(entry.binding.handleId) === options.ownershipSelection
        );
      if (!team) return { saved: false };
      const roster = host.teams.get(team.teamId)!.connection.readRoster();
      const member = configuredHostGatewayMembers(roster.savedSettings!, roster.members).find(
        (entry) => entry.name === memberName
      );
      return member
        ? { saved: true, model: member.model, providerId: member.provider }
        : { saved: false };
    },
  };
  const createFeature = () =>
    createGatewayProviderFeature({
      storePath,
      apiKeys: vault,
      managedKeys: vault,
      validateManagedBinding: async () => {},
      drafts: {
        isMemberSaved: async () => false,
        getMemberModel: createGatewaySavedModelReader(ownership, legacy, readOperation),
        hasSourceHistory: async () => false,
        configurationOperation: async (_team, work) => work(),
      },
    });
  let feature = createFeature();
  const profile = await feature.saveGatewayProfile({
    displayName: 'TEST',
    baseUrl: 'https://gettok.test',
  });
  const owner = 'TEST-renderer';
  const binding = await feature.bindManagedGetTokMember(
    {
      teamName: 'sandbox',
      memberName: 'team-lead',
      profileId: profile.id,
      apiKey: 'TEST-unused-secret',
    },
    {
      kind: 'gettok',
      accountId: '1',
      grantId: 'TEST-grant',
      bindingId: 'TEST-binding',
      keyId: '1',
      revision: 1,
      runtimeId: 'opencode',
      modelId: 'TEST-model',
    },
    owner,
    null,
    undefined,
    profile.baseUrl,
    'sandbox'
  );
  const payload = createTeamRegistryPayloadSchema.parse({
    contextId: host.contextId,
    teamName: 'sandbox',
    savedSettings: { cwd: '', providerId: 'opencode', model: binding.managedModelRoute },
    members: [],
  });
  const client = {
    create: vi.fn(async (commandId: string, value: typeof payload) =>
      host.registry.create(commandId, value)
    ),
    lookup: vi.fn(async (commandId: string, value: typeof payload) =>
      host.registry.lookup(commandId, value.contextId, value)
    ),
  };
  const integration = () =>
    createHostGatewayRuntime({
      feature,
      readOperation,
      captureHost: async () => undefined,
      metadata: new GatewayRunMetadataStore(join(root, 'gateway-runs.json')),
      connector: {
        configureGatewayProvider: vi.fn(async () => {
          throw new Error('Save-only must not configure a runtime.');
        }),
      },
      configurationOperation: async (_team, work) => work(),
    }).operations;
  const create = (register: () => Promise<void> = async () => {}, value = payload) =>
    createConfiguredTeamOperation({
      client,
      ownerResourceRef: 'TEST-owner',
      commandId: 'TEST-create',
      payload: value,
      integration: integration(),
      register,
    });
  const cold = () => {
    host.close();
    host = openProjectTeamFixture(root);
    feature = createFeature();
    return feature;
  };
  const replaceFunding = (
    ownershipSelection: string,
    previous: typeof binding,
    editor = 'TEST-editor'
  ) =>
    feature.bindManagedGetTokMember(
      {
        teamName: 'sandbox',
        memberName: 'team-lead',
        profileId: profile.id,
        apiKey: 'TEST-replacement-secret',
      },
      {
        kind: 'gettok',
        accountId: '1',
        grantId: 'TEST-grant',
        bindingId: 'TEST-replacement',
        keyId: '2',
        revision: 1,
        runtimeId: 'opencode',
        modelId: 'TEST-other',
      },
      editor,
      previous,
      undefined,
      profile.baseUrl,
      ownershipSelection
    );
  return {
    root,
    storePath,
    secrets,
    legacy,
    readOperation,
    binding,
    owner,
    client,
    payload,
    create,
    cold,
    replaceFunding,
    feature: () => feature,
    host: () => host,
    state: () => new JsonGatewayProviderStore(storePath).read(),
  };
}

describe('funding across an interrupted save-only Host creation', () => {
  it('durably captures the exact receipt before create and recovers the published original after lost registration', async () => {
    const f = await fixture();
    const originalCreate = f.client.create.getMockImplementation()!;
    f.client.create.mockImplementation(async (...args) => {
      expect((await f.state()).sources[0].hostCreation).toMatchObject({
        ownerResourceRef: 'TEST-owner',
        contextId: f.payload.contextId,
        commandId: 'TEST-create',
        gatewayUsageRef: f.binding.gatewayUsageRef,
        boundAt: f.binding.boundAt,
        payloadJson: JSON.stringify(f.payload),
      });
      return originalCreate(...args);
    });
    await expect(
      f.create(async () => {
        throw new BackendRoutingError('forbidden');
      })
    ).rejects.toThrow('forbidden');
    expect(f.host().registry.lookup('TEST-create', f.payload.contextId, f.payload)?.phase).toBe(
      'published'
    );
    expect((await f.state()).sources[0].hostCreation).toBeDefined();
    f.client.create.mockImplementation(originalCreate);
    f.legacy.mockClear();
    await f.cold().recoverGatewayDraftBindings(f.owner);
    const state = await f.state();
    const published = f.host().registry.lookup('TEST-create', f.payload.contextId, f.payload)!;
    expect(state.bindings).toHaveLength(1);
    expect(state.bindings[0]).toMatchObject({
      gatewayUsageRef: f.binding.gatewayUsageRef,
      boundAt: f.binding.boundAt,
      ownershipSelection: hostTeamSelectionKey(published.record.binding.handleId),
    });
    expect(state.bindings[0].draftOwner).toBeUndefined();
    expect(state.sources[0].hostCreation).toBeUndefined();
    expect(state.sources[0].hasActiveBinding).toBe(true);
    expect(f.secrets.size).toBe(1);
    expect(f.legacy).not.toHaveBeenCalled();
    // A second cold recovery and original command replay retain the same saved team and source.
    await f.cold().recoverGatewayDraftBindings(f.owner);
    const recoveryLookups = f.client.lookup.mock.calls.length;
    await expect(f.create()).resolves.toEqual({ handleId: published.record.binding.handleId });
    expect(f.client.lookup).toHaveBeenCalledTimes(recoveryLookups);
    expect(f.host().registry.list(f.payload.contextId).teams).toHaveLength(1);
    expect((await f.state()).bindings[0].boundAt).toBe(f.binding.boundAt);
    // Later funding edits remain ordinary drafts; cancelling B restores saved A.
    const selection = hostTeamSelectionKey(published.record.binding.handleId);
    const replacement = await f.replaceFunding(selection, f.binding);
    await f.feature().unbindGatewayMember(
      {
        teamName: 'sandbox',
        memberName: 'team-lead',
        expectedBinding: replacement,
        discardDraft: true,
      },
      undefined,
      selection,
      'TEST-editor'
    );
    expect((await f.state()).bindings[0].gatewayUsageRef).toBe(f.binding.gatewayUsageRef);
    expect((await f.state()).bindings[0].boundAt).not.toBe(f.binding.boundAt);
    expect(f.secrets.size).toBe(1);
    await f.cold().recoverGatewayDraftBindings('TEST-editor');
    await expect(f.create()).resolves.toEqual({ handleId: published.record.binding.handleId });
    expect(f.client.lookup).toHaveBeenCalledTimes(recoveryLookups);
    expect(f.host().registry.list(f.payload.contextId).teams).toHaveLength(1);
  });

  it.each(['draft', 'direct', 'retained'] as const)(
    'rejects a foreign Host %s detach before the original save acknowledgement',
    async (mode) => {
      const f = await fixture();
      await f.create();
      const original = f.host().registry.lookup('TEST-create', f.payload.contextId, f.payload)!;
      const foreign = f.host().registry.create('TEST-foreign-create', {
        ...f.payload,
        teamName: 'TEST-foreign-team',
      });
      const selection = hostTeamSelectionKey(foreign.record.binding.handleId);
      expect(selection).not.toBe(hostTeamSelectionKey(original.record.binding.handleId));
      const funding =
        mode === 'retained' ? await f.replaceFunding('sandbox', f.binding, f.owner) : f.binding;
      const before = await f.state();
      const secrets = [...f.secrets];
      expect(before.bindings[0].ownershipSelection).toBe('sandbox');
      expect(before.sources.every((source) => source.ownershipSelection === 'sandbox')).toBe(true);
      expect(
        before.sources.some((source) => source.hostCreation?.commandId === 'TEST-create')
      ).toBe(true);
      await expect(
        f
          .feature()
          .unbindGatewayMember(
            { teamName: 'sandbox', memberName: 'team-lead', expectedBinding: funding },
            undefined,
            selection,
            mode === 'direct' ? undefined : f.owner
          )
      ).rejects.toThrow('original Host creation owner changed');
      expect(await f.state()).toEqual(before);
      expect([...f.secrets]).toEqual(secrets);
    }
  );

  it('holds pending detach while the original Host creation remains unpublished', async () => {
    const f = await fixture();
    f.client.create.mockRejectedValue(new BackendRoutingError('unavailable', 'unknown'));
    await expect(f.create()).rejects.toThrow('unavailable');
    const before = await f.state();
    const secrets = [...f.secrets];
    await expect(
      f
        .feature()
        .unbindGatewayMember(
          { teamName: 'sandbox', memberName: 'team-lead', expectedBinding: f.binding },
          undefined,
          'sandbox',
          f.owner
        )
    ).rejects.toThrow();
    expect(await f.state()).toEqual(before);
    expect([...f.secrets]).toEqual(secrets);
  });

  it('allows the original pending Host detach and its cancellation without losing the marker', async () => {
    const f = await fixture();
    await f.create();
    const published = f.host().registry.lookup('TEST-create', f.payload.contextId, f.payload)!;
    const selection = hostTeamSelectionKey(published.record.binding.handleId);
    const before = await f.state();
    const secrets = [...f.secrets];
    await f
      .feature()
      .unbindGatewayMember(
        { teamName: 'sandbox', memberName: 'team-lead', expectedBinding: f.binding },
        undefined,
        selection,
        f.owner
      );
    const detached = await f.state();
    expect(detached.bindings[0]).toMatchObject({
      gatewayUsageRef: f.binding.gatewayUsageRef,
      boundAt: f.binding.boundAt,
      ownershipSelection: 'sandbox',
      draftChange: { kind: 'detach' },
    });
    expect(detached.sources).toEqual(before.sources);
    expect([...f.secrets]).toEqual(secrets);
    await f.feature().unbindGatewayMember(
      {
        teamName: 'sandbox',
        memberName: 'team-lead',
        expectedBinding: f.binding,
        discardDraft: true,
      },
      undefined,
      selection,
      f.owner
    );
    const saved = await f.state();
    expect(saved.bindings[0]).toMatchObject({
      gatewayUsageRef: f.binding.gatewayUsageRef,
      ownershipSelection: selection,
    });
    expect(saved.bindings[0].draftChange).toBeUndefined();
    expect(saved.sources[0].hostCreation).toBeUndefined();
    expect([...f.secrets]).toEqual(secrets);
  });

  it.each(['marker', 'draft'] as const)(
    'does not change a pending binding after its %s changes during the original read',
    async (changed) => {
      const f = await fixture();
      await f.create();
      const published = f.host().registry.lookup('TEST-create', f.payload.contextId, f.payload)!;
      const selection = hostTeamSelectionKey(published.record.binding.handleId);
      const originalRead = f.readOperation.getMockImplementation()!;
      let intervened: Awaited<ReturnType<typeof f.state>> | undefined;
      f.readOperation.mockImplementationOnce(async (...args) => {
        const receipt = await originalRead(...args);
        await new JsonGatewayProviderStore(f.storePath).mutate((state) => {
          if (changed === 'marker')
            state.sources[0].hostCreation!.commandId = 'TEST-replaced-create';
          else state.bindings[0].draftChange = { kind: 'detach' };
        });
        intervened = await f.state();
        return receipt;
      });
      const secrets = [...f.secrets];
      await expect(
        f
          .feature()
          .unbindGatewayMember(
            { teamName: 'sandbox', memberName: 'team-lead', expectedBinding: f.binding },
            undefined,
            selection,
            f.owner
          )
      ).rejects.toThrow('pending Host funding changed');
      expect(intervened).toBeDefined();
      expect(await f.state()).toEqual(intervened);
      expect([...f.secrets]).toEqual(secrets);
    }
  );

  it('retains custody for an uncertain original with no receipt and rejects a changed creation intent', async () => {
    const f = await fixture();
    f.client.create.mockRejectedValue(new BackendRoutingError('unavailable', 'unknown'));
    await expect(f.create()).rejects.toThrow('unavailable');
    await f.cold().recoverGatewayDraftBindings(f.owner);
    expect((await f.state()).bindings).toHaveLength(1);
    expect(f.secrets.size).toBe(1);
    await expect(
      f.create(undefined, {
        ...f.payload,
        savedSettings: { ...f.payload.savedSettings, displayName: 'Changed' },
      })
    ).rejects.toThrow('another Host creation');
    expect(f.client.create).toHaveBeenCalledTimes(1);
    expect((await f.state()).sources[0].hostCreation?.payloadJson).toBe(JSON.stringify(f.payload));
  });

  it.each(['never-submitted', 'not-dispatched'] as const)(
    'cleans a genuinely cancelled %s draft',
    async (mode) => {
      const f = await fixture();
      if (mode === 'not-dispatched') {
        f.client.create.mockRejectedValue(new BackendRoutingError('unavailable'));
        await expect(f.create()).rejects.toThrow('unavailable');
        expect((await f.state()).sources[0].hostCreation).toBeUndefined();
      }
      await f.cold().recoverGatewayDraftBindings(f.owner);
      expect((await f.state()).bindings).toHaveLength(0);
      expect((await f.state()).sources).toHaveLength(0);
      expect(f.secrets.size).toBe(0);
    }
  );

  it('does not clear an earlier uncertain intent when a later replay is not dispatched', async () => {
    const f = await fixture();
    f.client.create.mockRejectedValueOnce(new BackendRoutingError('unavailable', 'unknown'));
    await expect(f.create()).rejects.toThrow('unavailable');
    f.client.create.mockRejectedValueOnce(new BackendRoutingError('unavailable'));
    await expect(f.create()).rejects.toThrow('unavailable');
    expect((await f.state()).sources[0].hostCreation).toBeDefined();
    await f.cold().recoverGatewayDraftBindings(f.owner);
    expect((await f.state()).bindings).toHaveLength(1);
    expect(f.secrets.size).toBe(1);
  });

  it('does not treat a refused follow-up lookup as proof the original create was not dispatched', async () => {
    const f = await fixture();
    const original = new BackendRoutingError('unavailable', 'unknown');
    f.client.create.mockRejectedValue(original);
    f.client.lookup.mockRejectedValueOnce(new BackendRoutingError('forbidden'));
    await expect(f.create()).rejects.toBe(original);
    expect((await f.state()).sources[0].hostCreation).toBeDefined();
    await f.cold().recoverGatewayDraftBindings(f.owner);
    expect((await f.state()).bindings).toHaveLength(1);
    expect(f.secrets.size).toBe(1);
  });

  it('does not dispatch after an unconfirmed marker write and releases only the new local marker', async () => {
    const f = await fixture();
    const store = new JsonGatewayProviderStore(f.storePath);
    let failed = false;
    const unconfirmed: GatewayProviderStorePort = {
      read: () => store.read(),
      async mutate(change, assertCurrent) {
        const result = await store.mutate(change, assertCurrent);
        if (!failed) {
          failed = true;
          throw new GatewayStorePublicationError(result, new Error('TEST durability unavailable'));
        }
        return result;
      },
    };
    vi.spyOn(f.feature(), 'retainHostTeamCreation').mockImplementation((receipts) =>
      retainHostTeamCreation(unconfirmed, receipts)
    );
    await expect(f.create()).rejects.toThrow('storage could not be confirmed');
    expect(f.client.create).not.toHaveBeenCalled();
    expect((await f.state()).sources[0].hostCreation).toBeUndefined();
    await f.cold().recoverGatewayDraftBindings(f.owner);
    expect((await f.state()).bindings).toHaveLength(0);
    expect(f.secrets.size).toBe(0);
  });

  it('preserves a published creation source during source-only cold cleanup', async () => {
    const f = await fixture();
    await expect(
      f.create(async () => {
        throw new Error('TEST lost renderer');
      })
    ).rejects.toThrow('lost renderer');
    await new JsonGatewayProviderStore(f.storePath).mutate((state) => {
      state.bindings = [];
    });
    await f.cold().recoverGatewayDraftBindings(f.owner);
    const state = await f.state();
    expect(state.sources).toHaveLength(1);
    expect(state.sources[0].draftOnly).toBeUndefined();
    expect(state.sources[0].ownershipSelection).toMatch(/^host-team:/);
    expect(f.secrets.size).toBe(1);
  });

  it('fails closed on a malformed persisted association before cleanup or a new dispatch', async () => {
    const f = await fixture();
    f.client.create.mockRejectedValueOnce(new BackendRoutingError('unavailable', 'unknown'));
    await expect(f.create()).rejects.toThrow('unavailable');
    const before = JSON.parse(await readFile(f.storePath, 'utf8'));
    expect(before.sources[0].hostCreation).toBeDefined();
    await new JsonGatewayProviderStore(f.storePath).mutate((state) => {
      state.sources[0].hostCreation!.gatewayUsageRef = 'TEST-unrelated-source';
    });
    await expect(f.cold().recoverGatewayDraftBindings(f.owner)).rejects.toThrow('does not own');
    expect(f.client.create).toHaveBeenCalledTimes(1);
    expect(f.secrets.size).toBe(1);
  });

  it('stores a shared large intent once and removes its encoding after all receipts settle', async () => {
    const f = await fixture();
    const store = new JsonGatewayProviderStore(f.storePath);
    await store.mutate(() => {});
    const initial = await store.read();
    // State without creation markers retains the existing on-disk encoding.
    expect(await readFile(f.storePath, 'utf8')).toBe(`${JSON.stringify(initial, null, 2)}\n`);
    const sources = Array.from({ length: 33 }, (_, index) => ({
      ...initial.sources[0],
      gatewayUsageRef: `TEST-source-${index}`,
      memberName: index === 0 ? 'team-lead' : `member-${index}`,
      secretStorageRef: `gettok:TEST-key-${index}`,
    }));
    const payload = createTeamRegistryPayloadSchema.parse({
      ...f.payload,
      savedSettings: {
        ...f.payload.savedSettings,
        prompt: 'p'.repeat(64 * 1024),
        description: 'd'.repeat(64 * 1024),
        model: getManagedModelRoute(sources[0]),
      },
      members: sources.slice(1).map((source) => ({
        name: source.memberName,
        memberSettings: { providerId: 'opencode', model: getManagedModelRoute(source) },
      })),
    });
    const payloadJson = JSON.stringify(payload);
    expect(Buffer.byteLength(payloadJson) * sources.length).toBeGreaterThan(4 * 1024 * 1024);
    await store.mutate((state) => {
      state.sources = sources.map((source) => ({
        ...source,
        hostCreation: {
          ownerResourceRef: 'TEST-owner',
          contextId: f.payload.contextId,
          commandId: 'TEST-large-create',
          payloadJson,
          teamName: 'sandbox',
          memberName: source.memberName,
          gatewayUsageRef: source.gatewayUsageRef,
          boundAt: f.binding.boundAt,
        },
      }));
      state.bindings = sources.map((source) => ({
        ...initial.bindings[0],
        memberName: source.memberName,
        gatewayUsageRef: source.gatewayUsageRef,
        apiKeyRef: source.secretStorageRef,
      }));
    });
    const bytes = await readFile(f.storePath, 'utf8');
    expect(Buffer.byteLength(bytes)).toBeLessThan(256 * 1024);
    expect(Object.keys(JSON.parse(bytes).hostCreationPayloads)).toHaveLength(1);
    expect(
      (await new JsonGatewayProviderStore(f.storePath).read()).sources.every(
        (source) => source.hostCreation?.payloadJson === payloadJson
      )
    ).toBe(true);
    await store.mutate((state) => {
      for (const source of state.sources) delete source.hostCreation;
    });
    expect(JSON.parse(await readFile(f.storePath, 'utf8')).hostCreationPayloads).toBeUndefined();
  });

  it.each(['missing', 'changed'] as const)(
    'retains custody if the shared payload is %s',
    async (mode) => {
      const f = await fixture();
      f.client.create.mockRejectedValueOnce(new BackendRoutingError('unavailable', 'unknown'));
      await expect(f.create()).rejects.toThrow('unavailable');
      const encoded = JSON.parse(await readFile(f.storePath, 'utf8'));
      const reference = encoded.sources[0].hostCreation.payloadRef;
      if (mode === 'missing') delete encoded.hostCreationPayloads[reference];
      else encoded.hostCreationPayloads[reference] += ' ';
      await writeFile(f.storePath, JSON.stringify(encoded));
      await expect(f.cold().recoverGatewayDraftBindings(f.owner)).rejects.toThrow(
        'payload is unavailable'
      );
      expect(f.secrets.size).toBe(1);
    }
  );
});
