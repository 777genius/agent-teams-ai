import assert from 'node:assert/strict';
import { mkdtemp, mkdir, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { ClaudeManagementHost } from '../dist/adapters/providers/ClaudeManagementHost.js';

import type { ClaudeManagementProfile } from '../dist/management/profile.js';

for (const scenario of [
  { name: 'running root', running: true, confirmations: [false, true], expected: true },
  { name: 'exited root', running: false, confirmations: [false, true], expected: true },
  {
    name: 'unconfirmed custody',
    running: false,
    confirmations: [false, false, false, false],
    expected: false,
  },
  { name: 'already confirmed', running: false, confirmations: [true], expected: true },
]) {
  test(`close reconciles bounded Claude custody: ${scenario.name}`, async () => {
    const root = await realpath(await mkdtemp(join(tmpdir(), 'TEST-claude-cleanup-retry-')));
    try {
      for (const name of ['workspace', 'home', 'config']) await mkdir(join(root, name));
      const profile: ClaudeManagementProfile = {
        provider: 'claude',
        sdkRevision: '0.3.305',
        profileId: 'TEST-profile',
        configRevision: 'TEST-config',
        accountBinding: 'TEST-no-auth',
        configNamespace: 'custom-directory',
        cwd: join(root, 'workspace'),
        executable: { path: process.execPath, sha256: 'a'.repeat(64) },
        timeoutMs: 1000,
        environment: {
          HOME: join(root, 'home'),
          CLAUDE_CONFIG_DIR: join(root, 'config'),
          PATH: '/bin',
        },
      };
      let stops = 0;
      let seals = 0;
      let running: boolean = scenario.running;
      let current!: () => boolean;
      const host = new ClaudeManagementHost(profile, () => true, (_selected, canAllocate) => {
        current = canAllocate;
        return {
          launch: () => {
            throw new Error('No process in this controlled fixture');
          },
          seal: () => {
            seals++;
          },
          isRunning: () => running,
          confirmStopped: async () => {
            stops++;
            const confirmed = scenario.confirmations[stops - 1] ?? false;
            if (confirmed) running = false;
            return confirmed;
          },
        };
      });

      const closing = host.close();
      assert.equal(current(), false, 'admission seals before reconciliation');
      assert.equal(host.close(), closing, 'concurrent close must share the full retry budget');
      assert.equal(await closing, scenario.expected);
      assert.equal(stops, scenario.confirmations.length);
      assert.equal(seals, 1);
      assert.equal(host.close(), closing, 'the bounded cleanup result remains cached');
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
}
