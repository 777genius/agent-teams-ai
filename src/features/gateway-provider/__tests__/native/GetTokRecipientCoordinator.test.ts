import { join } from 'node:path';

import { withFileLock } from '@main/services/team/fileLock';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { GetTokRecipientCoordinator } from '../../main/application/GetTokRecipientCoordinator';
import { createGatewayProviderFeature } from '../../main/composition/createGatewayProviderFeature';

import { deferred, fixture, status } from './fixtures';

import type { GetTokRecipientRequest } from '../../contracts';
import type { createNativeClient, NativeRecipientResult } from '@get-tok/native-client';
import type { ApiKeyEntry } from '@shared/types/extensions/apikey';

const fixtures: Awaited<ReturnType<typeof fixture>>[] = [];
afterEach(async () => {
  for (const f of fixtures.splice(0)) await f.close();
});
const request: GetTokRecipientRequest = {
  teamName: 'alpha',
  memberName: 'team-lead',
  modelId: 'fixture-model',
  groupId: '1',
  subscriptionId: '10',
  runtimeId: 'opencode',
};
function vault() {
  const values = new Map<string, string>();
  return {
    values,
    save: vi.fn(async ({ value }: { value: string }): Promise<ApiKeyEntry> => {
      const id = String(values.size + 1);
      values.set(id, value);
      return {
        id,
        name: 'synthetic',
        envVarName: 'SYNTHETIC',
        maskedValue: '***',
        scope: 'user',
        createdAt: '2026-12-06T00:00:00Z',
      };
    }),
    readValueById: vi.fn(async (id: string) => values.get(id) ?? null),
  };
}
function savedModelDraftPort(readSavedModel: () => string | undefined) {
  return {
    isMemberSaved: async () => true,
    getMemberModel: async (
      _teamName: string,
      _memberName: string,
      options?: { requireModel?: boolean }
    ) => {
      const model = readSavedModel();
      if (options?.requireModel && !model)
        throw new Error('Exact saved model evidence is unavailable.');
      return { saved: true, ...(model ? { model } : {}) };
    },
    hasSourceHistory: async () => false,
    configurationOperation: async (_teamName: string, operation: () => Promise<void>) =>
      operation(),
  };
}

async function setup(drafts?: Parameters<typeof createGatewayProviderFeature>[0]['drafts']) {
  const f = await fixture();
  fixtures.push(f);
  await f.connect();
  const ordinary = vault(),
    managed = vault();
  const gateway = createGatewayProviderFeature({
    storePath: join(f.directory, 'gateway.json'),
    apiKeys: ordinary,
    managedKeys: managed,
    validateManagedBinding: (receipt) => f.controller.validateBinding(receipt),
    readManagedUsageDay: (receipt, day) => f.controller.readUsage(receipt, day),
    drafts,
  });
  f.client.models.mockResolvedValue({
    contractVersion: 1,
    observedAt: '2026-12-06T00:00:00Z',
    models: ['fixture-model', 'second-model'].map((id) => ({
      id,
      displayName: id,
      groupId: '1',
      subscriptionId: '10',
      runtimeId: 'opencode',
      protocol: 'openai-chat',
      endpoint: 'https://gettok.example/v1',
      available: true,
      reason: null,
    })),
  });
  const receipts = new Map<string, NativeRecipientResult>();
  const ensure = async (
    _token: string,
    bindingId: string,
    input: { modelId: string }
  ): Promise<NativeRecipientResult> => {
    if (!receipts.has(bindingId))
      receipts.set(bindingId, {
        bindingId,
        keyId: String(100 + receipts.size),
        revision: 1,
        credential: `synthetic-key-${bindingId}`,
        endpoint: 'https://gettok.example/v1',
        groupId: '1',
        subscriptionId: '10',
        modelId: input.modelId,
        runtimeId: 'opencode',
      });
    return receipts.get(bindingId)!;
  };
  f.client.ensureRecipient.mockImplementation(ensure);
  f.client.revokeRecipient.mockResolvedValue({ revoked: true, cleanupPending: false });
  const canRetireSource = vi.fn(async (_ref: string) => true);
  const coordinator = new GetTokRecipientCoordinator({
    resource: 'https://gettok.example',
    client: f.client as unknown as ReturnType<typeof createNativeClient>,
    store: f.store,
    connection: f.controller,
    gateway,
    canRetireSource,
    withLifecycleLock: <T>(work: () => Promise<T>) =>
      withFileLock(join(f.directory, 'recipient-lifecycle'), work, {
        acquireTimeoutMs: 120_000,
        retryIntervalMs: 25,
        preventLiveOwnerTakeover: true,
      }),
  });
  return { ...f, gateway, ordinary, managed, coordinator, receipts, ensure, canRetireSource };
}
describe('native recipient lifecycle through the gateway owner', () => {
  it('does not dispatch a new recipient when disconnect wins during model catalog lookup', async () => {
    const f = await setup();
    const catalog = deferred<Awaited<ReturnType<typeof f.client.models>>>();
    const entered = deferred<void>();
    f.client.models.mockImplementationOnce(() => {
      entered.resolve();
      return catalog.promise;
    });
    const pending = f.coordinator.ensure(request);
    const rejected = expect(pending).rejects.toThrow('GetTok account changed during setup.');
    await entered.promise;
    await f.controller.disconnect('1');
    catalog.resolve({
      contractVersion: 1,
      observedAt: '2026-12-06T00:00:00Z',
      models: ['fixture-model'].map((id) => ({
        id,
        displayName: id,
        groupId: '1',
        subscriptionId: '10',
        runtimeId: 'opencode' as const,
        protocol: 'openai-chat' as const,
        endpoint: 'https://gettok.example/v1',
        available: true,
        reason: null,
      })),
    });
    await rejected;
    expect(f.client.ensureRecipient).not.toHaveBeenCalled();
    expect((await f.store.read()).currentGrantId).toBeUndefined();
    expect((await f.store.read()).recipients).toEqual({});
  });

  it('never records a foreign binding revision as authority for cleanup', async () => {
    const f = await setup();
    f.client.ensureRecipient.mockImplementationOnce(async (...args) => ({
      ...(await f.ensure(args[0], args[1], args[2])),
      bindingId: 'foreign-binding',
      revision: 42,
      keyId: 'foreign-key',
    }));
    await expect(f.coordinator.ensure(request)).rejects.toThrow('incompatible participant');
    const pending = Object.values((await f.store.read()).recipients)[0];
    expect(pending).toMatchObject({ phase: 'pending', request });
    expect(pending.revision).toBeUndefined();
    expect(pending.keyId).toBeUndefined();
    expect(await f.gateway.listGatewayBindings()).toEqual([]);
    const recovered = await f.coordinator.ensure(request);
    expect(recovered.managed?.bindingId).toBe(pending.bindingId);
    expect(f.client.ensureRecipient.mock.calls[1]).toEqual(f.client.ensureRecipient.mock.calls[0]);
  });
  it('does not revive a withdrawn recipient when its remote create resolves late', async () => {
    const f = await setup();
    const entered = deferred<void>();
    const release = deferred<void>();
    f.client.ensureRecipient.mockImplementationOnce(async (...args) => {
      const value = await f.ensure(args[0], args[1], args[2]);
      entered.resolve();
      await release.promise;
      return value;
    });
    const pending = f.coordinator.ensure(request);
    const rejected = expect(pending).rejects.toThrow('setup receipt changed');
    await entered.promise;
    await f.store.mutate((stored) => {
      const recipient = Object.values(stored.recipients)[0];
      recipient.phase = 'revoked';
    });
    release.resolve();
    await rejected;
    const recipient = Object.values((await f.store.read()).recipients)[0];
    expect(recipient.phase).toBe('revoked');
    expect(recipient.revision).toBeUndefined();
    expect(await f.gateway.listGatewayBindings()).toEqual([]);
    expect(f.managed.values.size).toBe(0);
  });
  it('retains the committed receipt but rejects setup success after local withdrawal', async () => {
    const f = await setup();
    const assertCurrent = f.controller.assertCurrent.bind(f.controller);
    vi.spyOn(f.controller, 'assertCurrent')
      .mockImplementationOnce(assertCurrent)
      .mockImplementationOnce(async (grantId, generation) => {
        await assertCurrent(grantId, generation);
        // Model the durable disconnect boundary before its remote cleanup.
        await f.store.mutate(
          (stored) => {
            stored.connections[grantId].revocationPending = true;
            delete stored.currentGrantId;
          },
          { terminal: true }
        );
      });
    await expect(f.coordinator.ensure(request)).rejects.toThrow('account changed during setup');
    const local = await f.store.read();
    expect(local.currentGrantId).toBeUndefined();
    const receipt = Object.values(local.recipients)[0];
    expect(receipt.phase).toBe('bound');
    expect(receipt.gatewayUsageRef).toBeTruthy();
    expect(f.client.ensureRecipient).toHaveBeenCalledOnce();
  });
  it('rejects a profile URL edit between endpoint verification and managed bind', async () => {
    const f = await setup();
    const profile = await f.gateway.saveGatewayProfile({
      displayName: 'GetTok',
      baseUrl: 'https://gettok.example/v1',
    });
    const bind = f.gateway.bindManagedGetTokMember;
    vi.spyOn(f.gateway, 'bindManagedGetTokMember').mockImplementationOnce(async (...args) => {
      await f.gateway.saveGatewayProfile({
        id: profile.id,
        displayName: 'GetTok',
        baseUrl: 'https://untrusted.example/v1',
      });
      return bind(...args);
    });
    await expect(f.coordinator.ensure(request)).rejects.toThrow(
      'GetTok gateway endpoint changed during setup'
    );
    expect(await f.gateway.listGatewayBindings()).toEqual([]);
    expect(await f.gateway.listGatewayUsageSources()).toEqual([]);
    expect(f.managed.values.size).toBe(0);
  });

  it('serializes allocation and retirement across independent Desktop owners', async () => {
    const f = await setup();
    const otherOwner = new GetTokRecipientCoordinator({
      resource: 'https://gettok.example',
      client: f.client as unknown as ReturnType<typeof createNativeClient>,
      store: f.store,
      connection: f.controller,
      gateway: f.gateway,
      canRetireSource: f.canRetireSource,
      withLifecycleLock: <T>(work: () => Promise<T>) =>
        withFileLock(join(f.directory, 'recipient-lifecycle'), work, {
          acquireTimeoutMs: 120_000,
          retryIntervalMs: 25,
          preventLiveOwnerTakeover: true,
        }),
    });
    const entered = deferred<void>();
    const release = deferred<void>();
    f.client.ensureRecipient.mockImplementationOnce(async (...args) => {
      const result = await f.ensure(args[0], args[1], args[2]);
      entered.resolve();
      await release.promise;
      return result;
    });

    const ensuring = f.coordinator.ensure(request);
    await entered.promise;
    const retiring = otherOwner.retireUnused();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(f.client.revokeRecipient).not.toHaveBeenCalled();

    release.resolve();
    const binding = await ensuring;
    await retiring;

    expect(binding.managed?.bindingId).toBeTruthy();
    expect(f.client.ensureRecipient).toHaveBeenCalledOnce();
    expect(f.client.revokeRecipient).not.toHaveBeenCalled();
    const receipt = Object.values((await f.store.read()).recipients)[0];
    expect(receipt).toMatchObject({
      phase: 'bound',
      gatewayUsageRef: binding.gatewayUsageRef,
      bindingId: binding.managed!.bindingId,
    });
    expect(await f.gateway.listGatewayBindings()).toEqual([binding]);
  });

  it('holds new allocation for an unresolved withdrawal, not an independent participant', async () => {
    const f = await setup();
    const first = await f.coordinator.ensure(request);
    await f.gateway.unbindGatewayMember({
      teamName: request.teamName,
      memberName: request.memberName,
    });
    f.client.revokeRecipient.mockRejectedValueOnce(new Error('synthetic lost revoke response'));
    await expect(f.coordinator.retireUnused()).rejects.toThrow('lost revoke');
    await expect(f.coordinator.ensure({ ...request, modelId: 'second-model' })).rejects.toThrow(
      'Finish the pending'
    );
    expect(f.client.ensureRecipient).toHaveBeenCalledTimes(1);
    expect((await f.store.read()).recipients[first.managed!.bindingId].phase).toBe('revoking');
    await f.coordinator.ensure({ ...request, memberName: 'independent-worker' });
    await f.coordinator.retireUnused();
    const next = await f.coordinator.ensure({ ...request, modelId: 'second-model' });
    expect(next.managed?.bindingId).not.toBe(first.managed?.bindingId);
    expect(f.client.ensureRecipient).toHaveBeenCalledTimes(3);
    expect(f.client.revokeRecipient.mock.calls[0]).toEqual(f.client.revokeRecipient.mock.calls[1]);
  });

  it.each([
    { subscriptionId: '11' },
    { groupId: '2' },
    { modelId: 'foreign-model' },
    { runtimeId: 'codex' },
    { endpoint: 'https://foreign.example/v1' },
    { bindingId: 'foreign-binding' },
  ] as const)('rejects incompatible lost-create cleanup receipts: %j', async (mismatch) => {
    const f = await setup();
    f.client.ensureRecipient.mockImplementationOnce(async (...args) => {
      await f.ensure(args[0], args[1], args[2]);
      throw new Error('synthetic lost create response');
    });
    await expect(f.coordinator.ensure(request)).rejects.toThrow('lost create');
    const before = (await f.store.read()).recipients;
    f.client.ensureRecipient.mockImplementationOnce(
      async (...args) =>
        ({
          ...(await f.ensure(args[0], args[1], args[2])),
          ...mismatch,
          revision: 42,
          keyId: 'foreign-key',
        }) as NativeRecipientResult
    );
    await expect(f.coordinator.retireUnused()).rejects.toThrow('incompatible participant');
    expect((await f.store.read()).recipients).toEqual(before);
    expect(f.client.revokeRecipient).not.toHaveBeenCalled();
    await f.coordinator.retireUnused();
    expect(Object.values((await f.store.read()).recipients)[0].phase).toBe('revoked');
    expect(f.client.ensureRecipient.mock.calls[0]).toEqual(f.client.ensureRecipient.mock.calls[2]);
    expect(f.client.revokeRecipient.mock.calls[0][2].expectedRevision).toBe(1);
  });

  it('does not replay a lost create when withdrawal wins during token acquisition', async () => {
    const f = await setup();
    f.client.ensureRecipient.mockRejectedValueOnce(new Error('synthetic lost create response'));
    await expect(f.coordinator.ensure(request)).rejects.toThrow('lost create response');
    const entered = deferred<void>();
    const release = deferred<void>();
    const token = f.controller.token.bind(f.controller);
    vi.spyOn(f.controller, 'token').mockImplementationOnce(async (grantId) => {
      const credential = await token(grantId);
      entered.resolve();
      await release.promise;
      return credential;
    });
    const cleanup = f.coordinator.retireUnused();
    const rejected = expect(cleanup).rejects.toThrow('GetTok account changed during setup.');
    await entered.promise;
    f.client.revoke.mockRejectedValueOnce(new Error('synthetic withdrawal unavailable'));
    await f.controller.disconnect('1');
    release.resolve();
    await rejected;
    const local = await f.store.read();
    expect(local.currentGrantId).toBeUndefined();
    expect(local.connections['grant-1'].revocationPending).toBe(true);
    expect(Object.values(local.recipients)[0]).toMatchObject({ phase: 'pending' });
    expect(f.client.ensureRecipient).toHaveBeenCalledTimes(1);
    expect(f.client.revokeRecipient).not.toHaveBeenCalled();
  });

  it('refuses a credential for another subscription before publishing a binding or source', async () => {
    const f = await setup();
    f.client.ensureRecipient.mockImplementationOnce(async (...args) => ({
      ...(await f.ensure(args[0], args[1], args[2])),
      subscriptionId: '11',
    }));
    await expect(f.coordinator.ensure(request)).rejects.toThrow('incompatible participant');
    expect(await f.gateway.listGatewayBindings()).toEqual([]);
    expect(await f.gateway.listGatewayUsageSources()).toEqual([]);
    expect(f.managed.values.size).toBe(0);
    const pending = Object.values((await f.store.read()).recipients)[0];
    expect(pending.request.subscriptionId).toBe('10');
    const binding = await f.coordinator.ensure(request);
    expect(binding.managed?.bindingId).toBe(pending.bindingId);
    expect(f.client.ensureRecipient.mock.calls[0]).toEqual(f.client.ensureRecipient.mock.calls[1]);
  });
  it('does not restore GetTok after an ordinary selection wins during an in-flight replacement', async () => {
    const f = await setup();
    const first = await f.coordinator.ensure(request);
    const response = deferred<void>();
    f.client.ensureRecipient.mockImplementationOnce(async (...args) => {
      const issued = await f.ensure(args[0], args[1], args[2]);
      await response.promise;
      return issued;
    });
    const replacement = f.coordinator.ensure({ ...request, modelId: 'second-model' });
    const rejected = expect(replacement).rejects.toThrow('participant connection changed');
    await vi.waitFor(() => expect(f.client.ensureRecipient).toHaveBeenCalledTimes(2));
    await f.gateway.unbindGatewayMember({
      teamName: request.teamName,
      memberName: request.memberName,
      expectedBinding: { gatewayUsageRef: first.gatewayUsageRef, boundAt: first.boundAt },
    });
    response.resolve();
    await rejected;
    expect(await f.gateway.listGatewayBindings()).toEqual([]);
    await f.coordinator.retireUnused();
    expect(
      Object.values((await f.store.read()).recipients).every((item) => item.phase === 'revoked')
    ).toBe(true);
  });
  it('recovers the same durable operation after a lost create response and isolates secret storage', async () => {
    const f = await setup();
    f.client.ensureRecipient.mockImplementationOnce(async (...args) => {
      await f.ensure(args[0], args[1], args[2]);
      throw new Error('synthetic lost response');
    });
    await expect(f.coordinator.ensure(request)).rejects.toThrow('lost response');
    const pending = Object.values((await f.store.read()).recipients)[0];
    expect(pending.phase).toBe('pending');
    const binding = await f.coordinator.ensure(request);
    expect(f.client.ensureRecipient.mock.calls[0]).toEqual(f.client.ensureRecipient.mock.calls[1]);
    expect(f.receipts.size).toBe(1);
    expect(f.ordinary.values.size).toBe(0);
    expect(f.managed.values.size).toBe(1);
    expect(binding.managed?.bindingId).toBe(pending.bindingId);
    expect((await f.gateway.listGatewayUsageSources())[0].fundingSource).toBe('gettok');
    expect(JSON.stringify(binding)).not.toContain('synthetic-key');
  });
  it('replays the same idempotent operation when the already-bound model is selected again', async () => {
    const f = await setup();
    const first = await f.coordinator.ensure(request);
    const second = await f.coordinator.ensure(request);

    expect(second.gatewayUsageRef).toBe(first.gatewayUsageRef);
    expect(second.managed?.bindingId).toBe(first.managed?.bindingId);
    expect(f.client.ensureRecipient).toHaveBeenCalledTimes(2);
    expect(f.client.ensureRecipient.mock.calls[0]).toEqual(f.client.ensureRecipient.mock.calls[1]);
    expect(f.client.revokeRecipient).not.toHaveBeenCalled();
    expect((await f.store.read()).recipients[first.managed!.bindingId]).toMatchObject({
      phase: 'bound',
      revision: first.managed!.revision,
    });
  });

  it('allocates a new fingerprint on model replacement and retains old source ownership through deferred retirement', async () => {
    const f = await setup();
    const first = await f.coordinator.ensure(request);
    const next = await f.coordinator.ensure({ ...request, modelId: 'second-model' });
    expect(first.managed?.bindingId).not.toBe(next.managed?.bindingId);
    expect(first.gatewayUsageRef).not.toBe(next.gatewayUsageRef);
    expect(
      (await f.gateway.listGatewayUsageSources()).map((source) => source.fundingSource)
    ).toEqual(['gettok', 'gettok']);
    f.canRetireSource.mockResolvedValue(false);
    await f.coordinator.retireUnused();
    expect(f.client.revokeRecipient).not.toHaveBeenCalled();
    f.canRetireSource.mockResolvedValue(true);
    f.client.revokeRecipient.mockRejectedValueOnce(new Error('lost revoke ack'));
    await expect(f.coordinator.retireUnused()).rejects.toThrow('lost revoke');
    await f.coordinator.retireUnused();
    expect(f.client.revokeRecipient.mock.calls[0]).toEqual(f.client.revokeRecipient.mock.calls[1]);
    expect((await f.store.read()).recipients[first.managed!.bindingId].phase).toBe('revoked');
    expect((await f.gateway.listGatewayUsageSources()).length).toBe(2);
  });
  it('reconciles an abandoned unknown create before revoking it without binding another participant', async () => {
    const f = await setup();
    f.client.ensureRecipient.mockImplementationOnce(async (...args) => {
      await f.ensure(args[0], args[1], args[2]);
      throw new Error('lost response');
    });
    await expect(f.coordinator.ensure(request)).rejects.toThrow();
    await f.coordinator.retireUnused();
    expect(f.client.ensureRecipient.mock.calls[0]).toEqual(f.client.ensureRecipient.mock.calls[1]);
    expect(f.receipts.size).toBe(1);
    expect(await f.gateway.listGatewayBindings()).toEqual([]);
    expect(Object.values((await f.store.read()).recipients)[0].phase).toBe('revoked');
  });
  it('continues independent cleanup after a revoke failure while preserving bindings, live runs and retry identity', async () => {
    const f = await setup();
    const failed = await f.coordinator.ensure(request);
    const retired = await f.coordinator.ensure({ ...request, memberName: 'worker' });
    const bound = await f.coordinator.ensure({ ...request, memberName: 'still-bound' });
    const running = await f.coordinator.ensure({ ...request, memberName: 'still-running' });
    for (const binding of [failed, retired, running])
      await f.gateway.unbindGatewayMember({
        teamName: binding.teamName,
        memberName: binding.memberName,
        expectedBinding: { gatewayUsageRef: binding.gatewayUsageRef, boundAt: binding.boundAt },
      });
    f.canRetireSource.mockImplementation(async (ref) => ref !== running.gatewayUsageRef);
    const failure = new Error('synthetic lost revoke response');
    f.client.revokeRecipient.mockImplementation(async (_token, bindingId) => {
      if (bindingId === failed.managed!.bindingId) throw failure;
      return { revoked: true, cleanupPending: false };
    });
    await expect(f.coordinator.retireUnused()).rejects.toBe(failure);
    const local = await f.store.read();
    expect(local.recipients[failed.managed!.bindingId].phase).toBe('revoking');
    expect(local.recipients[retired.managed!.bindingId].phase).toBe('revoked');
    expect(local.recipients[bound.managed!.bindingId].phase).toBe('bound');
    expect(local.recipients[running.managed!.bindingId].phase).toBe('bound');
    expect(f.client.revokeRecipient.mock.calls.map((call) => call[1])).toEqual([
      failed.managed!.bindingId,
      retired.managed!.bindingId,
    ]);
    f.client.revokeRecipient.mockResolvedValue({ revoked: true, cleanupPending: false });
    await f.coordinator.retireUnused();
    expect(f.client.revokeRecipient.mock.calls[2]).toEqual(f.client.revokeRecipient.mock.calls[0]);
    expect((await f.store.read()).recipients[failed.managed!.bindingId].phase).toBe('revoked');
    expect(
      (await f.gateway.listGatewayUsageSources()).map((source) => source.fundingSource)
    ).toEqual(['gettok', 'gettok', 'gettok', 'gettok']);
  });
  it('does not let an old pending grant block unused recipients on the selected grant', async () => {
    const f = await setup();
    const old = await f.coordinator.ensure(request);
    await f.gateway.unbindGatewayMember({
      teamName: request.teamName,
      memberName: request.memberName,
    });
    f.controller.stop();
    f.client.revoke.mockRejectedValue(new Error('synthetic old grant unavailable'));
    await f.store.mutate((local) => {
      local.connections['grant-1'].revocationPending = true;
    });
    f.client.status.mockResolvedValue(status('2', 'grant-2'));
    await f.connect(f.token('2', 'grant-2'));
    const selected = await f.coordinator.ensure({ ...request, memberName: 'selected-worker' });
    await f.gateway.unbindGatewayMember({
      teamName: selected.teamName,
      memberName: selected.memberName,
    });
    await expect(f.coordinator.retireUnused()).rejects.toThrow('sign-in is required');
    const local = await f.store.read();
    expect(local.connections['grant-1'].revocationPending).toBe(true);
    expect(local.recipients[old.managed!.bindingId].phase).toBe('bound');
    expect(local.recipients[selected.managed!.bindingId].phase).toBe('revoked');
    expect(f.client.revokeRecipient).toHaveBeenCalledTimes(1);
    expect(f.client.revokeRecipient.mock.calls[0][1]).toBe(selected.managed!.bindingId);
    expect((await f.gateway.listGatewayUsageSources()).length).toBe(2);
  });
  it('keeps a disconnect terminal when an earlier lost-create recovery returns afterward', async () => {
    const f = await setup();
    f.client.ensureRecipient.mockImplementationOnce(async (...args) => {
      await f.ensure(args[0], args[1], args[2]);
      throw new Error('synthetic lost create response');
    });
    await expect(f.coordinator.ensure(request)).rejects.toThrow('lost create response');
    const recovered = deferred<void>();
    f.client.ensureRecipient.mockImplementationOnce(async (...args) => {
      const result = await f.ensure(args[0], args[1], args[2]);
      await recovered.promise;
      return result;
    });
    const cleanup = f.coordinator.retireUnused();
    await vi.waitFor(() => expect(f.client.ensureRecipient).toHaveBeenCalledTimes(2));
    await f.controller.disconnect('1');
    const terminal = (await f.store.read()).recipients;
    expect(Object.values(terminal)[0].phase).toBe('revoked');
    expect(f.secrets.size).toBe(0);
    recovered.resolve();
    await cleanup;
    await f.coordinator.retireUnused();
    expect((await f.store.read()).recipients).toEqual(terminal);
    expect(f.client.revokeRecipient).not.toHaveBeenCalled();
  });
  it('rolls back a first dispatch marker when publication rejects before any remote call', async () => {
    const f = await setup();
    let failed = false;
    const mutate = f.store.mutate.bind(f.store);
    vi.spyOn(f.store, 'mutate').mockImplementation(async (...args) => {
      const result = await mutate(...args);
      if (args[1]?.assertCurrent && !failed) {
        failed = true;
        throw new Error('synthetic directory sync failure after marker publication');
      }
      return result;
    });
    await expect(f.coordinator.ensure(request, undefined, () => undefined)).rejects.toThrow(
      'synthetic directory sync failure'
    );
    const retained = Object.values((await f.store.read()).recipients)[0];
    expect(retained).toMatchObject({ phase: 'pending', dispatchState: 'not_dispatched' });
    expect(f.client.ensureRecipient).not.toHaveBeenCalled();
    await f.coordinator.retireUnused();
    expect(f.client.ensureRecipient).not.toHaveBeenCalled();
    expect(f.client.revokeRecipient).not.toHaveBeenCalled();
  });

  it('preserves dispatch uncertainty when replay is cancelled after durable publication', async () => {
    const f = await setup();
    f.client.ensureRecipient.mockImplementationOnce(async (...args) => {
      await f.ensure(args[0], args[1], args[2]);
      throw new Error('synthetic lost create response');
    });
    await expect(f.coordinator.ensure(request)).rejects.toThrow('lost create response');
    const original = Object.values((await f.store.read()).recipients)[0];
    expect(original).toMatchObject({ phase: 'pending', dispatchState: 'may_have_dispatched' });

    let published = false;
    const mutate = f.store.mutate.bind(f.store);
    vi.spyOn(f.store, 'mutate').mockImplementation(async (...args) => {
      const result = await mutate(...args);
      if (args[1]?.assertCurrent) published = true;
      return result;
    });
    await expect(
      f.coordinator.ensure(request, undefined, () => {
        if (published) throw new Error('synthetic renderer navigation after replay publication');
      })
    ).rejects.toThrow('synthetic renderer navigation after replay publication');

    const retained = Object.values((await f.store.read()).recipients)[0];
    expect(retained).toMatchObject({
      phase: 'pending',
      dispatchState: 'may_have_dispatched',
      operationId: original.operationId,
    });
    expect(f.client.ensureRecipient).toHaveBeenCalledOnce();

    await f.coordinator.retireUnused();
    expect(f.client.ensureRecipient).toHaveBeenCalledTimes(2);
    expect(f.client.ensureRecipient.mock.calls[0]).toEqual(f.client.ensureRecipient.mock.calls[1]);
    expect(f.client.revokeRecipient).toHaveBeenCalledOnce();
    expect(Object.values((await f.store.read()).recipients)[0].phase).toBe('revoked');
  });

  it('does not overwrite a changed operation while resolving an old lost create response', async () => {
    const f = await setup();
    f.client.ensureRecipient.mockImplementationOnce(async (...args) => {
      await f.ensure(args[0], args[1], args[2]);
      throw new Error('synthetic lost create response');
    });
    await expect(f.coordinator.ensure(request)).rejects.toThrow('lost create response');
    const recovered = deferred<void>();
    f.client.ensureRecipient.mockImplementationOnce(async (...args) => {
      const result = await f.ensure(args[0], args[1], args[2]);
      await recovered.promise;
      return result;
    });
    const cleanup = f.coordinator.retireUnused();
    await vi.waitFor(() => expect(f.client.ensureRecipient).toHaveBeenCalledTimes(2));
    await f.store.mutate((local) => {
      Object.values(local.recipients)[0].operationId = 'replacement-operation';
    });
    const replacement = (await f.store.read()).recipients;
    recovered.resolve();
    await cleanup;
    expect((await f.store.read()).recipients).toEqual(replacement);
    expect(f.client.revokeRecipient).not.toHaveBeenCalled();
  });
  it('keeps the previous GetTok source active through provisional replacement and crash recovery', async () => {
    const saved: { model: string | undefined } = { model: undefined };
    const drafts = savedModelDraftPort(() => saved.model);
    const f = await setup(drafts);
    f.canRetireSource.mockImplementation(async (ref) => {
      const source = (await f.gateway.listGatewayUsageSources()).find(
        (candidate) => candidate.gatewayUsageRef === ref
      );
      return !source || (!source.hasActiveBinding && !source.hasRuntimeArtifact);
    });

    const original = await f.coordinator.ensure(request);
    saved.model = original.managedModelRoute;
    const replacement = await f.coordinator.ensure(
      { ...request, modelId: 'second-model' },
      '2147483647-renderer-replacement'
    );
    expect(replacement.managedDraftChange).toBe('replacement');
    const originalSource = (await f.gateway.listGatewayUsageSources()).find(
      (source) => source.gatewayUsageRef === original.gatewayUsageRef
    );
    expect(originalSource).toMatchObject({ hasActiveBinding: true });
    expect(originalSource?.lastUnboundAt).toBeUndefined();

    // The retirement worker must not revoke A while B is still provisional.
    await f.coordinator.retireUnused();
    expect(f.client.revokeRecipient).not.toHaveBeenCalled();

    // A fresh Main owner models a crash/reopen and reconciles the saved route A.
    const reopenedGateway = createGatewayProviderFeature({
      storePath: join(f.directory, 'gateway.json'),
      apiKeys: f.ordinary,
      managedKeys: f.managed,
      validateManagedBinding: (receipt) => f.controller.validateBinding(receipt),
      readManagedUsageDay: (receipt, day) => f.controller.readUsage(receipt, day),
      drafts,
    });
    await reopenedGateway.recoverGatewayDraftBindings();
    const restored = await reopenedGateway.listGatewayBindings('alpha');
    expect(restored).toHaveLength(1);
    expect(restored[0]).toMatchObject({
      gatewayUsageRef: original.gatewayUsageRef,
      managedModelRoute: original.managedModelRoute,
    });

    // Only the abandoned provisional recipient B may now be revoked.
    await f.coordinator.retireUnused();
    expect(f.client.revokeRecipient.mock.calls.map((call) => call[1])).toEqual([
      replacement.managed!.bindingId,
    ]);
    const retained = (await f.gateway.listGatewayUsageSources()).find(
      (source) => source.gatewayUsageRef === original.gatewayUsageRef
    );
    expect(retained).toMatchObject({ hasActiveBinding: true });
  });

  it('retires the previous GetTok source exactly once after the replacement is committed', async () => {
    let savedModel: string | undefined;
    const drafts = savedModelDraftPort(() => savedModel);
    const f = await setup(drafts);
    f.canRetireSource.mockImplementation(async (ref) => {
      const source = (await f.gateway.listGatewayUsageSources()).find(
        (candidate) => candidate.gatewayUsageRef === ref
      );
      return !source || (!source.hasActiveBinding && !source.hasRuntimeArtifact);
    });

    const original = await f.coordinator.ensure(request);
    savedModel = original.managedModelRoute;
    const replacement = await f.coordinator.ensure(
      { ...request, modelId: 'second-model' },
      'renderer-commit'
    );
    savedModel = replacement.managedModelRoute;
    await f.gateway.reconcileGatewayDraftBindings('alpha', ['team-lead'], 'renderer-commit');

    const previousSource = (await f.gateway.listGatewayUsageSources()).find(
      (source) => source.gatewayUsageRef === original.gatewayUsageRef
    );
    expect(previousSource).toMatchObject({ hasActiveBinding: false });
    await f.coordinator.retireUnused();
    expect(f.client.revokeRecipient.mock.calls.map((call) => call[1])).toEqual([
      original.managed!.bindingId,
    ]);
    await f.coordinator.retireUnused();
    expect(f.client.revokeRecipient).toHaveBeenCalledTimes(1);
  });

  it('preserves a possibly-dispatched receipt when renderer cancellation wins during replay publication', async () => {
    const f = await setup();
    const receipt = {
      bindingId: 'possibly-dispatched',
      operationId: 'possibly-dispatched-operation',
      expectedRevision: 0,
      accountId: '1',
      grantId: 'grant-1',
      request: { ...request },
      phase: 'pending' as const,
      dispatchState: 'may_have_dispatched' as const,
    };
    await f.store.mutate((state) => {
      state.recipients[receipt.bindingId] = receipt;
    });

    let checks = 0;
    const assertCurrent = () => {
      checks += 1;
      // The sixth check is the store's beforeCommitSync fence. The next check
      // models renderer closure immediately after the durable replay publication.
      if (checks === 7) throw new Error('synthetic renderer closed after publication');
    };
    await expect(f.coordinator.ensure(request, undefined, assertCurrent)).rejects.toThrow(
      'synthetic renderer closed after publication'
    );
    expect(checks).toBe(7);
    const retained = (await f.store.read()).recipients[receipt.bindingId];
    expect(retained).toMatchObject({
      phase: 'pending',
      dispatchState: 'may_have_dispatched',
    });
    expect(retained.revision).toBeUndefined();

    // Retirement must replay the same idempotent remote allocation, then revoke
    // it; deleting the receipt here would orphan an allocation that may exist.
    await f.coordinator.retireUnused();
    expect(f.client.ensureRecipient).toHaveBeenCalledOnce();
    expect(f.client.ensureRecipient.mock.calls[0]?.[1]).toBe(receipt.bindingId);
    expect(f.receipts.size).toBe(1);
    expect(f.client.revokeRecipient).toHaveBeenCalledOnce();
    expect(f.client.revokeRecipient.mock.calls[0]?.[1]).toBe(receipt.bindingId);
    expect((await f.store.read()).recipients[receipt.bindingId].phase).toBe('revoked');
  });

  it.each([false, true])(
    'retires a durably admitted receipt known never to have been dispatched without replay (grant changed: %s)',
    async (changeGrant) => {
      const f = await setup();
      const neverDispatched = {
        bindingId: 'never-dispatched',
        operationId: 'never-dispatched-operation',
        expectedRevision: 0,
        accountId: '1',
        grantId: 'grant-1',
        request: { ...request, memberName: 'never-dispatched-member' },
        phase: 'pending' as const,
        dispatchState: 'not_dispatched' as const,
      };
      await f.store.mutate((state) => {
        state.recipients[neverDispatched.bindingId] = neverDispatched;
      });
      if (changeGrant) {
        f.controller.stop();
        f.client.status.mockResolvedValue(status('2', 'grant-2'));
        await f.connect(f.token('2', 'grant-2'));
      }
      const token = vi.spyOn(f.controller, 'token');

      await f.coordinator.retireUnused();

      expect(token).not.toHaveBeenCalled();
      expect(f.client.ensureRecipient).not.toHaveBeenCalled();
      expect(f.client.revokeRecipient).not.toHaveBeenCalled();
      expect((await f.store.read()).recipients[neverDispatched.bindingId]).toBeUndefined();
    }
  );
});
