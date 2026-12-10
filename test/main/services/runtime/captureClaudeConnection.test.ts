// @vitest-environment node
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, expect, it, vi } from 'vitest';

import { ApiKeyService } from '../../../../src/main/services/extensions/apikeys/ApiKeyService';
import { ConfigManager } from '../../../../src/main/services/infrastructure/ConfigManager';
import { captureClaudeConnection } from '../../../../src/main/services/runtime/captureClaudeConnection';

vi.mock('electron', () => ({ safeStorage: {
  isEncryptionAvailable: () => false, getSelectedStorageBackend: () => 'basic_text',
} }));
const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

async function fixture(baseUrl = 'http://127.0.0.1:18439', enabled = true) {
  const root = await mkdtemp(join(tmpdir(), 'TEST-captured-connection-')); roots.push(root);
  const file = join(root, 'TEST-config.json');
  await writeFile(file, JSON.stringify({ providerConnections: { anthropic: {
    compatibleEndpoint: { enabled, baseUrl },
  } } }));
  const config = new ConfigManager(file);
  await config.waitForPersistence();
  const keys = new ApiKeyService(root);
  const key = await keys.save({ name: 'TEST compatible key', envVarName: 'ANTHROPIC_AUTH_TOKEN',
    scope: 'user', value: 'TEST-private-token' });
  let external = 'TEST-external-token';
  const capture = () => captureClaudeConnection({ keys, config, projectPath: root, externalToken: () => external });
  return { root, file, keys, key, config, capture, external: (value: string) => { external = value; } };
}

it('captures one endpoint/token original and refuses physical vault rotation even for unchanged plaintext', async () => {
  const f = await fixture(), captured = await f.capture();
  expect(captured?.material).toMatchObject({ projectPath: f.root, baseUrl: 'http://127.0.0.1:18439',
    authToken: 'TEST-private-token', credential: { source: 'app-vault', id: f.key.id } });
  expect(() => captured?.assertCurrent()).not.toThrow();
  expect(Object.isFrozen(captured?.material)).toBe(true);
  expect(Object.isFrozen(captured?.material.credential)).toBe(true);
  await f.keys.replaceByEnvVarName({ name: 'TEST replacement', envVarName: 'ANTHROPIC_AUTH_TOKEN',
    scope: 'user', value: 'TEST-private-token' });
  expect(() => captured?.assertCurrent()).toThrow();
  const fresh = await f.capture();
  expect(fresh?.material.credential).toEqual(captured?.material.credential);
  expect(fresh?.material.keyFile).not.toEqual(captured?.material.keyFile);
});

it('rejects a changed config file across the asynchronous decrypt capture', async () => {
  const f = await fixture();
  const original = f.keys.capturePreferredOriginal.bind(f.keys);
  vi.spyOn(f.keys, 'capturePreferredOriginal').mockImplementationOnce(async (...args) => {
    const key = await original(...args);
    await writeFile(f.file, JSON.stringify(f.config.getConfig()) + '\n');
    return key;
  });
  await expect(f.capture()).rejects.toMatchObject({ code: 'held', message: 'Captured Claude connection unavailable' });
});

it.each(['', 'invalid-url', 'https://api.anthropic.com', 'https://user:password@example.test']) (
  'holds an enabled invalid endpoint before any credential lookup: %s', async baseUrl => {
    const f = await fixture(baseUrl), read = vi.spyOn(f.keys, 'capturePreferredOriginal');
    await expect(f.capture()).rejects.toThrow();
    expect(read).not.toHaveBeenCalled();
  }
);

it('disabling compatible mode returns no attachment without reading credentials', async () => {
  const f = await fixture('', false), read = vi.spyOn(f.keys, 'capturePreferredOriginal');
  expect(await f.capture()).toBeUndefined(); expect(read).not.toHaveBeenCalled();
});

it('retains environment credentials only while the exact external value remains current', async () => {
  const f = await fixture(); await f.keys.delete(f.key.id);
  const captured = await f.capture();
  expect(captured?.material.credential).toEqual({ source: 'environment' });
  f.external('TEST-changed-external');
  expect(() => captured?.assertCurrent()).toThrow();
  f.external('TEST-external-token');
  expect(() => captured?.assertCurrent()).toThrow();
});
