import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstat, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { projectRepositoryBoardToInflight } from '@pr-monitor/core';

import { desktopJsLiteral } from './desktopJsLiteral.ts';
import {
  assertNativeHistorySurvived,
  assertRestoredHistory,
  captureNativeHistoryGraph,
  historyRunFacts,
  waitForNativeHistory,
} from './history-scenario.ts';
import { captureLocalRestartHistory } from './local-history-scenario.ts';
import { PR_DEFINITION_BLOB, workflowDefinitionCommit } from './provider-actions-fixture.ts';
import { ETA_PR } from './provider-board-fixture.ts';
import {
  boardRoot,
  hostButton,
  javascriptStringLiteral,
  projectSection,
  readBoard,
  refresh,
} from './scenario.ts';
import { isRecord, pause, VisualBoard } from './visual-driver.ts';

import type { InflightEstimateLog } from '@pr-monitor/core';
import type { LocalRestartInput } from './local-history-scenario.ts';
import type { NativeScenario } from './scenario.ts';

const etaPrRowSelector = javascriptStringLiteral(`[data-pr="${ETA_PR}"]`);
const etaPrForecastEndSelector = javascriptStringLiteral(`[data-pr="${ETA_PR}"] .proj-end`);
const etaPrOpenPullRequestSelector = javascriptStringLiteral(
  `section[aria-label="Pull requests"] button[aria-label^="Open pull request #${ETA_PR}:"]`
);
const etaPrTimelineSelector = javascriptStringLiteral(
  `section[aria-label="Timeline for pull request #${ETA_PR}"]`
);
const etaPrGutterTitleSelector = javascriptStringLiteral(`[data-pr="${ETA_PR}"] .gutter .title`);
const etaPrForecastPanelSelector = javascriptStringLiteral(`[aria-label="PR ${ETA_PR}"] .forecast`);
const etaPrForecastHollowSelector = javascriptStringLiteral(
  `[aria-label="PR ${ETA_PR}"] .forecast .hollow`
);
const etaPrCloseSelector = javascriptStringLiteral(
  `[aria-label="PR ${ETA_PR}"] [aria-label="Close"]`
);

/** Only the owned TEST preference and session-directory metadata; never other storage values. */
async function restartStorageDiagnostic(
  s: NativeScenario,
  userData: string,
  preferenceKey: string
) {
  const observed = await s
    .client()
    .evaluate(
      `(()=>({url:location.href,origin:location.origin,prefs:localStorage.getItem(${desktopJsLiteral(preferenceKey)}),keyCount:localStorage.length}))()`
    );
  assert(isRecord(observed) && typeof observed.url === 'string');
  const value = observed.prefs;
  const storage = [];
  for (const directory of ['Local Storage/leveldb', 'Partitions/dev/Local Storage/leveldb']) {
    try {
      const entry = await lstat(path.join(userData, directory));
      storage.push({
        directory,
        exists: true,
        isDirectory: entry.isDirectory(),
        isSymbolicLink: entry.isSymbolicLink(),
        modifiedAt: entry.mtimeMs,
      });
    } catch (error) {
      if (!isRecord(error) || error.code !== 'ENOENT') throw error;
      storage.push({ directory, exists: false });
    }
  }
  return {
    protocol: new URL(observed.url).protocol,
    documentUrlSha256: createHash('sha256').update(observed.url).digest('hex'),
    origin: observed.origin === 'null' ? 'null' : new URL(observed.url).origin,
    preferencePresent: typeof value === 'string',
    preferenceSha256:
      typeof value === 'string' ? createHash('sha256').update(value).digest('hex') : null,
    preferenceBytes: typeof value === 'string' ? Buffer.byteLength(value) : 0,
    localStorageKeyCount: observed.keyCount,
    storage,
  };
}

async function ledgers(directory: string): Promise<{ file: string; value: InflightEstimateLog }[]> {
  const files = await readdir(directory).catch((error: unknown) => {
    if (isRecord(error) && error.code === 'ENOENT') return [];
    throw error;
  });
  return Promise.all(
    files
      .filter((file) => /^[a-f0-9]{64}\.json$/.test(file))
      .map(async (file) => {
        const value: unknown = JSON.parse(await readFile(path.join(directory, file), 'utf8'));
        assert(
          isRecord(value) &&
            value.version === 1 &&
            Array.isArray(value.open) &&
            Array.isArray(value.scored) &&
            Array.isArray(value.sampled)
        );
        return { file, value: value as unknown as InflightEstimateLog };
      })
  );
}

async function waitLedger(directory: string, predicate: (log: InflightEstimateLog) => boolean) {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const match = (await ledgers(directory)).find((ledger) => predicate(ledger.value));
    if (match) return match;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error('Actual mounted board did not record/score its displayed forecast');
}

async function waitForNativeReadsToSettle(s: NativeScenario): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    const pending = new Set<string>();
    for (const event of await s.audit()) {
      if (
        !isRecord(event) ||
        event.provider !== 'native-board-read' ||
        typeof event.requestId !== 'string'
      )
        continue;
      if (event.event === 'started') pending.add(event.requestId);
      else pending.delete(event.requestId);
    }
    if (pending.size === 0) return;
    await pause(150);
  }
  throw new Error('Native board reads did not settle before process restart');
}

function outerScrollGeometry(): string {
  return `(()=>{const outer=${projectSection()},root=${boardRoot()},row=root?.querySelector(${etaPrRowSelector}),scroller=root?.querySelector('.scroller');if(!outer||!root||!row||!scroller)return null;const box=e=>{const r=e.getBoundingClientRect();return{top:r.top,bottom:r.bottom,left:r.left,right:r.right,width:r.width,height:r.height};},o=box(outer),b=box(root),r=box(row),v=box(scroller),top=Math.max(0,o.top+outer.clientTop),bottom=Math.min(innerHeight,o.top+outer.clientTop+outer.clientHeight);return{outer:o,board:b,row:r,scroller:v,scrollTop:outer.scrollTop,clipTop:top,clipBottom:bottom,offscreen:r.bottom<=top||r.top>=bottom,insideOwnScroller:r.height>0&&r.width>0&&r.bottom>v.top&&r.top<v.bottom,documentVisible:!document.hidden};})()`;
}

async function withholdOffscreenForecast(
  s: NativeScenario,
  directory: string,
  matches: (estimate: InflightEstimateLog['open'][number]) => boolean
) {
  assert(
    !(await ledgers(directory)).some(
      ({ value }) => value.open.some(matches) || value.scored.some(matches)
    ),
    'ETA execution already has a displayed observation before its visibility test'
  );
  const inspector = `Array.from((${projectSection()})?.querySelectorAll('button[aria-expanded]')??[]).find(e=>e.textContent?.includes('Detailed PR inspector'))`;
  if ((await s.client().evaluate(`(${inspector})?.getAttribute('aria-expanded')`)) !== 'true')
    await s.click(inspector);
  await s.click(`(${projectSection()})?.querySelector(${etaPrOpenPullRequestSelector})`);
  await s
    .client()
    .waitFor(
      `(${projectSection()})?.querySelector(${etaPrTimelineSelector})`,
      'real selected inspector supplies native outer-scroll content'
    );
  await s
    .client()
    .evaluate(`(()=>{const outer=${projectSection()};outer.scrollTop=outer.scrollHeight;})()`);
  await s
    .client()
    .waitFor(
      `(${outerScrollGeometry()})?.offscreen===true && (${outerScrollGeometry()})?.insideOwnScroller===true`,
      'forecast row is clipped by the actual host outer scroller while still inside its own board scroller'
    );
  const before = await s.client().evaluate(outerScrollGeometry());
  const auditStart = (await s.audit()).length;
  const startedAt = new Date(Date.now() - 30_000).toISOString();
  await s.phase('eta-running', { etaStartedAt: startedAt });
  // Let the real 15-second host poll publish the new generation without bringing Refresh into view.
  await s
    .client()
    .waitFor(
      `${boardRoot()}?.querySelector(${etaPrForecastEndSelector}) && ${hostButton('Refresh')}?.disabled===false`,
      'a new running forecast is rendered by the native poll while its outer pane remains scrolled away',
      90_000
    );
  await pause(5500); // Include one real five-second board clock tick and the asynchronous ledger write path.
  const hidden = await s.client().evaluate(outerScrollGeometry());
  assert(
    isRecord(hidden) &&
      hidden.offscreen === true &&
      hidden.insideOwnScroller === true &&
      hidden.documentVisible === true,
    'The forecast became visible before the negative acknowledgement check'
  );
  assert(
    (await s.audit())
      .slice(auditStart)
      .some(
        (event) =>
          isRecord(event) &&
          event.operation === 'RepositoryBoardInventory' &&
          event.phase === 'eta-running'
      ),
    'No real source read produced the offscreen forecast generation'
  );
  assert(
    !(await ledgers(directory)).some(
      ({ value }) => value.open.some(matches) || value.scored.some(matches)
    ),
    'An offscreen native board acknowledged its new forecast as displayed'
  );
  await s.client().screenshot(path.join(s.output, 'e09-offscreen-forecast.png'));
  const revealedAt = Date.now();
  await s.client().evaluate(`(${boardRoot()}).scrollIntoView({block:'start',inline:'nearest'})`);
  await s
    .client()
    .waitFor(
      `(${outerScrollGeometry()})?.offscreen===false && (${outerScrollGeometry()})?.insideOwnScroller===true`,
      'same mounted forecast returns inside the native outer viewport'
    );
  return {
    startedAt,
    revealedAt,
    before,
    hidden,
    visible: await s.client().evaluate(outerScrollGeometry()),
  };
}

// Zoom only when the known opened marker occludes the forecast-end hit target.
// Do not retry unrelated pointer errors or replace native input with DOM events.
async function hoverForecastEnd(board: VisualBoard, target: string): Promise<void> {
  for (let step = 0; step <= 14; step++) {
    try {
      // A narrow native window can leave the forecast under the sticky row
      // gutter even though scrollIntoView considers it inside the scroller.
      // Pan with real input before probing and hovering the visible target.
      await board.revealTimelineTarget(target);
      await board.point(target, 'hover');
      return;
    } catch (error) {
      if (
        step === 14 ||
        !(error instanceof assert.AssertionError) ||
        !error.message.startsWith('Visual interaction is occluded/outside the pane:') ||
        typeof error.actual !== 'string' ||
        !/\bmarker-opened\b/.test(error.actual)
      )
        throw error;
    }
    if (step === 0) await board.click(board.element('.corner'));
    await board.zoomInAndCenterNow();
  }
}

/** The positive path never calls observeProjection directly: only the mounted original board may acknowledge it. */
export async function qualifyObservedAccuracy(
  s: NativeScenario,
  input: {
    userData: string;
    headSha: string;
    workflowDefinitions: boolean;
    local: LocalRestartInput;
    openProject(): Promise<void>;
    restart(): Promise<{ previousPid: number; nextPid: number; readsBeforeLaunch: number }>;
  }
): Promise<string[]> {
  const directory = path.join(input.userData, 'data', 'pr-monitor-accuracy');
  const runKey = JSON.stringify(['TEST-repository-node', 8, 90, 1, input.headSha, 'checks']);
  const matches = (estimate: InflightEstimateLog['open'][number]) =>
    estimate.kind === 'checks' &&
    estimate.pr === ETA_PR &&
    estimate.repositoryId === 'TEST-repository-node' &&
    estimate.headSha === input.headSha &&
    estimate.runKey === runKey;
  await s.phase('eta-ready', { etaStartedAt: new Date(Date.now() - 30_000).toISOString() });
  // A fresh mounted view starts with a completed run and no forecast, so the two-minute sampler cannot mask a false offscreen acknowledgement.
  await input.openProject();
  await s
    .client()
    .waitFor(
      `${boardRoot()}?.querySelector(${etaPrRowSelector}) && !${boardRoot()}?.querySelector('.proj-end')`,
      'completed source run has no pending forecast before the visibility test'
    );
  const visibility = await withholdOffscreenForecast(s, directory, matches);
  const { startedAt } = visibility;
  // Read the ledger before any independent board witness can retire the generation mounted by the renderer.
  const open = await waitLedger(directory, (log) => log.open.some(matches));
  const estimate = open.value.open.find(matches)!;
  assert(
    estimate.displayedAt >= visibility.revealedAt,
    'The forecast was recorded before it returned onscreen'
  );
  const running = await readBoard(s, 'observed-pr-forecast');
  const run = running.pullRequests
    .find((pull) => pull.number === ETA_PR)
    ?.ci?.runs.find((item) => item.id === 90);
  assert(run && run.id === 90 && run.attempt === 1 && run.headSha === input.headSha);
  const span = projectRepositoryBoardToInflight(running)
    .prs.find((pull) => pull.number === ETA_PR)
    ?.spans.find((item) => item.kind === 'checks' && item.current === true);
  assert(span);
  if (input.workflowDefinitions) {
    assert(run.definition);
    assert.equal(run.definition.blobSha, PR_DEFINITION_BLOB);
    assert.equal(run.definition.commitSha, workflowDefinitionCommit('fixture', 90));
    assert.equal(run.definition.runBinding?.headSha, input.headSha);
    assert.equal(span.stageHistory?.sampleCount, 2);
    assert(
      span.calibration &&
        span.calibration.sampleCount > 0 &&
        span.calibration.errorBandSeconds !== null
    );
  } else {
    assert.equal(run.definition, undefined, 'Device Flow acquired a private workflow definition');
    assert.equal(span.workflow, null);
    assert.equal(span.historyKey, null);
    assert.equal(span.stageHistory, undefined);
    assert.equal(span.calibration?.state, 'uncalibrated');
    assert.equal(span.calibration.sampleCount, 0);
    assert.equal(span.calibration.factor, 1);
    assert.equal(span.calibration.errorBandSeconds, null);
  }
  assert.equal(open.value.open.filter(matches).length, 1);
  assert.equal(open.value.scored.filter(matches).length, 0);
  assert(estimate.generation.length > 0 && estimate.algorithm.length > 0);
  assert(estimate.effectiveAt <= estimate.displayedAt && estimate.displayedAt <= Date.now());
  assert(
    estimate.predicted > estimate.displayedAt,
    'Displayed running forecast did not predict a future finish'
  );
  let board = new VisualBoard(s.client(), boardRoot());
  const forecastTriggerSelector = `[data-pr="${ETA_PR}"] .proj-end`;
  const forecastTrigger = `${boardRoot()}?.querySelector(${javascriptStringLiteral(forecastTriggerSelector)})`;
  await hoverForecastEnd(board, forecastTrigger);
  const forecastTooltip = await board.tooltipWitness(forecastTriggerSelector);
  if (input.workflowDefinitions)
    assert(
      forecastTooltip.text.includes('replay samples') &&
        !forecastTooltip.text.includes('No comparable'),
      'Proven PR workflow does not expose comparable replay calibration in its actual tooltip'
    );
  else
    assert(
      forecastTooltip.text.includes('No comparable replay samples') &&
        forecastTooltip.text.includes('fallback estimate'),
      'Definition-free forecast hid its lack of comparable replay calibration'
    );
  await board.neutralPointer();
  await s.click(`${boardRoot()}?.querySelector(${etaPrGutterTitleSelector})`);
  await s
    .client()
    .waitFor(
      `${boardRoot()}?.querySelector(${etaPrForecastPanelSelector})?.innerText.includes('Checks finish')`,
      'actual forecast step in the detail path'
    );
  assert.equal(
    await s
      .client()
      .evaluate(
        `(()=>{const e=${boardRoot()}?.querySelector(${etaPrForecastHollowSelector});return e&&getComputedStyle(e).borderTopStyle==='dashed';})()`
      ),
    true,
    'Forecast is not visually distinct from an observed stage'
  );
  assert.equal(
    await s
      .client()
      .evaluate(
        `(()=>{const row=${boardRoot()}?.querySelector(${etaPrRowSelector});return ['.pill-done','.pill-rest'].every(selector=>(row?.querySelector(selector)?.getBoundingClientRect().width??0)>0);})()`
      ),
    true,
    'Actual elapsed and remaining progress are missing'
  );
  await s.client().screenshot(path.join(s.output, 'e09-displayed-forecast.png'));
  await s.click(`${boardRoot()}?.querySelector(${etaPrCloseSelector})`);

  const completedAt = new Date(Date.now()).toISOString();
  assert(Date.parse(completedAt) >= estimate.displayedAt);
  await s.phase('eta-completed', { etaCompletedAt: completedAt });
  await refresh(s, `${boardRoot()}?.querySelector('.tb-accuracy')?.innerText.includes('±')`);
  const scored = await waitLedger(directory, (log) => log.scored.some(matches));
  const result = scored.value.scored.find(matches)!;
  assert.equal(scored.file, open.file);
  assert.equal(scored.value.open.filter(matches).length, 0);
  assert.equal(scored.value.scored.filter(matches).length, 1);
  assert.equal(result.actual, Date.parse(completedAt));
  assert(result.actual >= result.displayedAt && result.actual <= Date.now());
  assert.equal(
    result.predicted,
    estimate.predicted,
    'Scoring replaced the displayed prediction with a hindsight prediction'
  );
  const response = await readBoard(s, 'scored-accuracy');
  const score = response.projection?.accuracy.checks;
  assert(score && score.estimates === 1 && score.prs === 1);
  assert.equal(score.medianAbsSec, Math.abs(result.actual - result.predicted) / 1000);
  assert.equal(score.p90AbsSec, score.medianAbsSec);
  assert.equal(score.biasSec, (result.actual - result.predicted) / 1000);
  const accuracyTriggerSelector = '.tb-accuracy';
  const accuracyTrigger = `${boardRoot()}?.querySelector(${javascriptStringLiteral(accuracyTriggerSelector)})`;
  await board.point(accuracyTrigger, 'hover');
  assert(
    (await board.tooltipWitness(accuracyTriggerSelector)).text.includes('1 estimates on 1 PR'),
    'Actual scored accuracy tooltip is missing the single scored estimate'
  );
  await s.client().screenshot(path.join(s.output, 'e09-scored-accuracy.png'));
  await board.neutralPointer();

  const graphBefore = await captureNativeHistoryGraph(
    s,
    response,
    runKey,
    'e09-history-before-restart.png'
  );
  const localBefore = await captureLocalRestartHistory(s, input.local, 'before');
  const history = await waitForNativeHistory(s, input.userData, response);

  // Retire the old renderer's polling through the normal visibility lifecycle before
  // taking the last persisted layout. A final poll can change the snapshot-relative
  // horizontal anchor between a storage read and process shutdown.
  assert.equal(
    await s
      .client()
      .evaluate(
        "(()=>{Object.defineProperty(document,'hidden',{configurable:true,get:()=>true});document.dispatchEvent(new Event('visibilitychange'));return document.hidden;})()"
      ),
    true
  );
  await s
    .client()
    .waitFor(
      `${hostButton('Refresh')}?.disabled===false`,
      'retire the final native board refresh before reading restart preferences'
    );
  await waitForNativeReadsToSettle(s);
  // The replacement process has no successful Actions response available to rebuild history.
  await s.phase('eta-completed', { actionsUnavailable: true });
  await board.settle();
  await waitForNativeReadsToSettle(s);
  // ETA deliberately contains one PR, so vertical scroll can be zero even when
  // restoration works. Prove the clock-relative horizontal anchor with an actual
  // nonzero, interior scroll position instead of treating zero as a viewport proof.
  const timelineGeometry = `(()=>{const root=${boardRoot()};const e=root?.querySelector('.scroller');const now=root?.querySelector('.now-label');if(!e||!now)return null;return {scrollLeft:e.scrollLeft,nowLeft:parseFloat(now.style.left)};})()`;
  const readViewPrefsEntries = async (): Promise<{ key: string; value: string }[]> => {
    const result: unknown = await s
      .client()
      .evaluate(
        `(()=>{const prefix='inflight:view:v1:';const entries=[];for(let i=0;i<localStorage.length;i++){const key=localStorage.key(i);if(key?.startsWith(prefix)){const value=localStorage.getItem(key);if(value!==null)entries.push({key,value});}}return entries;})()`
      );
    assert(Array.isArray(result));
    return result.filter(
      (entry): entry is { key: string; value: string } =>
        isRecord(entry) && typeof entry.key === 'string' && typeof entry.value === 'string'
    );
  };
  const expectedPrefsKey = `inflight:view:v1:${encodeURIComponent(JSON.stringify([s.request.contextId, s.request.projectId]))}`;
  const chosenScrollLeft = await s
    .client()
    .evaluate(
      `(()=>{const root=${boardRoot()};const e=root?.querySelector('.scroller');if(!e)return null;const max=e.scrollWidth-e.clientWidth;if(max<64)return null;e.scrollLeft=Math.floor(max/2);return e.scrollLeft;})()`
    );
  assert(
    typeof chosenScrollLeft === 'number' && chosenScrollLeft > 0,
    'ETA timeline must have a nonzero interior horizontal scroll position'
  );
  const preferenceDeadline = Date.now() + 30_000;
  let saved: Record<string, unknown> | undefined;
  while (Date.now() < preferenceDeadline) {
    const entry = (await readViewPrefsEntries()).find((row) => row.key === expectedPrefsKey);
    const geometry: unknown = await s.client().evaluate(timelineGeometry);
    if (
      entry &&
      isRecord(geometry) &&
      typeof geometry.scrollLeft === 'number' &&
      typeof geometry.nowLeft === 'number' &&
      Number.isFinite(geometry.scrollLeft) &&
      Number.isFinite(geometry.nowLeft) &&
      geometry.scrollLeft > 0
    ) {
      const candidate: unknown = JSON.parse(entry.value);
      if (
        isRecord(candidate) &&
        candidate.group === 'stage' &&
        candidate.order === 'number' &&
        typeof candidate.pxPerMin === 'number' &&
        Number.isFinite(candidate.pxPerMin) &&
        typeof candidate.scrollTop === 'number' &&
        Number.isFinite(candidate.scrollTop) &&
        typeof candidate.leftBeforeNowMs === 'number' &&
        Number.isFinite(candidate.leftBeforeNowMs) &&
        Math.abs(
          geometry.nowLeft -
            geometry.scrollLeft -
            (candidate.leftBeforeNowMs * candidate.pxPerMin) / 60_000
        ) <= 2
      ) {
        saved = candidate;
        break;
      }
    }
    await pause(150);
  }
  assert(saved, 'real board did not persist the scoped nonzero timeline anchor');
  const savedLeftBeforeNowMs = saved.leftBeforeNowMs as number;
  const savedPxPerMin = saved.pxPerMin as number;
  const savedAnchorPx = (savedLeftBeforeNowMs * savedPxPerMin) / 60_000;
  const restartStorage = {
    before: await restartStorageDiagnostic(s, input.userData, expectedPrefsKey),
    after: null as Awaited<ReturnType<typeof restartStorageDiagnostic>> | null,
    restart: null as Awaited<ReturnType<typeof input.restart>> | null,
  };
  const storageReceipt = path.join(s.output, 'e09-restart-storage.json');
  await writeFile(storageReceipt, JSON.stringify(restartStorage, null, 2));
  const restarted = await input.restart();
  restartStorage.restart = restarted;
  restartStorage.after = await restartStorageDiagnostic(s, input.userData, expectedPrefsKey);
  await writeFile(storageReceipt, JSON.stringify(restartStorage, null, 2));
  assert.equal(
    (await s.audit()).length,
    restarted.readsBeforeLaunch,
    'New app process used GitHub before consent'
  );
  assert.equal(
    await s.client().evaluate(`Boolean(document.querySelector('.inflight-board'))`),
    false,
    'New process exposed a private board before consent'
  );
  const historyBeforeConsent = await assertNativeHistorySurvived(history);
  const persisted = (await ledgers(directory)).find((ledger) => ledger.file === scored.file);
  assert(persisted);
  assert.deepEqual(
    persisted.value.scored.filter(matches),
    scored.value.scored.filter(matches),
    'Normal app disposal lost completed accuracy observations'
  );
  const restoredEntry = (await readViewPrefsEntries()).find((row) => row.key === expectedPrefsKey);
  assert(restoredEntry, 'Restart did not restore scoped view preferences');
  const restoredViewPrefs: unknown = JSON.parse(restoredEntry.value);
  assert(
    isRecord(restoredViewPrefs) &&
      typeof restoredViewPrefs.leftBeforeNowMs === 'number' &&
      Number.isFinite(restoredViewPrefs.leftBeforeNowMs) &&
      typeof restoredViewPrefs.pxPerMin === 'number' &&
      Number.isFinite(restoredViewPrefs.pxPerMin),
    'Restart did not restore a valid clock-relative timeline preference'
  );
  // The persisted preference must remain byte-for-byte stable while the app is
  // closed; the mounted board then restores the saved clock-relative geometry.
  for (const key of ['pxPerMin', 'scrollTop', 'group', 'order'] as const) {
    assert.equal(
      restoredViewPrefs[key],
      saved[key],
      `Scoped view preference ${key} did not survive a real app process restart`
    );
  }
  const horizontalDriftCssPx =
    (Math.abs(restoredViewPrefs.leftBeforeNowMs - savedLeftBeforeNowMs) * savedPxPerMin) / 60_000;
  assert(
    Number.isFinite(horizontalDriftCssPx) && horizontalDriftCssPx <= 1,
    `Scoped timeline anchor drifted ${horizontalDriftCssPx.toFixed(3)} CSS px across restart`
  );
  await input.openProject();
  await s
    .client()
    .waitFor(
      `(()=>{const root=${boardRoot()};const e=root?.querySelector('.scroller');const now=root?.querySelector('.now-label');return Boolean(e&&now&&e.scrollLeft>0&&Number.isFinite(parseFloat(now.style.left)));})()`,
      'same project mounts its restored nonzero timeline viewport'
    );
  const restoredLeftBeforeNowMs = restoredViewPrefs.leftBeforeNowMs as number;
  // Board mount precedes its persisted viewport effect; the bounded Node-side
  // geometry loop below waits for the exact saved clock-relative anchor.
  let restoredGeometry: unknown;
  const anchorDeadline = Date.now() + 30_000;
  while (Date.now() < anchorDeadline) {
    restoredGeometry = await s.client().evaluate(timelineGeometry);
    if (
      isRecord(restoredGeometry) &&
      typeof restoredGeometry.scrollLeft === 'number' &&
      typeof restoredGeometry.nowLeft === 'number' &&
      Number.isFinite(restoredGeometry.scrollLeft) &&
      Number.isFinite(restoredGeometry.nowLeft) &&
      Math.abs(restoredGeometry.nowLeft - restoredGeometry.scrollLeft - savedAnchorPx) <= 2
    )
      break;
    await pause(150);
  }
  assert.equal(
    restoredLeftBeforeNowMs,
    savedLeftBeforeNowMs,
    'Persisted clock-relative preference must remain unchanged while the app is closed'
  );
  assert(
    isRecord(restoredGeometry) &&
      typeof restoredGeometry.scrollLeft === 'number' &&
      typeof restoredGeometry.nowLeft === 'number' &&
      Math.abs(restoredGeometry.nowLeft - restoredGeometry.scrollLeft - savedAnchorPx) <= 2,
    `same project did not render its persisted clock-relative timeline anchor: ${JSON.stringify({ restoredGeometry, savedAnchorPx, savedLeftBeforeNowMs, restoredLeftBeforeNowMs, savedPxPerMin })}`
  );
  await s
    .client()
    .waitFor(
      `${boardRoot()}?.querySelector('.tb-accuracy')?.innerText.includes('±')`,
      'same account/project/repository revalidation restores its accuracy'
    );
  await refresh(s);
  const restored = await readBoard(s, 'accuracy-after-restart');
  const restoredHistory = assertRestoredHistory(restored, history.receipt.run);
  const graphAfter = await captureNativeHistoryGraph(
    s,
    restored,
    runKey,
    'e09-history-after-restart.png'
  );
  assert.deepEqual(
    graphAfter,
    graphBefore,
    'Native restored graph changed original run/job timings'
  );
  const localAfter = await captureLocalRestartHistory(s, input.local, 'after');
  assert.deepEqual(
    localAfter.history,
    localBefore.history,
    'Real process restart changed production-derived local session/commit/push/gate identities or history'
  );
  assert.deepEqual(
    restored.projection?.accuracy.checks,
    score,
    'Restart or repeated completion double-counted the same run outcome'
  );
  await s.phase('eta-completed', { actionsUnavailable: false });
  await refresh(s);
  const recovered = await readBoard(s, 'history-provider-recovery');
  const recoveredCi = recovered.pullRequests.find((pull) => pull.number === ETA_PR)?.ci;
  assert.equal(recoveredCi?.coverage, 'complete');
  const recoveredHistory = recoveredCi.history?.filter(
    (item) => item.run.id === 90 && item.run.attempt === 1
  );
  assert(recoveredHistory && recoveredHistory.length === 1);
  assert.deepEqual(historyRunFacts(recoveredHistory[0]!.run), history.receipt.run);
  assert.deepEqual(
    recovered.projection?.accuracy.checks,
    score,
    'Actions recovery double-counted completed accuracy'
  );
  const final = (await ledgers(directory)).find((ledger) => ledger.file === scored.file);
  assert(final && final.value.scored.filter(matches).length === 1);
  board = new VisualBoard(s.client(), boardRoot());
  await board.point(accuracyTrigger, 'hover');
  assert(
    (await board.tooltipWitness(accuracyTriggerSelector)).text.includes('1 estimates on 1 PR'),
    'Restored native accuracy tooltip does not remain single'
  );
  await s.client().screenshot(path.join(s.output, 'e09-after-process-restart.png'));
  await board.neutralPointer();
  // Disconnect is disabled only while a board read is in flight; a poll may be running here.
  await s
    .client()
    .waitFor(
      `${hostButton('Disconnect')}?.disabled===false`,
      'restored account remains connected after the native refresh settles'
    );
  await writeFile(
    path.join(s.output, 'e09-accuracy.json'),
    JSON.stringify(
      {
        startedAt,
        completedAt,
        displayedEstimate: estimate,
        scoredEstimate: result,
        score,
        restoredScore: restored.projection?.accuracy.checks,
        recoveredScore: recovered.projection?.accuracy.checks,
        ledger: scored.file,
        workflowDefinitionsAvailable: input.workflowDefinitions,
        workflowDefinition: run.definition ?? null,
        stageHistory: span.stageHistory,
        calibration: span.calibration,
        outerScrollVisibility: {
          ...visibility,
          generation: estimate.generation,
          acknowledgedAt: estimate.displayedAt,
        },
        nativeProcessRestart: restarted,
        displayAcknowledgement: 'mounted visible InflightBoard',
        preferencesRestored: true,
        preferencesBeforeRestart: saved,
        preferencesAfterRestart: restoredViewPrefs,
        durableHistory: {
          ...history.receipt,
          beforeConsent: historyBeforeConsent,
          actionsUnavailableBeforeProcessRestart: true,
          restored: restoredHistory,
          graphBefore,
          graphAfter,
          providerRecoveryCoverage: recoveredCi.coverage,
          recoveredTerminalCount: recoveredHistory.length,
        },
        localHistoryContinuity: { before: localBefore, after: localAfter },
      },
      null,
      2
    )
  );
  await s.phase('passed');
  await refresh(s);
  return [
    'E09/S132: native displayed accuracy is scored once; the production history file survives a real process restart with Actions unavailable, remains hidden before consent, and restores the exact terminal run/job identity and timestamps as partial non-current history in the actual graph; Actions recovery preserves one execution and one score plus scoped preferences',
    'E11/E12: explicit local opt-in after the same real restart rereads unchanged owned transcript/Git facts with identical production session and commit/push/gate marker IDs; fresh native and OS probes keep stopped owned processes absent',
  ];
}
