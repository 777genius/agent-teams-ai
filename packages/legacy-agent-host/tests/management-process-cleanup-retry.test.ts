import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { CodexManagementHost } from '../dist/adapters/providers/CodexManagementHost.js';
import { OpenCodeManagementHost } from '../dist/adapters/providers/OpenCodeManagementHost.js';
import { confirmManagedProcessStopped } from '../dist/adapters/providers/managementProcessCleanup.js';

import type { CapturedProcessPort } from '../dist/adapters/providers/CapturedProcess.js';

for (const provider of ['opencode', 'codex'] as const) {
  for (const scenario of [
    { name: 'exited root', windows: true, receipts: [false, true], expected: true, attempts: 2 },
    { name: 'unconfirmed', windows: true, receipts: [false, false, false, false], expected: false, attempts: 4 },
    { name: 'confirmed', windows: true, receipts: [true], expected: true, attempts: 1 },
    { name: 'non-Windows', windows: false, receipts: [false, true], expected: false, attempts: 1 },
  ]) {
    test(provider + ' management cleanup: ' + scenario.name, async () => {
      const root = await realpath(await mkdtemp(join(tmpdir(), 'TEST-management-cleanup-')));
      try {
        for (const name of ['workspace', 'home', 'config', 'data', 'cache'])
          await mkdir(join(root, name));
        const common = {
          profileId: 'TEST-profile',
          accountBinding: 'TEST-account',
          configRevision: 'TEST-revision',
          cwd: join(root, 'workspace'),
          executable: { path: await realpath(process.execPath), sha256: 'a'.repeat(64) },
          timeoutMs: 1000,
          ...(scenario.windows ? {
            // Controlled process port only; never reads or launches this broker.
            windowsBroker: {
              path: 'C:\\TEST\\broker.exe', sha256: 'b'.repeat(64),
              arch: 'x64' as const, protocol: 1 as const,
            },
          } : {}),
        };
        let stops = 0;
        let sealed = false;
        let current!: () => boolean;
        const custody: CapturedProcessPort = {
          launch() { throw new Error('No native allocation in this fixture'); },
          seal() { sealed = true; },
          isRunning: () => false,
          async confirmStopped() {
            assert.equal(sealed, true);
            assert.equal(current(), false);
            return scenario.receipts[stops++] ?? false;
          },
        };
        const host = provider === 'opencode'
          ? new OpenCodeManagementHost({
              ...common, provider, endpoint: 'http://127.0.0.1:14567',
              environment: { HOME: join(root, 'home'), XDG_CONFIG_HOME: join(root, 'config'),
                XDG_DATA_HOME: join(root, 'data'), XDG_CACHE_HOME: join(root, 'cache') },
            }, { canAllocate: () => true, isCurrent: () => true }, {
              createProcess(_profile, canAllocate) { current = canAllocate; return custody; },
            })
          : new CodexManagementHost({
              ...common, provider, protocolRevision: '0.162.0',
              environment: { HOME: join(root, 'home'), CODEX_HOME: join(root, 'config') },
            }, () => true, (_profile, canAllocate) => { current = canAllocate; return custody; });
        assert.equal(current(), true);
        const closing = host.close();
        assert.equal(current(), false);
        assert.equal(host.close(), closing, 'concurrent close shares original cleanup');
        assert.equal(await closing, scenario.expected);
        assert.equal(stops, scenario.attempts);
        assert.equal(host.close(), closing, 'no replacement cleanup or additional budget');
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    });
  }
}

test('expired admitted deadline requests the original cleanup but no additional reconciliation', async () => {
  let attempts = 0;
  const result = await confirmManagedProcessStopped({
    async confirmStopped() { attempts++; return false; },
  }, true, Date.now() - 1);
  assert.equal(result, false);
  assert.equal(attempts, 1);
});
