import assert from 'node:assert/strict';
import { mkdtemp, mkdir, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

import { ClaudeManagementHost } from '../dist/adapters/providers/ClaudeManagementHost.js';

import type { ClaudeManagementProfile } from '../dist/management/profile.js';

test('close reconciles one unconfirmed running Claude process before publishing cleanup', async () => {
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
    let running = true;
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
          if (stops === 1) return false;
          running = false;
          return true;
        },
      };
    });

    const closing = host.close();
    assert.equal(current(), false, 'admission seals before reconciliation');
    assert.equal(host.close(), closing, 'concurrent close must share the full retry budget');
    assert.equal(await closing, true);
    assert.equal(stops, 2);
    assert.equal(seals, 1);
    assert.equal(host.close(), closing, 'confirmed cleanup remains the terminal cached fact');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
