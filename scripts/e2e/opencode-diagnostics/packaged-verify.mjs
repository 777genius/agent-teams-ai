import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { isDeepStrictEqual } from 'node:util';
import { DEFAULT_HOST_OPENCODE_V1_INSTALL_VERSION } from '../../../src/features/opencode-runtime-installer/core/domain/hostBootstrapVersion.ts';
import { clickControl, correlateReport, enterProviderSettings } from './catalog.mjs';
import { installObservedCatalogBridge } from './catalog-observation.mjs';
export { observeCatalogBridge, bridgeObservationLocation, waitForPackagedPreload,
  matchesPackagedPreload } from './catalog-observation.mjs';
import { v2SupportSnapshot, verifyV2SupportRepair } from './v2-support-repair.mjs';
import {
  retainV1ColdInstallation, assertV1InstalledSelection, verifyV1ColdRestart,
  captureV1InstalledFiles, prepareV1InstalledSelection,
  retainV2ColdInstallation, assertV2InstalledSelection, verifyV2ColdRestart,
} from './packaged-installation.mjs';
import { hasExactVisibleOpenCodeCount, verifyCompleteConnectedSourceSummary } from './real-runtime.mjs';
import {
  runtimeProvenance,
  fingerprint,
  packagedHostProvenance,
  installerPublicationSnapshot,
  packagedRefreshControlState,
  packagedSettingsPreparationState,
  packagedSettingsRequestObservation,
  waitForPackagedRefreshPreparation,
} from './packaged.mjs';

/** Retain phase boundaries plus the latest download sample, within the same 120-row cap. */
export function observeInstallerProgress(observation, status) {
  const record = {
    at: Date.now(),
    state: String(status.state).slice(0, 64),
    phase: status.progress?.phase ? String(status.progress.phase).slice(0, 64) : null,
    detail:
      typeof status.progress?.detail === 'string' ? status.progress.detail.slice(0, 256) : null,
  };
  const previous = observation.records.at(-1);
  if (
    record.phase === 'downloading' &&
    previous?.phase === record.phase &&
    previous.state === record.state &&
    previous.coalesced
  ) {
    observation.records[observation.records.length - 1] = { ...record, coalesced: true };
    return;
  }
  if (observation.records.length >= 120) {
    observation.overflow = true;
    observation.records[119] = record;
    return;
  }
  observation.records.push(
    record.phase === 'downloading' &&
      previous?.phase === record.phase &&
      previous.state === record.state
      ? { ...record, coalesced: true }
      : record
  );
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const refreshControl = `[...document.querySelectorAll('button')].find(b =>
  /re-?check.*opencode|opencode.*re-?check/i.test(b.getAttribute('title') || ''))`;
// Read the real rendered provider props. No store/API/React replacement. Retained DOM
// model badges alone cannot prove refresh completion, especially during warm runs.
export function readCommittedCatalog(document) {
  const roots = new Set();
  for (const element of document.querySelectorAll('*')) {
    const key = Object.keys(element).find((k) => k.startsWith('__reactFiber$'));
    let top = key && element[key];
    const ancestry = new Set();
    while (top?.return && !ancestry.has(top)) {
      ancestry.add(top);
      top = top.return;
    }
    if (top?.stateNode?.current) roots.add(top.stateNode);
  }
  for (const root of roots) {
    // Bailout children may retain old return pointers. Only child/sibling links
    // rooted at FiberRoot.current establish membership in the committed tree.
    const pending = [root.current],
      seen = new Set();
    while (pending.length) {
      const fiber = pending.pop();
      if (!fiber || seen.has(fiber)) continue;
      seen.add(fiber);
      const props = fiber.memoizedProps;
      const status = props?.cliStatus?.providers?.find((p) => p.providerId === 'opencode');
      if (status?.modelCatalogRefreshState)
        return {
          state: status.modelCatalogRefreshState,
          models: status.models,
          diagnostics: status.modelCatalog?.diagnostics,
        };
      pending.push(fiber.sibling, fiber.child);
    }
  }
  return null;
}
const catalogState = `(${readCommittedCatalog.toString()})(document)`;

// Preserve packaged preload identity verification; the observer is shared with the native fixture.
async function installCatalogObservation(send, preloadScripts, archivePath) {
  const require = createRequire(import.meta.url);
  const builderRequire = createRequire(require.resolve('electron-builder'));
  const packageRequire = createRequire(builderRequire.resolve('app-builder-lib'));
  const { extractFile } = packageRequire('@electron/asar');
  const expected = extractFile(
    archivePath, path.join('dist-electron', 'preload', 'index.js')
  ).toString('utf8');
  return installObservedCatalogBridge(send, preloadScripts, expected);
}

export function qualifyModels(response, source) {
  assert.equal(response?.schemaVersion, 1);
  assert.equal(response.runtimeId, 'opencode');
  assert(!response.error, `Model load failed for ${source}`);
  assert.equal(response.models?.runtimeId, 'opencode');
  assert.equal(response.models?.providerId, source);
  assert.equal(
    response.models?.catalogState,
    'fresh',
    'Cached/stale/unknown models do not qualify'
  );
  const models = response.models.models;
  assert(Array.isArray(models), `Invalid models for ${source}`);
  assert(
    models.every(
      (m) => m.providerId === source && typeof m.modelId === 'string' && m.modelId.trim()
    )
  );
  return models;
}

// Compatibility runtimes may paginate even limit:null. Every page remains evidence;
// fresh here describes individual API pages, not shared-generation launch authority.
export async function collectPages(load, kind, source, maxPages = 20) {
  const items = [],
    ids = new Set(),
    cursors = new Set();
  let cursor = null,
    total;
  for (let page = 0; page < maxPages; page++) {
    const response = await load(cursor, page);
    assert.equal(response?.schemaVersion, 1);
    assert.equal(response.runtimeId, 'opencode');
    assert(!response.error, `${kind} request failed`);
    const payload = response[kind];
    assert.equal(payload?.runtimeId, 'opencode');
    const batch = kind === 'models' ? qualifyModels(response, source) : payload.entries;
    assert(Array.isArray(batch));
    if (payload.cursor !== undefined)
      assert.equal(payload.cursor?.trim() || null, cursor, 'Mismatched cursor');
    if (payload.returnedCount !== undefined) assert.equal(payload.returnedCount, batch.length);
    if (payload.totalCount !== undefined) {
      assert(Number.isInteger(payload.totalCount) && payload.totalCount >= 0);
      if (total !== undefined) assert.equal(payload.totalCount, total, 'Changed total');
      total = payload.totalCount;
    }
    for (const item of batch) {
      const id =
        kind === 'models'
          ? item.modelId.startsWith(`${source}/`)
            ? item.modelId
            : `${source}/${item.modelId}`
          : item.providerId?.trim().toLowerCase();
      assert(id && !ids.has(id), 'Duplicate or missing inventory identifier');
      ids.add(id);
      items.push(item);
    }
    assert(payload.nextCursor == null || typeof payload.nextCursor === 'string');
    const next = payload.nextCursor?.trim() || null;
    if (!next) {
      if (total !== undefined) assert.equal(items.length, total, 'Incomplete inventory');
      return items;
    }
    assert(!cursors.has(next), 'Repeated cursor');
    cursors.add(next);
    cursor = next;
  }
  throw new Error('Pagination exceeded bounded page limit');
}

export async function waitForAppVersion(read, timeoutMs = 120000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      return await read();
    } catch (error) {
      if (
        !String(error).includes("No handler registered for 'get-app-version'") ||
        Date.now() >= deadline
      )
        throw error;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
}

export function qualifySummary(provider) {
  assert(provider?.providerId === 'opencode' && provider.supported, 'OpenCode was not detected');
  const passive =
    provider.statusCheckOutcome === 'model_only' &&
    provider.statusCheckErrorCode === 'partial_response' &&
    provider.statusMessage === 'OpenCode detected (passive)' &&
    provider.verificationState === 'unknown' &&
    provider.authenticated === false &&
    provider.capabilities?.teamLaunch === false &&
    provider.capabilities?.oneShot === false;
  assert(
    passive ||
      (!provider.statusCheckErrorCode &&
        !['error', 'offline'].includes(provider.verificationState) &&
        !['transient_error', 'pending'].includes(provider.statusCheckOutcome)),
    'OpenCode summary failed'
  );
  return {
    kind: passive ? 'passive-detection' : 'status-response',
    authenticationProven: false,
    launchReadinessProven: false,
  };
}

export function qualifyProjectStatus(provider) {
  assert(provider?.providerId === 'opencode' && provider.supported, 'OpenCode was not detected');
  assert(!provider.statusCheckErrorCode, 'Project status returned an error code');
  assert(!['error', 'offline'].includes(provider.verificationState), 'Project status failed');
  assert(
    !['transient_error', 'pending'].includes(provider.statusCheckOutcome),
    'Project status did not settle'
  );
  assert(!/\bEEXIST\b|file already exists.*mkdir/i.test(JSON.stringify(provider)));
  return {
    verificationState: provider.verificationState,
    statusCheckOutcome: provider.statusCheckOutcome,
  };
}

// The captured Host projects a V2 catalog read as a model-only status with this fixed message.
const V2_CATALOG_STATUS_MESSAGE = 'Native model catalog loaded. Test a model to verify access.';
const sameWindowsPath = (left, right) =>
  typeof left === 'string' &&
  typeof right === 'string' &&
  path.win32.normalize(left).toLowerCase() === path.win32.normalize(right).toLowerCase();

// A cold restart reads the selection through the captured Host, which reports no binary
// path; provenance then comes from the retained app-managed installation and the project
// status below must still name that exact binary.
const selectsManagedBinary = (version, provenance) =>
  version.source === 'app-managed'
    ? sameWindowsPath(version.binaryPath, provenance.path)
    : version.source === 'captured-host' && /^[a-f0-9]{64}$/.test(version.sourceRevision ?? '') &&
      (version.binaryPath === undefined || sameWindowsPath(version.binaryPath, provenance.path));

// This expectation concerns read-only catalog reads, never authentication,
// launch authority or model freshness. Provenance has already hashed the managed file.
export function qualifyCatalogReadExpectation(version, provenance, managed, projectStatuses) {
  if (!/^2\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/.test(version?.version ?? '')) return undefined;
  assert(
    version.installed && version.state === 'ready' && !version.error &&
      provenance?.source === 'app-managed' &&
      provenance.version === version.version && /^[a-f0-9]{64}$/.test(provenance.sha256) &&
      selectsManagedBinary(version, provenance) &&
      managed?.schemaVersion === 1 && managed.version === version.version &&
      sameWindowsPath(managed.binaryPath, provenance.path) &&
      /^@opencode\/cli-windows-(?:x64|arm64)$/.test(managed.platformPackage) &&
      /^sha512-[A-Za-z0-9+/]+={0,2}$/.test(managed.integrity),
    'V2 catalog expectation requires verified managed native identity'
  );
  assert(Array.isArray(projectStatuses) && projectStatuses.length === 2,
    'V2 catalog expectation requires two full project status reads');
  let modelIds;
  for (const provider of projectStatuses) {
    qualifyProjectStatus(provider);
    const catalog = provider.modelCatalog;
    // Closed predicate names only: a failed attempt names which fact was missing, never provider data.
    const unmet = Object.entries({
      outcome: provider.statusCheckOutcome === 'model_only' && provider.verificationState === 'unknown',
      capabilities: provider.authenticated === false && provider.capabilities?.teamLaunch === false &&
        provider.capabilities?.oneShot === false,
      message: provider.statusMessage === V2_CATALOG_STATUS_MESSAGE,
      catalog: catalog?.schemaVersion === 1 && catalog.providerId === 'opencode' &&
        catalog.source === 'app-server' && ['ready', 'stale'].includes(catalog.status),
      // The Host status names no binary path: the exact managed binary is proven above by the
      // selected version, hashed provenance and managed manifest.
      diagnostics: isDeepStrictEqual(catalog?.diagnostics,
        { configReadState: 'ready', appServerState: 'healthy' }),
    }).filter(([, met]) => !met).map(([name]) => name);
    assert(unmet.length === 0,
      `V2 catalog expectation requires successful read-only native project status; unmet: ${unmet.join(',')}`);
    assert(Array.isArray(provider.models) && provider.models.length > 0 &&
      provider.models.every((id) => typeof id === 'string' && /^[^\s/]+\/[^\s]+$/.test(id)) &&
      new Set(provider.models).size === provider.models.length && Array.isArray(catalog.models),
    'V2 catalog expectation requires real known model identities');
    assert.deepEqual(catalog.models.map((model) => model.id).sort(), [...provider.models].sort(),
      'V2 project status model inventory disagrees');
    modelIds = [...provider.models].sort();
  }
  return Object.freeze({
    kind: 'v2-catalog-only', nativeVersion: version.version, nativePath: provenance.path,
    nativeSha256: provenance.sha256, modelIds: Object.freeze(modelIds),
    modelSources: Object.freeze([...new Set(modelIds.map((id) => id.slice(0, id.indexOf('/'))))]),
    authenticationProven: false, launchReadinessProven: false,
  });
}

// A healthy captured Host read, V1 or V2, reports no diagnostics.
function expectedCatalogDiagnostics(diagnostics) {
  return Array.isArray(diagnostics) && diagnostics.length === 0;
}

function settledDirectoryPage(payload, expectation, summary) {
  if (!expectedCatalogDiagnostics(payload?.diagnostics)) return false;
  // A failed V2 full read drops its models. Seed-only
  // rows cannot qualify that read using an earlier successful status response.
  return summary || expectation?.kind !== 'v2-catalog-only' ||
    Array.isArray(payload.entries) && payload.entries.some((entry) =>
      expectation.modelSources.includes(entry.providerId) &&
      Number.isSafeInteger(entry.modelCount) && entry.modelCount > 0 &&
      entry.metadata?.hasKnownModels === true &&
      Array.isArray(entry.sources) &&
      // The native V2 directory records ready provider/model reads as opencode-provider;
      // older producers used inventory. Seed/config metadata alone proves neither.
      (entry.sources.includes('inventory') || entry.sources.includes('opencode-provider')));
}

export function refreshSettled(observation, current) {
  return (
    !observation.overflow &&
    current?.state === 'ready' &&
    observation.records.length > 0 &&
    observation.records.every((record) => Number.isFinite(record.completedAt))
  );
}

export function assertSettledDirectoryPage(payload, expectation, summary = true) {
  assert(
    settledDirectoryPage(payload, expectation, summary),
    'Pending/degraded provider directory does not qualify'
  );
}

// Readiness is a separate main API precondition, never measured UI evidence.
export async function waitForSettledDirectory(load, timeoutMs = 120000, expectation) {
  const deadline = Date.now() + timeoutMs;
  let attempt = 0;
  for (;;) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    const response = await load(remaining, attempt++);
    assert.equal(response?.schemaVersion, 1);
    assert.equal(response.runtimeId, 'opencode');
    assert(!response.error, 'Provider directory readiness failed');
    assert.equal(response.directory?.runtimeId, 'opencode');
    const diagnostics = response.directory.diagnostics;
    assert(Array.isArray(diagnostics), 'Missing directory readiness diagnostics');
    if (settledDirectoryPage(response.directory, expectation, true)) {
      assertSettledDirectoryPage(response.directory, expectation);
      assert(Date.now() < deadline, 'Provider directory did not settle within bootstrap budget');
      return response;
    }
    assert(
      !expectation && diagnostics.length > 0 &&
        diagnostics.every((item) => item === 'capabilities_pending'),
      'Provider directory readiness failed'
    );
    await pause(Math.min(250, Math.max(0, deadline - Date.now())));
  }
  throw new Error('Provider directory did not settle within bootstrap budget');
}

/**
 * The Providers & plans grid refreshes its first directory page beside the connected-model
 * catalog on an OpenCode re-check (#991). The main process joins that identical, concurrent
 * refresh into the catalog's runtime call, so both receive the same response. Count that
 * one joined read once: an identical request, overlapping in time, with an identical
 * response (including fetchedAt). Any other extra directory read, including a second
 * joined one or a separate runtime call, still fails the page walk.
 */
export function separateJoinedDirectoryRead(directory) {
  const joined = directory.filter((record, index) =>
    directory
      .slice(0, index)
      .some(
        (earlier) =>
          (record.input.cursor ?? null) === null &&
          isDeepStrictEqual(earlier.input, record.input) &&
          record.startedAt <= earlier.completedAt &&
          earlier.startedAt <= record.completedAt &&
          isDeepStrictEqual(earlier.response, record.response)
      )
  );
  if (joined.length !== 1) return { walk: directory, sharedReads: 0 };
  return { walk: directory.filter((record) => record !== joined[0]), sharedReads: 1 };
}

/**
 * The Dashboard re-reads its connected-source count (summary, filter "connected", cached) after
 * the re-check invalidates the directory read token. That passive count read is not part of the
 * measured refresh, the same as the pre-Settings connected-summary proof.
 */
export function isPassiveConnectedCountRead(record) {
  const input = record?.input;
  return (
    record?.method === 'loadProviderDirectory' &&
    input?.runtimeId === 'opencode' &&
    input.summary === true &&
    input.filter === 'connected' &&
    input.refresh === false &&
    (input.cursor ?? null) === null &&
    input.query == null
  );
}

export async function qualifyUIRefresh(measured, completed, expectation) {
  const records = measured.filter((record) => !isPassiveConnectedCountRead(record));
  assert.equal(completed?.state, 'ready');
  assert(!completed.diagnostics?.message);
  assert(records.length, 'Missing measured UI completions');
  for (const record of records) {
    assert(['loadProviderDirectory', 'loadModels'].includes(record.method));
    assert(
      record.completedAt >= record.startedAt && record.response && !record.error,
      'Missing/failed UI completion'
    );
    assert(
      record.input?.runtimeId === 'opencode' &&
        record.input.projectPath === null &&
        record.input.refresh === true &&
        record.input.query == null,
      'Non-disposable or cached UI request'
    );
  }
  const pages = async (selected, kind, source) => {
    let count = 0;
    const items = await collectPages(
      async (cursor) => {
        const record = selected[count++];
        assert(record, 'Missing UI page');
        assert.equal(record.input.cursor ?? null, cursor, 'UI request cursor mismatch');
        return record.response;
      },
      kind,
      source
    );
    assert.equal(count, selected.length, 'Extra UI pages/overlapping refreshes');
    return items;
  };
  const directory = records.filter((r) => r.method === 'loadProviderDirectory');
  assert(directory.every((r) => r.input.summary === true && r.input.filter === 'all'));
  for (const record of directory) {
    const payload = record.response.directory;
    assertSettledDirectoryPage(payload, expectation);
    assert(
      Number.isInteger(payload?.totalCount) && Number.isInteger(payload?.returnedCount),
      'Missing UI directory completeness metadata'
    );
  }
  const { walk, sharedReads } = separateJoinedDirectoryRead(directory);
  const entries = await pages(walk, 'directory');
  const sources = [
    ...new Set(
      entries
        .filter(
          (e) =>
            e.providerId.trim().toLowerCase() === 'opencode' ||
            (e.state !== 'ignored' && (e.state === 'connected' || e.metadata?.configuredAuthless))
        )
        .map((e) => e.providerId.trim().toLowerCase())
    ),
  ].sort();
  if (entries.length) assert(sources.includes('opencode'), 'No actual OpenCode source');
  const modelRecords = records.filter((r) => r.method === 'loadModels');
  assert.deepEqual(
    [...new Set(modelRecords.map((r) => r.input.providerId))].sort(),
    sources,
    'UI source inventory differs from measured directory'
  );
  const modelIds = [];
  const groups = new Set();
  for (const source of sources) {
    const selected = modelRecords.filter((r) => r.input.providerId === source);
    const group = selected[0]?.input.requestGroupId;
    assert(
      typeof group === 'string' &&
        group.endsWith(`:${source}`) &&
        /^dashboard-connected-catalog:\d+:/.test(group),
      'Not a measured dashboard request'
    );
    groups.add(group.slice(0, -source.length - 1));
    assert(
      selected.every((r) => r.input.requestGroupId === group),
      'Mixed UI refresh groups'
    );
    const models = await pages(selected, 'models', source);
    for (const model of models) {
      assert(!/\s/.test(model.modelId), 'Invalid model identifier');
      assert(
        !model.modelId.includes('/') || model.modelId.startsWith(`${source}/`),
        'Foreign model source'
      );
      modelIds.push(model.modelId.includes('/') ? model.modelId : `${source}/${model.modelId}`);
    }
  }
  assert(groups.size <= 1, 'Mixed dashboard refresh attempts');
  modelIds.sort();
  assert.deepEqual(
    [...completed.models].sort(),
    modelIds,
    'Rendered UI differs from measured completions'
  );
  return { sources, modelIds, sharedDirectoryReads: sharedReads };
}

// These are separate network reads, not two views of one refresh response.
// UI correctness is established by qualifyUIRefresh against its own completions.
export function compareCatalogSnapshots(uiInventory, freshModelIds) {
  const ui = new Set(uiInventory.modelIds);
  const fresh = new Set(freshModelIds);
  for (const source of uiInventory.sources) {
    const prefix = `${source}/`;
    assert(
      ![...ui].some((id) => id.startsWith(prefix)) ||
        [...fresh].some((id) => id.startsWith(prefix)),
      `Fresh ${source} model inventory unexpectedly empty after a populated UI snapshot`
    );
  }
  const removedSinceUI = [...ui].filter((id) => !fresh.has(id)).sort();
  const addedSinceUI = [...fresh].filter((id) => !ui.has(id)).sort();
  return {
    comparison: 'independent-requests',
    changed: removedSinceUI.length > 0 || addedSinceUI.length > 0,
    uiModelCount: ui.size,
    freshModelCount: fresh.size,
    removedSinceUI,
    addedSinceUI,
  };
}

export function settingsRefreshSettled(observation, now, quietMs = 500, expectation) {
  const records = observation.records;
  return (
    !observation.overflow &&
    records.some(
      (record) =>
        record.method === 'loadProviderDirectory' &&
        record.input?.runtimeId === 'opencode' &&
        record.input.refresh === true &&
        record.input.summary !== true
    ) &&
    records.every(
      (record) =>
        Number.isFinite(record.completedAt) &&
        record.response &&
        !record.error &&
        !record.response.error &&
        now - record.completedAt >= quietMs &&
        record.response.schemaVersion === 1 &&
        record.response.runtimeId === 'opencode' &&
        (record.method === 'loadProviderDirectory'
          ? record.response.directory?.runtimeId === 'opencode' &&
            Array.isArray(record.response.directory.entries) &&
            record.response.directory.returnedCount === record.response.directory.entries.length &&
            Number.isInteger(record.response.directory.totalCount) &&
            record.response.directory.totalCount >= record.response.directory.returnedCount &&
            settledDirectoryPage(record.response.directory, expectation, record.input.summary === true)
          : record.method === 'loadModels' &&
            record.response.models?.catalogState === 'fresh' &&
            record.response.models?.runtimeId === 'opencode' &&
            Array.isArray(record.response.models.models))
    )
  );
}

export function settingsRefreshFailure(observation, expectation) {
  for (const [recordIndex, record] of observation.records.entries()) {
    // The observer is cleared immediately before the real settings click. Only
    // that explicit OpenCode directory refresh can establish this failure.
    if (
      record.method !== 'loadProviderDirectory' ||
      record.input?.runtimeId !== 'opencode' ||
      record.input.refresh !== true ||
      record.input.summary === true ||
      !Number.isFinite(record.completedAt)
    )
      continue;
    let category, cause;
    const diagnostics = record.response?.directory?.diagnostics;
    if (record.error) category = cause = 'transport-error';
    else if (record.response?.error) category = cause = 'runtime-error';
    else if (
      record.response?.runtimeId === 'opencode' &&
      record.response.directory?.runtimeId === 'opencode' &&
      Array.isArray(diagnostics) &&
      !settledDirectoryPage(record.response.directory, expectation, false)
    ) {
      category = 'native-diagnostics';
      // Classify bounded text locally. Never put native messages, paths,
      // credentials or arbitrary error strings into the CI summary.
      const messages = diagnostics
        .slice(0, 32)
        .map((item) => (typeof item === 'string' ? item : item?.message))
        .filter((item) => typeof item === 'string')
        .map((item) => item.slice(0, 4096));
      cause = messages.some((message) => /inventory probe timed out/i.test(message))
        ? 'inventory-timeout'
        : messages.some((message) => /query OpenCode providers:.*timed out/i.test(message))
          ? 'providers-timeout'
          : 'native-diagnostics';
    }
    if (category)
      return {
        phase: 'settings-refresh',
        category,
        cause,
        recordIndex,
        startedAt: Number.isFinite(record.startedAt) ? record.startedAt : null,
        completedAt: record.completedAt,
        diagnosticsCount: Array.isArray(diagnostics) ? diagnostics.length : 0,
      };
  }
  return null;
}

export function settingsRefreshFailureSummary(failure) {
  const causes = {
    'transport-error': ['transport-error'],
    'runtime-error': ['runtime-error'],
    'native-diagnostics': ['inventory-timeout', 'providers-timeout', 'native-diagnostics'],
  };
  if (
    failure?.phase !== 'settings-refresh' ||
    !Object.hasOwn(causes, failure.category) ||
    !causes[failure.category].includes(failure.cause)
  )
    return null;
  return { phase: 'settings-refresh', category: failure.category, cause: failure.cause };
}

export function qualifySettings(response, expectation) {
  assert.equal(response?.schemaVersion, 1);
  assert.equal(response.runtimeId, 'opencode');
  assert(!response.error, 'Provider settings returned a runtime error');
  const view = response.view;
  assert.equal(view?.runtimeId, 'opencode');
  assert(['ready', 'needs-auth'].includes(view.runtime?.state), 'Provider settings is incomplete');
  assert(Array.isArray(view.providers) && Array.isArray(view.configuredModels));
  assert(expectedCatalogDiagnostics(view.diagnostics), 'Settings diagnostics present');
  if (expectation?.kind === 'v2-catalog-only') {
    // The captured settings view carries no runtime version or path; identity is the status above.
    assert(typeof view.fallbackModel === 'string' && expectation.modelIds.includes(view.fallbackModel),
      'V2 settings requires a known catalog fallback model');
  }
  return {
    state: view.runtime.state,
    providers: view.providers.length,
    models: view.configuredModels.length,
  };
}

export async function verifyPackaged({
  root,
  data,
  evaluate,
  send,
  preloadScripts,
  scriptMetadata,
}) {
  const v2Repair = data.runtimeSetup === 'app-install-v2-repair';
  const v1Install = data.runtimeSetup === 'app-install';
  const coldInstall = (v2Repair || v1Install) && data.run === 'cold-install';
  assert(['cold', 'warm-1', 'warm-2', ...((v2Repair || v1Install) ? ['cold-install'] : []),
    ...(v2Repair ? ['support-repair', 'support-repair-restart'] : [])]
    .includes(data.run), 'Use the explicit packaged runner');
  const evidence = {
    passed: false,
    mode: 'packaged',
    run: data.run,
    artifact: data.artifact,
    startedAt: new Date().toISOString(),
    outcomes: {},
  };
  const save = (name, value) => writeFile(path.join(root, data.run, name), value);
  const shot = async (name) =>
    save(`${name}.png`, Buffer.from((await send('Page.captureScreenshot')).data, 'base64'));
  // Existing IPC may take 90s. Poll a promise instead of exceeding the CDP 15s request limit.
  const probe = async (name, expression, timeout = 120000) => {
    const outcome = (evidence.outcomes[name] = { startedAt: new Date().toISOString() });
    await evaluate(`window.__packagedProbe = {done:false}; Promise.resolve().then(() => (${expression}))
      .then(value => window.__packagedProbe={done:true,value}, error => window.__packagedProbe={done:true,error:String(error)}); void 0`);
    const deadline = Date.now() + timeout;
    do {
      const result = await evaluate('window.__packagedProbe');
      if (
        name === 'runtimeSetup' &&
        evidence.installerPublication.records.length < 120 &&
        Date.now() - evidence.installerPublication.lastSampleAt >= 1000
      ) {
        evidence.installerPublication.lastSampleAt = Date.now();
        try {
          evidence.installerPublication.records.push(await installerPublicationSnapshot(data));
        } catch {
          evidence.installerPublication.records.push({
            at: Date.now(),
            collectionFailed: true,
            holder: 'unknown',
          });
        }
      }
      if (result.done) {
        Object.assign(outcome, result, { completedAt: new Date().toISOString() });
        assert(!result.error, `${name}: ${result.error}`);
        return result.value;
      }
      await pause(250);
    } while (Date.now() < deadline);
    outcome.error = 'Bounded IPC observation timeout';
    throw new Error(`${name}: ${outcome.error}`);
  };
  let observe;
  try {
    try {
      observe = await installCatalogObservation(send, preloadScripts, data.artifact.archive.path);
      // The same preload bridge records passive reads before V2 installation or warm status.
      // Observe data only; no wrapped IPC method changes its result or error.
      if (v2Repair) await observe('globalThis.__packagedCatalogObservation.records = []; globalThis.__packagedCatalogObservation.active = true');
    } finally {
      evidence.scriptMetadata = scriptMetadata;
      evidence.preloadDiscovery = preloadScripts.map(({ scriptId, executionContextId }) => ({
        scriptId,
        executionContextId,
      }));
    }
    evidence.appVersion = await probe(
      'appReady',
      `(${waitForAppVersion.toString()})(() => window.electronAPI.getAppVersion())`,
      125000
    );
    await probe('invalidateDiscovery', 'window.electronAPI.cliInstaller.invalidateStatus()');
    const discovery = await probe(
      'discovery',
      'window.electronAPI.cliInstaller.getStatus({providerStatusMode:"defer"})'
    );
    assert(discovery.installed && !discovery.launchError, 'Selected Host resolution failed');
    // After a support repair the restarted Host re-verifies the repaired V2 graph before it
    // publishes the runtime source; until then its management catalog is held. Retry only that
    // exact refusal, only for this run and within a bounded window.
    // Hosted Windows re-hashes the repaired graph (about 24,600 files) far slower than other runners.
    const heldVersionStartedAt = Date.now();
    const heldVersionUntil = data.run === 'support-repair-restart'
      ? heldVersionStartedAt + (process.platform === 'win32' ? 300000 : 120000) : 0;
    const readOriginalVersion = async () => {
      for (let attempt = 1; ; attempt++) {
        await probe('invalidateVersion', 'window.electronAPI.openCodeRuntime.invalidateStatus("cache-only")');
        try {
          const value = await probe('opencodeVersion', 'window.electronAPI.openCodeRuntime.getStatus()');
          if (attempt > 1) evidence.heldVersionElapsedMs = Date.now() - heldVersionStartedAt;
          return value;
        } catch (error) {
          if (Date.now() >= heldVersionUntil ||
              error?.message !== 'opencodeVersion: Error: Provider management outcome unavailable') {
            if (attempt > 1) evidence.heldVersionElapsedMs = Date.now() - heldVersionStartedAt;
            throw error;
          }
          evidence.heldVersionReads = attempt;
          await pause(1000);
        }
      }
    };
    let version, v1Selection;
    evidence.host = await packagedHostProvenance(data, async () => {
      const health = await probe('hostHealth',
        'window.electronAPI.cliInstaller.getStatus({providerStatusMode:"defer"})', 10000);
      if (v1Install && !coldInstall) {
        version = await readOriginalVersion();
        v1Selection = await prepareV1InstalledSelection(data, version);
      }
      return health;
    });
    if (v1Selection) {
      await v1Selection.assertCurrent();
      evidence.v1Selection = { ...v1Selection.proof, main: evidence.host.main, host: evidence.host.host };
    } else version = await readOriginalVersion();
    if (coldInstall && v1Install)
      assert(!version.installed && version.source === 'missing', 'Published V1 cold profile must be empty');
    if (coldInstall && v2Repair) {
      assert(!version.installed && version.source === 'missing', 'Published V2 cold profile must be empty');
      assert(/^2\.\d+\.\d+$/.test(version.compatibleV2Version ?? ''),
        'An explicit V2 support-repair run requires an actually qualified V2 release');
      evidence.freshDefaultInstall = { requestedGeneration: 'v2',
        qualifiedV2Version: version.compatibleV2Version, observedVersion: null };
    }
    // Explicit future runner option only. This is the app's registry/integrity installer;
    // the harness never supplies a URL, runtime binary, manifest or credentials.
    if (
      !version.installed &&
      version.source === 'missing' &&
      ['app-install', 'app-install-v2-repair'].includes(data.runtimeSetup) &&
      coldInstall
    ) {
      evidence.installerPublication = {
        records: [],
        lastSampleAt: 0,
        progress: [],
        holder: 'unknown',
      };
      try {
        try {
          await evaluate(`window.__packagedInstallObservation = {records:[],overflow:false};
            window.__packagedInstallUnsubscribe = window.electronAPI.openCodeRuntime.onProgress((_event, status) => {
              (${observeInstallerProgress.toString()})(window.__packagedInstallObservation, status);
            }); void 0`);
        } catch {
          evidence.installerPublication.progressSubscriptionFailed = true;
        }
        // Default install is V1; the separate V2 repair scenario explicitly opts into V2.
        await probe('runtimeSetup',
          v2Repair
            ? 'window.electronAPI.openCodeRuntime.install({generation:"v2"})'
            : 'window.electronAPI.openCodeRuntime.install()', 180000);
      } finally {
        try {
          const progress = await evaluate(`(() => {
            window.__packagedInstallUnsubscribe?.(); window.__packagedInstallUnsubscribe = null;
            return window.__packagedInstallObservation; })()`);
          evidence.installerPublication.progress = progress?.records ?? [];
          evidence.installerPublication.progressOverflow = progress?.overflow ?? null;
        } catch {
          evidence.installerPublication.progressCollectionFailed = true;
        }
      }
      await probe(
        'invalidateInstalledVersion',
        'window.electronAPI.openCodeRuntime.invalidateStatus()'
      );
      version = await probe(
        'opencodeInstalledVersion',
        'window.electronAPI.openCodeRuntime.getStatus()'
      );
    }
    if (v2Repair && data.run === 'support-repair') {
      const before = await v2SupportSnapshot(data, 'none');
      assert.deepEqual(before.native, data.supportRepair?.before?.native,
        'Native selection changed before support-only repair');
      assert.deepEqual(before.receipt, data.supportRepair?.before?.receipt,
        'Support selection changed before support-only repair');
      await probe('supportRepair',
        'window.electronAPI.openCodeRuntime.install({generation:"v2",supportOnly:true})', 180000);
      await probe('invalidateRepairedVersion', 'window.electronAPI.openCodeRuntime.invalidateStatus()');
      version = await probe('opencodeRepairedVersion', 'window.electronAPI.openCodeRuntime.getStatus()');
    }
    if (v2Repair) {
      assert(version.installed && /^2\.\d+\.\d+$/.test(version.version) && version.v2Support === 'ready',
        'Published native V2 and support must be ready');
      evidence.v2Support = data.run.startsWith('support-repair')
        ? await verifyV2SupportRepair(data, data.run === 'support-repair-restart')
        : await v2SupportSnapshot(data);
      if (coldInstall) {
        assert.equal(evidence.v2Support.engineVersion, evidence.freshDefaultInstall.qualifiedV2Version,
          'Explicit V2 install changed the qualified execution engine');
        evidence.freshDefaultInstall.observedVersion = version.version;
        evidence.freshDefaultInstall.observedEngineVersion = evidence.v2Support.engineVersion;
      }
      assert.equal(version.version, evidence.v2Support.native.version);
      if (coldInstall) {
        assert.equal(version.binaryPath.toLowerCase(), evidence.v2Support.native.binaryPath.toLowerCase());
      } else {
        assertV2InstalledSelection(data.coldInstallation, version, evidence.v2Support,
          { restartPending: data.run === 'support-repair' });
        if (data.run === 'cold') {
          evidence.coldRestart = verifyV2ColdRestart(data.coldInstallation, evidence);
          evidence.freshDefaultInstall = data.coldInstallation.freshDefaultInstall;
        }
      }
    }
    const selectedVersion = v1Selection?.proof.version ?? version.version;
    if (!v2Repair && data.runtimeSetup === 'app-install') {
      assert.equal(selectedVersion, DEFAULT_HOST_OPENCODE_V1_INSTALL_VERSION,
        'Default packaged installation must use the qualified OpenCode V1 bootstrap');
    }
    evidence.selectedRuntime = version;
    if (version.binaryPath) evidence.opencode = await runtimeProvenance(version, data, 'opencode');
    else if ((v2Repair || v1Install) && !coldInstall) {
      // Re-read the exact app-managed binary from the retained installation status.
      // The current selected Host status above remains unchanged and must be ready.
      evidence.opencode = await runtimeProvenance(data.coldInstallation.status, data, 'opencode');
      if (v2Repair) assert.equal(evidence.opencode.sha256, evidence.v2Support.native.sha256);
    }
    assert(evidence.opencode, 'Managed OpenCode binary provenance missing');
    evidence.managedRuntime = JSON.parse(
      await readFile(path.join(data.userData, 'data/runtimes/opencode/current.json'), 'utf8')
    );
    assert.equal(
      evidence.managedRuntime.binaryPath.toLowerCase(),
      evidence.opencode.path.toLowerCase()
    );
    assert.equal(evidence.managedRuntime.version, selectedVersion);
    assert(
      evidence.managedRuntime.integrity &&
        evidence.managedRuntime.platformPackage !== 'diagnostics-fixture'
    );
    if (v1Install) {
      evidence.installedManifest = await fingerprint(
        path.join(data.userData, 'data/runtimes/opencode/current.json')
      );
      evidence.installedFiles = await captureV1InstalledFiles(evidence.opencode, evidence.installedManifest);
      if (!coldInstall) {
        await v1Selection.assertCurrent();
        assertV1InstalledSelection(data.coldInstallation, version, evidence);
        if (data.run === 'cold')
          evidence.coldRestart = verifyV1ColdRestart(data.coldInstallation, evidence);
      }
    }
    assert.equal(
      await readFile(data.projectSentinel, 'utf8'),
      'preserve-existing-project\n',
      'Existing project sentinel changed before status'
    );
    if (coldInstall) {
      evidence.installationCompleted = true;
      if (v2Repair) retainV2ColdInstallation(evidence);
      else retainV1ColdInstallation(evidence);
      await shot('installed-restart-required');
      return; // passed stays false; the runner must stop/drain before the full cold run.
    }
    if (v2Repair && data.run === 'support-repair' && version.state === 'failed') {
      // The repaired support is verified above, and the selection check accepted only the explicit
      // restart instruction; support-repair-restart proves it ready through full qualification.
      evidence.qualification = 'support-repair-restart-pending';
      evidence.providerQualified = false;
      await shot('support-repair-restart-required');
      evidence.passed = true;
      return;
    }
    assert(
      version.installed && selectedVersion && version.state === 'ready' && !version.error,
      'OpenCode version failed/missing; cold setup requires explicit --runtime-setup app-install'
    );
    if (v2Repair) {
      // Prove a real app-installed V2 zero before any explicit project-status,
      // directory-readiness or Settings call could seed the Dashboard cache.
      const started = Date.now();
      const proof = (evidence.v2ColdDashboardCount = {
        expected: 0, observed: null, runtimeVersion: version.version,
        elapsedMs: null, settingsVisited: false, passiveModelReads: null,
        passiveConnectedSummaries: null, independentConnected: null, passed: false,
      });
      try {
        const deadline = Date.now() + 120000;
        while (Date.now() < deadline) {
          let view;
          try {
            view = await evaluate(`(() => {
              const count = [...document.querySelectorAll('[data-testid="dashboard-opencode-provider-count"]')]
                .find((el) => el.getClientRects().length);
              const dashboard = [...document.querySelectorAll('[data-testid="dashboard-manage-providers"]')]
                .some((el) => el.getClientRects().length);
              const settings = [...document.querySelectorAll('[data-testid="provider-settings-page"]')]
                .some((el) => el.getClientRects().length);
              return { dashboard, settings, countVisible: Boolean(count),
                countText: count?.textContent ?? '' };
            })()`);
          } catch {
            // A renderer context change cannot establish a verified zero.
          }
          if (view?.settings) {
            proof.settingsVisited = true;
            break;
          }
          if (view?.dashboard && view.countVisible &&
              hasExactVisibleOpenCodeCount(view.countText, 0)) {
            proof.observed = 0;
            break;
          }
          await pause(500);
        }
        proof.elapsedMs = Date.now() - started;
        await shot('v2-cold-dashboard-connected-count');
        assert(!proof.settingsVisited, 'Settings visited before V2 Dashboard count evidence');
        assert.equal(proof.observed, 0,
          'Cold installed V2 Dashboard did not show the verified zero connection count');
        const traffic = await observe('globalThis.__packagedCatalogObservation');
        assert(!traffic.overflow, 'Cold V2 preload IPC observation overflow');
        proof.passiveModelReads = traffic.records.filter((r) => r.method === 'loadModels').length;
        proof.passiveConnectedSummaries = traffic.records.filter((r) =>
          r.method === 'loadProviderDirectory' && r.input?.summary === true &&
          r.input?.filter === 'connected' && r.input?.runtimeId === 'opencode'
        ).length;
        assert.equal(proof.passiveModelReads, 0, 'Cold Dashboard initiated model inventory');
        // This corroborating read happens only AFTER the rendered count was proven.
        const response = await probe('v2IndependentConnectedSourceSummary',
          'window.electronAPI.runtimeProviderManagement.loadProviderDirectory({runtimeId:"opencode",projectPath:null,summary:true,filter:"connected",query:null,limit:100,cursor:null,refresh:false})',
          125000);
        proof.independentConnected = verifyCompleteConnectedSourceSummary(response, 0);
        proof.passed = true;
      } finally {
        await save('v2-cold-connected-count.json', JSON.stringify(proof, null, 2));
        // The later Settings refresh measures only its own calls, never the
        // pre-Settings connected-summary proof (refresh:false/filter:connected).
        await observe('globalThis.__packagedCatalogObservation.records = []; globalThis.__packagedCatalogObservation.active = false');
      }
    }

    evidence.projectStatus = { path: data.project, sentinel: data.projectSentinel, attempts: [] };
    const projectStatuses = [];
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await probe(
        `projectStatus-${attempt + 1}`,
        `window.electronAPI.cliInstaller.getProviderStatus("opencode", {projectPath:${JSON.stringify(data.project)}})`,
        125000
      );
      evidence.projectStatus.attempts.push(qualifyProjectStatus(response));
      projectStatuses.push(response);
      assert.equal(
        await readFile(data.projectSentinel, 'utf8'),
        'preserve-existing-project\n',
        'Existing project sentinel changed during status'
      );
    }
    const catalogExpectation = qualifyCatalogReadExpectation(
      version, evidence.opencode, evidence.managedRuntime, projectStatuses
    );
    evidence.catalogExpectation = catalogExpectation ?? { kind: 'strict' };
    await probe('invalidateSummary', 'window.electronAPI.cliInstaller.invalidateStatus()');
    evidence.hostSummary = await packagedHostProvenance(data, () => probe(
      'statusSnapshot',
      'window.electronAPI.cliInstaller.getStatus({providerStatusMode:"defer"})'
    ));
    // Discovery intentionally returns deferred provider placeholders. Await the same
    // scoped summary API used by renderer status checks, not the aggregate snapshot.
    const provider = await probe(
      'summary',
      'window.electronAPI.cliInstaller.getProviderStatus("opencode")'
    );
    evidence.summaryQualification = qualifySummary(provider);

    // The UI can be ready while its source directory still reports capabilities_pending.
    // Share the existing bootstrap-settle budget with an independent readiness read.
    const bootstrapDeadline = Date.now() + 120000;
    await waitForSettledDirectory(
      (remaining, attempt) =>
        probe(
          `directoryReady:${attempt}`,
          'window.electronAPI.runtimeProviderManagement.loadProviderDirectory({runtimeId:"opencode",projectPath:null,summary:true,filter:"all",limit:100,cursor:null,refresh:true})',
          remaining
        ),
      bootstrapDeadline - Date.now(),
      catalogExpectation
    );
    // Open the existing full provider controls through the compact dashboard.
    await enterProviderSettings(evaluate, send);
    // The preparation gate subsumes the warm-start catalog/refresh-control polling:
    // it rejects disabled/hidden/zero-size/disconnected controls and loading/empty
    // catalogs with a bounded budget and a recorded reason.
    const preparation = await waitForPackagedRefreshPreparation(() =>
      evaluate(`({catalog: ${catalogState}, control:
        (${packagedRefreshControlState.toString()})(${refreshControl})})`)
    );
    evidence.ui = { before: preparation.catalog, preparation, transitions: [] };
    evidence.ui.startedAt = new Date().toISOString();
    assert(
      preparation.ready,
      `Dashboard refresh preparation unavailable: ${preparation.lastReason}`
    );
    await observe('globalThis.__packagedCatalogObservation.active = true');
    try {
      await clickControl(evaluate, send, refreshControl);
      let loading = false;
      let completed;
      for (let i = 0; i < 960; i++) {
        const current = await evaluate(catalogState);
        if (current?.state !== evidence.ui.transitions.at(-1)?.state)
          evidence.ui.transitions.push({ ...current, at: Date.now() });
        if (current?.state === 'loading') loading = true;
        const snapshot = await observe('globalThis.__packagedCatalogObservation');
        assert(!snapshot.overflow, 'UI completion observation overflow/failure');
        if (refreshSettled(snapshot, current)) {
          completed = current;
          break;
        }
        await pause(250);
      }
      evidence.ui.observedLoading = loading;
      evidence.ui.completed = completed;
      const observation = await observe('globalThis.__packagedCatalogObservation');
      evidence.ui.requests = observation.records;
      assert(!observation.overflow, 'UI completion observation overflow/failure');
      assert(completed?.state === 'ready', 'UI did not complete a successful catalog refresh');
      assert(!completed.diagnostics?.message, 'UI catalog diagnostics fail qualification');
      evidence.ui.inventory = await qualifyUIRefresh(observation.records, completed, catalogExpectation);
      // The re-check must refresh the Providers & plans grid too, through the shared read.
      assert.equal(
        evidence.ui.inventory.sharedDirectoryReads,
        1,
        'Providers & plans grid did not refresh with the catalog'
      );
      evidence.qualification = evidence.ui.inventory.modelIds.length
        ? 'provider-inventory'
        : 'transport-only';
      evidence.providerQualified = evidence.qualification === 'provider-inventory';
    } finally {
      await observe('globalThis.__packagedCatalogObservation.active = false');
    }

    // Separate fresh main API attempts corroborate source/model payloads. Never injected
    // into UI state or claimed to carry the UI attempt's report IDs.
    const entries = await collectPages(async (cursor, page) => {
      const input = {
        runtimeId: 'opencode',
        projectPath: null,
        summary: true,
        filter: 'all',
        limit: 100,
        refresh: true,
        cursor,
      };
      const response = await probe(
        `directory:${page}`,
        `window.electronAPI.runtimeProviderManagement.loadProviderDirectory(${JSON.stringify(input)})`
      );
      assertSettledDirectoryPage(response.directory, catalogExpectation);
      return response;
    }, 'directory');
    const sources = entries
      .filter(
        (e) =>
          e.providerId.trim().toLowerCase() === 'opencode' ||
          (e.state !== 'ignored' && (e.state === 'connected' || e.metadata?.configuredAuthless))
      )
      .map((e) => e.providerId.trim().toLowerCase());
    if (entries.length) assert(sources.includes('opencode'), 'No actual OpenCode source');
    const uiSources = new Set(
      evidence.ui.requests.filter((r) => r.method === 'loadModels').map((r) => r.input.providerId)
    );
    assert.deepEqual(
      [...uiSources].sort(),
      [...new Set(sources)].sort(),
      'UI source inventory differs from fresh directory'
    );
    evidence.sources = [];
    const freshModelIds = [];
    for (const source of new Set(sources)) {
      const input = {
        runtimeId: 'opencode',
        providerId: source,
        projectPath: null,
        refresh: true,
        limit: null,
      };
      const models = await collectPages(
        (cursor, page) =>
          probe(
            `models:${source}:${page}`,
            `window.electronAPI.runtimeProviderManagement.loadModels(${JSON.stringify({ ...input, cursor })})`
          ),
        'models',
        source
      );
      evidence.sources.push({ source, modelCount: models.length });
      for (const model of models) {
        assert(!/\s/.test(model.modelId), 'Invalid model identifier');
        assert(
          !model.modelId.includes('/') || model.modelId.startsWith(`${source}/`),
          'Foreign model source'
        );
        freshModelIds.push(
          model.modelId.includes('/') ? model.modelId : `${source}/${model.modelId}`
        );
      }
    }
    evidence.catalogSnapshotComparison = compareCatalogSnapshots(
      evidence.ui.inventory,
      freshModelIds
    );
    assert.equal(
      await evaluate(
        `document.querySelector('[data-testid="opencode-catalog-error"], [data-testid="opencode-version-diagnostics"]')?.innerText || ''`
      ),
      ''
    );
    await shot('dashboard');
    // Native preload -> IPC -> compact runtime view, repeated in each cold/warm run.
    // This supplements the UI catalog check; it does not claim settings UI coverage.
    evidence.settings = [];
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await probe(
        `settings-${attempt + 1}`,
        'window.electronAPI.runtimeProviderManagement.loadView({runtimeId:"opencode",projectPath:null})',
        95000
      );
      evidence.settings.push(qualifySettings(response, catalogExpectation));
    }
    await observe(
      'globalThis.__packagedCatalogObservation.records = []; globalThis.__packagedCatalogObservation.active = true'
    );
    await clickControl(
      evaluate,
      send,
      `document.querySelector('[data-testid="runtime-manage-opencode"]')`
    );
    const settingsPreparation = await waitForPackagedRefreshPreparation(
      async () => {
        const sample = await evaluate(`(${packagedSettingsPreparationState.toString()})(document,
        ${packagedRefreshControlState.toString()})`);
        const requests = await observe('globalThis.__packagedCatalogObservation');
        const observation = packagedSettingsRequestObservation(requests);
        return { ...sample, requests: observation, requestsSettled: observation.settled };
      },
      { phase: 'settings' }
    );
    evidence.settingsPreparation = settingsPreparation;
    assert(
      settingsPreparation.ready,
      `Settings preparation unavailable: ${settingsPreparation.lastReason}`
    );
    await observe('globalThis.__packagedCatalogObservation.records = []');
    evidence.settingsRefreshClick = [];
    await clickControl(
      evaluate,
      async (method, params) => {
        if (method === 'Input.dispatchMouseEvent') {
          try {
            const geometry = await evaluate(`(() => {
            const target = document.querySelector('[role="dialog"] [data-testid="runtime-provider-refresh-catalog"]');
            const hit = document.elementFromPoint(${JSON.stringify(params.x)}, ${JSON.stringify(params.y)});
            const describe = node => { if (!node) return null; const r = node.getBoundingClientRect();
              const style = getComputedStyle(node); return {tag:node.tagName, id:node.id.slice(0,128),
                testId:node.getAttribute('data-testid')?.slice(0,128), role:node.getAttribute('role')?.slice(0,64),
                disabled:Boolean(node.disabled), rect:{x:r.x,y:r.y,width:r.width,height:r.height},
                display:style.display, visibility:style.visibility, pointerEvents:style.pointerEvents}; };
            return {at:Date.now(), target:describe(target), hit:describe(hit), hitWithinTarget:Boolean(target && hit && target.contains(hit))};
          })()`);
            evidence.settingsRefreshClick.push({
              type: params.type,
              x: params.x,
              y: params.y,
              ...geometry,
            });
          } catch {
            evidence.settingsRefreshClick.push({ type: params.type, observationFailed: true });
          }
        }
        return send(method, params);
      },
      `document.querySelector('[role="dialog"] [data-testid="runtime-provider-refresh-catalog"]:not(:disabled)')`,
      async (readPoint) => {
        // React may remount/disable the control after the earlier preparation.
        // Poll only before any mouse event; never retry an emitted click.
        const clickPreparation = await waitForPackagedRefreshPreparation(async () => {
          const sample = await evaluate(`(${packagedSettingsPreparationState.toString()})(document,
            ${packagedRefreshControlState.toString()})`);
          const requests = await observe('globalThis.__packagedCatalogObservation');
          const point = await readPoint();
          return { ...sample, point,
            control: point ? sample.control : { ...sample.control, present: false },
            // The observation buffer was explicitly cleared above; zero new requests is settled.
            requestsSettled: requests.overflow === false && Array.isArray(requests.records) &&
              requests.records.every(record => record.completedAt && record.response && !record.error && !record.response.error),
          };
        }, { phase: 'settings' });
        evidence.settingsClickPreparation = clickPreparation;
        assert(clickPreparation.ready, `Settings click unavailable: ${clickPreparation.lastReason}`);
        return clickPreparation.point;
      }
    );
    let settingsRendered = false;
    for (let attempt = 0; attempt < 360; attempt++) {
      const requests = await observe('globalThis.__packagedCatalogObservation');
      evidence.settingsRefresh = requests.records;
      const now = await observe('Date.now()');
      const settled = settingsRefreshSettled(requests, now, 500, catalogExpectation);
      evidence.settingsRefreshObservation = {
        attempt,
        at: now,
        ready: null,
        settled,
        overflow: requests.overflow,
        recordsCount: requests.records.length,
      };
      const ready =
        await evaluate(`Boolean(document.querySelector('[role="dialog"] [data-testid="runtime-provider-catalog-list"]'))
        && Boolean(document.querySelector('[role="dialog"] [data-testid="runtime-provider-refresh-catalog"]:not(:disabled)'))
        && !document.querySelector('[role="dialog"] [data-testid="runtime-provider-loading-skeleton"]')`);
      evidence.settingsRefreshObservation.ready = ready;
      const failure = settingsRefreshFailure(requests, catalogExpectation);
      if (failure) {
        evidence.settingsRefreshFailure = failure;
        throw new Error(`Settings refresh completed with ${failure.category}: ${failure.cause}`);
      }
      if (ready && settled) {
        settingsRendered = true;
        break;
      }
      await pause(250);
    }
    await shot('provider-settings');
    assert(settingsRendered, 'Provider settings dialog did not finish loading');
    assert(
      !(await evaluate(
        `Boolean(document.querySelector('[role="dialog"] [data-testid="runtime-provider-directory-error"], [role="dialog"] [data-testid="runtime-provider-error"]'))`
      )),
      'Provider settings dialog displays an error'
    );
    evidence.settingsDialog = { rendered: true, completedAt: new Date().toISOString() };
    evidence.passed = true;
  } catch (error) {
    evidence.error = String(error);
    try {
      await shot('failure');
    } catch (capture) {
      evidence.screenshotError = String(capture);
    }
    try {
      const alert = `document.querySelector('[data-testid="opencode-catalog-error"], [data-testid="opencode-version-diagnostics"]')`;
      evidence.failureUI = await evaluate('document.body.innerText');
      if (await evaluate(`Boolean(${alert})`)) {
        const previousClipboard = await evaluate('navigator.clipboard.readText()');
        await clickControl(evaluate, send, `${alert}.querySelector('button')`);
        let copied = '';
        for (let i = 0; i < 30; i++) {
          if ((await evaluate(`${alert}.querySelector('button').innerText`)).includes('Copied')) {
            copied = await evaluate('navigator.clipboard.readText()');
            break;
          }
          await pause(100);
        }
        await save('clipboard.txt', copied);
        assert.notEqual(copied, previousClipboard, 'Clipboard retained a previous report');
        const logs = await readFile(path.join(data.userData, 'logs/app-errors.ndjson'), 'utf8');
        evidence.reportIds = correlateReport(copied, logs);
        await save(
          'correlated-log.ndjson',
          logs
            .split('\n')
            .filter((line) => evidence.reportIds.some((id) => line.includes(id)))
            .join('\n')
        );
      } else evidence.clipboardUnavailable = 'No diagnostic alert/copy control';
    } catch (capture) {
      evidence.clipboardError = String(capture);
    }
    try {
      // TEST-only: the existing closed Host OpenCode diagnostics (namespace + message), last 80 rows.
      const logs = await readFile(path.join(data.userData, 'logs/app-errors.ndjson'), 'utf8');
      const rows = logs.split('\n').flatMap((line) => {
        try {
          const row = JSON.parse(line);
          return typeof row?.namespace === 'string' && /^(?:Host:(?:OpenCode|Management|RuntimeSource|UnexpectedHold)|RuntimeProvider:Management|Feature:AgentBackendConnections)/.test(row.namespace)
            ? [{ namespace: row.namespace, message: String(row.message ?? '').slice(0, 400) }] : [];
        } catch { return []; }
      });
      // Catalog request stages repeat per poll. The Host reports only its first 32 catalog failures, so
      // keep the first 30 failure phases, the last 10 ordinary stages and the last 50 other rows.
      const stage = (row) => row.message.startsWith('OpenCode catalog request stage');
      const ordinary = /"phase":"(?:main-admitted|queued|joined|started|returned)"/;
      const stages = rows.filter((row) => stage(row) && ordinary.test(row.message));
      const failures = rows.filter((row) => stage(row) && !ordinary.test(row.message));
      // The Host names at most 32 unexpected holds per process; keep them all, they name the cause.
      const holds = rows.filter((row) => row.namespace === 'Host:UnexpectedHold');
      const others = rows.filter((row) => !stage(row) && row.namespace !== 'Host:UnexpectedHold');
      await save('host-opencode-diagnostics.ndjson',
        [...holds.slice(0, 64), ...others.slice(-50), ...failures.slice(0, 30), ...stages.slice(-10)]
          .map((row) => JSON.stringify(row)).join('\n'));
      evidence.hostOpenCodeDiagnosticRows = rows.length;
    } catch (capture) {
      evidence.hostOpenCodeDiagnosticsError = String(capture).slice(0, 200);
    }
    throw error;
  } finally {
    if (observe) {
      try {
        await observe('globalThis.__packagedCatalogObservation.active = false');
      } catch (error) {
        evidence.observerCleanupError = String(error);
      }
    }
    evidence.completedAt = new Date().toISOString();
    await save('evidence.json', JSON.stringify(evidence, null, 2));
  }
}
