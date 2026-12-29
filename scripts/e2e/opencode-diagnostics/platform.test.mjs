import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runInThisContext } from 'node:vm';
import { mkdtemp, copyFile, writeFile, rm, mkdir, utimes, link } from 'node:fs/promises';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { createServer, request as requestHttp } from 'node:http';
import { PassThrough } from 'node:stream';
import { MessageChannel, Worker } from 'node:worker_threads';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {
  projectDiagnosticVerificationFailure,
  parseWindowsProcesses,
  processes,
  windowsCleanupEvidence,
  parseUnixProcesses,
  parseListeners,
  ownedTree,
  sameIdentity,
  assertListenerOwnership,
  fixtureShim,
  isolatedEnvironment,
  windowsBuildEnvironmentPresence,
  projectWindowsBuildResult,
  projectWindowsConfigureDetails,
  readWindowsConfigureDetails,
  projectStoredWindowsBuildDiagnostic,
  readWindowsBuildDiagnostic,
  projectStoredDiagnosticRetryFailure,
  readDiagnosticRetryFailure,
  launchCommand,
  allocateIsolatedCdpPort,
  assertPortAvailable,
  windowsProcessListenerSnapshot,
  windowsProcessSnapshot,
  windowsQueryChildren,
  createWindowsProcessObserver,
  createWindowsProcessObservationClient,
  serveWindowsProcessObserver,
} from './platform.mjs';
import { projectPackagedStatusFailure } from '../anthropic-compatible-status/provider-ui-diagnostics.mjs';
import { retainPackagedLineage, packagedOrphanObservation } from './packaged.mjs';
import { diagnosticRestartMessage, diagnosticRestartPins, retainDiagnosticRestart,
  retireDiagnosticLauncher, clickDiagnosticWindowClose, projectDiagnosticRetryFailure } from './diagnostic-restart.mjs';

test('failed verifier localization retains only the first allowed original source location', () => {
  const secret = 'PRIVATE_NOT_FOR_STDOUT', source = 'opencode-diagnostics-desktop.mjs';
  for (const prefix of ['/home/' + secret, '/D:/a/' + secret]) {
    const stderr = 'AssertionError: ' + secret + '\n    at ignored (file:///private/other.mjs:1:1)\n' +
      '    at verify (file://' + prefix + '/scripts/e2e/' + source + ':857:9)\n' +
      '    at file://' + prefix + '/scripts/e2e/opencode-diagnostics/catalog.mjs:20:3\n';
    const value = projectDiagnosticVerificationFailure('version-exit', stderr);
    assert.deepEqual(value, { diagnosticOnly: true, scenario: 'version-exit',
      frame: { owner: source, line: 857, column: 9 } });
    assert(!JSON.stringify(value).includes(secret));
  }
  const bare = '    at async file:///TEST/scripts/e2e/opencode-diagnostics/catalog.mjs:1:99999\r\n';
  assert.deepEqual(projectDiagnosticVerificationFailure('ready', bare).frame,
    { owner: 'catalog.mjs', line: 1, column: 99999 });
  assert.deepEqual(projectDiagnosticVerificationFailure('real-connected', bare),
    { diagnosticOnly: true, scenario: 'real-connected',
      frame: { owner: 'catalog.mjs', line: 1, column: 99999 } });
});
test('failed verifier localization refuses malformed private and oversized transport data', () => {
  const valid = '    at file:///TEST/scripts/e2e/opencode-diagnostics-desktop.mjs:1:1\n';
  const hostile = { toString() { throw new Error('must not coerce'); } };
  for (const stderr of [undefined, null, hostile, '', 'PRIVATE', valid.replace(':1:1', ':0:1'),
    valid.replace(':1:1', ':1000000:1'), valid.replace(':1:1', ':1:100000'),
    valid.replace('opencode-diagnostics-desktop.mjs', 'PRIVATE.mjs'),
    valid.replace('at file:', 'at privateFunction (file:'), valid.replace(':1:1', '?PRIVATE:1:1'),
    valid.padStart(65537), 'я'.repeat(32769) + valid]) {
    assert.deepEqual(projectDiagnosticVerificationFailure('PRIVATE', stderr),
      { diagnosticOnly: true, scenario: 'unknown', frame: null });
  }
  assert.equal(projectDiagnosticVerificationFailure('version-timeout', valid.padEnd(65536)).frame.line, 1);
});

test('diagnostic Retry failure retains bounded settlement evidence without private status content', () => {
  const secret = 'DO_NOT_COPY_THIS_SECRET', originalBinary = '/TEST/private/opencode';
  const status = { installed: true, state: 'failed', source: 'override', version: '1.19.4',
    binaryPath: originalBinary, restartRequired: true, diagnosticsPresent: false, error: secret };
  const input = { refreshStarted: 10, refreshClicked: true, diagnosticsVisible: true,
    freshVersionProbe: true, connectedCountReady: null, exactRestartNotice: true,
    originalBinary, platform: 'linux', mode: 'verify-retry', observation: { statusOverflow: false,
      invalidations: [{ global: true, startedAt: 11, completedAt: 12 }],
      statuses: [{ global: true, startedAt: 13, completedAt: 14, status },
        { global: true, startedAt: 9, completedAt: 10, rejected: true, error: secret },
        { global: false, startedAt: 15 }], records: [{ secret }] } };
  const original = structuredClone(input), value = projectDiagnosticRetryFailure(input);
  assert.deepEqual(input, original);
  assert.deepEqual(value.statuses.map(row => row.phase), ['fulfilled', 'rejected', 'pending']);
  assert.deepEqual(value.statuses.map(row => row.afterLastInvalidation), [true, false, true]);
  assert.equal(value.statuses[0].pinnedVersion, true); assert.equal(value.statuses[0].originalBinary, true);
  assert.equal(value.connectedCountReady, null); assert.equal(value.exactRestartNotice, true);
  assert.equal(value.mode, 'verify-retry');
  const changed = structuredClone(input); changed.observation.statuses = Array.from({ length: 130 }, () =>
    ({ global: true, startedAt: NaN, completedAt: Infinity, status: { ...status, state: secret, source: secret,
      binaryPath: originalBinary + '-changed', version: secret } }));
  const bounded = projectDiagnosticRetryFailure(changed);
  assert.equal(bounded.statusCount, 129); assert.equal(bounded.statuses.length, 16); assert.equal(bounded.overflow, true);
  assert.equal(bounded.statuses[0].phase, 'invalid'); assert.equal(bounded.statuses[0].source, null);
  assert.equal(bounded.statuses[0].pinnedVersion, false); assert.equal(bounded.statuses[0].originalBinary, false);
  const unavailable = projectDiagnosticRetryFailure({});
  assert.equal(unavailable.observationAvailable, false); assert.equal(unavailable.statuses, null);
  assert.equal(unavailable.exactRestartNotice, null);
  for (const result of [value, bounded, unavailable])
    for (const excluded of [secret, originalBinary, 'startedAt', 'completedAt'])
      assert(!JSON.stringify(result).includes(excluded));
});

for (const platform of ['linux', 'win32']) test('diagnostic restart binds the actual Retry override on ' + platform, () => {
  const binaryPath = platform === 'win32' ? 'C:\\TEST\\bin\\opencode.cmd' : '/TEST/bin/opencode';
  const input = { pins: { profile: { platform, opencode: binaryPath } }, started: 10,
    visible: diagnosticRestartMessage, overflow: false,
    invalidations: [{ global: true, startedAt: 11, completedAt: 14 }],
    statuses: [{ global: true, startedAt: 15, completedAt: 18, status: {
      installed: true, state: 'failed', source: 'override', version: '1.19.4', binaryPath,
      restartRequired: true, diagnosticsPresent: false } }],
    calls: [{ event: 'start', scenario: 'ready', binary: 'opencode', args: ['--version'], pid: 42, at: 12 },
      { event: 'version-success', scenario: 'ready', pid: 42, at: 13 }] };
  const value = retainDiagnosticRestart(input);
  assert(value.probe.at < value.status.startedAt, 'The real probe may complete during UI invalidation');
  assert.equal(value.passed, false); assert.equal(value.restartRequired, true);
  assert.equal(value.providerQualified, undefined);
  for (const patch of [{ installed: false }, { state: 'ready' }, { state: 'checking' },
    { source: 'app-managed' }, { source: 'captured-host' }, { source: 'missing' },
    { version: '1.16.0' }, { binaryPath: binaryPath + '.other' },
    { restartRequired: false }, { diagnosticsPresent: true }]) {
    const changed = structuredClone(input); Object.assign(changed.statuses[0].status, patch);
    assert.throws(() => retainDiagnosticRestart(changed));
  }
  for (const change of [x => { x.visible += ' other'; }, x => { x.overflow = true; },
    x => { x.statuses[0].global = false; }, x => { delete x.statuses[0].completedAt; },
    x => { x.statuses[0].rejected = true; }, x => { x.calls[1].at = 9; },
    x => { x.calls[1].pid = 43; }, x => { x.calls[0].args = ['serve']; },
    x => { x.calls[0].scenario = 'version-exit'; }, x => { x.calls[1].at = 19; },
    x => { x.invalidations[0].startedAt = 9; }, x => { x.invalidations[0].rejected = true; },
    x => { x.invalidations[0].completedAt = 16; }, x => { x.invalidations[0].global = false; }]) {
    const changed = structuredClone(input); change(changed);
    assert.throws(() => retainDiagnosticRestart(changed));
  }
});

test('restart pins preserve the private profile, fixture, shims, manifest and selected Node', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'TEST-diagnostic-restart-'));
  try {
    const data = { root, home: root + '/home', userData: root + '/user', cdpPort: 9321, platform: 'linux' };
    for (const key of ['fixture', 'opencode', 'orchestrator', 'node', 'openCodeManifest']) {
      data[key] = path.join(root, key); await writeFile(data[key], key);
    }
    await writeFile(data.openCodeManifest, JSON.stringify({ schemaVersion: 1, version: '1.19.4',
      platformPackage: 'diagnostics-fixture', integrity: 'disposable-fixture', binaryPath: data.opencode }));
    const before = await diagnosticRestartPins(data);
    assert.deepEqual(await diagnosticRestartPins({ ...data, launcher: { pid: 42 } }), before);
    const present = windowsBuildEnvironmentPresence(process.env);
    const captured = await diagnosticRestartPins({ ...data, windowsBuildEnvironment: present });
    assert.notDeepEqual(before, captured, 'Captured build presence cannot be removed from the profile');
    assert.notDeepEqual(await diagnosticRestartPins({ ...data, windowsBuildEnvironment: {
      ...present, programdata: !present.programdata,
    } }), captured, 'Changed build presence must still invalidate the original pins');
    for (const key of ['fixture', 'opencode', 'orchestrator', 'node', 'openCodeManifest']) {
      const original = readFileSync(data[key]); await writeFile(data[key], key === 'openCodeManifest' ?
        JSON.stringify({ ...JSON.parse(original), installedAt: 'changed' }) : 'changed');
      assert.notDeepEqual(await diagnosticRestartPins(data), before);
      await writeFile(data[key], original);
    }
    for (const patch of [{ home: root + '/other' }, { userData: root + '/other' }, { cdpPort: 9322 }])
      assert.notDeepEqual(await diagnosticRestartPins({ ...data, ...patch }), before);
    for (const patch of [{ packaged: true }, { realRuntime: true }, { platform: 'darwin' }, { cdpPort: 0 }])
      await assert.rejects(diagnosticRestartPins({ ...data, ...patch }));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('restart manifest retirement requires the same owned launch and natural process/port drain', () => {
  const launcher = { pid: 42, birth: '2026-12-10T10:00:00Z', parent: 1 };
  const profile = { root: '/TEST', cdpPort: 9321 }, before = { ...profile, launcher };
  const checkpoint = { passed: false, restartRequired: true, pins: { profile } };
  const shutdown = { exitCode: 0, signal: null, remaining: [], observed: [launcher] };
  assert.deepEqual(retireDiagnosticLauncher(checkpoint, before, before, shutdown, [], []), profile);
  for (const [current, quit, rows, ports] of [
    [{ ...before, launcher: { ...launcher, birth: '2026-12-10T11:00:00Z' } }, shutdown, [], []],
    [{ ...before, cdpPort: 9322 }, shutdown, [], []],
    [before, { ...shutdown, exitCode: 1 }, [], []], [before, { ...shutdown, signal: 'SIGTERM' }, [], []],
    [before, { ...shutdown, observed: [] }, [], []], [before, shutdown, [launcher], []],
    [before, shutdown, [], [99]], [before, { ...shutdown, remaining: [launcher] }, [], []],
  ]) assert.throws(() => retireDiagnosticLauncher(checkpoint, before, current, quit, rows, ports));
});

test('visible Close uses one native mouse sequence and accepts disconnect only after release was written', async () => {
  for (const mode of ['ack', 'closed-after-write', 'closed-before-write', 'application-error', 'missing']) {
    const calls = [];
    const action = () => clickDiagnosticWindowClose({
      evaluate: async expression => { assert(expression.includes('button[aria-label="Close"]'));
        assert(!expression.includes('windowControls')); return mode === 'missing' ? null : { x: 10, y: 20 }; },
      send: async (method, input, written) => {
        calls.push({ method, ...input });
        if (input.type === 'mouseReleased') {
          if (mode === 'closed-before-write') throw new Error('CDP connection closed');
          written();
          if (mode === 'closed-after-write') throw new Error('CDP connection closed');
          if (mode === 'application-error') throw new Error('TEST quit refused');
        } else written();
      },
    });
    if (mode === 'ack' || mode === 'closed-after-write')
      assert.equal(await action(), mode === 'ack' ? 'acknowledged' : 'target-closed-before-reply');
    else await assert.rejects(action());
    assert.deepEqual(calls.map(row => row.type), mode === 'missing' ? [] : ['mousePressed', 'mouseReleased']);
    assert(calls.every(row => row.method === 'Input.dispatchMouseEvent' && row.x === 10 && row.y === 20));
  }
});

test('OS process and listener output parsing fails closed', () => {
  assert.deepEqual(
    parseWindowsProcesses('\uFEFF{"pid":42,"parent":1,"birth":"2026-09-10T01:02:03.1234567Z"}'),
    [{ pid: 42, parent: 1, birth: '2026-09-10T01:02:03.1234567Z' }]
  );
  assert.deepEqual(parseWindowsProcesses('[]'), []);
  assert.equal(
    parseUnixProcesses(' 42  1 Thu Sep 10 01:02:03 2026\n')[0].birth,
    'Thu Sep 10 01:02:03 2026'
  );
  assert.deepEqual(parseListeners('42\r\n42\r\n99\r\n'), [42, 99]);
  assert.throws(() => parseWindowsProcesses('{"pid":42,"parent":1}'));
  assert.throws(() => parseUnixProcesses('garbage'));
  assert.throws(() => parseListeners('not a pid'));
});
test('captured PID census rejects unknown birth without rejecting unrelated system rows', () => {
  const known = { pid: 42, parent: 1, birth: '2026-09-10T01:02:03.1234567Z' };
  const system = { pid: 0, parent: 0, birth: null };
  assert.deepEqual(parseWindowsProcesses(JSON.stringify([system, known]), [42]), [known]);
  assert.deepEqual(parseWindowsProcesses(JSON.stringify([system]), [42]), []);
  assert.deepEqual(parseWindowsProcesses(JSON.stringify([system, known]), []), [known]);
  const reused = { ...known, birth: '2026-09-10T01:02:04.1234567Z' };
  assert.deepEqual(parseWindowsProcesses(JSON.stringify([system, reused]), [42]), [reused]);
  for (const birth of [null, undefined, '', 'unavailable', 123]) {
    assert.throws(() => parseWindowsProcesses(
      JSON.stringify([system, { ...known, birth }]), [42]), /Invalid OS process birth identity/);
  }
  const history = Array.from({ length: 501 }, (_, index) => index + 1);
  assert.deepEqual(parseWindowsProcesses('[]', history), []);
  assert.throws(() => parseWindowsProcesses(
    JSON.stringify([{ pid: 501, parent: 1, birth: null }]), history
  ), /Invalid OS process birth identity/);
});
test('captured PID census validates positive integers before an OS read', () => {
  for (const requiredPids of [null, {}, '42', [0], [-1], [1.5], [Number.MAX_SAFE_INTEGER + 1],
    ['42; exit 0']]) {
    assert.throws(() => processes(requiredPids), /Invalid required process PIDs/);
    assert.throws(() => parseWindowsProcesses('[]', requiredPids), /Invalid required process PIDs/);
  }
});
test('one fresh Windows interpreter retains ordered original process and listener observations', () => {
  const launcher = { pid: 42, parent: 1, birth: '2026-09-10T01:00:00.0000000Z', executable: 'C:\\TEST\\app.exe' };
  const child = { pid: 43, parent: 42, birth: '2026-09-10T01:00:00.0000001Z' };
  const processQuery = "@(Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CreationDate,ExecutablePath | Where-Object CreationDate | ForEach-Object { [pscustomobject]@{pid=[int]$_.ProcessId; parent=[int]$_.ParentProcessId; birth=$_.CreationDate.ToUniversalTime().ToString('o'); executable=$_.ExecutablePath} }) | ConvertTo-Json -Compress";
  const listenerQuery = "Get-CimInstance -Namespace 'Root\\StandardCimv2' -ClassName MSFT_NetTCPConnection -Filter \"LocalPort = 9222 AND State = 2\" | Select-Object -ExpandProperty OwningProcess";
  let calls = 0;
  const execute = script => {
    calls++;
    assert.equal(script.split(processQuery).length, 2);
    assert.equal(script.split(listenerQuery).length, 2);
    assert(script.indexOf(processQuery) < script.indexOf(listenerQuery));
    return '\uFEFF' + JSON.stringify(calls === 1
      ? { processes: '\uFEFF' + JSON.stringify(launcher), listeners: '42\r\n42\r\n' }
      : { processes: JSON.stringify([launcher, child]), listeners: '43\r\n43\r\n' });
  };
  const first = windowsProcessListenerSnapshot(undefined, execute);
  assert.equal(calls, 1);
  assert.deepEqual(first, { processes: [launcher], listeners: [42] });
  const second = windowsProcessListenerSnapshot(undefined, execute);
  assert.equal(calls, 2);
  assert.deepEqual(second, { processes: [launcher, child], listeners: [43] });
  const tree = ownedTree(second.processes, launcher);
  sameIdentity(child, tree.find(row => row.pid === child.pid));
  assertListenerOwnership(second.listeners, tree);
  assert.throws(() => ownedTree(second.processes, { ...launcher, birth: 'reused' }));
  assert.throws(() => sameIdentity(child, { ...child, birth: 'reused' }));
  assert.throws(() => assertListenerOwnership([99], tree));
  assert.throws(() => assertListenerOwnership([43, 99], tree));
  assert.throws(() => assertListenerOwnership([], tree));
});
test('combined Windows observations reject malformed envelopes and preserve executor failure', () => {
  let calls = 0;
  const empty = () => { calls++; return JSON.stringify({ processes: '', listeners: '' }); };
  for (const port of [0, 1023, 65536, 1.5, NaN, '9222'])
    assert.throws(() => windowsProcessListenerSnapshot(port, empty));
  assert.equal(calls, 0, 'invalid port refuses before any observation');
  assert.deepEqual(windowsProcessListenerSnapshot(9222, empty), { processes: [], listeners: [] });
  assert.equal(calls, 1);
  const invalid = [null, [], 1, {}, { processes: '[]' }, { listeners: '' },
    { processes: '[]', listeners: '', extra: true }, { processes: [], listeners: '' },
    { processes: '[]', listeners: null }, { processes: 'not JSON', listeners: '' },
    { processes: '{"pid":42,"parent":1}', listeners: '' },
    { processes: '[{"pid":"42","parent":1,"birth":"TEST"}]', listeners: '' },
    { processes: '[]', listeners: 'not a pid' }, { processes: '[]', listeners: '0' }];
  for (const value of invalid) {
    let attempts = 0;
    assert.throws(() => windowsProcessListenerSnapshot(9222, () => { attempts++; return JSON.stringify(value); }));
    assert.equal(attempts, 1, 'invalid observation is never retried');
  }
  assert.throws(() => windowsProcessListenerSnapshot(9222, () => ''));
  const failure = new Error('TEST original interpreter failure');
  let attempts = 0;
  assert.throws(() => windowsProcessListenerSnapshot(9222, () => { attempts++; throw failure; }), error => error === failure);
  assert.equal(attempts, 1, 'executor failure is preserved without fallback');
});
test('ownership rejects stale launchers, reused child PIDs and unrelated listeners', () => {
  const launcher = { pid: 42, parent: 1, birth: '2026-09-10T01:00:00.0000000Z' };
  const child = { pid: 43, parent: 42, birth: '2026-09-10T01:00:00.0000001Z' };
  const tree = ownedTree(
    [launcher, child, { pid: 99, parent: 1, birth: '2026-09-10T01:00:01.0000000Z' }],
    launcher
  );
  assert.deepEqual(tree, [launcher, child]);
  const stale = { pid: 90, parent: 43, birth: '2026-09-10T01:00:00.0000000Z' };
  assert.deepEqual(ownedTree([launcher, child, stale], launcher), [launcher, child]);
  assert.deepEqual(
    ownedTree(
      [launcher, { ...stale, parent: 42, birth: '2026-09-09T00:00:00.0000000Z' }],
      launcher
    ),
    [launcher]
  );
  assertListenerOwnership([43], tree);
  for (const ids of [[], [99], [43, 99], [42]])
    assert.throws(() => assertListenerOwnership(ids, tree));
  assert.throws(() => ownedTree([{ ...launcher, birth: 'reused' }, child], launcher));
  assert.throws(() => ownedTree([child], launcher));
  assert.throws(() => sameIdentity(child, { ...child, birth: 'reused' }));
});
test('native shims quote absolute paths with spaces and reject expansion syntax', () => {
  const shim = fixtureShim(
    'C:\\Program Files\\node.exe',
    'C:\\test & fixture\\fixture.cjs',
    'opencode',
    'win32'
  );
  assert(
    shim.includes('"C:\\Program Files\\node.exe" "C:\\test & fixture\\fixture.cjs" opencode %*')
  );
  assert(shim.includes('DisableDelayedExpansion'));
  assert.throws(() => fixtureShim('C:\\%evil%\\node.exe', 'C:\\fixture.cjs', 'opencode', 'win32'));
  assert.throws(() => fixtureShim('/node', '/fixture', 'agent', 'linux'));
  assert.equal(launchCommand('win32').args[0], '/d');
});
test('isolated CDP port stays bound to the selected dev launcher', async () => {
  const port = await allocateIsolatedCdpPort();
  assert(Number.isSafeInteger(port) && port >= 1024 && port <= 65535);
  await assertPortAvailable(port);
  assert.deepEqual(launchCommand('linux', port), {
    command: 'pnpm', args: ['dev', '--remoteDebuggingPort', String(port), '--noSandbox'],
  });
  assert.equal(launchCommand('win32', port).args.at(-1), `pnpm dev --remoteDebuggingPort ${port} --noSandbox`);
  assert.throws(() => launchCommand('win32', 0));
});
test('environment drops inherited provider/config and runtime overrides', () => {
  const data = {
    home: '/test/home',
    temp: '/test/tmp',
    bin: '/test/bin',
    userData: '/test/user',
    node: '/node',
    opencode: '/test/opencode',
    orchestrator: '/test/orchestrator',
  };
  const env = isolatedEnvironment(data, {
    Path: '/tools',
    ProgramFiles: 'C:\\Program Files',
    PSModulePath: 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\Modules',
    ProgramData: 'C:\\ProgramData', ALLUSERSPROFILE: 'C:\\ProgramData', SystemDrive: 'C:',
    VSINSTALLDIR: 'C:\\Build\\VS', VCToolsInstallDir: 'C:\\Build\\MSVC',
    WindowsSdkDir: 'C:\\Build\\SDK', INCLUDE: 'C:\\Build\\include', LIB: 'C:\\Build\\lib',
    SOME_UNRELATED_CREDENTIAL: 'private', HOME: '/real-home',
    OPENAI_API_KEY: 'secret',
    OPENCODE_CONFIG: '/real',
    CLAUDE_DEV_RUNTIME_ROOT: '/real',
    CLAUDE_AGENT_TEAMS_ORCHESTRATOR_CLI_PATH: '/real/orchestrator',
    CLAUDE_CLI_PATH: '/real/claude',
    NODE_OPTIONS: '--require evil',
    LEGACY_DESKTOP_STARTUP_DIAGNOSTICS: 'TEST-inherited-value',
    APPDATA: '/real',
  });
  assert.equal(env.ProgramFiles, 'C:\\Program Files');
  assert.equal(env.PSModulePath, 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\Modules');
  for (const key of ['ProgramData', 'ALLUSERSPROFILE', 'SystemDrive', 'VSINSTALLDIR',
    'VCToolsInstallDir', 'WindowsSdkDir', 'INCLUDE', 'LIB']) assert.equal(typeof env[key], 'string');
  assert.equal(env.SOME_UNRELATED_CREDENTIAL, undefined);
  assert.equal(env.OPENAI_API_KEY, undefined);
  assert.equal(env.OPENCODE_CONFIG, undefined);
  assert.equal(env.NODE_OPTIONS, undefined);
  assert.equal(env.CLAUDE_DEV_RUNTIME_ROOT, undefined);
  assert.equal(env.CLAUDE_AGENT_TEAMS_ORCHESTRATOR_CLI_PATH, undefined);
  assert.equal(env.CLAUDE_CLI_PATH, undefined);
  assert.equal(env.LEGACY_DESKTOP_STARTUP_DIAGNOSTICS, '1');
  assert.equal(env.OPENCODE_BIN_PATH, data.opencode);
  assert.equal(env.HOME, data.home);
  assert(env.APPDATA.startsWith(path.normalize(data.home)));
  const fixture = { ...data, platform: 'linux', fixture: '/test/fixture.cjs' };
  const foreign = { NODE_OPTIONS: '--require evil --inspect=0 --max-old-space-size=8192' };
  assert.equal(isolatedEnvironment(fixture, foreign).NODE_OPTIONS,
    process.platform === 'linux' ? '--max-old-space-size=4096' : undefined);
  for (const patch of [{ packaged: true }, { realRuntime: true }, { fixture: undefined },
    { platform: 'darwin' }, { platform: 'win32' }])
    assert.equal(isolatedEnvironment({ ...fixture, ...patch }, foreign).NODE_OPTIONS, undefined);
});

const cmakeDiagnosticCache = 'CMAKE_CACHE_MAJOR_VERSION:INTERNAL=4\nCMAKE_CACHE_MINOR_VERSION:INTERNAL=5\n' +
  'CMAKE_CACHE_PATCH_VERSION:INTERNAL=0\nCMAKE_GENERATOR:INTERNAL=Visual Studio 18 2026\n';
const cmakeDiagnosticLog = (output, kind = 'message-v1', outcome = 'failed') =>
  '---\nevents:\n  -\n    kind: "' + kind + '"\n    message: |\n' +
  '      Compiling the CXX compiler identification source file "CMakeCXXCompilerId.cpp" ' + outcome + '.\n' +
  '      ' + output + '\n...\n';
test('Windows configure details use only the last original CXX document and closed metadata', () => {
  const secret = 'DO_NOT_COPY_THIS_SECRET';
  const cache = cmakeDiagnosticCache + 'CMAKE_COMMAND:INTERNAL=C:\\private\\' + secret + '\\cmake.exe\n';
  const log = cmakeDiagnosticLog('error MSB8020: old toolset') +
    cmakeDiagnosticLog('error MSB4019: ' + secret);
  const value = projectWindowsConfigureDetails(cache, log,
    '-- Building for: Visual Studio 18 2026\n-- The CXX compiler identification is MSVC 19.52.37029.0\n');
  assert.equal(value.cacheObserved, true); assert.equal(value.configureLogObserved, true);
  assert.equal(value.generator, 'vs18-2026'); assert.equal(value.cacheGenerator, 'vs18-2026');
  assert.equal(value.cmakeVersion, '4.5.0'); assert.equal(value.compilerVersion, '19.52.37029.0');
  assert.equal(value.compilerIdOutcome, 'failed');
  assert.deepEqual(value.diagnosticCodes, [{ family: 'msbuild', code: 4019 }]);
  assert.equal(value.diagnosticOverflow, false); assert.equal(value.diagnosticUnknown, false);
  const stored = { ...projectWindowsBuildResult(''), details: value, secret };
  const before = structuredClone(stored), projected = projectStoredWindowsBuildDiagnostic(stored);
  assert.deepEqual(stored, before); assert.deepEqual(projected.details, value);
  assert(!JSON.stringify(projected).includes(secret)); assert(!JSON.stringify(projected).includes('private'));
});
test('Windows configure details keep ambiguous, unknown, malformed and overflowing evidence distinct', () => {
  const duplicate = cmakeDiagnosticCache + 'CMAKE_GENERATOR:INTERNAL=Ninja\n';
  const value = projectWindowsConfigureDetails(duplicate,
    cmakeDiagnosticLog('error MSB4019: unknown', 'message-v2'),
    '-- Building for: Ninja\n-- Building for: Visual Studio 18 2026\n');
  assert.equal(value.cacheGenerator, 'ambiguous'); assert.equal(value.generator, 'ambiguous');
  assert.equal(value.compilerIdOutcome, 'unobserved'); assert.equal(value.diagnosticUnknown, true);
  assert.equal(projectWindowsConfigureDetails(cmakeDiagnosticCache.replace('PATCH_VERSION:INTERNAL=0',
    'PATCH_VERSION:INTERNAL=private'), '', '').cmakeVersion, null);
  const codes = projectWindowsConfigureDetails('', cmakeDiagnosticLog(
    'error MSB4019: one\n      error MSB4019: repeated\n      error C1083: two\n' +
    '      error LNK1104: three\n      error MSB8020: four\n      error MSB8036: five'), '');
  assert.equal(codes.diagnosticCodes.length, 4); assert.equal(codes.diagnosticOverflow, true);
  assert.deepEqual(codes.diagnosticCodes.map(row => row.family), ['msbuild', 'compiler', 'linker', 'msbuild']);
  const mixed = projectWindowsConfigureDetails('', cmakeDiagnosticLog('error MSB4019: one').replace('...\n', '') +
    cmakeDiagnosticLog('none', 'message-v1', 'succeeded').replace('---\nevents:\n', ''), '');
  assert.equal(mixed.compilerIdOutcome, 'ambiguous'); assert.equal(mixed.diagnosticUnknown, true);
  const poisoned = { ...codes, cmakeVersion: 'private-secret', diagnosticCodes: [{ family: 'path', code: 1 }] };
  assert.equal(projectStoredWindowsBuildDiagnostic({ diagnosticOnly: true, details: poisoned }).details, null);
  const hostile = { toString() { throw new Error('must not coerce'); } };
  assert.equal(projectWindowsConfigureDetails(hostile, hostile, hostile).compilerIdOutcome, 'unobserved');
});
test('MSB4018 context retains only known task and exception types from the final CXX document', () => {
  const secret = 'PRIVATE_NOT_FOR_DIAGNOSTICS', known = 'System.IO.DirectoryNotFoundException';
  const failure = 'error MSB4018: The "CL" task failed unexpectedly.\n      error MSB4018: ' +
    known + ': C:\\private\\' + secret;
  const value = projectWindowsConfigureDetails(cmakeDiagnosticCache, cmakeDiagnosticLog(failure), '');
  assert.equal(value.compilerIdTask, 'CL'); assert.deepEqual(value.exceptionKinds, [known]);
  const retained = projectStoredWindowsBuildDiagnostic({ diagnosticOnly: true, details: value }).details;
  assert.deepEqual(retained, value); assert(!JSON.stringify(retained).includes(secret));
  for (const log of [cmakeDiagnosticLog(failure, 'message-v2'),
    cmakeDiagnosticLog(failure).replace('CMakeCXXCompilerId.cpp', 'CMakeCCompilerId.c'),
    cmakeDiagnosticLog(failure) + cmakeDiagnosticLog('error MSB4019: later'),
    cmakeDiagnosticLog('error MSB4018: The "' + secret + '" task failed unexpectedly. ' + secret)]) {
    const projected = projectWindowsConfigureDetails('', log, '');
    assert.equal(projected.compilerIdTask, 'unknown'); assert.equal(projected.exceptionKinds, null);
    assert(!JSON.stringify(projected).includes(secret));
  }
  const multiple = projectWindowsConfigureDetails('', cmakeDiagnosticLog(failure +
    '\n      error MSB4018: The "Link" task failed unexpectedly.'), '');
  assert.equal(multiple.compilerIdTask, 'unknown'); assert.deepEqual(multiple.exceptionKinds, [known]);
  for (const fields of [{}, { compilerIdTask: secret, exceptionKinds: [secret] },
    { compilerIdTask: null, exceptionKinds: Array(5).fill(known) },
    { exceptionKinds: [known, known] }]) {
    const old = { ...value }; delete old.compilerIdTask; delete old.exceptionKinds;
    const projected = projectStoredWindowsBuildDiagnostic({ diagnosticOnly: true,
      details: { ...old, ...fields } }).details;
    assert.equal(projected.compilerIdTask, 'unknown'); assert.equal(projected.exceptionKinds, null);
    assert.deepEqual(projected.diagnosticCodes, value.diagnosticCodes);
  }
  const overflow = projectWindowsConfigureDetails('', cmakeDiagnosticLog(failure +
    '\n      System.IO.FileNotFoundException: x System.UnauthorizedAccessException: x ' +
    'System.ArgumentNullException: x System.ArgumentException: x'), '');
  assert.equal(overflow.exceptionKinds.length, 4);
});

test('MSB4018 context retains bounded header hashes and explicitly observed HRESULTs', () => {
  const secret = 'PRIVATE_NOT_FOR_DIAGNOSTICS', outer = 'System.TypeLoadException';
  const inner = 'Private.' + secret + 'Exception';
  const digest = type => createHash('sha256').update(type).digest('hex');
  const failure = 'error MSB4018: The "CL" task failed unexpectedly.\n' +
    '      C:\\private\\' + secret + '.proj(1): error MSB4018: ' + outer +
    ': private message (Exception from HRESULT: 0x8007007E)\n' +
    '      error MSB4018: ---> ' + inner + ' (0x80131621): ' + secret;
  const value = projectWindowsConfigureDetails(cmakeDiagnosticCache, cmakeDiagnosticLog(failure), '');
  assert.equal(value.exceptionKinds, null);
  assert.deepEqual(value.exceptionTypeHashes, [digest(outer), digest(inner)]);
  assert.deepEqual(value.exceptionHResults, [0x8007007e, 0x80131621]);
  const stored = projectStoredWindowsBuildDiagnostic({ diagnosticOnly: true, details: value });
  assert.deepEqual(stored.details, value);
  for (const text of [secret, outer, inner, 'private message', 'C:\\private'])
    assert(!JSON.stringify(stored).includes(text));
  const nested = projectWindowsConfigureDetails('', cmakeDiagnosticLog(
    'error MSB4018: System.Exception: outer ---> ' + outer + ': inner'), '');
  assert.deepEqual(nested.exceptionTypeHashes, [digest('System.Exception'), digest(outer)]);
  assert.deepEqual(nested.exceptionHResults, []);
});

test('MSB4018 context excludes type references, arbitrary hex and other compiler events', () => {
  const type = 'System.TypeLoadException', digest = createHash('sha256').update(type).digest('hex');
  const header = 'error MSB4018: ' + type + ': message';
  const references = 'error MSB4018: message mentions ' + type + ': HRESULT: 0x8007007E\n' +
    '      error MSB4018:    at Private.Method(' + type + ') HRESULT: 0x8007007E\n' +
    '      error MSB4018: "' + type + ': HRESULT: 0x8007007E"';
  const overlong = Array(5).fill('A'.repeat(64)).join('.') + '.PrivateException';
  for (const log of [cmakeDiagnosticLog(references), cmakeDiagnosticLog(header, 'message-v2'),
    cmakeDiagnosticLog(header).replace('CMakeCXXCompilerId.cpp', 'CMakeCCompilerId.c'),
    cmakeDiagnosticLog(header) + cmakeDiagnosticLog('error MSB4019: later'),
    cmakeDiagnosticLog(header.replace('MSB4018', 'MSB4019')),
    cmakeDiagnosticLog('error MSB4018: ' + overlong + ': HRESULT: 0x8007007E')]) {
    const value = projectWindowsConfigureDetails('', log, '');
    assert.deepEqual(value.exceptionTypeHashes, []); assert.deepEqual(value.exceptionHResults, []);
  }
  const value = projectWindowsConfigureDetails('', cmakeDiagnosticLog(header +
    ' mentions Private.OtherException: C:\\private\\0x8007007E; raw 0x8007007E\n' +
    '      error MSB4018:    at Private.Method() HRESULT: 0x8007007E'), '');
  assert.deepEqual(value.exceptionTypeHashes, [digest]); assert.deepEqual(value.exceptionHResults, []);
  for (const code of ['0x8007007', '0x8007007EE', '0x8007007Eg', '-2147024770']) {
    assert.deepEqual(projectWindowsConfigureDetails('', cmakeDiagnosticLog(header +
      ' HRESULT: ' + code), '').exceptionHResults, []);
  }
});

test('MSB4018 context deduplicates each four-item limit and marks a fifth observation', () => {
  const row = index => 'error MSB4018: Private.Type' + index +
    'Exception (0x' + (0x80070000 + index).toString(16) + '): private';
  const firstFour = Array.from({ length: 4 }, (_, index) => row(index));
  const project = rows => projectWindowsConfigureDetails('', cmakeDiagnosticLog(rows.join('\n      ')), '');
  const value = project([...firstFour, ...firstFour]);
  assert.equal(value.exceptionTypeHashes.length, 4); assert.equal(value.exceptionHResults.length, 4);
  assert.equal(value.diagnosticOverflow, false);
  const overflow = project([...firstFour, row(4)]);
  assert.deepEqual(overflow.exceptionTypeHashes, value.exceptionTypeHashes);
  assert.deepEqual(overflow.exceptionHResults, value.exceptionHResults);
  assert.equal(overflow.diagnosticOverflow, true);
  const typesOnly = project([...firstFour, row(4)].map(line => line.replace(/ \(0x[\da-f]{8}\)/, '')));
  assert.equal(typesOnly.exceptionTypeHashes.length, 4); assert.deepEqual(typesOnly.exceptionHResults, []);
  assert.equal(typesOnly.diagnosticOverflow, true);
  const codesOnly = project(['error MSB4018: System.Exception: ' +
    Array.from({ length: 5 }, (_, index) => 'HRESULT: 0x' + (0x80070000 + index).toString(16)).join(' ')]);
  assert.equal(codesOnly.exceptionTypeHashes.length, 1); assert.equal(codesOnly.exceptionHResults.length, 4);
  assert.equal(codesOnly.diagnosticOverflow, true);
});

test('MSB4018 context reprojects legacy, empty and malformed exception fields distinctly', () => {
  const value = projectWindowsConfigureDetails('', cmakeDiagnosticLog('error MSB4018: private'), '');
  assert.deepEqual(value.exceptionTypeHashes, []); assert.deepEqual(value.exceptionHResults, []);
  const project = fields => projectStoredWindowsBuildDiagnostic({ diagnosticOnly: true,
    details: { ...value, ...fields } }).details;
  const old = { ...value }; delete old.exceptionTypeHashes; delete old.exceptionHResults;
  const legacy = projectStoredWindowsBuildDiagnostic({ diagnosticOnly: true, details: old }).details;
  assert.equal(legacy.exceptionTypeHashes, null); assert.equal(legacy.exceptionHResults, null);
  assert.deepEqual(project({}).exceptionTypeHashes, []); assert.deepEqual(project({}).exceptionHResults, []);
  const hash = 'a'.repeat(64);
  for (const invalid of [null, {}, hash, [hash.toUpperCase()], ['a'.repeat(63)], [hash, hash],
    [hash, 'private'], Array(5).fill(hash), Array(1)]) {
    const result = project({ exceptionTypeHashes: invalid });
    assert.equal(result.exceptionTypeHashes, null); assert.deepEqual(result.exceptionHResults, []);
  }
  for (const invalid of [null, {}, 1, [-1], [2 ** 32], [0.5], [NaN], [Infinity], ['2147942526'],
    [1, 1], [0, 1, 2, 3, 4], Array(1)]) {
    const result = project({ exceptionHResults: invalid });
    assert.equal(result.exceptionHResults, null); assert.deepEqual(result.exceptionTypeHashes, []);
  }
  const fields = { exceptionTypeHashes: [hash], exceptionHResults: [0, 0xffffffff] };
  const retained = project(fields);
  assert.deepEqual(retained.exceptionTypeHashes, fields.exceptionTypeHashes);
  assert.deepEqual(retained.exceptionHResults, fields.exceptionHResults);
  retained.exceptionTypeHashes.push(hash); retained.exceptionHResults.push(1);
  assert.equal(fields.exceptionTypeHashes.length, 1); assert.equal(fields.exceptionHResults.length, 2);
});

test('Windows generated file reads retain fresh original bounds and refuse stale or linked evidence', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'TEST-windows-configure-'));
  const cache = path.join(root, 'CMakeCache.txt'), log = path.join(root, 'CMakeFiles/CMakeConfigureLog.yaml');
  const birth = new Date(Date.now() - 60000).toISOString();
  try {
    await mkdir(path.dirname(log));
    const cacheBytes = Buffer.from(cmakeDiagnosticCache.padEnd(65536));
    const originalLog = cmakeDiagnosticLog('error MSB4019: private-secret');
    const logBytes = Buffer.from(originalLog.padEnd(2 * 1024 * 1024));
    await writeFile(cache, cacheBytes); await writeFile(log, logBytes);
    const value = await readWindowsConfigureDetails(root, birth, '');
    assert.equal(value.cacheObserved, true); assert.equal(value.configureLogObserved, true);
    assert.deepEqual(value.diagnosticCodes, [{ family: 'msbuild', code: 4019 }]);
    assert.deepEqual(readFileSync(cache), cacheBytes); assert.deepEqual(readFileSync(log), logBytes);
    await writeFile(cache, Buffer.concat([cacheBytes, Buffer.from(' ')]));
    assert.equal((await readWindowsConfigureDetails(root, birth, '')).cacheObserved, false);
    await writeFile(cache, cacheBytes); await utimes(cache, new Date(0), new Date(0));
    assert.equal((await readWindowsConfigureDetails(root, birth, '')).cacheObserved, false);
    await writeFile(cache, cacheBytes); await link(cache, path.join(root, 'linked-cache'));
    assert.equal((await readWindowsConfigureDetails(root, birth, '')).cacheObserved, false);
    await writeFile(log, Buffer.concat([logBytes, Buffer.from(' ')]));
    assert.equal((await readWindowsConfigureDetails(root, birth, '')).configureLogObserved, false);
    const invalidBirth = await readWindowsConfigureDetails(root, 'not-a-birth', '');
    assert.equal(invalidBirth.cacheObserved, false); assert.equal(invalidBirth.configureLogObserved, false);
    assert(!JSON.stringify(value).includes('private-secret'));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('packaged Anthropic failure projects original phase and static error after cleanup without private data', () => {
  const secret = 'DO_NOT_COPY_THIS_SECRET';
  const value = { steps: [{ step: 'settings-fields-entered', token: secret },
    { step: 'connection-method-radio-invariant', endpoint: secret },
    { step: 'owned-processes-stopped', pid: 123 }, { step: 'test-profile-removed', path: secret }],
    error: 'Error: Timed out: Settings verified status\n    at ' + secret, cleanupError: secret };
  const before = structuredClone(value), projected = projectPackagedStatusFailure(value);
  assert.deepEqual(value, before);
  assert.deepEqual(projected, { diagnosticOnly: true, lastPhase: 'connection-method-radio-invariant',
    errorKind: 'timeout', failureSite: 'settings-status', cleanupError: true });
  assert(!JSON.stringify(projected).includes(secret)); assert(!JSON.stringify(projected).includes('123'));
  const assertion = projectPackagedStatusFailure({ steps: [{ step: 'create-team-model-selected' }],
    error: 'AssertionError [ERR_ASSERTION]: The existing direct-credential diagnostic did not finish' });
  assert.equal(assertion.errorKind, 'assertion'); assert.equal(assertion.failureSite, 'credential-diagnostic');
  const cleanup = projectPackagedStatusFailure({ steps: [{ step: 'selected-model-preflight-complete' },
    { step: 'test-profile-removed' }], cleanupError: '' });
  assert.equal(cleanup.lastPhase, 'selected-model-preflight-complete');
  assert.equal(cleanup.errorKind, 'unobserved'); assert.equal(cleanup.cleanupError, true);
});
test('packaged Anthropic failure preserves unknown and bounded inputs without coercion or secret output', () => {
  const secret = 'DO_NOT_COPY_THIS_SECRET';
  const dynamic = projectPackagedStatusFailure({ steps: [{ step: 'settings-fields-entered' }],
    error: 'Error: Timed out: input ' + secret });
  assert.equal(dynamic.errorKind, 'timeout'); assert.equal(dynamic.failureSite, 'unknown');
  assert(!JSON.stringify(dynamic).includes(secret));
  const hostile = { toString() { throw new Error('must not coerce'); } };
  const unknown = projectPackagedStatusFailure({ steps: [{ step: hostile }], error: hostile });
  assert.equal(unknown.lastPhase, 'unknown'); assert.equal(unknown.failureSite, 'unknown');
  assert.equal(projectPackagedStatusFailure({ steps: Array(33).fill({ step: 'startup-ready' }),
    error: 'x'.repeat(32769) }).lastPhase, 'unknown');
  assert.equal(projectPackagedStatusFailure({ steps: [], error: 'x'.repeat(32769) }).errorKind, 'other');
  assert.equal(projectPackagedStatusFailure({ steps: [], error: 'я'.repeat(16385) }).errorKind, 'other');
  assert.equal(projectPackagedStatusFailure({ steps: [], error: 'Error: CDP timeout: Runtime.evaluate' }).errorKind, 'cdp');
  for (const value of [null, [], secret]) assert.equal(projectPackagedStatusFailure(value), null);
});

test('packaged Anthropic failure line carries only closed Host probe launch codes', () => {
  const secret = 'C:\\Users\\DO_NOT_COPY';
  const projected = projectPackagedStatusFailure({ steps: [{ step: 'create-team-model-selected' }],
    error: 'AssertionError [ERR_ASSERTION]: The existing direct-credential diagnostic did not finish',
    createCheckDiagnostics: { claudeStages: [
      { stage: 'host-probe-launch', code: 'claude.launch.error-ENOENT' },
      { stage: 'host-probe-launch', code: secret },
      { stage: 'host-probe', code: 'claude.launch.refused' },
      { stage: 'host-probe-launch', code: 'claude.launch.exit-ntstatus-c0000135' }] } });
  assert.deepEqual(projected.claudeLaunch, ['claude.launch.error-ENOENT', 'claude.launch.exit-ntstatus-c0000135']);
  assert(!JSON.stringify(projected).includes('DO_NOT_COPY'));
  assert(!('claudeLaunch' in projectPackagedStatusFailure({ steps: [], error: 'x', createCheckDiagnostics: 5 })));
});

async function packagedAnthropicModelEndpoint(t) {
  const source = readFileSync(new URL('../anthropic-compatible-status/run-packaged.mjs', import.meta.url), 'utf8');
  const begin = '  mock = createServer((req, res) => {';
  const finish = '  await new Promise((resolve) => mock.listen';
  const start = source.indexOf(begin), end = source.indexOf(finish, start);
  assert(start >= 0 && start === source.lastIndexOf(begin) && end > start);
  const selected = source.match(/^const model = '([^']+)';$/m);
  assert(selected, 'original selected model is retained');
  const token = 'TEST-owned-compatible-status-token', model = selected[1];
  const evidence = { requests: [] };
  const server = runInThisContext(`(createServer, token, model, evidence) => {
    let mock;
    ${source.slice(start, end)}
    return mock;
  }`)(createServer, token, model, evidence);
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject); server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address(); assert(address && typeof address === 'object');
  const send = (body, options = {}) => new Promise((resolve, reject) => {
    const client = requestHttp({ hostname: '127.0.0.1', port: address.port,
      path: options.path ?? '/v1/messages', method: options.method ?? 'POST', agent: false,
      headers: { authorization: options.authorization ?? `Bearer ${token}`,
        'content-type': 'application/json' } }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.once('error', reject);
      response.once('end', () => resolve({ status: response.statusCode,
        contentType: response.headers['content-type'], body: Buffer.concat(chunks).toString('utf8') }));
    });
    client.once('error', reject);
    client.end(typeof body === 'string' ? body : JSON.stringify(body));
  });
  const probe = { model, stream: true, tools: [], messages: [{ role: 'user',
    content: 'Reply only OK. Do not use tools, access files or run commands.' }] };
  return { send, probe, evidence, model, token };
}

test('packaged Anthropic selected-model handler returns real finite HTTP text and terminal usage', { timeout: 10000 }, async (t) => {
  const f = await packagedAnthropicModelEndpoint(t);
  const catalog = await f.send('', { method: 'GET', path: '/v1/models' });
  assert.equal(catalog.status, 200);
  assert.deepEqual(JSON.parse(catalog.body).data, [{ id: f.model, object: 'model', display_name: f.model }]);
  const reply = await f.send(f.probe);
  assert.equal(reply.status, 200);
  assert.equal(reply.contentType, 'text/event-stream');
  const frames = reply.body.trim().split('\n\n').map((frame) => {
    const lines = frame.split('\n'); assert.equal(lines.length, 2);
    const data = JSON.parse(lines[1].slice('data: '.length));
    assert.equal(lines[0], `event: ${data.type}`); return data;
  });
  assert.deepEqual(frames, [
    { type: 'message_start', message: { id: 'msg_TEST_status_1', type: 'message', role: 'assistant',
      model: f.model, content: [], stop_reason: null, stop_sequence: null,
      usage: { input_tokens: 20, output_tokens: 0 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'OK' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 2 } },
    { type: 'message_stop' },
  ]);
  assert.equal(f.evidence.requests.at(-1).authorized, true);
  assert.equal(f.evidence.requests.at(-1).probeAccepted, true);
});

test('packaged Anthropic finite model response preserves auth and unrelated-request refusal', { timeout: 10000 }, async (t) => {
  const f = await packagedAnthropicModelEndpoint(t);
  assert.equal((await f.send(f.probe, { authorization: 'Bearer TEST-foreign' })).status, 401);
  for (const patch of [{ model: 'TEST-other-model' }, { stream: false }, { tools: [{ name: 'Bash' }] },
    { messages: [{ role: 'user', content: 'Create a Team and perform business work.' }] },
    { messages: [{ role: 'user', content: [{ type: 'tool_result', content: f.probe.messages[0].content }] }] }])
    assert.equal((await f.send({ ...f.probe, ...patch })).status, 404);
  assert.equal((await f.send('{')).status, 400);
  assert.equal((await f.send(JSON.stringify(f.probe) + ' '.repeat(65536))).status, 413);
  assert.equal(f.evidence.requests.some((row) => row.probeAccepted), false);
  assert.equal((await f.send(f.probe)).status, 200, 'refused requests do not consume the finite probe budget');
});

test('packaged Anthropic original handler bounds accepted probe turns and keeps the SDK text envelope', { timeout: 10000 }, async (t) => {
  const f = await packagedAnthropicModelEndpoint(t);
  const wrapped = { ...f.probe, messages: [{ role: 'user', content: [
    { type: 'text', text: '<system-reminder>TEST SDK context</system-reminder>' },
    { type: 'text', text: f.probe.messages[0].content },
  ] }] };
  for (let index = 0; index < 8; index++) assert.equal((await f.send(wrapped)).status, 200);
  assert.equal((await f.send(wrapped)).status, 429);
  assert.equal(f.evidence.requests.filter((row) => row.probeAccepted).length, 8);
});

test('Windows build diagnostics retain presence and actual closed CMake outcomes without environment values', () => {
  const present = windowsBuildEnvironmentPresence({ pRoGrAmDaTa: 'private-path',
    VSINSTALLDIR: 'private-path', INCLUDE: '', OPENAI_API_KEY: 'private-secret' });
  assert.equal(present.programdata, true); assert.equal(present.vsinstalldir, true);
  assert.equal(present.include, false); assert.equal(present.openai_api_key, undefined);
  assert(!JSON.stringify(present).includes('private'));
  assert.deepEqual(projectWindowsBuildResult('-- The CXX compiler identification is unknown\n' +
    'No CMAKE_CXX_COMPILER could be found\nHost native staging could not finish; private-path'),
  { diagnosticOnly: true, compiler: 'unknown', configure: 'compiler-missing', staging: 'failed' });
  assert.deepEqual(projectWindowsBuildResult('-- The CXX compiler identification is MSVC 19.52\n' +
    '-- Configuring done\n-- Generating done\nprivate-secret'),
  { diagnosticOnly: true, compiler: 'msvc', configure: 'configured', staging: 'unobserved' });
  assert.deepEqual(projectWindowsBuildResult(undefined),
    { diagnosticOnly: true, compiler: 'unobserved', configure: 'unobserved', staging: 'unobserved' });
});
test('stored Windows build diagnostics expose only original finite enums and boolean presence', () => {
  const secret = 'DO_NOT_COPY_THIS_SECRET';
  const value = { ...projectWindowsBuildResult('-- The CXX compiler identification is MSVC\n' +
    '-- Configuring done\n-- Generating done'), present: { programdata: true, include: false,
    vsinstalldir: secret, [secret]: secret }, stderr: secret, path: secret };
  const before = structuredClone(value), projected = projectStoredWindowsBuildDiagnostic(value);
  assert.deepEqual(value, before);
  assert.equal(projected.compiler, 'msvc'); assert.equal(projected.configure, 'configured');
  assert.equal(projected.staging, 'unobserved');
  assert.equal(projected.present.programdata, true); assert.equal(projected.present.include, false);
  assert.equal(projected.present.vsinstalldir, null);
  assert.deepEqual(Object.keys(projected.present), Object.keys(windowsBuildEnvironmentPresence({})));
  assert(!JSON.stringify(projected).includes(secret));
  const malformed = projectStoredWindowsBuildDiagnostic({ diagnosticOnly: true, compiler: secret,
    configure: 1, staging: {}, present: null });
  assert.equal(malformed.compiler, null); assert.equal(malformed.configure, null);
  assert.equal(malformed.staging, null); assert(Object.values(malformed.present).every(item => item === null));
  for (const invalid of [null, [], secret, {}, { diagnosticOnly: false }])
    assert.equal(projectStoredWindowsBuildDiagnostic(invalid), undefined);
});
test('Windows failure artifact reader keeps its real file bound and closed projection', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'TEST-windows-build-diagnostic-'));
  const file = path.join(root, 'windows-build-diagnostic.json'), secret = 'DO_NOT_COPY_THIS_SECRET';
  try {
    const value = { diagnosticOnly: true, compiler: 'unknown', configure: 'compiler-missing',
      staging: 'failed', present: { programdata: true, include: false, lib: secret }, stderr: secret };
    const json = JSON.stringify(value);
    await writeFile(file, json + ' '.repeat(4096 - Buffer.byteLength(json)));
    const before = readFileSync(file), projected = await readWindowsBuildDiagnostic(root);
    assert.deepEqual(projected, projectStoredWindowsBuildDiagnostic(value));
    assert(!JSON.stringify(projected).includes(secret));
    assert.deepEqual(readFileSync(file), before);
    await writeFile(file, Buffer.concat([before, Buffer.from(' ')]));
    await assert.rejects(readWindowsBuildDiagnostic(root), /Unavailable closed diagnostic/);
    assert.equal(readFileSync(file).length, 4097);
    await writeFile(file, '{');
    await assert.rejects(readWindowsBuildDiagnostic(root), SyntaxError);
    assert.equal(readFileSync(file, 'utf8'), '{');
  } finally { await rm(root, { recursive: true, force: true }); }
});
test('real diagnostic seed stages its closed peer in the normal private vendor slot', async () => {
  const seeded = spawnSync(
    process.execPath,
    [fileURLToPath(new URL('../opencode-diagnostics-desktop.mjs', import.meta.url)), 'seed'],
    { encoding: 'utf8' }
  );
  assert.equal(seeded.status, 0, seeded.stderr);
  const root = seeded.stdout.trim();
  assert(path.isAbsolute(root) && path.basename(root).startsWith('opencode-diagnostics-e2e-'));
  try {
    const data = JSON.parse(readFileSync(path.join(root, 'manifest.json'), 'utf8'));
    assert.equal(data.root, root);
    if (process.platform === 'win32')
      assert.deepEqual(data.windowsBuildEnvironment,
        windowsBuildEnvironmentPresence(isolatedEnvironment(data)));
    else assert.equal(data.windowsBuildEnvironment, undefined);
    assert.equal(
      data.orchestrator,
      path.join(
        data.home, '.claude', 'local', 'node_modules', '.bin',
        `claude-multimodel${process.platform === 'win32' ? '.cmd' : ''}`
      )
    );
    assert.equal(
      readFileSync(data.orchestrator, 'utf8'),
      fixtureShim(data.node, data.fixture, 'orchestrator')
    );
    const env = isolatedEnvironment(data, {});
    assert.equal(env.NODE_OPTIONS, process.platform === 'linux' ? '--max-old-space-size=4096' : undefined);
    const canonicalHome = realpathSync(data.home);
    for (const key of ['APPDATA', 'LOCALAPPDATA']) {
      const directory = env[key];
      const entry = lstatSync(directory);
      assert(entry.isDirectory() && !entry.isSymbolicLink(), `${key} must be a physical directory`);
      const relative = path.relative(canonicalHome, realpathSync(directory));
      assert(
        relative !== '' && relative !== '..' &&
        !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative),
        `${key} must remain inside the owned HOME`
      );
    }
    assert.equal(env.CLAUDE_AGENT_TEAMS_ORCHESTRATOR_CLI_PATH, undefined);
    assert.equal(env.CLAUDE_CLI_PATH, undefined);
    assert.equal(env.AGENT_TEAMS_ELECTRON_CLAUDE_ROOT, path.join(data.home, '.claude'));
    assert.throws(() => readFileSync(path.join(root, 'calls.ndjson')), { code: 'ENOENT' });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
test('real fixture permits diagnostic queries only, and Unix shim handles spaces', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'opencode-diagnostics-e2e-test space-'));
  try {
    const script = path.join(root, 'fixture.cjs');
    await copyFile(new URL('./fixture.cjs', import.meta.url), script);
    await writeFile(path.join(root, 'scenario'), 'ready');
    const run = (role, ...args) =>
      spawnSync(process.execPath, [script, role, ...args], { encoding: 'utf8' });
    assert.equal(run('opencode', '--version').stdout.trim(), '1.19.4');
    for (const role of ['opencode', 'orchestrator', 'unknown']) {
      for (const args of [['run'], ['--version', 'run'], ['runtime', 'launch'], ['auth', 'login']])
        assert.equal(run(role, ...args).status, 64);
    }
    const status = JSON.parse(
      run('orchestrator', 'runtime', 'status', '--json', '--provider', 'opencode', '--summary')
        .stdout
    );
    assert(Object.values(status.providers).every((p) => p.capabilities.teamLaunch === false));
    await writeFile(path.join(root, 'scenario'), 'version-exit');
    assert.equal(run('opencode', '--version').status, 9);
    if (process.platform !== 'win32') {
      const shim = path.join(root, 'opencode');
      await writeFile(shim, fixtureShim(process.execPath, script, 'opencode'), { mode: 0o755 });
      assert.equal(spawnSync(shim, ['--version']).status, 9);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('timeout fixture stays live until its owning test terminates it', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'opencode-diagnostics-e2e-timeout-'));
  let child;
  try {
    const script = path.join(root, 'fixture.cjs');
    await copyFile(new URL('./fixture.cjs', import.meta.url), script);
    await writeFile(path.join(root, 'scenario'), 'version-timeout');
    child = spawn(process.execPath, [script, 'opencode', '--version'], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const exit = new Promise((resolve) => child.once('exit', resolve));
    await new Promise((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error('Fixture did not enter timeout scenario')),
        5000
      );
      child.once('error', reject);
      child.stderr.once('data', (data) => {
        clearTimeout(timer);
        assert.match(String(data), /waiting for fixture/);
        resolve();
      });
    });
    assert.equal(child.exitCode, null);
    child.kill();
    await exit;
  } finally {
    if (child && child.exitCode === null) child.kill();
    await rm(root, { recursive: true, force: true });
  }
});

test('Windows cleanup evidence retains current PID through independent read-only queries', { skip: process.platform !== 'win32' }, () => {
  const evidence = windowsCleanupEvidence([process.pid]);
  assert(evidence.cim.some(entry => entry.pid === process.pid && entry.creationDate));
  assert(evidence.native.some(entry => entry.pid === process.pid && entry.startTime && entry.hasExited === false));
  assert(Array.isArray(evidence.tcp));
});

test('Windows phase observations use the original phase clocks and cannot bypass admission', () => {
  const source = readFileSync(new URL('../../../tools/owned-process-broker/nativeWindowsAppGate.mjs', import.meta.url), 'utf8');
  const start = 'const remaining = () => {', end = 'const within = async action => {';
  assert.equal(source.split(start).length, 2);
  assert.equal(source.split(end).length, 2);
  const from = source.indexOf(start), to = source.indexOf(end);
  assert(to > from);
  const create = runInThisContext('(function(assert, performance, proof, writeSync) { ' +
    "let startedAt = 100, outerDeadline = 300100, activeDeadline, activePhase = 'prepare'; " +
    source.slice(from, to) +
    'return { begin, state: () => ({ activeDeadline, activePhase }) }; })');
  const phase = 'one-explicit-same-Main-Retry';
  for (const writerThrows of [false, true]) {
    const calls = [], lines = [], proof = { phases: [] };
    let now = 110;
    const original = create(assert, { now: () => { calls.push('clock'); return now++; } }, proof, (fd, line) => {
      calls.push('write'); assert.equal(fd, 1); lines.push(line);
      if (writerThrows) throw new Error('TEST private stdout failure');
    });
    assert.equal(original.begin(phase, 10000), undefined);
    assert.deepEqual(calls, ['clock', 'clock', 'write', 'clock']);
    assert.deepEqual(proof, { phases: [{ phase, atMs: 11, budgetMs: 10000 }] });
    assert.deepEqual(original.state(), { activeDeadline: 10110, activePhase: phase });
    assert.equal(lines.length, 1);
    assert.deepEqual(JSON.parse(lines[0]), {
      kind: 'TEST_WINDOWS_PACKAGED_UI_PHASE', phase, atMs: 11, budgetMs: 10000,
    });
    assert(lines[0].endsWith('\n')); assert(Buffer.byteLength(lines[0], 'utf8') <= 512);
    assert.equal(lines[0].includes('TEST private stdout failure'), false);
  }

  const calls = [], proof = { phases: [] }, cutoff = new Error('TEST original cutoff');
  let now = 110;
  const expired = create({
    ok: (admitted, message) => {
      assert.equal(message, 'Original Windows UI phase expired: ' + phase);
      if (!admitted) throw cutoff;
    },
  }, { now: () => { calls.push('clock'); return now++; } }, proof, (_fd, line) => {
    calls.push('write'); assert.equal(JSON.parse(line).phase, phase);
    now = 10110;
  });
  assert.throws(() => expired.begin(phase, 10000), error => error === cutoff);
  assert.deepEqual(calls, ['clock', 'clock', 'write', 'clock']);
  assert.deepEqual(expired.state(), { activeDeadline: 10110, activePhase: phase });
  assert.deepEqual(proof.phases, [{ phase, atMs: 11, budgetMs: 10000 }],
    'a recorded phase does not grant admission or claim completion');

  const oversized = '界'.repeat(180), omitted = [], retained = { phases: [] };
  let clocks = 0;
  const bounded = create(assert, { now: () => { clocks++; return 110; } }, retained,
    (...args) => omitted.push(args));
  bounded.begin(oversized, 10000);
  assert.equal(clocks, 3); assert.deepEqual(omitted, []);
  assert.deepEqual(retained.phases, [{ phase: oversized, atMs: 10, budgetMs: 10000 }],
    'the byte bound changes only the diagnostic output');
});

test('Windows census observations preserve original results, refusals and bounded diagnostics', () => {
  const source = readFileSync(new URL('../../../tools/owned-process-broker/nativeWindowsAppGate.mjs', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const section = (start, end) => {
    assert.equal(source.split(start).length, 2); assert.equal(source.split(end).length, 2);
    const from = source.indexOf(start), to = source.indexOf(end);
    assert(to > from); return source.slice(from, to);
  };
  const proof = { censusReads: [], censusReadsTruncated: false }, calls = [], original = {};
  let now = 110;
  const observe = runInThisContext('(function(performance, proof) {' +
    "const startedAt=100, activePhase='one-explicit-same-Main-Retry';" +
    section('const observeCensus = (operation, read) => {', 'const captureCensus = () => {') +
    'return observeCensus;})')({ now: () => { calls.push('clock'); return now++; } }, proof);
  assert.equal(observe('process-census', () => { calls.push('read'); return original; }), original);
  assert.deepEqual(calls, ['clock', 'read', 'clock']);
  assert.deepEqual(proof.censusReads, [{
    phase: 'one-explicit-same-Main-Retry', operation: 'process-census', startMs: 10, endMs: 11, returned: true,
  }]);
  const refusal = new Error('TEST original census refusal');
  calls.length = 0;
  assert.throws(() => observe('process-listener-snapshot', () => {
    calls.push('read'); throw refusal;
  }), error => error === refusal);
  assert.deepEqual(calls, ['clock', 'read', 'clock']); assert.equal(proof.censusReads.at(-1).returned, false);
  proof.censusReads = Object.freeze([]);
  assert.throws(() => observe('process-census', () => { throw refusal; }), error => error === refusal);
  assert.equal(observe('process-census', () => original), original, 'diagnostic failure preserves success too');
  proof.censusReads = Array(512).fill(null);
  assert.equal(observe('process-census', () => original), original);
  assert.equal(proof.censusReads.length, 512); assert.equal(proof.censusReadsTruncated, true);
});

test('selected Windows port query retains complete fresh process and owner observations', () => {
  const launcher = { pid: 42, parent: 1, birth: '2026-09-10T01:00:00.0000000Z' };
  const child = { pid: 43, parent: 42, birth: '2026-09-10T01:00:00.0000001Z' };
  const foreign = { pid: 99, parent: 1, birth: '2026-09-10T01:00:00.0000002Z' };
  const reused = { ...child, birth: '2026-09-10T01:00:00.0000003Z' };
  const processQuery = "@(Get-CimInstance Win32_Process -Property ProcessId,ParentProcessId,CreationDate,ExecutablePath | Where-Object CreationDate | ForEach-Object { [pscustomobject]@{pid=[int]$_.ProcessId; parent=[int]$_.ParentProcessId; birth=$_.CreationDate.ToUniversalTime().ToString('o'); executable=$_.ExecutablePath} }) | ConvertTo-Json -Compress";
  const expectedScript = port => '$TESTProcessOutput = ' + processQuery + ';\n' +
    "$TESTListenerOutput = Get-CimInstance -Namespace 'Root\\StandardCimv2' -ClassName MSFT_NetTCPConnection -Filter \"LocalPort = " +
    port + ' AND State = 2" | Select-Object -ExpandProperty OwningProcess;\n' +
    '[pscustomobject]@{ processes = [string]$TESTProcessOutput; ' +
    'listeners = [string]($TESTListenerOutput -join [Environment]::NewLine) } | ConvertTo-Json -Compress';
  const observations = [
    { processes: [launcher, child, foreign], listeners: '43\r\n43\r\n', owners: [43] },
    { processes: [launcher, child, foreign], listeners: '43\r\n99\r\n43\r\n99\r\n', owners: [43, 99] },
    { processes: [launcher, reused, foreign], listeners: '43\r\n', owners: [43] },
    { processes: [launcher, foreign], listeners: '99\r\n99\r\n', owners: [99] },
  ];
  const ports = [undefined, 43127, undefined, 43127];
  let calls = 0;
  const samples = observations.map((observation, index) => {
    const result = windowsProcessListenerSnapshot(ports[index], script => {
      calls++;
      // Exact wiring only: native provider filtering and address-family coverage require Windows.
      assert.equal(script, expectedScript(ports[index] ?? 9222));
      return JSON.stringify({ processes: JSON.stringify(observation.processes), listeners: observation.listeners });
    });
    assert.equal(calls, index + 1, 'every observation uses one fresh executor call');
    assert.deepEqual(result, { processes: observation.processes, listeners: observation.owners });
    return result;
  });
  assertListenerOwnership(samples[0].listeners, ownedTree(samples[0].processes, launcher));
  assert.throws(() => assertListenerOwnership(samples[1].listeners, ownedTree(samples[1].processes, launcher)));
  assert.throws(() => sameIdentity(child, samples[2].processes.find(row => row.pid === child.pid)));
  assert.throws(() => assertListenerOwnership(samples[3].listeners, ownedTree(samples[3].processes, launcher)));
  assert.equal(calls, observations.length);
});
test('Windows listener executor failures never admit partial output or fall back', () => {
  const complete = JSON.stringify({ processes: '[{"pid":42,"parent":1,"birth":"TEST"}]', listeners: '43\r\n' });
  const failures = [
    Object.assign(new Error('TEST listener provider failed after output'), {
      stdout: complete, stderr: 'TEST provider failure', status: 1,
    }),
    Object.assign(new Error('TEST listener namespace unavailable'), {
      stdout: '{"processes":"[]","listeners":"43', stderr: 'TEST missing namespace', status: 1,
    }),
    Object.assign(new Error('TEST listener interpreter timed out'), {
      stdout: complete, stderr: 'TEST timeout after output', status: null, signal: 'SIGTERM', code: 'ETIMEDOUT',
    }),
  ];
  for (const failure of failures) {
    const fields = { ...failure };
    let calls = 0;
    assert.throws(() => windowsProcessListenerSnapshot(43127, () => {
      calls++; throw failure;
    }), error => error === failure);
    assert.equal(calls, 1, 'partial stdout never creates an accepted observation or retry');
    assert.deepEqual({ ...failure }, fields);
  }
});

test('Windows observer capture binds the executing query inside each original read', () => {
  const driver = { pid: 100, parent: 90, birth: '2026-01-01T00:00:01.0000000Z' };
  const observer = { pid: 300, parent: 100, birth: '2026-01-01T00:00:03.0000000Z' };
  const child = { pid: 301, parent: 300, birth: '2026-01-01T00:00:03.0000001Z' };
  const census = [driver, observer, child], scripts = [];
  const execute = script => {
    scripts.push(script);
    assert.equal(script.split('Get-CimInstance Win32_Process').length, 2);
    assert.equal(script.split('observerPid = [int]$PID').length, 2);
    assert.doesNotMatch(script, /Get-Process|Start-Process|Start-Sleep/);
    const listeners = script.includes('MSFT_NetTCPConnection');
    assert.equal(script.split('MSFT_NetTCPConnection').length, listeners ? 2 : 1);
    if (listeners) assert.ok(script.indexOf('Win32_Process') < script.indexOf('MSFT_NetTCPConnection'));
    return '\uFEFF' + JSON.stringify({
      processes: JSON.stringify(census), observerPid: observer.pid,
      ...(listeners ? { listeners: '100\r\n' } : {}),
    });
  };
  const processOnly = windowsProcessSnapshot(execute);
  assert.deepEqual(processOnly, { processes: census, observer });
  const combined = windowsProcessListenerSnapshot(9222, execute, true);
  assert.deepEqual(combined, { processes: census, listeners: [100], observer });
  assert.equal(scripts.length, 2, 'one existing query per call, without fallback');
  assert.deepEqual(windowsQueryChildren(combined.processes, combined.observer, driver), [child]);
  assert.deepEqual(census, [driver, observer, child], 'observations do not alter the original rows');
});

test('Windows observer envelopes reject absent, ambiguous and malformed query identities', () => {
  const observer = { pid: 300, parent: 100, birth: '2026-01-01T00:00:03.0000000Z' };
  const valid = { processes: JSON.stringify([observer]), observerPid: observer.pid };
  const invalid = [
    { ...valid, observerPid: undefined }, { ...valid, observerPid: null },
    { ...valid, observerPid: '300' }, { ...valid, observerPid: 0 }, { ...valid, observerPid: 300.5 },
    { ...valid, observerPid: 301 }, { ...valid, processes: '[]' },
    { ...valid, processes: JSON.stringify([observer, observer]) },
    { ...valid, processes: JSON.stringify([{ ...observer, parent: 0 }]) },
    { ...valid, processes: JSON.stringify([{ ...observer, birth: 'reused' }]) },
    { ...valid, processes: JSON.stringify([{ ...observer, birth: '2026-02-30T00:00:03.0000000Z' }]) },
    { ...valid, processes: JSON.stringify([{ ...observer, birth: '2026-01-01T00:00:03Z' }]) },
    { ...valid, extra: true }, { ...valid, processes: [] },
  ];
  for (const value of invalid) for (const combined of [false, true]) {
    let calls = 0;
    const execute = () => {
      calls++;
      return JSON.stringify({ ...value, ...(combined ? { listeners: '' } : {}) });
    };
    assert.throws(() => combined ? windowsProcessListenerSnapshot(9222, execute, true) : windowsProcessSnapshot(execute));
    assert.equal(calls, 1, 'invalid self evidence cannot trigger another query');
  }
  let calls = 0;
  assert.throws(() => windowsProcessListenerSnapshot(9222, () => { calls++; }, 'true'));
  assert.equal(calls, 0, 'observer mode must be explicit before observation');
  const failure = new Error('TEST original observer interpreter refusal');
  for (const combined of [false, true]) {
    calls = 0;
    const execute = () => { calls++; throw failure; };
    assert.throws(() => combined ? windowsProcessListenerSnapshot(9222, execute, true) : windowsProcessSnapshot(execute),
      error => error === failure);
    assert.equal(calls, 1, 'original executor failure propagates unchanged');
  }
});

test('actual Windows census guard explains only current query children without App or signal authority', () => {
  const source = readFileSync(new URL('../../../tools/owned-process-broker/nativeWindowsAppGate.mjs', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const start = 'const validateCensus = (snapshot, observer) => {', end = 'const observeCensus = (operation, read) => {';
  assert.equal(source.split(start).length, 2); assert.equal(source.split(end).length, 2);
  const from = source.indexOf(start), to = source.indexOf(end); assert.ok(to > from);
  const create = runInThisContext('(function(assert, controllerIdentity, driverIdentity, main, proof, history,' +
    'ownedTree, sameIdentity, retainPackagedLineage, packagedOrphanObservation, windowsQueryChildren, remaining) {' +
    "let lineage=history; const acceptingExit=false, activePhase='TEST original phase';" +
    source.slice(from, to) + 'return { validate: validateCensus, lineage: () => lineage };})');
  const controller = { pid: 90, parent: 80, birth: '2026-01-01T00:00:00.0000000Z' };
  const driver = { pid: 100, parent: 90, birth: '2026-01-01T00:00:01.0000000Z' };
  const main = { pid: 200, parent: 100, birth: '2026-01-01T00:00:02.0000000Z' };
  const oldParent = { pid: 300, parent: 200, birth: '2026-01-01T00:00:03.0000000Z' };
  const observer = { pid: 300, parent: 100, birth: '2026-01-01T00:00:04.0000000Z' };
  const child = { pid: 301, parent: 300, birth: '2026-01-01T00:00:04.0000001Z' };
  const census = [controller, driver, main, observer, child];
  const originalHistory = retainPackagedLineage([], [main, oldParent], 100).records;
  const original = packagedOrphanObservation(originalHistory, census);
  assert.equal(original.candidates.length, 1);
  assert.equal(original.candidates[0].relation, 'ambiguous-parent-identity', 'generic ambiguity oracle stays strict');
  const exercise = ({ snapshot = census, self = observer, history = originalHistory, entries = [] } = {}) => {
    const proof = { queryExplanations: entries }, calls = [];
    const guard = create(assert, controller, driver, main, proof, history,
      ownedTree, sameIdentity, (previous, proven) => retainPackagedLineage(previous, proven, 200),
      packagedOrphanObservation, windowsQueryChildren, () => { calls.push('original cutoff'); });
    return { proof, calls, lineage: guard.lineage, run: () => guard.validate(snapshot, self) };
  };
  const current = exercise();
  assert.equal(current.run(), census, 'full current census remains the returned observation');
  assert.deepEqual(current.calls, ['original cutoff']);
  assert.deepEqual(current.proof.queryExplanations, [{
    phase: 'TEST original phase', observer, driver, children: [child],
    observationOnly: true, signalAuthorized: false,
  }]);
  assert.deepEqual(current.lineage().map(({ pid, birth }) => ({ pid, birth })),
    [main, oldParent].map(({ pid, birth }) => ({ pid, birth })), 'query identities never enter App custody');
  const noChild = exercise({ snapshot: census.filter(row => row !== child) });
  noChild.run(); assert.deepEqual(noChild.proof.queryExplanations, []);
  const otherParent = { pid: 400, parent: 200, birth: oldParent.birth };
  const foreignChild = { pid: 401, parent: 400, birth: child.birth };
  const otherQuery = { pid: 500, parent: 100, birth: observer.birth };
  const refused = [
    { self: null }, { self: { ...observer, birth: oldParent.birth } },
    { self: { ...observer, extra: true } },
    { snapshot: census.filter(row => row !== observer) },
    { snapshot: [...census, { ...observer }] },
    { snapshot: census.map(row => row === driver ? { ...row, birth: 'reused' } : row) },
    { snapshot: census.map(row => row === driver ? { ...row, parent: 999 } : row) },
    { snapshot: census.map(row => row === observer ? { ...row, parent: 999 } : row),
      self: { ...observer, parent: 999 } },
    { snapshot: census.map(row => row === child ? { ...row, birth: observer.birth } : row) },
    { snapshot: census.map(row => row === child ? { ...row, birth: '2026-01-01T00:00:03.9999999Z' } : row) },
    { snapshot: census.map(row => row === child ? { ...row, birth: 'invalid' } : row) },
    { snapshot: census.map(row => row === child ? { ...row, birth: '2026-02-30T00:00:04.0000000Z' } : row) },
    { snapshot: [...census, foreignChild], history: [...originalHistory, otherParent] },
    { snapshot: [...census, otherQuery], self: otherQuery },
    { entries: Array(512).fill(null) }, { entries: Object.freeze([]) },
  ];
  for (const input of refused) {
    const result = exercise(input);
    assert.throws(result.run);
    assert.deepEqual(result.calls, [], 'no original admission follows unresolved provenance or overflow');
    assert.ok(!result.lineage().some(row => row.pid === child.pid), 'no query-child cleanup authority');
  }
  const previous = exercise({ snapshot: [...census.filter(row => row !== observer), otherQuery], self: otherQuery,
    entries: current.proof.queryExplanations });
  assert.throws(previous.run, 'an earlier explanation never authorizes a later query');
  assert.equal(packagedOrphanObservation(originalHistory, census).candidates[0].signalAuthorized, false);
});
function observerWorkerFixture() {
  const channel = new EventEmitter(), messages = [], inputs = [], launches = [];
  channel.postMessage = value => messages.push(value);
  channel.close = () => { channel.closed = true; };
  const child = new EventEmitter();
  child.pid = 71;
  child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.stderr = new PassThrough();
  child.stdin.on('data', part => inputs.push(String(part)));
  let kills = 0;
  child.kill = () => { kills++; queueMicrotask(() => child.emit('close', null, 'SIGTERM')); return true; };
  serveWindowsProcessObserver(channel, new Int32Array(new SharedArrayBuffer(4)),
    { executable: 'C:\\Windows\\PowerShell.exe', port: 43127 }, (...args) => { launches.push(args); return child; });
  child.emit('spawn');
  const reply = (sequence, processes, listeners = '') => JSON.stringify({ sequence,
    observation: JSON.stringify({ processes: JSON.stringify(processes), listeners }) }) + '\n';
  return { channel, child, messages, inputs, launches, reply, kills: () => kills,
    read: (sequence, timeoutMs = 1000) => channel.emit('message', { kind: 'read', sequence, timeoutMs }),
    close: () => channel.emit('message', { kind: 'close' }) };
}

test('persistent Windows query owner keeps one child and delivers fresh ordered snapshots without coalescing', async () => {
  const f = observerWorkerFixture();
  const first = [{ pid: 1, parent: 0, birth: '2026-09-10T01:02:03.0000000Z' }],
    second = [{ pid: 2, parent: 1, birth: '2026-09-10T01:02:04.0000000Z' }];
  f.read(1);
  const bytes = Buffer.from(f.reply(1, first, '11\r\n'));
  f.child.stdout.write(bytes.subarray(0, 17));
  assert.equal(f.messages.length, 1, 'incomplete output cannot become an observation');
  f.child.stdout.write(bytes.subarray(17));
  f.read(2); f.child.stdout.write(f.reply(2, second, '22\r\n'));
  assert.deepEqual(f.inputs, ['1\n', '2\n']); assert.equal(f.launches.length, 1);
  assert.deepEqual(f.messages, [{ kind: 'ready', pid: 71 },
    { kind: 'snapshot', sequence: 1, observation: { processes: first, listeners: [11] } },
    { kind: 'snapshot', sequence: 2, observation: { processes: second, listeners: [22] } }]);
  const script = Buffer.from(f.launches[0][1].at(-1), 'base64').toString('utf16le');
  const progress = script.indexOf("$ProgressPreference='SilentlyContinue'");
  assert.ok(progress >= 0 && progress < script.indexOf('while ('),
    'Windows module progress is disabled before any original query reaches stderr');
  assert.ok(script.indexOf('while (') < script.indexOf('Get-CimInstance Win32_Process'));
  assert.ok(script.indexOf('Get-CimInstance Win32_Process') < script.indexOf('MSFT_NetTCPConnection'));
  assert.ok(script.includes('LocalPort = 43127 AND State = 2'));
  f.close(); await Promise.resolve();
  assert.equal(f.kills(), 1); assert.equal(f.channel.closed, true);
  assert.deepEqual(f.messages.at(-1), { kind: 'closed', pid: 71, code: null, signal: 'SIGTERM', expected: true });
});

for (const kind of ['duplicate request', 'stale reply', 'malformed envelope', 'invalid birth', 'extra reply', 'stderr', 'partial close'])
test('persistent Windows query owner refuses ' + kind + ' and retires only its original child', async () => {
  const f = observerWorkerFixture(); f.read(1);
  if (kind === 'duplicate request') f.read(1);
  else if (kind === 'stale reply') f.child.stdout.write(f.reply(2, []));
  else if (kind === 'malformed envelope') f.child.stdout.write('{"sequence":1,"observation":null}\n');
  else if (kind === 'invalid birth') f.child.stdout.write(f.reply(1, [{ pid: 1, parent: 0, birth: 'not-a-birth' }]));
  else if (kind === 'extra reply') f.child.stdout.write(f.reply(1, []) + f.reply(1, []));
  else if (kind === 'stderr') f.child.stderr.write('TEST query failure');
  else { f.child.stdout.write(f.reply(1, []).slice(0, -1)); f.child.emit('close', 1, null); }
  await Promise.resolve();
  assert.equal(f.launches.length, 1); assert.deepEqual(f.inputs, ['1\n']);
  assert.equal(f.messages.some(row => row.kind === 'snapshot'), false);
  assert.equal(f.messages.filter(row => row.kind === 'failure').length, 1);
  assert.equal(f.messages.at(-1).kind, 'closed'); assert.equal(f.messages.at(-1).expected, false);
  assert.equal(f.kills(), kind === 'partial close' ? 0 : 1);
});

test('persistent Windows query timeout closes the original child and never accepts its late output', async () => {
  const f = observerWorkerFixture(); f.read(1, 5);
  await new Promise(resolve => setTimeout(resolve, 20));
  f.child.stdout.write(f.reply(1, []));
  assert.equal(f.kills(), 1); assert.equal(f.messages.some(row => row.kind === 'snapshot'), false);
  assert.equal(f.messages.at(-1).kind, 'closed'); assert.equal(f.messages.at(-1).expected, false);
});

function observerClientFixture(change = value => value) {
  const owner = { pid: 71, parent: 7, birth: '2026-11-17T00:00:00.0000000Z', executable: 'C:\\Windows\\PowerShell.exe' };
  const queue = [{ kind: 'ready', pid: 71 }], sent = [];
  let now = 0, closed = false;
  const channel = { postMessage(message) {
    sent.push(message);
    if (message.kind === 'read') queue.push(change({ kind: 'snapshot', sequence: message.sequence,
      observation: { processes: [{ ...owner }], listeners: [100 + message.sequence] } }));
    else queue.push({ kind: 'closed', pid: 71, code: null, signal: 'SIGTERM', expected: true });
  }, close() { closed = true; } };
  const client = createWindowsProcessObservationClient({ channel, wake: new Int32Array(new SharedArrayBuffer(4)),
    executable: owner.executable, driverPid: 7, exited: Promise.resolve({ code: 0 }),
    receive: () => queue.length ? { message: queue.shift() } : undefined,
    now: () => now, wait: (_wake, _index, _value, milliseconds) => { now += milliseconds; } });
  return { client, owner, queue, sent, closed: () => closed, setNow: value => { now = value; } };
}

test('synchronous Windows observer preserves every fresh invocation and binds the query child birth', async () => {
  const f = observerClientFixture();
  const first = f.client.snapshot(50), second = f.client.snapshot(50);
  assert.deepEqual(first.listeners, [101]); assert.deepEqual(second.listeners, [102]);
  assert.deepEqual(first.observer, { pid: f.owner.pid, parent: f.owner.parent, birth: f.owner.birth });
  assert.deepEqual(second.observer, first.observer, 'each query identity comes from that fresh validated census');
  assert.notEqual(first.observer, second.observer, 'observation-only metadata is not retained mutable authority');
  assert.deepEqual(f.sent.map(row => row.sequence), [1, 2]);
  assert.deepEqual(await f.client.close(50), { identity: f.owner, pid: 71, closed: true });
  assert.equal(f.closed(), true);
  assert.throws(() => f.client.snapshot(50), /closed or failed/);
});

for (const kind of ['missing', 'duplicate', 'parent', 'executable', 'birth', 'sequence'])
test('synchronous Windows observer refuses changed query child ' + kind + ' without another read', async () => {
  const f = observerClientFixture(value => {
    if (value.sequence === 1) return value;
    const rows = value.observation.processes;
    if (kind === 'missing') rows.length = 0;
    else if (kind === 'duplicate') rows.push({ ...rows[0] });
    else if (kind === 'sequence') value.sequence = 1;
    else rows[0][kind] = kind === 'parent' ? 8 : 'TEST changed';
    return value;
  });
  f.client.snapshot(50);
  assert.throws(() => f.client.snapshot(50));
  assert.throws(() => f.client.snapshot(50), /closed or failed/);
  assert.equal(f.sent.length, 2);
  await f.client.close(50);
});

test('synchronous Windows observation cannot outlive its original budget; expired close still requests retirement', async () => {
  const f = observerClientFixture(); f.queue.length = 0;
  assert.throws(() => f.client.snapshot(5), /Original Windows observation deadline/);
  assert.deepEqual(f.sent, [], 'no request before the original worker is ready');
  await assert.rejects(f.client.close(0));
  assert.deepEqual(f.sent, [{ kind: 'close' }]); assert.equal(f.closed(), true);
});

test('observer transport keeps real worker and TEST child ownership through synchronous reads and asynchronous close',
  { timeout: 15000 }, async () => {
    const childScript = `import { createInterface } from 'node:readline';
      const birth = new Date().toISOString(); let sequence = 0;
      for await (const line of createInterface({ input: process.stdin })) {
        if (line !== String(++sequence)) throw new Error('TEST request order');
        const processes = JSON.stringify([{ pid: process.pid, parent: process.ppid, birth, executable: process.execPath }]);
        const observation = JSON.stringify({ processes, listeners: String(9000 + sequence) });
        process.stdout.write(JSON.stringify({ sequence, observation }) + '\\n');
      }`;
    const workerScript = `import { workerData } from 'node:worker_threads';
      import { spawn } from 'node:child_process';
      import { serveWindowsProcessObserver } from ${JSON.stringify(new URL('./platform.mjs', import.meta.url).href)};
      serveWindowsProcessObserver(workerData.channel, workerData.wake,
        { executable: process.execPath, port: 43127 }, () => spawn(process.execPath,
          ['--input-type=module', '--eval', ${JSON.stringify(childScript)}], { stdio: ['pipe', 'pipe', 'pipe'] }));`;
    const { port1, port2 } = new MessageChannel(), wake = new Int32Array(new SharedArrayBuffer(4));
    const worker = new Worker(new URL('data:text/javascript,' + encodeURIComponent(workerScript)),
      { workerData: { channel: port2, wake }, transferList: [port2] });
    let error;
    worker.once('error', value => { error = value; });
    const exited = new Promise(resolve => worker.once('exit', code => resolve({ code, error })));
    const client = createWindowsProcessObservationClient({ channel: port1, wake,
      executable: process.execPath, driverPid: process.pid, exited });
    let first;
    try {
      first = client.snapshot(5000);
      const second = client.snapshot(5000);
      assert.deepEqual(first.listeners, [9001]); assert.deepEqual(second.listeners, [9002]);
      assert.deepEqual(second.processes, first.processes);
    } finally {
      const retired = await client.close(5000);
      assert.equal(retired.closed, true);
      if (first) assert.equal(retired.pid, first.processes[0].pid);
    }
  });

test('Windows persistent interpreter observes actual listener changes and confirms original child close',
  { skip: process.platform !== 'win32', timeout: 30000 }, async () => {
    const port = await allocateIsolatedCdpPort(), observer = createWindowsProcessObserver(port);
    const server = net.createServer();
    try {
      assert.deepEqual(observer.snapshot(15000).listeners, []);
      await new Promise((resolve, reject) => {
        server.once('error', reject); server.listen({ port, host: '127.0.0.1', exclusive: true }, resolve);
      });
      assert.deepEqual(observer.snapshot(5000).listeners, [process.pid]);
      await new Promise(resolve => server.close(resolve));
      assert.deepEqual(observer.snapshot(5000).listeners, []);
    } finally {
      if (server.listening) await new Promise(resolve => server.close(resolve));
      const retired = await observer.close(5000);
      assert.equal(retired.closed, true); assert.equal(retired.identity.parent, process.pid);
    }
  });

test('retained Retry failure keeps its original finite facts and real 8192-byte read bound', async () => {
  const secret = 'DO_NOT_COPY_THIS_SECRET', originalBinary = '/TEST/private/opencode';
  const row = { global: true, startedAt: 11, completedAt: 12 };
  const input = { mode: 'verify-retry', refreshStarted: 10, refreshClicked: true,
    diagnosticsVisible: true, freshVersionProbe: true, connectedCountReady: null, exactRestartNotice: true,
    originalBinary, platform: 'linux', observation: {
      invalidations: Array.from({ length: 129 }, () => ({ ...row })),
      statuses: Array.from({ length: 129 }, () => ({ ...row, startedAt: 13, completedAt: 14,
        status: { installed: true, state: 'failed', source: 'override', version: '1.19.4',
          binaryPath: originalBinary, restartRequired: true, diagnosticsPresent: false, error: secret } })),
    } };
  const value = projectDiagnosticRetryFailure(input);
  const stored = { ...value, path: secret, statuses: value.statuses.map(row => ({ ...row, error: secret })) };
  const original = structuredClone(stored);
  assert.deepEqual(projectStoredDiagnosticRetryFailure(stored), value);
  assert.deepEqual(stored, original);
  const malformed = { ...stored, mode: secret, statusCount: -1, refreshClicked: secret,
    invalidations: Array(17).fill(row), statuses: [{ ...value.statuses[0], phase: secret,
      state: secret, source: secret, global: secret }] };
  const projected = projectStoredDiagnosticRetryFailure(malformed);
  assert.equal(projected.mode, null); assert.equal(projected.statusCount, null);
  assert.equal(projected.refreshClicked, null); assert.equal(projected.invalidations, null);
  for (const key of ['phase', 'state', 'source', 'global']) assert.equal(projected.statuses[0][key], null);
  assert(!JSON.stringify(projected).includes(secret)); assert(!JSON.stringify(projected).includes(originalBinary));
  for (const invalid of [null, [], {}, { ...value, phase: secret }, { ...value, schemaVersion: 2 }])
    assert.equal(projectStoredDiagnosticRetryFailure(invalid), undefined);
  const root = await mkdtemp(path.join(os.tmpdir(), 'TEST-ready-diagnostic-'));
  const file = path.join(root, 'ready-retry-failure.json');
  try {
    const json = JSON.stringify(stored, null, 2); assert(Buffer.byteLength(json) <= 8192);
    await writeFile(file, json + ' '.repeat(8192 - Buffer.byteLength(json)));
    const before = readFileSync(file);
    assert.deepEqual(await readDiagnosticRetryFailure(root), value);
    assert.deepEqual(readFileSync(file), before);
    await writeFile(file, Buffer.concat([before, Buffer.from(' ')]));
    await assert.rejects(readDiagnosticRetryFailure(root), /Unavailable closed diagnostic/);
    assert.equal(readFileSync(file).length, 8193);
    await writeFile(file, '{');
    await assert.rejects(readDiagnosticRetryFailure(root), SyntaxError);
    assert.equal(readFileSync(file, 'utf8'), '{');
  } finally { await rm(root, { recursive: true, force: true }); }
});
