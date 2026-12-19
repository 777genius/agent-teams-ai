// Optional noninteractive recipe. Requires preinstalled desktop dependencies and a display.
import assert from 'node:assert/strict';
import { execFile, spawn, spawnSync } from 'node:child_process';
import { open, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { catalogScenarios } from './catalog.mjs';
import { retainRealRuntimeManagementDiagnostics } from './real-runtime-diagnostics.mjs';
import { DefaultProcessLedger } from '../anthropic-compatible-status/packaged-default-processes.ts';
import { processes, listeners, sameIdentity, readWindowsBuildDiagnostic, readDiagnosticRetryFailure, projectDiagnosticVerificationFailure } from './platform.mjs';
import { diagnosticRestartPins, retireDiagnosticLauncher } from './diagnostic-restart.mjs';
import { projectCountsFailure } from './real-runtime.mjs';
const harness = fileURLToPath(new URL('../opencode-diagnostics-desktop.mjs', import.meta.url));
const resourceSampler = fileURLToPath(new URL('./startup-resources.mjs', import.meta.url));
// Keep ownership sampling live during the unchanged long version-probe verification.
const command = (mode, root, afterRestart = false) => new Promise(resolve =>
  execFile(process.execPath, [harness, mode, ...(root ? [root] : []),
    ...(afterRestart ? ['--after-restart'] : [])], { encoding: 'utf8' },
    (error, stdout, stderr) => resolve({ status: error ? error.code : 0,
      stdout, stderr: stderr || error?.message || '' })));
const scenarioOption = process.argv.slice(2).join(' ');
const startupCleanup = scenarioOption === '--startup-cleanup';
const realRuntime = scenarioOption === '--real-runtime';
if (process.argv.length > 2 && !startupCleanup && !realRuntime)
  throw new Error('Unsupported runner arguments');
const seed = await command(realRuntime ? 'seed-real' : 'seed',
  startupCleanup ? 'startup-cleanup' : undefined);
if (seed.status !== 0) throw new Error(seed.stderr);
const root = seed.stdout.trim();
console.log(`Sandbox artifacts: ${root}`);
const readManifest = async () => JSON.parse(await readFile(path.join(root, 'manifest.json'), 'utf8'));
const printReadyFailure = async () => {
  try {
    const diagnostic = await readDiagnosticRetryFailure(root);
    if (diagnostic) console.log('TEST_DIAGNOSTIC_RETRY_FAILURE ' + JSON.stringify(diagnostic));
  } catch { /* Preserve the original failure when retained evidence is missing or changed. */ }
};
const restartEligible = !realRuntime && !startupCleanup && ['linux', 'win32'].includes(process.platform);
const originalPins = restartEligible ? await diagnosticRestartPins(await readManifest()) : undefined;
const log = await open(path.join(root, 'desktop.log'), 'a');
let launcher, ledger, exited = false;
let primaryError;
const launch = async () => {
  exited = false;
  launcher = spawn(process.execPath, [harness, 'start', root], { stdio: ['ignore', log.fd, log.fd] });
  launcher.once('exit', () => { exited = true; });
  launcher.once('error', () => { exited = true; });
  if (restartEligible) {
    ledger = new DefaultProcessLedger();
    await ledger.register(launcher);
    ledger.start();
  }
};
const inspect = async () => {
  let inspection;
  for (let i = 0; i < 120; i++) {
    if (exited) throw new Error('Desktop launcher exited; inspect desktop.log');
    inspection = await command('inspect', root); // Ownership checked before every CDP request.
    if (inspection.status === 0 &&
      (!realRuntime || inspection.stdout.includes('E2E_DASHBOARD_MOUNTED=true'))) break;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  if (inspection?.status !== 0 || (realRuntime && !inspection.stdout.includes('E2E_DASHBOARD_MOUNTED=true')))
    throw new Error('Mounted Dashboard unavailable within the owned renderer readiness budget');
  await writeFile(path.join(root, 'inspect.txt'), inspection.stdout);
};
try {
  await launch();
  await inspect();
  const measure = (phase) => {
    const result = spawnSync(process.execPath, [resourceSampler, root, phase], { encoding: 'utf8' });
    if (result.status !== 0) throw new Error('Owned startup resource sample failed: ' + phase);
    process.stdout.write(result.stdout);
  };
  if (realRuntime) {
    measure('renderer-ready');
    await new Promise((resolve) => setTimeout(resolve, 5000));
    measure('post-renderer-delay');
  }
  for (const scenario of realRuntime
    ? ['real-connected']
    : startupCleanup
      ? ['startup-cleanup']
      : ['version-exit', 'version-timeout', 'ready', ...catalogScenarios]) {
    await writeFile(path.join(root, 'scenario'), scenario);
    const retry = restartEligible && scenario === 'ready';
    let result = await command(retry ? 'verify-retry' : 'verify', root);
    await writeFile(path.join(root, `verify-${scenario}${retry ? '-retry' : ''}.txt`), result.stdout + result.stderr);
    if (result.status !== 0) {
      if (scenario === 'ready') await printReadyFailure();
      if (process.platform === 'win32') {
        try {
          const diagnostic = await readWindowsBuildDiagnostic(root);
          if (diagnostic) console.log('TEST_WINDOWS_BUILD_DIAGNOSTIC ' + JSON.stringify(diagnostic));
        } catch { /* Preserve the original failure when existing evidence is missing or changed. */ }
      }
      try {
        const counts = projectCountsFailure(scenario, result.stderr);
        if (counts) console.error(counts);
      } catch { /* Preserve the original failure if its closed observation cannot be emitted. */ }
      try {
        const marker = 'TEST_DIAGNOSTIC_VERIFICATION_FAILURE ' +
          JSON.stringify(projectDiagnosticVerificationFailure(scenario, result.stderr));
        if (Buffer.byteLength(marker, 'utf8') <= 1024) console.error(marker);
      } catch { /* Preserve the original verifier failure when localization cannot be emitted. */ }
      throw new Error(`Verification failed: ${scenario}; see sandbox artifacts`);
    }
    process.stdout.write(result.stdout);
    if (retry) {
      const checkpoint = JSON.parse(await readFile(path.join(root, 'retry-checkpoint.json'), 'utf8'));
      if (checkpoint.passed !== true) {
        assert(checkpoint.passed === false && checkpoint.restartRequired === true);
        assert.deepEqual(checkpoint.pins, originalPins);
        const before = await readManifest();
        assert.deepEqual(await diagnosticRestartPins(before), originalPins);
        sameIdentity(before.launcher, ledger.sample().find(row => row.pid === before.launcher.pid));
        const shutdown = await ledger.quitNaturally(launcher, async () => {
          const quit = await command('quit', root);
          await writeFile(path.join(root, 'quit.txt'), quit.stdout + quit.stderr);
          assert.equal(quit.status, 0, 'Visible titlebar Close failed');
          const receipt = JSON.parse(quit.stdout.trim().split('\n').at(-1));
          assert(['acknowledged', 'target-closed-before-reply'].includes(receipt.requested));
          return receipt.requested;
        });
        const current = await readManifest();
        assert.deepEqual(await diagnosticRestartPins(current), originalPins);
        const retired = retireDiagnosticLauncher(checkpoint, before, current, shutdown,
          processes(shutdown.observed.map(row => row.pid)), listeners(current.cdpPort));
        await writeFile(path.join(root, 'restart-retirement.json'), JSON.stringify(shutdown, null, 2));
        await writeFile(path.join(root, 'manifest.json'), JSON.stringify(retired, null, 2));
        await writeFile(path.join(root, 'inspect-before-restart.txt'), await readFile(path.join(root, 'inspect.txt')));
        await launch();
        await inspect();
        const after = await readManifest();
        assert.deepEqual(await diagnosticRestartPins(after), originalPins);
        assert(!ledger.sample().some(row => shutdown.observed.some(previous =>
          previous.pid === row.pid && previous.birth === row.birth)), 'Restart reused an original process');
        result = await command('verify', root, true); // Captured ready/catalog proof after the original restart.
        await writeFile(path.join(root, 'verify-ready.txt'), result.stdout + result.stderr);
        if (result.status !== 0) {
          await printReadyFailure();
          throw new Error('Verification failed after normal restart: ready');
        }
        process.stdout.write(result.stdout);
      } else assert.equal(checkpoint.restartRequired, undefined);
      await writeFile(path.join(root, 'verify-ready.txt'), result.stdout + result.stderr);
    }
  }
  if (realRuntime) measure('after-provider-settings');
} catch (error) {
  primaryError = error;
  throw error;
} finally {
  const result = await command('stop', root);
  if (realRuntime) await retainRealRuntimeManagementDiagnostics(root).catch(() => {});
  let ledgerError;
  try { await ledger?.stop(); } catch (error) { ledgerError = error; }
  try {
    await log.close();
  } catch (error) {
    if (primaryError) console.error(`Log cleanup failed: ${error.message}`);
    else throw error;
  }
  if (result.status !== 0 || ledgerError) {
    launcher?.unref();
    const cleanupError = new Error(
      `Owned cleanup refused; no broad kill attempted: ${result.stderr || ledgerError?.message}`
    );
    if (primaryError) console.error(cleanupError.message);
    else throw cleanupError;
  }
}
