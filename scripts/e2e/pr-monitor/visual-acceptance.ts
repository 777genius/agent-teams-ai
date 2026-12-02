import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';

import { buildInflightRows, fitInflightWindow } from '@pr-monitor/core';

import { compareFirstKeyboardGeometry, isRecord, VisualBoard } from './visual-driver.ts';
import { compareScreenshots } from './visual-pixels.ts';

import type { OriginalServer } from './visual-original.ts';
import type { InflightSnapshot } from '@pr-monitor/core';

export type CapturePair = (name: string) => Promise<void>;
export interface AccessibilityCorrection {
  name: string;
  original: string;
  embedded: string;
  diff: string;
  geometryErrors: string[];
  pixels: Record<string, number>;
  reason: string;
  passed: boolean;
}
export interface TooltipFamilyReceipt {
  name: string;
  text: string;
  originalText: string;
  embeddedText: string;
  contentAdaptation?: string;
  tabSteps: number[];
  keyboardAndHoverUnclipped: boolean;
  escapeRetainedFocus: boolean;
  hoverMatchesKeyboard: boolean;
  pairedImage: boolean;
  equivalentTriggers?: TooltipFamilyReceipt[];
}

/** Exact declarations for supported host terminology; no screenshot or geometry exemption. */
export function qualifyTooltipContent(
  name: string,
  original: string,
  embedded: string
): string | undefined {
  if (original === embedded) return;
  let replacements: [string, string][] = [];
  let reason = '';
  if (name === '32-no-agent' || name === '32-row-detail-no-agent') {
    const sentence =
      'No Conductor, Claude Code or OpenCode session on this Mac has worked on this branch lately, so nothing here is fixing or watching it.';
    replacements = [[sentence, sentence.replace('this Mac', 'this device')]];
    reason = 'Plan §17.6 device wording: this Mac → this device.';
  } else if (name === '43-row-detail-agent-fixing') {
    const sentence =
      'An agent on this Mac has the branch checked out and is working, so the failure is being handled.';
    replacements = [[sentence, sentence.replace('this Mac', 'this device')]];
    reason = 'Plan §17.6 device wording: this Mac → this device.';
  } else if (['32-running-forecast', '32-forecast', '32-forecast-rail-trigger'].includes(name)) {
    replacements = [
      [
        "Worked out from each job's typical time in the order ci.yml runs them, after any queue entries ahead.",
        'Worked out from each job’s typical time in workflow order, after any queue entries ahead.',
      ],
    ];
    reason =
      'The legacy forecast hint names workflow order without assuming the upstream ci.yml filename.';
  } else if (name === '32-freshness') {
    replacements = [
      ['Agents on the Mac', 'Agents on this device'],
      ['Server connection', 'Desktop updates'],
      ['demo, not live', 'host-managed'],
    ];
    reason = 'The fresh fixture uses the plan’s Desktop source and host-managed transport labels.';
  }
  assert(replacements.length, name + ' has different accessible content');
  let expected = original;
  for (const [before, after] of replacements) {
    assert.equal(expected.split(before).length, 2, name + ' lost its pinned wording: ' + before);
    expected = expected.replace(before, after);
  }
  assert.equal(embedded, expected, name + ' differs beyond its declared host terminology');
  return (
    reason + ' Both raw texts are retained; strict screenshots and geometry have no exemption.'
  );
}

export const VISUAL_MATRIX = {
  strictPairs: 67,
  tooltipFamilies: 40,
  equivalentTriggers: 2,
  accessibilityCorrections: 1,
} as const;

export interface VisualRunSummary {
  status: 'PASSED' | 'FAILED' | 'INCOMPLETE';
  passed: boolean;
  complete: boolean;
  counts: Record<keyof typeof VISUAL_MATRIX, { completed: number; required: number }>;
  failedCases: string[];
  failedCorrections: string[];
  error?: string;
}

/** The gallery, machine receipt and native return share this complete-run decision. */
export function summarizeVisualRun(
  cases: readonly { name: string; passed: boolean }[],
  corrections: readonly { name: string; passed: boolean }[],
  families: readonly Pick<TooltipFamilyReceipt, 'name' | 'equivalentTriggers'>[],
  failure?: unknown
): VisualRunSummary {
  const actual = {
    strictPairs: new Set(cases.map((item) => item.name)).size,
    tooltipFamilies: new Set(families.map((item) => item.name)).size,
    equivalentTriggers: new Set(
      families.flatMap((item) => item.equivalentTriggers ?? []).map((item) => item.name)
    ).size,
    accessibilityCorrections: new Set(corrections.map((item) => item.name)).size,
  };
  const counts = Object.fromEntries(
    Object.entries(VISUAL_MATRIX).map(([key, required]) => [
      key,
      { completed: actual[key as keyof typeof actual], required },
    ])
  ) as VisualRunSummary['counts'];
  const complete = Object.values(counts).every((count) => count.completed === count.required);
  const failedCases = cases.filter((item) => !item.passed).map((item) => item.name);
  const failedCorrections = corrections.filter((item) => !item.passed).map((item) => item.name);
  const passed =
    complete && failure === undefined && !failedCases.length && !failedCorrections.length;
  return {
    status: passed ? 'PASSED' : complete ? 'FAILED' : 'INCOMPLETE',
    passed,
    complete,
    counts,
    failedCases,
    failedCorrections,
    ...(failure !== undefined
      ? { error: failure instanceof Error ? (failure.stack ?? failure.message) : String(failure) }
      : {}),
  };
}

/** Exercise the original controlled pending/error state through the same held HTTP callback. */
export async function qualifyRefreshVariants(
  boards: VisualBoard[],
  server: OriginalServer,
  capture: CapturePair,
  output: string
): Promise<void> {
  server.holdRefresh();
  for (const board of boards) await board.click(board.button('Refresh'));
  for (const board of boards) {
    await board.cdp.waitFor(
      `Boolean(${board.button('Refreshing')})`,
      'original refresh remains pending while its external callback is held'
    );
    await board.tooltipWitness(board.button('Refreshing'));
  }
  assert.equal(
    server.pendingRefreshCount(),
    2,
    'Both independent RefreshButtons must reach their owned HTTP callback'
  );
  await capture('41-refresh-pending');
  server.finishRefresh(503);
  const errors = [];
  for (const board of boards) {
    await board.cdp.waitFor(
      `Boolean(${board.button('Refresh failed')})`,
      'original refresh exposes its callback failure'
    );
    await board.keyboardFocus(board.button('Refresh failed'));
    const witness = await board.tooltipWitness(board.button('Refresh failed'));
    assert.equal(witness.focused, true);
    assert.equal(witness.text, 'Error: refresh failed: 503');
    errors.push(witness.text);
  }
  await capture('42-refresh-error-focus');
  for (const board of boards) {
    await board.key('Escape');
    assert.equal(
      await board.cdp.evaluate(`document.activeElement===(${board.button('Refresh failed')})`),
      true
    );
    await board.cdp.waitFor(
      `!(${board.button('Refresh failed')})?.getAttribute('aria-describedby')`,
      'Escape dismisses the refresh error tooltip'
    );
    await board.click(board.button('Refresh failed'));
    await board.cdp.waitFor(
      `Boolean(${board.button('Refresh')})`,
      'a new successful callback recovers the original RefreshButton'
    );
    await board.neutralPointer();
  }
  await writeFile(
    path.join(output, 'refresh-tooltip.json'),
    JSON.stringify(
      {
        heldExternalRequests: 2,
        identicalFailure: errors,
        errorKeyboardFocus: true,
        escapeRetainsFocus: true,
        successfulRecovery: true,
        sourceProgress:
          'This pair qualifies the component callback lifecycle; real repository progress remains in the source integration journey.',
      },
      null,
      2
    )
  );
}

export async function qualifyTooltipFamily(
  boards: VisualBoard[],
  capture: CapturePair,
  name: string,
  target: (board: VisualBoard) => string,
  captureImage = true
): Promise<TooltipFamilyReceipt> {
  const keyboardText: string[] = [];
  const tabSteps: number[] = [];
  for (const board of boards) {
    tabSteps.push(await board.keyboardFocus(target(board)));
    const witness = await board.tooltipWitness(target(board));
    assert.equal(witness.focused, true, 'Tooltip was shown without keyboard focus');
    keyboardText.push(witness.text);
  }
  const contentAdaptation = qualifyTooltipContent(name, keyboardText[0]!, keyboardText[1]!);
  if (captureImage) await capture(name + '-focus');
  for (const [index, board] of boards.entries()) {
    await board.key('Escape');
    await board.cdp.waitFor(
      `!(${target(board)})?.getAttribute('aria-describedby')`,
      'Escape dismisses the focused tooltip'
    );
    assert.equal(
      await board.cdp.evaluate(`document.activeElement===(${target(board)})`),
      true,
      'Tooltip dismissal lost trigger focus'
    );
    await board.point(target(board), 'hover');
    assert.equal(
      (await board.tooltipWitness(target(board))).text,
      keyboardText[index],
      'Mouse and keyboard expose different tooltip content'
    );
  }
  for (const board of boards) {
    await board.key('Escape');
    await board.neutralPointer();
  }
  return {
    name,
    text: keyboardText[0]!,
    originalText: keyboardText[0]!,
    embeddedText: keyboardText[1]!,
    ...(contentAdaptation ? { contentAdaptation } : {}),
    tabSteps,
    keyboardAndHoverUnclipped: true,
    escapeRetainedFocus: true,
    hoverMatchesKeyboard: true,
    pairedImage: captureImage,
  };
}

export async function qualifyKeyboardRoutes(
  boards: VisualBoard[],
  capture: CapturePair,
  output: string
): Promise<void> {
  const selected = (board: VisualBoard) =>
    board.cdp.evaluate(`${board.element('.row.selected')}?.getAttribute('data-pr')??null`);
  const zoom = async (board: VisualBoard) => {
    const value = await board.cdp.evaluate(
      `Number.parseFloat(${board.element('.now-line')}.style.left)`
    );
    assert(typeof value === 'number' && value > 0);
    return value;
  };
  const witnesses = [];
  for (const board of boards) {
    await board.choose('Grouping', 'Stage');
    await board.choose('Ordering', 'Merge status');
    await board.click(board.element('.corner'));
    await board.key('Escape');
    await board.key('j');
  }
  const first = await Promise.all(boards.map(selected));
  for (const board of boards) await board.key('ArrowDown');
  const second = await Promise.all(boards.map(selected));
  assert.deepEqual(second[0], second[1]);
  assert.notEqual(first[0], second[0], 'ArrowDown did not advance to another actual row');
  await capture('27-keyboard-arrow-down');
  for (const board of boards) await board.key('ArrowUp');
  assert.deepEqual(
    await Promise.all(boards.map(selected)),
    first,
    'ArrowUp did not restore the previous row'
  );
  for (const board of boards) {
    await board.key('Escape');
    await board.click(board.element('.corner'));
  }
  const stageGroups = await Promise.all(
    boards.map(async (board) => (await board.geometry()).groups)
  );
  for (const board of boards) await board.key('g');
  const conversationGroups = await Promise.all(
    boards.map(async (board) => (await board.geometry()).groups)
  );
  assert.deepEqual(conversationGroups[0], conversationGroups[1]);
  assert.notDeepEqual(conversationGroups[0], stageGroups[0], 'g did not change the grouping');
  for (const board of boards) await board.key('g');
  assert.deepEqual(
    await Promise.all(boards.map(async (board) => (await board.geometry()).groups)),
    stageGroups
  );
  for (const board of boards) {
    const before = await zoom(board);
    await board.key('+', 8);
    const after = await zoom(board);
    assert(
      Math.abs(after / before - 1.4) < 0.001,
      'The + keyboard route did not zoom by the original factor'
    );
    witnesses.push({ before, after });
  }
  for (const board of boards) {
    await board.key('-');
    await board.key('n');
  }
  await writeFile(
    path.join(output, 'keyboard-routes.json'),
    JSON.stringify(
      {
        first,
        second,
        arrowsRestoreSelection: true,
        stageGroups,
        conversationGroups,
        plusZoom: witnesses,
      },
      null,
      2
    )
  );
}

/** Keep the upstream accessibility defect visible; do not mask its screenshot difference. */
export async function qualifyFirstKeyboardTruncation(
  original: VisualBoard,
  embedded: VisualBoard,
  output: string,
  capture: CapturePair
): Promise<AccessibilityCorrection> {
  const selector = '[data-pr="1994"] .gutter .title';
  for (const board of [original, embedded]) {
    await board.neutralPointer();
    assert.equal(
      await board.cdp.evaluate(
        `(()=>{const e=${board.element(selector)};if(!e)return false;globalThis.__prMonitorE10TruncatePointerEntries=0;e.addEventListener('pointerenter',()=>{globalThis.__prMonitorE10TruncatePointerEntries++;});return e.scrollWidth>e.clientWidth;})()`
      ),
      true,
      'The keyboard-only title must really be clipped'
    );
    await board.keyboardFocus(board.element(selector));
    assert.equal(
      await board.cdp.evaluate('globalThis.__prMonitorE10TruncatePointerEntries'),
      0,
      'Pointer entry invalidated the keyboard-first regression'
    );
  }
  const upstreamHasTooltip = await original.cdp.evaluate(
    `Boolean(${original.element(selector)}?.getAttribute('aria-describedby'))`
  );
  assert.equal(
    upstreamHasTooltip,
    false,
    'Pinned original no longer has the documented pointer-only truncation behavior'
  );
  const actual = await embedded.tooltipWitness(embedded.element(selector));
  assert.equal(actual.focused, true);
  assert.equal(
    actual.text,
    await embedded.cdp.evaluate(`${embedded.element(selector)}.textContent`)
  );
  const originalName = '25-truncated-keyboard-original.png';
  const embeddedName = '25-truncated-keyboard-accessible.png';
  const diffName = '25-truncated-keyboard-diff.png';
  const [originalImage, embeddedImage] = await Promise.all([
    original.screenshot(),
    embedded.screenshot(),
  ]);
  const { diff, ...pixels } = compareScreenshots(originalImage, embeddedImage);
  const geometries = [];
  for (const board of [original, embedded]) {
    const geometry = await board.geometry();
    const root = await board.box();
    const trigger = await board.box(board.element(selector));
    geometry.boxes['first-keyboard-truncated-title'] = [
      { ...trigger, x: trigger.x - root.x, y: trigger.y - root.y },
    ];
    geometries.push(geometry);
  }
  const geometryErrors = compareFirstKeyboardGeometry(geometries[0]!, geometries[1]!);
  await Promise.all([
    writeFile(path.join(output, originalName), originalImage),
    writeFile(path.join(output, embeddedName), embeddedImage),
    writeFile(path.join(output, diffName), diff),
    writeFile(
      path.join(output, '25-truncated-keyboard-geometry.json'),
      JSON.stringify(
        { original: geometries[0], embedded: geometries[1], geometryErrors, pixels },
        null,
        2
      )
    ),
  ]);
  assert.deepEqual(
    geometryErrors,
    [],
    'The first-keyboard correction changed non-tooltip layout, trigger geometry or scroll'
  );
  for (const board of [original, embedded]) {
    await board.key('Escape');
    await board.cdp.waitFor(
      `!${board.element(selector)}?.getAttribute('aria-describedby')`,
      'Escape closes the title tooltip'
    );
    assert.equal(
      await board.cdp.evaluate(`document.activeElement===(${board.element(selector)})`),
      true,
      'Escape moved focus away from the title'
    );
    await board.point(board.element(selector), 'hover');
    await board.tooltipWitness(board.element(selector));
  }
  await capture('26-truncated-text-hover');
  for (const board of [original, embedded]) {
    await board.key('Escape');
    await board.click(board.element('.corner'));
  }
  const result = {
    name: 'First keyboard focus reveals clipped text',
    original: originalName,
    embedded: embeddedName,
    diff: diffName,
    geometryErrors,
    pixels,
    reason:
      'Approved accessibility correction: the pinned original enables a clipped-text tooltip only on pointer entry; the embedded board measures after layout, resize and font loading so the first keyboard focus can reveal it. Only one added tooltip is permitted; non-tooltip layout, trigger geometry and scroll must agree within 1 CSS px. Both retain focus after Escape. The ordinary hover path remains a strict, unmasked pair. Raw first-focus pixel metrics and its unmasked diff remain available for review.',
    passed: true,
  };
  await writeFile(
    path.join(output, 'accessibility-correction.json'),
    JSON.stringify(
      {
        ...result,
        pointerEntriesBeforeFocus: 0,
        expectedOriginalTooltip: false,
        embeddedTooltip: actual.text,
        escapeRetainedFocus: true,
      },
      null,
      2
    )
  );
  return result;
}

/** Original Fit is the automatic first-mount path, not a separate control. */
export async function qualifyInitialFit(
  boards: VisualBoard[],
  snapshot: Record<string, unknown>,
  output: string
): Promise<void> {
  assert(typeof snapshot.generatedAt === 'string' && typeof snapshot.windowStart === 'string');
  const now = Date.parse(snapshot.generatedAt);
  const start = Math.floor(Date.parse(snapshot.windowStart) / 3_600_000) * 3_600_000;
  const fit = fitInflightWindow(
    buildInflightRows(snapshot as unknown as InflightSnapshot, now),
    now
  );
  const witnesses = [];
  for (const board of boards) {
    const value = await board.cdp.evaluate(
      `(()=>{const root=${board.root},scroll=root.querySelector('.scroller'),line=root.querySelector('.now-line');return{clientWidth:scroll.clientWidth,gutter:Number.parseFloat(getComputedStyle(root.querySelector('.corner')).width),nowLeft:Number.parseFloat(line.style.left),scrollLeft:scroll.scrollLeft};})()`
    );
    assert(isRecord(value) && Object.values(value).every((item) => typeof item === 'number'));
    const expected = Math.min(
      24,
      Math.max(
        0.3,
        ((value.clientWidth as number) - (value.gutter as number) - 150) /
          ((fit.to - fit.from) / 60_000)
      )
    );
    const actual = (value.nowLeft as number) / ((now - start) / 60_000);
    assert(
      Math.abs(actual - expected) < 0.001,
      'Initial fit did not use the original bounded time window'
    );
    assert(
      Math.abs((value.scrollLeft as number) - ((fit.from - start) / 60_000) * expected) <= 1,
      'Initial fit lost its left time anchor'
    );
    witnesses.push({ ...value, expectedPxPerMinute: expected, actualPxPerMinute: actual });
  }
  await writeFile(
    path.join(output, 'initial-fit.json'),
    JSON.stringify(
      {
        automaticFirstMount: true,
        fit,
        endLabelPixels: 150,
        minimumZoom: 0.3,
        maximumZoom: 24,
        original: witnesses[0],
        embedded: witnesses[1],
      },
      null,
      2
    )
  );
}
