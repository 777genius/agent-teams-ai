import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { GatewayCredentialStore } from '../main/adapters/output/GatewayCredentialStore';
import { GatewayProviderService } from '../main/application/GatewayProviderService';
import { JsonGatewayProviderStore } from '../main/infrastructure/JsonGatewayProviderStore';

const directories: string[] = [];
afterEach(async () => {
  for (const path of directories.splice(0)) await rm(path, { recursive: true, force: true });
});

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'gateway-original-roster-'));
  directories.push(directory);
  const path = join(directory, 'store.json');
  const values = new Map<string, string>();
  const credentials = new GatewayCredentialStore({
    async save(input: { value: string }) {
      const id = `TEST-key-${values.size}`;
      values.set(id, input.value);
      return {
        id,
        name: id,
        envVarName: 'TEST_KEY',
        maskedValue: '***',
        scope: 'user' as const,
        createdAt: '',
      };
    },
    async readValueById(id: string) {
      return values.get(id) ?? null;
    },
    async delete(id: string) {
      values.delete(id);
    },
  });
  const isMemberSaved = vi.fn(async (_team: string, _member: string, selection?: string) => {
    if (selection === undefined) throw new Error('Legacy/Host roster ownership is ambiguous');
    return selection.startsWith('host-team:');
  });
  const failure = vi.fn();
  const restart = () => {
    const store = new JsonGatewayProviderStore(path);
    const service = new GatewayProviderService({
      store,
      credentials,
      clock: { now: () => new Date('2026-12-09T12:00:00Z') },
      drafts: {
        isMemberSaved,
        hasSourceHistory: async () => false,
        onRecoveryFailure: failure,
        configurationOperation: async (_team, operation) => operation(),
      },
    });
    return { store, service };
  };
  const first = restart();
  const profile = await first.service.saveProfile({
    displayName: 'TEST-profile',
    baseUrl: 'https://gateway.example',
  });
  await first.service.bindMember(
    { teamName: 'alpha', memberName: 'alice', profileId: profile.id, apiKey: 'TEST-key' },
    'TEST-original-draft',
    undefined,
    undefined,
    undefined,
    undefined,
    'alpha'
  );
  isMemberSaved.mockClear();
  return { ...first, restart, values, isMemberSaved, failure };
}

describe('Gateway draft original roster provenance', () => {
  it.each([false, true])(
    'recovers the original legacy receipt despite a colliding Host team (orphan=%s)',
    async (orphan) => {
      const f = await fixture();
      if (orphan)
        await f.store.mutate((state) => {
          state.bindings = [];
        });
      const cold = f.restart();
      const before = await cold.store.read();
      expect(before.sources[0].ownershipSelection).toBe('alpha');
      if (!orphan) expect(before.bindings[0].ownershipSelection).toBe('alpha');
      await cold.service.recoverDraftBindings('TEST-original-draft');
      expect(f.isMemberSaved).toHaveBeenCalledWith('alpha', 'alice', 'alpha');
      expect(f.isMemberSaved.mock.calls.every((call) => call[2] === 'alpha')).toBe(true);
      expect((await cold.store.read()).bindings).toEqual([]);
      expect((await cold.store.read()).sources).toEqual([]);
      expect(f.values.size).toBe(0);
      expect(f.failure).not.toHaveBeenCalled();
    }
  );

  it('keeps older ambiguous receipts and custody pending instead of choosing the colliding Host', async () => {
    const f = await fixture();
    await f.store.mutate((state) => {
      delete state.bindings[0].ownershipSelection;
      delete state.sources[0].ownershipSelection;
    });
    const cold = f.restart();
    const before = await cold.store.read();
    await cold.service.recoverDraftBindings('TEST-original-draft');
    expect(f.isMemberSaved).toHaveBeenCalledWith('alpha', 'alice', undefined);
    expect(await cold.store.read()).toEqual(before);
    expect(f.values.size).toBe(1);
    expect(f.failure).toHaveBeenCalledWith('alpha');
  });
});
