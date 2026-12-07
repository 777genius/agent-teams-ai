import { access, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createPrMonitorFeature } from '../../../src/features/pr-monitor/main/composition/createPrMonitorFeature';
import { createBoardHistoryFactory } from '../../../src/features/pr-monitor/main/infrastructure/boardHistoryStore';

import {
  historyAccount,
  historyCheckpoint,
  historyRequest,
  historyScope,
  historyTime,
} from './boardHistoryFixtures';

let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'TEST-history-signout-'));
});
afterEach(async () => {
  await rm(directory, { recursive: true, force: true });
});

describe('history revocation before consent after restart', () => {
  it.each([false, true])(
    'purges prior-process files even with vault failure=%s',
    async (failVault) => {
      const historyPath = join(directory, 'history');
      const previous = new AbortController();
      const lease = { signal: previous.signal, current: () => true };
      const old = createBoardHistoryFactory(historyPath, () => historyTime)(
        historyRequest,
        historyAccount,
        historyScope.repositoryId,
        lease
      );
      await old.reader.stage(historyScope, historyCheckpoint(), previous.signal);
      expect(await old.commit(lease)).toBe(true);
      expect(await readdir(historyPath)).toHaveLength(1);
      previous.abort();

      const scope = {};
      const scanner = vi.fn(async () => []);
      const vault = {
        list: vi.fn(async () => {
          if (failVault) throw new Error('TEST vault unavailable');
          return [];
        }),
        readValueById: vi.fn(),
        replaceByEnvVarName: vi.fn(),
        delete: vi.fn(),
        getStorageStatus: vi.fn(),
      };
      const restarted = createPrMonitorFeature(
        () => ({
          id: historyRequest.contextId,
          type: 'local',
          getDetailReadSource: () => scope,
          projectScanner: { scanWithWorktreeGrouping: scanner },
        }),
        { historyPath, configuration: null, vault }
      );
      try {
        expect(vault.list).not.toHaveBeenCalled();
        expect(await readdir(historyPath)).toHaveLength(1);
        const result = await restarted.login({ ...historyRequest, operation: 'sign-out' });
        expect(result).toMatchObject(
          failVault ? { ok: false, error: { kind: 'unknown' } } : { ok: true, value: null }
        );
        await expect(access(historyPath)).rejects.toMatchObject({ code: 'ENOENT' });
        expect(scanner).not.toHaveBeenCalled();
        expect(vault.list).toHaveBeenCalledOnce();
        expect(vault.readValueById).not.toHaveBeenCalled();
        expect(vault.replaceByEnvVarName).not.toHaveBeenCalled();
      } finally {
        restarted.dispose();
      }
    }
  );
});
