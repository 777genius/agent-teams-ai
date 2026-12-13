#!/usr/bin/env node
// Disposable Electron profile and CLI only. No agent/team launch commands.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { lstat, mkdtemp, mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  packagedArguments,
  packagedArtifact,
  preparePackagedProfile,
  prepareExistingProject,
  packagedTarget,
  packagedStopOrder,
  closePackagedBrowser,
  retainPackagedLineage,
} from './opencode-diagnostics/packaged.mjs';
import { verifyPackaged } from './opencode-diagnostics/packaged-verify.mjs';
import { installObservedCatalogBridge, completedVersionDiagnosticReportId, readVersionCopyFailure } from './opencode-diagnostics/catalog-observation.mjs';
import {
  diagnosticRestartPins, retainDiagnosticRestart, readDiagnosticRestartMessage,
  clickDiagnosticWindowClose, projectDiagnosticRetryFailure, isDiagnosticRestartReady,
} from './opencode-diagnostics/diagnostic-restart.mjs';
import {
  prepareRealRuntimeFixture,
  realRuntimeEnvironment,
  verifyColdDashboardConnectedCount,
  verifyRealRuntimeElectron,
} from './opencode-diagnostics/real-runtime.mjs';
import {
  catalogScenarios,
  createConnectedCountModuleObservation,
  enterProviderSettings,
  hasReadyCatalogConnection,
  verifyCatalog,
  waitForReadyCatalog,
} from './opencode-diagnostics/catalog.mjs';
import {
  processes,
  sameIdentity,
  ownedTree,
  listeners,
  assertListenerOwnership,
  assertPortAvailable,
  allocateIsolatedCdpPort,
  fixtureShim,
  launchCommand,
  isolatedEnvironment,
  windowsBuildEnvironmentPresence,
  projectWindowsBuildResult,
  readWindowsConfigureDetails,
  assertNoInstalledOpenCode,
  assertLauncherCommand,
} from './opencode-diagnostics/platform.mjs';

import {
  cleanupScenario,
  seedStartupCleanup,
  verifyStartupCleanup,
} from './opencode-diagnostics/startup-cleanup.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const mode = process.argv[2];
const root = process.argv[3];
const afterRestart = mode === 'verify' && process.argv[4] === '--after-restart';
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function prepareIsolatedAppData(data) {
  // These paths are already part of this TEST profile's child environment.
  const env = isolatedEnvironment(data, {});
  for (const key of ['APPDATA', 'LOCALAPPDATA']) {
    await mkdir(env[key], { recursive: true });
  }
}

async function manifest() {
  assert(
    root && path.basename(root).startsWith('opencode-diagnostics-e2e-'),
    'Owned sandbox required'
  );
  const data = JSON.parse(await readFile(path.join(root, 'manifest.json'), 'utf8'));
  assert.equal(data.root, path.resolve(root));
  return data;
}

async function ownedProcesses() {
  const data = await manifest();
  assert(data.launcher, 'No manifest-owned launcher');
  const owned = ownedTree(processes(), data.launcher);
  assertLauncherCommand(data.launcher);
  if (data.packaged) {
    // Retain previously proven descendants if they are later reparented. A PID
    // with a different birth never inherits cleanup authority.
    const snapshot = processes((data.observedProcesses ?? []).map((entry) => entry.pid));
    for (const prior of data.observedProcesses ?? []) {
      if (
        !owned.some((entry) => entry.pid === prior.pid) &&
        snapshot.some((entry) => entry.pid === prior.pid && entry.birth === prior.birth)
      )
        owned.push(prior);
    }
    data.observedProcesses = owned;
    try {
      const lineage = retainPackagedLineage(data.diagnosticLineage?.records, owned);
      data.diagnosticLineage = {
        ...lineage,
        truncated: lineage.truncated || data.diagnosticLineage?.truncated === true,
      };
    } catch {
      data.diagnosticLineageCollectionFailed = true;
    }
    await writeFile(path.join(root, 'manifest.json'), JSON.stringify(data, null, 2));
  }
  return owned;
}

async function assertOwnedDebugEndpoint(receipt) {
  const cdpPort = (await manifest()).cdpPort ?? 9222;
  // Retain the existing bounded recheck, without assuming the cause of snapshot differences.
  // Missing/reused launcher or foreign listeners still fail closed.
  for (let attempt = 0; attempt < 3; attempt++) {
    // Read listeners first so children born during lsof are in the later ancestry snapshot.
    const ids = listeners(cdpPort);
    const owned = await ownedProcesses();
    try {
      assertListenerOwnership(ids, owned);
    } catch (error) {
      const currentSnapshot = processes();
      const missing = ids.filter((pid) => !owned.some((p) => p.pid === pid));
      if (
        ids.some((pid) => owned.some((p) => p.pid === pid)) &&
        missing.length &&
        missing.every((pid) => !currentSnapshot.some((p) => p.pid === pid)) &&
        attempt < 2
      ) {
        await delay(50);
        continue; // Restart all ownership reads; never authorize an unverified listener.
      }
      // Diagnostic only: a later snapshot never authorizes this failed access.
      try {
        await writeFile(
          path.join(root, 'ownership-failure.json'),
          JSON.stringify(
            {
              timestamp: new Date().toISOString(),
              attempt,
              launcher: (await manifest()).launcher,
              ownedBefore: owned,
              listenerPids: ids,
              processesAfter: processes(),
            },
            null,
            2
          )
        );
      } catch {
        /* Preserve ownership error. */
      }
      throw error;
    }
    const current = processes();
    sameIdentity(
      owned[0],
      current.find((p) => p.pid === owned[0].pid)
    );
    const listenerProcesses = owned.filter((p) => ids.includes(p.pid));
    if (listenerProcesses.some((p) => !current.some((now) => now.pid === p.pid))) continue;
    for (const entry of listenerProcesses)
      sameIdentity(
        entry,
        current.find((p) => p.pid === entry.pid)
      );
    const data = await manifest();
    if (data.packaged) {
      const descendants = ownedTree(current, data.launcher);
      for (const entry of listenerProcesses) {
        assert(
          descendants.some((p) => p.pid === entry.pid && p.birth === entry.birth),
          'CDP owner is no longer an owned descendant'
        );
        assert.equal(
          entry.executable?.toLowerCase(),
          data.artifact.app.path.toLowerCase(),
          'CDP owner is not the selected packaged executable'
        );
      }
    }
    if (receipt && data.packaged) {
      try {
        receipt.verifiedOwnership = {
          at: Date.now(),
          endpointPort: cdpPort,
          browser: listenerProcesses.slice(0, 8).map((p) => ({
            pid: p.pid,
            parent: p.parent,
            birth: p.birth,
            executable: p.executable,
          })),
          identitiesTruncated: listenerProcesses.length > 8,
        };
      } catch {
        /* Observation cannot change the validated ownership decision. */
      }
    }
    return;
  }
  throw new Error('CDP listener ownership did not stabilize; refusing access');
}

if (mode === 'seed-packaged') {
  const options = packagedArguments(process.argv.slice(3));
  const artifact = await packagedArtifact(options.executable, options.candidateEvidence);
  // Canonicalize only this newly created TEST directory, before deriving owned paths.
  const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), 'opencode-diagnostics-e2e-')));
  const data = {
    root: dir,
    home: path.join(dir, 'home'),
    userData: path.join(dir, 'user-data'),
    temp: path.join(dir, 'tmp'),
    project: path.join(dir, 'existing-project'),
    platform: process.platform,
    packaged: true,
    artifact,
    runtimeSetup: options.runtimeSetup,
    ...(options.candidateEvidence ? { candidateEvidence: options.candidateEvidence } : {}),
  };
  await preparePackagedProfile(data);
  data.projectSentinel = await prepareExistingProject(data);
  await writeFile(path.join(dir, 'manifest.json'), JSON.stringify(data, null, 2));
  console.log(dir);
} else if (mode === 'seed-real') {
  assert(root === undefined, 'Seed real provider test only in a fresh sandbox');
  // The test-only screenshot and sanitized receipt must live under runner.temp,
  // not os.tmpdir() (which can be /tmp on Linux cloud runners).
  const tempParent = process.env.RUNNER_TEMP && path.isAbsolute(process.env.RUNNER_TEMP)
    ? process.env.RUNNER_TEMP
    : os.tmpdir();
  const dir = await realpath(await mkdtemp(path.join(tempParent, 'opencode-diagnostics-e2e-')));
  const data = {
    root: dir,
    home: path.join(dir, 'TEST-home'),
    userData: path.join(dir, 'user-data'),
    bin: path.join(dir, 'bin'),
    temp: path.join(dir, 'tmp'),
    node: process.execPath,
    platform: process.platform,
    cdpPort: await allocateIsolatedCdpPort(),
  };
  await prepareRealRuntimeFixture(data, repo);
  await prepareIsolatedAppData(data);
  await writeFile(path.join(dir, 'scenario'), 'real-connected');
  await writeFile(path.join(dir, 'manifest.json'), JSON.stringify(data, null, 2));
  console.log(dir);
} else if (mode === 'seed') {
  const seededScenario = root || 'version-exit';
  assert(['version-exit', cleanupScenario].includes(seededScenario), 'Unsupported seed scenario');
  if (seededScenario === cleanupScenario) assert.equal(process.platform, 'win32');
  // Canonicalize only this newly created TEST directory, before deriving owned paths.
  const dir = await realpath(await mkdtemp(path.join(os.tmpdir(), 'opencode-diagnostics-e2e-')));
  const data = {
    root: dir,
    home: path.join(dir, 'home'),
    userData: path.join(dir, 'user-data'),
    bin: path.join(dir, 'bin'),
    temp: path.join(dir, 'tmp'),
    node: process.execPath,
    fixture: path.join(dir, 'fixture.cjs'),
    platform: process.platform,
    cdpPort: await allocateIsolatedCdpPort(),
  };
  for (const value of [data.home, data.userData, data.bin, data.temp])
    await mkdir(value, { recursive: true });
  await prepareIsolatedAppData(data);
  await writeFile(path.join(dir, 'scenario'), seededScenario);
  if (seededScenario === cleanupScenario) await seedStartupCleanup(dir);
  await writeFile(
    data.fixture,
    await readFile(new URL('./opencode-diagnostics/fixture.cjs', import.meta.url))
  );
  for (const [role, name] of [
    ['opencode', 'opencode'],
    ['orchestrator', 'claude-multimodel'],
  ]) {
    // Normal Desktop discovery owns this private vendor slot; dev clears CLI overrides.
    const directory =
      role === 'orchestrator'
        ? path.join(data.home, '.claude', 'local', 'node_modules', '.bin')
        : data.bin;
    await mkdir(directory, { recursive: true });
    data[role] = path.join(directory, name + (process.platform === 'win32' ? '.cmd' : ''));
    await writeFile(data[role], fixtureShim(data.node, data.fixture, role), { mode: 0o755 });
  }
  // PATH .cmd candidates are intentionally rejected by the production native-runtime
  // resolver. Seed its existing app-managed fixture contract instead of changing it.
  data.openCodeManifest = path.join(data.userData, 'data/runtimes/opencode/current.json');
  await mkdir(path.dirname(data.openCodeManifest), { recursive: true });
  await writeFile(
    data.openCodeManifest,
    JSON.stringify({
      schemaVersion: 1,
      version: seededScenario === cleanupScenario ? '1.14.24' : '1.19.4',
      platformPackage: 'diagnostics-fixture',
      binaryPath: data.opencode,
      integrity: 'disposable-fixture',
      installedAt: new Date().toISOString(),
    })
  );
  if (process.platform === 'win32')
    data.windowsBuildEnvironment = windowsBuildEnvironmentPresence(isolatedEnvironment(data));
  await writeFile(path.join(dir, 'manifest.json'), JSON.stringify(data, null, 2));
  console.log(dir);
} else if (mode === 'stop') {
  const { default: WebSocket } = await import('ws');
  const historicalManifest = await manifest();
  let owned = await ownedProcesses();
  const data = await manifest();
  if (data.packaged)
    await writeFile(path.join(root, 'cleanup-identities.json'), JSON.stringify(owned, null, 2));
  if (data.packaged) {
    const graceful = { at: new Date().toISOString(), cdp: {} };
    let closureHistory = [];
    try {
      const prior = historicalManifest.observedProcesses ?? [];
      assert(prior.length + owned.length <= 500, 'Closure diagnostic bound exceeded');
      closureHistory = [...prior, ...owned].filter(
        (p, i, all) =>
          all.findIndex((entry) => entry.pid === p.pid && entry.birth === p.birth) === i
      );
    } catch {
      graceful.historyUnavailable = true;
    }
    const closureCensus = () => {
      try {
        const current = processes();
        const known = closureHistory.map((expected) => {
          const live = current.find((p) => p.pid === expected.pid);
          return {
            expected: {
              pid: expected.pid,
              parent: expected.parent,
              birth: expected.birth,
              executable: expected.executable ?? null,
            },
            state: !live
              ? 'absent-from-census'
              : !expected.birth || !live.birth
                ? 'unknown'
                : expected.birth !== live.birth
                  ? 'pid-reused'
                  : 'same-birth-present',
            current: live
              ? {
                  pid: live.pid,
                  parent: live.parent,
                  birth: live.birth,
                  executable: live.executable ?? null,
                }
              : null,
          };
        });
        let descendants;
        try {
          descendants = ownedTree(current, data.launcher)
            .slice(0, 500)
            .map((p) => ({
              pid: p.pid,
              parent: p.parent,
              birth: p.birth,
              executable: p.executable ?? null,
            }));
        } catch {
          descendants = null;
        }
        return { at: Date.now(), observationOnly: true, known, descendants };
      } catch {
        return { at: Date.now(), collectionFailed: true };
      }
    };
    graceful.beforeClose = closureCensus();
    try {
      graceful.outcome = await closePackagedBrowser({
        assertOwnership: () => assertOwnedDebugEndpoint(graceful.cdp),
        receipt: graceful.cdp,
        readVersion: async () =>
          (
            await fetch('http://127.0.0.1:9222/json/version', {
              signal: AbortSignal.timeout(5000),
            })
          ).json(),
        connect: (endpoint) => new WebSocket(endpoint),
      }).catch((error) => {
        // Missing CDP acknowledgement does not end the app's owned shutdown.
        graceful.error = String(error);
      });
      graceful.afterClose = closureCensus();
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        const snapshot = processes();
        if (
          !owned.some(
            (entry) =>
              entry.pid !== data.launcher.pid &&
              snapshot.some((current) => entry.pid === current.pid && entry.birth === current.birth)
          )
        )
          break;
        await delay(100);
      }
    } catch (error) {
      graceful.error = String(error); // Identity-checked signals remain the fallback.
    } finally {
      if (!graceful.afterClose) graceful.afterClose = closureCensus();
    }
    await writeFile(path.join(root, 'cleanup-graceful.json'), JSON.stringify(graceful, null, 2));
    const survivors = await ownedProcesses();
    for (const entry of survivors)
      if (!owned.some((prior) => prior.pid === entry.pid && prior.birth === entry.birth))
        owned.push(entry);
    await writeFile(path.join(root, 'cleanup-identities.json'), JSON.stringify(owned, null, 2));
  }
  // Capture identities before cleanup; never use taskkill /T or a process-group signal.
  const ordered = data.packaged
    ? packagedStopOrder(owned, data.artifact.app.path)
    : [...owned].reverse();
  const signals = [];
  try {
    for (const entry of ordered) {
      const record = { expected: entry, at: new Date().toISOString(), outcome: 'checking' };
      signals.push(record);
      const current = processes().find((p) => p.pid === entry.pid);
      record.current = current ?? null;
      if (!current) {
        record.outcome = 'missing-from-identity-snapshot';
        continue;
      }
      assert(
        entry.pid === current.pid &&
          typeof entry.birth === 'string' &&
          Number.isFinite(Date.parse(entry.birth)) &&
          typeof current.birth === 'string' &&
          Number.isFinite(Date.parse(current.birth)),
        'Invalid process birth identity; refusing signal'
      );
      if (entry.birth !== current.birth) {
        // The original process retired; its PID grants no authority over its replacement.
        record.outcome = 'pid-reused-original-retired';
        continue;
      }
      sameIdentity(entry, current);
      try {
        process.kill(entry.pid, 'SIGTERM');
        record.outcome = 'signal-returned';
      } catch (error) {
        record.outcome = error.code ?? String(error);
        if (error.code !== 'ESRCH') throw error;
      }
    }
  } finally {
    if (data.packaged)
      await writeFile(path.join(root, 'cleanup-signals.json'), JSON.stringify(signals, null, 2));
  }
  console.log('Stopped owned test process tree');
} else if (mode === 'start') {
  const data = await manifest();
  assert(!data.launcher, 'Sandbox already started; seed a new sandbox');
  const env = data.packaged ? await preparePackagedProfile(data) : isolatedEnvironment(data);
  if (process.platform === 'win32' && data.fixture && !data.realRuntime)
    data.windowsBuildEnvironment = windowsBuildEnvironmentPresence(env);
  if (data.realRuntime) Object.assign(env, realRuntimeEnvironment(data));
  if (data.packaged) {
    assert.equal(process.platform, 'win32');
    assert.deepEqual(
      await packagedArtifact(data.artifact.app.path, data.candidateEvidence),
      data.artifact,
      'App artifact changed'
    );
  } else assertNoInstalledOpenCode(data);
  const cdpPort = data.cdpPort ?? 9222;
  await assertPortAvailable(cdpPort);
  const launch = data.packaged
    ? {
        command: data.artifact.app.path,
        args: [
          `--remote-debugging-port=${cdpPort}`,
          '--remote-debugging-address=127.0.0.1',
          `--user-data-dir=${data.userData}`,
        ],
      }
    : launchCommand(process.platform, cdpPort);
  if (data.packaged) {
    // The foreground harness is the ancestor; the Electron main process owns CDP.
    data.launcher = processes().find((p) => p.pid === process.pid);
    assert(data.launcher?.birth, 'Could not establish launcher birth identity');
    await writeFile(path.join(root, 'manifest.json'), JSON.stringify(data, null, 2));
  }
  if (data.packaged) setInterval(() => {}, 1000); // Keep ownership root live until explicit stop.
  if (
    !data.packaged &&
    (await readFile(path.join(root, 'scenario'), 'utf8')).trim() === cleanupScenario
  ) {
    assert.equal(process.platform, 'win32');
    data.cleanupLaunchStartedAt = Date.now();
  }
  if (data.packaged) env.ELECTRON_ENABLE_STACK_DUMPING = '1';
  const child = spawn(launch.command, launch.args, {
    cwd: data.packaged ? data.root : repo,
    stdio: 'inherit',
    shell: false,
    env,
  });
  if (data.packaged) {
    const createdAt = Date.now(),
      events = [];
    const receiptPath = path.join(root, `child-lifecycle-${data.launcher.pid}-${createdAt}.json`);
    for (const event of ['exit', 'close'])
      child.once(event, (code, signal) => {
        try {
          events.push({ event, pid: child.pid ?? null, at: Date.now(), code, signal });
          // Synchronous bounded snapshot survives foreground exit and existing root JSON artifact collection.
          writeFileSync(
            receiptPath,
            JSON.stringify({ run: data.run ?? null, createdAt, events: events.slice(0, 2) }) + '\n'
          );
        } catch {
          /* A missing receipt is unknown; never change child lifetime or process.exitCode. */
        }
      });
  }
  await new Promise((resolve, reject) => {
    child.once('spawn', resolve);
    child.once('error', reject);
  });
  if (!data.packaged) data.launcher = processes().find((p) => p.pid === child.pid);
  assert(data.launcher?.birth, 'Could not establish launcher birth identity');
  await writeFile(path.join(root, 'manifest.json'), JSON.stringify(data, null, 2));
  child.on('exit', (code) => {
    process.exitCode = code ?? 1;
  });
} else if (['inspect', 'verify', 'verify-retry', 'quit'].includes(mode)) {
  const { default: WebSocket } = await import('ws');
  const data = await manifest();
  if (mode === 'verify')
    assert(process.argv.length <= 5 && (process.argv[4] === undefined || afterRestart),
      'Unsupported diagnostic verification arguments');
  if (mode === 'verify-retry' || mode === 'quit' || afterRestart)
    assert(data.fixture && !data.packaged && !data.realRuntime,
      'Conditional restart belongs only to the ordinary diagnostic fixture');
  const cdpPort = data.cdpPort ?? 9222;
  await assertOwnedDebugEndpoint();
  const targets = await (
    await fetch(`http://127.0.0.1:${cdpPort}/json/list`, { signal: AbortSignal.timeout(10000) })
  ).json();
  const target = data.packaged
    ? packagedTarget(targets, data.artifact.renderer, true, path.win32)
    : targets.find(
        (entry) => entry.type === 'page' && /^http:\/\/(localhost|127\.0\.0\.1):/.test(entry.url)
      );
  assert(target, data.packaged ? 'No packaged renderer' : 'No dev renderer');
  const endpoint = new URL(target.webSocketDebuggerUrl);
  assert(
    ['127.0.0.1', 'localhost', '[::1]'].includes(endpoint.hostname) &&
      endpoint.port === String(cdpPort) &&
      endpoint.protocol === 'ws:',
    'Unexpected CDP endpoint'
  );
  await assertOwnedDebugEndpoint();
  const ws = new WebSocket(endpoint);
  await new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
  });
  let id = 0;
  const pending = new Map();
  let transportError;
  const failTransport = (error) => {
    if (transportError) return;
    transportError = error;
    for (const item of pending.values()) {
      clearTimeout(item.timer);
      item.reject(error);
    }
    pending.clear();
  };
  ws.on('close', () => failTransport(new Error('CDP connection closed')));
  ws.on('error', () => failTransport(new Error('CDP connection error')));
  const countModules = createConnectedCountModuleObservation();
  const preloadScripts = [];
  const scriptMetadata = [];
  ws.on('message', (raw) => {
    const response = JSON.parse(String(raw));
    countModules.observe(response);
    if (
      (data.packaged || data.fixture) &&
      response.method === 'Debugger.scriptParsed' &&
      (response.params.url === '' || /[\\/]preload[\\/]index\.js$/.test(response.params.url))
    )
      preloadScripts.push(response.params);
    if (
      data.packaged &&
      response.method === 'Debugger.scriptParsed' &&
      scriptMetadata.length < 200
    ) {
      const { scriptId, executionContextId, url } = response.params;
      // Local disposable test paths only; never retain source or opaque URL payloads.
      const label =
        typeof url === 'string' && !/^(data|https?):/i.test(url)
          ? url.split(/[?#]/, 1)[0].slice(0, 512)
          : '[opaque URL omitted]';
      scriptMetadata.push({ scriptId, executionContextId, url: label });
    }
    if (response.method === 'Log.entryAdded' || response.method === 'Runtime.exceptionThrown')
      console.log(JSON.stringify(response.params));
    const item = pending.get(response.id);
    if (item) {
      pending.delete(response.id);
      clearTimeout(item.timer);
      if (response.error) {
        item.reject(new Error(response.error.message));
      } else {
        item.resolve(response.result);
      }
    }
  });
  const send = (method, params = {}, onWritten) =>
    new Promise((resolve, reject) => {
      if (transportError || ws.readyState !== WebSocket.OPEN) {
        failTransport(transportError ?? new Error('CDP connection closed'));
        reject(transportError);
        return;
      }
      const key = ++id;
      const timer = setTimeout(() => {
        pending.delete(key);
        reject(new Error(`CDP timeout: ${method} ${params.expression?.slice(0, 80) ?? ''}`));
      }, 15000);
      pending.set(key, { resolve, reject, timer });
      try {
        const wireParams = method === 'Runtime.evaluate' && typeof params.expression === 'string'
          ? { ...params, expression: params.expression + '\n//# sourceURL=TEST-owned-opencode-diagnostics-evaluation' }
          : params;
        ws.send(JSON.stringify({ id: key, method, params: wireParams }), (error) => {
          if (error) failTransport(new Error('CDP connection error'));
          else onWritten?.();
        });
      } catch {
        failTransport(new Error('CDP connection error'));
      }
    });
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
      userGesture: true,
    });
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
    return result.result?.value;
  };
  try {
    await send('Runtime.enable');
    await send('Log.enable');
    await send('Page.bringToFront');
    await send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 1000,
      deviceScaleFactor: 1,
      mobile: false,
    });
    assert.equal(await evaluate('window.innerWidth'), 1440, 'Unexpected test viewport width');
    if (data.packaged)
      assert.equal(await evaluate('window.innerHeight'), 1000, 'Unexpected test viewport height');
    if (mode === 'verify' || mode === 'verify-retry')
      await send('Browser.grantPermissions', {
        ...(data.packaged ? {} : { origin: new URL(target.url).origin }),
        permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'],
      });
    if (mode === 'quit') {
      const checkpoint = JSON.parse(await readFile(path.join(root, 'retry-checkpoint.json'), 'utf8'));
      assert(checkpoint.passed === false && checkpoint.restartRequired === true);
      assert.equal((await readFile(path.join(root, 'scenario'), 'utf8')).trim(), 'ready');
      assert.deepEqual(await diagnosticRestartPins(data), checkpoint.pins);
      assert(await readDiagnosticRestartMessage(evaluate), 'Original restart notice is no longer visible');
      console.log(JSON.stringify({ requested: await clickDiagnosticWindowClose({ evaluate, send }) }));
    } else if (mode === 'inspect') {
      console.log(await evaluate('document.body.innerText'));
      console.log(
        await evaluate(
          'JSON.stringify({ready:document.readyState,resources:performance.getEntriesByType("resource").slice(-6).map(r=>({name:r.name,duration:r.duration})),scripts:[...document.scripts].map(s=>s.src)})'
        )
      );
      if (data.realRuntime) {
        // A CDP endpoint can exist before React mounts. Do not time a blank renderer.
        const mounted = await evaluate(
          "Boolean(document.querySelector('[data-testid=dashboard-provider-summary]')?.getClientRects().length)"
        );
        console.log('E2E_DASHBOARD_MOUNTED=' + mounted);
      }
    } else if (data.packaged) {
      await verifyPackaged({ root, data, evaluate, send, preloadScripts, scriptMetadata });
    } else {
      const scenario = (await readFile(path.join(root, 'scenario'), 'utf8')).trim();
      if (mode === 'verify-retry')
        assert(data.fixture && !data.realRuntime && scenario === 'ready', 'Retry checkpoint requires the ordinary ready fixture');
      if (afterRestart)
        assert(data.fixture && !data.realRuntime && scenario === 'ready', 'Restarted verification requires the ordinary ready fixture');
      let observe, restartedObservationStarted;
      if (['version-exit', 'version-timeout', 'ready'].includes(scenario) || catalogScenarios.includes(scenario)) {
        const expected = await readFile(path.join(repo, 'dist-electron/preload/index.js'), 'utf8');
        observe = await installObservedCatalogBridge(send, preloadScripts, expected, { reuse: true });
        if (afterRestart) restartedObservationStarted = Date.now();
        await observe('globalThis.__packagedCatalogObservation.records = []; globalThis.__packagedCatalogObservation.statuses = []; globalThis.__packagedCatalogObservation.invalidations = []; globalThis.__packagedCatalogObservation.active = true');
      }
      // A real-runtime cold count must be proven before Settings can seed the cache.
      const coldDashboard = scenario === 'real-connected'
        ? await verifyColdDashboardConnectedCount({ root, evaluate, send })
        : null;
      // Startup cleanup also needs the mounted Providers page: its Manage
      // control no longer lives on the passive Dashboard summary.
      try {
        await enterProviderSettings(evaluate, send);
      } catch (navigationError) {
        // Preserve failure-only renderer bootstrap evidence. Main's startup
        // ready=true does not prove that Vite loaded the renderer entry module.
        // Retain only pathnames and timings, never raw URL queries or credentials.
        try {
          const rendererBootstrap = await evaluate(`(() => {
            const pathOf = (value) => { try { return new URL(value).pathname; } catch { return null; } };
            return {
              readyState: document.readyState,
              rootChildCount: document.getElementById('root')?.childElementCount ?? null,
              splashPresent: Boolean(document.getElementById('splash')),
              staticSplashTimerActive: window.__claudeTeamsSplashStaticTimer !== undefined,
              rendererUiDidInit: window.__claudeTeamsUiDidInit === true,
              vitePreambleInstalled: window.__vite_plugin_react_preamble_installed__ === true,
              scripts: [...document.scripts].map(script => pathOf(script.src)).filter(Boolean).slice(0, 20),
              rendererResources: performance.getEntriesByType('resource')
                .filter(entry => {
                  const path = pathOf(entry.name) ?? '';
                  return path.includes('/src/renderer/main.tsx') || path.includes('/@vite/client');
                })
                .slice(-12)
                .map(entry => ({
                  path: pathOf(entry.name),
                  initiatorType: entry.initiatorType,
                  durationMs: Math.round(entry.duration),
                  responseStatus: entry.responseStatus ?? null,
                  transferSize: entry.transferSize,
                })),
              navigationDomContentLoadedMs: performance.getEntriesByType('navigation')[0]?.domContentLoadedEventEnd ?? null,
            };
          })()`);
          await writeFile(
            path.join(root, `navigation-failure-${scenario}.json`),
            JSON.stringify(rendererBootstrap, null, 2) + '\n'
          );
        } catch (bootstrapDiagnosticError) {
          try {
            await writeFile(
              path.join(root, `navigation-failure-${scenario}-diagnostic-error.txt`),
              String(bootstrapDiagnosticError).slice(0, 500)
            );
          } catch {
            // Diagnostics must never replace the original UI navigation failure.
          }
        }
        // Preserve an actual screenshot if navigation cannot become visible.
        try {
          const screenshot = await send('Page.captureScreenshot');
          await writeFile(
            path.join(root, `navigation-failure-${scenario}.png`),
            Buffer.from(screenshot.data, 'base64')
          );
        } catch {
          /* Keep the original navigation failure. */
        }
        throw navigationError;
      }
      if (scenario === 'real-connected') {
        await verifyRealRuntimeElectron({ root, data, evaluate, send, coldDashboard });
      } else if (scenario === cleanupScenario) {
        await verifyStartupCleanup({ root, evaluate, send });
      } else if (catalogScenarios.includes(scenario)) {
        await verifyCatalog({ root, scenario, evaluate, send, observe, readOwnedProcesses: ownedProcesses,
          captureCountModule: () => countModules.capture(send) });
      } else {
        let found, point;
        const previousClipboard = scenario === 'ready' ? undefined
          : await evaluate('navigator.clipboard.readText()');
        let refreshClicked = false;
        let refreshStarted;
        let versionReportId = null;
        let recovered = false;
        let restart;
        let freshVersionProbe = null, connectedCountReady = null, exactRestartNotice = null;
        const verifyStarted = afterRestart ? restartedObservationStarted : Date.now();
        for (let attempt = 0; attempt < 90; attempt++) {
          if (!refreshClicked && !afterRestart) {
            const refresh = await evaluate(
              `(() => { const button = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Refresh status' && !b.disabled); if (!button) return null; button.scrollIntoView({block:'center'}); const r = button.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`
            );
            if (refresh) {
              refreshClicked = true;
              refreshStarted = Date.now();
              await send('Input.dispatchMouseEvent', {
                type: 'mousePressed',
                button: 'left',
                clickCount: 1,
                ...refresh,
              });
              await send('Input.dispatchMouseEvent', {
                type: 'mouseReleased',
                button: 'left',
                clickCount: 1,
                ...refresh,
              });
            }
          }
          if (scenario !== 'ready' && refreshClicked) {
            versionReportId = completedVersionDiagnosticReportId(
              await observe('globalThis.__packagedCatalogObservation'), refreshStarted);
          }
          if (scenario === 'ready') {
            found = await evaluate(
              `document.querySelector('[data-testid="opencode-version-diagnostics"]')?.innerText`
            );
          } else {
            const diagnostic = await evaluate(`(() => {
              const alert = document.querySelector('[data-testid="opencode-version-diagnostics"]');
              const text = alert?.innerText ?? '', button = alert?.querySelector('button');
              const expectedReportId = ${JSON.stringify(versionReportId)};
              if (!button?.isConnected || button.disabled || !text.includes('version_probe') ||
                !expectedReportId || alert.getAttribute('data-diagnostic-report-id') !== expectedReportId ||
                (${JSON.stringify(scenario)} === 'version-timeout' && !text.includes('timed out'))) return { text, point: null };
              button.scrollIntoView({block:'center'});
              const r = button.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2;
              if (![x, y, r.width, r.height].every(Number.isFinite) || r.width <= 0 || r.height <= 0) return { text, point: null };
              const hit = document.elementFromPoint(x, y);
              if (hit !== button && !button.contains(hit)) return { text, point: null };
              return { text, point: { x, y } };
            })()`);
            found = diagnostic?.text;
            point = diagnostic?.point;
          }
          if (scenario === 'ready' && afterRestart) {
            const observation = await observe('globalThis.__packagedCatalogObservation');
            connectedCountReady = !found && isDiagnosticRestartReady(observation, verifyStarted)
              ? await hasReadyCatalogConnection(evaluate) : null;
            recovered = !found && connectedCountReady === true;
          } else if (scenario === 'ready' && refreshClicked) {
            const events = (await readFile(path.join(root, 'calls.ndjson'), 'utf8'))
              .trim()
              .split('\n')
              .map(JSON.parse);
            freshVersionProbe = events.some(
                (e) =>
                  e.scenario === 'ready' && e.event === 'version-success' && e.at >= verifyStarted
              );
            connectedCountReady = !found && freshVersionProbe ? await hasReadyCatalogConnection(evaluate) : null;
            recovered = !found && freshVersionProbe && connectedCountReady === true;
            const visible = mode === 'verify-retry' && found && await readDiagnosticRestartMessage(evaluate);
            exactRestartNotice = mode === 'verify-retry' && found ? typeof visible === 'string' : null;
            if (visible) {
              const observation = await observe('globalThis.__packagedCatalogObservation');
              if (observation.statuses?.filter(row => row.global && row.startedAt >= refreshStarted).at(-1)?.completedAt)
                restart = retainDiagnosticRestart({ pins: await diagnosticRestartPins(data),
                  statuses: observation.statuses, overflow: observation.statusOverflow,
                  invalidations: observation.invalidations, calls: events, started: refreshStarted, visible });
            }
          }
          if (
            scenario === 'ready'
              ? recovered || restart
              : versionReportId && found && point && (scenario !== 'version-timeout' || found.includes('timed out'))
          )
            break;
          await delay(1000);
        }
        if (scenario === 'ready') {
          if (restart) {
            await writeFile(path.join(root, 'retry-checkpoint.json'), JSON.stringify(restart, null, 2));
            const screenshot = await send('Page.captureScreenshot');
            await writeFile(path.join(root, 'retry-restart-required.png'), Buffer.from(screenshot.data, 'base64'));
            console.log(JSON.stringify({ passed: false, restartRequired: true, scenario }));
            ws.close();
            process.exit(0);
          }
          const ready = recovered && !found && (afterRestart || refreshClicked);
          if (!ready) {
            try {
              const observation = await observe('globalThis.__packagedCatalogObservation');
              await writeFile(path.join(root, 'ready-retry-failure.json'), JSON.stringify(projectDiagnosticRetryFailure({
                observation, refreshStarted, refreshClicked, diagnosticsVisible: Boolean(found),
                freshVersionProbe, connectedCountReady, exactRestartNotice,
                originalBinary: data.opencode, platform: data.platform, mode,
              }), null, 2));
            } catch { /* Failure diagnostics cannot change the original Retry assertion. */ }
          }
          assert(
            ready,
            afterRestart ? 'Restarted captured OpenCode V1 status did not become ready'
              : 'Retry did not complete a fresh successful version probe'
          );
          // Do not relabel still-running catalog children when the recipe switches fixtures.
          await waitForReadyCatalog({ root, started: verifyStarted, evaluate, send, observe,
            readOwnedProcesses: ownedProcesses });
          if (mode === 'verify-retry')
            await writeFile(path.join(root, 'retry-checkpoint.json'), JSON.stringify({ passed: true }));
          console.log(JSON.stringify({ passed: true, scenario, platform: process.platform }));
          const screenshot = await send('Page.captureScreenshot');
          await writeFile(path.join(root, 'ready.png'), Buffer.from(screenshot.data, 'base64'));
          ws.close();
          process.exit(0);
        }
        assert(found, 'Version diagnostic alert not visible');
        assert.match(found, /version_probe/);
        assert(versionReportId, 'Original version Refresh did not complete before Copy');
        assert(point, 'Current version diagnostic Copy control unavailable');
        await send('Input.dispatchMouseEvent', {
          type: 'mousePressed',
          button: 'left',
          clickCount: 1,
          ...point,
        });
        await send('Input.dispatchMouseEvent', {
          type: 'mouseReleased',
          button: 'left',
          clickCount: 1,
          ...point,
        });
        let copiedLabelObserved = false;
        for (let attempt = 0; attempt < 30; attempt++) {
          copiedLabelObserved = (
            await evaluate(
              `document.querySelector('[data-testid="opencode-version-diagnostics"] button')?.innerText ?? ''`
            )
          ).includes('Copied');
          if (copiedLabelObserved) break;
          await delay(100);
        }
        if (!copiedLabelObserved) {
          let state = { available: false };
          try {
            state = await evaluate(`(${readVersionCopyFailure.toString()})(document, navigator, ${JSON.stringify({
              point, scenario,
              previousClipboard: typeof previousClipboard === 'string' && previousClipboard.length <= 16384
                ? previousClipboard : null,
            })})`);
          } catch { /* Missing observation must preserve the original Copy failure. */ }
          try {
            const diagnostic = JSON.stringify({ schemaVersion: 1, phase: 'version-copy',
              scenario: ['version-exit', 'version-timeout'].includes(scenario) ? scenario : null,
              refreshClicked, observerAvailable: typeof observe === 'function',
              ...state }, null, 2) + '\n';
            if (Buffer.byteLength(diagnostic, 'utf8') <= 2048)
              await writeFile(path.join(root, 'version-copy-failure.json'), diagnostic);
          } catch { /* Artifact failure cannot replace the original assertion. */ }
        }
        assert(copiedLabelObserved, 'Copy did not complete');
        const copied = await evaluate('navigator.clipboard.readText()');
        assert.notEqual(copied, previousClipboard, 'Clipboard retained a previous report');
        assert.match(copied, /version_probe/);
        assert.match(copied, /reportId: oc-[a-f0-9]{32}/);
        assert.match(copied, /timeoutMs: 30000/);
        assert.match(copied, scenario === 'version-timeout' ? /timedOut: true/ : /Exit code: 9/);
        assert(!copied.includes('DO_NOT_COPY_THIS_SECRET'));
        const logs = await readFile(path.join(root, 'user-data/logs/app-errors.ndjson'), 'utf8');
        assert(!logs.includes('DO_NOT_COPY_THIS_SECRET'));
        const reportId = copied.match(/reportId: (oc-[a-f0-9]{32})/)[1];
        assert.equal(reportId, versionReportId, 'Clipboard report does not belong to the completed Refresh');
        assert(logs.includes(reportId), 'Log lost the report correlation ID');
        await writeFile(path.join(root, `copied-report-${scenario}.txt`), copied);
        await writeFile(path.join(root, 'copied-report.txt'), copied);
        console.log(
          JSON.stringify({
            passed: true,
            platform: process.platform,
            reportPath: path.join(root, 'copied-report.txt'),
          })
        );
      }
    }
    if (mode !== 'quit') {
      const screenshot = await send('Page.captureScreenshot');
      await writeFile(path.join(root, `${mode}.png`), Buffer.from(screenshot.data, 'base64'));
    }
  } catch (error) {
    if (process.platform === 'win32' && data.fixture && !data.realRuntime) {
      try {
        const file = path.join(root, 'desktop.log'), stat = await lstat(file);
        const log = stat.isFile() && !stat.isSymbolicLink() && stat.size <= 2 * 1024 * 1024
          ? await readFile(file, 'utf8') : undefined;
        await writeFile(path.join(root, 'windows-build-diagnostic.json'), JSON.stringify({
          ...projectWindowsBuildResult(log), present: data.windowsBuildEnvironment ?? null,
          details: await readWindowsConfigureDetails(
            path.join(await realpath(repo), '.legacy-host-download', 'windows-broker-build', process.arch),
            data.launcher?.birth, log
          ),
        }, null, 2));
      } catch { /* Preserve the original verification failure when diagnostic evidence is absent. */ }
    }
    if (data.packaged && ['cold', 'warm-1', 'warm-2'].includes(data.run)) {
      try {
        const screenshot = await send('Page.captureScreenshot');
        await writeFile(
          path.join(root, data.run, 'failure.png'),
          Buffer.from(screenshot.data, 'base64')
        );
      } catch {
        /* Preserve the failure; never connect to a different target for evidence. */
      }
    }
    throw error;
  } finally {
    ws.close();
  }
} else
  throw new Error(
    'Usage: seed [startup-cleanup] | seed-real | seed-packaged --packaged-executable <exe> [--runtime-setup app-install] | start <sandbox> | inspect <sandbox> | verify <sandbox> | verify-retry <sandbox> | quit <sandbox> | stop <sandbox>'
  );
