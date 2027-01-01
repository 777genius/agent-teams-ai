// @vitest-environment node
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, expect, it, vi } from 'vitest';

import { ApiKeyService } from '../../../../src/main/services/extensions/apikeys/ApiKeyService';
import { ConfigManager } from '../../../../src/main/services/infrastructure/ConfigManager';
import { captureClaudeConnection } from '../../../../src/main/services/runtime/captureClaudeConnection';

import type { ClaudeConnectionReference } from '@agent-teams/legacy-agent-host/runtime-sources';

vi.mock('electron', () => ({ safeStorage: {
  isEncryptionAvailable: () => false, getSelectedStorageBackend: () => 'basic_text',
} }));
const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

async function fixture(baseUrl = 'http://127.0.0.1:18439', enabled = true, authMode: 'auto' | 'oauth' | 'api_key' = 'auto') {
  const root = await mkdtemp(join(tmpdir(), 'TEST-captured-connection-')); roots.push(root);
  const file = join(root, 'TEST-config.json');
  await writeFile(file, JSON.stringify({ providerConnections: { anthropic: {
    authMode, compatibleEndpoint: { enabled, baseUrl },
  } } }));
  const config = new ConfigManager(file);
  await config.waitForPersistence();
  const keys = new ApiKeyService(root);
  const key = await keys.save({ name: 'TEST connection key',
    envVarName: authMode === 'api_key' ? 'ANTHROPIC_API_KEY' : 'ANTHROPIC_AUTH_TOKEN',
    scope: 'user', value: authMode === 'api_key' ? 'TEST-private-direct-key' : 'TEST-private-token' });
  let external = 'TEST-external-token';
  const env: Record<string, string | undefined> = {};
  const capture = (original?: ClaudeConnectionReference) => {
    const options = { keys, config, projectPath: root, ...(original ? { original } : {}),
      externalEnv: (name: string) => name === 'ANTHROPIC_AUTH_TOKEN' ? external : env[name] };
    return captureClaudeConnection(options);
  };
  return { root, file, keys, key, config, capture, env, external: (value: string) => { external = value; } };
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

it('inherits the Auto compatible route and configured default without borrowing a stored token', async () => {
  const f = await fixture('', false), read = vi.spyOn(f.keys, 'capturePreferredOriginal');
  Object.assign(f.env, { ANTHROPIC_BASE_URL: 'http://127.0.0.1:18440/v1',
    ANTHROPIC_MODEL: 'gateway/qwen-default', ANTHROPIC_SMALL_FAST_MODEL: 'gateway/fast-test' });
  const captured = await f.capture();
  expect(captured?.material).toMatchObject({ baseUrl: f.env.ANTHROPIC_BASE_URL,
    authToken: 'TEST-external-token', credential: { source: 'environment' },
    model: f.env.ANTHROPIC_MODEL, smallFastModel: f.env.ANTHROPIC_SMALL_FAST_MODEL });
  expect(read).toHaveBeenCalledWith('ANTHROPIC_AUTH_TOKEN', f.root, null);
  expect(() => captured?.assertCurrent()).not.toThrow();
});

it('scopes an inherited Auto route to no project, so projects share one connection', async () => {
  const f = await fixture('', false);
  f.env.ANTHROPIC_BASE_URL = 'http://127.0.0.1:18440/v1';
  const captured = await f.capture();
  expect(captured?.material.projectPath).toBeNull();
  const configured = await fixture();
  expect((await configured.capture())?.material.projectPath).toBe(configured.root);
});

it('retains the project scope of an existing Auto connection only for that project', async () => {
  const f = await fixture('', false);
  f.env.ANTHROPIC_BASE_URL = 'http://127.0.0.1:18440/v1';
  const captured = await f.capture();
  const original: ClaudeConnectionReference = {
    version: 1, fingerprint: 'a'.repeat(64),
    fingerprintKdf: { version: 1, salt: 'b'.repeat(32) },
    projectPath: f.root, credential: captured!.material.credential,
  };
  expect((await f.capture(original))?.material.projectPath).toBe(f.root);
  await expect(f.capture({ ...original, projectPath: f.root + '-other' }))
    .rejects.toThrow('Captured credential scope changed');
});

it('keeps a configured endpoint and its stored token ahead of inherited route changes', async () => {
  const f = await fixture();
  Object.assign(f.env, { ANTHROPIC_BASE_URL: 'http://127.0.0.1:18440/v1', ANTHROPIC_MODEL: 'gateway/default' });
  const captured = await f.capture();
  expect(captured?.material).toMatchObject({ baseUrl: 'http://127.0.0.1:18439',
    authToken: 'TEST-private-token', model: 'gateway/default', credential: { source: 'app-vault' } });
  f.env.ANTHROPIC_BASE_URL = 'http://127.0.0.1:18441/v1';
  f.external('TEST-unused-external-token');
  expect(() => captured?.assertCurrent()).not.toThrow();
});

it('preserves an inherited Auto API key and refuses its rotation without reading a stored token', async () => {
  const f = await fixture('', false), read = vi.spyOn(f.keys, 'capturePreferredOriginal');
  f.external('');
  Object.assign(f.env, { ANTHROPIC_BASE_URL: 'http://127.0.0.1:18440/v1', ANTHROPIC_API_KEY: 'TEST-api-key' });
  const captured = await f.capture();
  expect(captured?.material).toMatchObject({ authToken: '', apiKey: 'TEST-api-key', credential: { source: 'environment' } });
  expect(read).toHaveBeenCalledWith('ANTHROPIC_AUTH_TOKEN', f.root, null);
  f.env.ANTHROPIC_API_KEY = 'TEST-api-key-rotated';
  expect(() => captured!.assertCurrent()).toThrow();
  f.env.ANTHROPIC_API_KEY = 'TEST-api-key';
  expect(() => captured!.assertCurrent()).toThrow();
});

it('refuses inherited token rotation during the asynchronous credential metadata read', async () => {
  const f = await fixture('', false);
  f.env.ANTHROPIC_BASE_URL = 'http://127.0.0.1:18440/v1';
  const original = f.keys.capturePreferredOriginal.bind(f.keys);
  vi.spyOn(f.keys, 'capturePreferredOriginal').mockImplementationOnce(async (...args) => {
    const key = await original(...args); f.external('TEST-changed-token'); return key;
  });
  await expect(f.capture()).rejects.toThrow('Captured Claude connection changed');
});

it('does not inherit the compatible route in explicit oauth mode', async () => {
  const f = await fixture('', false, 'oauth'), read = vi.spyOn(f.keys, 'capturePreferredOriginal');
  Object.assign(f.env, { ANTHROPIC_BASE_URL: 'http://127.0.0.1:18440/v1', ANTHROPIC_MODEL: 'gateway/default' });
  expect(await f.capture()).toBeUndefined();
  expect(read).not.toHaveBeenCalled();
});

it.each(['ANTHROPIC_BASE_URL', 'ANTHROPIC_MODEL', 'ANTHROPIC_SMALL_FAST_MODEL']) (
  'holds an inherited original after %s rotation, including after value restoration', async name => {
    const f = await fixture('', false);
    Object.assign(f.env, { ANTHROPIC_BASE_URL: 'http://127.0.0.1:18440/v1',
      ANTHROPIC_MODEL: 'gateway/default', ANTHROPIC_SMALL_FAST_MODEL: 'gateway/small' });
    const captured = await f.capture(), original = f.env[name];
    expect(captured).toBeDefined();
    f.env[name] = name === 'ANTHROPIC_BASE_URL' ? 'http://127.0.0.1:18441/v1' : 'gateway/changed';
    expect(() => captured!.assertCurrent()).toThrow();
    f.env[name] = original;
    expect(() => captured!.assertCurrent()).toThrow();
  }
);


it('captures the selected direct API key without inheriting a compatible endpoint or model', async () => {
  const f = await fixture('', false, 'api_key'), read = vi.spyOn(f.keys, 'capturePreferredOriginal');
  Object.assign(f.env, { ANTHROPIC_BASE_URL: 'http://127.0.0.1:18440/v1',
    ANTHROPIC_API_KEY: 'TEST-unused-external', ANTHROPIC_MODEL: 'gateway/unused',
    ANTHROPIC_SMALL_FAST_MODEL: 'gateway/unused-small' });
  const captured = await f.capture();
  expect(captured?.material).toMatchObject({ mode: 'api_key', projectPath: f.root,
    credential: { source: 'app-vault', id: f.key.id }, apiKey: 'TEST-private-direct-key' });
  expect(read).toHaveBeenCalledExactlyOnceWith('ANTHROPIC_API_KEY', undefined, undefined);
  for (const field of ['baseUrl', 'authToken', 'model', 'smallFastModel'])
    expect(captured?.material).not.toHaveProperty(field);
  f.env.ANTHROPIC_API_KEY = 'TEST-other-unused-external';
  f.external('TEST-other-unused-token');
  expect(() => captured!.assertCurrent()).not.toThrow();
  await f.keys.replaceByEnvVarName({ name: 'TEST same direct key', envVarName: 'ANTHROPIC_API_KEY',
    scope: 'user', value: 'TEST-private-direct-key' });
  expect(() => captured!.assertCurrent()).toThrow();
});

it('captures the original external direct key and keeps rotation loss sticky', async () => {
  const f = await fixture('', false, 'api_key'); await f.keys.delete(f.key.id);
  f.env.ANTHROPIC_API_KEY = 'TEST-original-direct-env';
  const captured = await f.capture();
  expect(captured?.material).toMatchObject({ mode: 'api_key', apiKey: 'TEST-original-direct-env',
    credential: { source: 'environment' } });
  f.env.ANTHROPIC_API_KEY = 'TEST-rotated-direct-env';
  expect(() => captured!.assertCurrent()).toThrow();
  f.env.ANTHROPIC_API_KEY = 'TEST-original-direct-env';
  expect(() => captured!.assertCurrent()).toThrow();
});

it('holds explicit API-key mode without a selected key instead of falling back to subscription', async () => {
  const f = await fixture('', false, 'api_key'); await f.keys.delete(f.key.id);
  await expect(f.capture()).rejects.toThrow('Configured Anthropic API key unavailable');
});

it('holds direct capture if its config changes during the original key read', async () => {
  const f = await fixture('', false, 'api_key'), read = f.keys.capturePreferredOriginal.bind(f.keys);
  vi.spyOn(f.keys, 'capturePreferredOriginal').mockImplementationOnce(async (...args) => {
    const original = await read(...args); await writeFile(f.file, 'TEST physically replaced config'); return original;
  });
  await expect(f.capture()).rejects.toMatchObject({ code: 'held' });
});

it.each(['project', 'credential-kind'] as const)('refuses a direct original with changed %s', async change => {
  const f = await fixture('', false, 'api_key');
  const other = await f.keys.save({ name: 'TEST compatible original', envVarName: 'ANTHROPIC_AUTH_TOKEN',
    scope: 'user', value: 'TEST-compatible-original' });
  const original: ClaudeConnectionReference = { version: 1, fingerprint: 'a'.repeat(64),
    fingerprintKdf: { version: 1, salt: 'b'.repeat(32) },
    projectPath: change === 'project' ? join(f.root, 'TEST-other-project') : f.root,
    credential: { source: 'app-vault', id: change === 'project' ? f.key.id : other.id } };
  await expect(f.capture(original)).rejects.toThrow(/Captured credential/);
});


it('keeps Main direct-key user selection when the exact project has a competing key', async () => {
  const f = await fixture('', false, 'api_key');
  await f.keys.save({ name: 'TEST competing project key', envVarName: 'ANTHROPIC_API_KEY',
    scope: 'project', projectPath: f.root, value: 'TEST-project-key-must-not-win' });
  const captured = await f.capture();
  expect(captured?.material).toMatchObject({ mode: 'api_key', projectPath: f.root,
    credential: { source: 'app-vault', id: f.key.id }, apiKey: 'TEST-private-direct-key' });
});

it('does not borrow a project-only key for Main direct-key selection', async () => {
  const f = await fixture('', false, 'api_key');
  await f.keys.delete(f.key.id);
  const projectKey = await f.keys.save({ name: 'TEST project-only key', envVarName: 'ANTHROPIC_API_KEY',
    scope: 'project', projectPath: f.root, value: 'TEST-project-key-must-not-be-borrowed' });
  await expect(f.capture()).rejects.toThrow('Configured Anthropic API key unavailable');
  const original: ClaudeConnectionReference = { version: 1, fingerprint: 'a'.repeat(64),
    fingerprintKdf: { version: 1, salt: 'b'.repeat(32) }, projectPath: f.root,
    credential: { source: 'app-vault', id: projectKey.id } };
  await expect(f.capture(original)).rejects.toThrow('Captured credential unavailable');
});
