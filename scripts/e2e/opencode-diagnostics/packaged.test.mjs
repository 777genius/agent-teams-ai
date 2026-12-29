import assert from 'node:assert/strict';
import test from 'node:test';
import { EventEmitter } from 'node:events';
import { runInNewContext } from 'node:vm';
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readFile, writeFile, symlink, rm, stat, readdir, rename, realpath } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  packagedArguments,
  installerStagingExecutables,
  closePackagedBrowser,
  packagedStopOrder,
  packagedDrainSnapshot,
  retainPackagedLineage,
  packagedOrphanObservation,
  packagedEnvironment,
  packagedTarget,
  containedPath,
  fingerprint,
  packagedHostArtifact,
  packagedHostProvenance,
  runtimeProvenance,
  preparePackagedProfile,
  prepareExistingProject,
  probeOrchestratorVersion,
  packagedRefreshControlState,
  packagedSettingsPreparationState,
  packagedSettingsRequestsSettled,
  packagedSettingsRequestObservation,
  waitForPackagedRefreshPreparation,
} from './packaged.mjs';
import {
  waitForPackagedPreload,
  observeInstallerProgress,
  matchesPackagedPreload,
  refreshSettled,
  waitForSettledDirectory,
  qualifySummary,
  qualifyProjectStatus,
  qualifySettings,
  settingsRefreshSettled,
  settingsRefreshFailure,
  settingsRefreshFailureSummary,
  waitForAppVersion,
  qualifyModels,
  collectPages,
  readCommittedCatalog,
  observeCatalogBridge,
  bridgeObservationLocation,
  qualifyUIRefresh,
  compareCatalogSnapshots,
} from './packaged-verify.mjs';
import {
  retainV1ColdInstallation,
  assertV1InstalledSelection,
  verifyV1ColdRestart,
  captureV1InstalledFiles,
  prepareV1InstalledSelection,
  retainV2ColdInstallation,
  assertV2InstalledSelection,
  verifyV2ColdRestart,
} from './packaged-installation.mjs';

function coldInstallationEvidence() {
  const status = { installed: true, source: 'app-managed', state: 'failed', version: '2.1.4',
    binaryPath: 'C:\\TEST\\user-data\\data\\runtimes\\opencode\\versions\\2.1.4\\bin\\opencode.exe',
    v2Support: 'ready', compatibleV2Version: '2.1.4',
    error: 'OpenCode support is installed. Restart the app to make it available for teams.' };
  return {
    run: 'cold-install', passed: false, installationCompleted: true,
    artifact: { app: { path: 'C:\\TEST\\Agent Teams AI.exe', sha256: 'a'.repeat(64) } },
    host: { source: 'bundled-host',
      main: { pid: 101, birth: '2026-12-10T10:00:00.000Z' },
      host: { pid: 102, birth: '2026-12-10T10:00:01.000Z' } },
    outcomes: { opencodeInstalledVersion: { done: true, value: status } },
    opencode: { path: status.binaryPath, sha256: 'b'.repeat(64), source: 'app-managed', version: '2.1.4' },
    freshDefaultInstall: { requestedGeneration: 'v2', qualifiedV2Version: '2.1.4',
      observedVersion: '2.1.4', observedEngineVersion: '2.1.4' },
    v2Support: { engineVersion: '2.1.4', descriptor: { runtimeVersion: 'TEST-runtime' },
      receipt: { instance: 'TEST-installed-instance' },
      native: { binaryPath: status.binaryPath, version: '2.1.4', sha256: 'b'.repeat(64),
        currentSha256: 'c'.repeat(64), integrity: 'sha512-TEST', platformPackage: '@opencode/cli-windows-x64' } },
  };
}

function coldV1InstallationEvidence(version = '1.19.5') {
  const evidence = coldInstallationEvidence();
  const binaryPath = `C:\\TEST\\user-data\\data\\runtimes\\opencode\\versions\\${version}\\bin\\opencode.exe`;
  const status = { installed: true, source: 'app-managed', state: 'failed', version,
    binaryPath, error: 'OpenCode is installed locally. Restart the app to make it available for teams.' };
  evidence.outcomes = { opencodeVersion: { value: { installed: false, source: 'missing' } },
    runtimeSetup: { value: structuredClone(status) }, opencodeInstalledVersion: { value: status } };
  evidence.opencode = { ...evidence.opencode, path: binaryPath, version: status.version };
  evidence.installedManifest = { path: 'C:\\TEST\\user-data\\data\\runtimes\\opencode\\current.json',
    sha256: 'c'.repeat(64) };
  evidence.installedFiles = {
    native: { path: binaryPath, sha256: evidence.opencode.sha256, device: '1', inode: '2', size: '3' },
    manifest: { ...evidence.installedManifest, device: '1', inode: '4', size: '5' },
  };
  evidence.managedRuntime = { version: status.version, binaryPath, integrity: 'sha512-TEST',
    platformPackage: '@opencode/cli-windows-x64' };
  delete evidence.v2Support;
  delete evidence.freshDefaultInstall;
  return evidence;
}

function joinedV1Selection(evidence, status) {
  return { version: '1.19.5', sourceRevision: status.sourceRevision,
    ownerId: 'TEST-owner', ownerRevision: 'TEST-owner-revision', descriptorSha256: 'e'.repeat(64),
    profileSha256: 'f'.repeat(64), native: evidence.installedFiles.native,
    main: evidence.host.main, host: evidence.host.host };
}

test('V1 setup accepts only the qualified original installation and explicit restart or ready result', () => {
  const evidence = coldV1InstallationEvidence();
  assert.equal(retainV1ColdInstallation(evidence).status.state, 'failed');
  const ready = structuredClone(evidence);
  for (const outcome of ['runtimeSetup', 'opencodeInstalledVersion'])
    ready.outcomes[outcome].value = { ...ready.outcomes[outcome].value, state: 'ready', error: undefined };
  assert.equal(retainV1ColdInstallation(ready).status.state, 'ready');
  for (const version of ['1.19.4', '1.19.6'])
    assert.throws(() => retainV1ColdInstallation(coldV1InstallationEvidence(version)));
  for (const change of [
    (copy) => { copy.passed = true; },
    (copy) => { copy.qualification = 'transport-only'; },
    (copy) => { delete copy.installationCompleted; },
    (copy) => { copy.outcomes.opencodeVersion.value.installed = true; },
    (copy) => { copy.outcomes.runtimeSetup.value.error = 'Native installation failed'; },
    (copy) => { copy.outcomes.runtimeSetup.value.binaryPath = 'C:\\TEST-foreign\\opencode.exe'; },
    (copy) => { copy.outcomes.opencodeInstalledVersion.value.error = 'Unexpected failure'; },
    (copy) => { copy.outcomes.opencodeInstalledVersion.value.version = '1.19.6'; },
    (copy) => { copy.outcomes.opencodeInstalledVersion.value.source = 'path'; },
    (copy) => { copy.outcomes.opencodeInstalledVersion.value.binaryPath = ''; },
    (copy) => { delete copy.opencode.sha256; },
    (copy) => { delete copy.installedManifest; },
    (copy) => { delete copy.installedFiles; },
    (copy) => { copy.installedFiles.native.inode = undefined; },
  ]) {
    const invalid = structuredClone(evidence); change(invalid);
    assert.throws(() => retainV1ColdInstallation(invalid));
  }
});

test('V1 selected Host status retains the installed native and current manifest identity', () => {
  const evidence = coldV1InstallationEvidence(), installation = retainV1ColdInstallation(evidence);
  const status = { installed: true, source: 'captured-host', nativeGeneration: 'v1', state: 'ready',
    version: '1.19.5', sourceRevision: 'd'.repeat(64) };
  evidence.v1Selection = joinedV1Selection(evidence, status);
  assertV1InstalledSelection(installation, status, evidence);
  assert.throws(() => assertV1InstalledSelection(undefined, status, evidence));
  for (const patch of [{ state: 'failed', error: installation.status.error }, { source: 'override' },
    { sourceRevision: undefined }, { nativeGeneration: 'v2' }, { version: '1.19.4' }, { version: '1.19.6' },
    { binaryPath: 'C:\\TEST-foreign\\opencode.exe' }])
    assert.throws(() => assertV1InstalledSelection(installation, { ...status, ...patch }, evidence));
  for (const change of [
    (copy) => { copy.opencode.sha256 = 'e'.repeat(64); },
    (copy) => { copy.installedManifest.sha256 = 'e'.repeat(64); },
    (copy) => { copy.managedRuntime.version = '1.19.6'; },
    (copy) => { delete copy.v1Selection; },
    (copy) => { copy.v1Selection.sourceRevision = 'e'.repeat(64); },
    (copy) => { copy.installedFiles.manifest.inode = 'changed'; },
  ]) {
    const changed = structuredClone(evidence); change(changed);
    assert.throws(() => assertV1InstalledSelection(installation, status, changed));
  }
});

test('V1 selected Host accepts omitted installer fields after its current source is joined', () => {
  const evidence = coldV1InstallationEvidence(), installation = retainV1ColdInstallation(evidence);
  const status = { installed: true, source: 'captured-host', nativeGeneration: 'v1', state: 'ready',
    sourceRevision: 'd'.repeat(64) };
  evidence.v1Selection = joinedV1Selection(evidence, status);
  assertV1InstalledSelection(installation, status, evidence);
  assert.equal(status.version, undefined, 'Original public status must remain unchanged');
});

test('V1 qualification requires the same artifact and new app and Host identities', () => {
  const installation = retainV1ColdInstallation(coldV1InstallationEvidence());
  const restarted = { run: 'cold', artifact: installation.artifact,
    host: { source: 'bundled-host', main: { pid: 201, birth: '2026-12-10T10:01:00.000Z' },
      host: { pid: 202, birth: '2026-12-10T10:01:01.000Z' } } };
  assert.equal(verifyV1ColdRestart(installation, restarted).installationRun, 'cold-install');
  for (const role of ['main', 'host']) {
    const unchanged = structuredClone(restarted); unchanged.host[role] = installation.host[role];
    assert.throws(() => verifyV1ColdRestart(installation, unchanged), /new .* process/);
  }
  const changed = structuredClone(restarted); changed.artifact.app.sha256 = 'e'.repeat(64);
  assert.throws(() => verifyV1ColdRestart(installation, changed));
});

test('V2 installation preserves restart-needed status as setup and refuses false qualification', () => {
  const evidence = coldInstallationEvidence();
  const installation = retainV2ColdInstallation(evidence);
  assert.equal(installation.status.state, 'failed');
  assert.equal(installation.status.error, evidence.outcomes.opencodeInstalledVersion.value.error);
  assert.equal(evidence.passed, false);
  for (const change of [
    (copy) => { copy.passed = true; },
    (copy) => { delete copy.installationCompleted; },
    (copy) => { copy.qualification = 'transport-only'; },
    (copy) => { copy.outcomes.opencodeInstalledVersion.value.error = 'Unexpected install failure'; },
    (copy) => { copy.outcomes.opencodeInstalledVersion.value.source = 'path'; },
    (copy) => { copy.opencode.sha256 = 'd'.repeat(64); },
    (copy) => { copy.freshDefaultInstall.qualifiedV2Version = '2.1.5'; },
  ]) {
    const invalid = structuredClone(evidence);
    change(invalid);
    assert.throws(() => retainV2ColdInstallation(invalid));
  }
});

test('cold installed V2 requires new app and Host identities and identical native/support bytes', () => {
  const installation = retainV2ColdInstallation(coldInstallationEvidence());
  const restarted = { run: 'cold', artifact: installation.artifact, v2Support: installation.v2Support,
    host: { source: 'bundled-host',
      main: { pid: 201, birth: '2026-12-10T10:01:00.000Z' },
      host: { pid: 202, birth: '2026-12-10T10:01:01.000Z' } } };
  assert.equal(verifyV2ColdRestart(installation, restarted).installationRun, 'cold-install');
  for (const role of ['main', 'host']) {
    const unchanged = structuredClone(restarted);
    unchanged.host[role] = installation.host[role];
    assert.throws(() => verifyV2ColdRestart(installation, unchanged), /new .* process/);
    const reusedPid = structuredClone(restarted);
    reusedPid.host[role].pid = installation.host[role].pid;
    verifyV2ColdRestart(installation, reusedPid); // A PID can be reused, but its birth cannot.
  }
  for (const change of [
    (copy) => { delete copy.host.main.birth; },
    (copy) => { copy.artifact.app.sha256 = 'e'.repeat(64); },
    (copy) => { copy.v2Support.native.sha256 = 'e'.repeat(64); },
    (copy) => { copy.v2Support.receipt.instance = 'TEST-replacement'; },
  ]) {
    const invalid = structuredClone(restarted);
    change(invalid);
    assert.throws(() => verifyV2ColdRestart(installation, invalid));
  }
});

test('captured V2 status qualifies only the ready original source beside unchanged installed bytes', () => {
  const installation = retainV2ColdInstallation(coldInstallationEvidence());
  const status = { installed: true, source: 'captured-host', nativeGeneration: 'v2', state: 'ready',
    version: '2.1.4', engineVersion: '2.1.4', v2Support: 'ready', sourceRevision: 'd'.repeat(64) };
  assertV2InstalledSelection(installation, status, installation.v2Support);
  assert.throws(() => assertV2InstalledSelection(undefined, status, installation.v2Support));
  for (const patch of [
    { state: 'failed', error: installation.status.error }, { source: 'override' },
    { sourceRevision: undefined }, { nativeGeneration: 'v1' }, { version: '2.1.5' },
    { engineVersion: '2.1.5' }, { binaryPath: 'C:\\TEST-foreign\\opencode.exe' },
  ]) assert.throws(() => assertV2InstalledSelection(installation, { ...status, ...patch }, installation.v2Support));
  const changed = structuredClone(installation.v2Support);
  changed.native.sha256 = 'e'.repeat(64);
  assert.throws(() => assertV2InstalledSelection(installation, status, changed));
});

test('a support-only repair before its restart may report only the explicit restart instruction', () => {
  const installation = retainV2ColdInstallation(coldInstallationEvidence());
  const pending = { installed: true, source: 'app-managed', state: 'failed', version: '2.1.4',
    compatibleV2Version: '2.1.4', v2Support: 'ready',
    error: 'OpenCode support is installed. Restart the app to make it available for teams.' };
  assertV2InstalledSelection(installation, pending, installation.v2Support, { restartPending: true });
  assert.throws(() => assertV2InstalledSelection(installation, pending, installation.v2Support));
  for (const patch of [
    { error: 'TEST other failure' }, { v2Support: 'missing' }, { source: 'captured-host' },
    { version: '2.1.5' }, { compatibleV2Version: '2.1.5' }, { installed: false },
  ]) assert.throws(() => assertV2InstalledSelection(installation, { ...pending, ...patch },
    installation.v2Support, { restartPending: true }));
  const changed = structuredClone(installation.v2Support);
  changed.native.sha256 = 'e'.repeat(64);
  assert.throws(() => assertV2InstalledSelection(installation, pending, changed, { restartPending: true }));
});

test('actual packaged runner drains setup before cold qualification and never passes setup alone', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'packaged-install-restart-test-'));
  const runner = new URL('./run-packaged.mjs', import.meta.url);
  const loader = path.join(root, 'loader.mjs'), mock = path.join(root, 'native-boundary.mjs');
  const fixture = path.join(root, 'installation.json');
  await writeFile(fixture, JSON.stringify({ v2: coldInstallationEvidence(), v1: coldV1InstallationEvidence() }));
  await writeFile(mock, `
    import assert from 'node:assert/strict';
    import { EventEmitter } from 'node:events';
    import { readFileSync, writeFileSync } from 'node:fs';
    import path from 'node:path';
    import { packagedArguments as parse, packagedDrainSnapshot, packagedOrphanObservation }
      from ${JSON.stringify(new URL('./packaged.mjs', import.meta.url).href)};
    export { packagedDrainSnapshot, packagedOrphanObservation };
    export { sameIdentity, ownedTree } from ${JSON.stringify(new URL('./platform.mjs', import.meta.url).href)};
    export { settingsRefreshFailureSummary } from ${JSON.stringify(new URL('./packaged-verify.mjs', import.meta.url).href)};
    export { assertV2SupportWarmReuse } from ${JSON.stringify(new URL('./v2-support-repair.mjs', import.meta.url).href)};
    export const packagedArguments = (args) => parse(args, 'win32');
    const root = process.env.TEST_PACKAGED_ROOT, scenario = process.env.TEST_PACKAGED_CASE;
    const v1 = scenario.startsWith('v1'), failure = scenario.replace(/^v1-/, '');
    const file = path.join(root, 'manifest.json'), traceFile = path.join(root, 'trace.json');
    const fixture = JSON.parse(readFileSync(${JSON.stringify(fixture)}, 'utf8'))[v1 ? 'v1' : 'v2'];
    const trace = []; let live = [], sequence = 0;
    const record = (event) => { trace.push(event); writeFileSync(traceFile, JSON.stringify(trace)); };
    const read = () => JSON.parse(readFileSync(file, 'utf8'));
    const write = (name, value) => writeFileSync(path.join(root, name), JSON.stringify(value));
    const ok = {status:0, stdout:'', stderr:''};
    export const processes = () => live;
    export const listeners = () => [];
    export const windowsCleanupEvidence = () => ({});
    export const prepareV2SupportRepair = (data) => {
      assert(!data.launcher); assert(data.v2SupportCold);
      return {before:data.v2SupportCold};
    };
    export function spawn(_executable, args) {
      assert.equal(args[1], 'start'); assert.equal(live.length, 0);
      const data = read(); assert(!data.launcher);
      record('start:' + data.run); sequence++;
      const birth = new Date(1796896800000 + sequence * 1000).toISOString();
      const pid = 100 + sequence * 10;
      data.launcher = {pid, parent:1, birth, executable:'node'};
      live = [data.launcher, {pid:pid+1, parent:pid, birth, executable:data.artifact.app.path},
        {pid:pid+2, parent:pid+1, birth, executable:'TEST-host-node'}];
      write('manifest.json', data);
      const child = new EventEmitter(); child.unref = () => {}; return child;
    }
    export function spawnSync(executable, args) {
      if (executable === 'powershell.exe') return {...ok, stdout:'{"observationOnly":true}'};
      const mode = args[1];
      if (mode === 'seed-packaged') {
        write('manifest.json', {root, runtimeSetup:v1 ? 'app-install' : 'app-install-v2-repair',
          artifact:fixture.artifact});
        return {...ok, stdout:root};
      }
      const data = read();
      if (mode === 'inspect') return ok;
      record(mode + ':' + data.run);
      if (mode === 'verify') {
        let evidence = structuredClone(fixture);
        evidence.host.main = live[1]; evidence.host.host = live[2];
        if (data.run === 'cold-install') {
          if (failure === 'setup-missing') delete evidence.installationCompleted;
          if (failure === 'setup-qualified') evidence.passed = true;
        } else {
          assert(data.coldInstallation?.installationCompleted);
          assert(trace.indexOf('stop:cold-install') < trace.indexOf('start:cold'));
          evidence = {run:data.run, passed:true, qualification:'provider-inventory', providerQualified:true,
            v2Support:fixture.v2Support};
          if (failure === 'cold-failed' && data.run === 'cold') {
            evidence.passed = false; evidence.error = 'TEST cold Dashboard qualification failed';
          }
        }
        write(data.run + '/evidence.json', evidence);
        return evidence.error ? {...ok, status:1} : ok;
      }
      assert.equal(mode, 'stop');
      if (failure === 'cleanup-failed') return {...ok, status:1};
      write('cleanup-identities.json', live);
      live = []; return ok;
    }
  `);
  await writeFile(loader, `
    export async function resolve(specifier, context, next) {
      const native = ['node:child_process', './packaged.mjs', './platform.mjs',
        './packaged-verify.mjs', './v2-support-repair.mjs'];
      return context.parentURL === ${JSON.stringify(runner.href)} && native.includes(specifier)
        ? {url:${JSON.stringify(pathToFileURL(mock).href)}, shortCircuit:true} : next(specifier, context);
    }
  `);
  try {
    for (const scenario of ['pass', 'setup-missing', 'setup-qualified', 'cleanup-failed', 'cold-failed',
      'v1', 'v1-setup-missing', 'v1-setup-qualified', 'v1-cleanup-failed', 'v1-cold-failed']) {
      await t.test(scenario, async () => {
        const sandbox = path.join(root, scenario); await mkdir(sandbox);
        const result = await new Promise((resolve) => execFile(process.execPath,
          ['--experimental-loader', pathToFileURL(loader).href, fileURLToPath(runner),
            '--packaged-executable', 'C:\\TEST\\Agent Teams AI.exe', '--runtime-setup',
            scenario.startsWith('v1') ? 'app-install' : 'app-install-v2-repair'],
          {timeout:15000, env:{...process.env, TEST_PACKAGED_ROOT:sandbox, TEST_PACKAGED_CASE:scenario}},
          (error, stdout, stderr) => resolve({error, stdout, stderr})));
        const receipt = JSON.parse(await readFile(path.join(sandbox, 'packaged-runs.json'), 'utf8'));
        const trace = JSON.parse(await readFile(path.join(sandbox, 'trace.json'), 'utf8'));
        assert.equal(receipt.passed, scenario === 'pass' || scenario === 'v1', result.stderr);
        assert.equal(Boolean(result.error), !receipt.passed, result.stderr);
        if (scenario === 'pass' || scenario === 'v1') {
          const runs = scenario === 'v1' ? ['cold-install', 'cold', 'warm-1', 'warm-2']
            : ['cold-install', 'cold', 'warm-1', 'warm-2', 'support-repair', 'support-repair-restart'];
          assert.deepEqual(trace, runs.flatMap((run) => ['start', 'verify', 'stop'].map((mode) => mode + ':' + run)));
          assert.equal(receipt.providerQualified, true);
          assert.equal(receipt.results[0].passed, false);
          assert.equal(receipt.results[0].installationCompleted, true);
          assert(receipt.results.slice(1).every((row) => row.passed && row.cleanup));
        } else {
          assert.equal(receipt.providerQualified, false);
          assert.deepEqual(trace, (scenario.endsWith('cold-failed') ? ['cold-install', 'cold'] : ['cold-install'])
            .flatMap((run) => ['start', 'verify', 'stop'].map((mode) => mode + ':' + run)));
          if (scenario.endsWith('cleanup-failed')) {
            const manifest = JSON.parse(await readFile(path.join(sandbox, 'manifest.json'), 'utf8'));
            assert.equal(manifest.coldInstallation, undefined);
            assert(manifest.launcher, 'Failed cleanup must retain its original owner');
          }
        }
      });
    }
  } finally { await rm(root, {recursive:true, force:true}); }
});

test('installer diagnostics detect V1 and V2 leaves independently of the requested default mode', async () => {
  const name = 'installing-123-TEST';
  for (const [generation, leaf] of [
    ['v1', 'opencode.exe'],
    ['v2', 'bin/opencode.exe'],
  ]) {
    const observed = [];
    const result = await installerStagingExecutables(name, async (relative) => {
      observed.push(relative);
      return relative === `${name}/${leaf}`
        ? { state: 'present', kind: 'file', size: 123 }
        : { state: 'missing' };
    });
    assert.equal(result.generation, generation);
    assert.equal(result.executableRelative, `${name}/${leaf}`);
    assert.equal(result.executable.state, 'present');
    assert.deepEqual(observed, [`${name}/opencode.exe`, `${name}/bin/opencode.exe`]);
  }
  const empty = await installerStagingExecutables(name, async () => ({ state: 'missing' }));
  assert.equal(empty.generation, 'unknown');
  assert.equal(empty.executableRelative, null);
  await assert.rejects(
    installerStagingExecutables(name, async () => ({ state: 'present', kind: 'file' })),
    /ambiguous/
  );
  await assert.rejects(
    installerStagingExecutables(name, async () => ({ state: 'present', kind: 'directory' })),
    /not regular/
  );
});

test('serialized installer progress retains verification and failure after a download flood within its original cap', () => {
  // Exercise the actual self-contained function serialized into the renderer callback.
  const observe = runInNewContext(`(${observeInstallerProgress.toString()})`);
  const observation = { records: [], overflow: false };
  for (let sample = 0; sample < 1000; sample++)
    observe(observation, {
      state: 'downloading',
      progress: { phase: 'downloading', detail: `Downloading ${sample}` },
    });
  for (const [state, detail] of [
    ['installing', 'Extracting'],
    ['installing', 'Verifying'],
    ['failed', 'EPERM rename'],
  ])
    observe(observation, { state, progress: { phase: state, detail } });
  assert.equal(observation.overflow, false);
  assert.equal(observation.records.length, 5);
  assert.equal(observation.records[0].detail, 'Downloading 0');
  assert.equal(observation.records[1].detail, 'Downloading 999');
  assert.deepEqual(
    observation.records.slice(2).map((row) => row.detail),
    ['Extracting', 'Verifying', 'EPERM rename']
  );
  for (let sample = 0; sample < 200; sample++)
    observe(observation, {
      state: 'installing',
      progress: { phase: `unexpected-${sample}`, detail: 'x'.repeat(1000) },
    });
  observe(observation, { state: 'failed', progress: { phase: 'failed', detail: 'final refusal' } });
  assert.equal(observation.overflow, true);
  assert.equal(observation.records.length, 120);
  assert.equal(observation.records.at(-1).detail, 'final refusal');
  assert(
    observation.records.every(
      (row) => row.state.length <= 64 && row.phase.length <= 64 && row.detail.length <= 256
    )
  );
});

const exe = 'C:\\test builds\\win-unpacked\\Agent Teams AI.exe';
const preparationControl = ({ style = {}, rect = {}, ...patch } = {}) => ({
  isConnected: true,
  disabled: false,
  ownerDocument: {
    defaultView: {
      getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1', ...style }),
    },
  },
  getClientRects: () => [{}],
  getBoundingClientRect: () => ({ width: 24, height: 24, y: 2000, ...rect }),
  getAttribute: () => 'Re-check OpenCode',
  ...patch,
});
test('packaged refresh preparation waits for a temporarily disabled control with a ready catalog', async () => {
  let elapsed = 0;
  let samples = 0;
  const control = preparationControl({ disabled: true });
  const result = await waitForPackagedRefreshPreparation(
    () => {
      control.disabled = ++samples < 3;
      return {
        catalog: { state: 'ready', models: ['model'] },
        control: packagedRefreshControlState(control),
      };
    },
    {
      now: () => elapsed,
      pause: async (ms) => {
        elapsed += ms;
      },
    }
  );
  assert.equal(samples, 3);
  assert.equal(result.ready, true);
  assert.equal(result.control.disabled, false);
  assert.equal(result.elapsedMs, 1000);
});

test('settings preparation waits for enabled refresh despite a ready-looking partial catalog', async () => {
  let elapsed = 0;
  let samples = 0;
  const control = preparationControl({ disabled: true });
  const document = {
    querySelector: (selector) =>
      selector.includes('loading-skeleton')
        ? null
        : selector.includes('refresh-catalog')
          ? control
          : {},
  };
  const result = await waitForPackagedRefreshPreparation(
    () => {
      control.disabled = ++samples < 3;
      return {
        ...packagedSettingsPreparationState(document, packagedRefreshControlState),
        requestsSettled: true,
      };
    },
    {
      phase: 'settings',
      now: () => elapsed,
      pause: async (ms) => {
        elapsed += ms;
      },
    }
  );
  assert.equal(samples, 3);
  assert.equal(result.ready, true);
  assert.equal(result.control.disabled, false);
  assert.equal(result.elapsedMs, 500);
  assert.equal(result.budgetMs, 90000);
});

for (const [label, catalog, control, reason] of [
  ['missing control', { state: 'ready' }, null, 'control-missing'],
  [
    'permanently disabled control',
    { state: 'ready' },
    preparationControl({ disabled: true }),
    'control-disabled',
  ],
  [
    'hidden control',
    { state: 'ready' },
    preparationControl({ style: { visibility: 'hidden' } }),
    'control-hidden',
  ],
  [
    'zero-size control',
    { state: 'ready' },
    preparationControl({ rect: { width: 0 } }),
    'control-hidden',
  ],
  [
    'disconnected control',
    { state: 'ready' },
    preparationControl({ isConnected: false }),
    'control-disconnected',
  ],
  ['loading catalog', { state: 'loading' }, preparationControl(), 'catalog-loading'],
  ['missing catalog state', {}, preparationControl(), 'catalog-unavailable'],
  ['empty catalog state', { state: '' }, preparationControl(), 'catalog-unavailable'],
]) {
  test(`packaged refresh preparation refuses ${label} in both original phase budgets`, async () => {
    for (const [phase, budgetMs, limit] of [
      ['dashboard', 120000, 240],
      ['settings', 90000, 360],
    ]) {
      let elapsed = 0;
      const result = await waitForPackagedRefreshPreparation(
        () => ({ catalog, control: packagedRefreshControlState(control), requestsSettled: true }),
        {
          phase,
          now: () => elapsed,
          pause: async (ms) => {
            elapsed += ms;
          },
        }
      );
      assert.equal(result.ready, false);
      assert.equal(result.timedOut, true);
      assert.equal(result.lastReason, reason);
      assert.equal(result.samples, limit);
      assert.equal(result.elapsedMs, budgetMs);
      assert.equal(result.budgetMs, budgetMs);
    }
  });
}

test('settings preparation preserves initial list, skeleton and observed-request guards', async () => {
  const control = preparationControl();
  for (const scenario of ['missing-list', 'skeleton', 'pending-requests', 'missing-settlement']) {
    let elapsed = 0;
    const document = {
      querySelector: (selector) =>
        selector.includes('refresh-catalog')
          ? control
          : selector.includes('loading-skeleton')
            ? scenario === 'skeleton'
              ? {}
              : null
            : scenario === 'missing-list'
              ? null
              : {},
    };
    const result = await waitForPackagedRefreshPreparation(
      () => ({
        ...packagedSettingsPreparationState(document, packagedRefreshControlState),
        requestsSettled:
          scenario === 'missing-settlement' ? undefined : scenario !== 'pending-requests',
      }),
      {
        phase: 'settings',
        now: () => elapsed,
        pause: async (ms) => {
          elapsed += ms;
        },
      }
    );
    assert.equal(result.ready, false);
    assert.equal(
      result.lastReason,
      ['pending-requests', 'missing-settlement'].includes(scenario)
        ? 'requests-unsettled'
        : 'catalog-loading'
    );
    assert.equal(result.elapsedMs, 90000);
  }
});

test('settings preparation requires nonempty complete successful nonoverflow observations', () => {
  const complete = { completedAt: 1, response: {} };
  assert.equal(packagedSettingsRequestsSettled({ overflow: false, records: [complete] }), true);
  for (const requests of [
    undefined,
    { records: [complete] },
    { overflow: true, records: [complete] },
    { overflow: false, records: [] },
    { overflow: false, records: [{ response: {} }] },
    { overflow: false, records: [{ completedAt: 1 }] },
    { overflow: false, records: [{ ...complete, error: 'failed' }] },
    { overflow: false, records: [{ ...complete, response: { error: 'failed' } }] },
  ])
    assert.equal(packagedSettingsRequestsSettled(requests), false);
});

test('settings preparation records terminal request counters without response data', () => {
  assert.deepEqual(
    packagedSettingsRequestObservation({
      overflow: false,
      records: [
        { completedAt: 1, response: { secret: 'not retained' } },
        { completedAt: 2, response: { error: 'not retained' } },
        {},
      ],
    }),
    { overflow: false, count: 3, completed: 2, errors: 1, settled: false }
  );
});

test('packaged refresh preparation includes asynchronous reads in its global deadline', async () => {
  let elapsed = 0;
  const result = await waitForPackagedRefreshPreparation(
    async () => {
      elapsed += 300;
      return {
        catalog: { state: 'ready' },
        control: packagedRefreshControlState(preparationControl({ disabled: true })),
      };
    },
    {
      now: () => elapsed,
      pause: async (ms) => {
        elapsed += ms;
      },
    }
  );
  assert.equal(result.ready, false);
  assert.equal(result.elapsedMs, 120000);
  assert.equal(result.samples, 150);
  const late = await waitForPackagedRefreshPreparation(
    () => {
      elapsed += 90001;
      return {
        catalog: { state: 'ready' },
        control: packagedRefreshControlState(preparationControl()),
        requestsSettled: true,
      };
    },
    { phase: 'settings', now: () => elapsed, pause: async () => assert.fail('No time remains') }
  );
  assert.equal(late.ready, false);
  assert.equal(late.timedOut, true);
  assert.equal(late.elapsedMs, 90001);
});

test('packaged refresh preparation bounds an unfinished read by the remaining deadline', async () => {
  let clockReads = 0;
  const result = await waitForPackagedRefreshPreparation(() => new Promise(() => {}), {
    now: () => [0, 119999, 120000][Math.min(clockReads++, 2)],
  });
  assert.equal(result.ready, false);
  assert.equal(result.readTimedOut, true);
  assert.equal(result.elapsedMs, 120000);
  assert.equal(result.samples, 0);
});

test('packaged refresh preparation preserves recoverable catalog errors and actual read failures', async () => {
  const result = await waitForPackagedRefreshPreparation(() => ({
    catalog: { state: 'error' },
    control: packagedRefreshControlState(preparationControl()),
  }));
  assert.equal(result.ready, true);
  assert.equal(result.control.title, 'Re-check OpenCode');
  await assert.rejects(
    waitForPackagedRefreshPreparation(() => {
      throw new Error('actual CDP failure');
    }),
    /actual CDP failure/
  );
});

test('explicit packaged arguments are bounded, Windows-only and never accept runtime overrides', () => {
  assert.deepEqual(packagedArguments(['--packaged-executable', exe], 'win32'), {
    executable: exe,
    runtimeSetup: 'none',
  });
  assert.equal(
    packagedArguments(['--packaged-executable', exe, '--runtime-setup', 'app-install'], 'win32')
      .runtimeSetup,
    'app-install'
  );
  assert.equal(packagedArguments([
    '--packaged-executable', exe, '--runtime-setup', 'app-install-v2-repair',
  ], 'win32').runtimeSetup, 'app-install-v2-repair');
  assert.throws(() => packagedArguments([
    '--packaged-executable', exe, '--runtime-setup', 'app-install-v2-repair',
    '--candidate-evidence', 'C:\\TEST\\runtime-candidate-evidence.json',
  ], 'win32'), /Published V2 repair cannot use candidate evidence/);
  for (const bad of [
    'agent.exe',
    'C:agent.exe',
    '\\\\host\\share\\agent.exe',
    'https://host/app.exe',
    'C:\\Setup.exe',
    'C:\\uninstall.exe',
    'C:\\a.cmd',
    'C:\\app.exe:stream',
    'C:\\app.exe\n',
  ])
    assert.throws(() => packagedArguments(['--packaged-executable', bad], 'win32'));
  for (const args of [
    [],
    ['--exe', exe],
    ['--packaged-executable', exe, '--allow-fallback'],
    ['--packaged-executable', exe, '--runtime-setup', 'https://example/runtime'],
    ['--packaged-executable', exe, '--opencode', 'C:\\dev\\opencode.exe'],
  ])
    assert.throws(() => packagedArguments(args, 'win32'));
  assert.throws(() => packagedArguments(['--packaged-executable', exe], 'linux'));
});

test('packaged environment reuses isolation without inheriting credentials, PATH or developer runtime plumbing', () => {
  const data = {
    home: 'C:\\sandbox\\home',
    userData: 'C:\\sandbox\\user-data',
    temp: 'C:\\sandbox\\tmp',
  };
  const inherited = {
    SystemRoot: 'C:\\Windows',
    Path: 'C:\\developer\\bin',
    PATH: 'C:\\npm',
    HOME: 'C:\\real-user',
    APPDATA: 'C:\\real-user\\roaming',
    ProgramFiles: 'C:\\Program Files',
    NVM_HOME: 'C:\\nvm',
    NVM_SYMLINK: 'C:\\nodejs',
    NODE_OPTIONS: '--require=evil',
    ELECTRON_RUN_AS_NODE: '1',
    OPENCODE_BIN_PATH: 'C:\\installed.exe',
    CLAUDE_AGENT_TEAMS_ORCHESTRATOR_CLI_PATH: 'C:\\developer.exe',
    ANTHROPIC_API_KEY: 'secret',
    OPENAI_API_KEY: 'secret',
    OPENCODE_CONFIG: 'real.json',
    HTTP_PROXY: 'credential',
    ComSpec: 'C:\\custom-shell.exe',
    USERPROFILE: 'C:\\real-user',
  };
  const env = packagedEnvironment(data, inherited, path.win32);
  assert.equal(env.ProgramFiles, inherited.ProgramFiles);
  assert.equal(env.HOME, data.home);
  assert.equal(env.USERPROFILE, data.home);
  assert.equal(env.AGENT_TEAMS_ELECTRON_USER_DATA_DIR, data.userData);
  assert.equal(
    env.PATH,
    'C:\\Windows\\System32;C:\\Windows;C:\\Windows\\System32\\WindowsPowerShell\\v1.0'
  );
  assert.equal(env.ComSpec, 'C:\\Windows\\System32\\cmd.exe');
  for (const key of [
    'NVM_HOME',
    'NVM_SYMLINK',
    'NODE_OPTIONS',
    'NODE_BINARY',
    'OPENCODE_BIN_PATH',
    'CLAUDE_CLI_PATH',
    'CLAUDE_AGENT_TEAMS_ORCHESTRATOR_CLI_PATH',
    'ANTHROPIC_API_KEY',
    'OPENAI_API_KEY',
    'OPENCODE_CONFIG',
    'HTTP_PROXY',
    'ELECTRON_RUN_AS_NODE',
  ])
    assert.equal(env[key], undefined, key);
  assert(!JSON.stringify(env).includes('real-user'));
  assert(!JSON.stringify(env).includes('secret'));
  assert.throws(() => packagedEnvironment(data, {}, path.win32));
});

test('only exact packaged file entrypoint after ownership proof, never arbitrary file pages', () => {
  const renderer = 'C:\\test builds\\win-unpacked\\resources\\app.asar\\out\\renderer\\index.html';
  const target = {
    type: 'page',
    url: 'file:///C:/test%20builds/win-unpacked/resources/app.asar/out/renderer/index.html',
  };
  assert.equal(packagedTarget([target], renderer, true, path.win32), target);
  assert.equal(
    packagedTarget([{ ...target, url: target.url + '#/dashboard' }], renderer, true, path.win32)
      .type,
    'page'
  );
  assert.throws(() => packagedTarget([target], renderer, false, path.win32));
  assert.throws(() => packagedTarget([target, target], renderer, true, path.win32));
  for (const url of [
    'http://localhost:5173',
    'file:///C:/other/index.html',
    target.url + '?dev=true',
    target.url.replace('app.asar', 'another.asar'),
    target.url.replace('file:///', 'file://server/'),
    'file:///C:/bad%ZZ',
  ])
    assert.throws(() => packagedTarget([{ ...target, url }], renderer, true, path.win32));
  assert.throws(() =>
    packagedTarget([{ ...target, type: 'service_worker' }], renderer, true, path.win32)
  );
});

async function packagedHostFixture(t) {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'packaged Host TEST-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const resources = path.join(root, 'resources');
  const lock = JSON.parse(await readFile(new URL('../../../legacy-host.lock.json', import.meta.url), 'utf8'));
  const platform = `win32-${process.arch}`;
  const nodeRoot = path.join(resources, 'legacy-agent-host/node', `v${lock.nodeVersion}`, platform);
  const hostRoot = path.join(resources, 'legacy-agent-host/host/packages/0000');
  await mkdir(nodeRoot, { recursive: true });
  await mkdir(path.join(hostRoot, 'dist'), { recursive: true });
  await writeFile(path.join(hostRoot, 'package.json'), JSON.stringify({
    name: '@agent-teams/legacy-agent-host', type: 'module', exports: { './cli': './dist/cli.js' },
  }));
  await writeFile(path.join(hostRoot, 'dist/cli.js'), '// TEST Host entry; never executed\n');
  await writeFile(path.join(nodeRoot, 'node.exe'), 'TEST staged Node; never executed');
  const node = await fingerprint(path.join(nodeRoot, 'node.exe'));
  await writeFile(path.join(nodeRoot, 'manifest.json'), JSON.stringify({
    schemaVersion: 1, version: lock.nodeVersion, platform, executable: 'node.exe',
    archiveSha256: lock.platforms[platform].sha256, binarySha256: node.sha256,
  }));
  const host = await packagedHostArtifact(resources, platform);
  const data = { platform: 'win32', artifact: {
    app: { path: path.join(root, 'AgentTeamsAI.exe') },
    archive: { path: path.join(resources, 'app.asar') }, host,
  }, launcher: { pid: 101, parent: 1, birth: '2026-12-10T00:00:00.0000000Z' } };
  const rows = [data.launcher,
    { pid: 102, parent: 101, birth: '2026-12-10T00:00:01.0000000Z', executable: data.artifact.app.path },
    { pid: 103, parent: 102, birth: '2026-12-10T00:00:02.0000000Z', executable: host.node.path }];
  const calls = { census: 0, query: 0 };
  const command = `"${host.node.path}" "${host.entry.path}"`;
  const observe = {
    census: () => { calls.census++; return structuredClone(rows); },
    query: script => {
      calls.query++;
      assert.match(script, /-Filter 'ProcessId=103'/);
      return JSON.stringify({ ...rows[2], command });
    },
  };
  const health = { installed: true, launchError: null, binaryPath: null,
    displayName: 'Agent Teams Host', installedVersion: 'desktop-host' };
  return { data, rows, calls, command, observe, health, resources };
}

async function packagedV1SourceFixture(t) {
  const f = await packagedHostFixture(t), userData = path.join(path.dirname(f.resources), 'user-data');
  const hostRoot = path.join(userData, 'agent-backend/host'), store = path.join(hostRoot, 'store');
  const managedRoot = path.join(userData, 'data/runtimes/opencode');
  await mkdir(store, { recursive: true }); await mkdir(managedRoot, { recursive: true });
  const binaryPath = path.join(managedRoot, 'opencode.exe'), manifestPath = path.join(managedRoot, 'current.json');
  await writeFile(binaryPath, 'TEST installed V1 bytes; never executed');
  const managedRuntime = { version: '1.19.5', binaryPath, integrity: 'sha512-TEST', platformPackage: '@opencode/cli-windows-x64' };
  await writeFile(manifestPath, JSON.stringify(managedRuntime));
  const opencode = { ...await fingerprint(binaryPath), source: 'app-managed', version: '1.19.5' };
  const installedManifest = await fingerprint(manifestPath);
  const evidence = { ...coldV1InstallationEvidence(), artifact: f.data.artifact, opencode, installedManifest, managedRuntime,
    installedFiles: await captureV1InstalledFiles(opencode, installedManifest) };
  for (const key of ['runtimeSetup', 'opencodeInstalledVersion']) evidence.outcomes[key].value.binaryPath = binaryPath;
  const installation = retainV1ColdInstallation(evidence), owner = { ownerId: 'TEST-owner', revision: 'TEST-owner-revision' };
  const profileId = 'TEST-profile', executable = { path: opencode.path, sha256: opencode.sha256 };
  const profile = { owner: { ...owner, profileId, storageRoot: store,
    nodeSha256: f.data.artifact.host.node.sha256, hostEntrySha256: f.data.artifact.host.entry.sha256 },
    management: [{ provider: 'opencode', profileId: 'TEST-management', configRevision: 'TEST-config', executable }],
    runtime: { providerTemplates: [{ provider: 'opencode', protocolRevision: '1.19.5', executable }] } };
  const profilePath = path.join(hostRoot, 'profile.json'), descriptorPath = path.join(hostRoot, 'descriptor.json');
  await writeFile(profilePath, JSON.stringify(profile));
  const descriptor = { defaultOwner: owner, owners: [{ ...owner, storageRoot: store, profile: { profileId,
    nodeExecutable: f.data.artifact.host.node.path, nodeSha256: f.data.artifact.host.node.sha256,
    hostEntry: f.data.artifact.host.entry.path, hostEntrySha256: f.data.artifact.host.entry.sha256,
    env: { LEGACY_AGENT_HOST_PROFILE_PATH: profilePath, LEGACY_AGENT_HOST_PROFILE_SHA256: (await fingerprint(profilePath)).sha256 } } }],
    management: [{ owner, runtimeId: 'opencode', contextId: 'local', projectPath: null, profileId: 'TEST-management', configRevision: 'TEST-config' }] };
  await writeFile(descriptorPath, JSON.stringify(descriptor));
  const pointerPath = path.join(hostRoot, 'current-selection.json');
  await writeFile(pointerPath, JSON.stringify({ version: 1, descriptor: await fingerprint(descriptorPath) }));
  const status = { installed: true, state: 'ready', nativeGeneration: 'v1', source: 'captured-host', sourceRevision: 'd'.repeat(64) };
  return { ...f, data: { ...f.data, userData, coldInstallation: installation }, status, evidence, pointerPath, store };
}

test('V1 source witness joins original files inside the existing owned packaged Host observation', async t => {
  const f = await packagedV1SourceFixture(t), status = structuredClone(f.status); let selected;
  const host = await packagedHostProvenance(f.data, async () => {
    selected = await prepareV1InstalledSelection(f.data, f.status); return f.health;
  }, f.observe);
  await selected.assertCurrent();
  const evidence = { ...f.evidence, host, v1Selection: { ...selected.proof, main: host.main, host: host.host } };
  assertV1InstalledSelection(f.data.coldInstallation, f.status, evidence);
  assert.deepEqual(f.status, status); assert.deepEqual(f.calls, { census: 2, query: 2 });
});

test('V1 source witness refuses missing source proof and a foreign selected Host', async t => {
  for (const kind of ['pointer', 'revision', 'host']) {
    const f = await packagedV1SourceFixture(t);
    if (kind === 'pointer') await rename(f.pointerPath, f.pointerPath + '.retired');
    if (kind === 'revision') delete f.status.sourceRevision;
    if (kind === 'host') f.data.artifact.host.node = { ...f.data.artifact.host.node, sha256: 'f'.repeat(64) };
    await assert.rejects(prepareV1InstalledSelection(f.data, f.status));
  }
});

test('V1 source witness refuses a mismatched current publication', async t => {
  const f = await packagedV1SourceFixture(t);
  const { runtimeSourceFamilyAddress } = await import('../../../packages/legacy-agent-host/dist/composition/runtimeSourceContracts.js');
  const { runtimeDigest } = await import('../../../packages/legacy-agent-host/dist/runtime/identity.js');
  const { sourceId } = runtimeSourceFamilyAddress({ version: 1, kind: 'desktop',
    owner: { ownerId: 'TEST-owner', profileId: 'TEST-profile', storageRoot: f.store },
    slot: { runtimeId: 'opencode', contextId: 'local', projectPath: null } });
  const revision = 'e'.repeat(64), commandId = 'TEST-current-source';
  const index = { schemaVersion: 2, current: [{ sourceId, revision, commandId }], records: [{ revision, commandId }] };
  await mkdir(path.join(f.store, 'runtime-sources'));
  await writeFile(path.join(f.store, 'runtime-sources/index.json'), JSON.stringify({ ...index, digest: runtimeDigest(index) }));
  await assert.rejects(prepareV1InstalledSelection(f.data, f.status), /current publication/);
});

test('V1 source witness refuses identical-byte replacement of the installed binary or manifest', async t => {
  for (const role of ['native', 'manifest']) {
    const f = await packagedV1SourceFixture(t), selected = await prepareV1InstalledSelection(f.data, f.status);
    const file = f.data.coldInstallation.installedFiles[role].path;
    await writeFile(file + '.replacement', await readFile(file)); await rename(file + '.replacement', file);
    await assert.rejects(selected.assertCurrent());
  }
});

test('normal packaged Host health requires staged file hashes and the exact live owned Node entry', async t => {
  const f = await packagedHostFixture(t);
  await assert.rejects(runtimeProvenance(f.health, f.data, 'orchestrator'), /returned no binary/);
  let healthReads = 0;
  const result = await packagedHostProvenance(f.data, async () => { healthReads++; return f.health; }, f.observe);
  assert.equal(healthReads, 1);
  assert.deepEqual(f.calls, { census: 2, query: 2 });
  assert.deepEqual(result.host, f.rows[2]);
  assert.deepEqual(result.main, f.rows[1]);
  assert.deepEqual(result.artifact, f.data.artifact.host);
  assert.equal(result.buildId, 'desktop-host');
  assert.equal(result.source, 'bundled-host');
});

test('normal packaged Host proof refuses foreign, ambiguous, reused and wrong-entry processes before health', async t => {
  const f = await packagedHostFixture(t);
  let healthReads = 0;
  const health = async () => { healthReads++; return f.health; };
  for (const rows of [
    f.rows.slice(1),
    [f.rows[0], f.rows[1], { ...f.rows[2], parent: 1 }],
    [f.rows[0], f.rows[1], { ...f.rows[2], executable: path.join(os.tmpdir(), 'foreign-node.exe') }],
    [...f.rows, { ...f.rows[2], pid: 104 }],
  ]) await assert.rejects(packagedHostProvenance(f.data, health, { ...f.observe, census: () => rows }));
  for (const detail of [
    { ...f.rows[2], birth: '2026-12-10T00:00:03.0000000Z', command: f.command },
    { ...f.rows[2], parent: 1, command: f.command },
    { ...f.rows[2], command: `${f.command} --version` },
    { ...f.rows[2], command: `"${f.data.artifact.host.node.path}" "other-cli.js"` },
  ]) await assert.rejects(packagedHostProvenance(f.data, health, {
    ...f.observe, query: () => JSON.stringify(detail),
  }));
  assert.equal(healthReads, 0);
});

test('normal packaged Host proof uses the captured app as its original owner without a synthetic launcher', async t => {
  const f = await packagedHostFixture(t);
  delete f.data.launcher;
  const main = structuredClone(f.rows[1]);
  const observe = { ...f.observe, main, census: () => structuredClone(f.rows.slice(1)) };
  const result = await packagedHostProvenance(f.data, async () => f.health, observe);
  assert.deepEqual(result.main, main);
  assert.deepEqual(result.host, f.rows[2]);
  for (const current of [
    { ...main, birth: '2026-12-10T00:00:01.1000000Z' },
    { ...main, parent: 1 },
    { ...main, executable: path.join(os.tmpdir(), 'foreign-app.exe') },
  ]) await assert.rejects(packagedHostProvenance(f.data,
    () => assert.fail('A changed app must not reach health'),
    { ...observe, census: () => [current, f.rows[2]] }));
});

test('normal packaged Host proof refuses source and owner drift across actual health observation', async t => {
  const f = await packagedHostFixture(t);
  const entry = f.data.artifact.host.entry.path;
  const original = await readFile(entry);
  await assert.rejects(packagedHostProvenance(f.data, async () => {
    await writeFile(entry, '// changed TEST entry\n');
    return f.health;
  }, f.observe), /Packaged Host inputs changed/);
  await writeFile(entry, original);
  await assert.rejects(packagedHostProvenance(f.data, async () => {
    f.rows[2].birth = '2026-12-10T00:00:03.0000000Z';
    return f.health;
  }, f.observe), /Owned Host changed/);
  await assert.rejects(packagedHostProvenance(f.data, async () => ({ ...f.health, installed: false }),
    f.observe), /did not confirm readiness/);
  await assert.rejects(packagedHostProvenance(f.data, async () => { throw new Error('TEST health refused'); },
    f.observe), /TEST health refused/);
  await writeFile(f.data.artifact.host.node.path, 'changed TEST Node');
  await assert.rejects(packagedHostArtifact(f.resources, f.data.artifact.host.platform), /Staged Node differs/);
});

test('provenance checks exact bundle hash and real disposable OpenCode path, including symlink escape', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'opencode-packaged-test-'));
  try {
    const managed = path.join(root, 'user-data/data/runtimes/opencode');
    await mkdir(managed, { recursive: true });
    const bundled = path.join(root, 'bundled.exe');
    const runtime = path.join(managed, 'opencode.exe');
    const foreign = path.join(root, 'foreign.exe');
    await writeFile(bundled, 'bundle');
    await writeFile(runtime, 'runtime');
    await writeFile(foreign, 'foreign');
    const data = {
      userData: path.join(root, 'user-data'),
      artifact: { orchestrator: await fingerprint(bundled) },
    };
    const status = { binaryPath: runtime, source: 'app-managed', version: '1.2.3' };
    assert.equal((await runtimeProvenance(status, data, 'opencode')).version, '1.2.3');
    await assert.rejects(runtimeProvenance({ ...status, source: 'path' }, data, 'opencode'));
    await assert.rejects(runtimeProvenance({ ...status, binaryPath: foreign }, data, 'opencode'));
    await runtimeProvenance({ binaryPath: bundled }, data, 'orchestrator');
    await writeFile(bundled, 'changed');
    await assert.rejects(runtimeProvenance({ binaryPath: bundled }, data, 'orchestrator'));
    if (process.platform !== 'win32') {
      const link = path.join(managed, 'escape.exe');
      await symlink(foreign, link);
      await assert.rejects(runtimeProvenance({ ...status, binaryPath: link }, data, 'opencode'));
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
  assert(!containedPath('C:\\sandbox-other\\runtime.exe', 'C:\\sandbox', path.win32));
  assert(!containedPath('D:\\sandbox\\runtime.exe', 'C:\\sandbox', path.win32));
  assert(containedPath('C:\\sandbox\\runtime.exe', 'c:\\SANDBOX', path.win32));
});

test('catalog qualification refuses error evidence, stale/unknown/empty/incomplete results', () => {
  const response = {
    schemaVersion: 1,
    runtimeId: 'opencode',
    models: {
      runtimeId: 'opencode',
      providerId: 'opencode',
      catalogState: 'fresh',
      models: [{ providerId: 'opencode', modelId: 'actual' }],
      totalCount: 1,
    },
  };
  assert.equal(qualifyModels(response, 'opencode').length, 1);
  assert.throws(() =>
    qualifyModels(
      { ...response, error: { message: 'failed', diagnostics: { reportId: 'oc-id' } } },
      'opencode'
    )
  );
  for (const patch of [
    { catalogState: 'stale' },
    { catalogState: undefined },
    { models: null },
    { providerId: 'foreign' },
  ])
    assert.throws(() =>
      qualifyModels({ ...response, models: { ...response.models, ...patch } }, 'opencode')
    );
});

test('prelaunch creates only disposable profile paths and refuses installed fallback or escaped managed manifests', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'opencode-packaged-profile-'));
  try {
    const data = {
      root,
      home: path.join(root, 'home'),
      userData: path.join(root, 'user-data'),
      temp: path.join(root, 'tmp'),
    };
    const systemRoot = path.join(root, 'test-system');
    await mkdir(path.join(systemRoot, 'System32'), { recursive: true });
    const inherited = { SystemRoot: systemRoot };
    const env = await preparePackagedProfile(data, inherited);
    for (const key of [
      'HOME',
      'USERPROFILE',
      'APPDATA',
      'LOCALAPPDATA',
      'TMP',
      'TEMP',
      'TMPDIR',
      'XDG_CONFIG_HOME',
      'XDG_DATA_HOME',
      'XDG_CACHE_HOME',
      'XDG_STATE_HOME',
      'AGENT_TEAMS_ELECTRON_USER_DATA_DIR',
    ]) {
      assert(containedPath(env[key], root));
      assert((await stat(env[key])).isDirectory());
    }
    assert.deepEqual(await readdir(path.join(data.userData, 'data/runtimes/opencode')), []);
    assert(!(await readdir(root)).some((name) => /fixture|scenario|bin/.test(name)));
    const installed = path.join(systemRoot, 'System32/opencode.exe');
    await writeFile(installed, 'installed');
    await assert.rejects(preparePackagedProfile(data, inherited), /Installed runtime fallback/);
    await rm(installed);
    const runtimeRoot = path.join(data.userData, 'data/runtimes/opencode');
    await mkdir(runtimeRoot, { recursive: true });
    const foreign = path.join(root, 'foreign.exe');
    await writeFile(foreign, 'foreign');
    await writeFile(
      path.join(runtimeRoot, 'current.json'),
      JSON.stringify({
        schemaVersion: 1,
        platformPackage: 'opencode-windows-x64',
        integrity: 'sha512-example',
        binaryPath: foreign,
      })
    );
    await assert.rejects(
      preparePackagedProfile(data, inherited),
      /escapes disposable runtime root/
    );
    await assert.rejects(
      preparePackagedProfile({ ...data, home: os.tmpdir() }, inherited),
      /Profile escapes/
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('existing project fixture is nonempty, contained, and created only once', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'opencode-existing-project-'));
  try {
    const data = { root, project: path.join(root, 'existing-project') };
    const sentinel = await prepareExistingProject(data);
    assert.equal(await readFile(sentinel, 'utf8'), 'preserve-existing-project\n');
    await assert.rejects(prepareExistingProject(data), { code: 'EEXIST' });
    await assert.rejects(
      prepareExistingProject({ root, project: path.join(root, '..', 'foreign-project') }),
      /escapes sandbox/
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('project-scoped status qualification rejects filesystem and unsettled failures', () => {
  const ready = {
    providerId: 'opencode',
    supported: true,
    verificationState: 'unknown',
    statusCheckOutcome: 'model_only',
  };
  assert.deepEqual(qualifyProjectStatus(ready), {
    verificationState: 'unknown',
    statusCheckOutcome: 'model_only',
  });
  for (const failed of [
    { statusCheckErrorCode: 'runtime_error' },
    { verificationState: 'error' },
    { statusCheckOutcome: 'transient_error' },
    { detailMessage: 'EEXIST: file already exists, mkdir C:\\project' },
  ])
    assert.throws(() => qualifyProjectStatus({ ...ready, ...failed }));
});

test('prelaunch refuses a junction ancestor before creating directories outside the profile', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'opencode-profile-junction-'));
  const outside = await mkdtemp(path.join(os.tmpdir(), 'opencode-profile-outside-'));
  try {
    await symlink(
      outside,
      path.join(root, 'escape'),
      process.platform === 'win32' ? 'junction' : 'dir'
    );
    const data = {
      root,
      home: path.join(root, 'home'),
      userData: path.join(root, 'user-data'),
      temp: path.join(root, 'escape/new-temp'),
    };
    await assert.rejects(
      preparePackagedProfile(data, { SystemRoot: path.join(root, 'test-system') }),
      /before directory creation/
    );
    assert.deepEqual(await readdir(outside), [], 'Preflight wrote through the escaping ancestor');
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});

test('deferred discovery without cached version qualifies provenance, separately from execution', async () => {
  const binary = await fingerprint(process.execPath);
  const result = await runtimeProvenance(
    { installed: true, installedVersion: null, binaryPath: process.execPath },
    { artifact: { orchestrator: binary } },
    'orchestrator'
  );
  assert.equal(result.version, null);
  const version = await probeOrchestratorVersion(result.path, { env: {}, cwd: os.tmpdir() });
  assert.equal(version.passed, true);
  assert.match(version.stdout, /v\d+/);
  assert.equal(version.timeoutMs, 10000);
  assert.equal(version.exitCode, 0);
});

test('actual subprocess version failure and timeout retain output and execution evidence', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'packaged-version-'));
  try {
    const fixture = path.join(root, 'fixture.cjs');
    const executeFixture = (binary, args, options, callback) =>
      execFile(binary, [fixture, ...args], options, callback);
    await writeFile(
      fixture,
      "process.stdout.write('partial-version'); process.stderr.write('fixture-error'); process.exit(7);"
    );
    const failed = await probeOrchestratorVersion(
      process.execPath,
      {
        env: {},
        cwd: root,
      },
      executeFixture
    );
    assert.equal(failed.passed, false);
    assert.equal(failed.exitCode, 7);
    assert.equal(failed.stdout, 'partial-version');
    assert.equal(failed.stderr, 'fixture-error');
    assert(failed.error && failed.durationMs >= 0);
    await writeFile(fixture, "process.stdout.write('before-timeout'); while(true) {};");
    const timed = await probeOrchestratorVersion(
      process.execPath,
      {
        env: {},
        cwd: root,
        timeout: 1000,
      },
      executeFixture
    );
    assert.equal(timed.passed, false);
    assert.equal(timed.timedOut, true);
    assert.equal(timed.stdout, 'before-timeout');
    assert(timed.error && timed.durationMs >= 900);
    const missing = await probeOrchestratorVersion(path.join(root, 'missing'), {
      env: {},
      cwd: root,
    });
    assert.equal(missing.passed, false);
    assert.equal(missing.exitCode, null);
    assert(missing.error);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

const modelPage = (ids, cursor, nextCursor, totalCount = 2) => ({
  schemaVersion: 1,
  runtimeId: 'opencode',
  models: {
    runtimeId: 'opencode',
    providerId: 'opencode',
    catalogState: 'fresh',
    models: ids.map((modelId) => ({ providerId: 'opencode', modelId })),
    cursor,
    nextCursor,
    totalCount,
    returnedCount: ids.length,
  },
});
test('models follow normal pagination and compare the complete fresh inventory', async () => {
  const calls = [];
  const models = await collectPages(
    async (cursor, page) => {
      calls.push(cursor);
      return page === 0 ? modelPage(['one'], null, 'next') : modelPage(['two'], 'next', null);
    },
    'models',
    'opencode'
  );
  assert.deepEqual(calls, [null, 'next']);
  assert.deepEqual(
    models.map((m) => m.modelId),
    ['one', 'two']
  );
});

test('pagination refuses duplicate identities, loops, changed totals, stale/error pages and truncation', async () => {
  for (const second of [
    modelPage(['opencode/one'], 'next', null),
    modelPage(['two'], 'next', 'next'),
    modelPage(['two'], 'wrong', null),
    modelPage(['two'], 'next', null, 3),
    modelPage([], 'next', null),
    { ...modelPage(['two'], 'next', null), error: { message: 'failed' } },
    {
      ...modelPage(['two'], 'next', null),
      models: { ...modelPage(['two'], 'next', null).models, catalogState: 'stale' },
    },
  ]) {
    await assert.rejects(
      collectPages(
        async (_, page) => (page ? second : modelPage(['one'], null, 'next')),
        'models',
        'opencode'
      )
    );
  }
  await assert.rejects(
    collectPages(async () => modelPage(['one'], null, 'next'), 'models', 'opencode', 1),
    /bounded/
  );
});

test('directory pagination accumulates sources with duplicate protection', async () => {
  const load = async (cursor, page) => ({
    schemaVersion: 1,
    runtimeId: 'opencode',
    directory: {
      runtimeId: 'opencode',
      entries: [{ providerId: page ? 'other' : 'opencode' }],
      cursor,
      nextCursor: page ? null : 'next',
      returnedCount: 1,
      totalCount: 2,
    },
  });
  assert.equal((await collectPages(load, 'directory')).length, 2);
  await assert.rejects(
    collectPages(async (cursor, page) => {
      const response = await load(cursor, page);
      response.directory.entries = [{ providerId: 'opencode' }];
      return response;
    }, 'directory'),
    /Duplicate/
  );
});

test('committed catalog follows shared bailout children and successive root commits', () => {
  const root = {};
  const old = { stateNode: root };
  const current = { stateNode: root };
  const status = (state) => ({
    cliStatus: {
      providers: [
        { providerId: 'opencode', modelCatalogRefreshState: state, models: ['opencode/actual'] },
      ],
    },
  });
  const shared = { return: old, memoizedProps: status('ready') };
  old.child = shared;
  current.child = shared;
  old.alternate = current;
  current.alternate = old;
  root.current = current;
  const document = { querySelectorAll: () => [{ __reactFiber$test: shared }] };
  assert.equal(readCommittedCatalog(document).state, 'ready');
  old.child = { memoizedProps: status('loading'), return: old };
  root.current = old;
  assert.equal(readCommittedCatalog(document).state, 'loading');
  current.child = { sibling: { memoizedProps: status('ready'), return: current } };
  root.current = current;
  assert.equal(readCommittedCatalog(document).state, 'ready');
});

test('absent manifest never bypasses managed runtime junction containment', async () => {
  for (const suffix of ['data', 'data/runtimes', 'data/runtimes/opencode']) {
    const root = await mkdtemp(path.join(os.tmpdir(), 'packaged-managed-junction-'));
    const outside = await mkdtemp(path.join(os.tmpdir(), 'packaged-managed-outside-'));
    try {
      const data = {
        root,
        home: path.join(root, 'home'),
        userData: path.join(root, 'user-data'),
        temp: path.join(root, 'tmp'),
      };
      const link = path.join(data.userData, suffix);
      await mkdir(path.dirname(link), { recursive: true });
      await symlink(outside, link, process.platform === 'win32' ? 'junction' : 'dir');
      await assert.rejects(
        preparePackagedProfile(data, { SystemRoot: path.join(root, 'system') }),
        /before directory creation/
      );
      assert.deepEqual(await readdir(outside), []);
    } finally {
      await rm(root, { recursive: true, force: true });
      await rm(outside, { recursive: true, force: true });
    }
  }
});

const uiRecord = (method, response, patch = {}) => ({
  method,
  startedAt: 1,
  completedAt: 2,
  response,
  input: {
    runtimeId: 'opencode',
    projectPath: null,
    refresh: true,
    cursor: null,
    ...(method === 'loadModels'
      ? { providerId: 'opencode', requestGroupId: 'dashboard-connected-catalog:1:opencode' }
      : { summary: true, filter: 'all' }),
    ...patch,
  },
});
const uiDirectory = (entries) =>
  uiRecord('loadProviderDirectory', {
    schemaVersion: 1,
    runtimeId: 'opencode',
    directory: {
      runtimeId: 'opencode',
      diagnostics: [],
      entries,
      cursor: null,
      nextCursor: null,
      returnedCount: entries.length,
      totalCount: entries.length,
    },
  });

test('pending directory never qualifies a ready measured UI refresh with fresh models', async () => {
  const directory = uiDirectory([{ providerId: 'opencode' }]);
  directory.response.directory.diagnostics = ['capabilities_pending'];
  const records = [directory, uiRecord('loadModels', modelPage(['one'], null, null, 1))];
  await assert.rejects(
    qualifyUIRefresh(records, { state: 'ready', models: ['opencode/one'] }),
    /Pending\/degraded provider directory/
  );
});

test('directory readiness waits for authoritative capabilities and preserves a finite budget', async () => {
  const pending = uiDirectory([{ providerId: 'opencode' }]).response;
  pending.directory.diagnostics = ['capabilities_pending'];
  const ready = uiDirectory([{ providerId: 'opencode' }, { providerId: 'kiro' }]).response;
  const attempts = [];
  assert.equal(
    await waitForSettledDirectory(async (remaining, attempt) => {
      assert(remaining > 0 && remaining <= 2000);
      attempts.push(attempt);
      return attempt === 0 ? pending : ready;
    }, 2000),
    ready
  );
  assert.deepEqual(attempts, [0, 1]);
  await assert.rejects(
    waitForSettledDirectory(async () => pending, 1),
    /bootstrap budget/
  );
  await assert.rejects(
    waitForSettledDirectory(async () => ({ ...ready, error: { message: 'failed' } })),
    /readiness failed/
  );
});

test('measured unknown UI freshness fails even with ready UI and identical fresh separate API models', async () => {
  const fresh = modelPage(['one'], null, null, 1);
  const records = [uiDirectory([{ providerId: 'opencode' }]), uiRecord('loadModels', fresh)];
  const completed = { state: 'ready', models: ['opencode/one'] };
  assert.deepEqual((await qualifyUIRefresh(records, completed)).modelIds, completed.models);
  assert.equal((await collectPages(async () => fresh, 'models', 'opencode')).length, 1);
  for (const catalogState of [undefined, 'unknown', 'stale']) {
    await assert.rejects(
      qualifyUIRefresh(
        [
          records[0],
          uiRecord('loadModels', {
            ...fresh,
            models: { ...fresh.models, catalogState },
          }),
        ],
        completed
      ),
      /unknown models/
    );
  }
});

test('measured UI requires all actual fresh pages, matching sources and completed responses', async () => {
  const records = [
    uiDirectory([{ providerId: 'opencode' }]),
    uiRecord('loadModels', modelPage(['one'], null, 'next')),
    uiRecord('loadModels', modelPage(['two'], 'next', null), { cursor: 'next' }),
  ];
  const completed = { state: 'ready', models: ['opencode/one', 'opencode/two'] };
  assert.equal((await qualifyUIRefresh(records, completed)).modelIds.length, 2);
  await assert.rejects(qualifyUIRefresh(records.slice(0, 2), completed), /Missing UI page/);
  for (const patch of [
    { completedAt: undefined },
    { response: undefined },
    { error: 'failed' },
    { input: { ...records[2].input, providerId: 'foreign' } },
    { input: { ...records[2].input, refresh: false } },
    { input: { ...records[2].input, requestGroupId: 'another' } },
  ]) {
    await assert.rejects(
      qualifyUIRefresh([...records.slice(0, 2), { ...records[2], ...patch }], completed)
    );
  }
  await assert.rejects(
    qualifyUIRefresh(records, { ...completed, models: ['opencode/one'] }),
    /Rendered UI/
  );
});

test('the passive Dashboard connected-count read is not measured refresh evidence', async () => {
  const records = [
    uiDirectory([{ providerId: 'opencode' }]),
    uiRecord('loadModels', modelPage(['one'], null, null, 1)),
  ];
  const completed = { state: 'ready', models: ['opencode/one'] };
  const passive = uiRecord('loadProviderDirectory', records[0].response, {
    filter: 'connected',
    refresh: false,
    limit: 100,
    query: null,
  });
  assert.deepEqual(
    (await qualifyUIRefresh([records[0], passive, records[1]], completed)).modelIds,
    completed.models
  );
  for (const patch of [{ refresh: true }, { filter: 'all', refresh: false }, { cursor: '100' }]) {
    await assert.rejects(
      qualifyUIRefresh([records[0], { ...passive, input: { ...passive.input, ...patch } }, records[1]], completed)
    );
  }
});

test('empty successful inventory is transport evidence; freshness and source checks still apply', async () => {
  const completed = { state: 'ready', models: [] };
  assert.deepEqual(await qualifyUIRefresh([uiDirectory([])], completed), {
    sources: [],
    modelIds: [],
    sharedDirectoryReads: 0,
  });
  const records = [
    uiDirectory([{ providerId: 'opencode' }]),
    uiRecord('loadModels', modelPage([], null, null, 0)),
  ];
  assert.deepEqual((await qualifyUIRefresh(records, completed)).modelIds, []);
  await assert.rejects(
    qualifyUIRefresh([uiDirectory([{ providerId: 'foreign' }])], completed),
    /No actual OpenCode source/
  );
  await assert.rejects(
    qualifyUIRefresh(
      [
        records[0],
        uiRecord('loadModels', {
          ...records[1].response,
          models: { ...records[1].response.models, catalogState: undefined },
        }),
      ],
      completed
    )
  );
});

test('preload observer returns identical promises/data and records only armed catalog calls', async () => {
  const host = {};
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  const input = { providerId: 'opencode' };
  let seen;
  const api = {
    runtimeProviderManagement: {
      loadModels(value) {
        seen = value;
        return promise;
      },
      loadProviderDirectory() {
        return Promise.reject(new Error('real rejection'));
      },
    },
  };
  observeCatalogBridge(api, host);
  assert.equal(api.runtimeProviderManagement.loadModels(input), promise);
  assert.equal(host.__packagedCatalogObservation.records.length, 0);
  host.__packagedCatalogObservation.active = true;
  assert.equal(api.runtimeProviderManagement.loadModels(input), promise);
  assert.equal(seen, input);
  const response = modelPage(['one'], null, null, 1);
  resolve(response);
  assert.equal(await promise, response);
  await Promise.resolve();
  assert.deepEqual(host.__packagedCatalogObservation.records[0].response, response);
  assert.notEqual(host.__packagedCatalogObservation.records[0].response, response);
  await assert.rejects(api.runtimeProviderManagement.loadProviderDirectory({}), /real rejection/);
  assert.match(host.__packagedCatalogObservation.records[1].error, /real rejection/);
  host.__packagedCatalogObservation.active = false;
  await api.runtimeProviderManagement.loadModels(input);
  assert.equal(host.__packagedCatalogObservation.records.length, 2);
});

test('observation resolves only the single public bridge exposure, including minified names', () => {
  const source = 'const x = 1;\n  e.contextBridge.exposeInMainWorld("electronAPI",a);';
  const location = bridgeObservationLocation(source);
  assert.equal(location.lineNumber, 1);
  assert.equal(location.columnNumber, 2);
  assert.match(location.condition, /\(a,globalThis\)/);
  assert.throws(() => bridgeObservationLocation('no exposure'));
  assert.throws(() => bridgeObservationLocation(source + source));
});

test('preload discovery waits for delayed CDP events and rejects missing or ambiguous targets', async () => {
  const scripts = [];
  const expected = { scriptId: 'owned', executionContextId: 7 };
  const timer = setTimeout(() => scripts.push(expected), 20);
  try {
    assert.equal(await waitForPackagedPreload(scripts, 1000), expected);
  } finally {
    clearTimeout(timer);
  }
  await assert.rejects(waitForPackagedPreload([], 0), /found 0/);
  await assert.rejects(waitForPackagedPreload([expected, expected], 0), /found 2/);
});

test('anonymous preload selection requires exact packaged source and bounded wrapper', () => {
  const expected = 'unique packaged preload source';
  assert(matchesPackagedPreload(expected, expected));
  assert(matchesPackagedPreload(`(function(){${expected}})`, expected));
  assert(!matchesPackagedPreload('other script', expected));
  assert(!matchesPackagedPreload(expected + expected, expected));
  assert(!matchesPackagedPreload('x'.repeat(2049) + expected, expected));
  assert(!matchesPackagedPreload('', ''));
});

test('fast refresh can settle without a sampled loading state but cannot use cached readiness', () => {
  const ready = { state: 'ready' };
  assert(refreshSettled({ records: [{ completedAt: 123 }], overflow: false }, ready));
  assert(!refreshSettled({ records: [], overflow: false }, ready));
  assert(!refreshSettled({ records: [{}], overflow: false }, ready));
  assert(
    !refreshSettled({ records: [{ completedAt: 123 }], overflow: false }, { state: 'loading' })
  );
  assert(!refreshSettled({ records: [{ completedAt: 123 }], overflow: true }, ready));
});

test('passive summary permits catalog qualification without claiming auth or launch readiness', () => {
  const passive = {
    providerId: 'opencode',
    supported: true,
    statusCheckOutcome: 'model_only',
    statusCheckErrorCode: 'partial_response',
    statusMessage: 'OpenCode detected (passive)',
    verificationState: 'unknown',
    authenticated: false,
    capabilities: { teamLaunch: false, oneShot: false },
  };
  assert.deepEqual(qualifySummary(passive), {
    kind: 'passive-detection',
    authenticationProven: false,
    launchReadinessProven: false,
  });
  for (const patch of [
    { supported: false },
    { statusCheckErrorCode: 'timeout' },
    { statusMessage: 'Incomplete response' },
    { statusCheckOutcome: 'pending' },
    { providerId: 'codex' },
  ])
    assert.throws(() => qualifySummary({ ...passive, ...patch }));
});

test('main readiness waits only for missing version handler and preserves real failures', async () => {
  let calls = 0;
  assert.equal(
    await waitForAppVersion(() => {
      if (++calls === 1) throw new Error("No handler registered for 'get-app-version'");
      return '2.1.2';
    }, 1000),
    '2.1.2'
  );
  assert.equal(calls, 2);
  await assert.rejects(
    waitForAppVersion(() => {
      throw new Error('main crashed');
    }),
    /main crashed/
  );
  await assert.rejects(
    waitForAppVersion(() => {
      throw new Error("No handler registered for 'get-app-version'");
    }, 0),
    /No handler/
  );
});

test('native settings qualification rejects degraded or failed reads', () => {
  const response = {
    schemaVersion: 1,
    runtimeId: 'opencode',
    view: {
      runtimeId: 'opencode',
      runtime: { state: 'ready' },
      providers: [],
      configuredModels: [],
      diagnostics: [],
    },
  };
  assert.equal(qualifySettings(response).state, 'ready');
  for (const state of ['degraded', 'needs-setup', undefined]) {
    assert.throws(() =>
      qualifySettings({ ...response, view: { ...response.view, runtime: { state } } })
    );
  }
  assert.throws(() => qualifySettings({ ...response, error: { message: 'timeout' } }));
  assert.throws(() =>
    qualifySettings({ ...response, view: { ...response.view, diagnostics: ['HTTP timeout'] } })
  );
});

test('settings refresh waits for fresh explicit request and delayed settlement', () => {
  const first = {
    method: 'loadProviderDirectory',
    input: { runtimeId: 'opencode', refresh: true },
    response: {
      schemaVersion: 1,
      runtimeId: 'opencode',
      directory: {
        runtimeId: 'opencode',
        entries: [],
        returnedCount: 0,
        totalCount: 0,
        diagnostics: [],
      },
    },
    completedAt: 1000,
  };
  const observation = { records: [first], overflow: false };
  assert.equal(settingsRefreshSettled(observation, 1499), false);
  assert.equal(settingsRefreshSettled(observation, 1500), true);
  first.response.directory.diagnostics.push({ message: 'inventory timed out' });
  assert.equal(settingsRefreshSettled(observation, 1500), false);
  first.response.directory.diagnostics = [];
  const delayed = { method: 'loadModels', startedAt: 1400 };
  observation.records.push(delayed);
  assert.equal(settingsRefreshSettled(observation, 2000), false);
  Object.assign(delayed, {
    response: {
      schemaVersion: 1,
      runtimeId: 'opencode',
      models: { runtimeId: 'opencode', catalogState: 'fresh', models: [] },
    },
    completedAt: 1800,
  });
  assert.equal(settingsRefreshSettled(observation, 2000), false);
  assert.equal(settingsRefreshSettled(observation, 2300), true);
  delayed.response.error = 'late failure';
  assert.equal(settingsRefreshSettled(observation, 2400), false);
  assert.equal(
    settingsRefreshSettled(
      { records: [{ ...first, input: { refresh: false } }], overflow: false },
      3000
    ),
    false
  );
});

test('diagnostic lineage retains exited parents and exposes orphan candidates without cleanup authority', () => {
  const launcher = { pid: 1, parent: 0, birth: '2026-01-01T00:00:00Z' };
  const helper = { pid: 2, parent: 1, birth: '2026-01-01T00:00:01Z' };
  const first = retainPackagedLineage([], [launcher, helper], 100);
  const second = retainPackagedLineage(first.records, [launcher], 200);
  assert.equal(second.records.length, 2);
  assert.equal(second.records[1].lastSeen, 100);
  assert.equal(second.records[1].parentBirth, launcher.birth);
  const child = { pid: 3, parent: 2, birth: '2026-01-01T00:00:02Z' };
  const unrelated = { pid: 4, parent: 2, birth: '2025-12-31T00:00:00Z' };
  const observation = packagedOrphanObservation(second.records, [launcher, child, unrelated]);
  assert.deepEqual(
    observation.candidates.map((p) => p.pid),
    [3]
  );
  assert.equal(observation.candidates[0].relation, 'historical-parent-absent');
  assert.equal(observation.candidates[0].signalAuthorized, false);
  assert.equal(observation.candidates[0].currentParent, null);
  assert.equal(packagedDrainSnapshot([], [], [99]).drained, false);
  const reused = { ...helper, birth: '2026-01-01T00:00:01.500Z' };
  assert.equal(
    packagedOrphanObservation(second.records, [reused, child]).candidates.find(
      (p) => p.pid === child.pid
    ).relation,
    'ambiguous-parent-identity'
  );
  const present = { ...helper, executable: 'TEST helper', unretained: true };
  assert.deepEqual(
    packagedOrphanObservation(second.records, [launcher, present, child]).candidates.find(
      (p) => p.pid === child.pid
    ).currentParent,
    { ...helper, executable: 'TEST helper' }
  );
  assert.deepEqual(
    packagedOrphanObservation(second.records, [reused, child]).candidates.find(
      (p) => p.pid === child.pid
    ).currentParent,
    { ...reused, executable: null }
  );
  const full = Array.from({ length: 500 }, (_, i) => ({ ...helper, pid: i + 100 }));
  const bounded = retainPackagedLineage(full, [launcher], 300);
  assert.equal(bounded.records.length, 500);
  assert.equal(bounded.truncated, true);
});
test('completed warm settings failures retain the native cause without waiting for UI loading', () => {
  // Minimal relevant fields from the actual H0e58 warm-1 and warm-2 receipts.
  const cases = [
    {
      startedAt: 1792552357554,
      completedAt: 1792552393444,
      diagnostics: ['Failed to query OpenCode providers: OpenCode command timed out after 10000ms'],
      cause: 'providers-timeout',
    },
    {
      startedAt: 1792552683836,
      completedAt: 1792552746769,
      diagnostics: [
        'OpenCode inventory probe timed out after 60000ms during opencode models --refresh',
      ],
      cause: 'inventory-timeout',
    },
  ];
  for (const { cause, diagnostics, ...timing } of cases) {
    const record = {
      method: 'loadProviderDirectory',
      input: { runtimeId: 'opencode', projectPath: null, refresh: true },
      response: {
        schemaVersion: 1,
        runtimeId: 'opencode',
        directory: { runtimeId: 'opencode', diagnostics },
      },
      ...timing,
    };
    const failure = settingsRefreshFailure({ records: [record], overflow: false });
    assert.deepEqual(failure, {
      phase: 'settings-refresh',
      category: 'native-diagnostics',
      cause,
      recordIndex: 0,
      ...timing,
      diagnosticsCount: 1,
    });
    assert.equal(
      settingsRefreshSettled({ records: [record], overflow: false }, timing.completedAt + 500),
      false
    );
    assert.deepEqual(settingsRefreshFailureSummary(failure), {
      phase: 'settings-refresh',
      category: 'native-diagnostics',
      cause,
    });
  }
});

test('settings completed-failure reporting ignores unfinished and unrelated observations', () => {
  const own = {
    method: 'loadProviderDirectory',
    input: { runtimeId: 'opencode', refresh: true },
    completedAt: 1000,
    error: 'transport failed with secret-token-and-path',
  };
  for (const unrelated of [
    { ...own, completedAt: undefined },
    { ...own, method: 'loadModels' },
    { ...own, input: { runtimeId: 'codex', refresh: true } },
    { ...own, input: { runtimeId: 'opencode', refresh: false } },
    { ...own, input: { runtimeId: 'opencode', refresh: true, summary: true } },
  ])
    assert.equal(settingsRefreshFailure({ records: [unrelated], overflow: false }), null);
  const failure = settingsRefreshFailure({ records: [own], overflow: false });
  assert.equal(failure.category, 'transport-error');
  assert(!JSON.stringify(failure).includes('secret-token-and-path'));
  assert.deepEqual(settingsRefreshFailureSummary(failure), {
    phase: 'settings-refresh',
    category: 'transport-error',
    cause: 'transport-error',
  });
  const runtime = { ...own, error: undefined, response: { error: { message: 'secret' } } };
  assert.equal(
    settingsRefreshFailure({ records: [runtime], overflow: false }).category,
    'runtime-error'
  );
  assert.equal(settingsRefreshFailureSummary({ ...failure, cause: 'secret' }), null);
});

test('settings failure observation preserves the existing successful quiet interval', () => {
  const observation = {
    records: [
      {
        method: 'loadProviderDirectory',
        input: { runtimeId: 'opencode', refresh: true },
        response: {
          schemaVersion: 1,
          runtimeId: 'opencode',
          directory: {
            runtimeId: 'opencode',
            entries: [],
            returnedCount: 0,
            totalCount: 0,
            diagnostics: [],
          },
        },
        completedAt: 1000,
      },
    ],
    overflow: false,
  };
  assert.equal(settingsRefreshFailure(observation), null);
  assert.equal(settingsRefreshSettled(observation, 1499), false);
  assert.equal(settingsRefreshSettled(observation, 1500), true);
});

test('packaged cleanup stops main before recovering helpers and drains sockets jointly', () => {
  const launcher = { pid: 1, birth: '2026-09-10T01:00:00.0000000Z' };
  const main = { pid: 2, parent: 1, birth: '2026-09-10T01:00:01.0000000Z', executable: exe };
  const helper = { pid: 3, parent: 2, birth: '2026-09-10T01:00:02.0000000Z', executable: exe };
  const owned = [launcher, main, helper];
  assert.deepEqual(packagedStopOrder(owned, exe), [main, helper, launcher]);
  assert.deepEqual(owned, [launcher, main, helper]);
  assert.equal(packagedDrainSnapshot(owned, [], [2]).drained, false);
  assert.equal(packagedDrainSnapshot(owned, [main], []).drained, false);
  assert.equal(packagedDrainSnapshot(owned, [], []).drained, true);
  const reused = { ...main, birth: '2026-09-10T01:00:03.0000000Z' };
  assert.equal(packagedDrainSnapshot(owned, [reused], [2]).drained, false);
  assert.equal(packagedDrainSnapshot(owned, [reused], []).drained, true);
  for (const birth of [null, undefined, '', 'unavailable', 123]) {
    assert.throws(() => packagedDrainSnapshot(owned, [{ ...main, birth }], []),
      /Captured process birth unavailable/);
  }
  assert.equal(packagedDrainSnapshot(owned, [{ pid: 99, birth: null }], []).drained, true);
  assert.throws(() => packagedDrainSnapshot([{ ...main, birth: null }], [], []),
    /Invalid captured process identity/);
});

function browserCloseFixture({
  endpoint = 'ws://127.0.0.1:9222/devtools/browser/test',
  failCheck = 0,
  respond = true,
} = {}) {
  const socket = new EventEmitter();
  socket.readyState = 1;
  const sent = [];
  let checks = 0;
  let connected = false;
  let terminated = false;
  socket.send = (message) => {
    sent.push(JSON.parse(message));
    if (respond) queueMicrotask(() => socket.emit('message', '{"id":1,"result":{}}'));
  };
  socket.terminate = () => {
    terminated = true;
    socket.readyState = 3;
  };
  return {
    options: {
      assertOwnership: async () => {
        if (++checks === failCheck) throw new Error('PID reused');
      },
      readVersion: async () => ({ webSocketDebuggerUrl: endpoint }),
      connect: () => {
        connected = true;
        queueMicrotask(() => socket.emit('open'));
        return socket;
      },
      timeoutMs: 50,
    },
    state: () => ({ sent, checks, connected, terminated }),
  };
}

test('graceful packaged cleanup checks ownership before discovery, connection and Browser.close', async () => {
  const fixture = browserCloseFixture();
  assert.equal(await closePackagedBrowser(fixture.options), 'acknowledged');
  assert.deepEqual(fixture.state(), {
    sent: [{ id: 1, method: 'Browser.close' }],
    checks: 3,
    connected: true,
    terminated: true,
  });
});

test('graceful packaged cleanup rejects foreign endpoints and ownership changes', async () => {
  for (const endpoint of [
    'ws://foreign:9222/devtools/browser/test',
    'ws://127.0.0.1:9223/devtools/browser/test',
    'ws://127.0.0.1:9222/devtools/page/test',
    'ws://user@127.0.0.1:9222/devtools/browser/test',
  ]) {
    const fixture = browserCloseFixture({ endpoint });
    await assert.rejects(closePackagedBrowser(fixture.options), /Unexpected/);
    assert.equal(fixture.state().connected, false);
  }
  for (const failCheck of [1, 2, 3]) {
    const fixture = browserCloseFixture({ failCheck });
    await assert.rejects(closePackagedBrowser(fixture.options), /PID reused/);
    assert.deepEqual(fixture.state().sent, []);
  }
});

test('graceful packaged cleanup bounds an unresponsive browser and closes its socket', async () => {
  const fixture = browserCloseFixture({ respond: false });
  await assert.rejects(closePackagedBrowser(fixture.options), /timed out/);
  assert.equal(fixture.state().terminated, true);
});

test('candidate opt-in is explicit, bounded and refuses duplicate or foreign evidence arguments', () => {
  const evidence = 'C:\\TEST\\runtime-candidate-evidence.json';
  assert.equal(
    packagedArguments(['--packaged-executable', exe, '--candidate-evidence', evidence], 'win32')
      .candidateEvidence,
    evidence
  );
  assert.equal(
    packagedArguments(
      [
        '--packaged-executable',
        exe,
        '--runtime-setup',
        'app-install',
        '--candidate-evidence',
        evidence,
      ],
      'win32'
    ).runtimeSetup,
    'app-install'
  );
  for (const args of [
    ['--candidate-evidence', 'C:\\TEST\\other.json'],
    ['--candidate-evidence', '\\\\remote\\runtime-candidate-evidence.json'],
    ['--candidate-evidence', evidence, '--candidate-evidence', evidence],
  ])
    assert.throws(() => packagedArguments(['--packaged-executable', exe, ...args], 'win32'));
});

test('explicit candidate evidence survives real seed-to-start manifest handoff', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'packaged-handoff-test-'));
  const evidence = 'C:\\test\\runtime-candidate-evidence.json';
  const desktop = new URL('../opencode-diagnostics-desktop.mjs', import.meta.url);
  const helper = new URL('./packaged.mjs?handoff-actual', import.meta.url);
  const platformHelper = new URL('./platform.mjs?handoff-actual', import.meta.url);
  const launcherBirth = '2026-10-27T20:49:53.4491000Z';
  const appBirth = '2026-10-27T20:52:41.6914690Z';
  const replacementBirth = '2026-10-27T20:52:54.2959050Z';
  const loader = path.join(root, 'loader.mjs');
  const preload = path.join(root, 'preload.mjs');
  const mock = path.join(root, 'packaged-mock.mjs');
  const platform = path.join(root, 'platform-mock.mjs');
  const inert = path.join(root, 'inert.mjs');
  await writeFile(
    preload,
    `
    import assert from 'node:assert/strict';
    import { writeFileSync } from 'node:fs';
    import path from 'node:path';
    Object.defineProperty(process, 'platform', {value:'win32'});
    if (process.argv[2] === 'stop') {
      const calls = [];
      const receipt = path.join(process.argv[3], 'test-kill-calls.json');
      writeFileSync(receipt, JSON.stringify(calls));
      process.kill = (pid, signal) => {
        calls.push({pid, signal});
        writeFileSync(receipt, JSON.stringify(calls));
        assert(
          pid === 101 || (pid === 102 && process.env.TEST_PACKAGED_STOP_CASE === 'same-identity'),
          'Retired, replaced or unknown process was signalled'
        );
        return true;
      };
    }
  `
  );
  await writeFile(
    mock,
    `
    import assert from 'node:assert/strict';
    export { fingerprint, packagedArguments, packagedDrainSnapshot, packagedStopOrder, retainPackagedLineage } from ${JSON.stringify(helper.href)};
    export async function packagedArtifact(executable, candidateEvidence) {
      assert.equal(candidateEvidence, ${JSON.stringify(evidence)}, 'Explicit evidence lost during manifest handoff');
      return { app: {path: executable}, candidate: {testOnly:true} };
    }
    export async function preparePackagedProfile() { return {}; }
    export async function prepareExistingProject() { return {owned:true}; }
    export const packagedTarget = () => {};
    export const closePackagedBrowser = async () => {
      globalThis.packagedCloseAt = Date.now();
      throw new Error('TEST_CDP_CLOSE_TIMED_OUT');
    };
  `
  );
  await writeFile(
    platform,
    `
    export { sameIdentity, ownedTree, windowsBuildEnvironmentPresence, projectWindowsBuildResult } from ${JSON.stringify(platformHelper.href)};
    export const assertPortAvailable = () => { throw new Error('TEST_HANDOFF_VERIFIED_BEFORE_LAUNCH'); };
    export const powershell = () => { throw new Error('TEST_HANDOFF_UNEXPECTED_POWERSHELL'); };
    // This packaged-only mock must expose the dev E2E port helper, but never use it.
    export const allocateIsolatedCdpPort = () => { throw new Error('TEST_PACKAGED_PORT_ALLOCATION_FORBIDDEN'); };
    export const readWindowsConfigureDetails = () => { throw new Error('TEST_PACKAGED_CONFIGURE_DETAILS_FORBIDDEN'); };
    export const processes = () => {
      if (process.argv[2] !== 'stop') return [];
      const launcher = {pid:101,parent:1,birth:${JSON.stringify(launcherBirth)},executable:'node'};
      const app = {pid:102,parent:101,birth:${JSON.stringify(appBirth)},executable:${JSON.stringify(exe)}};
      if (!globalThis.packagedCloseAt) return [launcher, app];
      const scenario = process.env.TEST_PACKAGED_STOP_CASE;
      if (scenario === 'census-failure') throw new Error('TEST_CENSUS_FAILED');
      if (scenario === 'same-identity') return [launcher, app];
      if (['reused-pid', 'missing-birth', 'invalid-birth'].includes(scenario)) {
        return [launcher, {
          pid:app.pid, parent:999, executable:'powershell.exe',
          birth:scenario === 'reused-pid' ? ${JSON.stringify(replacementBirth)}
            : scenario === 'invalid-birth' ? 'not-a-birth' : undefined,
        }];
      }
      return Date.now() - globalThis.packagedCloseAt < 1000 ? [launcher, app] : [launcher];
    };
    export const listeners = () => [];
    export const assertListenerOwnership = () => {};
    export const fixtureShim = () => {};
    export const launchCommand = () => {};
    export const isolatedEnvironment = () => ({});
    export const assertNoInstalledOpenCode = () => {};
    export const assertLauncherCommand = () => {};
  `
  );
  await writeFile(
    inert,
    `
    export default class WebSocket {}
    export const verifyPackaged = () => {};
    export const catalogScenarios = [];
    export const createConnectedCountModuleObservation = () => { throw new Error('TEST_PACKAGED_COUNT_MODULE_OBSERVATION_FORBIDDEN'); };
    export const verifyCatalog = () => {};
    export const enterProviderSettings = () => {};
    export const hasReadyCatalogConnection = () => false;
    export const waitForReadyCatalog = () => {};
    export const cleanupScenario = 'cleanup';
    export const seedStartupCleanup = () => {};
    export const verifyStartupCleanup = () => {};
  `
  );
  await writeFile(
    loader,
    `
    import { pathToFileURL } from 'node:url';
    export async function resolve(specifier, context, next) {
      let file;
      if (specifier.endsWith('/packaged.mjs')) file = ${JSON.stringify(mock)};
      else if (specifier.endsWith('/platform.mjs')) file = ${JSON.stringify(platform)};
      else if (specifier === 'ws' || ['packaged-verify', 'catalog', 'startup-cleanup'].some(name => specifier.endsWith('/' + name + '.mjs'))) file = ${JSON.stringify(inert)};
      return file ? {url:pathToFileURL(file).href, shortCircuit:true} : next(specifier, context);
    }
  `
  );
  const invoke = (args, stopCase = 'graceful') =>
    new Promise((resolve) => {
      execFile(
        process.execPath,
        [
          '--import',
          pathToFileURL(preload).href,
          '--experimental-loader',
          pathToFileURL(loader).href,
          fileURLToPath(desktop),
          ...args,
        ],
        {
          timeout: 10000,
          env: { ...process.env, TEMP: root, TMP: root, TEST_PACKAGED_STOP_CASE: stopCase },
        },
        (error, stdout, stderr) => resolve({ error, stdout, stderr })
      );
    });
  let sandbox;
  try {
    const seeded = await invoke([
      'seed-packaged',
      '--packaged-executable',
      exe,
      '--candidate-evidence',
      evidence,
    ]);
    assert.ifError(seeded.error);
    sandbox = seeded.stdout.trim();
    const manifest = JSON.parse(await readFile(path.join(sandbox, 'manifest.json'), 'utf8'));
    assert.equal(manifest.candidateEvidence, evidence);
    const started = await invoke(['start', sandbox]);
    assert(started.error, 'Test fence must prevent actual launch');
    assert.match(started.stderr, /TEST_HANDOFF_VERIFIED_BEFORE_LAUNCH/);
    assert.doesNotMatch(started.stderr, /Explicit evidence lost/);
    await t.test(
      'a CDP timeout still waits for the owned app to retire before fallback',
      async () => {
        manifest.launcher = { pid: 101, parent: 1, birth: launcherBirth, executable: 'node' };
        await writeFile(path.join(sandbox, 'manifest.json'), JSON.stringify(manifest));
        const stopped = await invoke(['stop', sandbox]);
        assert.ifError(stopped.error);
        const graceful = JSON.parse(
          await readFile(path.join(sandbox, 'cleanup-graceful.json'), 'utf8')
        );
        assert.match(graceful.error, /TEST_CDP_CLOSE_TIMED_OUT/);
        const signals = JSON.parse(
          await readFile(path.join(sandbox, 'cleanup-signals.json'), 'utf8')
        );
        assert.equal(
          signals.find((entry) => entry.expected.pid === 102).outcome,
          'missing-from-identity-snapshot'
        );
        assert.equal(
          signals.find((entry) => entry.expected.pid === 101).outcome,
          'signal-returned'
        );
        assert.deepEqual(
          JSON.parse(await readFile(path.join(sandbox, 'test-kill-calls.json'), 'utf8')),
          [{ pid: 101, signal: 'SIGTERM' }]
        );
      }
    );
    for (const scenario of [
      'reused-pid',
      'same-identity',
      'missing-birth',
      'invalid-birth',
      'census-failure',
    ]) {
      await t.test(`cleanup identity handling: ${scenario}`, async () => {
        await writeFile(path.join(sandbox, 'manifest.json'), JSON.stringify(manifest));
        await rm(path.join(sandbox, 'cleanup-signals.json'), { force: true });
        const stopped = await invoke(['stop', sandbox], scenario);
        const calls = JSON.parse(
          await readFile(path.join(sandbox, 'test-kill-calls.json'), 'utf8')
        );
        if (['missing-birth', 'invalid-birth', 'census-failure'].includes(scenario)) {
          assert(stopped.error, 'Unknown identity must refuse cleanup');
          assert.match(
            stopped.stderr,
            scenario === 'census-failure' ? /TEST_CENSUS_FAILED/ : /Invalid process birth identity/
          );
          assert.deepEqual(calls, [], 'Unknown identity must never authorize a signal');
          return;
        }
        assert.ifError(stopped.error);
        const signals = JSON.parse(
          await readFile(path.join(sandbox, 'cleanup-signals.json'), 'utf8')
        );
        const app = signals.find((entry) => entry.expected.pid === 102);
        assert.equal(app.expected.birth, appBirth);
        assert.equal(app.current.birth, scenario === 'reused-pid' ? replacementBirth : appBirth);
        assert.equal(
          app.outcome,
          scenario === 'reused-pid' ? 'pid-reused-original-retired' : 'signal-returned'
        );
        assert.equal(
          signals.find((entry) => entry.expected.pid === 101).outcome,
          'signal-returned'
        );
        assert.deepEqual(
          calls,
          (scenario === 'reused-pid' ? [101] : [102, 101]).map((pid) => ({ pid, signal: 'SIGTERM' }))
        );
      });
    }
  } finally {
    if (sandbox) await rm(sandbox, { recursive: true, force: true });
    await rm(root, { recursive: true, force: true });
  }
});

test('the grid read joined into the catalog refresh counts once; other extra directory reads fail', async () => {
  const completed = { state: 'ready', models: ['opencode/one'] };
  const models = uiRecord('loadModels', modelPage(['one'], null, null, 1));
  const catalogRead = uiDirectory([{ providerId: 'opencode' }]);
  catalogRead.response.directory.fetchedAt = '2026-10-25T03:23:57.105Z';
  // The grid's identical request, in its own key order, served by the same runtime call.
  const gridRead = {
    ...catalogRead,
    input: {
      summary: true,
      filter: 'all',
      cursor: null,
      refresh: true,
      projectPath: null,
      runtimeId: 'opencode',
    },
    response: structuredClone(catalogRead.response),
  };
  const joined = await qualifyUIRefresh([catalogRead, gridRead, models], completed);
  assert.deepEqual(joined, {
    sources: ['opencode'],
    modelIds: ['opencode/one'],
    sharedDirectoryReads: 1,
  });

  const separateCall = { ...gridRead, response: structuredClone(gridRead.response) };
  separateCall.response.directory.fetchedAt = '2026-10-25T03:23:57.406Z';
  for (const [label, extra] of [
    ['a separate runtime call', [separateCall]],
    ['a later sequential refresh', [{ ...gridRead, startedAt: 3, completedAt: 4 }]],
    ['a second joined read', [gridRead, { ...gridRead }]],
    [
      'a joined read of a later page',
      [{ ...gridRead, input: { ...gridRead.input, cursor: 'next' } }],
    ],
  ]) {
    await assert.rejects(
      qualifyUIRefresh([catalogRead, ...extra, models], completed),
      /Extra UI pages\/overlapping refreshes|UI request cursor mismatch/,
      label
    );
  }
});


test('independent fresh catalog membership drift is explicit without weakening UI completion proof', async () => {
  const records = [
    uiDirectory([{ providerId: 'opencode' }]),
    uiRecord('loadModels', modelPage(['one', 'retired'], null, null, 2)),
  ];
  const inventory = await qualifyUIRefresh(records, { state: 'ready', models: ['opencode/one', 'opencode/retired'] });
  assert.deepEqual(compareCatalogSnapshots(inventory, ['opencode/one', 'opencode/new']), {
    comparison: 'independent-requests', changed: true, uiModelCount: 2, freshModelCount: 2,
    removedSinceUI: ['opencode/retired'], addedSinceUI: ['opencode/new'],
  });
  await assert.rejects(qualifyUIRefresh(records, { state: 'ready', models: ['opencode/one'] }), /Rendered UI/);
  const incomplete = [records[0], uiRecord('loadModels', modelPage(['one'], null, 'next', 2))];
  await assert.rejects(qualifyUIRefresh(incomplete, { state: 'ready', models: ['opencode/one'] }), /Missing UI page/);
});

test('a populated UI source cannot qualify an unexpectedly empty independent fresh source', () => {
  const inventory = { sources: ['opencode', 'kiro'], modelIds: ['opencode/one', 'kiro/auto'] };
  assert.throws(() => compareCatalogSnapshots(inventory, []), /unexpectedly empty/);
  assert.throws(() => compareCatalogSnapshots(inventory, ['kiro/auto']), /Fresh opencode.*unexpectedly empty/);
  assert.deepEqual(compareCatalogSnapshots(inventory, ['kiro/auto', 'opencode/one']), {
    comparison: 'independent-requests', changed: false, uiModelCount: 2, freshModelCount: 2,
    removedSinceUI: [], addedSinceUI: [],
  });
  assert.equal(compareCatalogSnapshots({ sources: [], modelIds: [] }, []).changed, false);
});
