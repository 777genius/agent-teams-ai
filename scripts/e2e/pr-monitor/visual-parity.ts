import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { connectFixtureCdp, type FixtureCdp } from './cdp.ts';
import {
  compareGeometry,
  freezeVisualEnvironment,
  isRecord,
  reloadPage,
  VisualBoard,
} from './visual-driver.ts';
import {
  ORIGINAL_PIN,
  type OriginalFixture,
  type OriginalServer,
  writeOriginalReceipt,
} from './visual-original.ts';
import { compareScreenshots } from './visual-pixels.ts';
import {
  prepareTooltipFamilyBaseline,
  qualifyFirstKeyboardTruncation,
  qualifyInitialFit,
  qualifyKeyboardRoutes,
  qualifyNextLiveActivation,
  qualifyRefreshVariants,
  qualifyRunSheetFocusRestoration,
  qualifyTooltipFamily,
  summarizeVisualRun,
  VISUAL_MATRIX,
  type AccessibilityCorrection,
  type TooltipFamilyReceipt,
  type VisualRunSummary,
} from './visual-acceptance.ts';
import {
  supplementalSnapshot,
  SUPPLEMENTAL_AGENT_FIXING_PR,
  SUPPLEMENTAL_CANCELLED_PR,
  SUPPLEMENTAL_CLOSED_PR,
  SUPPLEMENTAL_LOCAL_PR,
} from './visual-supplemental.ts';

interface SemanticAdaptations {
  reason: string;
  declarations: string[];
  originalCards: unknown;
  embeddedCards: unknown;
  originalTooltips: unknown;
  embeddedTooltips: unknown;
}
interface CaseResult {
  name: string;
  passed: boolean;
  original: string;
  embedded: string;
  diff: string;
  geometryErrors: string[];
  pixels: Record<string, number>;
  snapshotSha256: string;
  semanticAdaptations?: SemanticAdaptations;
}

/** Actual pairs from two independent windows; no generated expected image or pixel masks. */
export async function qualifyVisualParity(input: {
  embedded: FixtureCdp;
  cdpPort: string;
  fixture: OriginalFixture;
  server: OriginalServer;
  output: string;
  renderingReceiptPath: string;
  reopenEmbedded(): Promise<void>;
}): Promise<string[]> {
  const { fixture, server } = input;
  const output = path.join(input.output, 'visual');
  await mkdir(output, { recursive: true });
  await writeOriginalReceipt(output, fixture);
  const renderingBytes = await readFile(input.renderingReceiptPath, 'utf8');
  const rendering: unknown = JSON.parse(renderingBytes);
  assert(
    isRecord(rendering) &&
      rendering.requestedTextAntialiasing === 'grayscale' &&
      rendering.chromiumSwitch === 'disable-lcd-text' &&
      rendering.switchPresent === true &&
      rendering.appliedBeforeReady === true &&
      typeof rendering.sharedBrowserProcessId === 'number' &&
      Number.isSafeInteger(rendering.sharedBrowserProcessId) &&
      rendering.sharedBrowserProcessId > 0,
    'Paired captures require the actual shared Electron main-process rendering receipt'
  );
  await writeFile(path.join(output, 'rendering-policy.json'), renderingBytes);
  const list: unknown = await (await fetch(`http://127.0.0.1:${input.cdpPort}/json/list`)).json();
  assert(Array.isArray(list));
  const target: unknown = list.find(
    (entry: unknown) => isRecord(entry) && entry.type === 'page' && entry.url === server.url
  );
  assert(
    isRecord(target) && typeof target.webSocketDebuggerUrl === 'string',
    'Independent original demo window missing'
  );
  const originalCdp = await connectFixtureCdp(target.webSocketDebuggerUrl);
  const embedded = new VisualBoard(input.embedded, 'document.querySelector(".inflight-board")');
  const original = new VisualBoard(originalCdp, 'document.querySelector("#root")');
  const boards = [original, embedded];
  const results: CaseResult[] = [];
  const accessibilityCorrections: AccessibilityCorrection[] = [];
  const tooltipInteractions: TooltipFamilyReceipt[] = [];
  const verticalViewports: { transition: string; original: unknown; embedded: unknown }[] = [];
  const exceptions: unknown[] = [];
  let snapshot = fixture.demo;
  let failure: unknown;
  let summary: VisualRunSummary | undefined;
  const both = async (action: (board: VisualBoard) => Promise<void>) => {
    for (const board of boards) await action(board);
  };
  const alignVerticalViewport = async (transition: string) => {
    const originalView = await original.scrollToTop();
    const embeddedView = await embedded.scrollToTop();
    verticalViewports.push({ transition, original: originalView, embedded: embeddedView });
  };
  const leaveDetailTrigger = async () => {
    await both(async (board) => {
      await board.neutralPointer();
      await board.cdp.waitFor(
        `!Array.from(document.querySelectorAll('[role="tooltip"]')).some(tip=>{const r=tip.getBoundingClientRect();return r.width>0&&r.height>0&&getComputedStyle(tip).visibility==='visible';})`,
        'pointer departure dismisses the title tooltip before the detail comparison'
      );
    });
  };
  const capture = async (name: string) => {
    assert(!results.some((result) => result.name === name), 'Duplicate visual capture: ' + name);
    await both((board) => board.settle());
    assert.equal(
      await input.embedded.evaluate(
        `(()=>{const root=document.querySelector('.inflight-board');return Array.from(document.querySelectorAll('.display-pop,[data-slot="dropdown-popover"],[role="tooltip"]')).filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&!root.contains(e);}).length;})()`
      ),
      0,
      'An original overlay escaped the scoped embedded root'
    );
    const [a, b] = await Promise.all(boards.map((board) => board.screenshot()));
    const [left, right] = await Promise.all(boards.map((board) => board.geometry()));
    assert(a && b && left && right);
    const { diff, ...pixels } = compareScreenshots(a, b);
    const geometryErrors = compareGeometry(left, right);
    let semanticAdaptations: SemanticAdaptations | undefined;
    if (
      [
        '32-no-agent-focus',
        '32-row-detail-no-agent-focus',
        '32-running-forecast-focus',
        '32-forecast-focus',
        '32-freshness-focus',
        '36-supplemental-local-waiting-bb-detail',
        '37-agent-quote-focus',
        '38-agent-context-focus',
        '43-row-detail-agent-fixing-focus',
      ].includes(name)
    ) {
      const cards = await Promise.all(
        boards.map((board) =>
          board.cdp.evaluate(
            `Array.from(${board.root}.querySelectorAll('.panel .card')).map(card=>card.innerText)`
          )
        )
      );
      const tooltips = await Promise.all(
        boards.map((board) =>
          board.cdp.evaluate(
            `Array.from(document.querySelectorAll('[role="tooltip"]')).filter(tip=>{const r=tip.getBoundingClientRect();return r.width>0&&r.height>0;}).map(tip=>tip.innerText)`
          )
        )
      );
      semanticAdaptations = {
        reason:
          'Existing plan-approved semantic adaptations are recorded without masks or a relaxed parity gate. Any pixel/geometry failure remains a strict failure pending assessment of the actual comparison.',
        declarations: [
          'Plan §17.6: On this Mac → On this device, including local-agent tooltip descriptions.',
          'The legacy forecast hint uses workflow order, and fresh source labels describe Desktop updates and host management.',
          'Read-only authority wording: upstream reference and committed-tree/default-branch evidence do not imply unobserved CI or master authority.',
          'Observed wait-for-user state and token totals remain explicit; the original fixture renderer may omit those meanings.',
        ],
        originalCards: cards[0],
        embeddedCards: cards[1],
        originalTooltips: tooltips[0],
        embeddedTooltips: tooltips[1],
      };
    }
    const originalName = name + '-original.png';
    const embeddedName = name + '-embedded.png';
    const diffName = name + '-diff.png';
    const result = {
      name,
      passed: pixels.changedFraction <= 0.005 && geometryErrors.length === 0,
      original: originalName,
      embedded: embeddedName,
      diff: diffName,
      geometryErrors,
      pixels,
      snapshotSha256: createHash('sha256').update(JSON.stringify(snapshot)).digest('hex'),
      ...(semanticAdaptations ? { semanticAdaptations } : {}),
    };
    results.push(result);
    await Promise.all([
      writeFile(path.join(output, originalName), a),
      writeFile(path.join(output, embeddedName), b),
      writeFile(path.join(output, diffName), diff),
      writeFile(
        path.join(output, name + '-geometry.json'),
        JSON.stringify({ originalGeometry: left, embeddedGeometry: right, ...result }, null, 2)
      ),
    ]);
    process.stdout.write(
      `[PR Monitor E10] ${name}: ${(pixels.changedFraction * 100).toFixed(3)}% differing pixels; ${geometryErrors.length} geometry differences\n`
    );
  };
  const matchViewport = async (reload = true) => {
    const rect = await embedded.box();
    await originalCdp.send('Emulation.setDeviceMetricsOverride', {
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      deviceScaleFactor: 1,
      mobile: false,
    });
    if (reload) await reloadPage(originalCdp);
    await original.ready();
  };
  // The original reloads its page for a new snapshot; the embedded fixture remounts
  // its board for the same swap. The extra task lets that remount commit first.
  const showSnapshot = async (next: typeof snapshot) => {
    snapshot = next;
    server.setSnapshot(next);
    await input.embedded.evaluate(
      `(async()=>{window.dispatchEvent(new CustomEvent('pr-monitor-visual-snapshot',{detail:${JSON.stringify(next)}}));await new Promise(resolve=>setTimeout(resolve,0));return true;})()`
    );
    await reloadPage(originalCdp);
    await both((board) => board.ready());
  };
  const shipped = (board: VisualBoard) =>
    `Array.from(${board.root}.querySelectorAll('.section-head')).find(e=>e.querySelector('.section-name')?.textContent?.trim()==='Shipped')`;
  try {
    originalCdp.on('Runtime.exceptionThrown', (event) => exceptions.push(event));
    await originalCdp.send('Runtime.enable');
    await originalCdp.send('Page.enable');
    await freezeVisualEnvironment(originalCdp, fixture.clock);
    await embedded.ready();
    await matchViewport();
    const fonts = [];
    for (const board of boards) {
      const witness = await board.fontWitness();
      assert.equal(witness.sha256, ORIGINAL_PIN.fontSha256, 'Renderer used a different Allo asset');
      fonts.push(witness);
    }
    await writeFile(
      path.join(output, 'fonts.json'),
      JSON.stringify({ original: fonts[0], embedded: fonts[1] }, null, 2)
    );
    await writeFile(
      path.join(output, 'browser.json'),
      JSON.stringify(await input.embedded.send('Browser.getVersion'), null, 2)
    );
    const animations = [];
    for (const board of boards) animations.push(await board.animationWitness());
    await writeFile(
      path.join(output, 'animations.json'),
      JSON.stringify(
        { original: animations[0], embedded: animations[1], realTimeAdvance: true },
        null,
        2
      )
    );
    await both((board) => board.neutralPointer());
    await alignVerticalViewport('initial');
    await capture('01-stage-merge-default');
    await qualifyInitialFit(boards, fixture.demo, output);
    accessibilityCorrections.push(
      await qualifyFirstKeyboardTruncation(original, embedded, output, capture)
    );

    // Same explicit stale-source variant, independently rendered by each source tree.
    assert(isRecord(fixture.demo.sources));
    await showSnapshot({
      ...fixture.demo,
      sources: {
        ...fixture.demo.sources,
        githubAt: new Date(fixture.clock - 30 * 60_000).toISOString(),
        localAt: new Date(fixture.clock - 30 * 60_000).toISOString(),
      },
    });
    await both((board) =>
      board.cdp.waitFor(
        `${board.element('.board')}?.classList.contains('stale')`,
        'stale source dimming'
      )
    );
    await alignVerticalViewport('stale-source');
    await capture('02-stale-source');
    await showSnapshot(fixture.demo);
    await alignVerticalViewport('restored-fresh-source');

    for (const [name, selector] of [
      ['03-needs-hover', '.tb-needs'],
      ['04-landed-registry-hover', '.tb-landed'],
      ['05-time-split-hover', '.tb-split'],
    ]) {
      assert(name && selector);
      const witnesses: Awaited<ReturnType<VisualBoard['tooltipWitness']>>[] = [];
      await both(async (board) => {
        await board.point(board.element(selector), 'hover');
        // Existence alone is insufficient: React Aria may retain a hidden portal.
        // Require the tooltip associated with this exact trigger to be visible and unclipped.
        witnesses.push(await board.tooltipWitness(selector));
      });
      await writeFile(
        path.join(output, name + '-tooltip.json'),
        JSON.stringify({ name, original: witnesses[0], embedded: witnesses[1] }, null, 2)
      );
      await capture(name);
      await both((board) => board.neutralPointer());
    }
    await qualifyNextLiveActivation(boards, fixture.demo, output);
    await both((board) => board.click(board.button('Display')));
    await capture('06-display-popover');
    await both((board) => board.choose('Grouping', 'Conversation'));
    await capture('07-conversation-group');
    await both((board) => board.choose('Grouping', 'No grouping'));
    await capture('08-no-grouping');
    for (const [name, order] of [
      ['09-activity-order', 'Last activity'],
      ['10-created-order', 'Created'],
      ['11-number-order', 'PR number'],
    ]) {
      assert(name && order);
      await both((board) => board.choose('Ordering', order));
      await capture(name);
    }
    await both(async (board) => {
      await board.choose('Grouping', 'Stage');
      await board.choose('Ordering', 'Merge status');
    });
    await both((board) => board.click(shipped(board)));
    await capture('12-shipped-history');
    await both((board) => board.click(shipped(board)));

    assert(Array.isArray(fixture.demo.prs));
    const pr: unknown = fixture.demo.prs.find(
      (entry: unknown) =>
        isRecord(entry) &&
        entry.state === 'open' &&
        Array.isArray(entry.sessionIds) &&
        entry.sessionIds.length &&
        Array.isArray(entry.spans) &&
        entry.spans.some(
          (span: unknown) => isRecord(span) && Array.isArray(span.lanes) && span.lanes.length
        )
    );
    assert(
      isRecord(pr) && typeof pr.number === 'number',
      'Pinned demo has no agent/run detail case'
    );
    await both((board) => board.click(board.element(`[data-pr="${pr.number}"] .gutter .title`)));
    await both((board) =>
      board.cdp.waitFor(board.element('.panel .convo'), 'original agent conversation detail')
    );
    // The click leaves the pointer on a clipped title. Its first-entry tooltip differs
    // only by the approved early measurement (pair 26 covers hover), so leave it first.
    await both((board) => board.neutralPointer());
    await capture('13-agent-detail');
    const medianTiming = await qualifyTooltipFamily(boards, capture, '28-median-timing', {
      expression: (board) => board.element('.panel .stage-usual'),
      selector: () => '.panel .stage-usual',
    });
    assert(medianTiming.text.startsWith('The tick is the usual time:'));
    tooltipInteractions.push(medianTiming);
    await both((board) => board.click(board.element('.panel button.path-item')));
    await both((board) =>
      board.cdp.waitFor(board.element('[aria-label="Run graph"] .node'), 'run DAG nodes')
    );
    await capture('14-run-dag');
    await both(async (board) => {
      await board.point(board.element('.sheet .node:not(.inert)'), 'hover');
      await board.cdp.waitFor(
        'document.querySelector("[role=tooltip]")',
        'run node detail tooltip'
      );
    });
    await capture('15-run-node-hover');
    tooltipInteractions.push(
      await qualifyTooltipFamily(
        boards,
        capture,
        '31-run-node',
        {
          expression: (board) => board.element('.sheet .node:not(.inert)'),
          selector: () => '.sheet .node:not(.inert)',
        },
        false
      )
    );
    await both((board) => board.neutralPointer());
    await both((board) => board.key('Escape'));
    await both((board) =>
      board.cdp.waitFor(`!${board.element('.sheet')}`, 'Escape closes run graph')
    );
    await qualifyRunSheetFocusRestoration(boards, pr.number, output);
    await both((board) => board.click(board.element('.panel [aria-label="Close"]')));
    // The standalone focus correction intentionally observes different restoration
    // behavior. Start keyboard parity from the same snapshot and view controls so
    // its Tab traversal cannot leave only one Next live strip scrolled sideways.
    await showSnapshot(snapshot);
    await both(async (board) => {
      await board.choose('Grouping', 'Stage');
      await board.choose('Ordering', 'Merge status');
      assert.equal(
        await board.cdp.evaluate(`${board.element('.tb-next')}.scrollLeft`),
        0,
        'Keyboard parity must start with the complete Next live strip visible'
      );
    });
    await alignVerticalViewport('keyboard-parity-baseline');
    await both((board) => board.click(board.element('.corner')));
    await both((board) => board.key('j'));
    await capture('16-keyboard-next-row');
    await both((board) => board.key('k'));
    await capture('17-keyboard-previous-row');
    await both((board) => board.key('Escape'));
    await both((board) => board.click(board.element('[aria-label="Zoom in"]')));
    await capture('18-zoom-in');
    await both((board) => board.click(board.element('[aria-label="Zoom out"]')));
    await both(async (board) => {
      const r = await board.box(board.element('.scroller'));
      await board.cdp.send('Input.dispatchMouseEvent', {
        type: 'mouseWheel',
        x: r.x + r.width - 180,
        y: r.y + 100,
        deltaX: 0,
        deltaY: -32,
        modifiers: 2,
      });
    });
    await capture('19-trackpad-pinch');
    await both((board) => board.click(board.element('.corner')));
    await both((board) => board.key('n'));
    await capture('20-keyboard-now');

    // The original demo intentionally disables persistence; compare the restored
    // embedded view against the independently driven equivalent original view.
    await both(async (board) => {
      await board.choose('Grouping', 'Conversation');
      await board.choose('Ordering', 'PR number');
    });
    const prefs = `Object.fromEntries(Object.entries(localStorage).filter(([key])=>key.startsWith('inflight:view:v1:')))`;
    const saved = await input.embedded.evaluate(prefs);
    assert(
      isRecord(saved) && Object.keys(saved).length === 1,
      'Preference is not scoped to the single fixture project'
    );
    await reloadPage(input.embedded);
    // Desktop starts on its dashboard after a renderer reload. Re-enter the same
    // owned project through the host UI before checking the board's saved view.
    await input.reopenEmbedded();
    await embedded.ready();
    await embedded.settle();
    assert.deepEqual(
      await input.embedded.evaluate(prefs),
      saved,
      'Renderer reload lost scoped board preferences'
    );
    await capture('21-restored-preferences');

    const hostTheme = await input.embedded.evaluate('document.documentElement.className');
    await input.embedded.evaluate(
      `document.documentElement.classList.remove('dark');document.documentElement.classList.add('light')`
    );
    await capture('22-light-host-isolation');
    await input.embedded.evaluate(
      `document.documentElement.className=${JSON.stringify(hostTheme)}`
    );
    await qualifyKeyboardRoutes(boards, capture, output);
    await prepareTooltipFamilyBaseline(boards, output);

    // Each original tooltip family is reached through native Tab order and mouse input.
    for (const [name, selector] of [
      ['section', '.section-name'],
      ['section-summary', '.section-summary'],
      ['row-icon', '.pr-icon-hint'],
      ['row-status', '.state'],
      ['agent', '.gutter .agent:not(.none)'],
      ['no-agent', '.gutter .agent.none'],
      ['run-progress', '.runbar'],
      ['row-detail-status', '[data-pr="1994"] .detail-line'],
      ['row-detail-no-agent', '[data-pr="1985"] .detail-line'],
      ['ejection-chip', '.chip.danger'],
      ['stack-chip', '.chip.stack'],
      ['review-chip', '.chip:not(.danger):not(.stack)'],
      ['stage', '.seg:not(.seg-pill):not(.seg-wait)'],
      ['running-forecast', '.seg-pill:not(.seg-wait)'],
      ['forecast', '.proj-end'],
      ['next-status', '.rail-next'],
      ['opened-marker', '.marker-opened'],
      ['queue-marker', '.marker-enqueued'],
      ['ejected-marker', '.marker-ejected'],
      ['merged-marker', '.marker-merged'],
      ['deployment-globe', '.deploy-mark'],
      ['agent-activity', '.activity'],
      ['agent-mark', '.agent-mark'],
      ['needs-summary', '.tb-needs'],
      ['next-live', '.tb-next-item'],
      ['landed-summary', '.tb-landed'],
      ['time-split', '.tb-split'],
      ['accuracy', '.tb-accuracy'],
      ['freshness', '.tb-stamp'],
    ]) {
      assert(name && selector);
      const related =
        name === 'row-status' ? '.seg-wait' : name === 'forecast' ? '.projection' : null;
      const receipt = await qualifyTooltipFamily(
        boards,
        capture,
        '32-' + name,
        {
          expression: (board) =>
            related
              ? `${board.element(related)}.closest('[data-pr]').querySelector(${JSON.stringify(selector)})`
              : board.element(selector),
          selector: () => (related ? `[data-pr]:has(${related}) ${selector}` : selector),
        },
        !['needs-summary', 'landed-summary', 'time-split'].includes(name)
      );
      if (name === 'row-detail-status')
        assert(
          receipt.text.includes('built green, merges after #1995'),
          'StatusTip branch missing'
        );
      if (name === 'row-detail-no-agent')
        assert(receipt.text.startsWith('no agent on it'), 'NoAgentTip branch missing');
      if (related) {
        const equivalent = await qualifyTooltipFamily(
          boards,
          capture,
          '32-' + name + '-rail-trigger',
          {
            expression: (board) => board.element(related),
            selector: () => related,
          },
          false
        );
        assert.equal(equivalent.text, receipt.text, 'Reused tooltip imagery has different content');
        receipt.equivalentTriggers = [equivalent];
      }
      tooltipInteractions.push(receipt);
    }
    tooltipInteractions.push(
      await qualifyTooltipFamily(boards, capture, '33-refresh', {
        expression: (board) => board.button('Refresh'),
        selector: () => '.tb-controls button[aria-describedby]',
      })
    );
    await qualifyRefreshVariants(boards, server, capture, output);
    await both((board) => board.click(shipped(board)));
    for (const [name, selector] of [
      ['history-status', '.history-fact'],
      ['shipped-note', '.shipped-note'],
      ['deployed-marker', '.marker-deployed'],
    ]) {
      assert(name && selector);
      tooltipInteractions.push(
        await qualifyTooltipFamily(boards, capture, '34-' + name, {
          expression: (board) => board.element(selector),
          selector: () => selector,
        })
      );
    }
    await both((board) => board.click(shipped(board)));

    const supplemental = supplementalSnapshot(fixture.demo);
    await writeFile(
      path.join(output, 'supplemental-snapshot.json'),
      JSON.stringify(supplemental, null, 2)
    );
    await showSnapshot(supplemental);
    await both(async (board) => {
      await board.cdp.waitFor(
        board.element(`[data-pr="${SUPPLEMENTAL_LOCAL_PR}"]`),
        'supplemental local row'
      );
      await board.choose('Grouping', 'No grouping');
      await board.choose('Ordering', 'PR number');
      await board.click(board.element('.corner'));
      for (let i = 0; i < 16; i++) await board.key('-');
      for (let i = 0; i < 4; i++) await board.key('+', 8);
      await board.key('n');
      for (const selector of ['.local-run', '.tick']) {
        const target = await board.box(
          board.element(`[data-pr="${SUPPLEMENTAL_LOCAL_PR}"] ${selector}`)
        );
        assert(
          target.width > 0 && target.height > 0,
          'Supplemental local tooltip target is not rendered: ' + selector
        );
      }
      await board.cdp.waitFor(
        board.element(`[data-pr="${SUPPLEMENTAL_CANCELLED_PR}"] .seg-cancelled`),
        'cancelled attempt remains visible'
      );
    });
    await alignVerticalViewport('supplemental-rows');
    await capture('35-supplemental-cancelled-local-rows');
    await both((board) =>
      board.cdp.waitFor(
        `${board.element(`[data-pr="${SUPPLEMENTAL_AGENT_FIXING_PR}"] .detail-line`)}?.textContent?.trim()==='agent fixing'`,
        'the failed supplemental row has an agent fixing its exact branch'
      )
    );
    await prepareTooltipFamilyBaseline(boards, output, 'supplemental');
    const agentFixing = await qualifyTooltipFamily(boards, capture, '43-row-detail-agent-fixing', {
      expression: (board) =>
        board.element(`[data-pr="${SUPPLEMENTAL_AGENT_FIXING_PR}"] .detail-line`),
      selector: () => `[data-pr="${SUPPLEMENTAL_AGENT_FIXING_PR}"] .detail-line`,
    });
    assert(agentFixing.text.startsWith('Agent fixing'), 'AgentFixingTip branch missing');
    tooltipInteractions.push(agentFixing);
    await both((board) =>
      board.click(board.element(`[data-pr="${SUPPLEMENTAL_LOCAL_PR}"] .gutter .title`))
    );
    await both((board) =>
      board.cdp.waitFor(
        `${board.element('.panel')}?.innerText.includes('2 commits not pushed')&&${board.element('.panel')}.innerText.includes('TEST waiting for the requested decision')&&${board.element('.panel')}.innerText.includes('bb')`,
        'local worktree and waiting bb detail'
      )
    );
    await leaveDetailTrigger();
    await capture('36-supplemental-local-waiting-bb-detail');
    tooltipInteractions.push(
      await qualifyTooltipFamily(boards, capture, '37-agent-quote', {
        expression: (board) => board.element('.panel .quote'),
        selector: () => '.panel .quote',
      })
    );
    tooltipInteractions.push(
      await qualifyTooltipFamily(boards, capture, '38-agent-context', {
        expression: (board) => board.element('.panel .ctx'),
        selector: () => '.panel .ctx',
      })
    );
    await both((board) => board.click(board.element('.panel [aria-label="Close"]')));
    for (const [name, selector] of [
      ['local-run', '.local-run'],
      ['failed-local-marker', '.tick'],
    ]) {
      assert(name && selector);
      tooltipInteractions.push(
        await qualifyTooltipFamily(boards, capture, '39-' + name, {
          expression: (board) => board.element(`[data-pr="${SUPPLEMENTAL_LOCAL_PR}"] ${selector}`),
          selector: () => `[data-pr="${SUPPLEMENTAL_LOCAL_PR}"] ${selector}`,
        })
      );
    }
    const quiet = (board: VisualBoard) =>
      `Array.from(${board.root}.querySelectorAll('.section-head')).find(e=>e.querySelector('.section-name')?.textContent?.trim()==='Quiet')`;
    await both((board) => board.click(quiet(board)));
    await both((board) =>
      board.click(board.element(`[data-pr="${SUPPLEMENTAL_CLOSED_PR}"] .gutter .title`))
    );
    await both((board) =>
      board.cdp.waitFor(
        `${board.element('.panel')}?.innerText.includes('TEST recently closed without merge')`,
        'closed-unmerged detail'
      )
    );
    await leaveDetailTrigger();
    await capture('40-supplemental-closed-without-merge');
    await both((board) => board.click(board.element('.panel [aria-label="Close"]')));
    await both((board) => board.click(quiet(board)));

    // Restore the untouched demo before the existing narrow-pane comparison.
    await showSnapshot(fixture.demo);
    await both(async (board) => {
      await board.choose('Grouping', 'Conversation');
      await board.choose('Ordering', 'PR number');
    });

    // Stage only the host's existing pane model; actual board interactions remain CDP input.
    const wideWidth = (await embedded.box()).width;
    await input.embedded.evaluate(
      `(()=>{const s=window.__agentTeamsDevStore.getState(),tab=s.getAllPaneTabs().find(t=>t.type==='pr-monitor'),pane=s.getPaneForTab(tab.id);s.splitPane(pane,tab.id,'right');})()`
    );
    await input.embedded.waitFor(
      'window.__agentTeamsDevStore.getState().paneLayout.panes.length===2',
      'actual host split pane'
    );
    await input.embedded.waitFor(
      `(()=>{const r=document.querySelector('.inflight-board')?.getBoundingClientRect();return r&&r.width>0&&r.width<${wideWidth * 0.75};})()`,
      'board resized into its actual narrow pane'
    );
    await embedded.ready();
    await matchViewport(false);
    // A common minimum zoom is reached by real keyboard actions at both widths.
    await both(async (board) => {
      await board.click(board.element('.corner'));
      for (let i = 0; i < 16; i++) await board.key('-');
      await board.key('n');
    });
    await alignVerticalViewport('restored-demo-narrow-pane');
    await capture('23-narrow-split-pane');
    await both((board) => board.click(board.element(`[data-pr="${pr.number}"] .gutter .title`)));
    await capture('24-narrow-detail');
    for (const board of boards) {
      const panel = await board.box(board.element('.panel'));
      const pane = await board.box();
      assert(
        panel.x >= pane.x - 1 && panel.x + panel.width <= pane.x + pane.width + 1,
        'Detail escaped the split pane'
      );
    }
    assert.equal(exceptions.length, 0, JSON.stringify(exceptions));
    assert.equal(
      results.length,
      VISUAL_MATRIX.strictPairs,
      'Incomplete original and supplemental distinct visual matrix'
    );
    assert.equal(
      tooltipInteractions.length,
      VISUAL_MATRIX.tooltipFamilies,
      'Incomplete native tooltip family matrix'
    );
    assert.equal(
      tooltipInteractions.reduce(
        (count, family) => count + (family.equivalentTriggers?.length ?? 0),
        0
      ),
      VISUAL_MATRIX.equivalentTriggers,
      'Missing same-content queue-wait or forecast-rail trigger receipts'
    );
    assert.equal(
      accessibilityCorrections.length,
      VISUAL_MATRIX.accessibilityCorrections,
      'Missing keyboard-first accessibility correction evidence'
    );
  } catch (error) {
    failure = error instanceof Error ? error : new Error(String(error));
  } finally {
    summary = summarizeVisualRun(results, accessibilityCorrections, tooltipInteractions, failure);
    await writeFile(
      path.join(output, 'comparison.json'),
      JSON.stringify(
        {
          threshold: { channelDelta: 16, differingFraction: 0.005, geometryCssPixels: 1 },
          masks: [],
          independentBaseline: true,
          ...summary,
          cases: results,
          accessibilityCorrections,
        },
        null,
        2
      )
    );
    await writeFile(
      path.join(output, 'index.html'),
      renderVisualGallery(results, accessibilityCorrections, summary)
    );
    await writeFile(
      path.join(output, 'tooltip-interactions.json'),
      JSON.stringify(tooltipInteractions, null, 2)
    );
    await writeFile(
      path.join(output, 'vertical-viewports.json'),
      JSON.stringify(verticalViewports, null, 2)
    );
    await originalCdp.close();
  }
  if (failure !== undefined) throw failure;
  assert(summary, 'Visual comparison did not produce a whole-run receipt');
  assert.equal(
    summary.passed,
    true,
    `Visual parity ${summary.status}: ${summary.failedCases.join(', ')}; inspect visual/index.html and comparison.json`
  );
  return [
    `E10: ${results.length} independent original/embedded pairs; exact pinned demo/font, same Electron/DPR/clock; <=0.5% pixel difference and <=1px geometry; no masks`,
    'E10: native Tab/mouse tooltip families, automatic initial fit, arrows/g/+/-, Escape/focus, original and supplemental local/cancelled/closed/waiting/bb states; explicit keyboard-first clipped-text accessibility correction',
    'E10: grouping/ordering, stale, summary/registry hovers, agent detail, DAG, keyboard, zoom/pinch, preferences reload, light shell and real split pane',
  ];
}

export function renderVisualGallery(
  results: CaseResult[],
  corrections: AccessibilityCorrection[],
  summary: VisualRunSummary
): string {
  const escape = (value: string) =>
    value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
  const status = `<section aria-label="Visual run status"><h2 class="${summary.passed ? '' : 'fail'}">Visual matrix: ${summary.status}</h2><p>${summary.complete ? 'Every required state has a receipt.' : 'This run is incomplete; passing individual captures do not qualify E10.'} Inspection of the actual gallery remains required.</p><table><thead><tr><th>Evidence</th><th>Completed</th><th>Required</th></tr></thead><tbody>${Object.entries(
    summary.counts
  )
    .map(
      ([name, count]) =>
        `<tr><td>${escape(name.replaceAll(/([A-Z])/g, ' $1').toLowerCase())}</td><td>${count.completed}</td><td>${count.required}</td></tr>`
    )
    .join(
      ''
    )}</tbody></table>${summary.failedCases.length ? `<p class="fail">Strict comparison failures: ${escape(summary.failedCases.join(', '))}</p>` : ''}${summary.failedCorrections.length ? `<p class="fail">Accessibility correction failures: ${escape(summary.failedCorrections.join(', '))}</p>` : ''}${summary.error ? `<h3>Run failure</h3><pre class="fail">${escape(summary.error)}</pre>` : ''}</section>`;
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><title>Inflight original / Desktop E10</title><style>body{font:14px system-ui;background:#101013;color:#ededf0;margin:24px}section{margin-bottom:32px}article{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}img{width:100%;border:1px solid #555}a{color:#9aa1ff}.fail{color:#ef5b60}td,th{text-align:left;padding:4px 20px 4px 0}pre{white-space:pre-wrap}</style><h1>Independent original / Desktop comparison</h1>${status}<p>Same data, clock, Allo font, Electron version, DPR and root dimensions. No pixels are masked. Red pixels show channel differences above 16/255; gate allows at most 0.5% and no geometry error above 1 CSS px. Actual metrics are in comparison.json.</p>${results
    .map(
      (result) =>
        `<section><h2 class="${result.passed ? '' : 'fail'}">${escape(result.name)} · ${result.passed ? 'Strict parity PASS' : 'Strict parity FAIL'} · ${(result.pixels.changedFraction! * 100).toFixed(3)}%</h2>${result.semanticAdaptations ? `<details><summary>Existing approved semantic adaptations — actual text and geometry retained</summary><p>${escape(result.semanticAdaptations.reason)}</p><ul>${result.semanticAdaptations.declarations.map((item) => `<li>${escape(item)}</li>`).join('')}</ul><h3>Actual original cards and tooltips</h3><pre>${escape(JSON.stringify({ cards: result.semanticAdaptations.originalCards, tooltips: result.semanticAdaptations.originalTooltips }, null, 2))}</pre><h3>Actual embedded cards and tooltips</h3><pre>${escape(JSON.stringify({ cards: result.semanticAdaptations.embeddedCards, tooltips: result.semanticAdaptations.embeddedTooltips }, null, 2))}</pre><p>Exact geometry differences: ${escape(JSON.stringify(result.geometryErrors))}</p></details>` : ''}<article>${[
          ['Original', result.original],
          ['Embedded', result.embedded],
          ['Unmasked diff', result.diff],
        ]
          .map(
            ([label, file]) =>
              `<div><h3>${label}</h3><a href="${escape(file!)}"><img src="${escape(file!)}" alt="${escape(result.name)} ${label}"></a></div>`
          )
          .join('')}</article></section>`
    )
    .join('')}</html>`;
  const correctionMarkup = corrections
    .map(
      (item) =>
        `<section><h2 class="${item.passed ? '' : 'fail'}">${escape(item.name)} · explicit accessibility correction · ${item.passed ? 'PASS' : 'FAIL'}</h2><p>${escape(item.reason)}</p><p>Raw first-focus pixel difference: ${(item.pixels.changedFraction! * 100).toFixed(3)}%. Non-tooltip geometry errors: ${escape(JSON.stringify(item.geometryErrors))}.</p><article><div><h3>Pinned original, first keyboard focus</h3><a href="${escape(item.original)}"><img src="${escape(item.original)}" alt="Original keyboard focus"></a></div><div><h3>Embedded, first keyboard focus</h3><a href="${escape(item.embedded)}"><img src="${escape(item.embedded)}" alt="Accessible keyboard focus"></a></div><div><h3>Unmasked first-focus diff</h3><a href="${escape(item.diff)}"><img src="${escape(item.diff)}" alt="First keyboard focus difference"></a></div></article></section>`
    )
    .join('');
  return html.replace('</html>', correctionMarkup + '</html>');
}
