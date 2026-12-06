import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';

import { buildInflightRows, fitInflightWindow } from '@pr-monitor/core';

import {
  compareFirstKeyboardGeometry,
  isRecord,
  VisualBoard,
  type TimelinePan,
} from './visual-driver.ts';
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
  focusReentryTabSteps?: number[];
  timelinePans?: (TimelinePan | null)[];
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
      ['Agents on the Mac', 'Local agents'],
      ['Server connection', 'Desktop updates'],
      ['demo, not live', 'managed locally'],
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
  const refreshTooltipSelector = '.tb-controls button[aria-describedby]';
  server.holdRefresh();
  for (const board of boards) await board.click(board.button('Refresh'));
  for (const board of boards) {
    await board.cdp.waitFor(
      `Boolean(${board.button('Refreshing')})`,
      'original refresh remains pending while its external callback is held'
    );
    await board.tooltipWitness(refreshTooltipSelector);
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
    const witness = await board.tooltipWitness(refreshTooltipSelector);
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

export interface TooltipTarget {
  /** Executable CDP expression used only for native input/focus and state assertions. */
  expression: (board: VisualBoard) => string;
  /** CSS selector passed as a structured CDP argument to the static tooltip probe. */
  selector: (board: VisualBoard) => string | Promise<string>;
}

/** Start both Tab routes at the same real control, after the overflow-hidden Next live strip. */
export async function prepareTooltipFamilyBaseline(
  boards: VisualBoard[],
  output: string,
  phase: 'original' | 'supplemental' = 'original'
): Promise<void> {
  assert.equal(boards.length, 2);
  const observations = [];
  for (const board of boards) {
    const before = await board.tooltipBaselineWitness();
    assert.equal(
      before.nextScrollLeft,
      0,
      'Next live was already scrolled before tooltip families'
    );
    assert.equal(before.displayOpen, false, 'Display was already open before tooltip families');
    // A previous native run reached the first family in 6 vs 19 Tabs and
    // scrolled only one Next live strip. The corner/root focus difference
    // may give different traversal starts; establish actual shared focus.
    await board.click(board.button('Display'));
    await board.cdp.waitFor(
      'document.querySelector(".display-pop")',
      'Display opens for shared focus'
    );
    await board.key('Escape');
    await board.cdp.waitFor(
      '!document.querySelector(".display-pop")',
      'Display closes for shared focus'
    );
    const after = await board.tooltipBaselineWitness();
    assert.deepEqual(
      after,
      { displayFocused: true, displayOpen: false, nextScrollLeft: 0 },
      'Tooltip families must begin from actual Display focus and an unscrolled Next live strip'
    );
    await board.neutralPointer();
    observations.push({ before, after });
  }
  await writeFile(
    path.join(
      output,
      phase === 'original'
        ? 'tooltip-family-baseline.json'
        : 'tooltip-family-baseline-supplemental.json'
    ),
    JSON.stringify({ phase, original: observations[0], embedded: observations[1] }, null, 2)
  );
}

export async function qualifyTooltipFamily(
  boards: VisualBoard[],
  capture: CapturePair,
  name: string,
  target: TooltipTarget,
  captureImage = true
): Promise<TooltipFamilyReceipt> {
  const keyboardText: string[] = [];
  const tabSteps: number[] = [];
  const focusReentryTabSteps: number[] = [];
  const timelinePans: (TimelinePan | null)[] = [];
  for (const board of boards) {
    const expression = target.expression(board);
    const selector = await target.selector(board);
    tabSteps.push(await board.keyboardFocus(expression));
    timelinePans.push(await board.revealTimelineTarget(expression));
    // Focus can scroll the panel or timeline, and React Aria closes a tooltip whose
    // ancestor scrolls; the pinned original and the embedded board both do this.
    // The first board control has no preceding board target. Shift+Tab there
    // wraps the standalone window to its last row, but reaches host chrome in
    // the embedded window. Keep the proven reverse route for timeline markers
    // so the next marker cannot pan the current one back under the sticky gutter.
    if (name === '32-needs-summary') {
      focusReentryTabSteps.push(await board.keyboardFocus(expression));
    } else {
      await board.key('Tab', 8);
      await board.key('Tab');
      focusReentryTabSteps.push(2);
    }
    await board.assertTimelineTargetVisible(expression);
    assert.equal(
      await board.cdp.evaluate(`document.activeElement===(${expression})`),
      true,
      'Keyboard re-entry did not return to the tooltip trigger'
    );
    const witness = await board.tooltipWitness(selector);
    assert.equal(witness.focused, true, 'Tooltip was shown without keyboard focus');
    keyboardText.push(witness.text);
  }
  const contentAdaptation = qualifyTooltipContent(name, keyboardText[0]!, keyboardText[1]!);
  if (captureImage) await capture(name + '-focus');
  for (const [index, board] of boards.entries()) {
    const expression = target.expression(board);
    const selector = await target.selector(board);
    await board.key('Escape');
    await board.cdp.waitFor(
      `!(${expression})?.getAttribute('aria-describedby')`,
      'Escape dismisses the focused tooltip'
    );
    assert.equal(
      await board.cdp.evaluate(`document.activeElement===(${expression})`),
      true,
      'Tooltip dismissal lost trigger focus'
    );
    await board.point(expression, 'hover');
    assert.equal(
      (await board.tooltipWitness(selector)).text,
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
    focusReentryTabSteps,
    ...(timelinePans.some(Boolean) ? { timelinePans } : {}),
    keyboardAndHoverUnclipped: true,
    escapeRetainedFocus: true,
    hoverMatchesKeyboard: true,
    pairedImage: captureImage,
  };
}

/** The Next live control must select its own offscreen PR and scroll that actual row into view. */
export async function qualifyNextLiveActivation(
  boards: VisualBoard[],
  snapshot: unknown,
  output: string
): Promise<void> {
  assert.equal(boards.length, 2);
  const labels = [];
  for (const board of boards) {
    labels.push(
      await board.cdp.evaluate(
        `Array.from(${board.root}.querySelectorAll('.tb-next-item')).map(button=>button.querySelector('.num')?.textContent?.trim())`
      )
    );
  }
  assert.deepEqual(labels[1], labels[0], 'Next live controls differ from the pinned original');
  const reference = labels[0];
  assert(Array.isArray(reference) && typeof reference[0] === 'string');
  const label = reference[0];
  const expectedPr = Number(label.slice(1));
  assert(label.startsWith('#') && Number.isSafeInteger(expectedPr) && expectedPr > 0);
  assert(
    isRecord(snapshot) &&
      Array.isArray(snapshot.prs) &&
      snapshot.prs.some((pr: unknown) => isRecord(pr) && pr.number === expectedPr),
    'Next live target is absent from the pinned snapshot'
  );
  const observations = [];
  for (const board of boards) {
    const scroller = board.element('.scroller');
    const row = board.element(`[data-pr="${expectedPr}"]`);
    const target = `Array.from(${board.root}.querySelectorAll('.tb-next-item')).find(button=>button.querySelector('.num')?.textContent?.trim()===${JSON.stringify(label)})`;
    const visible = `(()=>{const row=${row},scroller=${scroller};if(!row||!scroller)return false;const r=row.getBoundingClientRect(),v=scroller.getBoundingClientRect();return r.top>=v.top&&r.bottom<=v.bottom;})()`;
    assert.equal(await board.cdp.evaluate(`Boolean(${board.element('.panel')})`), false);
    await board.scrollToTop();
    const initial = await board.cdp.evaluate(
      `(()=>{const s=${scroller},r=${row}.getBoundingClientRect(),v=s.getBoundingClientRect();return{left:s.scrollLeft,away:r.top-v.top+s.scrollTop+r.height/2<s.scrollHeight/2?s.scrollHeight-s.clientHeight-s.scrollTop:-s.scrollTop};})()`
    );
    assert(
      isRecord(initial) && typeof initial.left === 'number' && typeof initial.away === 'number'
    );
    const box = await board.box(scroller);
    const wheel = (deltaX: number, deltaY: number) =>
      board.cdp.send('Input.dispatchMouseEvent', {
        type: 'mouseWheel',
        x: box.x + box.width / 2,
        y: box.y + box.height / 2,
        deltaX,
        deltaY,
      });
    await wheel(0, initial.away);
    await board.cdp.waitFor(
      `(()=>{const r=${row}.getBoundingClientRect(),v=${scroller}.getBoundingClientRect();return r.bottom<=v.top||r.top>=v.bottom;})()`,
      'Next live target is outside the viewport before activation'
    );
    const beforeJump = await board.cdp.evaluate(`${scroller}.scrollTop`);
    await board.click(target);
    await board.cdp.waitFor(
      `Boolean(${board.element(`.row.selected[data-pr="${expectedPr}"]`)})&&Boolean(${board.element(`.panel[aria-label="PR ${expectedPr}"]`)})&&(${visible})`,
      'Next live selects its exact PR, opens its detail and reveals the offscreen row'
    );
    const actual = await board.cdp.evaluate(
      `({selectedPr:${board.element('.row.selected')}?.getAttribute('data-pr'),detail:${board.element('.panel')}?.getAttribute('aria-label'),scrollTop:${scroller}.scrollTop})`
    );
    assert(isRecord(actual) && typeof actual.scrollTop === 'number');
    assert.equal(actual.selectedPr, String(expectedPr));
    assert.equal(actual.detail, `PR ${expectedPr}`);
    assert.notEqual(actual.scrollTop, beforeJump, 'Next live did not scroll to its offscreen row');
    observations.push({ beforeJump, ...actual });
    await board.click(board.element('.panel [aria-label="Close"]'));
    await board.cdp.waitFor(`!${board.element('.panel')}`, 'Next live detail closes');
    await board.scrollToTop();
    const left = await board.cdp.evaluate(`${scroller}.scrollLeft`);
    assert(typeof left === 'number');
    if (left !== initial.left) await wheel(initial.left - left, 0);
    await board.cdp.waitFor(
      `${scroller}.scrollTop===0&&${scroller}.scrollLeft===${initial.left}`,
      'Next live qualification restores the common viewport'
    );
    await board.neutralPointer();
  }
  await writeFile(
    path.join(output, 'next-live-activation.json'),
    JSON.stringify({ expectedPr, original: observations[0], embedded: observations[1] }, null, 2)
  );
}

/** Reopen the same graph without changing any capture, then move focus away before Escape. */
export async function qualifyRunSheetFocusRestoration(
  boards: VisualBoard[],
  expectedPr: number,
  output: string
): Promise<void> {
  assert.equal(boards.length, 2);
  const observations = [];
  for (const board of boards) {
    // :has() selects the actual graph action, not a forecast/decorative path item.
    const triggerSelector = '.panel[aria-label^="PR "] button.path-item:has(.path-open)';
    const trigger = board.element(triggerSelector);
    const close = board.element('.sheet [aria-label="Close run graph"]');
    await board.keyboardFocus(trigger);
    const focused = await board.runSheetOpenerWitness(triggerSelector);
    assert(
      isRecord(focused) && focused.focused && focused.disabled === false && focused.hasGraphAction,
      'RunSheet opener was not the enabled, focused graph action: ' + JSON.stringify(focused)
    );
    // Supply the native Enter virtual-key identity explicitly. This is a real
    // keyboard activation; do not call HTMLElement.click() as a test shortcut.
    for (const type of ['keyDown', 'keyUp']) {
      await board.cdp.send('Input.dispatchKeyEvent', {
        type,
        key: 'Enter',
        code: 'Enter',
        windowsVirtualKeyCode: 13,
        nativeVirtualKeyCode: 13,
        ...(type === 'keyDown' ? { text: '\r', unmodifiedText: '\r' } : {}),
      });
    }
    await board.cdp.waitFor(
      `Boolean(${board.element('.sheet')})`,
      'RunSheet opens from its focused trigger after native Enter activation'
    );
    await board.keyboardFocus(close);
    const before = await board.cdp.evaluate(
      `({inGraph:Boolean(${board.element('.sheet')}?.contains(document.activeElement)),onClose:document.activeElement===(${close}),onTrigger:document.activeElement===(${trigger})})`
    );
    assert(isRecord(before));
    assert.equal(before.inGraph, true);
    assert.equal(before.onClose, true);
    assert.equal(before.onTrigger, false, 'RunSheet focus witness never left its opener');
    await board.key('Escape');
    await board.cdp.waitFor(`!${board.element('.sheet')}`, 'Escape closes only RunSheet');
    const after = await board.cdp.evaluate(
      `({restored:document.activeElement===(${trigger}),detail:${board.element('.panel')}?.getAttribute('aria-label'),activeTag:document.activeElement?.tagName,activeLabel:document.activeElement?.getAttribute('aria-label')})`
    );
    assert(isRecord(after) && typeof after.restored === 'boolean');
    assert.equal(after.detail, `PR ${expectedPr}`, 'RunSheet Escape also closed its PR detail');
    observations.push({ before, after });
  }
  await writeFile(
    path.join(output, 'run-sheet-focus.json'),
    JSON.stringify(
      {
        requirement: 'Embedded RunSheet restores the exact opener after keyboard Escape.',
        reference:
          'The unchanged pinned original is observed, without claiming its focus result passes the host requirement.',
        original: observations[0],
        embedded: observations[1],
      },
      null,
      2
    )
  );
  assert.equal(
    observations[1]?.after.restored,
    true,
    'Embedded RunSheet did not restore focus to its actual opener'
  );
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
  const actual = await embedded.tooltipWitness(selector);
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
    // The pinned original measures its clip on pointer entry while the tooltip is
    // still disabled, so it opens on the next entry. Both boards receive the same
    // real enter, leave and re-enter input before the strict hover pair.
    await board.point(board.element(selector), 'hover');
    await board.neutralPointer();
    await board.point(board.element(selector), 'hover');
    await board.tooltipWitness(selector);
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
