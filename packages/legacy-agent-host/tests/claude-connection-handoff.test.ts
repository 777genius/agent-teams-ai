import assert from 'node:assert/strict';
import { ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';
import type { TestContext } from 'node:test';

import { FileHostFingerprintIdentity } from '../dist/adapters/profile/FileHostFingerprintIdentity.js';
import { acquireProfileWriterLease } from '../dist/adapters/profile/ProfileWriterLease.js';
import { FileManagementCommandStore } from '../dist/adapters/providers/FileManagementCommandStore.js';
import { ClaudeManagementCoordinator } from '../dist/composition/ClaudeManagementCoordinator.js';
import { PreparedManagementTargets } from '../dist/management/PreparedManagementTargets.js';
import { captureClaudeConnectionFile } from '../dist/management/claudeConnection.js';
import { createTestRuntimeSourceIndex } from './fixtures/protected-runtime-source-index.ts';
import type { CapturedNativeProcessFactory } from '../dist/adapters/providers/capturedNativeProcessFactory.js';
import type { ClaudeManagementProfile } from '../dist/management/profile.js';
import type { ClaudeConnectionReference } from '../dist/management/claudeConnection.js';
import type { TeamHostProfile } from '../dist/composition/TeamHost.js';

function fixture(t: TestContext, authKind: 'bearer' | 'api-key' | 'direct-api-key' = 'bearer') {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-claude-connection-')));
  const lease = acquireProfileWriterLease(root);
  const current = () => lease.assertCurrent();
  mkdirSync(join(root, 'config'));
  const executable = join(root, 'TEST-inert-executable');
  const bytes = 'TEST no executable process is started by this protocol fixture';
  writeFileSync(executable, bytes, { mode: 0o700 });
  const configFile = join(root, 'TEST-settings.json'), keyFile = join(root, 'TEST-vault.json');
  writeFileSync(configFile, 'TEST settings original'); writeFileSync(keyFile, 'TEST encrypted original');
  const base: ClaudeManagementProfile = {
    provider: 'claude', sdkRevision: '0.3.305', profileId: 'TEST-claude', configRevision: 'TEST-base',
    accountBinding: 'TEST-native-account', configNamespace: 'custom-directory', cwd: root,
    executable: { path: executable, sha256: createHash('sha256').update(bytes).digest('hex') },
    environment: { HOME: root, CLAUDE_CONFIG_DIR: join(root, 'config'), PATH: '/TEST/bin' },
    timeoutMs: 1000, modelProbeTimeoutMs: 1000,
  };
  const profile: TeamHostProfile = { schemaVersion: 1, principalId: 'TEST-human', teams: [],
    creation: { contextIds: ['TEST-context'] }, management: [base],
    owner: { ownerId: 'TEST-owner', profileId: 'TEST-host', revision: 'TEST-v1', storageRoot: root,
      protocolVersion: 1, buildId: 'TEST-build', nodeSha256: 'a'.repeat(64), hostEntrySha256: 'b'.repeat(64) } };
  const identity = new FileHostFingerprintIdentity(root, { ownerId: 'TEST-owner', profileId: 'TEST-host' }, current)
    .createInitial(current);
  const material = authKind === 'direct-api-key'
    ? { version: 1 as const, mode: 'api_key' as const, projectPath: root,
        credential: { source: 'app-vault' as const, id: 'TEST-original-key' },
        apiKey: 'TEST-direct-private-api-key',
        configFile: captureClaudeConnectionFile(configFile), keyFile: captureClaudeConnectionFile(keyFile) }
    : { version: 1 as const, mode: 'compatible' as const, projectPath: root,
    baseUrl: 'http://127.0.0.1:18439', authToken: authKind === 'api-key' ? '' : 'TEST-compatible-private-token',
    ...(authKind === 'api-key' ? { apiKey: 'TEST-compatible-private-api-key' } : {}),
    model: 'gateway/qwen-default', smallFastModel: 'gateway/fast-test',
    credential: { source: 'app-vault' as const, id: 'TEST-original-key' },
    configFile: captureClaudeConnectionFile(configFile), keyFile: captureClaudeConnectionFile(keyFile) };
  const expectedEnvironment = material.mode === 'api_key'
    ? { ...base.environment, ANTHROPIC_API_KEY: material.apiKey }
    : { ...base.environment, ANTHROPIC_BASE_URL: material.baseUrl,
        ANTHROPIC_AUTH_TOKEN: material.authToken, ANTHROPIC_API_KEY: material.apiKey ?? '',
        ANTHROPIC_MODEL: material.model, ANTHROPIC_SMALL_FAST_MODEL: material.smallFastModel };
  const launches: { environment: Record<string, string>; args: string[] }[] = [];
  let userInputs = 0, rotateOnInitialize = false;
  const rotate = () => writeFileSync(keyFile, 'TEST encrypted rotated key');
  const processFactory: CapturedNativeProcessFactory = (selected, canAllocate) => {
    const stdin = new PassThrough(), stdout = new PassThrough(), stderr = new PassThrough();
    const child = Object.assign(new ChildProcess(), { stdin, stdout, stderr,
      stdio: [stdin, stdout, stderr, null, null] as [PassThrough, PassThrough, PassThrough, null, null] });
    let exitCode: number | null = null, buffer = '';
    Object.defineProperty(child, 'exitCode', { get: () => exitCode });
    stdin.on('data', (chunk: Buffer) => {
      buffer += chunk.toString();
      for (;;) {
        const end = buffer.indexOf('\n'); if (end < 0) break;
        const line = buffer.slice(0, end); buffer = buffer.slice(end + 1); if (!line) continue;
        const value = JSON.parse(line);
        if (value.type === 'control_request' && value.request?.subtype === 'initialize') {
          if (rotateOnInitialize) rotate();
          stdout.write(JSON.stringify({ type: 'control_response', response: { subtype: 'success',
            request_id: value.request_id, response: { commands: [], output_style: 'default',
              available_output_styles: ['default'], models: [], account: {} } } }) + '\n');
        }
        if (value.type === 'user') {
          userInputs++;
          // An intentional native refusal confirms the actual SDK request reached the selected process.
          stdout.write(JSON.stringify({ type: 'system', subtype: 'init', session_id: value.session_id,
            permissionMode: 'dontAsk', tools: ['TEST-forbidden-tool'] }) + '\n');
        }
      }
    });
    return {
      launch: request => {
        assert.equal(canAllocate(), true);
        assert.equal(request.command, selected.executable.path);
        assert.equal(request.cwd, selected.cwd);
        assert.deepEqual(selected.environment, expectedEnvironment);
        launches.push({ environment: { ...selected.environment }, args: [...request.args] });
        return child;
      },
      isRunning: () => false, seal() {},
      confirmStopped: async () => {
        exitCode = 0; stdout.end(); stderr.end(); child.emit('exit', 0, null); child.emit('close', 0, null);
        return true;
      },
    };
  };
  const management = new ClaudeManagementCoordinator([base], current,
    new PreparedManagementTargets(() => identity), processFactory);
  const index = createTestRuntimeSourceIndex(profile, current, {
    assertClaudeConnection: reference => { management.captureConnection(reference); },
  });
  const grant = { targetId: 'c'.repeat(64), ownerId: profile.owner.ownerId,
    ownerRevision: profile.owner.revision, contextId: 'TEST-context', projectPath: root,
    runtimeId: 'claude' as const, profileId: base.profileId, configRevision: base.configRevision, teamScopes: [] };
  const prepare = () => management.prepareConnection({ profileId: base.profileId,
    configRevision: base.configRevision, material }, identity, current);
  const publish = async (reference: ClaudeConnectionReference | null, commandId = 'TEST-connection') =>
    index.refreshConfiguration({ grant, commandId, expectedRevision: (await index.current({ grant })).revision,
      claudeConnection: reference }, selected => {
      assert.equal(selected.provider, 'claude');
      if (selected.provider === 'claude') management.admitProbeProfile(selected);
    });
  t.after(async () => { await management.close(); await index.close(); lease.release(); rmSync(root, { recursive: true, force: true }); });
  return { root, base, material, expectedEnvironment, management, index, grant, prepare, publish, launches,
    rotate, rotateOnInitialize: () => { rotateOnInitialize = true; }, userInputs: () => userInputs };
}

for (const authKind of ['bearer', 'api-key', 'direct-api-key'] as const)
test(`private ${authKind} capture publishes one protected source and the real SDK metadata/probe consume its exact environment`, async t => {
  const f = fixture(t, authKind), reference = await f.prepare();
  const published = await f.publish(reference);
  assert.equal(published.phase, 'published'); assert.ok(published.selection);
  assert.deepEqual(published.selection.claudeConnection, reference);
  const selected = { profileId: published.selection.profileId, configRevision: published.selection.configRevision };
  await f.management.prepareSelection(selected.profileId, selected.configRevision, () => {});
  await f.management.read(selected);
  const probe = f.management.prepareProbe({ ...selected, commandId: 'TEST-probe', providerId: 'anthropic', modelId: 'TEST-compatible-model' });
  assert.equal(await probe.run(new AbortController().signal), false);
  assert.equal(f.userInputs(), 1); assert.equal(f.launches.length, 2);
  for (const launch of f.launches) assert.deepEqual(launch.environment, f.expectedEnvironment);
  assert.ok(f.launches[1]!.args.includes('--model=TEST-compatible-model'));
  const durable = readFileSync(join(f.root, 'runtime-sources/index.json'), 'utf8') +
    JSON.stringify([...new FileManagementCommandStore(f.root).list()]);
  const material = f.material;
  const privateValues = material.mode === 'compatible'
    ? [material.authToken, material.apiKey, material.baseUrl, material.model, material.smallFastModel]
    : [material.apiKey];
  for (const secret of privateValues) if (secret) assert.equal(durable.includes(secret), false);
  const selectedSecret = material.apiKey || (material.mode === 'compatible' ? material.authToken : '') || 'TEST-unavailable';
  assert.equal(JSON.stringify(f.base).includes(selectedSecret), false);
  const disabled = await f.publish(null, 'TEST-disable');
  assert.equal(disabled.phase, 'published'); assert.equal(disabled.selection?.claudeConnection, undefined);
});

for (const authKind of ['bearer', 'api-key', 'direct-api-key'] as const)
test(`rotation after preparation refuses new native work while preserving original connection identity (${authKind})`, async t => {
  const f = fixture(t, authKind), reference = await f.prepare(), published = await f.publish(reference);
  assert.ok(published.selection);
  await f.management.prepareSelection(published.selection.profileId, published.selection.configRevision, () => {});
  f.rotate();
  await assert.rejects(f.management.read({ profileId: published.selection.profileId,
    configRevision: published.selection.configRevision }));
  assert.equal(f.launches.length, 0);
});

for (const authKind of ['bearer', 'api-key', 'direct-api-key'] as const)
test(`rotation during real SDK initialization denies input before the model query is released (${authKind})`, async t => {
  const f = fixture(t, authKind), published = await f.publish(await f.prepare());
  assert.ok(published.selection);
  await f.management.prepareSelection(published.selection.profileId, published.selection.configRevision, () => {});
  f.rotateOnInitialize();
  const probe = f.management.prepareProbe({ profileId: published.selection.profileId,
    configRevision: published.selection.configRevision, commandId: 'TEST-rotating-probe',
    providerId: 'anthropic', modelId: 'TEST-compatible-model' });
  await assert.rejects(probe.run(new AbortController().signal));
  assert.equal(f.launches.length, 1); assert.equal(f.userInputs(), 0);
});

for (const authKind of ['bearer', 'api-key', 'direct-api-key'] as const)
test(`rotation after the prepared source receipt never advances current source publication (${authKind})`, async t => {
  const f = fixture(t, authKind), reference = await f.prepare(), before = await f.index.current({ grant: f.grant });
  const original = FileManagementCommandStore.prototype.write;
  const mocked = t.mock.method(FileManagementCommandStore.prototype, 'write', function(this: FileManagementCommandStore, row: Parameters<typeof original>[0]) {
    original.call(this, row);
    if (row.commandId === 'TEST-connection' && row.phase === 'prepared') f.rotate();
  });
  try { await assert.rejects(f.publish(reference)); } finally { mocked.mock.restore(); }
  assert.deepEqual(await f.index.current({ grant: f.grant }), before);
  assert.equal(f.launches.length, 0);
});
