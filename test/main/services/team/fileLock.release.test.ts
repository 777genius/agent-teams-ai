// @vitest-environment node
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { withFileLock, withFileLockSync } from '@main/services/team/fileLock';
import * as fs from 'fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('fs', async () => ({ ...(await vi.importActual<typeof import('fs')>('fs')) }));

let directory: string;
let resource: string;
beforeEach(() => {
  directory = fs.mkdtempSync(join(tmpdir(), 'TEST-file-lock-release-'));
  resource = join(directory, 'api-keys.json');
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(directory, { recursive: true, force: true });
});

describe.each(['sync', 'async'] as const)('exact file-lock release (%s)', (mode) => {
  const invoke = (work: () => string) =>
    mode === 'sync'
      ? Promise.resolve().then(() =>
          withFileLockSync(resource, work, { preventLiveOwnerTakeover: true })
        )
      : withFileLock(resource, async () => work(), { preventLiveOwnerTakeover: true });

  it('retries a transient unlink failure without repeating the protected mutation', async () => {
    const lockPath = `${resource}.lock`;
    const unlink = fs.unlinkSync;
    const releaseTokens: string[] = [];
    vi.spyOn(fs, 'unlinkSync').mockImplementation((file) => {
      if (file === lockPath) {
        releaseTokens.push(fs.readFileSync(lockPath, 'utf8'));
        if (releaseTokens.length === 1)
          throw Object.assign(new Error('synthetic transient release failure'), { code: 'EIO' });
      }
      unlink(file);
    });
    const mutation = vi.fn(() => 'committed');
    await expect(invoke(mutation)).resolves.toBe('committed');
    expect(mutation).toHaveBeenCalledOnce();
    expect(releaseTokens).toHaveLength(2);
    expect(releaseTokens[1]).toBe(releaseTokens[0]);
    expect(fs.existsSync(lockPath)).toBe(false);
    await expect(invoke(() => 'next operation')).resolves.toBe('next operation');
  });

  it('keeps a successor token when the first unlink completed before reporting EIO', async () => {
    const lockPath = `${resource}.lock`;
    const successor = `${process.pid}\n0\nstrict-00000000-0000-4000-8000-000000000002\n`;
    const unlink = fs.unlinkSync;
    let attempted = 0;
    vi.spyOn(fs, 'unlinkSync').mockImplementation((file) => {
      if (file !== lockPath) return unlink(file);
      attempted++;
      unlink(file);
      fs.writeFileSync(lockPath, successor, { flag: 'wx' });
      throw Object.assign(new Error('synthetic lost release acknowledgement'), { code: 'EIO' });
    });
    await expect(invoke(() => 'committed')).resolves.toBe('committed');
    expect(attempted).toBe(1);
    expect(fs.readFileSync(lockPath, 'utf8')).toBe(successor);
    const waiter = vi.fn(async () => 'must not run');
    await expect(
      withFileLock(resource, waiter, {
        acquireTimeoutMs: 0,
        preventLiveOwnerTakeover: true,
      })
    ).rejects.toThrow('File lock timeout');
    expect(waiter).not.toHaveBeenCalled();
  });

  it('retains exhausted release custody until a later acquisition can finish exact cleanup', async () => {
    const lockPath = `${resource}.lock`;
    const unlink = fs.unlinkSync;
    const error = Object.assign(new Error('synthetic persistent release failure'), { code: 'EIO' });
    let attempted = 0;
    let owned = '';
    const fault = vi.spyOn(fs, 'unlinkSync').mockImplementation((file) => {
      if (file === lockPath) {
        attempted++;
        throw error;
      }
      unlink(file);
    });
    const mutation = vi.fn(() => {
      owned = fs.readFileSync(lockPath, 'utf8');
      vi.spyOn(Date, 'now').mockReturnValue(0);
      return 'committed';
    });
    await expect(invoke(mutation)).rejects.toBe(error);
    expect(mutation).toHaveBeenCalledOnce();
    expect(attempted).toBe(3);
    expect(fs.readFileSync(lockPath, 'utf8')).toBe(owned);
    const waiter = vi.fn(async () => 'must not run');
    await expect(
      withFileLock(resource, waiter, {
        acquireTimeoutMs: 0,
        staleTimeoutMs: 0,
        preventLiveOwnerTakeover: true,
      })
    ).rejects.toBe(error);
    expect(waiter).not.toHaveBeenCalled();
    expect(fs.readFileSync(lockPath, 'utf8')).toBe(owned);
    expect(attempted).toBe(6);

    fault.mockRestore();
    vi.mocked(Date.now).mockRestore();
    const successor = vi.fn(() => 'next operation');
    await expect(invoke(successor)).resolves.toBe('next operation');
    expect(successor).toHaveBeenCalledOnce();
    expect(mutation).toHaveBeenCalledOnce();
    expect(fs.existsSync(lockPath)).toBe(false);
  });

  it('does not apply retained release custody to a replacement inode with copied token bytes', async () => {
    const lockPath = `${resource}.lock`;
    const unlink = fs.unlinkSync;
    const error = Object.assign(new Error('synthetic persistent release failure'), { code: 'EIO' });
    const fault = vi.spyOn(fs, 'unlinkSync').mockImplementation((file) => {
      if (file === lockPath) throw error;
      unlink(file);
    });
    await expect(invoke(() => 'committed')).rejects.toBe(error);
    fault.mockRestore();
    const bytes = fs.readFileSync(lockPath, 'utf8');
    const replacement = `${lockPath}.replacement`;
    fs.writeFileSync(replacement, bytes, { flag: 'wx' });
    const identity = fs.lstatSync(replacement);
    expect(identity.ino).not.toBe(fs.lstatSync(lockPath).ino);
    fs.renameSync(replacement, lockPath);

    const waiter = vi.fn(async () => 'must not run');
    await expect(
      withFileLock(resource, waiter, {
        acquireTimeoutMs: 0,
        preventLiveOwnerTakeover: true,
      })
    ).rejects.toThrow('File lock timeout');
    expect(waiter).not.toHaveBeenCalled();
    expect(fs.lstatSync(lockPath).ino).toBe(identity.ino);
    expect(fs.readFileSync(lockPath, 'utf8')).toBe(bytes);
  });
});
