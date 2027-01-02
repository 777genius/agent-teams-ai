import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, mkdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { captureWindowsNativeActor, nativeIdentityCommand,
  projectWindowsHostStartupLogs, readWindowsHostStartupFailure, readWindowsClaudeConnectionReference,
  sameWindowsExecutable } from './windows-product-native-identity.mjs';

const nonce = 'a0000000-0000-4000-8000-000000000001';
const selection = {
  native: { path: 'C:\\TEST\\sdk\\claude.exe' },
  broker: { path: 'C:\\TEST\\broker\\owned-process-broker.exe' },
};

test('startup failure receipt projects closed observations without exporting private process output', () => {
  const prefix = '[HostStartup] Host unavailable; team launch remains disabled';
  const staging = 'Host native staging could not finish; opening the desktop to report resource availability:';
  const privateValue = 'TEST-private-credential-and-path';
  assert.deepEqual(projectWindowsHostStartupLogs(`${privateValue}\n${staging} Native build failed\n${prefix} { reason: 'selection-failed' }\n`), {
    diagnosticOnly: true, hostUnavailableReason: 'selection-failed',
    nativeStagingFailureObserved: true, nativeStagingError: 'broker-build', nativeBrokerBuildFailure: null,
  });
  const unknown = projectWindowsHostStartupLogs(`${prefix} { reason: 'node-missing' }\n${staging} ${privateValue}\n${prefix} { reason: '${privateValue}' }\n`);
  assert.deepEqual(unknown, { diagnosticOnly: true, hostUnavailableReason: null,
    nativeStagingFailureObserved: true, nativeStagingError: 'unclassified', nativeBrokerBuildFailure: null });
  assert(!JSON.stringify(unknown).includes(privateValue));
  const absent = { diagnosticOnly: true, hostUnavailableReason: null,
    nativeStagingFailureObserved: false, nativeStagingError: null, nativeBrokerBuildFailure: null };
  assert.deepEqual(projectWindowsHostStartupLogs(''), absent);
  assert.deepEqual(projectWindowsHostStartupLogs(`${prefix} { reason: 'node-missing' }\n` + 'x'.repeat(28_000)), absent);
});

test('native broker failure diagnostics retain only the exact closed original spawn fields', () => {
  const prefix = 'HOST_NATIVE_BROKER_BUILD_FAILURE ';
  const staging = 'Host native staging could not finish; opening the desktop to report resource availability: Native build failed';
  const privateValue = 'TEST-private-message-path-and-credential';
  const read = value => projectWindowsHostStartupLogs(`${prefix}${JSON.stringify(value)}\n${staging}\n`);
  const configure = { phase: 'configure', status: 1, signal: null, errorCode: null };
  const build = { phase: 'build', status: null, signal: 'SIGTERM', errorCode: 'ETIMEDOUT' };
  for (const value of [configure, build]) assert.deepEqual(read(value).nativeBrokerBuildFailure, value);
  for (const value of [null, [], { ...configure, status: 0 },
    { ...build, phase: privateValue }, { ...build, status: privateValue },
    { ...build, signal: privateValue }, { ...build, errorCode: privateValue }, { ...build, message: privateValue }]) {
    const result = read(value);
    assert.equal(result.nativeBrokerBuildFailure, null);
    assert(!JSON.stringify(result).includes(privateValue));
  }
  for (const text of [
    `${prefix}{\n${staging}\n`, `${prefix}${'x'.repeat(513)}\n${staging}\n`,
    `${prefix}${JSON.stringify(build)}\n${prefix}{\n${staging}\n`,
    `${prefix}${JSON.stringify(build)}\n${staging}\n${staging}\n`,
    `${staging}\n${prefix}${JSON.stringify(build)}\n`,
    `${prefix}${JSON.stringify(build)}\n${staging}\n${'x'.repeat(28_000)}`,
  ]) assert.equal(projectWindowsHostStartupLogs(text).nativeBrokerBuildFailure, null);
});

// A failed native broker build leaves generated CMake evidence in its original directory.
// The receipt preserves fresh closed diagnostics and refuses stale evidence without exporting private text.
test('broker startup failure joins only fresh closed configure fields from its existing build', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'TEST-product-configure-'));
  const build = path.join(root, '.legacy-host-download', 'windows-broker-build', process.arch);
  const cache = path.join(build, 'CMakeCache.txt');
  const configure = path.join(build, 'CMakeFiles', 'CMakeConfigureLog.yaml');
  // Keep the launch before every fixture write to exercise the original freshness fence.
  const birth = new Date(Date.now() - 60000).toISOString();
  const log = 'HOST_NATIVE_BROKER_BUILD_FAILURE ' +
    JSON.stringify({ phase: 'configure', status: 1, signal: null, errorCode: null }) +
    '\nHost native staging could not finish; opening the desktop to report resource availability: Native build failed\n';
  const privateText = 'TEST-private-build-path-and-secret';
  try {
    await mkdir(path.dirname(configure), { recursive: true });
    const bytes = '---\nevents:\n  -\n    kind: "message-v1"\n    message: |\n' +
      '      Compiling the CXX compiler identification source file "CMakeCXXCompilerId.cpp" failed.\n' +
      '      error MSB4019: ' + privateText + '\n...\n';
    await writeFile(configure, bytes);
    await writeFile(cache, 'CMAKE_GENERATOR:INTERNAL=Visual Studio 18 2026\n');
    const result = await readWindowsHostStartupFailure(root, birth, log);
    assert.equal(result.nativeBrokerConfigure.cacheGenerator, 'vs18-2026');
    assert.equal(result.nativeBrokerConfigure.compilerIdOutcome, 'failed');
    assert.deepEqual(result.nativeBrokerConfigure.diagnosticCodes, [{ family: 'msbuild', code: 4019 }]);
    assert(!JSON.stringify(result).includes(privateText));
    assert(!JSON.stringify(result).includes(root));
    assert.equal(await readFile(configure, 'utf8'), bytes);
    await utimes(configure, new Date(0), new Date(0));
    assert.equal((await readWindowsHostStartupFailure(root, birth, log))
      .nativeBrokerConfigure.configureLogObserved, false);
    const absent = await readWindowsHostStartupFailure(root, undefined, log);
    assert.equal(absent.nativeBrokerConfigure.cacheObserved, false);
    assert.equal(absent.nativeBrokerConfigure.configureLogObserved, false);
    assert.deepEqual(await readWindowsHostStartupFailure(root, birth, ''), projectWindowsHostStartupLogs(''));
  } finally { await rm(root, { recursive: true, force: true }); }
});

function fixture() {
  const ancestors = [
    { pid: 50, parent: 40, executable: 'C:\\Windows\\powershell.exe' },
    { pid: 40, parent: 30, executable: 'C:\\Git\\bash.exe' },
    { pid: 30, parent: 20, executable: selection.native.path },
    { pid: 20, parent: 10, executable: selection.broker.path },
    { pid: 10, parent: 1, executable: 'C:\\TEST\\electron.exe' },
  ].map(row => ({ ...row, creation: new Date(1_800_000_000_000 + row.pid).toISOString() }));
  const live = new Map(ancestors.map(row => [row.pid, { ...row }]));
  return { evidence: { nonce, ancestors }, main: { ...ancestors.at(-1) }, live,
    read: async pid => live.get(pid) ?? null };
}

test('captures the original SDK and Job broker only beneath the exact owned Main birth', async () => {
  const f = fixture();
  const found = await captureWindowsNativeActor(f.evidence, nonce, selection, f.main, f.read);
  assert.equal(found.member.pid, 30);
  assert.equal(found.launcher.pid, 20);
  assert.deepEqual(found.lineage.map(row => row.pid), [30, 20, 10]);
});

test('PID reuse cannot qualify the original native actor', async () => {
  const f = fixture();
  f.live.get(30).creation = new Date(1_900_000_000_000).toISOString();
  await assert.rejects(captureWindowsNativeActor(f.evidence, nonce, selection, f.main, f.read),
    /Original Windows actor changed/);
});

test('an unrelated Main, foreign broker and broken ancestry each fail closed', async () => {
  for (const change of [
    f => { f.main.creation = new Date(1_900_000_000_000).toISOString(); },
    f => { f.evidence.ancestors[3].executable = 'C:\\foreign\\owned-process-broker.exe'; },
    f => { f.evidence.ancestors[1].parent = 31; },
  ]) {
    const f = fixture(); change(f);
    await assert.rejects(captureWindowsNativeActor(f.evidence, nonce, selection, f.main, f.read));
  }
});

test('a disappeared or reparented actor is not accepted as ready', async () => {
  for (const change of [
    f => { f.live.delete(30); },
    f => { f.live.get(20).parent = 11; },
    f => { f.live.get(30).executable = ''; },
  ]) {
    const f = fixture(); change(f);
    await assert.rejects(captureWindowsNativeActor(f.evidence, nonce, selection, f.main, f.read),
      /Original Windows actor changed/);
  }
});

test('a marker from another input cannot qualify this addressed member', async () => {
  const f = fixture();
  await assert.rejects(captureWindowsNativeActor(f.evidence, nonce.replace(/^a/, 'b'),
    selection, f.main, f.read));
});

test('native identity evidence avoids command lines and uses a finite real Windows ancestry query', () => {
  const command = nativeIdentityCommand("C:\\TEST\\owner's-root\\identity.json", nonce, 'WIN_IDENTITY_' + nonce);
  const source = Buffer.from(command.split(' -EncodedCommand ')[1], 'base64').toString('utf16le');
  assert(source.includes("owner''s-root"));
  assert(source.includes('Get-CimInstance Win32_Process'));
  assert(source.includes('$i -lt 16'));
  assert(!source.includes('CommandLine'), 'Model/MCP credentials must never enter the native marker');
  assert(sameWindowsExecutable('c:/test/SDK/claude.exe', selection.native.path));
  assert.equal(sameWindowsExecutable('', ''), false);
});

function connectionFixture() {
  const original = { ownerId: 'original-owner', ownerRevision: 'original-owner-revision',
    native: { ...selection.native, sha256: 'a'.repeat(64) },
    management: [{ profileId: 'original-profile', configRevision: 'original-config',
      contextId: 'local', projectPath: null }] };
  const projectPath = 'C:\\TEST\\original-project';
  const record = { revision: 'b'.repeat(64), commandId: 'original-command',
    grant: { targetId: 'c'.repeat(64), runtimeId: 'claude',
      ownerId: original.ownerId, ownerRevision: original.ownerRevision, ...original.management[0] },
    candidate: { sourceKind: 'captured', executable: { ...original.native },
      claudeConnection: { version: 1, fingerprint: 'd'.repeat(64),
        fingerprintKdf: { version: 1, salt: 'e'.repeat(32) },
        projectPath, credential: { source: 'environment' } } } };
  const index = { schemaVersion: 1, records: [record],
    current: [{ sourceId: record.grant.targetId, revision: record.revision, commandId: record.commandId }] };
  return { original, projectPath, record, index };
}

test('the original private Claude route is observed by its current protected reference without durable secrets', () => {
  const f = connectionFixture();
  const reference = readWindowsClaudeConnectionReference(f.index, f.original, f.projectPath);
  assert.equal(reference.sourceId, f.record.grant.targetId);
  assert.equal(reference.revision, f.record.revision);
  assert.equal(reference.connection.fingerprint, f.record.candidate.claudeConnection.fingerprint);
  assert(Object.isFrozen(reference.connection.fingerprintKdf));
  assert.equal(Object.hasOwn(reference.connection, 'authToken'), false);
  assert.equal(Object.hasOwn(reference.connection, 'baseUrl'), false);
});

test('wrong owner, project, native executable, current pointer or unprotected connection cannot qualify', () => {
  for (const change of [
    f => { f.record.grant.ownerId = 'foreign'; },
    f => { f.record.grant.ownerRevision = 'foreign'; },
    f => { f.record.grant.profileId = 'foreign'; },
    f => { f.record.grant.contextId = 'foreign'; },
    f => { f.record.candidate.claudeConnection.projectPath = 'C:\\TEST\\foreign'; },
    f => { f.record.candidate.executable.sha256 = 'f'.repeat(64); },
    f => { f.index.current[0].revision = 'f'.repeat(64); },
    f => { delete f.record.candidate.claudeConnection.fingerprintKdf; },
    f => { f.record.candidate.claudeConnection.fingerprintKdf.version = 2; },
    f => { f.record.candidate.claudeConnection.authToken = 'must-not-be-read'; },
    f => { f.record.candidate.environment = { ANTHROPIC_API_KEY: 'must-not-be-read' }; },
    f => { f.record.candidate.claudeConnection.credential = { source: 'app-vault', id: 'foreign' }; },
    f => { f.index.current.push({ ...f.index.current[0] }); },
  ]) {
    const f = connectionFixture(); change(f);
    assert.throws(() => readWindowsClaudeConnectionReference(f.index, f.original, f.projectPath));
  }
});

test('an inherited Auto connection scoped to no project is the current project source', () => {
  const f = connectionFixture();
  f.record.candidate.claudeConnection.projectPath = null;
  assert.equal(readWindowsClaudeConnectionReference(f.index, f.original, f.projectPath).connection.projectPath, null);
});

test('a historical matching connection does not substitute for the actual current publication', () => {
  const f = connectionFixture();
  const current = structuredClone(f.record);
  current.revision = 'f'.repeat(64); current.commandId = 'new-command';
  current.candidate.claudeConnection.projectPath = 'C:\\TEST\\foreign';
  f.index.records.push(current);
  f.index.current[0] = { sourceId: current.grant.targetId, revision: current.revision, commandId: current.commandId };
  assert.throws(() => readWindowsClaudeConnectionReference(f.index, f.original, f.projectPath),
    /Exactly one current original Claude project source/);
});
