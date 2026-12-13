// @vitest-environment node
import { resolve } from 'node:path';

import { expect, it, vi } from 'vitest';

import { captureProviderManagement } from '../../../src/features/agent-backend/main/infrastructure/CapturedProviderManagement';
import { captureRuntimeSources } from '../../../src/features/agent-backend/main/infrastructure/CapturedRuntimeSources';

import type { JsonValue } from '@agent-teams/legacy-agent-host/contracts';

function fixture() {
  let current = true;
  let start!: () => void;
  const startup = new Promise<void>((resolve) => {
    start = resolve;
  });
  const material = {
    version: 1 as const,
    mode: 'compatible' as const,
    projectPath: null,
    baseUrl: 'http://127.0.0.1:18439',
    credential: { source: 'app-vault' as const, id: 'TEST-credential' },
    authToken: 'TEST-private-compatible-token',
    configFile: { state: 'absent' as const, path: resolve('TEST-config-not-read') },
    keyFile: { state: 'absent' as const, path: resolve('TEST-vault-not-read') },
  };
  const request = vi.fn(async (_method: string, _params?: JsonValue): Promise<JsonValue> => ({
    ok: true,
    value: null,
  }));
  const options = {
    targetId: 'TEST-captured-owner',
    profileId: 'TEST-claude-original',
    configRevision: 'TEST-base-revision',
    client: { request },
    start: () => startup,
    ownerAvailable: () => true,
    foregroundCurrent: () => true,
    claudeConnection: {
      material,
      assertCurrent() {
        if (!current) throw new Error('TEST captured connection changed');
      },
    },
  };
  const target = captureProviderManagement(options);
  return {
    target,
    material,
    request,
    start,
    rotate: () => {
      current = false;
    },
  };
}

it('retains a private copied Main connection while native metadata carries only qualified coordinates', async () => {
  const f = fixture();
  const original = structuredClone(f.material);
  const pending = f.target.request('claude.metadata', {});
  f.material.baseUrl = 'http://127.0.0.1:18440';
  f.material.authToken = 'TEST-replacement-token';
  f.start();
  await pending;
  expect(f.request).toHaveBeenCalledWith(
    'management.claude.metadata',
    {
      profileId: 'TEST-claude-original',
      configRevision: 'TEST-base-revision',
    },
    { control: false }
  );
  expect(f.target.readClaudeConnection?.().material).toEqual(original);
  const privateRead = f.target.readClaudeConnection!();
  if (privateRead.material.mode !== 'compatible') throw new Error('TEST expected compatible original');
  privateRead.material.authToken = 'TEST-mutated-copy';
  expect(f.target.readClaudeConnection?.().material).toEqual(original);
  expect(JSON.stringify(f.target)).not.toContain(original.authToken);
});

it('keeps original read/cancel cleanup available after credential rotation', async () => {
  const f = fixture();
  f.rotate(); f.start();
  expect(f.target.isCurrent()).toBe(false);
  expect(() => f.target.readClaudeConnection?.()).toThrow();
  await f.target.request('probe.cancel', { commandId: 'TEST-original-probe' });
  expect(f.request).toHaveBeenCalledWith('management.probe.cancel', {
    commandId: 'TEST-original-probe', profileId: 'TEST-claude-original', configRevision: 'TEST-base-revision',
  }, { control: true });
});

it('refuses a changed captured connection before a delayed native model probe can dispatch', async () => {
  const f = fixture();
  const pending = f.target.request('probe.start', {
    commandId: 'TEST-native-probe',
    providerId: 'anthropic',
    modelId: 'TEST-custom-model',
  });
  f.rotate();
  f.start();
  await expect(pending).rejects.toThrow();
  expect(f.request).not.toHaveBeenCalled();
});

it('rejects caller-supplied connection material before startup or native dispatch', async () => {
  const f = fixture();
  f.start();
  await expect(
    f.target.request('claude.metadata', { claudeConnection: f.material })
  ).rejects.toMatchObject({ code: 'invalid-binding', outcome: 'not-dispatched' });
  expect(f.request).not.toHaveBeenCalled();
});

it('qualifies copied private material once and keeps credentials out of source publication', async () => {
  const f = fixture(), original = structuredClone(f.material);
  const reference = { version: 1 as const, fingerprint: 'd'.repeat(64),
    fingerprintKdf: { version: 1 as const, salt: 'e'.repeat(32) },
    projectPath: original.projectPath, credential: original.credential };
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const request = vi.fn(async (_method: string, _payload?: JsonValue): Promise<JsonValue> => ({ ok: true, value: reference }));
  const target = captureRuntimeSources({
    grant: { targetId: 'a'.repeat(64), ownerId: 'TEST-owner', ownerRevision: 'TEST-revision',
      contextId: 'TEST-context', projectPath: null, runtimeId: 'claude', profileId: 'TEST-profile',
      configRevision: 'TEST-base', teamScopes: [] },
    start: async () => { entered.resolve(); await release.promise; }, client: { request },
    ownerAvailable: () => true, foregroundCurrent: () => true,
    captureClaudeConnection: async () => ({ material: f.material, assertCurrent() {} }),
  });
  const pending = target.captureClaudeConnection!();
  await entered.promise;
  f.material.authToken = 'TEST-caller-changed';
  release.resolve();
  expect(await pending).toEqual(reference);
  expect(request).toHaveBeenCalledExactlyOnceWith('management.claude.connection', {
    profileId: 'TEST-profile', configRevision: 'TEST-base', material: original,
  }, { control: false });
  expect(JSON.stringify(reference)).not.toContain(original.authToken);
  expect(target.readClaudeConnection!()?.material).toEqual(original);
  expect(JSON.stringify(target)).not.toContain(original.authToken);
});
