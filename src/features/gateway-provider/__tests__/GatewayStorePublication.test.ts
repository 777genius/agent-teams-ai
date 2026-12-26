import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { GatewayStorePublicationError } from '../core/application/ports';
import { GatewayCredentialStore } from '../main/adapters/output/GatewayCredentialStore';
import { GatewayProviderService } from '../main/application/GatewayProviderService';
import { JsonGatewayProviderStore } from '../main/infrastructure/JsonGatewayProviderStore';

const faults = vi.hoisted(() => ({
  mode: 'none' as 'none' | 'transient' | 'persistent' | 'before-rename',
  published: false,
}));
vi.mock('@main/utils/atomicWrite', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@main/utils/atomicWrite')>();
  return {
    ...actual,
    atomicWriteAsync: async (...args: Parameters<typeof actual.atomicWriteAsync>) => {
      if (faults.mode === 'before-rename')
        throw Object.assign(new Error('before rename EIO'), { code: 'EIO' });
      await actual.atomicWriteAsync(...args);
      if (faults.mode !== 'none') {
        faults.published = true;
        throw Object.assign(new Error('directory fsync after rename EIO'), { code: 'EIO' });
      }
    },
    syncDirectoryDurably: async (...args: Parameters<typeof actual.syncDirectoryDurably>) => {
      if (faults.published && faults.mode === 'persistent')
        throw Object.assign(new Error('confirmation EIO'), { code: 'EIO' });
      return actual.syncDirectoryDurably(...args);
    },
  };
});

const directories: string[] = [];
beforeEach(() => {
  faults.mode = 'none';
  faults.published = false;
});
afterEach(async () => {
  faults.mode = 'none';
  for (const directory of directories.splice(0))
    await rm(directory, { recursive: true, force: true });
});

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'gateway-publication-'));
  directories.push(directory);
  const path = join(directory, 'store.json');
  const store = new JsonGatewayProviderStore(path);
  const values = new Map<string, string>();
  let sequence = 0;
  const credentials = new GatewayCredentialStore({
    async save(input: { value: string }) {
      const id = `TEST-key-${++sequence}`;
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
  const retire = vi.fn();
  const notifications: Promise<void>[] = [];
  const changed = vi.fn(() => {
    // The real runtime likewise reads the strict Gateway inventory before retiring artifacts.
    notifications.push(
      store
        .read()
        .then(() => {
          retire();
        })
        .catch(() => undefined)
    );
  });
  const service = new GatewayProviderService({
    store,
    credentials,
    clock: { now: () => new Date('2026-12-09T12:00:00Z') },
    onBindingsChanged: changed,
  });
  const profile = await service.saveProfile({
    displayName: 'TEST',
    baseUrl: 'https://gateway.example',
  });
  const bind = (apiKey: string) =>
    service.bindMember({ teamName: 'alpha', memberName: 'alice', profileId: profile.id, apiKey });
  const old = await bind('TEST-old-funding');
  await Promise.all(notifications.splice(0));
  retire.mockClear();
  changed.mockClear();
  return { store, service, values, path, bind, old, retire, changed, notifications };
}

describe('Gateway publication durability', () => {
  it('confirms exact visible replacement bytes after a transient post-rename failure', async () => {
    const f = await fixture();
    faults.mode = 'transient';
    const next = await f.bind('TEST-new-funding');
    await Promise.all(f.notifications);
    expect(next.gatewayUsageRef).not.toBe(f.old.gatewayUsageRef);
    expect((await new JsonGatewayProviderStore(f.path).read()).bindings[0].gatewayUsageRef).toBe(
      next.gatewayUsageRef
    );
    expect(f.changed).toHaveBeenCalledOnce();
    expect(f.retire).toHaveBeenCalledOnce();
    expect(f.values.size).toBe(2);
  });

  it('reports uncertain visible replacement, retains both credentials, and holds retirement until confirmation', async () => {
    const f = await fixture();
    faults.mode = 'persistent';
    await expect(f.bind('TEST-new-funding')).rejects.toBeInstanceOf(GatewayStorePublicationError);
    await Promise.all(f.notifications);
    expect(f.changed).toHaveBeenCalledOnce();
    expect(f.retire).not.toHaveBeenCalled();
    expect(f.values.size).toBe(2);
    await expect(new JsonGatewayProviderStore(f.path).read()).rejects.toThrow('confirmation EIO');
    const visible = JSON.parse(await readFile(f.path, 'utf8')) as {
      bindings: { gatewayUsageRef: string }[];
    };
    expect(visible.bindings[0].gatewayUsageRef).not.toBe(f.old.gatewayUsageRef);
    faults.mode = 'none';
    expect((await new JsonGatewayProviderStore(f.path).read()).bindings[0].gatewayUsageRef).toBe(
      visible.bindings[0].gatewayUsageRef
    );
    f.changed();
    await Promise.all(f.notifications);
    expect(f.retire).toHaveBeenCalledOnce();
  });

  it('does not acknowledge a failed no-op write from identical prior bytes', async () => {
    const f = await fixture();
    const before = await readFile(f.path, 'utf8');
    faults.mode = 'before-rename';
    const change = vi.fn(() => 'TEST-result');
    await expect(f.store.mutate(change)).rejects.toThrow('before rename EIO');
    expect(change).toHaveBeenCalledOnce();
    expect(await readFile(f.path, 'utf8')).toBe(before);
  });
});
