// @vitest-environment node
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { runtimeMemberProfileSchema, runtimeSourceRecipeIdentity, teamModelProbeMechanism } from '@agent-teams/legacy-agent-host/owned-process';
import { captureClaudeConnectionFile,PreparedClaudeConnection, PreparedRuntimeTransport } from '@agent-teams/legacy-agent-host/runtime-sources';
import { afterEach, expect, it } from 'vitest';

import { FileHostFingerprintIdentity } from '../../../packages/legacy-agent-host/dist/adapters/profile/FileHostFingerprintIdentity.js';
import { captureWindowsSourceAssociation, matchesWindowsSourceOrigin } from '../../../src/features/agent-backend/main/infrastructure/capturedWindowsSourceAssociation';
import { applyWindowsEnvironmentSource, matchesWindowsLaunchEnvironment } from '../../../src/features/agent-backend/main/infrastructure/matchesWindowsLaunchEnvironment';

import type { RetainedRuntimeSourceSelection, RuntimeSourceProcessContext, RuntimeSourceProcessOrigin } from '@agent-teams/legacy-agent-host/owned-process';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });
async function fixture(mode: 'compatible' | 'api_key' = 'compatible') {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-claude-windows-env-'))); roots.push(root);
  const config = join(root, 'config'); mkdirSync(config);
  const material = mode === 'api_key'
    ? { version: 1 as const, mode: 'api_key' as const, projectPath: root,
        credential: { source: 'app-vault' as const, id: 'TEST-key' }, apiKey: 'TEST-private-direct-key',
        configFile: captureClaudeConnectionFile(join(root, 'settings.json')),
        keyFile: captureClaudeConnectionFile(join(root, 'vault.json')) }
    : { version: 1 as const, mode: 'compatible' as const, projectPath: root,
    baseUrl: 'http://127.0.0.1:18439', authToken: 'TEST-private-token', apiKey: 'TEST-private-api-key',
    model: 'gateway/qwen-default', smallFastModel: 'gateway/fast-test',
    credential: { source: 'app-vault' as const, id: 'TEST-key' },
    configFile: captureClaudeConnectionFile(join(root, 'settings.json')),
    keyFile: captureClaudeConnectionFile(join(root, 'vault.json')) };
  const identity = new FileHostFingerprintIdentity(root, { ownerId: 'TEST-owner', profileId: 'TEST-host' }, () => {}).createInitial(() => {});
  const connection = await PreparedClaudeConnection.prepare(material, identity, () => {});
  const member = runtimeMemberProfileSchema.parse({ provider: 'claude',
    teamId: 'TEST-team', memberId: 'TEST-member', principalId: 'TEST-principal', sessionId: 'TEST-session',
    generation: 1, configRevision: 'TEST-config', model: 'TEST-model', accountBinding: 'TEST-account',
    cwd: root, executable: { path: process.execPath, sha256: 'a'.repeat(64) },
    environment: { HOME: root, CLAUDE_CONFIG_DIR: config }, configNamespace: 'custom-directory',
    nativeTools: [], autoAllowedTools: [], limits: { queuedInputs: 1, inputBytes: 1024,
      outputBytes: 1024, outputEvents: 100, pendingInteractions: 1, timeoutMs: 1000 } });
  if (member.provider !== 'claude') throw new Error('TEST expected Claude');
  const native = { ...member, environmentRecipe: { kind: 'template' as const, profile: member } };
  const connected = applyWindowsEnvironmentSource(native, { sourceKind: 'captured',
    executable: member.executable, claudeConnection: connection.reference });
  const spec = (environment: Record<string, string>) => ({ executable: member.executable.path,
    commandLine: 'TEST-inert', cwd: root, environment: Object.entries(environment).map(([key, value]) => `${key}=${value}`) });
  return { root, identity, material, connection, member, native, connected, spec };
}

it.each(['compatible', 'api_key'] as const)('admits only the exact prepared %s environment for management and member recipes', async mode => {
  const f = await fixture(mode), environment = f.connection.environment(f.member.environment);
  expect(matchesWindowsLaunchEnvironment(f.connected, f.spec(environment), undefined, f.connection)).toBe(true);
  const profile = { ...teamModelProbeMechanism(f.member), profileId: 'TEST-management', configRevision: 'TEST-config' };
  if (profile.provider !== 'claude') throw new Error('TEST expected Claude');
  const management = applyWindowsEnvironmentSource({ ...profile,
    environmentRecipe: { kind: 'management' as const, profile } }, { sourceKind: 'captured',
    executable: profile.executable, claudeConnection: f.connection.reference });
  expect(matchesWindowsLaunchEnvironment(management, f.spec(environment), undefined, f.connection)).toBe(true);
  expect(matchesWindowsLaunchEnvironment({ ...management, claudePromptSuggestions: true },
    f.spec({ ...environment, CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION: 'true' }), undefined, f.connection)).toBe(false);
  expect(matchesWindowsLaunchEnvironment(f.connected, f.spec(environment))).toBe(false);
  for (const changed of [{ ...environment, ANTHROPIC_AUTH_TOKEN: 'TEST-other' },
    { ...environment, ANTHROPIC_BASE_URL: 'http://127.0.0.1:18440' },
    { ...environment, ANTHROPIC_API_KEY: 'TEST-borrowed-key' },
    { ...environment, ANTHROPIC_MODEL: 'gateway/other-model' },
    { ...environment, ANTHROPIC_SMALL_FAST_MODEL: 'gateway/other-small-model' },
    { ...environment, NODE_OPTIONS: '--TEST-forged' }])
    expect(matchesWindowsLaunchEnvironment(f.connected, f.spec(changed), undefined, f.connection)).toBe(false);
});

it('plain and compatible members admit only the trusted selected prompt flag; management never borrows it', async () => {
  const f = await fixture();
  for (const [profile, connection] of [[f.native, undefined], [f.connected, f.connection]] as const) {
    const base = connection?.environment(profile.environment) ?? profile.environment;
    const enabled = { ...base, CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION: 'true' };
    expect(matchesWindowsLaunchEnvironment(profile, f.spec(enabled), undefined, connection)).toBe(false);
    const selected = { ...profile, claudePromptSuggestions: true as const };
    expect(matchesWindowsLaunchEnvironment(selected, f.spec(enabled), undefined, connection)).toBe(true);
    expect(matchesWindowsLaunchEnvironment(selected, f.spec({ ...enabled, TEST_ADDED: '1' }), undefined, connection)).toBe(false);
    expect(matchesWindowsLaunchEnvironment(selected, f.spec({ ...enabled, CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION: 'false' }), undefined, connection)).toBe(false);
    const { environmentRecipe: _recipe, ...withoutRecipe } = selected;
    expect(matchesWindowsLaunchEnvironment(withoutRecipe, f.spec(enabled), undefined, connection)).toBe(false);
  }
});

it('Main source association refuses reuse of a project credential by another runtime project before decrypt', async () => {
  const f = await fixture(), scope = { teamId: 'TEST-team', projectId: 'TEST-project', workspaceId: 'TEST-workspace' };
  const seed = { ...teamModelProbeMechanism(f.member), profileId: 'TEST-management', configRevision: 'TEST-config' };
  if (seed.provider !== 'claude') throw new Error('TEST expected Claude');
  const selected: RetainedRuntimeSourceSelection = { seed, record: { revision: 'b'.repeat(64),
    previousRevision: 'e'.repeat(64), commandId: 'TEST-source',
    grant: { targetId: 'c'.repeat(64), ownerId: 'TEST-owner', ownerRevision: 'TEST-v1',
      contextId: 'TEST-context', projectPath: null, runtimeId: 'claude', profileId: seed.profileId,
      configRevision: seed.configRevision, teamScopes: [scope] },
    candidate: { sourceKind: 'captured', executable: seed.executable, claudeConnection: f.connection.reference } } };
  const context: RuntimeSourceProcessContext = { owner: { ownerId: 'TEST-owner', revision: 'TEST-v1', storageRoot: f.root },
    teams: [{ scope }], management: [seed], runtime: { members: [], providerTemplates: [f.member] } };
  const original = { ...f.native, association: captureWindowsSourceAssociation('template', f.member, 0) };
  const origin: RuntimeSourceProcessOrigin = { sourceId: selected.record.grant.targetId,
    revision: selected.record.revision, claudeConnection: f.connection.reference,
    origin: { kind: 'runtime', teamId: scope.teamId, memberId: f.member.memberId, scope,
      projectPath: f.root, recipeIdentity: runtimeSourceRecipeIdentity(f.member) } };
  expect(matchesWindowsSourceOrigin(context, selected, original, origin)).toBe(true);
  if (origin.origin.kind !== 'runtime') throw new Error('TEST expected runtime origin');
  origin.origin = { ...origin.origin, projectPath: join(f.root, 'TEST-other-project') };
  expect(matchesWindowsSourceOrigin(context, selected, original, origin)).toBe(false);
  writeFileSync(f.material.keyFile.path, 'TEST-rotated');
  if (f.material.mode !== 'compatible') throw new Error('TEST expected compatible original');
  expect(matchesWindowsLaunchEnvironment(f.connected, f.spec({ ...f.member.environment,
    ANTHROPIC_BASE_URL: f.material.baseUrl, ANTHROPIC_AUTH_TOKEN: f.material.authToken, ANTHROPIC_API_KEY: '' }), undefined, f.connection)).toBe(false);
});


it('direct private material rejects compatible route fields and an unowned credential', async () => {
  const f = await fixture('api_key');
  const identity = f.identity;
  for (const extra of [{ baseUrl: 'http://127.0.0.1:18441' }, { authToken: 'TEST-borrowed-token' },
    { model: 'TEST-compatible-model' }, { smallFastModel: 'TEST-compatible-small' },
    { credential: { source: 'none' } }])
    await expect(PreparedClaudeConnection.prepare({ ...f.material, ...extra }, identity, () => {})).rejects.toThrow();
});


it('Windows network overlay requires the exact private ref and preserves complete direct-key environment comparison', async () => {
  const f = await fixture('api_key');
  let current = true;
  const transport = await PreparedRuntimeTransport.prepare({ version: 1, platform: process.platform,
    environment: { HTTP_PROXY: 'http://TEST-user:TEST-network-only@127.0.0.1:9', HTTPS_PROXY: '',
      NO_PROXY: 'localhost', SSL_CERT_FILE: String.raw`C:\TEST\private-ca.pem` } },
    { provider: 'claude', profileId: 'TEST-original-management', configRevision: 'TEST-original-config' },
    f.identity, () => { if (!current) throw new Error('TEST network source changed'); });
  const original = { ...f.native, environment: { ...f.native.environment, http_proxy: 'TEST-stale' },
    environmentRecipe: { kind: 'template' as const,
      profile: { ...f.member, environment: { ...f.member.environment, http_proxy: 'TEST-stale' } } } };
  const snapshot = structuredClone(original);
  const selected = applyWindowsEnvironmentSource(original, { sourceKind: 'captured', executable: f.member.executable,
    claudeConnection: f.connection.reference, runtimeTransport: transport.reference });
  const environment = transport.environment(f.connection.environment(selected.environment));
  expect(selected.environment.http_proxy).toBeUndefined();
  expect(JSON.stringify(selected)).not.toContain('TEST-network-only');
  expect(original).toEqual(snapshot);
  expect(matchesWindowsLaunchEnvironment(selected, f.spec(environment), undefined, f.connection, transport)).toBe(true);
  expect(matchesWindowsLaunchEnvironment(selected, f.spec(environment), undefined, f.connection)).toBe(false);
  expect(matchesWindowsLaunchEnvironment(f.connected, f.spec(environment), undefined, f.connection, transport)).toBe(false);
  for (const changed of [{ ...environment, HTTP_PROXY: 'http://127.0.0.1:10' },
    { ...environment, HTTPS_PROXY: 'TEST-not-empty' }, { ...environment, http_proxy: 'TEST-smuggled' },
    { ...environment, SSL_CERT_FILE: String.raw`C:\TEST\foreign-ca.pem` }, { ...environment, TEST_OTHER: 'TEST-extra' },
    { ...environment, ANTHROPIC_API_KEY: 'TEST-foreign-key' }])
    expect(matchesWindowsLaunchEnvironment(selected, f.spec(changed), undefined, f.connection, transport)).toBe(false);
  const mismatch = structuredClone(selected);
  mismatch.runtimeTransport = { ...transport.reference, fingerprint: 'f'.repeat(64) };
  expect(matchesWindowsLaunchEnvironment(mismatch, f.spec(environment), undefined, f.connection, transport)).toBe(false);
  current = false;
  expect(matchesWindowsLaunchEnvironment(selected, f.spec(environment), undefined, f.connection, transport)).toBe(false);
  current = true;
  expect(matchesWindowsLaunchEnvironment(selected, f.spec(environment), undefined, f.connection, transport)).toBe(false);
});
