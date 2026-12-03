import { emptyInflightEstimateLog } from '@pr-monitor/core';
import { mkdtemp, readdir, rm, stat, symlink, truncate, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { createAccuracyStore } from '../../../src/features/pr-monitor/main/infrastructure/accuracyStore';

const key = 'a'.repeat(64);
const access = () => ({ signal: new AbortController().signal, current: () => true });

describe('scoped atomic accuracy storage', () => {
  it('writes only the scoped private file and refuses corrupt, oversized or nonregular history', async () => {
    const root = await mkdtemp(join(tmpdir(), 'TEST-accuracy-store-'));
    const directory = join(root, 'statistics');
    const file = join(directory, `${key}.json`);
    try {
      const store = createAccuracyStore(directory);
      const log = emptyInflightEstimateLog();
      await store.write(key, log, access());
      expect(await store.read(key, access())).toEqual(log);
      if (process.platform !== 'win32') {
        expect((await stat(file)).mode & 0o777).toBe(0o600);
        expect((await stat(directory)).mode & 0o777).toBe(0o700);
      }
      await expect(store.write('../foreign', log, access())).rejects.toThrow('scope');
      await writeFile(file, '{ broken');
      expect(await store.read(key, access())).toBeNull();
      await truncate(file, 16 * 1024 * 1024 + 1);
      expect(await store.read(key, access())).toBeNull();
      await store.remove(key);
      if (process.platform !== 'win32') {
        const target = join(root, 'foreign.json');
        await writeFile(target, JSON.stringify(log));
        await symlink(target, file);
        expect(await store.read(key, access())).toBeNull();
      }
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('revalidates the lease immediately before atomic publication and leaves no retired sample behind', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'TEST-accuracy-abort-'));
    try {
      const store = createAccuracyStore(directory);
      let checks = 0;
      await expect(
        store.write(key, emptyInflightEstimateLog(), {
          signal: new AbortController().signal,
          current: () => ++checks === 1,
        })
      ).rejects.toThrow('retired');
      expect(checks).toBe(2);
      expect(await readdir(directory)).toEqual([]);
      const controller = new AbortController();
      controller.abort();
      await expect(
        store.write(key, emptyInflightEstimateLog(), {
          signal: controller.signal,
          current: () => true,
        })
      ).rejects.toThrow('retired');
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
