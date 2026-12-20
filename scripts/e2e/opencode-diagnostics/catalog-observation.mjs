import assert from 'node:assert/strict';
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Failure-only DOM/clipboard read; no action, provider call or opaque value is retained. */
export async function readVersionCopyFailure(document, navigator, { point, previousClipboard, scenario }) {
  try {
    const alert = document.querySelector('[data-testid="opencode-version-diagnostics"]');
    const button = alert?.querySelector('button'), label = button?.innerText?.slice(0, 64) ?? '';
    const box = button?.getBoundingClientRect();
    const geometry = Boolean(box && [box.x, box.y, box.width, box.height].every(Number.isFinite) &&
      box.width > 0 && box.height > 0);
    const originalPoint = point && [point.x, point.y].every(Number.isFinite);
    const hit = originalPoint ? document.elementFromPoint(point.x, point.y) : null;
    const fallback = alert?.querySelector('[role="status"]');
    let clipboard, clipboardRead = 'unavailable';
    if (typeof navigator.clipboard?.readText === 'function') {
      try {
        const value = await navigator.clipboard.readText();
        clipboardRead = typeof value !== 'string' ? 'nontext' : value.length > 16384 ? 'oversized' : 'fulfilled';
        if (clipboardRead === 'fulfilled') clipboard = value;
      } catch { clipboardRead = 'rejected'; }
    }
    return {
      available: true,
      alertVisible: Boolean(alert?.isConnected && alert.getClientRects().length),
      versionProbeVisible: Boolean(alert?.innerText?.slice(0, 16384).includes('version_probe')),
      buttonPresent: Boolean(button), buttonConnected: button?.isConnected === true,
      buttonDisabled: button ? button.disabled === true : null,
      copyLabel: !button ? 'absent' : label.includes('Copied') ? 'copied' : label.includes('Copy') ? 'copy' : 'other',
      copyFallbackVisible: Boolean(fallback?.getClientRects().length),
      currentGeometry: geometry,
      originalPointHitsCurrentButton: Boolean(originalPoint && button && (hit === button || button.contains(hit))),
      originalPointMatchesCurrentCenter: Boolean(originalPoint && geometry &&
        point.x === box.x + box.width / 2 && point.y === box.y + box.height / 2),
      clipboardRead,
      clipboardChanged: clipboard === undefined || typeof previousClipboard !== 'string' ? null : clipboard !== previousClipboard,
      clipboardVersionProbe: clipboard === undefined ? null : clipboard.includes('version_probe'),
      clipboardReportId: clipboard === undefined ? null : /reportId: oc-[a-f0-9]{32}/.test(clipboard),
      clipboardExpectedFailure: clipboard === undefined ? null :
        clipboard.includes(scenario === 'version-timeout' ? 'timedOut: true' : 'Exit code: 9'),
      clipboardContainsFixtureSecret: clipboard === undefined ? null : clipboard.includes('DO_NOT_COPY_THIS_SECRET'),
    };
  } catch { return { available: false }; }
}

// Test-only observation at the public preload bridge boundary, before contextBridge
// freezes it. The original call, promise, response and rejection are untouched.
// Only armed catalog calls and closed public version-status/invalidation fields are kept.
export function observeCatalogBridge(api, host) {
  const observation = (host.__packagedCatalogObservation = {
    active: false,
    records: [],
    overflow: false,
    statuses: [],
    invalidations: [],
    statusOverflow: false,
  });
  for (const method of ['loadProviderDirectory', 'loadModels']) {
    const original = api.runtimeProviderManagement[method];
    api.runtimeProviderManagement[method] = function (...args) {
      // Capture before IPC dispatch so a fast native request cannot predate its UI call.
      const startedAt = Date.now();
      const promise = Reflect.apply(original, this, args);
      try {
        if (observation.active) {
          if (observation.records.length >= 500) observation.overflow = true;
          else {
            const record = {
              method,
              input: JSON.parse(JSON.stringify(args[0])),
              startedAt,
            };
            observation.records.push(record);
            // Observe settlement on a side branch, returning the identical promise.
            promise
              .then(
                (response) => {
                  record.response = JSON.parse(JSON.stringify(response));
                  record.completedAt = Date.now();
                },
                (error) => {
                  record.error = String(error);
                  record.completedAt = Date.now();
                }
              )
              .catch(() => {
                observation.overflow = true;
              });
          }
        }
      } catch {
        observation.overflow = true;
      }
      return promise;
    };
  }
  for (const method of ['getStatus', 'invalidateStatus']) {
    const original = api.openCodeRuntime?.[method];
    if (typeof original !== 'function') continue;
    api.openCodeRuntime[method] = function (...args) {
      const startedAt = Date.now(), promise = Reflect.apply(original, this, args);
      try {
        if (observation.active) {
          const records = method === 'getStatus' ? observation.statuses : observation.invalidations;
          if (records.length >= 128) observation.statusOverflow = true;
          else {
            const record = { startedAt, global: args.length === 0 };
            records.push(record);
            promise.then(status => {
              // Closed scalars only: no credential, configuration, diagnostic text or private object.
              if (method === 'getStatus') record.status = {
                installed: status?.installed === true,
                state: ['ready', 'failed', 'checking', 'idle'].includes(status?.state) ? status.state : null,
                source: ['override', 'app-managed', 'captured-host', 'path', 'missing'].includes(status?.source)
                  ? status.source : null,
                nativeGeneration: ['v1', 'v2'].includes(status?.nativeGeneration) ? status.nativeGeneration : null,
                sourceRevision: typeof status?.sourceRevision === 'string' && /^[a-f0-9]{64}$/.test(status.sourceRevision)
                  ? status.sourceRevision : null,
                version: typeof status?.version === 'string' && status.version.length <= 64 ? status.version : null,
                binaryPath: typeof status?.binaryPath === 'string' && status.binaryPath.length <= 8192 ? status.binaryPath : null,
                restartRequired: status?.error === 'OpenCode is installed locally. Restart the app to make it available for teams.',
                diagnosticsPresent: status?.diagnostics != null,
                versionReportId: status?.diagnostics?.stage === 'version_probe' &&
                  typeof status.diagnostics.reportId === 'string' && /^oc-[a-f0-9]{32}$/.test(status.diagnostics.reportId)
                  ? status.diagnostics.reportId : null,
              };
              record.completedAt = Date.now();
            }, () => { record.rejected = true; record.completedAt = Date.now(); })
              .catch(() => { observation.statusOverflow = true; });
          }
        }
      } catch { observation.statusOverflow = true; }
      return promise;
    };
  }
}

/** The original Refresh's report identity; its committed alert must be observed separately. */
export function completedVersionDiagnosticReportId(observation, started) {
  const time = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;
  try {
    if (!time(started) || observation?.statusOverflow !== false ||
        !Array.isArray(observation.statuses) || observation.statuses.length > 128 ||
        !Array.isArray(observation.invalidations) || observation.invalidations.length > 128) return null;
    if ([...observation.statuses, ...observation.invalidations]
      .some(row => !row || typeof row.global !== 'boolean')) return null;
    const settled = row => row && time(row.startedAt) && time(row.completedAt) &&
      row.completedAt >= row.startedAt && (row.rejected === undefined || row.rejected === false);
    const invalidation = observation.invalidations.filter(row => row.global).at(-1);
    const status = observation.statuses.filter(row => row.global).at(-1);
    if (!settled(invalidation) || invalidation.startedAt < started ||
        !settled(status) || status.startedAt < invalidation.completedAt ||
        status.status?.state !== 'failed' || status.status.diagnosticsPresent !== true ||
        typeof status.status.versionReportId !== 'string' ||
        !/^oc-[a-f0-9]{32}$/.test(status.status.versionReportId)) return null;
    return status.status.versionReportId;
  } catch { return null; }
}

export function bridgeObservationLocation(source) {
  const matches = [
    ...source.matchAll(/[\w$.]+\.exposeInMainWorld\(\s*['"]electronAPI['"]\s*,\s*([\w$]+)\s*\)/g),
  ];
  assert.equal(matches.length, 1, 'Expected one public electronAPI preload exposure');
  const match = matches[0];
  const prefix = source.slice(0, match.index);
  return {
    lineNumber: prefix.split('\n').length - 1,
    columnNumber: prefix.length - prefix.lastIndexOf('\n') - 1,
    condition: `((${observeCatalogBridge.toString()})(${match[1]},globalThis),false)`,
  };
}

// Install only in the selected packaged preload; reload is required to observe the
// bridge before it is frozen. No source file or packaged artifact is rewritten.
export async function waitForPackagedPreload(preloadScripts, timeoutMs = 5000) {
  const deadline = performance.now() + timeoutMs;
  while (!preloadScripts.length && performance.now() < deadline) await pause(50);
  assert.equal(
    preloadScripts.length,
    1,
    `Expected one packaged preload script, found ${preloadScripts.length}`
  );
  return preloadScripts[0];
}

export function matchesPackagedPreload(source, expected) {
  if (!expected || typeof source !== 'string' || source.length > expected.length + 2048)
    return false;
  const offset = source.indexOf(expected);
  return offset >= 0 && source.indexOf(expected, offset + expected.length) === -1;
}

export async function installObservedCatalogBridge(send, preloadScripts, expected, { reuse = false } = {}) {
  assert(expected.length > 0 && expected.length < 8 * 1024 * 1024, 'Invalid packaged preload size');
  await send('Debugger.enable');
  let breakpointId;
  try {
    await pause(500);
    const matches = [];
    assert(preloadScripts.length <= 30, 'Too many preload candidates');
    for (const candidate of [...preloadScripts]) {
      const { scriptSource } = await send('Debugger.getScriptSource', {
        scriptId: candidate.scriptId,
      });
      if (matchesPackagedPreload(scriptSource, expected))
        matches.push({ ...candidate, scriptSource });
    }
    assert.equal(matches.length, 1, 'Expected one script containing the exact packaged preload');
    const script = matches[0];
    const { scriptSource } = script;
    assert(
      typeof script.hash === 'string' && script.hash.length > 0,
      'Preload script hash unavailable'
    );
    if (reuse) {
      const previous = await send('Runtime.evaluate', {
        contextId: script.executionContextId,
        expression: 'Boolean(globalThis.__packagedCatalogObservation)',
        returnByValue: true,
      });
      if (!previous.exceptionDetails && previous.result?.value === true)
        return observationReader(send, script.executionContextId);
    }
    const location = bridgeObservationLocation(scriptSource);
    ({ breakpointId } = await send('Debugger.setBreakpointByUrl', {
      scriptHash: script.hash,
      ...location,
    }));
    const oldCount = preloadScripts.length;
    await send('Page.reload');
    for (let i = 0; i < 120; i++) {
      const current = preloadScripts
        .slice(oldCount)
        .find((candidate) => candidate.hash === script.hash);
      if (current) {
        const result = await send('Runtime.evaluate', {
          contextId: current.executionContextId,
          expression: 'Boolean(globalThis.__packagedCatalogObservation)',
          returnByValue: true,
        });
        if (result.result?.value === true) {
          return observationReader(send, current.executionContextId);
        }
      }
      await pause(250);
    }
    throw new Error('Packaged preload completion observer did not install');
  } finally {
    if (breakpointId) await send('Debugger.removeBreakpoint', { breakpointId });
    await send('Debugger.disable');
  }
}

function observationReader(send, contextId) {
  return async (expression) => {
    const value = await send('Runtime.evaluate', { contextId, expression, returnByValue: true });
    assert(!value.exceptionDetails, 'Preload observation unavailable');
    return value.result?.value;
  };
}
