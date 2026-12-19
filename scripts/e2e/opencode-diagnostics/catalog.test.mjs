import assert from 'node:assert/strict';
import test from 'node:test';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { Session } from 'node:inspector';
import { createServer } from 'node:net';
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { runInNewContext } from 'node:vm';
import { observeCatalogBridge, installObservedCatalogBridge, completedVersionDiagnosticReportId, readVersionCopyFailure } from './catalog-observation.mjs';
import { isDiagnosticRestartReady } from './diagnostic-restart.mjs';
import { projectCountsFailure } from './real-runtime.mjs';
import {
  catalogRefreshEvidence,
  connectedCountEvidence,
  connectedCountPublication,
  connectedCountModuleUrl,
  createConnectedCountModuleObservation,
  readConnectedCountSnapshot,
  nativeCatalogRequests,
  nativeFailureEvidence,
  qualifyNativeTimeoutOwner,
  clickControl,
  enterProviderSettings,
  hasReadyCatalogConnection,
  readPendingArtifact,
  readPendingArtifactContaining,
  verifyCatalog,
  waitForReadyCatalog,
} from './catalog.mjs';
import { waitForPackagedRefreshPreparation } from './packaged.mjs';
import {
  assertSettledDirectoryPage,
  qualifyCatalogReadExpectation,
  qualifySettings,
  qualifyUIRefresh,
  settingsRefreshFailure,
  settingsRefreshSettled,
  waitForSettledDirectory,
} from './packaged-verify.mjs';

async function actualVersionCopy({ expiresAfterWitness = false, neverCopied = false,
  scenario = 'version-exit', alertText = 'TEST version_probe Exit code: 9',
  unchangedClipboard = false, retireDuringClipboard = false, absentControl = false,
  missingPointReads = 0, failureObservationUnavailable = false, captureClipboardError = false,
  failureClipboard, copyFallback = false, pendingRefreshObservations = 0,
  replaceAfterRefresh = false, neverCompleteRefresh = false, refreshUnavailable = false,
  pendingPublicationReads = 0, neverPublishRefresh = false, copyPreviousReport = false } = {}) {
  const source = (await readFile(new URL('../opencode-diagnostics-desktop.mjs', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  const start = source.indexOf('        let found');
  const end = source.indexOf('\n        console.log(\n', start);
  assert(start >= 0 && end > start, 'Original diagnostic wait, Copy and clipboard-verification slice required');
  const root = '/TEST-version-copy', reportId = 'oc-' + 'a'.repeat(32), oldReportId = 'oc-' + 'b'.repeat(32);
  let renderedReportId = oldReportId;
  const report = `version_probe\nreportId: ${reportId}\ntimeoutMs: 30000\n${scenario === 'version-timeout' ? 'timedOut: true' : 'Exit code: 9'}`;
  const oldReport = report.replace(reportId, oldReportId);
  const state = { clicks: [], points: [], refreshClicks: [], textReads: 0, clipboardReads: 0, pauses: [], writes: [], logReads: 0 };
  let clipboard = 'TEST previous report', label = 'Copy', visible = !absentControl, offset = 10;
  const makeButton = (origin) => {
    let scrolled = false;
    return { isConnected: true, disabled: false,
      scrollIntoView() { scrolled = true; },
      getBoundingClientRect: () => ({ x: scrolled ? origin : 1000, y: scrolled ? origin + 10 : 1000, width: 100, height: 24 }),
      get innerText() { state.textReads++; return label; } };
  };
  let button = makeButton(offset);
  const makeAlert = (copyButton) => ({ isConnected: true, getClientRects: () => [{}],
    getAttribute(name) { assert.equal(name, 'data-diagnostic-report-id'); return renderedReportId; },
    innerText: alertText, querySelector(selector) {
    if (selector === '[role="status"]') return copyFallback ? { getClientRects: () => [{}] } : null;
    assert.equal(selector, 'button');
    if (missingPointReads > 0) { missingPointReads--; return null; }
    return copyButton;
  } });
  let alert = makeAlert(button);
  const refreshButton = { textContent: 'Refresh status', disabled: false,
    scrollIntoView() {}, getBoundingClientRect: () => ({ x: 200, y: 10, width: 100, height: 24 }) };
  const document = {
    querySelector(selector) {
      assert(['[data-testid="opencode-version-diagnostics"]',
        '[data-testid="opencode-version-diagnostics"] button'].includes(selector));
      return visible ? (selector.endsWith(' button') ? button : alert) : null;
    },
    querySelectorAll(selector) { assert.equal(selector, 'button'); return refreshUnavailable ? [] : [refreshButton]; },
    elementFromPoint(x, y) { assert.deepEqual([x, y], [offset + 50, offset + 22]); return visible ? button : null; },
  };
  const navigator = { clipboard: { readText() {
    state.clipboardReads++;
    if (captureClipboardError && state.clipboardReads === 2) throw new Error('TEST private clipboard failure');
    // The original pending Refresh may retire its alert during this awaited clipboard read.
    if (retireDuringClipboard && state.clipboardReads === 1) { visible = false; button.isConnected = false; }
    return clipboard;
  } } };
  const evaluate = async expression => {
    if (failureObservationUnavailable && expression.includes('readVersionCopyFailure'))
      throw new Error('TEST private observation failure');
    if (refreshCompleted && !refreshPublished && expression.includes('const expectedReportId =')) {
      if (pendingPublicationReads > 0) pendingPublicationReads--;
      else if (!neverPublishRefresh) publishRefresh();
    }
    const value = runInNewContext(expression, { document, navigator });
    // Model the existing badge expiring after its successful original read, before any later read.
    if (expiresAfterWitness && value === 'Copied') label = 'Copy';
    return value;
  };
  let completeRefresh, refreshRequested = false, refreshCompleted = false, refreshPublished = false;
  const refreshPromise = new Promise(resolve => { completeRefresh = resolve; });
  const api = { runtimeProviderManagement: { loadModels() {}, loadProviderDirectory() {} },
    openCodeRuntime: { invalidateStatus: () => Promise.resolve(), getStatus: () => refreshPromise } };
  const host = {};
  observeCatalogBridge(api, host);
  host.__packagedCatalogObservation.active = true;
  const publishRefresh = () => {
    refreshPublished = true;
    renderedReportId = reportId;
    if (replaceAfterRefresh && !absentControl) {
      button.isConnected = false;
      offset = 30; button = makeButton(offset); visible = true;
    }
    alert = makeAlert(button);
  };
  const finishRefresh = async () => {
    if (refreshCompleted) return;
    refreshCompleted = true;
    completeRefresh({ installed: false, state: 'failed', diagnostics: { stage: 'version_probe', reportId } });
    await refreshPromise;
    if (pendingPublicationReads === 0 && !neverPublishRefresh) publishRefresh();
  };
  const observe = async expression => {
    assert.equal(expression, 'globalThis.__packagedCatalogObservation');
    if (refreshRequested && !refreshCompleted && !neverCompleteRefresh) {
      if (pendingRefreshObservations > 0) pendingRefreshObservations--;
      else await finishRefresh();
    }
    return host.__packagedCatalogObservation;
  };
  const send = async (method, input) => {
    assert.equal(method, 'Input.dispatchMouseEvent');
    if (input.x === 250 && input.y === 22) {
      state.refreshClicks.push(input.type);
      if (input.type === 'mouseReleased') {
        refreshRequested = true;
        await api.openCodeRuntime.invalidateStatus();
        api.openCodeRuntime.getStatus();
        if (pendingRefreshObservations === 0 && !neverCompleteRefresh) await finishRefresh();
      }
      return;
    }
    assert(refreshCompleted, 'Copy was dispatched while its original Refresh was pending');
    assert.equal(renderedReportId, reportId, 'Copy was dispatched before the refreshed report was committed');
    state.clicks.push(input.type); state.points.push([input.x, input.y]);
    if (input.type === 'mouseReleased') {
      label = neverCopied ? 'Copy' : 'Copied';
      if (!unchangedClipboard) clipboard = failureClipboard ?? (copyPreviousReport ? oldReport : report);
    }
  };
  const run = runInNewContext(`(async () => {${source.slice(start, end)}\n})`, {
    assert, root, scenario, afterRestart: false, path, evaluate, send, observe, Buffer,
    completedVersionDiagnosticReportId, readVersionCopyFailure,
    delay: async ms => {
      state.pauses.push(ms);
      if (ms === 1000 && retireDuringClipboard && !visible && !absentControl) {
        offset = 30; button = makeButton(offset); alert = makeAlert(button); visible = true;
      }
    },
    readFile: async (file, encoding) => {
      assert.equal(file, path.join(root, 'user-data/logs/app-errors.ndjson')); assert.equal(encoding, 'utf8');
      state.logReads++; return oldReportId + '\n' + reportId;
    },
    writeFile: async (file, text) => { state.writes.push({ file, text }); },
  });
  return { run, state, report, oldReport };
}

test('original version Copy retains its observed success after the badge expires and verifies the actual clipboard', async () => {
  const h = await actualVersionCopy({ expiresAfterWitness: true });
  await h.run();
  assert.deepEqual(h.state.clicks, ['mousePressed', 'mouseReleased']);
  assert.equal(h.state.textReads, 1); assert.deepEqual(h.state.pauses, []);
  assert.equal(h.state.clipboardReads, 2); assert.equal(h.state.logReads, 1);
  assert.deepEqual(h.state.writes.map(row => row.text), [h.report, h.report]);
});

test('original timeout Copy accepts the current compact headline and verifies the actual timeout report', async () => {
  const h = await actualVersionCopy({ scenario: 'version-timeout',
    alertText: 'Could not verify the explicitly selected OpenCode binary.\nversion_probe\nCopy\nShow details',
    pendingRefreshObservations: 1, replaceAfterRefresh: true });
  await h.run();
  assert.deepEqual(h.state.refreshClicks, ['mousePressed', 'mouseReleased']);
  assert.deepEqual(h.state.pauses, [1000]);
  assert.deepEqual(h.state.clicks, ['mousePressed', 'mouseReleased']);
  assert.deepEqual(h.state.points, [[80, 52], [80, 52]]);
  assert.equal(h.state.clipboardReads, 2); assert.equal(h.state.textReads, 1); assert.equal(h.state.logReads, 1);
  assert.match(h.report, /timedOut: true/);
  assert.deepEqual(h.state.writes.map(row => row.text), [h.report, h.report]);
});

test('compact timeout headline cannot qualify a copied report without the original timedOut proof', async () => {
  const h = await actualVersionCopy({ scenario: 'version-timeout',
    alertText: 'Could not verify the explicitly selected OpenCode binary.\nversion_probe\nCopy\nShow details',
    failureClipboard: `version_probe\nreportId: oc-${'a'.repeat(32)}\ntimeoutMs: 30000\ntimedOut: false` });
  await assert.rejects(h.run, /timedOut: true/);
  assert.deepEqual(h.state.refreshClicks, ['mousePressed', 'mouseReleased']);
  assert.deepEqual(h.state.clicks, ['mousePressed', 'mouseReleased']);
  assert.deepEqual(h.state.pauses, []); assert.equal(h.state.clipboardReads, 2);
  assert.equal(h.state.logReads, 0); assert.deepEqual(h.state.writes, []);
});

test('original version Copy still refuses missing acknowledgement and unchanged clipboard', async () => {
  for (const options of [{ neverCopied: true }, { unchangedClipboard: true }]) {
    const h = await actualVersionCopy(options);
    await assert.rejects(h.run, options.neverCopied ? /Copy did not complete/ : /Clipboard retained a previous report/);
    assert.deepEqual(h.state.clicks, ['mousePressed', 'mouseReleased']);
    assert.deepEqual(h.state.pauses, options.neverCopied ? Array(30).fill(100) : []);
    assert.equal(h.state.clipboardReads, 2, 'only the Copy failure adds its one diagnostic clipboard read');
    assert.equal(h.state.logReads, 0);
    if (options.neverCopied) {
      assert.equal(h.state.writes.length, 1);
      assert.equal(h.state.writes[0].file, path.join('/TEST-version-copy', 'version-copy-failure.json'));
      const diagnostic = JSON.parse(h.state.writes[0].text);
      assert.equal(diagnostic.available, true); assert.equal(diagnostic.copyLabel, 'copy');
    } else assert.deepEqual(h.state.writes, []);
  }
});

test('actual failed version Copy emits only bounded closed facts and retains original input and wait budgets', async () => {
  const privateId = 'oc-' + 'f'.repeat(32);
  const h = await actualVersionCopy({ neverCopied: true, copyFallback: true,
    failureClipboard: `version_probe\nreportId: ${privateId}\nExit code: 9\nDO_NOT_COPY_THIS_SECRET /TEST/private-path private-error` });
  await assert.rejects(h.run, error => error.code === 'ERR_ASSERTION' && error.message === 'Copy did not complete');
  assert.deepEqual(h.state.clicks, ['mousePressed', 'mouseReleased']);
  assert.deepEqual(h.state.pauses, Array(30).fill(100));
  assert.equal(h.state.clipboardReads, 2); assert.equal(h.state.logReads, 0);
  assert.equal(h.state.writes.length, 1);
  const text = h.state.writes[0].text, diagnostic = JSON.parse(text);
  assert(Buffer.byteLength(text, 'utf8') <= 2048);
  for (const value of [privateId, 'DO_NOT_COPY_THIS_SECRET', '/TEST/private-path', 'private-error', h.report])
    assert(!text.includes(value));
  assert.deepEqual(diagnostic, {
    schemaVersion: 1, phase: 'version-copy', scenario: 'version-exit', refreshClicked: true,
    observerAvailable: true, available: true, alertVisible: true, versionProbeVisible: true,
    buttonPresent: true, buttonConnected: true, buttonDisabled: false, copyLabel: 'copy',
    copyFallbackVisible: true, currentGeometry: true, originalPointHitsCurrentButton: true,
    originalPointMatchesCurrentCenter: true, clipboardRead: 'fulfilled', clipboardChanged: true,
    clipboardVersionProbe: true, clipboardReportId: true, clipboardExpectedFailure: true,
    clipboardContainsFixtureSecret: true,
  });
});

test('unavailable or oversized failure observations never replace the original Copy assertion', async () => {
  for (const options of [{ failureObservationUnavailable: true }, { captureClipboardError: true },
    { failureClipboard: 'DO_NOT_COPY_THIS_SECRET'.repeat(1000) }]) {
    const h = await actualVersionCopy({ neverCopied: true, ...options });
    await assert.rejects(h.run, error => error.code === 'ERR_ASSERTION' && error.message === 'Copy did not complete');
    assert.deepEqual(h.state.clicks, ['mousePressed', 'mouseReleased']);
    assert.deepEqual(h.state.pauses, Array(30).fill(100));
    assert.equal(h.state.clipboardReads, options.failureObservationUnavailable ? 1 : 2);
    assert.equal(h.state.logReads, 0); assert.equal(h.state.writes.length, 1);
    const text = h.state.writes[0].text, diagnostic = JSON.parse(text);
    assert(Buffer.byteLength(text, 'utf8') <= 2048);
    assert(!text.includes('DO_NOT_COPY_THIS_SECRET')); assert(!text.includes('private'));
    if (options.failureObservationUnavailable) assert.deepEqual(diagnostic,
      { schemaVersion: 1, phase: 'version-copy', scenario: 'version-exit', refreshClicked: true,
        observerAvailable: true, available: false });
    else {
      assert.equal(diagnostic.available, true);
      assert.equal(diagnostic.clipboardRead, options.captureClipboardError ? 'rejected' : 'oversized');
      for (const key of ['clipboardChanged', 'clipboardVersionProbe', 'clipboardReportId',
        'clipboardExpectedFailure', 'clipboardContainsFixtureSecret']) assert.equal(diagnostic[key], null);
    }
  }
});

test('original version Copy waits for the current alert after clipboard-time retirement and uses its post-scroll point', async () => {
  const h = await actualVersionCopy({ retireDuringClipboard: true });
  await h.run();
  assert.deepEqual(h.state.pauses, [1000]);
  assert.deepEqual(h.state.clicks, ['mousePressed', 'mouseReleased']);
  assert.deepEqual(h.state.points, [[80, 52], [80, 52]]);
  assert.equal(h.state.clipboardReads, 2); assert.equal(h.state.textReads, 1);
  assert.equal(h.state.logReads, 1);
  assert.deepEqual(h.state.writes.map(row => row.text), [h.report, h.report]);
});

test('original version Copy exhausts only its existing wait when the current control is absent without sending input', async () => {
  const h = await actualVersionCopy({ absentControl: true });
  await assert.rejects(h.run, /Version diagnostic alert not visible/);
  assert.deepEqual(h.state.pauses, Array(90).fill(1000));
  assert.deepEqual(h.state.clicks, []); assert.deepEqual(h.state.points, []);
  assert.equal(h.state.logReads, 0); assert.deepEqual(h.state.writes, []);
});

test('original version Copy waits through a missing point within its original observations', async () => {
  const h = await actualVersionCopy({ missingPointReads: 1 });
  await h.run();
  assert.deepEqual(h.state.pauses, [1000]);
  assert.deepEqual(h.state.clicks, ['mousePressed', 'mouseReleased']);
  assert.deepEqual(h.state.points, [[60, 32], [60, 32]]);
  assert.equal(h.state.clipboardReads, 2); assert.equal(h.state.textReads, 1);
  assert.equal(h.state.logReads, 1);
  assert.deepEqual(h.state.writes.map(row => row.text), [h.report, h.report]);
});

test('original version Copy refuses a permanently missing point after its original ninety observations', async () => {
  const h = await actualVersionCopy({ missingPointReads: 90 });
  await assert.rejects(h.run, /Current version diagnostic Copy control unavailable/);
  assert.deepEqual(h.state.pauses, Array(90).fill(1000));
  assert.deepEqual(h.state.clicks, []); assert.deepEqual(h.state.points, []);
  assert.equal(h.state.clipboardReads, 1); assert.equal(h.state.textReads, 0);
  assert.equal(h.state.logReads, 0); assert.deepEqual(h.state.writes, []);
});

test('original version Copy waits for its Refresh completion and uses the replacement alert', async () => {
  const h = await actualVersionCopy({ pendingRefreshObservations: 1, replaceAfterRefresh: true });
  await h.run();
  assert.deepEqual(h.state.refreshClicks, ['mousePressed', 'mouseReleased']);
  assert.deepEqual(h.state.pauses, [1000]);
  assert.deepEqual(h.state.clicks, ['mousePressed', 'mouseReleased']);
  assert.deepEqual(h.state.points, [[80, 52], [80, 52]]);
  assert.equal(h.state.textReads, 1); assert.equal(h.state.clipboardReads, 2);
  assert.equal(h.state.logReads, 1);
  assert.deepEqual(h.state.writes.map(row => row.text), [h.report, h.report]);
});

test('original version Copy waits for the corresponding committed report after Refresh IPC settles', async () => {
  const h = await actualVersionCopy({ pendingPublicationReads: 2, replaceAfterRefresh: true });
  await h.run();
  assert.deepEqual(h.state.refreshClicks, ['mousePressed', 'mouseReleased']);
  assert.deepEqual(h.state.pauses, [1000, 1000]);
  assert.deepEqual(h.state.clicks, ['mousePressed', 'mouseReleased']);
  assert.deepEqual(h.state.points, [[80, 52], [80, 52]]);
  assert.equal(h.state.clipboardReads, 2); assert.equal(h.state.textReads, 1);
  assert.deepEqual(h.state.writes.map(row => row.text), [h.report, h.report]);
  assert(h.state.writes.every(row => row.text !== h.oldReport));
});

test('settled Refresh cannot publish acceptance through a permanently old visible alert', async () => {
  const h = await actualVersionCopy({ neverPublishRefresh: true });
  await assert.rejects(h.run, /Current version diagnostic Copy control unavailable/);
  assert.deepEqual(h.state.refreshClicks, ['mousePressed', 'mouseReleased']);
  assert.deepEqual(h.state.pauses, Array(90).fill(1000));
  assert.deepEqual(h.state.clicks, []); assert.deepEqual(h.state.points, []);
  assert.equal(h.state.clipboardReads, 1); assert.equal(h.state.logReads, 0);
  assert.deepEqual(h.state.writes, []);
});

test('version Copy refuses a different report even when both identities exist in the Main log', async () => {
  const h = await actualVersionCopy({ copyPreviousReport: true });
  await assert.rejects(h.run, /Clipboard report does not belong to the completed Refresh/);
  assert.deepEqual(h.state.refreshClicks, ['mousePressed', 'mouseReleased']);
  assert.deepEqual(h.state.clicks, ['mousePressed', 'mouseReleased']);
  assert.deepEqual(h.state.pauses, []);
  assert.equal(h.state.clipboardReads, 2); assert.equal(h.state.logReads, 1);
  assert.deepEqual(h.state.writes, []);
});

test('original version Copy cannot use an old visible alert when Refresh never completes or was not clicked', async () => {
  for (const options of [{ neverCompleteRefresh: true }, { refreshUnavailable: true }]) {
    const h = await actualVersionCopy(options);
    await assert.rejects(h.run, /Original version Refresh did not complete before Copy/);
    assert.deepEqual(h.state.pauses, Array(90).fill(1000));
    assert.deepEqual(h.state.clicks, []); assert.deepEqual(h.state.points, []);
    assert.equal(h.state.clipboardReads, 1); assert.equal(h.state.logReads, 0);
    assert.deepEqual(h.state.writes, []);
  }
});

test('version Refresh completion refuses stale, pending, rejected and wrong-scope original observations', () => {
  const completed = { statusOverflow: false,
    invalidations: [{ global: true, startedAt: 10, completedAt: 20 }],
    statuses: [{ global: true, startedAt: 20, completedAt: 30,
      status: { state: 'failed', diagnosticsPresent: true, versionReportId: 'oc-' + 'a'.repeat(32) } }] };
  assert.equal(completedVersionDiagnosticReportId(completed, 10), 'oc-' + 'a'.repeat(32));
  for (const change of [
    value => { value.statusOverflow = true; },
    value => { value.invalidations = []; },
    value => { value.invalidations[0].global = false; },
    value => { value.invalidations[0].startedAt = 9; },
    value => { delete value.invalidations[0].completedAt; },
    value => { value.invalidations[0].rejected = true; },
    value => { value.statuses[0].global = false; },
    value => { value.statuses[0].startedAt = 19; },
    value => { delete value.statuses[0].completedAt; },
    value => { value.statuses[0].rejected = true; },
    value => { value.statuses[0].status.state = 'checking'; },
    value => { value.statuses[0].status.diagnosticsPresent = false; },
    value => { delete value.statuses[0].status.versionReportId; },
    value => { value.statuses[0].status.versionReportId = 'oc-' + 'A'.repeat(32); },
    value => { value.statuses[0].status.versionReportId += '-private'; },
    value => { value.statuses.push({ global: true, startedAt: 31 }); },
    value => { value.invalidations.push({ global: true, startedAt: 31 }); },
  ]) {
    const value = structuredClone(completed); change(value);
    assert.equal(completedVersionDiagnosticReportId(value, 10), null);
  }
});

function readyConnectionView({ text = 'OpenCode · Providers: 3 connected',
  pagePresent = true, pageVisible = true, countPresent = true, countVisible = true,
  pending = false } = {}) {
  const count = {
    textContent: text,
    getClientRects: () => countVisible ? [{}] : [],
    querySelector: (selector) => {
      assert.equal(selector, '[role="status"]');
      return pending ? {} : null;
    },
  };
  const page = {
    getClientRects: () => pageVisible ? [{}] : [],
    querySelector: (selector) => {
      assert.equal(selector, '[data-testid="dashboard-opencode-provider-count"]');
      return countPresent ? count : null;
    },
  };
  return (expression) => runInNewContext(expression, { document: {
    // An unrelated Dashboard or body label cannot supply the Settings proof.
    body: { innerText: 'OpenCode: Connected' },
    querySelector: (selector) => {
      assert.equal(selector, '[data-testid="provider-settings-page"]');
      return pagePresent ? page : null;
    },
  } });
}

test('ready reads the visible Settings OpenCode connection count across labels', async () => {
  for (const text of ['OpenCode · Providers: 3 connected',
    'OpenCode · Провайдеры: 3 подключены', 'OpenCode · Fournisseurs: 3 connectés'])
    assert.equal(await hasReadyCatalogConnection(readyConnectionView({ text })), true, text);
});

test('ready refuses missing, hidden, pending, stale and unrelated connection evidence', async () => {
  for (const options of [
    { pagePresent: false }, { pageVisible: false }, { countPresent: false },
    { countVisible: false }, { pending: true },
    ...['OpenCode: Connected', 'Other · Providers: 3 connected', 'OpenCode · Unknown',
      'OpenCode · Providers: 3 connected · Unknown', 'OpenCode · Providers: 0 connected',
      'OpenCode · Providers: 1 connected', 'OpenCode · Providers: 4 connected',
      'OpenCode · Providers: 13 connected', 'OpenCode · Providers: 03 connected',
      'OpenCode · Providers: 3 connected of 4'].map((text) => ({ text })),
  ]) assert.equal(await hasReadyCatalogConnection(readyConnectionView(options)), false,
    JSON.stringify(options));
});

const catalogSources = ['opencode', 'anthropic', 'google', 'openrouter'];
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const nativeRequestBudgetMs = 12000;

async function settledFixtureAudit(read, deadline, { expectedRequests = 16, now = Date.now, wait = pause } = {}) {
  let calls = await read();
  const original = nativeCatalogRequests(calls).map(request => request.start);
  assert.equal(original.length, expectedRequests, `The original scenarios must issue exactly ${expectedRequests} requests`);
  for (;;) {
    const requests = nativeCatalogRequests(calls);
    assert.deepEqual(requests.map(request => request.start), original,
      'Waiting for audit completion cannot issue or replace a native request');
    assert(now() < deadline, 'Original native completion audit deadline expired: ' +
      JSON.stringify(requests.filter(request => !request.end).map(({ start }) => ({
        requestId: start.requestId, path: start.path, scenario: start.scenario }))));
    if (requests.every(request => request.end)) return calls;
    await wait(Math.min(10, deadline - now()));
    calls = await read();
  }
}

test('completion audit waits for the original finish records and refuses a missing or replaced request', async () => {
  const starts = Array.from({ length: 16 }, (_, index) => ({ event: 'native-request',
    serviceId: 'original-service', pid: 42, at: 1, requestId: index + 1, method: 'GET',
    path: ['/provider', '/config/providers', '/provider/auth', '/config'][index % 4],
    scenario: ['directory-error', 'models-four-errors', 'partial-success', 'catalog-retry'][Math.floor(index / 4)] }));
  const complete = starts.flatMap(start => [start, { ...start, event: 'native-response', at: 2, status: 200 }]);
  const pending = complete.slice(0, -1);
  let clock = 1, waits = 0;
  const result = await settledFixtureAudit(async () => waits ? complete : pending, 12, {
    now: () => clock, wait: async ms => { waits++; clock += ms; },
  });
  assert.equal(waits, 1); assert(nativeCatalogRequests(result).every(request => request.end));
  clock = 1;
  await assert.rejects(settledFixtureAudit(async () => pending, 12, {
    now: () => clock, wait: async ms => { clock += ms; },
  }), /completion audit deadline expired.*\/config/);
  let reads = 0;
  await assert.rejects(settledFixtureAudit(async () => reads++ ? complete.map(event =>
    ({ ...event, serviceId: 'replacement' })) : pending, 12, {
    now: () => 1, wait: async () => {},
  }), /cannot issue or replace/);
});

async function nativeFixture(t) {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), 'opencode-diagnostics-e2e-catalog-test-')));
  const fixture = path.join(root, 'fixture.cjs');
  const home = path.join(root, 'home');
  await mkdir(home);
  await copyFile(new URL('./fixture.cjs', import.meta.url), fixture);
  await writeFile(path.join(root, 'scenario'), 'ready');
  const reservation = createServer();
  reservation.listen(0, '127.0.0.1');
  await once(reservation, 'listening');
  const port = reservation.address().port;
  await new Promise((resolve) => reservation.close(resolve));
  const config = { agent: { 'TEST-private-witness': {
    prompt: 'TEST-private-value', hidden: true, disable: true,
  } } };
  const child = spawn(process.execPath,
    [fixture, 'opencode', 'serve', '--hostname', '127.0.0.1', '--port', String(port)], {
      cwd: root, env: { ...process.env, HOME: home,
        OPENCODE_SERVER_USERNAME: 'opencode', OPENCODE_SERVER_PASSWORD: 'TEST-native-password',
        OPENCODE_CONFIG_CONTENT: JSON.stringify(config) },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr = (stderr + chunk).slice(-4096); });
  t.after(async () => {
    if (child.exitCode === null) {
      const closed = once(child, 'close');
      child.kill();
      await closed;
    }
    await rm(root, { recursive: true, force: true });
  });
  const calls = async () => (await readPendingArtifact(path.join(root, 'calls.ndjson')))
    .trim().split('\n').filter(Boolean).map(JSON.parse);
  for (let attempt = 0; attempt < 400; attempt++) {
    if ((await calls()).some((event) => event.event === 'native-listening')) break;
    assert.equal(child.exitCode, null, stderr);
    await pause(10);
  }
  assert((await calls()).some((event) => event.event === 'native-listening'), stderr);
  const headers = { authorization: 'Basic ' + Buffer.from('opencode:TEST-native-password').toString('base64'),
    'x-opencode-directory': encodeURIComponent(root) };
  let requestDeadline;
  const request = (endpoint, options = {}) => {
    requestDeadline = Date.now() + nativeRequestBudgetMs;
    return fetch(`http://127.0.0.1:${port}${endpoint}`, {
      headers, signal: AbortSignal.timeout(nativeRequestBudgetMs), ...options,
    });
  };
  return { root, fixture, config, child, headers, calls, request,
    requestDeadline: () => requestDeadline,
    select: (scenario) => writeFile(path.join(root, 'scenario'), scenario) };
}

test('native fixture preserves four-source errors, partial success and recovery on the same service', async (t) => {
  const f = await nativeFixture(t);
  assert.equal(spawnSync(process.execPath, [f.fixture, 'opencode', '--version'],
    { encoding: 'utf8' }).stdout.trim(), '1.19.4');
  for (const scenario of ['directory-error', 'models-four-errors', 'partial-success', 'catalog-retry']) {
    await f.select(scenario);
    const response = await f.request('/provider');
    assert.equal(response.status, scenario === 'directory-error' ? 503 : 200);
    const native = await response.json();
    if (scenario !== 'directory-error') {
      assert.deepEqual(native.connected, catalogSources);
      assert.deepEqual(native.all.map((provider) => provider.id), catalogSources);
      for (const provider of native.all) {
        assert.deepEqual(Object.keys(provider.models), ['fixture-model']);
        assert.equal(provider.models['fixture-model'].name === '', scenario === 'models-four-errors' ||
          (scenario === 'partial-success' && provider.id !== 'opencode'));
      }
    }
    assert.deepEqual(await (await f.request('/config/providers')).json(), { providers: [] });
    assert.deepEqual(Object.keys(await (await f.request('/provider/auth')).json()), catalogSources);
    assert.deepEqual(await (await f.request('/config')).json(), f.config);
  }
  // Reading the response body does not join the child process's response.finish audit write.
  // Reuse the last original request deadline; do not send a request or extend its budget.
  const calls = await settledFixtureAudit(f.calls, f.requestDeadline());
  assert.equal(calls.filter((event) => event.event === 'native-listening').length, 1);
  const expectedScenarios = ['directory-error', 'models-four-errors', 'partial-success', 'catalog-retry'];
  const expectedEndpoints = ['/provider', '/config/providers', '/provider/auth', '/config'];
  const requests = nativeCatalogRequests(calls);
  assert.equal(requests.length, expectedScenarios.length * expectedEndpoints.length,
    'Every scenario must issue exactly four native catalog requests');
  for (const scenario of expectedScenarios) {
    const own = requests.filter((request) => request.start.scenario === scenario);
    assert.deepEqual(own.map((request) => request.start.path).sort(), [...expectedEndpoints].sort(),
      'Every scenario must exercise each native endpoint exactly once');
    assert(own.every((request) => request.end?.event === 'native-response'),
      'Native requests must complete with a real response, not abort or missing audit');
  }
  assert(!JSON.stringify(calls).includes('TEST-private-value'), 'Private Host configuration entered audit');
  assert(!JSON.stringify(calls).includes('TEST-native-password'), 'Authentication entered audit');
});

test('native snapshot supplies 105 rows; HTTP does not invent Main filter/source/page selectors', async (t) => {
  const f = await nativeFixture(t);
  await f.select('connected-summary');
  const snapshot = await (await f.request('/provider')).json();
  const expected = [...catalogSources, 'fixture-connected'];
  assert.equal(snapshot.all.length, 105);
  assert.deepEqual(snapshot.connected, expected);
  assert(snapshot.all.slice(0, 100).every((provider) => !snapshot.connected.includes(provider.id)));
  assert.deepEqual(snapshot.all.slice(100).map((provider) => provider.id), expected);
  for (const [endpoint, options] of [
    ['/provider?filter=connected', {}], ['/provider?cursor=100', {}],
    ['/provider/opencode/models', {}], ['/auth/opencode', { method: 'PUT', body: '{}' }],
    ['/session', { method: 'POST', body: '{}' }],
    ['/provider', { headers: {} }],
    ['/provider', { headers: { ...f.headers, 'x-opencode-directory': encodeURIComponent('/foreign') } }],
  ]) assert.equal((await f.request(endpoint, options)).status, 403, endpoint);
  for (const args of [['team', 'launch'], ['runtime', 'providers', 'models', '--runtime', 'opencode',
    '--provider', 'opencode', '--json', '--execute']])
    assert.equal(spawnSync(process.execPath, [f.fixture, 'orchestrator', ...args]).status, 64);
});

test('8-second native delay keeps the original request scenario across a subsequent scenario change', async (t) => {
  const f = await nativeFixture(t);
  await f.select('delayed8s');
  const started = Date.now();
  const delayed = f.request('/provider');
  const originalDeadline = f.requestDeadline();
  for (let attempt = 0; attempt < 100; attempt++) {
    if ((await f.calls()).some((event) => event.event === 'native-request' && event.path === '/provider')) break;
    await pause(10);
  }
  await f.select('directory-error');
  assert.equal((await f.request('/provider')).status, 503);
  const response = await delayed;
  assert.equal(response.status, 200);
  assert(Date.now() - started >= 7900);
  assert.deepEqual((await response.json()).connected, catalogSources);
  const reads = nativeCatalogRequests(await settledFixtureAudit(f.calls, originalDeadline, { expectedRequests: 2 }));
  const original = reads.find((request) => request.start.scenario === 'delayed8s');
  assert.equal(original.end.scenario, 'delayed8s');
  assert(original.end.at - original.start.at >= 7900);
});

test('hanging native endpoint records client abort and retains its service for recovery', async (t) => {
  const f = await nativeFixture(t);
  await f.select('catalog-timeout');
  // A short client abort tests the fixture's contract only; actual UI qualification uses production 15s.
  await assert.rejects(f.request('/provider', { signal: AbortSignal.timeout(100) }));
  let requests;
  for (let attempt = 0; attempt < 100; attempt++) {
    requests = nativeCatalogRequests(await f.calls());
    if (requests.some((request) => request.end?.event === 'native-aborted')) break;
    await pause(10);
  }
  assert.equal(requests.length, 1);
  assert.equal(requests[0].end.event, 'native-aborted');
  assert.equal(f.child.exitCode, null);
  await f.select('catalog-retry');
  assert.equal((await f.request('/provider')).status, 200);
  assert.equal((await f.calls()).filter((event) => event.event === 'native-listening').length, 1);
});

function refreshTimeline({ scenario = 'ready', base = 100, group = 1, connectedAfterSecond = false } = {}) {
  const expected = scenario === 'connected-summary' ? [...catalogSources, 'fixture-connected'] : catalogSources;
  const available = scenario === 'connected-summary' ? Array.from({ length: 100 }, (_, index) =>
    `fixture-available-${String(index).padStart(3, '0')}`) : [];
  const ids = [...available, ...expected];
  const native = { all: ids.map((id) => ({ id, models: expected.includes(id) ?
    { 'fixture-model': { name: `Fixture ${id} model` } } : {} })), connected: expected };
  const entries = ids.map((providerId) => ({ providerId,
    state: expected.includes(providerId) ? 'connected' : 'not-connected' }));
  let at = base, requestId = 0;
  const records = [], calls = [];
  const add = (method, input, body) => {
    const record = { method, input: { runtimeId: 'opencode', projectPath: null, ...input },
      startedAt: at, completedAt: at + 4, response: { schemaVersion: 1, runtimeId: 'opencode', ...body } };
    for (const endpoint of ['/config', '/provider', '/config/providers', '/provider/auth']) {
      const identity = { serviceId: 'TEST-service', requestId: ++requestId, scenario, pid: 10,
        path: endpoint, method: 'GET' };
      calls.push({ event: 'native-request', ...identity, at: at + 1 },
        { event: 'native-response', ...identity, at: at + 2, status: 200,
          ...(endpoint === '/provider' ? { value: structuredClone(native) } : {}) });
    }
    records.push(record); at += 5;
    return record;
  };
  const directory = (cursor = null, filter = 'all') => {
    const selected = filter === 'connected' ? entries.filter((entry) => entry.state === 'connected') : entries;
    const offset = Number(cursor), page = selected.slice(offset, offset + 100);
    return add('loadProviderDirectory', { summary: true, filter, cursor, limit: 100, refresh: filter === 'all' },
      { directory: { runtimeId: 'opencode', entries: page, totalCount: selected.length,
        returnedCount: page.length, limit: 100, cursor, filter, query: null,
        fetchedAt: new Date(at + 3).toISOString(),
        nextCursor: offset + 100 < selected.length ? String(offset + 100) : null, diagnostics: [] } });
  };
  directory();
  let connected;
  if (available.length) {
    if (connectedAfterSecond) directory('100');
    connected = directory(null, 'connected');
    if (!connectedAfterSecond) directory('100');
  }
  for (const source of expected) add('loadModels', {
    providerId: source, requestGroupId: `dashboard-connected-catalog:${group}:${source}`,
  }, { models: { runtimeId: 'opencode', providerId: source, catalogState: 'fresh',
    cursor: null, nextCursor: null, totalCount: 1, returnedCount: 1, diagnostics: [],
    models: [{ providerId: source, modelId: `${source}/fixture-model`, displayName: `Fixture ${source} model` }] } });
  return { records, calls, connected };
}

test('actual UI completion generation needs native snapshots and four distinct fresh model sources', () => {
  const fixture = refreshTimeline();
  assert(catalogRefreshEvidence(fixture.records, fixture.calls));
  assert.equal(catalogRefreshEvidence([], fixture.calls), null);
  assert.equal(catalogRefreshEvidence(fixture.records, []), null);
  for (const change of [
    (f) => { delete f.records.at(-1).completedAt; },
    (f) => { f.records.at(-1).response.models.catalogState = 'stale'; },
    (f) => { f.records.at(-1).response.models.modelId = 'foreign'; f.records.at(-1).response.models.models[0].providerId = 'foreign'; },
    (f) => { f.records.at(-1).response.models.models[0].modelId = 'fixture-model'; },
    (f) => { f.records.at(-1).input.projectPath = '/foreign'; },
    (f) => { f.records.at(-1).input.providerId = 'anthropic'; },
    (f) => { f.records.at(-1).input.requestGroupId = 'independent-api-probe'; },
    (f) => { f.records.at(-1).startedAt = 99; },
    (f) => { f.records[0].response.directory.nextCursor = '100'; },
    (f) => { f.records[0].response.directory.totalCount = 5; },
    (f) => { f.records[0].input.filter = 'connected'; f.records[0].response.directory.filter = 'connected'; },
    (f) => { f.calls.pop(); },
    (f) => { for (const event of f.calls) event.scenario = 'previous'; },
    (f) => { f.calls.find((event) => event.value).value.all = []; },
    (f) => { for (const event of f.calls.slice(0, 2)) event.serviceId = 'foreign-service'; },
    (f) => { f.records.at(-1).response.error = { message: 'failed' }; },
  ]) {
    const invalid = structuredClone(fixture); change(invalid);
    assert.equal(catalogRefreshEvidence(invalid.records, invalid.calls), null);
  }
  const newer = refreshTimeline({ base: 500, group: 2 });
  delete newer.records.at(-1).completedAt;
  assert.equal(catalogRefreshEvidence([...fixture.records, ...newer.records],
    [...fixture.calls, ...newer.calls.map((event) => ({ ...event, serviceId: 'TEST-other-service' }))]), null,
  'Previous successful models cannot qualify a later unfinished UI generation');
});

test('native pairing requires original service/request/context even when a numeric PID is reused', () => {
  const pair = refreshTimeline().calls.slice(0, 2);
  const other = pair.map((event) => ({ ...event, serviceId: 'TEST-next-service', at: event.at + 100 }));
  assert.equal(nativeCatalogRequests([...pair, ...other]).length, 2);
  for (const events of [
    pair.slice(1), [...pair, pair[1]], [...pair, pair[0]],
    [pair[0], { ...pair[1], serviceId: 'foreign' }],
    [pair[0], { ...pair[1], scenario: 'foreign' }],
    [pair[0], { ...pair[1], path: '/provider' }],
    [pair[0], { ...pair[1], pid: 999 }],
    [pair[0], { ...pair[1], at: pair[0].at - 1 }],
  ]) assert.throws(() => nativeCatalogRequests(events));
});

const countModule = 'http://localhost:5173/@fs/TEST%20repo/src/features/runtime-provider-management/renderer/runtimeProviderDirectoryCache.ts?t=1796994930';
const resourceTree = () => ({ frameTree: {
  frame: { url: 'http://localhost:5173/' }, resources: [{ type: 'Script', url: countModule }],
} });

test('connected count imports only the exact already loaded root-frame module URL', () => {
  assert.equal(connectedCountModuleUrl(resourceTree()), countModule);
  for (const change of [
    (tree) => { tree.frameTree.frame.url = 'file:///TEST/index.html'; },
    (tree) => { tree.frameTree.resources = []; },
    (tree) => { tree.frameTree.resources.push({ ...tree.frameTree.resources[0] }); },
    (tree) => { tree.frameTree.resources[0].type = 'Fetch'; },
    (tree) => { tree.frameTree.resources[0].url = countModule.replace(':5173', ':5174'); },
    (tree) => { tree.frameTree.resources[0].url = countModule.replace('localhost', 'example.com'); },
    (tree) => { tree.frameTree.resources[0].url = countModule.replace('/src/features/', '/other/'); },
    (tree) => { tree.frameTree.resources[0].url += '#foreign'; },
    (tree) => { tree.frameTree.resources[0].url = countModule.replace('localhost', 'user@localhost'); },
    (tree) => { tree.frameTree.childFrames = [structuredClone(tree.frameTree)]; tree.frameTree.resources = []; },
  ]) { const tree = resourceTree(); change(tree); assert.throws(() => connectedCountModuleUrl(tree)); }
});

function parsedCountModuleFixture(change = () => {}, closing = () => {}) {
  const observer = createConnectedCountModuleObservation(), calls = [];
  const context = { id: 7, uniqueId: 'TEST-current-root', origin: 'http://localhost:5173',
    auxData: { isDefault: true, type: 'default', frameId: 'TEST-root' } };
  const frame = { id: 'TEST-root', loaderId: 'TEST-loader', url: 'http://localhost:5173/' };
  const script = { scriptId: 'TEST-module', executionContextId: context.id,
    executionContextAuxData: { ...context.auxData }, isModule: true, hasSourceURL: false, url: countModule };
  const emit = (method, params) => observer.observe({ method, params });
  emit('Runtime.executionContextCreated', { context });
  const send = async (method, params) => {
    calls.push({ method, params });
    if (method === 'Page.getResourceTree') return { frameTree: { frame: { ...frame }, resources: [] } };
    if (method === 'Debugger.enable') {
      const scripts = [{ ...script }];
      change({ context, frame, scripts, emit });
      for (const value of scripts) emit('Debugger.scriptParsed', value);
      return {};
    }
    if (method === 'Debugger.disable') { closing({ context, script, emit }); return {}; }
    assert.equal(method, 'Runtime.evaluate');
    assert.equal(params.uniqueContextId, context.uniqueId);
    return { result: { value: 'TEST original getter result' } };
  };
  return { observer, send, calls, context, emit };
}

test('parsed module discovery uses the original live root ESM when the resource cache omitted it', async () => {
  const f = parsedCountModuleFixture();
  const module = await f.observer.capture(f.send);
  assert.equal(module.url, countModule, 'the already parsed query string is retained');
  assert.deepEqual(f.calls.map(call => call.method), [
    'Page.getResourceTree', 'Debugger.enable', 'Page.getResourceTree', 'Debugger.disable',
  ], 'discovery never loads, reloads or evaluates a substitute module');
  assert.equal(await module.evaluate('TEST original getter expression'), 'TEST original getter result');
  assert.equal(f.calls.at(-1).params.expression, 'TEST original getter expression');
});

test('parsed module discovery refuses ambiguity, injected or foreign modules and retired observations', async () => {
  for (const change of [
    ({ scripts }) => { scripts.length = 0; },
    ({ scripts }) => { scripts.push({ ...scripts[0], scriptId: 'TEST-second' }); },
    ({ scripts }) => { scripts[0].isModule = false; },
    ({ scripts }) => { scripts[0].hasSourceURL = true; },
    ({ scripts }) => { scripts[0].url = countModule.replace(':5173', ':5174'); },
    ({ scripts }) => { scripts[0].url = countModule.replace('localhost', 'example.com'); },
    ({ scripts }) => { scripts[0].url = countModule.replace('/src/features/', '/other/'); },
    ({ scripts }) => { scripts[0].url += '#foreign'; },
    ({ scripts }) => { scripts[0].url = countModule.replace('localhost', 'user@localhost'); },
    ({ scripts }) => { scripts[0].executionContextId = 8; },
    ({ scripts }) => { scripts[0].executionContextAuxData = { isDefault: false, type: 'isolated', frameId: 'TEST-root' }; },
    ({ scripts }) => { scripts[0].executionContextAuxData = { isDefault: true, type: 'default', frameId: 'TEST-child' }; },
    ({ frame }) => { frame.loaderId = 'TEST-next-loader'; },
    ({ context, emit }) => emit('Runtime.executionContextDestroyed', { executionContextId: context.id }),
    ({ emit }) => emit('Runtime.executionContextsCleared', {}),
    ({ context, emit }) => emit('Runtime.executionContextCreated', { context: { ...context, uniqueId: 'TEST-replacement' } }),
  ]) {
    const f = parsedCountModuleFixture(change);
    await assert.rejects(f.observer.capture(f.send));
    assert.equal(f.calls.at(-1).method, 'Debugger.disable', 'the exact observation is cleaned up');
    assert.equal(f.calls.some(call => call.method === 'Runtime.evaluate'), false);
  }
});

test('parsed module closing still observes duplicate scripts and preserves the original protocol error', async () => {
  const late = parsedCountModuleFixture(undefined, ({ script, emit }) =>
    emit('Debugger.scriptParsed', { ...script, scriptId: 'TEST-late-duplicate' }));
  await assert.rejects(late.observer.capture(late.send), /one already loaded/);
  const original = new Error('TEST original discovery failure'), cleanup = new Error('TEST cleanup failure');
  const failed = parsedCountModuleFixture(() => { throw original; }, () => { throw cleanup; });
  await assert.rejects(failed.observer.capture(failed.send), error => error === original);
  assert.equal(failed.calls.at(-1).method, 'Debugger.disable');
});

test('a captured module cannot be read after its root context is replaced or cleared', async () => {
  for (const retire of [
    f => f.emit('Runtime.executionContextDestroyed', { executionContextId: f.context.id }),
    f => f.emit('Runtime.executionContextsCleared', {}),
    f => f.emit('Runtime.executionContextCreated', { context: { ...f.context, uniqueId: 'TEST-next-root' } }),
  ]) {
    const f = parsedCountModuleFixture(), module = await f.observer.capture(f.send);
    retire(f);
    await assert.rejects(module.evaluate('TEST original getter expression'), /context retired/);
    assert.equal(f.calls.some(call => call.method === 'Runtime.evaluate'), false);
  }
});

function countTransition(fixture) {
  const first = fixture.records[0].response.directory;
  const revision = JSON.stringify(['ready', '1.19.4', '/TEST/opencode', 'a'.repeat(64), 'v1']);
  const before = { at: fixture.records[0].completedAt, scope: null,
    label: 'OpenCode · 3 connected', pending: true, readToken: '0:1',
    directory: { authoritative: false, fetchedAt: first.fetchedAt, runtimeRevision: revision,
      entries: first.entries.map((entry) => [entry.providerId, entry.state]) },
    evidence: { invalidated: false, checking: true, observation: null } };
  const after = { ...structuredClone(before), at: fixture.connected.completedAt + 1,
    label: 'OpenCode · 4 connected', pending: false,
    evidence: { invalidated: false, checking: false, observation: {
      connected: 4, source: 'summary-connected', runtimeRevision: revision,
      fetchedAt: fixture.connected.response.directory.fetchedAt,
    } } };
  return { before, after, connectedCompletedAt: fixture.connected.completedAt, cacheModuleUrl: countModule };
}

test('connected count snapshot reads only passive global getters and visible Settings state', () => {
  const fixture = refreshTimeline({ scenario: 'connected-summary' });
  const expected = countTransition(fixture).after, calls = [];
  const directory = { ...expected.directory, privateConfiguration: 'DO_NOT_RETAIN',
    entries: fixture.records[0].response.directory.entries.map((entry) => ({ ...entry, secret: 'DO_NOT_RETAIN' })) };
  const evidence = { ...expected.evidence, privateData: 'DO_NOT_RETAIN' };
  const cache = Object.fromEntries([
    ['getRuntimeProviderDirectoryCacheSnapshot', directory],
    ['getRuntimeProviderConnectedCountEvidence', evidence],
    ['getRuntimeProviderDirectoryReadToken', expected.readToken],
  ].map(([name, value]) => [name, (scope) => { assert.equal(scope, null); calls.push(name); return value; }]));
  cache.publishRuntimeProviderConnectedCount = () => assert.fail('A snapshot cannot publish a result');
  const label = { textContent: expected.label, getClientRects: () => [{}], querySelector: () => null };
  const page = { getClientRects: () => [{}], querySelectorAll: () => [label] };
  const document = { querySelectorAll: () => [page] };
  const before = Date.now(), snapshot = readConnectedCountSnapshot(document, cache);
  assert(snapshot.at >= before && snapshot.at <= Date.now());
  assert.deepEqual({ ...snapshot, at: expected.at }, expected);
  assert.deepEqual(calls, ['getRuntimeProviderDirectoryCacheSnapshot',
    'getRuntimeProviderConnectedCountEvidence', 'getRuntimeProviderDirectoryReadToken']);
  assert(!JSON.stringify(snapshot).includes('DO_NOT_RETAIN'));
  assert.equal(readConnectedCountSnapshot({ querySelectorAll: () => [] }, cache), null);
  assert.equal(readConnectedCountSnapshot({ querySelectorAll: () => [page, page] }, cache), null);
  page.getClientRects = () => [];
  assert.equal(readConnectedCountSnapshot(document, cache), null);
  page.getClientRects = () => [{}]; label.getClientRects = () => [];
  assert.equal(readConnectedCountSnapshot(document, cache), null);
  label.getClientRects = () => [{}]; page.querySelectorAll = () => [label, label];
  assert.equal(readConnectedCountSnapshot(document, cache), null);
});

for (const connectedAfterSecond of [false, true])
  test('connected count requires its actual publication with filtered completion ' +
    (connectedAfterSecond ? 'after' : 'before') + ' page two', () => {
    const fixture = refreshTimeline({ scenario: 'connected-summary', connectedAfterSecond });
    const complete = catalogRefreshEvidence(fixture.records, fixture.calls, { scenario: 'connected-summary' });
    assert(complete);
    const transition = countTransition(fixture);
    assert(connectedCountEvidence(fixture.records, transition, complete));
    for (const change of [
      (value) => { value.before.label = 'OpenCode · 4 connected'; },
      (value) => { value.before.label = ''; },
      (value) => { value.after.label = 'OpenCode · Unknown'; },
      (value) => { value.after.label = 'OpenCode · 4 connected · Unknown'; },
      (value) => { value.before.at = fixture.records[0].completedAt - 1; },
      (value) => { value.before.at = fixture.connected.completedAt; },
      (value) => { value.after.at = fixture.connected.completedAt - 1; },
      (value) => { value.connectedCompletedAt--; },
      (value) => { value.after.pending = true; },
      (value) => { value.after.evidence.checking = true; },
      (value) => { value.after.evidence.observation = null; },
      (value) => { value.after.evidence.observation.connected = 5; },
      (value) => { value.after.evidence.observation.source = 'summary-all'; },
      (value) => { value.after.evidence.observation.fetchedAt = value.before.directory.fetchedAt; },
      (value) => { value.after.evidence.observation.runtimeRevision = 'foreign'; },
      (value) => { value.after.readToken = '0:2'; },
      (value) => { value.before.readToken = null; },
      ...['before', 'after'].flatMap((phase) => [
        (value) => { value[phase].scope = '/foreign'; },
        (value) => { value[phase].evidence.invalidated = true; },
        (value) => { value[phase].directory.authoritative = true; },
        (value) => { value[phase].directory.fetchedAt = 'previous'; },
        (value) => { value[phase].directory.runtimeRevision = 'foreign'; },
        (value) => { value[phase].directory.entries[0][0] = 'foreign'; },
        (value) => { value[phase].directory.entries[0][1] = 'connected'; },
        (value) => { value[phase].directory.entries.push(['fixture-connected', 'connected']); },
      ]),
    ]) {
      const invalid = structuredClone(transition); change(invalid);
      assert.equal(connectedCountEvidence(fixture.records, invalid, complete), null);
    }
    for (const change of [
      (record) => { record.input.refresh = true; },
      (record) => { record.input.projectPath = '/foreign'; },
      (record) => { record.input.query = 'foreign'; },
      (record) => { record.response.directory.entries[0].providerId = 'foreign'; },
      (record) => { record.response.directory.entries[0].providerId = record.response.directory.entries[1].providerId; },
      (record) => { record.response.directory.entries[0].state = 'not-connected'; },
      (record) => { record.response.directory.fetchedAt = 'previous'; },
      (record) => { record.startedAt = fixture.records[0].completedAt - 1; },
    ]) {
      const records = structuredClone(fixture.records), connected = records.find((record) => record.input.filter === 'connected');
      change(connected);
      assert.equal(connectedCountEvidence(records, transition, complete), null);
    }
    assert.equal(connectedCountEvidence([...fixture.records, structuredClone(fixture.connected)], transition, complete), null);
    assert.equal(connectedCountEvidence(fixture.records.filter((record) => record !== fixture.connected), transition, complete), null);
    assert.equal(connectedCountEvidence(fixture.records, transition, null), null);
    for (const change of [
      (f) => { f.records[0].response.directory.entries[0].state = 'available'; },
      (f) => { f.records.find((record) => record.input.cursor === '100').response.directory.entries.pop(); },
      (f) => { f.records.pop(); },
    ]) {
      const changed = structuredClone(fixture); change(changed);
      assert.equal(catalogRefreshEvidence(changed.records, changed.calls, { scenario: 'connected-summary' }), null,
        'Count attribution cannot replace the unchanged full provider/model proof');
    }
  });

test('connected count publication is retained before pending models and later count invalidation', () => {
  const fixture = refreshTimeline({ scenario: 'connected-summary', connectedAfterSecond: true });
  const pending = structuredClone(fixture.records), transition = countTransition(fixture);
  delete pending.at(-1).completedAt;
  assert.equal(catalogRefreshEvidence(pending, fixture.calls, { scenario: 'connected-summary' }), null);
  const captured = connectedCountPublication(pending, transition);
  assert(captured, 'Do not wait for model completion to observe the actual filtered publication');
  assert.equal(connectedCountEvidence(pending, captured.transition, null), null,
    'A count event cannot qualify an unfinished full model catalog');
  const later = structuredClone(transition);
  later.after.evidence.invalidated = true;
  later.after.evidence.observation = null;
  later.after.label = 'OpenCode · Unknown';
  assert.equal(connectedCountPublication(fixture.records, later), null);
  const complete = catalogRefreshEvidence(fixture.records, fixture.calls, { scenario: 'connected-summary' });
  assert(connectedCountEvidence(fixture.records, captured.transition, complete),
    'Later count invalidation cannot erase the already observed original transition');
});

function failedModelTimeline() {
  const fixture = refreshTimeline({ scenario: 'models-four-errors' });
  const record = fixture.records.at(-1);
  const diagnostics = { reportId: 'oc-' + 'a'.repeat(32), stage: 'unknown', operation: 'management.catalog',
    binaryRole: 'opencode', providerId: record.input.providerId, command: null, exitCode: null };
  record.response = { schemaVersion: 1, runtimeId: 'opencode', error: { diagnostics } };
  const response = fixture.calls.find((event) => event.path === '/provider' && event.event === 'native-response' &&
    event.at >= record.startedAt);
  response.value.all.find((provider) => provider.id === record.input.providerId).models['fixture-model'].name = '';
  return { ...fixture, record };
}

test('native failures require their own Main report and actual scoped model failure, never invented timeout fields', () => {
  const fixture = failedModelTimeline();
  assert(nativeFailureEvidence(fixture.record, fixture.calls, 'models-four-errors'));
  for (const change of [
    (f) => { f.record.response.error.diagnostics.timedOut = true; },
    (f) => { f.record.response.error.diagnostics.timeoutMs = 60000; },
    (f) => { f.record.response.error.diagnostics.stage = 'runtime_command'; },
    (f) => { f.record.response.error.diagnostics.providerId = 'foreign'; },
    (f) => { f.record.startedAt = f.record.completedAt; },
    (f) => { for (const event of f.calls) if (event.value) for (const provider of event.value.all)
      if (provider.models['fixture-model']) provider.models['fixture-model'].name = `Fixture ${provider.id} model`; },
  ]) {
    const invalid = structuredClone(fixture); change(invalid);
    assert.equal(nativeFailureEvidence(invalid.record, invalid.calls, 'models-four-errors'), null);
  }
});

test('warm endpoint proof rejects outer deadlines and requires the pending request original OS identity', () => {
  const start = { event: 'native-request', serviceId: 'TEST-service', pid: 10, requestId: 1,
    path: '/provider', method: 'GET', scenario: 'catalog-timeout', at: 101 };
  const end = { ...start, event: 'native-aborted', at: 15101 };
  const record = { method: 'loadProviderDirectory', input: { runtimeId: 'opencode', projectPath: null },
    startedAt: 100, completedAt: 15105, response: { schemaVersion: 1, runtimeId: 'opencode',
      error: { diagnostics: { reportId: 'oc-' + 'b'.repeat(32), stage: 'unknown',
        operation: 'management.catalog', binaryRole: 'opencode', command: null, exitCode: null } } } };
  const proof = nativeFailureEvidence(record, [start, end], 'catalog-timeout');
  assert(proof);
  for (const duration of [100, 14000, 20001, 55000, 60000])
    assert.equal(nativeFailureEvidence({ ...record, completedAt: start.at + duration + 4 },
      [start, { ...end, at: start.at + duration }], 'catalog-timeout'), null);
  const identity = { pid: 10, parent: 9, birth: '2026-12-10T12:00:00.000Z' };
  const captured = { start, identity, capturedAt: 201 };
  assert(qualifyNativeTimeoutOwner(proof.request, captured, [identity]));
  assert.throws(() => qualifyNativeTimeoutOwner(proof.request, captured, []));
  assert.throws(() => qualifyNativeTimeoutOwner(proof.request, captured,
    [{ ...identity, birth: '2026-12-10T12:01:00.000Z' }]));
  assert.throws(() => qualifyNativeTimeoutOwner(proof.request, { ...captured, capturedAt: end.at }, [identity]));
  assert.throws(() => qualifyNativeTimeoutOwner(proof.request,
    { ...captured, start: { ...start, requestId: 2 } }, [identity]));
  assert.throws(() => qualifyNativeTimeoutOwner(proof.request,
    { ...captured, identity: { ...identity, pid: 11 } }, [{ ...identity, pid: 11 }]));
});

test('observer timestamps before dispatch while preserving the original call, this, arguments and promise', async () => {
  let now = 10, dispatchedAt, calls = 0;
  const promise = Promise.resolve({ schemaVersion: 1 });
  const api = { runtimeProviderManagement: {
    loadProviderDirectory(input) { calls++; dispatchedAt = ++now; assert.equal(this, api.runtimeProviderManagement);
      assert.equal(input, argument); return promise; },
    loadModels() { return promise; },
  } };
  const argument = { runtimeId: 'opencode' }, host = {};
  runInNewContext(`(${observeCatalogBridge.toString()})(api, host)`, { api, host, Date: { now: () => ++now } });
  host.__packagedCatalogObservation.active = true;
  assert.equal(api.runtimeProviderManagement.loadProviderDirectory(argument), promise);
  await promise; await Promise.resolve();
  assert.equal(calls, 1);
  const record = host.__packagedCatalogObservation.records[0];
  assert(record.startedAt < dispatchedAt && record.completedAt > dispatchedAt);
  assert.equal(record.response.schemaVersion, 1);
});

test('development observer refuses mismatched or duplicate preload bytes and reuses only a verified context', async () => {
  const desktopSource = (await readFile(new URL('../opencode-diagnostics-desktop.mjs', import.meta.url), 'utf8')).replace(/\r\n/g, '\n');
  const sendStart = desktopSource.indexOf('  const send = (method, params = {}, onWritten) =>');
  const sendEnd = desktopSource.indexOf('\n  const evaluate = async', sendStart);
  const selectStart = desktopSource.indexOf('    if (\n      (data.packaged || data.fixture)');
  const selectEnd = desktopSource.indexOf('\n    if (\n      data.packaged &&', selectStart);
  assert(sendStart >= 0 && sendEnd > sendStart && selectStart >= 0 && selectEnd > selectStart);
  const candidates = [], parsed = [], commands = [], timerBudgets = [], pending = new Map();
  const select = runInNewContext(`(response) => {${desktopSource.slice(selectStart, selectEnd)}}`,
    { data: { fixture: true }, preloadScripts: candidates });
  const protocol = new Session(); protocol.connect();
  const post = (method, params = {}) => new Promise((resolve, reject) =>
    protocol.post(method, params, (error, result) => error ? reject(error) : resolve(result)));
  protocol.on('Debugger.scriptParsed', event => { parsed.push(event.params); select(event); });
  try {
    await post('Debugger.enable');
    const ws = { readyState: 1, send(bytes, written) {
      const command = JSON.parse(bytes); commands.push(command); written();
      post(command.method, command.params).then(result => {
        const entry = pending.get(command.id); pending.delete(command.id); entry.resolve(result);
      }, error => {
        const entry = pending.get(command.id); pending.delete(command.id); entry.reject(error);
      });
    } };
    const wireSend = runInNewContext(desktopSource.slice(sendStart, sendEnd) + '\nsend', {
      ws, pending, id: 0, transportError: null, WebSocket: { OPEN: 1 },
      setTimeout: (_callback, ms) => { timerBudgets.push(ms); return 0; },
      failTransport: error => { throw error; },
    });
    candidates.length = 0; parsed.length = 0;
    const expression = '(() => 42)() // original trailing comment';
    const params = Object.freeze({ expression, returnByValue: true, awaitPromise: true, userGesture: true });
    let writes = 0;
    assert.equal((await wireSend('Runtime.evaluate', params, () => writes++)).result.value, 42);
    assert.deepEqual({ ...commands[0].params, expression }, params);
    assert.equal(commands[0].params.expression,
      expression + '\n//# sourceURL=TEST-owned-opencode-diagnostics-evaluation');
    const failure = await wireSend('Runtime.evaluate', {
      expression: '(() => { throw new Error("TEST-original-expression-failure"); })()', returnByValue: true,
    });
    assert.match(failure.exceptionDetails.exception.description, /^Error: TEST-original-expression-failure\b/);
    await wireSend('Runtime.getIsolateId', {});
    assert.deepEqual(commands[2].params, {}); assert.equal(writes, 1);
    assert.deepEqual(timerBudgets, [15000, 15000, 15000]); assert.equal(commands.length, 3);
    assert.equal(parsed.filter(row => row.url === 'TEST-owned-opencode-diagnostics-evaluation').length, 2);
    assert.equal(candidates.length, 0, 'Our named expressions are not anonymous preload candidates');
    assert.equal(pending.size, 0);
  } finally { protocol.disconnect(); }
  const expected = "contextBridge.exposeInMainWorld('electronAPI', api);";
  const script = { scriptId: '1', executionContextId: 7, hash: 'TEST-hash' };
  let installed = false, reloads = 0;
  const send = async (method, input) => {
    if (method === 'Debugger.getScriptSource') return { scriptSource: expected };
    if (method === 'Runtime.evaluate') {
      assert.equal(input.contextId, 7);
      return { result: { value: installed } };
    }
    if (method === 'Page.reload') reloads++;
    return {};
  };
  installed = true;
  const read = await installObservedCatalogBridge(send, [script], expected, { reuse: true });
  assert.equal(await read('observed'), true);
  assert.equal(reloads, 0);
  await assert.rejects(installObservedCatalogBridge(async (method) => method === 'Debugger.getScriptSource'
    ? { scriptSource: 'different preload' } : {}, [script], expected, { reuse: true }), /exact packaged preload/);
  await assert.rejects(installObservedCatalogBridge(send, [script, { ...script, scriptId: '2' }], expected,
    { reuse: true }), /exact packaged preload/);
  for (let index = 0; index < 31; index++) select({ method: 'Debugger.scriptParsed', params: {
    url: '', scriptId: String(index), executionContextId: 7, hash: 'TEST-unknown',
  } });
  assert.equal(candidates.length, 31);
  await assert.rejects(installObservedCatalogBridge(send, candidates, expected, { reuse: true }),
    /Too many preload candidates/);
});

test('Retry observer preserves both original calls and promises and keeps only bounded public fields', async () => {
  let now = 0; const calls = [], argument = { projectPath: '/TEST', private: 'DO_NOT_RETAIN' };
  const response = { installed: true, state: 'failed', source: 'override', version: '1.19.4',
    binaryPath: '/TEST/opencode', error: 'OpenCode is installed locally. Restart the app to make it available for teams.',
    credentials: { apiKey: 'DO_NOT_RETAIN' }, configuration: argument };
  const status = Promise.resolve(response), invalidation = Promise.resolve();
  const api = { runtimeProviderManagement: { loadModels() {}, loadProviderDirectory() {} }, openCodeRuntime: {
    invalidateStatus(...args) { assert.equal(this, api.openCodeRuntime); calls.push(args); return invalidation; },
    getStatus(...args) { assert.equal(this, api.openCodeRuntime); calls.push(args); return status; },
  } }, host = {};
  runInNewContext(`(${observeCatalogBridge.toString()})(api, host)`, { api, host, Date: { now: () => ++now } });
  const observed = host.__packagedCatalogObservation; observed.active = true;
  assert.equal(api.openCodeRuntime.invalidateStatus(), invalidation); await invalidation;
  assert.equal(api.openCodeRuntime.getStatus(), status); assert.equal(await status, response);
  assert.equal(api.openCodeRuntime.getStatus(argument), status); await status; await Promise.resolve();
  assert.equal(calls.length, 3); assert.equal(calls[2][0], argument);
  assert(observed.invalidations[0].completedAt <= observed.statuses[0].startedAt);
  assert.equal(observed.statuses[0].global, true); assert.equal(observed.statuses[1].global, false);
  assert.deepEqual(Object.keys(observed.statuses[0].status).sort(),
    ['binaryPath', 'diagnosticsPresent', 'installed', 'nativeGeneration', 'restartRequired',
      'source', 'sourceRevision', 'state', 'version', 'versionReportId']);
  assert.equal(JSON.stringify(observed).includes('DO_NOT_RETAIN'), false);
  assert.equal(observed.records.length, 0, 'Version observations do not change catalog completeness');
  for (let i = 0; i < 129; i++) assert.equal(api.openCodeRuntime.getStatus(), status);
  await status; assert.equal(observed.statuses.length, 128); assert.equal(observed.statusOverflow, true);
});

test('version report observation retains only the exact public version-probe identity', async () => {
  const reportId = 'oc-' + 'c'.repeat(32);
  for (const diagnostics of [
    { stage: 'version_probe', reportId },
    { stage: 'runtime_command', reportId },
    { stage: 'version_probe', reportId: 'DO_NOT_RETAIN' },
    { stage: 'version_probe', reportId: reportId + 'DO_NOT_RETAIN' },
    { stage: 'version_probe', reportId: 'oc-' + 'C'.repeat(32) },
    null,
  ]) {
    const response = { state: 'failed', diagnostics }, promise = Promise.resolve(response);
    const api = { runtimeProviderManagement: { loadModels() {}, loadProviderDirectory() {} },
      openCodeRuntime: { getStatus: () => promise } }, host = {};
    observeCatalogBridge(api, host);
    host.__packagedCatalogObservation.active = true;
    assert.equal(api.openCodeRuntime.getStatus(), promise); assert.equal(await promise, response);
    await Promise.resolve();
    assert.equal(host.__packagedCatalogObservation.statuses[0].status.versionReportId,
      diagnostics?.stage === 'version_probe' && diagnostics.reportId === reportId ? reportId : null);
    assert(!JSON.stringify(host.__packagedCatalogObservation).includes('DO_NOT_RETAIN'));
  }
});

test('status rejection and observation failure do not replace the original promise result', async () => {
  for (const mode of ['reject', 'unrecordable']) {
    const failure = new Error('DO_NOT_RETAIN');
    const promise = mode === 'reject' ? Promise.reject(failure) : Promise.resolve({ installed: true });
    const api = { runtimeProviderManagement: { loadModels() {}, loadProviderDirectory() {} },
      openCodeRuntime: { getStatus: () => promise } }, host = {};
    observeCatalogBridge(api, host); const observed = host.__packagedCatalogObservation; observed.active = true;
    if (mode === 'unrecordable') Object.freeze(observed.statuses);
    assert.equal(api.openCodeRuntime.getStatus(), promise);
    if (mode === 'reject') await assert.rejects(promise, error => error === failure);
    else assert.equal((await promise).installed, true);
    await Promise.resolve();
    assert(mode === 'reject' ? observed.statuses[0].rejected : observed.statusOverflow);
    assert.equal(JSON.stringify(observed).includes('DO_NOT_RETAIN'), false);
  }
});

test('restarted ready status is observed from the same original public promise without inventing version or binary', async () => {
  let now = 10, calls = 0;
  const response = { installed: true, state: 'ready', source: 'captured-host', nativeGeneration: 'v1',
    sourceRevision: 'a'.repeat(64), credentials: 'DO_NOT_RETAIN' };
  const promise = Promise.resolve(response);
  const api = { runtimeProviderManagement: { loadModels() {}, loadProviderDirectory() {} },
    openCodeRuntime: { getStatus(...args) {
      calls++; assert.equal(this, api.openCodeRuntime); assert.deepEqual(args, []); return promise;
    } } }, host = {};
  runInNewContext(`(${observeCatalogBridge.toString()})(api, host)`, { api, host, Date: { now: () => ++now } });
  const observed = host.__packagedCatalogObservation; observed.active = true;
  assert.equal(api.openCodeRuntime.getStatus(), promise); assert.equal(await promise, response);
  await Promise.resolve();
  assert.equal(calls, 1); assert.equal(isDiagnosticRestartReady(observed, 10), true);
  assert.equal(observed.statuses[0].status.version, null);
  assert.equal(observed.statuses[0].status.binaryPath, null);
  assert.equal(observed.statuses[0].status.nativeGeneration, 'v1');
  assert.equal(observed.statuses[0].status.sourceRevision, response.sourceRevision);
  assert.equal(JSON.stringify(observed).includes('DO_NOT_RETAIN'), false);
});

test('restarted ready qualification refuses stale, pending, rejected, wrong-scope and incomplete captured status', () => {
  const status = { installed: true, state: 'ready', source: 'captured-host', nativeGeneration: 'v1',
    sourceRevision: 'a'.repeat(64), diagnosticsPresent: false, restartRequired: false };
  const record = { global: true, startedAt: 20, completedAt: 30, status };
  const ready = { statuses: [record], invalidations: [], statusOverflow: false };
  assert.equal(isDiagnosticRestartReady(ready, 10), true);
  assert.equal(isDiagnosticRestartReady({ ...ready, invalidations:
    [{ global: true, startedAt: 10, completedAt: 20 }] }, 10), true);
  assert.equal(isDiagnosticRestartReady({ ...ready, statuses:
    [record, { global: false, startedAt: 31 }] }, 10), true, 'Project status is not global readiness');
  for (const changed of [
    { global: false }, { startedAt: 9 }, { completedAt: undefined }, { completedAt: 19 },
    { rejected: true }, { rejected: 'unknown' },
  ]) assert.equal(isDiagnosticRestartReady({ ...ready, statuses: [{ ...record, ...changed }] }, 10), false);
  for (const changed of [
    { installed: false }, { state: 'failed' }, { source: 'override' }, { source: 'app-managed' },
    { source: 'path' }, { nativeGeneration: 'v2' }, { nativeGeneration: null },
    { sourceRevision: null }, { sourceRevision: 'A'.repeat(64) }, { sourceRevision: 'a'.repeat(63) },
    { diagnosticsPresent: true }, { restartRequired: true },
  ]) assert.equal(isDiagnosticRestartReady({ ...ready, statuses:
    [{ ...record, status: { ...status, ...changed } }] }, 10), false);
  for (const later of [
    { global: true, startedAt: 31 },
    { ...record, startedAt: 31, completedAt: 32, rejected: true },
    { ...record, startedAt: 31, completedAt: 32, status: { ...status, state: 'checking' } },
  ]) assert.equal(isDiagnosticRestartReady({ ...ready, statuses: [record, later] }, 10), false);
  for (const invalidation of [
    { global: true, startedAt: 10 }, { global: true, startedAt: 10, completedAt: 19, rejected: true },
    { global: true, startedAt: 10, completedAt: 21 },
  ]) assert.equal(isDiagnosticRestartReady({ ...ready, invalidations: [invalidation] }, 10), false);
  for (const incomplete of [
    undefined, {}, { ...ready, statuses: [] }, { ...ready, statuses: null },
    { ...ready, statusOverflow: true }, { ...ready, invalidations: null },
    { ...ready, statuses: [record, {}] }, { ...ready, invalidations: [null] },
    { ...ready, statuses: Array(129).fill(record) },
    { ...ready, invalidations: Array(129).fill({ global: false }) },
  ]) assert.equal(isDiagnosticRestartReady(incomplete, 10), false);
  assert.equal(isDiagnosticRestartReady(ready, Number.NaN), false);
  assert.equal(isDiagnosticRestartReady(ready, 21), false);
  assert.equal(isDiagnosticRestartReady({ get statuses() { throw new Error('DO_NOT_RETAIN'); },
    statusOverflow: false }, 10), false);
});

test('captured generation and revision observation stays bounded and cannot replace the original outcome', async () => {
  for (const variant of ['invalid', 'throwing']) {
    const response = { installed: true, state: 'ready', source: 'captured-host',
      nativeGeneration: 'DO_NOT_RETAIN', sourceRevision: 'DO_NOT_RETAIN'.repeat(1000) };
    if (variant === 'throwing') Object.defineProperty(response, 'sourceRevision', {
      get() { throw new Error('DO_NOT_RETAIN'); },
    });
    const promise = Promise.resolve(response);
    const api = { runtimeProviderManagement: { loadModels() {}, loadProviderDirectory() {} },
      openCodeRuntime: { getStatus: () => promise } }, host = {};
    observeCatalogBridge(api, host); const observed = host.__packagedCatalogObservation; observed.active = true;
    assert.equal(api.openCodeRuntime.getStatus(), promise); assert.equal(await promise, response);
    await Promise.resolve();
    assert.equal(isDiagnosticRestartReady(observed, 0), false);
    if (variant === 'invalid') {
      assert.equal(observed.statuses[0].status.nativeGeneration, null);
      assert.equal(observed.statuses[0].status.sourceRevision, null);
    } else assert.equal(observed.statusOverflow, true);
    assert.equal(JSON.stringify(observed).includes('DO_NOT_RETAIN'), false);
  }
});

async function mockCatalogJourney(root, scenario, { initial = null, pendingRefresh = false } = {}) {
  const state = { active: true, overflow: false, records: initial?.records ?? [] };
  let calls = initial?.calls ?? [], clicks = 0, bodyReads = 0, probe = false, fresh;
  const save = () => writeFile(path.join(root, 'calls.ndjson'), calls.map((event) => JSON.stringify(event)).join('\n') + '\n');
  await save();
  const observe = async (expression) => runInNewContext(expression,
    { globalThis: { __packagedCatalogObservation: state } });
  const send = async (method, input) => {
    if (method === 'Page.captureScreenshot') return { data: '' };
    if (method === 'Input.dispatchMouseEvent' && input.type === 'mouseReleased') {
      clicks++;
      fresh = refreshTimeline({ scenario, base: Date.now(), group: 2 });
      fresh.calls = fresh.calls.map((event) => ({ ...event, requestId: event.requestId + 1000 }));
      calls.push(...(pendingRefresh ? fresh.calls.slice(0, -1) : fresh.calls));
      state.records = structuredClone(fresh.records);
      if (pendingRefresh) delete state.records.at(-1).completedAt;
      await save();
    }
    return {};
  };
  const evaluate = async (expression) => {
    if (expression.startsWith('(() => { const b')) return { x: 1, y: 1 };
    if (expression === 'document.body.innerText') {
      bodyReads++;
      if (pendingRefresh && bodyReads === 1) {
        calls.push(fresh.calls.at(-1));
        state.records = structuredClone(fresh.records);
        await save();
      }
      return 'Fixture opencode model';
    }
    if (expression === 'navigator.clipboard.readText()') return '';
    if (expression.includes('opencode-catalog-error')) return '';
    if (expression.startsWith('window.__catalogProbe =')) { probe = true; return; }
    if (expression === 'window.__catalogProbe') return { done: probe, value: { schemaVersion: 1, runtimeId: 'opencode' } };
    throw new Error(`Unexpected expression: ${expression}`);
  };
  return { observe, send, evaluate, state, get clicks() { return clicks; }, get bodyReads() { return bodyReads; },
    async finishOriginal(event) { calls.push(event); await save(); } };
}

test('ready drains outstanding native requests before one actual UI recovery action', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'opencode-ready-catalog-test-'));
  try {
    const initial = refreshTimeline();
    const end = initial.calls.pop();
    const journey = await mockCatalogJourney(root, 'ready', { initial });
    let completed = false;
    const waiting = waitForReadyCatalog({ root, started: 100, ...journey }).then(() => { completed = true; });
    await pause(50);
    assert.equal(completed, false);
    assert.equal(journey.clicks, 0, 'Do not start recovery while the previous request remains outstanding');
    await journey.finishOriginal(end);
    await waiting;
    assert.equal(journey.clicks, 1);
    const records = JSON.parse(await readFile(path.join(root, 'ready-ui-completions.json'), 'utf8'));
    const calls = JSON.parse(await readFile(path.join(root, 'ready-native.json'), 'utf8'));
    assert(catalogRefreshEvidence(records, calls));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('actual verifier waits for its measured UI models and native request to complete despite visible old models', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'opencode-catalog-readiness-test-'));
  try {
    const journey = await mockCatalogJourney(root, 'catalog-retry', { pendingRefresh: true });
    await verifyCatalog({ root, scenario: 'catalog-retry', ...journey });
    assert.equal(journey.clicks, 1);
    assert.equal(journey.bodyReads, 2, 'Visible stale models cannot finish an outstanding UI/native request');
    assert.equal(journey.state.active, false, 'Independent IPC corroboration is not UI completion proof');
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('pending artifacts tolerate absence, preserve content and surface other read errors', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'opencode-artifact-test-'));
  try {
    const file = path.join(root, 'calls.ndjson');
    assert.equal(await readPendingArtifact(file), '');
    await writeFile(file, '{"event":"start"}\n');
    assert.equal(await readPendingArtifact(file), '{"event":"start"}\n');
    await assert.rejects(readPendingArtifact(root), { code: 'EISDIR' });
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('report lookup waits for the queued log line and fails closed when it never lands', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'opencode-artifact-test-'));
  try {
    const file = path.join(root, 'app-errors.ndjson');
    await writeFile(file, '{"message":"other"}\n');
    setTimeout(() => void writeFile(file, '{"message":"report oc-late"}\n', { flag: 'a' }), 30);
    assert.match(await readPendingArtifactContaining(file, 'oc-late', { attempts: 40, pauseMs: 10 }), /oc-late/u);
    await assert.rejects(readPendingArtifactContaining(file, 'oc-missing', { attempts: 3, pauseMs: 1 }),
      /Persistent log never recorded oc-missing/u);
  } finally { await rm(root, { recursive: true, force: true }); }
});

const v2Disclaimer =
  'capabilities_pending: V2 catalog reads do not qualify authentication, team launch or one-shot execution.';
const nativePath = 'C:\\TEST-packaged\\user-data\\runtimes\\opencode\\bin\\opencode.exe';
const knownModels = ['opencode/known-one', 'opencode/known-two'];

function v2ReadEvidence() {
  const status = {
    providerId: 'opencode', supported: true, statusCheckOutcome: 'model_only',
    verificationState: 'unknown', authenticated: false,
    capabilities: { teamLaunch: false, oneShot: false },
    statusMessage: 'OpenCode V2 catalog available; capabilities_pending',
    models: [...knownModels],
    externalRuntimeDiagnostics: [{ id: 'cli-bin', detected: true, detailMessage: nativePath }],
    modelCatalog: {
      schemaVersion: 1, providerId: 'opencode', source: 'app-server', status: 'stale',
      models: knownModels.map((id) => ({ id })),
      diagnostics: { configReadState: 'ready', appServerState: 'healthy',
        code: 'capabilities_pending', message: 'capabilities_pending' },
    },
  };
  return [
    { installed: true, state: 'ready', source: 'app-managed', version: '2.1.4', binaryPath: nativePath },
    { source: 'app-managed', version: '2.1.4', path: nativePath, sha256: 'a'.repeat(64) },
    { schemaVersion: 1, version: '2.1.4', binaryPath: nativePath,
      platformPackage: '@opencode/cli-windows-x64', integrity: 'sha512-VEVTVA==' },
    [structuredClone(status), structuredClone(status)],
  ];
}

function v2Directory(summary = true) {
  return {
    schemaVersion: 1, runtimeId: 'opencode',
    directory: {
      runtimeId: 'opencode', diagnostics: [summary ? 'capabilities_pending' : v2Disclaimer],
      entries: [{ providerId: 'opencode', state: 'available',
        modelCount: summary ? null : 2, sources: ['seed', 'inventory'],
        metadata: { hasKnownModels: !summary } }],
      cursor: null, nextCursor: null, totalCount: 1, returnedCount: 1,
    },
  };
}

function catalogRecord(method, response, input = {}) {
  return {
    method, response, startedAt: 1, completedAt: 2,
    input: { runtimeId: 'opencode', projectPath: null, refresh: true, cursor: null,
      ...(method === 'loadProviderDirectory' ? { summary: true, filter: 'all' }
        : { providerId: 'opencode', requestGroupId: 'dashboard-connected-catalog:1:opencode' }),
      ...input },
  };
}

test('V2 catalog disclaimers require managed identity and both successful native read-only statuses', () => {
  const evidence = v2ReadEvidence();
  const expectation = qualifyCatalogReadExpectation(...evidence);
  assert.equal(expectation.kind, 'v2-catalog-only');
  assert.equal(expectation.nativeVersion, '2.1.4');
  assert.deepEqual(expectation.modelIds, knownModels);
  assert.equal(expectation.authenticationProven, false);
  assert.equal(expectation.launchReadinessProven, false);
  // A stale project-status projection is not a fresh-model qualification.
  assert.equal(evidence[3][0].modelCatalog.status, 'stale');
  for (const invalidate of [
    (e) => { e[0].source = 'path'; },
    (e) => { e[1].sha256 = 'not-a-digest'; },
    (e) => { e[2].binaryPath = 'C:\\foreign\\opencode.exe'; },
    (e) => { e[2].version = '2.1.3'; },
    (e) => { e[3].pop(); },
    (e) => { e[3][0].modelCatalog.diagnostics.appServerState = 'degraded'; },
    (e) => { e[3][1].modelCatalog.diagnostics.configReadState = 'failed'; },
    (e) => { e[3][1].statusCheckOutcome = 'transient_error'; },
    (e) => { e[3][1].capabilities.teamLaunch = true; },
    (e) => { e[3][1].externalRuntimeDiagnostics[0].detailMessage = 'C:\\foreign\\opencode.exe'; },
    (e) => { e[3][1].models = []; e[3][1].modelCatalog.models = []; },
    (e) => { e[3][1].modelCatalog.models.pop(); },
  ]) {
    const invalid = structuredClone(evidence);
    invalidate(invalid);
    assert.throws(() => qualifyCatalogReadExpectation(...invalid));
  }
  // Cold restart: the captured Host selection carries no binary path of its own.
  const captured = structuredClone(evidence);
  captured[0] = { installed: true, state: 'ready', source: 'captured-host', version: '2.1.4',
    sourceRevision: 'b'.repeat(64) };
  assert.equal(qualifyCatalogReadExpectation(...captured).nativePath, nativePath);
  for (const invalidate of [
    (e) => { delete e[0].sourceRevision; },
    (e) => { e[0].binaryPath = 'C:\\foreign\\opencode.exe'; },
    (e) => { e[1].source = 'captured-host'; },
    (e) => { e[3][0].externalRuntimeDiagnostics[0].detailMessage = 'C:\\foreign\\opencode.exe'; },
  ]) {
    const invalid = structuredClone(captured);
    invalidate(invalid);
    assert.throws(() => qualifyCatalogReadExpectation(...invalid));
  }
  for (const version of ['1.19.4', '2.1.4-beta.1', '3.0.0']) {
    const unqualified = structuredClone(evidence);
    unqualified[0].version = version;
    assert.equal(qualifyCatalogReadExpectation(...unqualified), undefined);
  }
});

test('verified V2 summary settles immediately but V1, missing proof and additional diagnostics stay strict', async () => {
  const expectation = qualifyCatalogReadExpectation(...v2ReadEvidence());
  const summary = v2Directory();
  let calls = 0;
  assert.equal(await waitForSettledDirectory(async () => { calls++; return summary; }, 1000,
    expectation), summary);
  assert.equal(calls, 1);
  assert.throws(() => assertSettledDirectoryPage(summary.directory), /Pending\/degraded/);
  for (const diagnostics of [[], ['capabilities_pending', 'capabilities_pending'],
    ['capabilities_pending', 'OpenCode inventory probe timed out after 60000ms'], [v2Disclaimer]]) {
    const response = structuredClone(summary);
    response.directory.diagnostics = diagnostics;
    await assert.rejects(waitForSettledDirectory(async () => response, 1000, expectation),
      /readiness failed/);
  }
  await assert.rejects(waitForSettledDirectory(async () => ({ ...summary, error: { message: 'failed' } }),
    1000, expectation), /readiness failed/);
});

test('V2 measured UI still requires its own fresh complete model pages and exact rendered inventory', async () => {
  const expectation = qualifyCatalogReadExpectation(...v2ReadEvidence());
  const modelPage = (modelId, cursor, nextCursor) => ({
    schemaVersion: 1, runtimeId: 'opencode', models: {
      runtimeId: 'opencode', providerId: 'opencode', catalogState: 'fresh',
      cursor, nextCursor, totalCount: 2, returnedCount: 1,
      models: [{ providerId: 'opencode', modelId }],
    },
  });
  const records = [
    catalogRecord('loadProviderDirectory', v2Directory()),
    catalogRecord('loadModels', modelPage(knownModels[0], null, 'next')),
    catalogRecord('loadModels', modelPage(knownModels[1], 'next', null), { cursor: 'next' }),
  ];
  const completed = { state: 'ready', models: [...knownModels] };
  assert.deepEqual((await qualifyUIRefresh(records, completed, expectation)).modelIds, knownModels);
  await assert.rejects(qualifyUIRefresh(records, completed), /Pending\/degraded/);
  for (const invalidate of [
    (r) => { r[1].response.models.catalogState = 'stale'; },
    (r) => { delete r[1].response.models.catalogState; },
    (r) => { r.pop(); },
    (r) => { r[2].input.cursor = 'foreign'; },
    (r) => { r[1].input.providerId = 'foreign'; },
    (r) => { r[1].error = 'transport failed'; },
    (r) => { r[0].response.directory.diagnostics.push('native failure'); },
  ]) {
    const invalid = structuredClone(records);
    invalidate(invalid);
    await assert.rejects(qualifyUIRefresh(invalid, completed, expectation));
  }
  await assert.rejects(qualifyUIRefresh(records, { ...completed, models: [knownModels[0]] },
    expectation), /Rendered UI/);
  await assert.rejects(qualifyUIRefresh(records, { ...completed, state: 'error' }, expectation));
});

test('V2 full directory disclaimer never qualifies seed-only or failed inventory', () => {
  const expectation = qualifyCatalogReadExpectation(...v2ReadEvidence());
  const full = v2Directory(false);
  const observation = { overflow: false, records: [catalogRecord('loadProviderDirectory', full,
    { summary: false })] };
  assert.doesNotThrow(() => assertSettledDirectoryPage(full.directory, expectation, false));
  assert.throws(() => assertSettledDirectoryPage(full.directory), /Pending\/degraded/);
  assert.equal(settingsRefreshSettled(observation, 1000, 500, expectation), true);
  assert.equal(settingsRefreshFailure(observation, expectation), null);
  for (const invalidate of [
    (d) => { d.entries = []; d.returnedCount = 0; d.totalCount = 0; },
    (d) => { d.entries[0].modelCount = null; d.entries[0].metadata.hasKnownModels = false; },
    (d) => { d.entries[0].sources = ['seed']; },
    (d) => { d.entries[0].sources = 'not-inventory'; },
    (d) => { d.entries[0].providerId = 'foreign'; },
    (d) => { d.diagnostics.push('V2 read status unavailable'); },
    (d) => { d.diagnostics = ['capabilities_pending']; },
  ]) {
    const invalid = structuredClone(observation);
    invalidate(invalid.records[0].response.directory);
    assert.throws(() => assertSettledDirectoryPage(invalid.records[0].response.directory,
      expectation, false), /Pending\/degraded/);
    assert.equal(settingsRefreshSettled(invalid, 1000, 500, expectation), false);
    assert.equal(settingsRefreshFailure(invalid, expectation)?.category, 'native-diagnostics');
  }
  const failed = structuredClone(observation);
  failed.records[0].response.error = { message: 'native error' };
  assert.equal(settingsRefreshSettled(failed, 1000, 500, expectation), false);
  assert.equal(settingsRefreshFailure(failed, expectation)?.category, 'runtime-error');
});

test('V2 full settings accepts native provider provenance but rejects seed/config-only or failed reads', () => {
  const expectation = qualifyCatalogReadExpectation(...v2ReadEvidence());
  assert.equal(expectation.authenticationProven, false);
  assert.equal(expectation.launchReadinessProven, false);
  const response = v2Directory(false);
  Object.assign(response.directory.entries[0], { sources: ['opencode-provider'],
    sourceLabel: 'OpenCode catalog', state: 'available' });
  const observation = { overflow: false, records: [catalogRecord('loadProviderDirectory', response,
    { summary: false })] };
  assert.doesNotThrow(() => assertSettledDirectoryPage(response.directory, expectation, false));
  assert.equal(settingsRefreshSettled(observation, 1000, 500, expectation), true);
  assert.equal(settingsRefreshFailure(observation, expectation), null);
  // The same disclaimer and native-looking source cannot qualify a missing/failed inventory.
  for (const invalidate of [
    (d) => { d.entries[0].sources = ['seed']; },
    (d) => { d.entries[0].sources = ['config-provider']; },
    (d) => { d.entries[0].sources = []; },
    (d) => { d.entries[0].sources = 'opencode-provider'; },
    (d) => { d.entries[0].modelCount = null; },
    (d) => { d.entries[0].modelCount = 0; },
    (d) => { d.entries[0].modelCount = 2.5; },
    (d) => { d.entries[0].metadata.hasKnownModels = false; },
    (d) => { d.entries[0].providerId = 'foreign'; },
    (d) => { d.diagnostics.push('V2 read status unavailable'); },
    (d) => { d.diagnostics.push('inventory probe timed out'); },
    (d) => { d.diagnostics = ['capabilities_pending']; },
  ]) {
    const invalid = structuredClone(observation);
    invalidate(invalid.records[0].response.directory);
    assert.throws(() => assertSettledDirectoryPage(invalid.records[0].response.directory,
      expectation, false), /Pending\/degraded/);
    assert.equal(settingsRefreshSettled(invalid, 1000, 500, expectation), false);
    assert.equal(settingsRefreshFailure(invalid, expectation)?.category, 'native-diagnostics');
  }
  const failed = structuredClone(observation);
  failed.records[0].response.error = { message: 'actual native failure' };
  assert.equal(settingsRefreshSettled(failed, 1000, 500, expectation), false);
  assert.equal(settingsRefreshFailure(failed, expectation)?.category, 'runtime-error');
  // An unverified/V1 caller cannot use this V2-only disclaimer allowance.
  assert.equal(settingsRefreshSettled(observation, 1000), false);
  assert.equal(settingsRefreshFailure(observation)?.category, 'native-diagnostics');
});

test('V2 settings requires the same native identity and an actually observed fallback model', () => {
  const expectation = qualifyCatalogReadExpectation(...v2ReadEvidence());
  const response = {
    schemaVersion: 1, runtimeId: 'opencode', view: {
      runtimeId: 'opencode', runtime: { state: 'needs-auth', version: '2.1.4', cliPath: nativePath },
      providers: [{ providerId: 'opencode' }],
      configuredModels: [],
      fallbackModel: knownModels[0],
      diagnostics: [v2Disclaimer],
    },
  };
  assert.deepEqual(qualifySettings(response, expectation), { state: 'needs-auth', providers: 1, models: 0 });
  assert.throws(() => qualifySettings(response), /Settings diagnostics/);
  for (const invalidate of [
    (r) => { r.view.runtime.state = 'degraded'; },
    (r) => { r.view.runtime.version = '2.1.3'; },
    (r) => { r.view.runtime.cliPath = 'C:\\foreign\\opencode.exe'; },
    (r) => { delete r.view.fallbackModel; },
    (r) => { r.view.fallbackModel = null; },
    (r) => { r.view.fallbackModel = 'opencode/unobserved'; },
    (r) => {
      delete r.view.fallbackModel;
      r.view.configuredModels = [{ providerId: 'opencode', modelId: knownModels[0] }];
    },
    (r) => { r.view.providers = null; },
    (r) => { r.view.configuredModels = null; },
    (r) => { r.view.diagnostics.push('V2 read status unavailable'); },
    (r) => { r.error = { message: 'native failure' }; },
  ]) {
    const invalid = structuredClone(response);
    invalidate(invalid);
    assert.throws(() => qualifySettings(invalid, expectation));
  }
});

test('Settings refresh waits for a remounted control before exactly one mouse sequence', async () => {
  const points = [null, null, { x: 31, y: 42 }];
  const sent = []; let clock = 0;
  await clickControl(async () => points.shift(), async (_method, event) => sent.push(event), 'control', async readPoint => {
    const result = await waitForPackagedRefreshPreparation(async () => {
      const point = await readPoint();
      return { point, requestsSettled: true, catalog: { state: 'ready' }, control: { present: Boolean(point), connected: Boolean(point), rendered: Boolean(point), disabled: !point } };
    }, { phase: 'settings', now: () => clock, pause: async ms => { clock += ms; } });
    assert(result.ready); return result.point;
  });
  assert.equal(clock, 500);
  assert.deepEqual(sent.map(event => event.type), ['mousePressed', 'mouseReleased']);
  assert(sent.every(event => event.x === 31 && event.y === 42));
});


test('E2E provider navigation performs a real click only once', async () => {
  let entered = false;
  const sent = [];
  const evaluate = async (expression) => {
    if (expression.startsWith('(() => { const b')) return { x: 20, y: 30 };
    if (expression.includes('provider-settings-page')) return entered;
    if (expression.includes('dashboard-manage-providers')) return true;
    if (expression.includes('runtime-manage-opencode')) return false;
    throw new Error(`Unexpected navigation probe: ${expression}`);
  };
  const send = async (method, event) => {
    sent.push([method, event.type]);
    if (event.type === 'mouseReleased') entered = true;
  };
  await enterProviderSettings(evaluate, send);
  await enterProviderSettings(evaluate, send);
  assert.deepEqual(sent, [
    ['Input.dispatchMouseEvent', 'mousePressed'],
    ['Input.dispatchMouseEvent', 'mouseReleased'],
  ]);
});

test('failed count observations retain finite evidence without private child output', () => {
  const secret = 'DO_NOT_COPY_THIS_SECRET';
  const coldPrefix = 'TEST_COLD_DASHBOARD_FAILURE ';
  for (const result of ['count_unavailable', 'settings_opened_before_dashboard_proof']) {
    const cold = { result, private: secret, managementOutcomes: { status: 'observed',
      records: [{ operation: 'catalog', stage: 'outcome', code: 'held',
        reason: 'source-changed', private: secret }] } };
    const marker = projectCountsFailure('real-connected',
      secret + '\n' + coldPrefix + JSON.stringify(cold) + '\n' + secret);
    assert.equal(typeof marker, 'string');
    const value = JSON.parse(marker.slice(coldPrefix.length));
    assert.equal(value.result, result);
    assert.equal(value.managementObservationScope, 'retained-profile-history');
    assert.deepEqual(value.managementOutcomes, { status: 'observed', records: [
      { operation: 'catalog', stage: 'outcome', code: 'held', reason: 'source-changed' },
    ] });
    assert.equal(value.atomicWithFailure, false);
    assert.equal(value.establishesCauseOrEffects, false);
    assert(!marker.includes(secret));
  }
  const connectedPrefix = 'TEST_CONNECTED_COUNT_FAILURE ';
  const connected = { diagnosticOnly: true, catalogComplete: true,
    beforeFilteredCountObserved: true, transitionObserved: false, beforeAt: 2, transitionAfterAt: null,
    pageCompletions: [{ startedAt: 1, completedAt: 5, returnedCount: 100, private: secret }],
    connectedCompletionCount: 2, connectedCompletions: [
      { startedAt: 1, completedAt: 8, totalCount: 4, returnedCount: 4, private: secret },
    ], private: secret };
  const marker = projectCountsFailure('connected-summary', connectedPrefix + JSON.stringify(connected));
  const value = JSON.parse(marker.slice(connectedPrefix.length));
  assert.equal(value.transitionObserved, false);
  assert.equal(value.connectedCompletionCount, 2);
  assert.equal(value.pageCompletions[0].completedAt, 5);
  assert.equal(value.connectedCompletions[0].completedAt, 8);
  assert.equal(value.beforeAt, 2); assert.equal(value.transitionAfterAt, null);
  assert(!marker.includes(secret));
  assert(Buffer.byteLength(marker + '\n', 'utf8') <= 4096);
});

test('failed count observations reject ambiguity, malformed records and bounded transport overflow', () => {
  const prefix = 'TEST_COLD_DASHBOARD_FAILURE ';
  const cold = { result: 'count_unavailable', managementOutcomes: { status: 'unavailable', records: [] } };
  const line = prefix + JSON.stringify(cold);
  const hostile = { toString() { throw new Error('must not coerce'); } };
  for (const stderr of [undefined, null, hostile, '', prefix + '{', line + '\n' + line,
    line.padEnd(4096), line + '\n' + 'x'.repeat(65536), 'я'.repeat(32768) + '\n' + line])
    assert.equal(projectCountsFailure('real-connected', stderr), null);
  assert.equal(projectCountsFailure('PRIVATE', line), null);
  assert.equal(projectCountsFailure('connected-summary', line), null);
  assert(projectCountsFailure('real-connected', line.padEnd(4095)));
  const row = { operation: 'catalog', stage: 'outcome', code: 'held', reason: 'source-changed' };
  for (const bad of [
    { ...cold, result: 'PRIVATE' },
    { ...cold, managementOutcomes: { status: 'PRIVATE', records: [] } },
    { ...cold, managementOutcomes: { status: 'observed', records: [{ ...row, reason: 'PRIVATE' }] } },
    { ...cold, managementOutcomes: { status: 'observed', records: Array(17).fill(row) } },
  ]) assert.equal(projectCountsFailure('real-connected', prefix + JSON.stringify(bad)), null);
  const connectedPrefix = 'TEST_CONNECTED_COUNT_FAILURE ';
  const page = { startedAt: 1, completedAt: 2, returnedCount: 1 };
  const connected = { diagnosticOnly: true, catalogComplete: true,
    beforeFilteredCountObserved: false, transitionObserved: false, beforeAt: null, transitionAfterAt: null,
    pageCompletions: [page], connectedCompletionCount: 1,
    connectedCompletions: [{ ...page, totalCount: 1 }] };
  for (const bad of [
    { ...connected, catalogComplete: 'PRIVATE' },
    { ...connected, beforeAt: -1 },
    { ...connected, transitionAfterAt: Number.MAX_SAFE_INTEGER + 1 },
    { ...connected, pageCompletions: Array(3).fill(page) },
    { ...connected, pageCompletions: [{ ...page, completedAt: 0 }] },
    { ...connected, connectedCompletionCount: 0 },
    { ...connected, connectedCompletions: Array(9).fill({ ...page, totalCount: 1 }) },
    { ...connected, connectedCompletions: [{ ...page, totalCount: 1.5 }] },
  ]) assert.equal(projectCountsFailure('connected-summary', connectedPrefix + JSON.stringify(bad)), null);
});
