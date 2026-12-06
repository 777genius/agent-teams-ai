import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { JsonGetTokConnectionStore } from '../../main/infrastructure/JsonGetTokConnectionStore';

import { deferred, fixture } from './fixtures';

const fixtures: Awaited<ReturnType<typeof fixture>>[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const f of fixtures.splice(0)) await f.close();
});

describe('GetTok receipt durability before remote mutations', () => {
  it('recovers a failed pre-exchange receipt without restarting or dispatching its code', async () => {
    const f = await fixture();
    fixtures.push(f);
    await f.connect();
    await f.controller.signIn();
    const failure = Object.assign(new Error('synthetic enrollment directory failure'), {
      code: 'EIO',
    });
    let unavailable = true;
    const open = fs.open.bind(fs);
    vi.spyOn(fs, 'open').mockImplementation(async (path, flags, mode) => {
      const handle = await open(path, flags, mode);
      if (String(path) === f.directory) {
        const sync = handle.sync.bind(handle);
        vi.spyOn(handle, 'sync').mockImplementation(async () => {
          if (unavailable) throw failure;
          await sync();
        });
      }
      return handle;
    });
    f.callbacks[0].resolve('synthetic-never-dispatched-code');
    await vi.waitFor(() => expect(f.controller.snapshot().phase).toBe('reauth_required'));
    expect(f.client.exchange).not.toHaveBeenCalled();
    unavailable = false;
    await f.controller.signIn();
    expect(f.client.begin).toHaveBeenCalledTimes(2);
    expect(f.controller.snapshot().phase).toBe('authorizing');
    expect((await f.store.read()).connections['grant-1'].refreshUnknown).toBeUndefined();
    await f.controller.cancelSignIn();
    f.callbacks[1].reject(new Error('synthetic second attempt canceled'));
    expect(f.client.exchange).not.toHaveBeenCalled();
  });

  it.each(['same-owner refresh', 'fresh-owner read'] as const)(
    'confirms visible withdrawal durability before %s can expose it',
    async (consumer) => {
      const f = await fixture();
      fixtures.push(f);
      await f.connect();
      const failure = Object.assign(new Error('synthetic directory synchronization failure'), {
        code: 'EIO',
      });
      let unavailable = true;
      let confirmed = false;
      const open = fs.open.bind(fs);
      vi.spyOn(fs, 'open').mockImplementation(async (path, flags, mode) => {
        const handle = await open(path, flags, mode);
        if (String(path) === f.directory) {
          const sync = handle.sync.bind(handle);
          vi.spyOn(handle, 'sync').mockImplementation(async () => {
            if (unavailable) throw failure;
            await sync();
            confirmed = true;
          });
        }
        return handle;
      });
      await expect(f.controller.disconnect()).rejects.toBe(failure);
      const file = join(f.directory, 'connection.json');
      expect(
        JSON.parse(await fs.readFile(file, 'utf8')).connections['grant-1'].revocationPending
      ).toBe(true);
      expect(f.client.revoke).not.toHaveBeenCalled();
      const fresh = new JsonGetTokConnectionStore(file);
      if (consumer === 'same-owner refresh')
        await expect(f.controller.refresh()).rejects.toBe(failure);
      else await expect(fresh.read()).rejects.toBe(failure);
      expect(f.client.revoke).not.toHaveBeenCalled();
      expect(f.secrets.has('grant-1')).toBe(true);

      unavailable = false;
      f.client.revoke.mockImplementationOnce(async () => {
        expect(confirmed).toBe(true);
        return { revoked: true, cleanupPending: false };
      });
      if (consumer === 'fresh-owner read') await fresh.read();
      await f.controller.refresh();
      expect((await fresh.read()).connections['grant-1'].revoked).toBe(true);
      expect(f.client.revoke).toHaveBeenCalledExactlyOnceWith('fixture-access-grant-1');
      expect(f.secrets.size).toBe(0);
    }
  );

  it('serializes actual receipt capture before a competing refresh completion', async () => {
    const f = await fixture();
    fixtures.push(f);
    await f.connect();
    await f.store.mutate((local) => {
      local.connections['grant-1'].refreshUnknown = true;
    });
    const file = join(f.directory, 'connection.json');
    const snapshot = await f.store.read();
    const captured = deferred<void>();
    const release = deferred<void>();
    const loader = f.store as unknown as { load(): ReturnType<typeof f.store.read> };
    vi.spyOn(loader, 'load')
      .mockImplementationOnce(async () => {
        captured.resolve();
        await release.promise;
        return structuredClone(snapshot);
      })
      .mockImplementation(async () => structuredClone(snapshot));
    let readReturned = false;
    const read = f.store.read().then((local) => {
      readReturned = true;
      return local;
    });
    await captured.promise;
    const rotation = f.store.mutate((local) => {
      expect(readReturned).toBe(true);
      delete local.connections['grant-1'].refreshUnknown;
      local.connections['grant-1'].revision = 2;
    });
    void rotation.catch(() => undefined);
    // Hold the captured real receipt at its existing storage boundary. Other
    // captures resolve immediately, so an overtaking writer is deterministic.
    await setImmediate();
    release.resolve();
    expect((await read).connections['grant-1'].refreshUnknown).toBe(true);
    await rotation;
    const committed = JSON.parse(await fs.readFile(file, 'utf8'));
    expect(committed.connections['grant-1']).toEqual({ accountId: '1', revision: 2 });
  });

  it.each(['file', 'directory'] as const)(
    'does not dispatch disconnect when %s synchronization fails and preserves its retry custody',
    async (stage) => {
      const f = await fixture();
      fixtures.push(f);
      await f.connect();
      const failure = Object.assign(new Error(`synthetic ${stage} synchronization failure`), {
        code: 'EIO',
      });
      const originalOpen = fs.open.bind(fs);
      const open = vi.spyOn(fs, 'open').mockImplementation(async (path, flags, mode) => {
        const handle = await originalOpen(path, flags, mode);
        const target = String(path);
        if (
          stage === 'file' ? target.startsWith(join(f.directory, '.tmp.')) : target === f.directory
        )
          vi.spyOn(handle, 'sync').mockRejectedValue(failure);
        return handle;
      });
      await expect(f.controller.disconnect()).rejects.toBe(failure);
      expect(f.client.revoke).not.toHaveBeenCalled();
      expect(f.secrets.has('grant-1')).toBe(true);
      open.mockRestore();

      f.client.revoke.mockRejectedValueOnce(new Error('synthetic offline disconnect'));
      await f.controller.disconnect();
      const recovered = new JsonGetTokConnectionStore(join(f.directory, 'connection.json'));
      const pending = await recovered.read();
      expect(pending.currentGrantId).toBeUndefined();
      expect(pending.connections['grant-1'].revocationPending).toBe(true);
      expect(f.secrets.has('grant-1')).toBe(true);
      await f.controller.refresh();
      expect((await recovered.read()).connections['grant-1'].revoked).toBe(true);
      expect(f.client.revoke).toHaveBeenCalledTimes(2);
      expect(f.secrets.size).toBe(0);
    }
  );
});
