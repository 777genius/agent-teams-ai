import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { sameIdentity } from './platform.mjs';

export async function readPendingArtifact(file) {
  try {
    return await readFile(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return '';
    throw error;
  }
}

/**
 * Main appends app-errors.ndjson through an asynchronous queue, so an IPC answer can arrive before
 * its own report line is on disk. Wait a bounded time for that exact text; never accept absence.
 */
export async function readPendingArtifactContaining(file, text, { attempts = 40, pauseMs = 250 } = {}) {
  let content = '';
  for (let attempt = 0; attempt < attempts; attempt++) {
    content = await readPendingArtifact(file);
    if (content.includes(text)) return content;
    if (attempt + 1 < attempts) await new Promise((resolve) => setTimeout(resolve, pauseMs));
  }
  assert.fail(`Persistent log never recorded ${text}`);
}

export const catalogScenarios = [
  'delayed8s',
  'directory-error',
  'models-four-errors',
  'partial-success',
  'catalog-retry',
  'connected-summary',
  'catalog-timeout',
];
const sources = ['opencode', 'anthropic', 'google', 'openrouter'];
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The ready fixture has three external connections; OpenCode itself is not counted. */
export async function hasReadyCatalogConnection(evaluate) {
  const view = await evaluate(`(() => {
    const page = document.querySelector('[data-testid="provider-settings-page"]');
    const count = page?.querySelector('[data-testid="dashboard-opencode-provider-count"]');
    if (!page?.getClientRects().length || !count?.getClientRects().length) return null;
    return {
      text: count.textContent?.trim() ?? '',
      pending: Boolean(count.querySelector('[role="status"]')),
    };
  })()`);
  if (view?.pending !== false || typeof view.text !== 'string') return false;
  // The current component adds a status child while checking and a second
  // separator before unknown/stale evidence. Neither is a settled count.
  const match = view.text.match(/^OpenCode\s*·\s*[^0-9·]*([0-9]+)[^0-9·]*$/u);
  return match?.[1] === String(sources.filter((source) => source !== 'opencode').length);
}

// Native V1 exposes all-provider snapshots, not HTTP source/filter/page selectors.
// Pair only the original service incarnation and request, never a reused numeric PID.
export function nativeCatalogRequests(calls) {
  const requests = new Map();
  for (const event of calls) {
    if (!['native-request', 'native-response', 'native-aborted'].includes(event.event)) continue;
    assert(typeof event.serviceId === 'string' && event.serviceId.length > 0);
    assert(Number.isSafeInteger(event.requestId) && event.requestId > 0);
    assert(Number.isSafeInteger(event.pid) && event.pid > 0 && Number.isFinite(event.at));
    assert.equal(event.method, 'GET');
    assert(['/provider', '/config/providers', '/provider/auth', '/config'].includes(event.path));
    const key = `${event.serviceId}:${event.requestId}`;
    if (event.event === 'native-request') {
      assert(!requests.has(key), 'Duplicate native request identity');
      requests.set(key, { start: event });
    } else {
      const request = requests.get(key);
      assert(request && !request.end, 'Native completion has no unique original request');
      for (const field of ['pid', 'scenario', 'method', 'path'])
        assert.equal(event[field], request.start[field], 'Native completion changed its context');
      assert(event.at >= request.start.at, 'Native completion predates its request');
      request.end = event;
    }
  }
  return [...requests.values()];
}

function selectScenarioCalls(calls, scenario, started) {
  const selected = new Set(nativeCatalogRequests(calls).filter((request) =>
    request.start.scenario === scenario && request.start.at >= started)
    .map((request) => `${request.start.serviceId}:${request.start.requestId}`));
  return calls.filter((event) => event.scenario === scenario && event.at >= started &&
    (!['native-request', 'native-response', 'native-aborted'].includes(event.event) ||
      selected.has(`${event.serviceId}:${event.requestId}`)));
}

const observationExpression = 'globalThis.__packagedCatalogObservation';
async function observation(observe) {
  assert.equal(typeof observe, 'function', 'Actual UI completion observation is required');
  const value = await observe(observationExpression);
  assert(value && !value.overflow && Array.isArray(value.records), 'UI completion observation failed');
  return value;
}
async function fixtureCalls(root) {
  return (await readPendingArtifact(path.join(root, 'calls.ndjson')))
    .trim().split('\n').filter(Boolean).map(JSON.parse);
}
const settled = (record) => Number.isFinite(record.startedAt) &&
  Number.isFinite(record.completedAt) && record.completedAt >= record.startedAt;
const scoped = (record) => record.input?.runtimeId === 'opencode' &&
  record.input.projectPath == null && !record.error && settled(record);
function directoryPage(record) {
  const page = record.response?.directory;
  return scoped(record) && record.method === 'loadProviderDirectory' &&
    record.response?.schemaVersion === 1 && record.response.runtimeId === 'opencode' &&
    !record.response.error && page?.runtimeId === 'opencode' &&
    page.filter === record.input.filter && page.query == null &&
    page.cursor === (record.input.cursor ?? null) && page.limit === record.input.limit &&
    Number.isSafeInteger(page.totalCount) && page.totalCount >= 0 &&
    Array.isArray(page.entries) && page.returnedCount === page.entries.length &&
    Array.isArray(page.diagnostics) && page.diagnostics.length === 0 ? page : null;
}
function freshModels(record, source) {
  const page = record.response?.models;
  return scoped(record) && record.method === 'loadModels' && record.input.providerId === source &&
    record.response?.schemaVersion === 1 && record.response.runtimeId === 'opencode' &&
    !record.response.error && page?.runtimeId === 'opencode' && page.providerId === source &&
    page.catalogState === 'fresh' && page.cursor === null && page.nextCursor === null &&
    page.totalCount === 1 && page.returnedCount === 1 && Array.isArray(page.models) &&
    page.models.length === 1 && page.models[0].providerId === source &&
    page.models[0].modelId === `${source}/fixture-model` &&
    page.models[0].displayName === `Fixture ${source} model` &&
    Array.isArray(page.diagnostics) && page.diagnostics.length === 0;
}
function nativeSnapshot(record, requests, accept) {
  const own = requests.filter((request) => request.start.at >= record.startedAt &&
    request.end?.status === 200 && request.end.at <= record.completedAt);
  return own.some((candidate) => candidate.start.path === '/provider' && accept(candidate.end.value) &&
    ['/provider', '/config/providers', '/provider/auth', '/config'].every((endpoint) =>
      own.some((request) => request.start.path === endpoint &&
        request.start.serviceId === candidate.start.serviceId && request.start.pid === candidate.start.pid)));
}

/** Actual UI completions qualify their own fresh generation; later direct IPC does not. */
export function catalogRefreshEvidence(records, calls, { scenario = 'ready' } = {}) {
  const requests = nativeCatalogRequests(calls);
  if (!requests.length || requests.some((request) => !request.end || request.start.scenario !== scenario) ||
      !requests.some((request) => request.start.path === '/provider' && request.end.status === 200) ||
      !records.length || records.some((record) => !settled(record))) return null;
  const expected = scenario === 'connected-summary' ? [...sources, 'fixture-connected'] : sources;
  const modelReads = records.filter((record) => record.method === 'loadModels');
  const group = modelReads.at(-1)?.input?.requestGroupId?.match(/^(dashboard-connected-catalog:\d+):/u)?.[1];
  if (!group) return null;
  const models = modelReads.filter((record) => record.input.requestGroupId?.startsWith(group + ':'));
  if (models.length !== expected.length || expected.some((source) =>
    models.filter((record) => freshModels(record, source)).length !== 1)) return null;
  const firstModelAt = Math.min(...models.map((record) => record.startedAt));
  const all = records.filter((record) => record.input?.filter === 'all' &&
    record.input.summary === true && directoryPage(record) && record.completedAt <= firstModelAt);
  const last = all.filter((record) => record.response.directory.nextCursor === null).at(-1);
  if (!last) return null;
  const first = last.input.cursor == null ? last : all.filter((record) =>
    record.input.cursor == null && record.response.directory.nextCursor === last.input.cursor &&
    record.completedAt <= last.startedAt).at(-1);
  if (!first) return null;
  const directory = first === last ? [first] : [first, last];
  const entries = directory.flatMap((record) => record.response.directory.entries);
  const total = scenario === 'connected-summary' ? 105 : 4;
  const wanted = scenario === 'connected-summary' ? [
    ...Array.from({ length: 100 }, (_, index) => `fixture-available-${String(index).padStart(3, '0')}`),
    ...expected,
  ] : expected;
  if (entries.length !== total || directory.some((record) => record.response.directory.totalCount !== total) ||
      JSON.stringify(entries.map((entry) => entry.providerId)) !== JSON.stringify(wanted) ||
      entries.some((entry) => entry.state !== (expected.includes(entry.providerId) ? 'connected' : 'not-connected')))
    return null;
  if (directory.some((record) => !nativeSnapshot(record, requests, (value) =>
    JSON.stringify(value?.all?.map((entry) => entry.id)) === JSON.stringify(wanted) &&
    JSON.stringify(value.connected) === JSON.stringify(expected))) ||
    models.some((record) => !nativeSnapshot(record, requests, (value) => value?.all?.some((provider) =>
      provider.id === record.input.providerId && provider.models?.['fixture-model']?.name ===
      record.response.models.models[0].displayName)))) return null;
  return { directory, models, group };
}

/** Import only the already loaded dev module, preserving its actual ESM URL and query. */
export function connectedCountModuleUrl(tree) {
  const frame = tree?.frameTree;
  const page = new URL(frame?.frame?.url);
  assert(['http:', 'https:'].includes(page.protocol) &&
    ['localhost', '127.0.0.1', '[::1]'].includes(page.hostname), 'Expected the owned dev renderer');
  assert(Array.isArray(frame.resources), 'Renderer resources unavailable');
  const matches = frame.resources.filter((resource) => {
    if (resource.type !== 'Script' || typeof resource.url !== 'string' || resource.url.length > 8192)
      return false;
    try {
      return decodeURIComponent(new URL(resource.url).pathname)
        .endsWith('/src/features/runtime-provider-management/renderer/runtimeProviderDirectoryCache.ts');
    } catch { return false; }
  });
  assert.equal(matches.length, 1, 'Expected one already loaded provider directory cache module');
  const selected = new URL(matches[0].url);
  assert(selected.origin === page.origin && !selected.username && !selected.password && !selected.hash,
    'Provider directory cache module is outside the original renderer');
  return matches[0].url;
}

/** Fresh parsed ESM discovery; context retirement is observed on the existing CDP transport. */
export function createConnectedCountModuleObservation() {
  const contexts = new Map();
  let limited = false, collecting;
  const text = (value, cap) => typeof value === 'string' && value.length > 0 && value.length <= cap;
  const observe = ({ method, params = {} }) => {
    if (method === 'Runtime.executionContextsCleared') contexts.clear();
    if (method === 'Runtime.executionContextDestroyed') contexts.delete(params.executionContextId);
    if (method === 'Runtime.executionContextCreated') {
      const c = params.context;
      contexts.delete(c?.id);
      if (c?.auxData?.isDefault === true && c.auxData.type === 'default') {
        if (!Number.isSafeInteger(c.id) || c.id <= 0 || !text(c.uniqueId, 256) ||
            !text(c.origin, 8192) || !text(c.auxData.frameId, 256) || contexts.size >= 64) limited = true;
        else contexts.set(c.id, { id: c.id, uniqueId: c.uniqueId, origin: c.origin, frameId: c.auxData.frameId });
      }
    }
    if (method !== 'Debugger.scriptParsed' || !collecting ||
        params.executionContextId !== collecting.context.id || !text(params.url, 8192)) return;
    try {
      if (!decodeURIComponent(new URL(params.url).pathname)
        .endsWith('/src/features/runtime-provider-management/renderer/runtimeProviderDirectoryCache.ts')) return;
    } catch { return; }
    if (params.isModule !== true || params.hasSourceURL === true || !text(params.scriptId, 128) ||
        params.executionContextAuxData?.isDefault !== true || params.executionContextAuxData.type !== 'default' ||
        params.executionContextAuxData.frameId !== collecting.context.frameId ||
        (collecting.scripts.has(params.scriptId) && collecting.scripts.get(params.scriptId) !== params.url) ||
        (!collecting.scripts.has(params.scriptId) && collecting.scripts.size >= 2)) collecting.invalid = true;
    else collecting.scripts.set(params.scriptId, params.url);
  };
  return {
    observe,
    async capture(send) {
      assert(!collecting && !limited, 'Parsed module observation unavailable');
      const tree = await send('Page.getResourceTree'), frame = tree?.frameTree?.frame;
      assert(!collecting && !limited, 'Parsed module observation unavailable');
      assert(text(frame?.id, 256) && text(frame?.loaderId, 256), 'Original renderer frame unavailable');
      const page = new URL(frame.url);
      assert(['http:', 'https:'].includes(page.protocol) &&
        ['localhost', '127.0.0.1', '[::1]'].includes(page.hostname), 'Expected the owned dev renderer');
      const matches = [...contexts.values()].filter(c => c.frameId === frame.id && c.origin === page.origin);
      assert.equal(matches.length, 1, 'Expected one current root default execution context');
      const context = matches[0], sample = { context, scripts: new Map(), invalid: false };
      const current = () => assert(!limited && contexts.get(context.id) === context, 'Original renderer context retired');
      let failed = false;
      collecting = sample;
      try {
        await send('Debugger.enable');
        const after = (await send('Page.getResourceTree'))?.frameTree?.frame;
        current();
        assert(after?.id === frame.id && after.loaderId === frame.loaderId &&
          after.url === frame.url, 'Original parsed module observation changed');
      } catch (error) {
        failed = true;
        throw error;
      } finally {
        try { await send('Debugger.disable'); } catch (error) { if (!failed) throw error; }
        finally { collecting = undefined; }
      }
      current();
      assert(!sample.invalid, 'Original parsed module observation changed');
      // The existing selector receives only ESM records proven in the current root realm.
      const url = connectedCountModuleUrl({ frameTree: { frame, resources: [...sample.scripts.values()]
        .map(value => ({ type: 'Script', url: value })) } });
      return { url, async evaluate(expression) {
        current();
        const result = await send('Runtime.evaluate', { expression, uniqueContextId: context.uniqueId,
          returnByValue: true, awaitPromise: true, userGesture: true });
        current();
        if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
        return result.result?.value;
      } };
    },
  };
}

/** One synchronous projection after import; getters do not start reads or change cache state. */
export function readConnectedCountSnapshot(document, cache) {
  const pages = [...document.querySelectorAll('[data-testid="provider-settings-page"]')]
    .filter((page) => page.getClientRects().length);
  if (pages.length !== 1) return null;
  const labels = [...pages[0].querySelectorAll('[data-testid="dashboard-opencode-provider-count"]')]
    .filter((node) => node.getClientRects().length);
  if (labels.length !== 1) return null;
  const text = (value, maximum) => typeof value === 'string' && value.length <= maximum ? value : null;
  const label = text(labels[0].textContent?.trim(), 512);
  const directory = cache.getRuntimeProviderDirectoryCacheSnapshot(null);
  const evidence = cache.getRuntimeProviderConnectedCountEvidence(null);
  const readToken = cache.getRuntimeProviderDirectoryReadToken(null);
  if (label === null || !directory || !Array.isArray(directory.entries) || directory.entries.length > 256 ||
      typeof directory.authoritative !== 'boolean' || typeof evidence?.invalidated !== 'boolean' ||
      typeof readToken !== 'string' || !/^\d{1,20}:\d{1,20}$/u.test(readToken)) return null;
  const observed = evidence.observation;
  return {
    at: Date.now(), scope: null, label, pending: Boolean(labels[0].querySelector('[role="status"]')), readToken,
    directory: {
      authoritative: directory.authoritative, fetchedAt: text(directory.fetchedAt, 64),
      runtimeRevision: text(directory.runtimeRevision, 16384),
      entries: directory.entries.map((entry) => [text(entry.providerId, 256), text(entry.state, 64)]),
    },
    evidence: {
      invalidated: evidence.invalidated, checking: evidence.checking === true,
      observation: observed ? {
        connected: Number.isSafeInteger(observed.connected) ? observed.connected : null,
        source: ['summary-all', 'summary-connected'].includes(observed.source) ? observed.source : null,
        fetchedAt: text(observed.fetchedAt, 64), runtimeRevision: text(observed.runtimeRevision, 16384),
      } : null,
    },
  };
}

/** Retain the actual count publication immediately, even while the model catalog is pending. */
export function connectedCountPublication(records, transition) {
  if (!transition) return null;
  const first = records.find((record) => directoryPage(record) &&
    record.input.filter === 'all' && record.input.summary === true && record.input.cursor == null &&
    record.response.directory.nextCursor === '100' &&
    record.response.directory.fetchedAt === transition.before?.directory?.fetchedAt);
  if (!first) return null;
  const matches = records.filter((record) => directoryPage(record) &&
    record.input.filter === 'connected' && record.input.summary === true &&
    record.input.cursor == null && record.input.query == null && record.input.limit === 100 &&
    record.input.refresh === false && record.completedAt === transition.connectedCompletedAt);
  if (matches.length !== 1) return null;
  const connected = matches[0], { before, after } = transition;
  const page = connected?.response.directory;
  const partial = first.response.directory;
  const revision = before?.directory?.runtimeRevision;
  const retainedPartial = (snapshot) => snapshot?.scope === null && Number.isFinite(snapshot.at) &&
    typeof snapshot.label === 'string' && snapshot.label.length > 0 && typeof snapshot.pending === 'boolean' &&
    typeof snapshot.readToken === 'string' && /^\d{1,20}:\d{1,20}$/u.test(snapshot.readToken) &&
    snapshot.evidence?.invalidated === false && snapshot.directory?.authoritative === false &&
    typeof partial.fetchedAt === 'string' && Number.isFinite(Date.parse(partial.fetchedAt)) &&
    snapshot.directory.fetchedAt === partial.fetchedAt && typeof revision === 'string' && revision.length > 0 &&
    snapshot.directory.runtimeRevision === revision &&
    JSON.stringify(snapshot.directory.entries) ===
      JSON.stringify(partial.entries.map((entry) => [entry.providerId, entry.state]));
  const published = after?.evidence?.observation;
  if (!page || page.totalCount !== 5 || page.returnedCount !== 5 || page.nextCursor !== null ||
      page.entries.some((entry) => entry.state !== 'connected') ||
      new Set(page.entries.map((entry) => entry.providerId)).size !== 5 ||
      JSON.stringify(page.entries.map((entry) => entry.providerId).sort()) !==
        JSON.stringify([...sources, 'fixture-connected'].sort()) ||
      partial.totalCount !== 105 || partial.returnedCount !== 100 ||
      partial.entries.some((entry) => entry.state !== 'not-connected') ||
      !retainedPartial(before) || !retainedPartial(after) || before.readToken !== after.readToken ||
      connected.startedAt < first.completedAt || before.at < first.completedAt || before.at >= connected.completedAt ||
      after.at < connected.completedAt || after.pending || after.evidence.checking ||
      /^\D*4\D*$/u.test(before.label.trim()) ||
      !/^OpenCode\s*·\s*[^0-9·]*4[^0-9·]*$/u.test(after.label.trim()) ||
      published?.connected !== 4 || published.source !== 'summary-connected' ||
      published.runtimeRevision !== revision || typeof page.fetchedAt !== 'string' ||
      !Number.isFinite(Date.parse(page.fetchedAt)) || published.fetchedAt !== page.fetchedAt) return null;
  return { first, connected, transition };
}

/** Final qualification still requires the complete original native provider/model catalog. */
export function connectedCountEvidence(records, transition, completedCatalog) {
  const publication = connectedCountPublication(records, transition);
  if (!publication || !completedCatalog || completedCatalog.directory.length !== 2) return null;
  const [first, second] = completedCatalog.directory;
  if (transition.before.at < first.completedAt ||
      JSON.stringify(first.response.directory) !== JSON.stringify(publication.first.response.directory) ||
      second.input.cursor !== '100' || second.response.directory.returnedCount !== 5 ||
      second.response.directory.entries.some((entry) => entry.state !== 'connected') ||
      JSON.stringify(publication.connected.response.directory.entries.map((entry) => entry.providerId).sort()) !==
        JSON.stringify(second.response.directory.entries.map((entry) => entry.providerId).sort())) return null;
  return { ...publication, first, second };
}

export function nativeFailureEvidence(record, calls, scenario) {
  if (!scoped(record) || !['loadProviderDirectory', 'loadModels'].includes(record.method) ||
      record.response?.schemaVersion !== 1 || record.response.runtimeId !== 'opencode' ||
      !record.response.error) return null;
  const detail = record.response.error.diagnostics;
  if (!detail || detail.stage !== 'unknown' || detail.operation !== 'management.catalog' ||
      detail.binaryRole !== 'opencode' || !/^oc-[a-f0-9]{32}$/u.test(detail.reportId) ||
      detail.command !== null || detail.exitCode !== null ||
      ['timeoutMs', 'timedOut', 'signal', 'httpMethod', 'endpoint', 'httpStatus'].some((key) =>
        Object.hasOwn(detail, key))) return null;
  const source = record.method === 'loadModels' ? record.input.providerId : null;
  if ((detail.providerId ?? null) !== source) return null;
  const reads = nativeCatalogRequests(calls).filter((request) => request.start.path === '/provider' &&
    request.start.at >= record.startedAt && request.end && request.end.at <= record.completedAt);
  const request = reads.filter((candidate) => scenario === 'catalog-timeout'
    ? candidate.end.event === 'native-aborted' && candidate.end.at - candidate.start.at >= 14_500 &&
      candidate.end.at - candidate.start.at <= 20_000
    : source
      ? candidate.end.status === 200 && candidate.end.value?.all?.some((provider) =>
        provider.id === source && provider.models?.['fixture-model']?.name === '')
      : candidate.end.status === 503).at(-1);
  return request ? { record, request } : null;
}

export function qualifyNativeTimeoutOwner(request, captured, owned) {
  assert(captured && captured.capturedAt >= request.start.at && captured.capturedAt < request.end.at,
    'Native timeout owner was not captured before request settlement');
  for (const field of ['serviceId', 'requestId', 'pid'])
    assert.equal(captured.start[field], request.start[field], 'Native timeout owner changed request');
  assert.equal(captured.identity.pid, request.start.pid, 'Native timeout owner changed process');
  const current = owned.find((process) => process.pid === captured.identity.pid);
  sameIdentity(captured.identity, current);
  return { captured, current };
}

export async function waitForReadyCatalog({ root, started, evaluate, send, observe, readOwnedProcesses }) {
  for (let attempt = 0; attempt < 240; attempt++) {
    const calls = selectScenarioCalls(await fixtureCalls(root), 'ready', started);
    const reads = nativeCatalogRequests(calls);
    const snapshot = await observation(observe);
    // Superseded UI generations may drain without qualifying a fresh current generation.
    if (reads.some((read) => read.start.path === '/provider' && read.end) &&
        reads.every((read) => read.end) && snapshot.records.every(settled)) {
      await writeFile(path.join(root, 'ready-catalog-native.json'), JSON.stringify(calls, null, 2));
      await verifyCatalog({ root, scenario: 'ready', evaluate, send, observe, readOwnedProcesses });
      return;
    }
    await pause(500);
  }
  assert.fail('Ready native catalog requests did not settle before the next fixture scenario');
}

export async function clickControl(evaluate, send, expression, preparePoint, allowMissing = false) {
  const readPoint = () => evaluate(`(() => { const b = ${expression}; if (!b || b.disabled) return null;
      b.scrollIntoView({block:'center'}); const r=b.getBoundingClientRect();
      return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`);
  const point = await (preparePoint ? preparePoint(readPoint) : readPoint());
  if (!point && allowMissing) return false;
  assert(point, 'Required desktop control unavailable');
  for (const type of ['mousePressed', 'mouseReleased'])
    await send('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, ...point });
  return true;
}

/**
 * Follow the real Dashboard -> Settings -> Providers route before using the
 * existing provider controls. Idempotent for subsequent fixture scenarios.
 */
export async function enterProviderSettings(evaluate, send) {
  const page = `document.querySelector('[data-testid="provider-settings-page"]')`;
  const dashboardButton = `document.querySelector('[data-testid="dashboard-manage-providers"]')`;
  let clicked = false;
  // First app launch includes native service startup before React mounts.
  for (let attempt = 0; attempt < 480; attempt++) {
    if (await evaluate(`Boolean(${page}?.getClientRects().length)`)) return;
    // A CSS-visible button can still sit under the boot splash, so a mouse
    // event would hit the splash and silently lose the one allowed click.
    const buttonReady = await evaluate(`(() => {
      const button = ${dashboardButton};
      if (document.getElementById('splash') || !button?.isConnected || button.disabled) return false;
      // Hit-testing an off-screen element always fails; scroll before checking
      // which element actually owns the prospective native mouse event.
      button.scrollIntoView({ block: 'center', inline: 'nearest' });
      const rect = button.getBoundingClientRect();
      if (!rect.width || !rect.height) return false;
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      return hit === button || button.contains(hit);
    })()`);
    if (!clicked && buttonReady) {
      assert(
        !(await evaluate(`Boolean(document.querySelector('[data-testid="runtime-manage-opencode"]')?.getClientRects().length)`)),
        'Dashboard still mounts the full provider management UI'
      );
      await clickControl(evaluate, send, dashboardButton);
      clicked = true;
    }
    await pause(250);
  }
  const diagnostic = await evaluate(`(async () => ({
    splash: Boolean(document.getElementById('splash')),
    text: document.body.innerText.slice(0, 450),
    dashboardAction: Boolean(${dashboardButton}),
    settingsPage: Boolean(${page}),
    startup: await window.electronAPI?.startup?.getStatus?.()
  }))()`);
  assert.fail(`Providers page did not become visible: ${JSON.stringify(diagnostic).slice(0, 1500)}`);
}

export function correlateReport(copied, logs) {
  const ids = [
    ...new Set([...copied.matchAll(/reportId[:=]\s*(oc-[a-f0-9]{32})/g)].map((m) => m[1])),
  ];
  assert(ids.length, 'No main report IDs in clipboard');
  for (const id of ids) assert(logs.includes(id), `Persistent main log missing ${id}`);
  return ids;
}

export async function verifyCatalog({ root, scenario, evaluate, send, observe, readOwnedProcesses, captureCountModule }) {
  const save = (name, value) => writeFile(path.join(root, `${scenario}-${name}`), value);
  const screenshot = async (name) => {
    const shot = await send('Page.captureScreenshot');
    await save(`${name}.png`, Buffer.from(shot.data, 'base64'));
  };
  const click = (expression) => clickControl(evaluate, send, expression);
  const alert = `document.querySelector('[data-testid="opencode-catalog-error"]')`;
  const requiredModelFailures = scenario === 'models-four-errors' ? sources
    : scenario === 'partial-success' ? sources.filter((source) => source !== 'opencode') : [];
  const expectedFailures = requiredModelFailures.length ||
    (['directory-error', 'catalog-timeout'].includes(scenario) ? 1 : 0);
  let calls = [], records = [], text = '', copied = '';
  const timeoutOwners = new Map();
  const started = Date.now();
  try {
    const countModule = scenario === 'connected-summary' ? await captureCountModule() : null;
    const cacheModuleUrl = countModule?.url ?? null;
    const readCount = () => countModule.evaluate('(async () => { const cache = await import(' +
      JSON.stringify(cacheModuleUrl) + '); return (' + readConnectedCountSnapshot.toString() +
      ')(document, cache); })()');
    await observation(observe);
    await observe(`${observationExpression}.records = []; ${observationExpression}.active = true`);
    // Existing actual UI action. Observation does not replace calls, responses or clipboard.
    await click(`[...document.querySelectorAll('button')].find(b =>
      /re-?check.*opencode|opencode.*re-?check/i.test(b.getAttribute('title') || ''))`);
    const previousClipboard = await evaluate('navigator.clipboard.readText()');
    let loadingCaptured = false, settledOutcome = false, completedCatalog, completedFailures;
    let beforeFilteredCount = null, transition = null;
    // Retain the original 120-second finite UI polling budget. Native timeout is 15 seconds.
    for (let attempt = 0; attempt < 240; attempt++) {
      await pause(500);
      calls = selectScenarioCalls(await fixtureCalls(root), scenario, started);
      const requests = nativeCatalogRequests(calls);
      if (scenario === 'catalog-timeout') {
        const pending = requests.filter((request) => request.start.path === '/provider' && !request.end &&
          !timeoutOwners.has(`${request.start.serviceId}:${request.start.requestId}`));
        if (pending.length) {
          assert.equal(typeof readOwnedProcesses, 'function', 'Original manifest-owned tree required');
          const owned = await readOwnedProcesses();
          for (const request of pending) {
            const identity = owned.find((process) => process.pid === request.start.pid);
            assert(identity?.birth, 'Pending native request is outside the original owned process tree');
            timeoutOwners.set(`${request.start.serviceId}:${request.start.requestId}`,
              { start: request.start, identity: { ...identity }, capturedAt: Date.now() });
          }
        }
      }
      records = (await observation(observe)).records;
      completedCatalog = catalogRefreshEvidence(records, calls, { scenario });
      if (scenario === 'connected-summary' && !transition) {
        const first = records.find((record) => directoryPage(record) &&
          record.input.filter === 'all' && record.input.cursor == null &&
          record.response.directory.nextCursor === '100');
        const connected = records.find((record) => record.method === 'loadProviderDirectory' &&
          record.input.filter === 'connected' && record.input.summary === true);
        const snapshot = await readCount();
        if (first && snapshot && !settled(connected ?? {}) &&
            !/^\D*4\D*$/u.test(snapshot.label.trim())) beforeFilteredCount = snapshot;
        if (beforeFilteredCount && snapshot && directoryPage(connected ?? {})) {
          const candidate = { before: beforeFilteredCount, after: snapshot,
            connectedCompletedAt: connected.completedAt, cacheModuleUrl };
          if (connectedCountPublication(records, candidate)) transition = candidate;
        }
      }
      text = await evaluate('document.body.innerText');
      const visible = await evaluate(`${alert}?.innerText || ''`);
      if (scenario === 'delayed8s' && Date.now() - started < 7000) {
        assert(!visible, 'Delayed successful native read displayed an error before completion');
        if (!loadingCaptured && requests.some((request) => request.start.path === '/provider' && !request.end)) {
          await screenshot('loading');
          loadingCaptured = true;
        }
      }
      if (expectedFailures && visible) {
        // A newer catalog response can retire this alert between the visibility read and the
        // click. Retry within the existing budget and only inspect a clipboard after a real click.
        if (!(await clickControl(evaluate, send, `${alert}?.querySelector('button')`, undefined, true)))
          continue;
        await pause(150);
        copied = await evaluate('navigator.clipboard.readText()');
        const ids = [...copied.matchAll(/origin=main reportId=(oc-[a-f0-9]{32})/gu)].map((m) => m[1]);
        const failed = ids.map((id) => records.find((record) =>
          record.response?.error?.diagnostics?.reportId === id));
        completedFailures = failed.map((record) => record && nativeFailureEvidence(record, calls, scenario));
        const failuresMatch = ids.length === expectedFailures && new Set(ids).size === expectedFailures &&
          completedFailures.every(Boolean) && copied !== previousClipboard &&
          requiredModelFailures.every((source) => failed.some((record) => record?.input.providerId === source));
        const partialModel = scenario !== 'partial-success' || records.some((record) => freshModels(record, 'opencode'));
        if (failuresMatch && partialModel && requests.every((request) => request.end) && records.every(settled)) {
          settledOutcome = true;
          break;
        }
      } else if (!expectedFailures && !visible && completedCatalog &&
          (scenario !== 'connected-summary' || transition) &&
          /fixture-model|Fixture .* model/u.test(text)) {
        settledOutcome = true;
        break;
      }
    }
    await save('ui.txt', text);
    await save('native.json', JSON.stringify(calls, null, 2));
    await save('ui-completions.json', JSON.stringify(records, null, 2));
    assert(settledOutcome, 'Measured native UI refresh did not settle within the original budget');
    assert(!calls.some((event) => event.event === 'start' && event.binary === 'orchestrator' &&
      event.args?.[0] === 'runtime' && ['providers', 'status'].includes(event.args[1])),
    'Native catalog proof invoked the legacy catalog/status transport');
    assert(nativeCatalogRequests(calls).length > 0, 'No real native requests observed');
    if (scenario === 'delayed8s') {
      assert(loadingCaptured, 'Delayed loading was not observed in the actual UI');
      assert(completedCatalog && nativeCatalogRequests(calls).some((request) =>
        request.start.path === '/provider' && request.end?.status === 200 &&
        request.end.at - request.start.at >= 7900 &&
        request.end.at <= completedCatalog.directory[0].startedAt),
      'No completed 8-second native status read before the fresh UI catalog');
    }
    if (scenario === 'connected-summary') {
      const proof = connectedCountEvidence(records, transition, completedCatalog);
      if (!proof) {
        try {
          const connected = records.filter((record) => directoryPage(record) &&
            record.input.filter === 'connected' && record.input.summary === true &&
            record.input.cursor == null);
          const marker = 'TEST_CONNECTED_COUNT_FAILURE ' + JSON.stringify({
            diagnosticOnly: true,
            catalogComplete: Boolean(completedCatalog),
            beforeFilteredCountObserved: Boolean(beforeFilteredCount),
            transitionObserved: Boolean(transition),
            pageCompletions: completedCatalog?.directory.map((record) => ({
              startedAt: record.startedAt, completedAt: record.completedAt,
              returnedCount: record.response.directory.returnedCount,
            })) ?? [],
            connectedCompletionCount: connected.length,
            connectedCompletions: connected.slice(-8).map((record) => ({
              startedAt: record.startedAt, completedAt: record.completedAt,
              totalCount: record.response.directory.totalCount,
              returnedCount: record.response.directory.returnedCount,
            })),
            beforeAt: beforeFilteredCount?.at ?? null,
            transitionAfterAt: transition?.after.at ?? null,
          });
          if (Buffer.byteLength(marker + '\n', 'utf8') <= 4096) console.error(marker);
        } catch { /* Preserve the original proof failure. */ }
      }
      assert(proof, 'Actual filtered count publication did not explain visible count 4 beside the original partial cache');
      await save('connected-count-proof.json', JSON.stringify(proof, null, 2));
    }
    const logs = await readPendingArtifact(path.join(root, 'user-data/logs/app-errors.ndjson'));
    assert(!logs.includes('DO_NOT_COPY_THIS_SECRET'));
    if (expectedFailures) {
      assert(completedFailures?.length === expectedFailures && completedFailures.every(Boolean),
        'UI errors lack corresponding native failures and their own Main completions');
      const ids = correlateReport(copied, logs);
      assert.equal(new Set(ids).size, expectedFailures);
      assert.notEqual(copied, previousClipboard, 'Copy retained the previous scenario report');
      for (const source of requiredModelFailures)
        assert(copied.includes(`provider_models source=${source}`));
      if (!requiredModelFailures.length) assert(copied.includes('provider_directory source=null'));
      assert.match(copied, /stage: unknown/u);
      assert.match(copied, /operation: management\.catalog/u);
      assert(!/Command: runtime providers|timeoutMs: 300000|timedOut: true/u.test(copied),
        'Native report invented legacy command or timeout evidence');
      assert(!copied.includes('DO_NOT_COPY_THIS_SECRET'));
      if (scenario === 'catalog-timeout') {
        const failure = completedFailures[0];
        assert(failure.record.completedAt - failure.record.startedAt >= 14_500);
        const snapshot = await readOwnedProcesses();
        const ownership = qualifyNativeTimeoutOwner(failure.request, timeoutOwners.get(
          `${failure.request.start.serviceId}:${failure.request.start.requestId}`), snapshot);
        await save('timeout-processes.json', JSON.stringify(snapshot, null, 2));
        await save('timeout-proof.json', JSON.stringify({ endpointTimeoutMs: 15000,
          outerAdmissionTimeoutMs: 60000, outerColdUiQualified: false,
          request: failure.request, ownership, uiStartedAt: failure.record.startedAt,
          uiCompletedAt: failure.record.completedAt }, null, 2));
      }
      await save('clipboard.txt', copied);
      await save('main-log.ndjson', logs.split('\n').filter((line) => ids.some((id) => line.includes(id))).join('\n'));
    } else {
      assert(completedCatalog, 'No complete fresh catalog from the actual measured UI calls');
      assert.equal(await evaluate(`${alert}?.innerText || ''`), '', 'Stale catalog error retained');
    }
    if (scenario === 'partial-success' || !expectedFailures)
      assert.match(text, /fixture-model|Fixture .* model/u, 'Successful models missing from the real UI');
    await screenshot('dashboard');
    if (expectedFailures) {
      await click(`${alert}?.querySelector('button[aria-expanded="false"]')`);
      let expanded = false;
      for (let attempt = 0; attempt < 20 && !expanded; attempt++) {
        expanded = await evaluate(`(() => {
          const trigger = ${alert}?.querySelector('button[aria-expanded="true"]');
          const content = trigger && document.getElementById(trigger.getAttribute('aria-controls'));
          if (!content || !content.getClientRects().length || !content.innerText.trim()) return false;
          for (let element = content; element; element = element.parentElement) {
            const style = getComputedStyle(element);
            if (style.visibility !== 'visible' || Number(style.opacity) === 0) return false;
          }
          return true;
        })()`);
        if (!expanded) await pause(50);
      }
      assert.equal(expanded, true, 'Diagnostic details are missing, collapsed, or empty');
      await screenshot('details');
    }
    // Separate ordinary IPC corroboration cannot qualify measured UI freshness or clipboard IDs.
    await observe(`${observationExpression}.active = false`);
    const ipc = [];
    for (const source of expectedFailures > 1 ? sources : [null]) {
      const input = source ? { runtimeId: 'opencode', providerId: source, projectPath: null, refresh: true }
        : { runtimeId: 'opencode', projectPath: null, summary: true, filter: 'all', limit: 100, refresh: true };
      const probeStarted = Date.now();
      await evaluate(`window.__catalogProbe = {done:false};
        window.electronAPI.runtimeProviderManagement.${source ? 'loadModels' : 'loadProviderDirectory'}(${JSON.stringify(input)})
        .then(value => window.__catalogProbe = {done:true,value}, error => window.__catalogProbe = {done:true,error:String(error)}); void 0`);
      let result;
      for (let attempt = 0; attempt < 240; attempt++) {
        result = await evaluate('window.__catalogProbe');
        if (result.done) break;
        await pause(500);
      }
      assert(result?.done && !result.error, 'Normal preload IPC probe failed');
      assert.equal(result.value.schemaVersion, 1);
      const id = result.value.error?.diagnostics?.reportId;
      const shouldFail = source ? requiredModelFailures.includes(source)
        : ['directory-error', 'catalog-timeout'].includes(scenario);
      assert.equal(Boolean(id), shouldFail, 'IPC error outcome differs from the fixture scenario');
      if (id) {
        await readPendingArtifactContaining(path.join(root, 'user-data/logs/app-errors.ndjson'), id);
        assert(nativeFailureEvidence({ input, method: source ? 'loadModels' : 'loadProviderDirectory',
          response: result.value, startedAt: probeStarted, completedAt: Date.now() },
        selectScenarioCalls(await fixtureCalls(root), scenario, probeStarted), scenario),
        'Independent IPC failure lacks its own native request evidence');
      }
      ipc.push({ input, ...result });
    }
    await save('ipc.json', JSON.stringify(ipc, null, 2));
    // Do not relabel outstanding native work when run.mjs selects the next scenario.
    for (let attempt = 0; attempt < 240; attempt++) {
      const pending = nativeCatalogRequests(await fixtureCalls(root)).filter((request) => !request.end);
      if (!pending.length) {
        console.log(JSON.stringify({ passed: true, scenario, root }));
        return;
      }
      await pause(500);
    }
    assert.fail('Native catalog requests did not drain before scenario change');
  } catch (error) {
    try {
      await save('native.json', JSON.stringify(await fixtureCalls(root), null, 2));
      await save('ui-completions.json', JSON.stringify((await observation(observe)).records, null, 2));
      await screenshot('failure');
    } catch { /* Preserve the original failure. */ }
    throw error;
  } finally {
    await observe(`${observationExpression}.active = false`);
  }
}
