import { join } from 'node:path';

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
async function setup() {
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
  });
  return { ...f, gateway, ordinary, managed, coordinator, receipts, ensure, canRetireSource };
}
describe('native recipient lifecycle through the gateway owner', () => {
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
    await f.controller.disconnect();
    const terminal = (await f.store.read()).recipients;
    expect(Object.values(terminal)[0].phase).toBe('revoked');
    expect(f.secrets.size).toBe(0);
    recovered.resolve();
    await cleanup;
    await f.coordinator.retireUnused();
    expect((await f.store.read()).recipients).toEqual(terminal);
    expect(f.client.revokeRecipient).not.toHaveBeenCalled();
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
});
