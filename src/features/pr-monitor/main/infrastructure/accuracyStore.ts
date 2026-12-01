import { constants } from 'node:fs';
import { open, rm } from 'node:fs/promises';
import { join } from 'node:path';

import { atomicWriteAsync } from '@main/utils/atomicWrite';
import { parseInflightEstimateLog } from '@pr-monitor/core';

import type { AccuracyAccess, AccuracyPersistence } from '../../core/application/observedAccuracy';

const MAX_BYTES = 16 * 1024 * 1024;

function assertAccess(access: AccuracyAccess) {
  if (access.signal.aborted || !access.current()) throw new Error('Accuracy scope retired.');
}

/** Non-secret statistics only, using the host's existing atomic storage implementation. */
export function createAccuracyStore(
  directory: string,
  now: () => number = Date.now
): AccuracyPersistence {
  let writes: Promise<unknown> = Promise.resolve();
  const serial = <T>(operation: () => Promise<T>): Promise<T> => {
    const pending = writes.then(operation, operation);
    writes = pending.catch(() => undefined);
    return pending;
  };
  const path = (key: string) => {
    if (!/^[a-f0-9]{64}$/.test(key)) throw new Error('Invalid accuracy scope.');
    return join(directory, `${key}.json`);
  };
  return {
    read(key, access) {
      return serial(async () => {
        assertAccess(access);
        const file = await open(path(key), constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)).catch(
          () => null
        );
        if (!file) return null;
        try {
          const info = await file.stat();
          if (!info.isFile() || info.size > MAX_BYTES) return null;
          const bytes = Buffer.alloc(Math.min(info.size + 1, MAX_BYTES + 1));
          const read = await file.read(bytes, 0, bytes.length, 0);
          assertAccess(access);
          if (read.bytesRead > MAX_BYTES) return null;
          const parsed: unknown = JSON.parse(bytes.subarray(0, read.bytesRead).toString('utf8'));
          return parseInflightEstimateLog(parsed, now());
        } catch {
          assertAccess(access);
          return null;
        } finally {
          await file.close();
        }
      });
    },
    write(key, log, access) {
      return serial(async () => {
        assertAccess(access);
        const content = JSON.stringify(log);
        if (Buffer.byteLength(content, 'utf8') > MAX_BYTES)
          throw new Error('Accuracy history is too large.');
        await atomicWriteAsync(path(key), content, {
          mode: 0o600,
          directoryMode: 0o700,
          signal: access.signal,
          beforeCommit: async () => {
            assertAccess(access);
          },
        });
      });
    },
    remove(key) {
      return serial(() => rm(path(key), { force: true }));
    },
  };
}
