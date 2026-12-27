// @vitest-environment node
import { resolve } from 'node:path';

import { refreshRuntimeConfigurationSchema } from '@agent-teams/legacy-agent-host/runtime-sources';
import { expect, it, vi } from 'vitest';

import { refreshCapturedRuntimeConfiguration } from '../../../src/features/agent-backend/main/application/refreshCapturedRuntimeConfiguration';
import { captureProviderManagement } from '../../../src/features/agent-backend/main/infrastructure/CapturedProviderManagement';
import { captureRuntimeSources } from '../../../src/features/agent-backend/main/infrastructure/CapturedRuntimeSources';

import type { CapturedRuntimeSources } from '../../../src/features/agent-backend/main/infrastructure/CapturedRuntimeSources';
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


const transportGrant = { targetId: 'a'.repeat(64), ownerId: 'TEST-owner', ownerRevision: 'TEST-revision',
  contextId: 'TEST-context', projectPath: null, runtimeId: 'codex' as const, profileId: 'TEST-profile',
  configRevision: 'TEST-base', teamScopes: [] };
const transportReference = { version: 1 as const, fingerprint: 'd'.repeat(64),
  fingerprintKdf: { version: 1 as const, salt: 'e'.repeat(32) } };

it('transport admission copies private material before startup and uses the original work budget/reference', async () => {
  const opening = Promise.withResolvers<void>(), entered = Promise.withResolvers<void>();
  const original = { sourceId: 'b'.repeat(64), revision: 'c'.repeat(64) };
  const material = { version: 1 as const, platform: 'linux' as const,
    environment: { HTTPS_PROXY: 'http://TEST-user:TEST-password@127.0.0.1:18439' } };
  const before = structuredClone(material), remainingMs = () => 739;
  const request = vi.fn(async (): Promise<JsonValue> => ({ ok: true, value: transportReference }));
  const sources = captureRuntimeSources({ grant: transportGrant, client: { request },
    start: async () => { entered.resolve(); await opening.promise; }, ownerAvailable: () => true,
    foregroundCurrent: () => true, remainingMs,
    captureRuntimeTransport: () => ({ material, assertCurrent() {} }) });
  const pending = sources.prepareRuntimeTransport!(original);
  await entered.promise;
  material.environment.HTTPS_PROXY = 'http://TEST-replacement:TEST-secret@127.0.0.1:18440';
  original.revision = 'f'.repeat(64);
  opening.resolve();
  expect(await pending).toEqual(transportReference);
  expect(request).toHaveBeenCalledExactlyOnceWith('runtime.source.captureTransport', {
    grant: transportGrant, material: before, original: { sourceId: 'b'.repeat(64), revision: 'c'.repeat(64) },
  }, { control: false, remainingMs });
  expect(sources.readRuntimeTransport!()?.material).toEqual(before);
  expect(Object.isFrozen(sources.readRuntimeTransport!()?.material.environment)).toBe(true);
  expect(JSON.stringify(sources)).not.toContain('TEST-password');
});

it('late transport loss refuses admission while original source lookup remains available', async () => {
  let current = true;
  const reply = Promise.withResolvers<JsonValue>(), entered = Promise.withResolvers<void>();
  const request = vi.fn(async (method: string): Promise<JsonValue> => {
    if (method === 'runtime.source.captureTransport') { entered.resolve(); return reply.promise; }
    if (method === 'runtime.source.retained') return { ok: true, value: [] };
    throw new Error('TEST unexpected source operation');
  });
  const sources = captureRuntimeSources({ grant: transportGrant, client: { request }, start: async () => {},
    ownerAvailable: () => true, foregroundCurrent: () => true,
    captureRuntimeTransport: () => ({ material: { version: 1, platform: 'linux', environment: {} },
      assertCurrent() { if (!current) throw new Error('TEST original transport lost'); } }) });
  const pending = sources.prepareRuntimeTransport!();
  await entered.promise; current = false; reply.resolve({ ok: true, value: transportReference });
  await expect(pending).rejects.toThrow('TEST original transport lost');
  await expect(sources.prepareRuntimeTransport!()).rejects.toThrow('TEST original transport lost');
  expect(await sources.retained()).toEqual([]);
  expect(request.mock.calls.map(row => row[0])).toEqual(['runtime.source.captureTransport', 'runtime.source.retained']);
});

it('management prepares private transport before native dispatch and keeps cancellation preparation-free', async () => {
  let current = true;
  const entered = Promise.withResolvers<void>(), release = Promise.withResolvers<void>();
  const request = vi.fn(async (): Promise<JsonValue> => ({ ok: true, value: null }));
  const prepareRuntimeTransport = vi.fn(async () => {
    entered.resolve(); await release.promise;
    return { material: { version: 1 as const, platform: 'linux' as const, environment: {} },
      assertCurrent() { if (!current) throw new Error('TEST foreground transport lost'); } };
  });
  const target = captureProviderManagement({ targetId: 'TEST-owner', profileId: 'TEST-profile', configRevision: 'TEST-base',
    client: { request }, start: async () => {}, ownerAvailable: () => true, foregroundCurrent: () => true,
    prepareRuntimeTransport });
  const pending = target.request('codex.metadata', {});
  await entered.promise; current = false; release.resolve();
  await expect(pending).rejects.toThrow('TEST foreground transport lost');
  expect(request).not.toHaveBeenCalled();
  await target.request('probe.cancel', { commandId: 'TEST-original-probe' });
  expect(prepareRuntimeTransport).toHaveBeenCalledOnce();
  expect(request).toHaveBeenCalledExactlyOnceWith('management.probe.cancel', {
    commandId: 'TEST-original-probe', profileId: 'TEST-profile', configRevision: 'TEST-base',
  }, { control: true });
  await expect(target.request('codex.metadata', { runtimeTransport: transportReference })).rejects.toMatchObject({ code: 'invalid-binding' });
});

it('transport-only source refresh publishes only the protected reference and leaves Claude connection selection untouched', async () => {
  const original = { sourceId: 'a'.repeat(64), revision: 'b'.repeat(64), profileId: 'TEST-profile',
    configRevision: 'TEST-base', sourceKind: 'captured' as const };
  const selection = { ...original, revision: 'c'.repeat(64), runtimeTransport: transportReference };
  const refreshConfiguration = vi.fn(async () => ({ commandId: 'TEST-published', phase: 'published' as const, selection }));
  const unexpected = async (): Promise<never> => { throw new Error('TEST unexpected publication path'); };
  const source: CapturedRuntimeSources = { current: async () => original, recover: async () => null,
    retained: async () => [], publish: unexpected, refreshConfiguration, lookup: async () => null,
    managementOriginal: unexpected, prepareRuntimeTransport: async () => transportReference };
  expect(await refreshCapturedRuntimeConfiguration(source)).toEqual(selection);
  expect(refreshConfiguration).toHaveBeenCalledExactlyOnceWith({ commandId: expect.any(String),
    expectedRevision: original.revision, runtimeTransport: transportReference });
  expect(JSON.stringify(refreshConfiguration.mock.calls)).not.toContain('claudeConnection');
});

it('an unchanged absent transport does not publish a new source', async () => {
  const original = { sourceId: 'a'.repeat(64), revision: 'b'.repeat(64), profileId: 'TEST-profile',
    configRevision: 'TEST-base', sourceKind: 'captured' as const };
  const unexpected = vi.fn(async (): Promise<never> => { throw new Error('TEST no source mutation'); });
  const source: CapturedRuntimeSources = { current: async () => original, recover: async () => null,
    retained: async () => [], publish: unexpected, refreshConfiguration: unexpected, lookup: async () => null,
    managementOriginal: unexpected, prepareRuntimeTransport: async () => undefined };
  expect(await refreshCapturedRuntimeConfiguration(source)).toEqual(original);
  expect(unexpected).not.toHaveBeenCalled();
});


it('non-network configuration refresh omits transport rather than sending an invalid clear sentinel', async () => {
  const original = { sourceId: 'a'.repeat(64), revision: 'b'.repeat(64), profileId: 'TEST-profile',
    configRevision: 'TEST-base', sourceKind: 'captured' as const, configurationCurrent: false };
  const selection = { ...original, revision: 'c'.repeat(64), configurationCurrent: true };
  const refreshConfiguration = vi.fn(async (input: Parameters<CapturedRuntimeSources['refreshConfiguration']>[0]) => {
    refreshRuntimeConfigurationSchema.omit({ grant: true }).parse(input);
    return { commandId: input.commandId, phase: 'published' as const, selection };
  });
  const unexpected = async (): Promise<never> => { throw new Error('TEST unrelated publication'); };
  const source: CapturedRuntimeSources = { current: async () => original, recover: async () => null,
    retained: async () => [], publish: unexpected, refreshConfiguration, lookup: async () => null,
    managementOriginal: unexpected, prepareRuntimeTransport: async () => undefined };
  expect(await refreshCapturedRuntimeConfiguration(source)).toEqual(selection);
  expect(refreshConfiguration).toHaveBeenCalledExactlyOnceWith({ commandId: expect.any(String), expectedRevision: original.revision });
});

it('an existing protected transport cannot be cleared by an absent preparation result', async () => {
  const original = { sourceId: 'a'.repeat(64), revision: 'b'.repeat(64), profileId: 'TEST-profile',
    configRevision: 'TEST-base', sourceKind: 'captured' as const, runtimeTransport: transportReference };
  const unexpected = vi.fn(async (): Promise<never> => { throw new Error('TEST original ref must remain'); });
  const source: CapturedRuntimeSources = { current: async () => original, recover: async () => null,
    retained: async () => [], publish: unexpected, refreshConfiguration: unexpected, lookup: async () => null,
    managementOriginal: unexpected, prepareRuntimeTransport: async () => undefined };
  await expect(refreshCapturedRuntimeConfiguration(source)).rejects.toMatchObject({ code: 'hold', outcome: 'not-dispatched' });
  expect(unexpected).not.toHaveBeenCalled();
});


it('cold Claude capture forwards the saved credential/project and exact budget without a public auth selector', async () => {
  const f = fixture(), material = structuredClone(f.material);
  const expected = { ...transportReference, projectPath: material.projectPath, credential: material.credential };
  const original = structuredClone(expected), remainingMs = () => 713;
  const capture = vi.fn(async () => ({ material, assertCurrent() {} }));
  const request = vi.fn(async (): Promise<JsonValue> => ({ ok: true, value: original }));
  const source = captureRuntimeSources({ grant: { ...transportGrant, runtimeId: 'claude' },
    ownerAvailable: () => true, foregroundCurrent: () => true, start: async () => {}, client: { request },
    remainingMs, captureClaudeConnection: capture });
  const pending = source.captureClaudeConnection!(expected);
  expected.fingerprint = 'f'.repeat(64);
  expect(await pending).toEqual(original);
  expect(capture).toHaveBeenCalledExactlyOnceWith(original);
  expect(request).toHaveBeenCalledExactlyOnceWith('management.claude.connection', {
    profileId: transportGrant.profileId, configRevision: transportGrant.configRevision, material,
  }, { control: false, remainingMs });
  expect(source.readClaudeConnection!()?.material).toEqual(material);
});

it('cold Claude capture refuses a replacement fingerprint with the same project and credential label', async () => {
  const f = fixture(), material = structuredClone(f.material);
  const expected = { ...transportReference, projectPath: material.projectPath, credential: material.credential };
  const request = vi.fn(async (): Promise<JsonValue> => ({ ok: true, value: { ...expected, fingerprint: 'f'.repeat(64) } }));
  const source = captureRuntimeSources({ grant: { ...transportGrant, runtimeId: 'claude' },
    ownerAvailable: () => true, foregroundCurrent: () => true, start: async () => {}, client: { request },
    captureClaudeConnection: async () => ({ material, assertCurrent() {} }) });
  await expect(source.captureClaudeConnection!(expected)).rejects.toMatchObject({ code: 'hold' });
  expect(source.readClaudeConnection!()).toBeUndefined();
});
