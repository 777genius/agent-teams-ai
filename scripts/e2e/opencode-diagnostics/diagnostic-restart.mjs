// One ordinary diagnostic Retry may require a new normal Host selection.
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { fingerprint, packagedDrainSnapshot } from './packaged.mjs';
import { sameIdentity } from './platform.mjs';
import { clickNativeControl } from '../anthropic-compatible-status/native-click.ts';

export const diagnosticRestartMessage =
  'OpenCode is installed locally. Restart the app to make it available for teams.';
export const readDiagnosticRestartMessage = evaluate => evaluate(`(() => {
  const alert = document.querySelector('[data-testid="opencode-version-diagnostics"]');
  const expected = ${JSON.stringify(diagnosticRestartMessage)};
  return alert?.getClientRects().length && [...alert.querySelectorAll('div')].some(node =>
    node.getClientRects().length && node.textContent.trim() === expected) ? expected : null;
})()`);
const samePath = (a, b, platform) => typeof a === 'string' && typeof b === 'string' &&
  (platform === 'win32' ? path.win32.normalize(a).toLowerCase() === path.win32.normalize(b).toLowerCase()
    : path.posix.normalize(a) === path.posix.normalize(b));

export async function diagnosticRestartPins(data) {
  assert(data.fixture && !data.packaged && !data.realRuntime && ['linux', 'win32'].includes(data.platform),
    'Restart requires the ordinary Linux/Windows diagnostic fixture');
  assert(Number.isSafeInteger(data.cdpPort) && data.cdpPort >= 1024 && data.cdpPort <= 65535);
  const profile = { ...data };
  delete profile.launcher;
  const files = Object.fromEntries(await Promise.all(
    ['fixture', 'opencode', 'orchestrator', 'openCodeManifest', 'node']
      .map(async name => [name, await fingerprint(data[name])])));
  const managed = JSON.parse(await readFile(data.openCodeManifest, 'utf8'));
  assert(managed.schemaVersion === 1 && managed.version === '1.19.4' &&
    managed.platformPackage === 'diagnostics-fixture' && managed.integrity === 'disposable-fixture' &&
    samePath(managed.binaryPath, data.opencode, data.platform), 'Original diagnostic installation changed');
  return { profile, files };
}

/** A successful version check is setup only until the original Connected/catalog proof passes. */
export function retainDiagnosticRestart({ pins, statuses, invalidations, overflow, calls, started, visible }) {
  assert.equal(visible, diagnosticRestartMessage, 'Exact visible restart instruction required');
  assert(!overflow && Array.isArray(statuses) && statuses.length <= 128 &&
    Array.isArray(invalidations) && invalidations.length <= 128);
  const invalidation = invalidations.filter(row => row.global && row.startedAt >= started).at(-1);
  assert(invalidation && !invalidation.rejected && Number.isFinite(invalidation.completedAt) &&
    invalidation.completedAt >= invalidation.startedAt, 'Original UI invalidation did not settle');
  const record = statuses.filter(row => row.global && row.startedAt >= started).at(-1);
  assert(record && !record.rejected && Number.isFinite(record.completedAt) &&
    record.completedAt >= record.startedAt && record.startedAt >= invalidation.completedAt,
  'Original UI status did not settle after its invalidation');
  const status = record.status;
  assert(status?.installed === true && status.state === 'failed' && status.restartRequired === true &&
    status.diagnosticsPresent === false && status.version === '1.19.4' && status.source === 'override' &&
    samePath(status.binaryPath, pins.profile.opencode, pins.profile.platform),
  'Qualified original diagnostic override and restart status required');
  const success = calls.find(row => row.event === 'version-success' && row.scenario === 'ready' &&
    row.at >= invalidation.startedAt && row.at <= record.completedAt && calls.some(start =>
      start.event === 'start' && start.scenario === 'ready' && start.binary === 'opencode' &&
      start.pid === row.pid && start.at >= invalidation.startedAt && start.at <= row.at &&
      JSON.stringify(start.args) === '["--version"]'));
  assert(success, 'Actual Retry requires its own fresh successful version probe');
  return { passed: false, restartRequired: true, pins, invalidation, status: record,
    probe: { pid: success.pid, at: success.at }, started };
}

/** Only the latest original global status can qualify the already-proven ordinary restart. */
export function isDiagnosticRestartReady(observation, started) {
  const time = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;
  try {
    if (!time(started) || observation?.statusOverflow !== false ||
        !Array.isArray(observation.statuses) || observation.statuses.length > 128 ||
        !Array.isArray(observation.invalidations) || observation.invalidations.length > 128) return false;
    if ([...observation.statuses, ...observation.invalidations]
      .some(row => !row || typeof row.global !== 'boolean')) return false;
    const settled = row => row && time(row.startedAt) && time(row.completedAt) &&
      row.completedAt >= row.startedAt && (row.rejected === undefined || row.rejected === false);
    const record = observation.statuses.filter(row => row?.global === true).at(-1);
    if (!settled(record) || record.startedAt < started) return false;
    const invalidation = observation.invalidations.filter(row => row?.global === true).at(-1);
    if (invalidation && (!settled(invalidation) || record.startedAt < invalidation.completedAt)) return false;
    const status = record.status;
    return status?.installed === true && status.state === 'ready' && status.source === 'captured-host' &&
      status.nativeGeneration === 'v1' && typeof status.sourceRevision === 'string' &&
      /^[a-f0-9]{64}$/.test(status.sourceRevision) &&
      status.diagnosticsPresent === false && status.restartRequired === false;
  } catch { return false; }
}

/** Failure-only projection of the existing observer; never exports status text or private paths. */
export function projectDiagnosticRetryFailure({ observation, refreshStarted, refreshClicked,
  diagnosticsVisible, freshVersionProbe, connectedCountReady, exactRestartNotice, originalBinary, platform, mode }) {
  const flag = value => typeof value === 'boolean' ? value : null;
  const time = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;
  const after = (value, anchor) => time(value) && time(anchor) ? value >= anchor : null;
  const statuses = Array.isArray(observation?.statuses) ? observation.statuses : null;
  const invalidations = Array.isArray(observation?.invalidations) ? observation.invalidations : null;
  const lastInvalidation = invalidations?.at(-1);
  const project = row => ({ global: flag(row?.global),
    phase: !time(row?.startedAt) ? 'invalid' : row?.completedAt === undefined ? 'pending'
      : !time(row.completedAt) || row.completedAt < row.startedAt ? 'invalid'
        : row.rejected === true ? 'rejected' : 'fulfilled',
    startedAfterRefresh: after(row?.startedAt, refreshStarted) });
  return { schemaVersion: 1, phase: 'ready-retry', mode: ['verify', 'verify-retry'].includes(mode) ? mode : null,
    refreshClicked: flag(refreshClicked),
    diagnosticsVisible: flag(diagnosticsVisible), freshVersionProbe: flag(freshVersionProbe),
    connectedCountReady: flag(connectedCountReady), exactRestartNotice: flag(exactRestartNotice),
    observationAvailable: statuses !== null && invalidations !== null,
    overflow: observation?.statusOverflow === true || (statuses?.length ?? 0) > 128 ||
      (invalidations?.length ?? 0) > 128,
    statusCount: statuses === null ? null : Math.min(statuses.length, 129),
    invalidationCount: invalidations === null ? null : Math.min(invalidations.length, 129),
    invalidations: invalidations?.slice(-16).map(project) ?? null,
    statuses: statuses?.slice(-16).map(row => ({ ...project(row),
      afterLastInvalidation: after(row?.startedAt, lastInvalidation?.completedAt),
      installed: flag(row?.status?.installed),
      state: ['ready', 'failed', 'checking', 'idle'].includes(row?.status?.state) ? row.status.state : null,
      source: ['override', 'app-managed', 'captured-host', 'path', 'missing'].includes(row?.status?.source)
        ? row.status.source : null,
      pinnedVersion: row?.status?.version === '1.19.4',
      originalBinary: typeof row?.status?.binaryPath === 'string' && row.status.binaryPath.length <= 8192 &&
        samePath(row.status.binaryPath, originalBinary, platform),
      restartRequired: flag(row?.status?.restartRequired), diagnosticsPresent: flag(row?.status?.diagnosticsPresent),
    })) ?? null };
}

/** Do not retire the manifest until this exact owned launch has exited without a signal. */
export function retireDiagnosticLauncher(checkpoint, before, current, shutdown, snapshot, listenerPids) {
  assert(checkpoint?.passed === false && checkpoint.restartRequired === true);
  sameIdentity(before.launcher, current.launcher);
  assert.equal(shutdown.exitCode, 0);
  assert.equal(shutdown.signal, null);
  assert.equal(shutdown.remaining.length, 0);
  assert(shutdown.observed.some(row => row.pid === before.launcher.pid && row.birth === before.launcher.birth),
    'Natural quit did not observe the original manifest launcher');
  assert(packagedDrainSnapshot(shutdown.observed, snapshot, listenerPids).drained,
    'Original processes or CDP listener survived normal quit');
  const profile = { ...current };
  delete profile.launcher;
  assert.deepEqual(profile, checkpoint.pins.profile, 'Private diagnostic profile changed');
  return profile;
}

/** Native mouse input on the existing titlebar; no direct window-control RPC or Browser.close. */
export async function clickDiagnosticWindowClose({ evaluate, send }) {
  let released = false;
  try {
    await clickNativeControl({
      wait: async expression => {
        const point = await evaluate(expression);
        assert(point, 'One visible native titlebar Close control required');
        return point;
      },
      send: (method, params) => send(method, params, () => {
        if (params.type === 'mouseReleased') released = true;
      }),
    }, `(() => {
      const buttons = [...document.querySelectorAll('button[aria-label="Close"]')].filter(button =>
        button.parentElement?.querySelector('button[aria-label="Minimize"]') &&
        button.parentElement?.querySelector('button[aria-label="Maximize"],button[aria-label="Restore"]'));
      return buttons.length === 1 ? buttons[0] : null;
    })()`, 'visible titlebar Close');
    return 'acknowledged';
  } catch (error) {
    if (released && error instanceof Error && ['CDP connection closed',
      'Execution context was destroyed.', 'Cannot find context with specified id'].includes(error.message))
      return 'target-closed-before-reply';
    throw error;
  }
}
