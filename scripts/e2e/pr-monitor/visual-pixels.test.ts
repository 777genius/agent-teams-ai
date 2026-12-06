import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { createContext, runInContext, runInNewContext } from 'node:vm';
import { buildInflightRows, groupInflightRows, type InflightSnapshot } from '@pr-monitor/core';
import type { FixtureCdp } from './cdp.ts';
import { compareScreenshots, decodeScreenshot, encodeScreenshot } from './visual-pixels.ts';
import {
  qualifyTooltipContent,
  summarizeVisualRun,
  VISUAL_MATRIX,
  type TooltipFamilyReceipt,
} from './visual-acceptance.ts';
import { compareFirstKeyboardGeometry, type Geometry, VisualBoard } from './visual-driver.ts';
import { originalWindowBanner } from './visual-original.ts';
import { renderVisualGallery } from './visual-parity.ts';
import { supplementalSnapshot, SUPPLEMENTAL_LOCAL_PR } from './visual-supplemental.ts';

test('repeated chunk banners configure rendering once and own one original window across readiness', async () => {
  let appReady = false;
  const switches = new Set<string>();
  const switchAppends: string[] = [];
  let readySubscriptions = 0;
  const renderingWrites: { path: string; text: string; options: unknown }[] = [];
  let markReady: (() => void) | undefined;
  const ready = new Promise<void>((resolve) => {
    markReady = resolve;
  });
  const windows: OwnedWindow[] = [];
  class OwnedWindow extends EventEmitter {
    visible: boolean;
    url?: string;
    constructor(options: { show?: boolean }) {
      super();
      this.visible = options.show !== false;
      windows.push(this);
    }
    loadURL(url: string): Promise<void> {
      this.url = url;
      return Promise.resolve();
    }
  }
  const context = {
    process: { type: 'browser', pid: 4242 },
    require(name: string) {
      if (name === 'node:worker_threads') return { isMainThread: true };
      if (name === 'node:fs')
        return {
          writeFileSync(path: string, text: string, options: unknown) {
            assert.equal(appReady, false, 'The native rendering receipt must precede readiness');
            if (renderingWrites.some((write) => write.path === path))
              throw Object.assign(new Error('Exclusive rendering receipt already exists'), {
                code: 'EEXIST',
              });
            renderingWrites.push({ path, text, options: JSON.parse(JSON.stringify(options)) });
          },
        };
      assert.equal(name, 'electron');
      return {
        app: {
          isReady: () => appReady,
          commandLine: {
            hasSwitch: (name: string) => switches.has(name),
            appendSwitch(name: string) {
              assert.equal(appReady, false);
              assert.equal(windows.length, 0, 'Text rasterization must precede both windows');
              switchAppends.push(name);
              switches.add(name);
            },
          },
          whenReady() {
            assert.equal(switches.has('disable-lcd-text'), true);
            readySubscriptions++;
            return ready;
          },
        },
        BrowserWindow: OwnedWindow,
      };
    },
  };
  const url = 'http://127.0.0.1:31415/TEST-original/';
  const renderingPath = '/TEST-owned-root/visual-rendering.json';
  const sharedProcess = createContext(context);
  const banner = originalWindowBanner(url, renderingPath);
  runInContext(banner, sharedProcess);
  runInContext(banner, sharedProcess);
  assert.throws(
    () => runInContext(originalWindowBanner(`${url}changed/`, renderingPath), sharedProcess),
    /bootstrap configuration changed/
  );
  assert.throws(
    () => runInContext(originalWindowBanner(url, `${renderingPath}.changed`), sharedProcess),
    /bootstrap configuration changed/
  );
  assert.equal(windows.length, 0, 'Native windows must wait for app readiness');
  assert.equal(renderingWrites.length, 1);
  assert.equal(renderingWrites[0]!.path, renderingPath);
  assert.deepEqual(renderingWrites[0]!.options, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
  assert.deepEqual(JSON.parse(renderingWrites[0]!.text), {
    requestedTextAntialiasing: 'grayscale',
    chromiumSwitch: 'disable-lcd-text',
    switchPresent: true,
    appliedBeforeReady: true,
    sharedBrowserProcessId: 4242,
  });
  assert(markReady);
  appReady = true;
  markReady();
  await ready;
  runInContext(banner, sharedProcess);
  assert.equal(windows.length, 1);
  const original = windows[0]!;
  assert.equal(original.visible, true, 'A hidden native surface cannot qualify paired captures');
  assert.equal(original.url, url);
  assert.equal(Reflect.get(context, '__prMonitorOriginalFixtureWindow'), original);
  original.emit('closed');
  assert.equal(Reflect.has(context, '__prMonitorOriginalFixtureWindow'), false);
  runInContext(banner, sharedProcess);
  assert.equal(windows.length, 1, 'A later chunk must not recreate the closed fixture window');
  assert.equal(renderingWrites.length, 1);
  assert.equal(readySubscriptions, 1);
  assert.deepEqual(switchAppends, ['disable-lcd-text']);
  switches.delete('disable-lcd-text');
  assert.throws(() => runInContext(banner, sharedProcess), /policy changed after initialization/);
  switches.add('disable-lcd-text');
  switches.add('enable-lcd-text');
  assert.throws(() => runInContext(banner, sharedProcess), /policy changed after initialization/);
});

test('paired text rendering rejects late, conflicting, and unapplied native configuration', () => {
  for (const scenario of [
    { ready: true, conflict: false, present: true, error: /before app readiness/, appends: 0 },
    { ready: false, conflict: true, present: true, error: /conflicts/, appends: 0 },
    { ready: false, conflict: false, present: false, error: /was not applied/, appends: 1 },
  ]) {
    const appended: string[] = [];
    const context = {
      process: { type: 'browser', pid: 4242 },
      require(name: string) {
        if (name === 'node:worker_threads') return { isMainThread: true };
        assert.equal(name, 'electron', 'Invalid configuration must not write a receipt');
        return {
          app: {
            isReady: () => scenario.ready,
            commandLine: {
              hasSwitch: (name: string) =>
                name === 'enable-lcd-text' ? scenario.conflict : scenario.present,
              appendSwitch: (name: string) => appended.push(name),
            },
            whenReady: () => assert.fail('Invalid configuration must not schedule a window'),
          },
        };
      },
    };
    assert.throws(
      () =>
        runInNewContext(
          originalWindowBanner('http://127.0.0.1:31415/TEST-original/', '/TEST-rendering.json'),
          context
        ),
      scenario.error
    );
    assert.equal(appended.length, scenario.appends);
    assert(appended.every((name) => name === 'disable-lcd-text'));
  }
});

test('a failed exclusive rendering receipt never records successful process initialization', () => {
  const failure = Object.assign(new Error('Rendering receipt already exists'), { code: 'EEXIST' });
  const switches = new Set<string>();
  let writes = 0;
  const sharedProcess = createContext({
    process: { type: 'browser', pid: 4242 },
    require(name: string) {
      if (name === 'node:worker_threads') return { isMainThread: true };
      if (name === 'node:fs')
        return {
          writeFileSync(_path: string, _text: string, options: { flag: string }) {
            assert.equal(options.flag, 'wx');
            writes++;
            throw failure;
          },
        };
      assert.equal(name, 'electron');
      return {
        app: {
          isReady: () => false,
          commandLine: {
            hasSwitch: (name: string) => switches.has(name),
            appendSwitch: (name: string) => switches.add(name),
          },
          whenReady: () => assert.fail('A failed receipt must not schedule a window'),
        },
      };
    },
  });
  const banner = originalWindowBanner(
    'http://127.0.0.1:31415/TEST-original/',
    '/TEST-rendering.json'
  );
  for (let attempt = 0; attempt < 2; attempt++)
    assert.throws(
      () => runInContext(banner, sharedProcess),
      (error) => error === failure
    );
  assert.equal(writes, 2);
});

test('surface capture retains its exact pane clip and identifies a failing independent endpoint', async () => {
  const png = encodeScreenshot({ width: 1, height: 1, rgba: Buffer.from([1, 2, 3, 255]) });
  const failure = new Error('CDP command timed out: Page.captureScreenshot');
  let failCapture = false;
  const cdp: FixtureCdp = {
    evaluate: () => Promise.reject(new Error('Box geometry must use its owned CDP handle')),
    send(method, params) {
      if (method === 'Runtime.evaluate')
        return Promise.resolve({ result: { objectId: 'TEST-board' } });
      if (method === 'Runtime.callFunctionOn') {
        assert.equal(params?.objectId, 'TEST-board');
        return Promise.resolve({
          result: { value: { x: 24, y: 315, width: 1592, height: 790 } },
        });
      }
      if (method === 'Runtime.releaseObject') return Promise.resolve({});
      assert.equal(method, 'Page.captureScreenshot');
      assert.deepEqual(params, {
        format: 'png',
        fromSurface: true,
        captureBeyondViewport: false,
        clip: { x: 24, y: 315, width: 1592, height: 790, scale: 1 },
      });
      if (failCapture) return Promise.reject(failure);
      return Promise.resolve({ data: png.toString('base64') });
    },
    waitFor: () => Promise.resolve(),
    screenshot: () => Promise.resolve(),
    close: () => Promise.resolve(),
    on() {},
  };
  assert.deepEqual(await new VisualBoard(cdp, 'TEST embedded board').screenshot(), png);
  failCapture = true;
  await assert.rejects(new VisualBoard(cdp, 'TEST independent original').screenshot(), (error) => {
    assert(error instanceof Error);
    assert.match(error.message, /TEST independent original.*Page\.captureScreenshot/);
    assert.equal(error.cause, failure);
    return true;
  });
});

test('visual gate detects one changed pixel, preserves coordinates, and rejects corrupt evidence', () => {
  const rgba = Buffer.from([0, 0, 0, 255, 255, 255, 255, 255, 60, 120, 180, 255, 20, 30, 40, 255]);
  const original = encodeScreenshot({ width: 2, height: 2, rgba });
  assert.deepEqual(decodeScreenshot(original).rgba, rgba);
  assert.equal(compareScreenshots(original, original).changedPixels, 0);
  const changed = Buffer.from(rgba);
  changed[8] = 180;
  const result = compareScreenshots(
    original,
    encodeScreenshot({ width: 2, height: 2, rgba: changed })
  );
  assert.equal(result.changedPixels, 1);
  assert.equal(result.changedFraction, 0.25);
  assert.deepEqual(
    Array.from(decodeScreenshot(result.diff).rgba.subarray(8, 12)),
    [255, 30, 70, 255]
  );
  const corrupt = Buffer.from(original);
  corrupt[corrupt.length - 1] ^= 1;
  assert.throws(() => decodeScreenshot(corrupt), /checksum/);
});

test('Chromium-compatible RGB decoding handles independent Sub, Up and Paeth scanlines', () => {
  // Independently encoded 4x3 RGB gradients (Pillow), not this gate's PNG writer.
  for (const [encoded, yStep, channelStep] of [
    [
      'iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAAFElEQVR4nGNk0AgQgQEmZiSAwgEAKxgBeiw5+okAAAAASUVORK5CYII=',
      3,
      40,
    ],
    [
      'iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAAE0lEQVR4nGNk4BKBAxY5OTnsHAA3cgL46okouQAAAABJRU5ErkJggg==',
      30,
      10,
    ],
  ] as const) {
    const decoded = decodeScreenshot(Buffer.from(encoded, 'base64'));
    assert.equal(decoded.width, 4);
    assert.equal(decoded.height, 3);
    for (let y = 0; y < 3; y++)
      for (let x = 0; x < 4; x++) {
        for (let channel = 0; channel < 3; channel++)
          assert.equal(
            decoded.rgba[(y * 4 + x) * 4 + channel],
            x * 20 + y * yStep + channel * channelStep
          );
        assert.equal(decoded.rgba[(y * 4 + x) * 4 + 3], 255);
      }
  }
});

test('pixel tolerance keeps the exact 16-channel and 0.5-percent boundaries', () => {
  const rgba = Buffer.alloc(200 * 4);
  for (let offset = 3; offset < rgba.length; offset += 4) rgba[offset] = 255;
  const original = encodeScreenshot({ width: 200, height: 1, rgba });
  const changed = Buffer.from(rgba);
  const compare = () =>
    compareScreenshots(original, encodeScreenshot({ width: 200, height: 1, rgba: changed }));
  changed[0] = 16;
  assert.equal(compare().changedFraction, 0);
  assert.equal(compare().exactChangedPixels, 1);
  changed[0] = 17;
  assert.equal(compare().changedFraction, 0.005);
  changed[4] = 17;
  assert.equal(compare().changedFraction, 0.01);
});

function keyboardGeometry(): Geometry {
  return {
    boxes: {
      '.row': [{ x: 0, y: 120, width: 900, height: 60 }],
      'first-keyboard-truncated-title': [{ x: 24, y: 130, width: 280, height: 20 }],
      '[role="tooltip"]': [],
    },
    groups: ['Merge queue'],
    selected: [],
    style: { fontFamily: 'Allo', color: 'rgb(255, 255, 255)' },
    scroll: { left: 120, top: 0 },
  };
}

test('first-keyboard correction allows only one added tooltip and preserves raw geometry', () => {
  const original = keyboardGeometry();
  const embedded = keyboardGeometry();
  embedded.boxes['[role="tooltip"]'] = [{ x: 24, y: 80, width: 400, height: 40 }];
  const before = structuredClone({ original, embedded });
  assert.deepEqual(compareFirstKeyboardGeometry(original, embedded), []);
  assert.deepEqual({ original, embedded }, before);
  embedded.boxes['.row']![0]!.x += 1;
  embedded.scroll.left += 1;
  assert.deepEqual(compareFirstKeyboardGeometry(original, embedded), []);
});

test('first-keyboard correction rejects unrelated layout, typography, focus and scroll drift', () => {
  const mutations: [string, (geometry: Geometry) => void][] = [
    [
      'row',
      (value) => {
        value.boxes['.row']![0]!.x += 1.01;
      },
    ],
    [
      'title',
      (value) => {
        value.boxes['first-keyboard-truncated-title']![0]!.width += 2;
      },
    ],
    [
      'missing title',
      (value) => {
        delete value.boxes['first-keyboard-truncated-title'];
      },
    ],
    [
      'groups',
      (value) => {
        value.groups.push('Unexpected');
      },
    ],
    [
      'selection',
      (value) => {
        value.selected.push('1985');
      },
    ],
    [
      'typography',
      (value) => {
        value.style.fontFamily = 'Arial';
      },
    ],
    [
      'horizontal scroll',
      (value) => {
        value.scroll.left += 1.01;
      },
    ],
    [
      'vertical scroll',
      (value) => {
        value.scroll.top += 2;
      },
    ],
    [
      'missing tooltip',
      (value) => {
        value.boxes['[role="tooltip"]'] = [];
      },
    ],
    [
      'extra tooltip',
      (value) => {
        value.boxes['[role="tooltip"]']!.push({ x: 1, y: 1, width: 1, height: 1 });
      },
    ],
  ];
  for (const [label, mutate] of mutations) {
    const original = keyboardGeometry();
    const embedded = keyboardGeometry();
    embedded.boxes['[role="tooltip"]'] = [{ x: 24, y: 80, width: 400, height: 40 }];
    mutate(embedded);
    assert(compareFirstKeyboardGeometry(original, embedded).length > 0, label);
  }
  const original = keyboardGeometry();
  const embedded = keyboardGeometry();
  original.boxes['[role="tooltip"]'] = embedded.boxes['[role="tooltip"]'] = [
    { x: 24, y: 80, width: 400, height: 40 },
  ];
  assert(
    compareFirstKeyboardGeometry(original, embedded).some((error) => error.includes('original'))
  );
});

test('tooltip declarations permit only exact known sentences in the named families', () => {
  const noAgent =
    'no agent on it\nNo Conductor, Claude Code or OpenCode session on this Mac has worked on this branch lately, so nothing here is fixing or watching it.';
  const fixing =
    'Agent fixing\nAn agent on this Mac has the branch checked out and is working, so the failure is being handled.';
  const forecast =
    "Live in 5m\nWorked out from each job's typical time in the order ci.yml runs them, after any queue entries ahead.";
  const hostForecast =
    'Live in 5m\nWorked out from each job’s typical time in workflow order, after any queue entries ahead.';
  const freshness = 'Agents on the Mac\n2s ago\nServer connection\ndemo, not live';
  const hostFreshness = 'Local agents\n2s ago\nDesktop updates\nmanaged locally';
  for (const [name, original, embedded] of [
    ['32-no-agent', noAgent, noAgent.replace('this Mac', 'this device')],
    ['32-row-detail-no-agent', noAgent, noAgent.replace('this Mac', 'this device')],
    ['43-row-detail-agent-fixing', fixing, fixing.replace('this Mac', 'this device')],
    ['32-running-forecast', forecast, hostForecast],
    ['32-forecast', forecast, hostForecast],
    ['32-forecast-rail-trigger', forecast, hostForecast],
    ['32-freshness', freshness, hostFreshness],
  ]) {
    assert(name && original && embedded);
    assert(qualifyTooltipContent(name, original, embedded));
    assert.throws(() => qualifyTooltipContent(name, original, embedded + ' unexpected change'));
    assert.throws(() => qualifyTooltipContent('unrelated-family', original, embedded));
  }
  assert.throws(() =>
    qualifyTooltipContent('32-forecast', forecast, hostForecast.replace('5m', '6m'))
  );
  assert.throws(() =>
    qualifyTooltipContent('32-freshness', freshness, hostFreshness.replace('2s', '20s'))
  );
  assert.equal(qualifyTooltipContent('unchanged', 'exact content', 'exact content'), undefined);
});

function tooltipReceipt(name: string): TooltipFamilyReceipt {
  return {
    name,
    text: 'TEST',
    originalText: 'TEST',
    embeddedText: 'TEST',
    tabSteps: [1, 1],
    keyboardAndHoverUnclipped: true,
    escapeRetainedFocus: true,
    hoverMatchesKeyboard: true,
    pairedImage: true,
  };
}

test('whole-run acceptance rejects partial, duplicate, failed and interrupted evidence', () => {
  const cases = Array.from({ length: VISUAL_MATRIX.strictPairs }, (_, index) => ({
    name: 'TEST-case-' + index,
    passed: true,
  }));
  const corrections = [{ name: 'TEST-keyboard-correction', passed: true }];
  const families = Array.from({ length: VISUAL_MATRIX.tooltipFamilies }, (_, index) =>
    tooltipReceipt('TEST-family-' + index)
  );
  families[0]!.equivalentTriggers = [
    tooltipReceipt('TEST-queue-wait'),
    tooltipReceipt('TEST-forecast-rail'),
  ];
  assert.equal(summarizeVisualRun(cases, corrections, families).status, 'PASSED');
  assert.equal(summarizeVisualRun(cases.slice(1), corrections, families).status, 'INCOMPLETE');
  const duplicate = families.map((item, index) =>
    index === families.length - 1 ? { ...item, name: families[0]!.name } : item
  );
  const duplicateSummary = summarizeVisualRun(cases, corrections, duplicate);
  assert.equal(duplicateSummary.status, 'INCOMPLETE');
  assert.equal(duplicateSummary.passed, false);
  assert.equal(duplicateSummary.counts.tooltipFamilies.completed, 39);
  cases[0]!.passed = false;
  assert.equal(summarizeVisualRun(cases, corrections, families).status, 'FAILED');
  cases[0]!.passed = true;
  corrections[0]!.passed = false;
  assert.equal(summarizeVisualRun(cases, corrections, families).passed, false);
  corrections[0]!.passed = true;
  const interrupted = summarizeVisualRun(
    cases,
    corrections,
    families,
    new Error('TEST interrupted')
  );
  assert.equal(interrupted.status, 'FAILED');
  assert.equal(interrupted.passed, false);
});

test('gallery exposes an incomplete run even when every captured pair passed', () => {
  const cases = [
    {
      name: 'TEST-first',
      passed: true,
      original: 'original.png',
      embedded: 'embedded.png',
      diff: 'diff.png',
      geometryErrors: [],
      pixels: { changedFraction: 0 },
      snapshotSha256: 'TEST',
    },
  ];
  const summary = summarizeVisualRun(cases, [], [], new Error('<TEST failure>'));
  const html = renderVisualGallery(cases, [], summary);
  assert.match(html, /Visual matrix: INCOMPLETE/);
  assert.match(html, /strict pairs<\/td><td>1<\/td><td>67<\/td>/);
  assert.match(html, /Strict parity PASS/);
  assert.match(html, /passing individual captures do not qualify E10/);
  assert.match(html, /&lt;TEST failure>/);
  assert.doesNotMatch(html, /<TEST failure>/);
  assert.doesNotMatch(html, /Visual matrix: PASSED/);
});

test('supplemental local tooltips remain in active draft rows while the bb session still waits', () => {
  const at = '2026-12-01T12:00:00.000Z';
  const medians = { checks: 60, queue: 60, verify: 60, deploy: 60 };
  const original: InflightSnapshot = {
    generatedAt: at,
    windowStart: '2026-12-01T08:00:00.000Z',
    repo: 'TEST/fixture',
    prs: [
      {
        number: 1978,
        title: 'TEST local template',
        url: 'https://github.com/TEST/fixture/pull/1978',
        branch: 'TEST-template',
        base: 'main',
        state: 'open',
        isDraft: false,
        createdAt: at,
        mergedAt: null,
        additions: 0,
        deletions: 0,
        changedFiles: 0,
        stackParent: null,
        stackChildren: [],
        mergeState: 'CLEAN',
        unresolvedThreads: 0,
        queue: null,
        spans: [],
        markers: [],
        sessionIds: [],
        needsYou: [],
        local: null,
        shippedBy: null,
      },
    ],
    sessions: [
      {
        id: 'TEST-template-session',
        tool: 'claude-code',
        title: 'TEST template session',
        folder: 'TEST-owned',
        branch: 'TEST-template',
        state: 'idle',
        model: null,
        start: at,
        end: at,
        activity: [],
        branchActivity: {},
        lastWords: null,
        recent: [],
        activity_state: null,
        costUsd: null,
        tokens: null,
        contextPct: null,
      },
    ],
    medians,
    p90: medians,
    workflow: [],
    jobDurations: {},
    etaFactor: { checks: 1, queue: 1 },
    etaBand: { checks: 0, queue: 0 },
    sources: { githubAt: at, localAt: at, githubError: null },
    accuracy: { live: null, checks: null },
    registry: { builds: {}, live: [], readAt: at },
  };
  const supplemental = supplementalSnapshot({ ...original }) as unknown as InflightSnapshot;
  const rows = buildInflightRows(supplemental, Date.parse(at));
  const row = rows.find((item) => item.pr.number === SUPPLEMENTAL_LOCAL_PR);
  assert(row);
  assert.equal(row.status.kind, 'draft');
  for (const group of ['stage', 'none'] as const) {
    const section = groupInflightRows(rows, Date.parse(at), group, 'number').find((item) =>
      item.rows.some((entry) => entry.pr.number === SUPPLEMENTAL_LOCAL_PR)
    );
    assert(section && !section.history, 'Local tooltip targets cannot render in a history row');
  }
  assert(row.pr.spans.some((span) => span.kind === 'local' && span.end !== null));
  assert(
    row.pr.markers.some(
      (marker) =>
        marker.kind === 'gate' &&
        !marker.ok &&
        marker.durationMs !== undefined &&
        marker.durationMs > 0 &&
        marker.durationMs <= 60_000
    )
  );
  assert.deepEqual(row.pr.local?.agentCommands, []);
  assert.equal(row.sessions.length, 1);
  assert.equal(row.lead?.tool, 'bb');
  assert.equal(row.lead?.state, 'waiting');
  assert.equal(row.lead?.activity_state, 'waiting');
  assert.match(row.lead?.lastWords?.text ?? '', /waiting for the requested decision/);
  const activity = row.lead?.branchActivity[row.pr.branch]?.[0];
  const verification = row.pr.spans.find(
    (span) => span.kind === 'local' && span.outcome === 'success'
  );
  assert(activity && verification?.end);
  assert(Date.parse(verification.start) >= Date.parse(activity[0]));
  assert(Date.parse(verification.end) <= Date.parse(activity[1]));
});
