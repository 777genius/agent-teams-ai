import { promises as fs } from 'node:fs';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { JsonGetTokConnectionStore } from '../../main/infrastructure/JsonGetTokConnectionStore';

import { fixture } from './fixtures';

const fixtures: Awaited<ReturnType<typeof fixture>>[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  for (const f of fixtures.splice(0)) await f.close();
});

describe('GetTok receipt durability before remote mutations', () => {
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
