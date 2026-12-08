import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { isRecord, pause } from './visual-driver.ts';

import type { FixtureCdp } from './cdp.ts';
import type { FixturePhase, FixtureState } from './fixture-state.ts';
import type { InflightAccuracy, RepositoryBoardSnapshot } from '@pr-monitor/core';

export interface NativeScenario {
  client(): FixtureCdp;
  click(expression: string): Promise<void>;
  phase(phase: FixturePhase, change?: Partial<FixtureState>): Promise<void>;
  audit(): Promise<unknown[]>;
  request: { contextId: string; projectId: string };
  output: string;
}

/**
 * JSON.stringify does not escape every delimiter that can terminate or alter
 * generated JavaScript source. Keep interpolated values safe for CDP expressions.
 */
const JAVASCRIPT_STRING_LITERAL_ESCAPES: Readonly<Record<string, string>> = {
  '<': '\\u003c',
  '>': '\\u003e',
  '&': '\\u0026',
  '/': '\\u002f',
  '\u2028': '\\u2028',
  '\u2029': '\\u2029',
};

export function javascriptStringLiteral(value: string): string {
  const encoded = JSON.stringify(value);
  if (encoded === undefined) {
    throw new TypeError('Unable to encode JavaScript string literal.');
  }
  return encoded.replace(/[<>&\/\u2028\u2029]/g, (character) =>
    JAVASCRIPT_STRING_LITERAL_ESCAPES[character] ?? character
  );
}

export function projectSection(repository = 'fixture'): string {
  return `Array.from(document.querySelectorAll('section[aria-label="Pull Requests"]')).find(e=>e.getBoundingClientRect().width>0&&e.querySelector('header p')?.textContent?.toLowerCase()===${javascriptStringLiteral('test/' + repository)})`;
}

export function hostButton(label: string, repository = 'fixture'): string {
  return `Array.from((${projectSection(repository)})?.querySelectorAll('button')??[]).find(e=>e.textContent?.trim()===${javascriptStringLiteral(label)})`;
}

export function boardRoot(repository = 'fixture'): string {
  return `(${projectSection(repository)})?.querySelector('.inflight-board')`;
}

/** Source changes can remount the uncontrolled host disclosure in its closed state. */
export async function ensureInspectorOpen(
  scenario: Pick<NativeScenario, 'client' | 'click'>,
  repository = 'fixture'
): Promise<void> {
  const section = projectSection(repository);
  const trigger = `Array.from((${section})?.querySelectorAll('button[aria-expanded]')??[]).find(e=>e.textContent?.includes('Detailed PR inspector'))`;
  await scenario
    .client()
    .waitFor(
      `Boolean(${boardRoot(repository)}) && (${hostButton('Refresh', repository)})?.disabled===false && Boolean(${trigger})`,
      'current native board and detailed PR inspector disclosure'
    );
  if ((await scenario.client().evaluate(`(${trigger})?.getAttribute('aria-expanded')`)) !== 'true')
    await scenario.click(trigger);
  await scenario
    .client()
    .waitFor(
      `(${trigger})?.getAttribute('aria-expanded')==='true' && Boolean((${section})?.querySelector('section[aria-label="Pull requests"]'))`,
      'detailed PR inspector remains reachable beside the board'
    );
}

/** The original folds history groups by default; their rows mount only after opening. */
export async function unfoldHistory(s: Pick<NativeScenario, 'client' | 'click'>): Promise<void> {
  const collapsed = `${boardRoot()}?.querySelector('.section.collapsed .section-head')`;
  for (let count = 0; count < 10 && (await s.client().evaluate(`Boolean(${collapsed})`)); count++) {
    const previous = await s
      .client()
      .evaluate(`${boardRoot()}?.querySelectorAll('.section.collapsed').length`);
    await s.click(collapsed);
    await s
      .client()
      .waitFor(
        `${boardRoot()}?.querySelectorAll('.section.collapsed').length<${Number(previous)}`,
        'history disclosure opens'
      );
  }
}

export async function refresh(scenario: NativeScenario, visible?: string): Promise<void> {
  // A preceding read can leave the board's refresh action disabled briefly.
  // Wait for the real control to become actionable before sending native input.
  await scenario
    .client()
    .waitFor(
      `Boolean(${boardRoot()}) && Boolean(${hostButton('Refresh')}) && (${hostButton('Refresh')})?.disabled===false`,
      'native board refresh control is enabled before a new request',
      90_000
    );
  await scenario.click(hostButton('Refresh'));
  await scenario
    .client()
    .waitFor(
      `Boolean(${boardRoot()}) && (${hostButton('Refresh')})?.disabled===false${visible ? ` && (${visible})` : ''}`,
      'native refresh finished with current board',
      90_000
    );
}

type WitnessBoard = RepositoryBoardSnapshot & {
  projection?: {
    generation: string;
    effectiveAt: number;
    algorithm: string;
    accuracy: InflightAccuracy;
  };
};

/** True when every traced native board read has completed or thrown. */
function nativeBoardReadsSettled(events: readonly unknown[]): boolean {
  const open = new Map<string, number>();
  for (const event of events) {
    if (!isRecord(event) || event.provider !== 'native-board-read') continue;
    const key = String(event.requestId);
    open.set(key, (open.get(key) ?? 0) + (event.event === 'started' ? 1 : -1));
  }
  return [...open.values()].every((count) => count <= 0);
}

/** Uses the product's documented hidden-view pause; it does not change the polling interval. */
async function setRendererVisible(scenario: NativeScenario, visible: boolean): Promise<void> {
  await scenario
    .client()
    .evaluate(
      `(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => ${String(!visible)} }); document.dispatchEvent(new Event('visibilitychange')); return true; })()`
    );
}

/** Pause normal polling and settle the owned board slot before fixture operations. */
async function withRendererPaused<T>(
  scenario: NativeScenario,
  operation: () => Promise<T>
): Promise<T> {
  try {
    await setRendererVisible(scenario, false);
    const deadline = Date.now() + 60_000;
    while (!nativeBoardReadsSettled(await scenario.audit())) {
      assert(Date.now() < deadline, 'Paused renderer board read did not settle');
      await pause(50);
    }
    return await operation();
  } finally {
    await setRendererVisible(scenario, true);
  }
}

/** A fixture generation must not change while the previous board read is in flight. */
export async function setPhaseAfterBoardReadsSettle(
  scenario: NativeScenario,
  phase: FixturePhase,
  change: Partial<FixtureState>
): Promise<void> {
  await withRendererPaused(scenario, () => scenario.phase(phase, change));
}

/**
 * Direct witness reads share the renderer's single cancellable board slot for this
 * project, so an automatic poll would supersede them (and vice versa). Pause the
 * renderer through its visibility contract and wait until no native board read is
 * in flight before reading, then resume normal polling.
 */
export async function readBoardWithAudit(
  scenario: NativeScenario,
  label: string,
  options: { includeLocalSessions?: boolean; requestedAt?: number } = {}
): Promise<{ source: WitnessBoard; calls: Record<string, unknown>[] }> {
  return withRendererPaused(scenario, async () => {
    const before = (await scenario.audit()).length;
    const requestedAt = options.requestedAt ?? Date.now();
    const result = await scenario.client().evaluate(
      `window.electronAPI.prMonitor.board(${JSON.stringify({
        ...scenario.request,
        ...(options.includeLocalSessions ? { includeLocalSessions: true } : {}),
        requestId: `TEST-${label}`,
        windowStart: new Date(requestedAt - 30 * 60 * 60_000).toISOString(),
      })})`
    );
    const calls = (await scenario.audit()).slice(before).filter(isRecord);
    assert(
      isRecord(result) &&
        result.ok === true &&
        isRecord(result.value) &&
        Array.isArray(result.value.pullRequests),
      JSON.stringify(result)
    );
    return { source: result.value as unknown as WitnessBoard, calls };
  });
}

export async function readBoard(
  scenario: NativeScenario,
  label: string,
  options?: { includeLocalSessions?: boolean; requestedAt?: number }
): Promise<WitnessBoard> {
  return (await readBoardWithAudit(scenario, label, options)).source;
}

/** Test-bundle seam at the final OS opener; the real preload, IPC and URL checks stay intact. */
export function nativeExternalLinkReceiptPlugin(auditPath: string): string {
  const marker = 'await shell.openExternal(parsedUrl.toString());';
  const receipt = `prMonitorRecordExternalLink(
    ${JSON.stringify(auditPath)},
    JSON.stringify({
      boundary: 'native-shell-after-validation',
      url: parsedUrl.toString(),
      senderId: _event.sender.id,
      senderUrl: _event.sender.getURL(),
    }) + '\\n'
  );`;
  return `(() => {let observed=false;return {name:'pr-monitor-native-external-link-receipt',enforce:'pre',transform(source,id){
    if(!id.replaceAll('\\\\','/').endsWith('/main/ipc/utility.ts'))return;
    const marker=${JSON.stringify(marker)};
    if(source.split(marker).length!==2)throw new Error('Native external link receipt boundary changed');
    observed=true;
    return "import {appendFileSync as prMonitorRecordExternalLink} from 'node:fs';\\n"+source.replace(marker,${JSON.stringify(receipt)});
  },buildEnd(){if(!observed)throw new Error('Native external link receipt boundary was not built');}};})()`;
}

/** Activate a genuine board control and witness its exact URL after native main validation. */
export async function assertHostLink(
  scenario: NativeScenario,
  label: string,
  expression: string,
  expectedUrl: string
): Promise<void> {
  const auditPath = path.join(scenario.output, 'external-links.jsonl');
  const evidencePath = path.join(scenario.output, 'e10-host-links.json');
  const readLinks = async (): Promise<unknown[]> =>
    (await readFile(auditPath, 'utf8'))
      .split('\n')
      .filter(Boolean)
      .map((line): unknown => JSON.parse(line));
  const view = `(() => {
    const board = ${boardRoot()};
    const graph = board?.querySelector('[aria-label="Run graph"]');
    return {
      location: location.href,
      activeTabId: window.__agentTeamsDevStore.getState().activeTabId,
      detail: board?.querySelector('aside.panel')?.getAttribute('aria-label') ?? null,
      runGraph: graph ? {
        pr: graph.querySelector('.sheet-pr')?.textContent?.trim() ?? null,
        name: graph.querySelector('.sheet-name')?.textContent?.trim() ?? null,
        outcome: graph.querySelector('.sheet-outcome')?.textContent?.trim() ?? null
      } : null
    };
  })()`;
  const before = await scenario.client().evaluate(view);
  assert(isRecord(before));
  assert(
    typeof before.activeTabId === 'string' && before.activeTabId.trim().length > 0,
    label + ': missing active host tab identity before the click'
  );
  const from = (await readLinks()).length;
  await scenario.click(expression);
  const deadline = Date.now() + 30_000;
  let observed: unknown[] = [];
  do {
    observed = (await readLinks()).slice(from);
    if (observed.length > 0) break;
    await pause(20);
  } while (Date.now() < deadline);
  const after = await scenario.client().evaluate(view);
  const evidence: unknown = JSON.parse(await readFile(evidencePath, 'utf8'));
  assert(Array.isArray(evidence), 'Invalid owned host-link evidence file');
  evidence.push({ label, expectedUrl, observed, before, after });
  await writeFile(evidencePath, JSON.stringify(evidence, null, 2) + '\n');
  assert.equal(observed.length, 1, label + ': expected exactly one native host-link action');
  const opened = observed[0];
  assert(isRecord(opened));
  assert.equal(opened.boundary, 'native-shell-after-validation');
  assert.equal(opened.url, expectedUrl, label + ': wrong repository, PR, run, attempt or job URL');
  assert(
    typeof opened.senderId === 'number' &&
      Number.isSafeInteger(opened.senderId) &&
      opened.senderId > 0,
    label + ': missing native renderer sender identity'
  );
  assert.equal(opened.senderUrl, before.location, label + ': wrong renderer sent the native link');
  assert.deepEqual(
    after,
    before,
    label + ': external link changed the host tab, PR or run selection'
  );
}
