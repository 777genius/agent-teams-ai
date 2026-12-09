import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { ApiKeyService } from '@main/services/extensions/apikeys/ApiKeyService';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { githubCredentialStore } from '../../../src/features/pr-monitor/main/infrastructure/githubCredentialStore';

const storage = vi.hoisted(() => ({
  available: true,
  fail: false,
  writeFail: false,
  rejectContent: null as ((contents: string) => boolean) | null,
  beforeWrite: null as (() => Promise<void>) | null,
  afterWrite: null as (() => Promise<void>) | null,
  publications: 0,
}));
vi.mock('@main/utils/atomicWrite', async (importOriginal) => {
  const original = await importOriginal<typeof import('@main/utils/atomicWrite')>();
  return {
    ...original,
    atomicWriteAsync: async (...args: Parameters<typeof original.atomicWriteAsync>) => {
      if (storage.writeFail || storage.rejectContent?.(args[1].toString()))
        throw new Error('TEST_ATOMIC_WRITE_FAILED');
      const before = storage.beforeWrite;
      storage.beforeWrite = null;
      await before?.();
      await original.atomicWriteAsync(...args);
      storage.publications++;
      const after = storage.afterWrite;
      storage.afterWrite = null;
      await after?.();
    },
  };
});
vi.mock('electron', () => ({
  safeStorage: {
    isEncryptionAvailable: () => storage.available,
    getSelectedStorageBackend: () => (storage.available ? 'gnome_libsecret' : 'basic_text'),
    encryptString: (value: string) => {
      if (storage.fail) throw new Error('TEST_KEYCHAIN_FAILURE');
      return Buffer.from(value.split('').reverse().join(''));
    },
    decryptString: (value: Buffer) => value.toString().split('').reverse().join(''),
  },
}));
beforeEach(() => {
  storage.available = true;
  storage.fail = false;
  storage.writeFail = false;
  storage.rejectContent = null;
  storage.beforeWrite = null;
  storage.afterWrite = null;
  storage.publications = 0;
});
const owned: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(owned.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

function holdNextWrite(stage: 'beforeWrite' | 'afterWrite') {
  let entered!: () => void;
  let release!: () => void;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  storage[stage] = async () => {
    entered();
    await held;
  };
  return { started, release };
}

describe('isolated GitHub credential custody', () => {
  it('encrypts access and refresh tokens, isolates generic IPC, and removes them on sign out', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pr-monitor-vault-TEST-'));
    owned.push(root);
    const generic = new ApiKeyService(path.join(root, 'generic'));
    const vault = new ApiKeyService(path.join(root, 'pr-monitor-credentials'), {
      requireSecureBackend: true,
    });
    const store = githubCredentialStore(vault);
    const credential = {
      accessToken: 'TEST_ACCESS_PRIVATE',
      refreshToken: 'TEST_REFRESH_PRIVATE',
      clientId: 'TEST_CLIENT',
      accountId: '123',
      expiresAt: Date.now() + 28800000,
    };
    await store.save(credential);
    expect(await store.read()).toEqual(credential);
    expect(await generic.lookup(['PR_MONITOR_GITHUB_DEVICE_LOGIN'])).toEqual([]);
    expect(await generic.list()).toEqual([]);
    const file = path.join(root, 'pr-monitor-credentials', 'api-keys.json');
    const content = await fs.readFile(file, 'utf8');
    expect(content).not.toContain(credential.accessToken);
    expect(content).not.toContain(credential.refreshToken);
    if (process.platform !== 'win32') expect((await fs.stat(file)).mode & 0o077).toBe(0);
    await store.clear();
    expect(await store.read()).toBeNull();
    expect(JSON.parse(await fs.readFile(file, 'utf8'))).toEqual([]);
  });
  it('refuses missing or failed keychain encryption without insecure fallback', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pr-monitor-vault-fail-TEST-'));
    owned.push(root);
    const vault = new ApiKeyService(root, { requireSecureBackend: true });
    const request = {
      name: 'TEST',
      envVarName: 'TEST',
      value: 'TEST_PRIVATE',
      scope: 'user' as const,
    };
    storage.available = false;
    await expect(vault.save(request)).rejects.toThrow('unavailable');
    storage.available = true;
    storage.fail = true;
    await expect(vault.save(request)).rejects.toThrow('failed');
    await expect(fs.readFile(path.join(root, 'api-keys.json'))).rejects.toThrow();
    storage.fail = false;
    const saved = await vault.save(request);
    storage.available = false;
    await expect(vault.readValueById(saved.id)).rejects.toThrow('unavailable');
  });
  it('replaces one authoritative record atomically and preserves it when a write fails', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pr-monitor-vault-replace-TEST-'));
    owned.push(root);
    const vault = new ApiKeyService(root, { requireSecureBackend: true });
    const store = githubCredentialStore(vault);
    const previous = { accessToken: 'TEST_OLD', clientId: 'TEST_CLIENT', accountId: '123' };
    await store.save(previous);
    const [{ id }] = await vault.list();
    storage.writeFail = true;
    await expect(
      store.save({ ...previous, accessToken: 'TEST_FAILED', accountId: '456' })
    ).rejects.toThrow('TEST_ATOMIC_WRITE_FAILED');
    expect(await store.read()).toEqual(previous);
    expect(
      await githubCredentialStore(new ApiKeyService(root, { requireSecureBackend: true })).read()
    ).toEqual(previous);
    storage.writeFail = false;
    const next = { ...previous, accessToken: 'TEST_RETRIED', accountId: '789' };
    const removal = vi
      .spyOn(vault, 'delete')
      .mockRejectedValue(new Error('TEST_OLD_DELETE_FAILED'));
    await store.save(next);
    expect(removal).not.toHaveBeenCalled();
    expect(await vault.list()).toMatchObject([{ id }]);
    expect(
      await githubCredentialStore(new ApiKeyService(root, { requireSecureBackend: true })).read()
    ).toEqual(next);
    expect(JSON.parse(await fs.readFile(path.join(root, 'api-keys.json'), 'utf8'))).toHaveLength(1);
  });
  it('keeps ambiguous legacy credentials unreadable when their atomic replacement fails', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pr-monitor-vault-duplicate-TEST-'));
    owned.push(root);
    const vault = new ApiKeyService(root, { requireSecureBackend: true });
    const credential = { accessToken: 'TEST_OLD', clientId: 'TEST_CLIENT', accountId: '123' };
    const entry = {
      name: 'TEST',
      envVarName: 'PR_MONITOR_GITHUB_DEVICE_LOGIN',
      scope: 'user' as const,
      value: JSON.stringify(credential),
    };
    await vault.save(entry);
    await vault.save({ ...entry, value: JSON.stringify({ ...credential, accountId: '456' }) });
    const store = githubCredentialStore(vault);
    await expect(store.read()).rejects.toThrow('ambiguous');
    // A legacy delete of the duplicate would succeed; fail only the replacement write.
    storage.rejectContent = (contents) => contents.includes('GitHub for Pull Requests');
    const next = { ...credential, accountId: '789' };
    await expect(store.save(next)).rejects.toThrow('TEST_ATOMIC_WRITE_FAILED');
    await expect(store.read()).rejects.toThrow('ambiguous');
    await expect(
      githubCredentialStore(new ApiKeyService(root, { requireSecureBackend: true })).read()
    ).rejects.toThrow('ambiguous');
    expect(await vault.list()).toHaveLength(2);
    storage.rejectContent = null;
    await store.save(next);
    expect(await vault.list()).toHaveLength(1);
    expect(
      await githubCredentialStore(new ApiKeyService(root, { requireSecureBackend: true })).read()
    ).toEqual(next);
  });
  it('fulfills a committed replacement when later cancellation cannot be rolled back', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pr-monitor-vault-cancel-TEST-'));
    owned.push(root);
    const vault = new ApiKeyService(root, { requireSecureBackend: true });
    const store = githubCredentialStore(vault);
    const previous = { accessToken: 'TEST_OLD', clientId: 'TEST_CLIENT', accountId: '123' };
    await store.save(previous);
    const [{ id }] = await vault.list();
    storage.publications = 0;
    const abort = new AbortController();
    const held = holdNextWrite('afterWrite');
    const next = { ...previous, accountId: '456' };
    const pending = store.save(next, abort.signal);
    await held.started;
    abort.abort();
    // No compensating disk write is needed after a completed commit.
    storage.writeFail = true;
    held.release();
    await expect(pending).resolves.toBeUndefined();
    expect(storage.publications).toBe(1);
    expect(await vault.list()).toMatchObject([{ id }]);
    expect(await store.read()).toEqual(next);
    expect(
      await githubCredentialStore(new ApiKeyService(root, { requireSecureBackend: true })).read()
    ).toEqual(next);
  });
  it('cancels before atomic publication without partially repairing duplicate credentials', async () => {
    const root = await fs.mkdtemp(
      path.join(os.tmpdir(), 'pr-monitor-vault-cancel-duplicates-TEST-')
    );
    owned.push(root);
    const vault = new ApiKeyService(root, { requireSecureBackend: true });
    const credential = { accessToken: 'TEST_OLD', clientId: 'TEST_CLIENT', accountId: '123' };
    for (const accountId of ['123', '456'])
      await vault.save({
        name: 'TEST',
        envVarName: 'PR_MONITOR_GITHUB_DEVICE_LOGIN',
        scope: 'user',
        value: JSON.stringify({ ...credential, accountId }),
      });
    const store = githubCredentialStore(vault);
    storage.publications = 0;
    const abort = new AbortController();
    const held = holdNextWrite('beforeWrite');
    const pending = store.save({ ...credential, accountId: '789' }, abort.signal);
    const rejected = expect(pending).rejects.toThrow('aborted');
    await held.started;
    abort.abort();
    held.release();
    await rejected;
    expect(storage.publications).toBe(0);
    expect(await vault.list()).toHaveLength(2);
    await expect(
      githubCredentialStore(new ApiKeyService(root, { requireSecureBackend: true })).read()
    ).rejects.toThrow('ambiguous');
  });
  it.each(['sign-out', 'newer-sign-in'] as const)(
    'orders %s after a replacement that committed before cancellation',
    async (nextAction) => {
      const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pr-monitor-vault-order-TEST-'));
      owned.push(root);
      const store = githubCredentialStore(new ApiKeyService(root, { requireSecureBackend: true }));
      const previous = { accessToken: 'TEST_OLD', clientId: 'TEST_CLIENT', accountId: '123' };
      const next = { ...previous, accessToken: 'TEST_LATEST', accountId: '789' };
      await store.save(previous);
      const abort = new AbortController();
      const held = holdNextWrite('afterWrite');
      const pending = store.save({ ...previous, accountId: '456' }, abort.signal);
      await held.started;
      abort.abort();
      const later = nextAction === 'sign-out' ? store.clear() : store.save(next);
      held.release();
      await expect(pending).resolves.toBeUndefined();
      await later;
      expect(
        await githubCredentialStore(new ApiKeyService(root, { requireSecureBackend: true })).read()
      ).toEqual(nextAction === 'sign-out' ? null : next);
    }
  );
  it('shares a failed secure-vault read and retries without caching a missing credential', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pr-monitor-vault-read-TEST-'));
    owned.push(root);
    const credential = { accessToken: 'TEST_OLD', clientId: 'TEST_CLIENT', accountId: '123' };
    await githubCredentialStore(new ApiKeyService(root, { requireSecureBackend: true })).save(
      credential
    );
    const store = githubCredentialStore(new ApiKeyService(root, { requireSecureBackend: true }));
    const failure = Object.assign(new Error('TEST_READ_FAILED'), { code: 'EIO' });
    const read = vi.spyOn(fs, 'readFile').mockRejectedValueOnce(failure);
    const first = store.read();
    const concurrent = store.read();
    expect(concurrent).toBe(first);
    const results = await Promise.allSettled([first, concurrent]);
    expect(results).toEqual([
      { status: 'rejected', reason: failure },
      { status: 'rejected', reason: failure },
    ]);
    expect(read).toHaveBeenCalled();
    read.mockRestore();
    expect(await store.read()).toEqual(credential);
  });
  it('does not share a read across an enqueued credential clear', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pr-monitor-vault-read-fence-TEST-'));
    owned.push(root);
    const store = githubCredentialStore(new ApiKeyService(root, { requireSecureBackend: true }));
    await store.save({ accessToken: 'TEST_OLD', clientId: 'TEST_CLIENT', accountId: '123' });
    const first = store.read();
    const clear = store.clear();
    const later = store.read();
    expect(later).not.toBe(first);
    expect(store.read()).toBe(later);
    await Promise.all([first, clear]);
    await expect(later).resolves.toBeNull();
  });
  it.each(['{invalid', '{}'])(
    'retries invalid secure-vault JSON %s after repair',
    async (invalid) => {
      const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pr-monitor-vault-json-TEST-'));
      owned.push(root);
      const credential = { accessToken: 'TEST_OLD', clientId: 'TEST_CLIENT', accountId: '123' };
      await githubCredentialStore(new ApiKeyService(root, { requireSecureBackend: true })).save(
        credential
      );
      const file = path.join(root, 'api-keys.json');
      const original = await fs.readFile(file, 'utf8');
      await fs.writeFile(file, invalid);
      const store = githubCredentialStore(new ApiKeyService(root, { requireSecureBackend: true }));
      await expect(store.read()).rejects.toThrow();
      await fs.writeFile(file, original);
      expect(await store.read()).toEqual(credential);
    }
  );
  it('serializes generic saves and deletes using each preceding committed snapshot', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'pr-monitor-vault-concurrent-TEST-'));
    owned.push(root);
    const vault = new ApiKeyService(root, { requireSecureBackend: true });
    const entry = {
      name: 'TEST',
      envVarName: 'TEST',
      scope: 'user' as const,
      value: 'TEST_PRIVATE',
    };
    const previous = await vault.save(entry);
    const held = holdNextWrite('beforeWrite');
    const first = vault.save({ ...entry, envVarName: 'TEST_A' });
    await held.started;
    const second = vault.save({ ...entry, envVarName: 'TEST_B' });
    const removal = vault.delete(previous.id);
    held.release();
    await Promise.all([first, second, removal]);
    const fresh = new ApiKeyService(root, { requireSecureBackend: true });
    expect((await fresh.list()).map((item) => item.envVarName).sort()).toEqual([
      'TEST_A',
      'TEST_B',
    ]);
    storage.writeFail = true;
    await expect(vault.save({ ...entry, envVarName: 'TEST_FAILED' })).rejects.toThrow(
      'TEST_ATOMIC_WRITE_FAILED'
    );
    storage.writeFail = false;
    await vault.save({ ...entry, envVarName: 'TEST_C' });
    expect((await vault.list()).map((item) => item.envVarName).sort()).toEqual([
      'TEST_A',
      'TEST_B',
      'TEST_C',
    ]);
  });
});
