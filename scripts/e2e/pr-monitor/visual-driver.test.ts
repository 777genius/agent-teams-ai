import assert from 'node:assert/strict';
import { Session } from 'node:inspector/promises';
import test, { type TestContext } from 'node:test';

import type { FixtureCdp } from './cdp.ts';
import { isRecord, javascriptStringLiteral, VisualBoard } from './visual-driver.ts';

interface Call {
  method: string;
  params: Record<string, unknown>;
}

/** Real V8 CDP argument/handle semantics, without a socket or a native window. */
function inspectorFixture(
  t: TestContext,
  target: object,
  onMouseEvent?: (params: Record<string, unknown>) => void
) {
  const session = new Session();
  session.connect();
  const key = '__TEST_prMonitorVisualTarget';
  const root = 'globalThis.__TEST_prMonitorVisualTarget';
  Reflect.set(globalThis, key, target);
  const trace: Call[] = [];
  const cdp: FixtureCdp = {
    async evaluate(expression) {
      const response = await session.post('Runtime.evaluate', { expression, returnByValue: true });
      assert(!response.exceptionDetails, 'Unit fixture expression failed');
      return response.result.value;
    },
    async send(method, params = {}) {
      trace.push({ method, params });
      if (method === 'Input.dispatchMouseEvent') {
        onMouseEvent?.(params);
        return {};
      }
      return session.post(method, params);
    },
    async waitFor(expression) {
      assert(await cdp.evaluate(expression), 'Unit fixture target is unavailable');
    },
    screenshot: () => Promise.reject(new Error('Unit fixture does not capture native evidence')),
    close: () => Promise.resolve(),
    on() {},
  };
  t.after(() => {
    Reflect.deleteProperty(globalThis, key);
    session.disconnect();
  });
  return {
    board: new VisualBoard(cdp, root),
    trace,
    root,
    async assertReleased() {
      const probes = trace.filter((call) => call.method === 'Runtime.callFunctionOn');
      assert(probes.length > 0);
      for (const objectId of new Set(probes.map((call) => call.params.objectId))) {
        assert.equal(typeof objectId, 'string');
        assert(
          trace.some(
            (call) => call.method === 'Runtime.releaseObject' && call.params.objectId === objectId
          )
        );
        await assert.rejects(
          session.post('Runtime.getProperties', { objectId: String(objectId) }),
          /Could not find object with given id/
        );
      }
    },
  };
}

test('JavaScript string literal encoding escapes HTML delimiters and Unicode line separators', () => {
  assert.equal(
    javascriptStringLiteral('</script>&\u2028\u2029'),
    '"\\u003c\\u002fscript\\u003e\\u0026\\u2028\\u2029"'
  );
});

test('box probes keep the resolved target separate from their fixed function declaration', async (t) => {
  const selectors: string[] = [];
  const box = { x: 24.25, y: 315.5, width: 1592, height: 790 };
  const target = { getBoundingClientRect: () => box };
  const fixture = inspectorFixture(t, {
    querySelector(selector: string) {
      selectors.push(selector);
      return target;
    },
  });
  const selector = `[data-label='quotes " </script> & <tag> \u2028\u2029']`;
  const expression = fixture.board.element(selector);
  assert.deepEqual(await fixture.board.box(expression), box);
  assert.deepEqual(selectors, [selector]);
  assert.deepEqual(fixture.trace[0], {
    method: 'Runtime.evaluate',
    params: { expression, returnByValue: false },
  });
  const probe = fixture.trace.find((call) => call.method === 'Runtime.callFunctionOn');
  assert(probe && typeof probe.params.functionDeclaration === 'string');
  assert.equal(probe.params.functionDeclaration.includes(expression), false);
  assert.equal(probe.params.functionDeclaration.includes(selector), false);
  assert.deepEqual(probe.params.arguments, []);
  await fixture.assertReleased();
});

test('pointer fallback hit-tests the actual target before native mouse events and releases it', async (t) => {
  const box = { x: 10, y: 20, width: 80, height: 40 };
  const occluder = { tagName: 'DIV', className: 'sticky-axis' };
  const descendant = { tagName: 'SPAN', className: 'target-child' };
  const checked: { x: number; y: number }[] = [];
  const scrolls: unknown[] = [];
  const fixture = inspectorFixture(t, {
    getBoundingClientRect: () => box,
    scrollIntoView(options: unknown) {
      scrolls.push(options);
    },
    contains: (hit: unknown) => hit === descendant,
    ownerDocument: {
      elementFromPoint(x: number, y: number) {
        checked.push({ x, y });
        return checked.length < 3 ? occluder : descendant;
      },
    },
  });
  await fixture.board.point(fixture.root, 'click');
  assert.deepEqual(scrolls, [
    { block: 'nearest', inline: 'nearest' },
    { block: 'center', inline: 'nearest' },
  ]);
  assert.deepEqual(checked, [
    { x: 50, y: 40 },
    { x: 50, y: 40 },
    { x: 70, y: 40 },
  ]);
  const hits = fixture.trace.filter(
    (call) =>
      call.method === 'Runtime.callFunctionOn' &&
      String(call.params.functionDeclaration).includes('elementFromPoint')
  );
  assert.equal(new Set(hits.map((call) => call.params.functionDeclaration)).size, 1);
  assert.deepEqual(
    hits.map((call) => call.params.arguments),
    checked.map((point) => [{ value: point }])
  );
  assert.deepEqual(
    fixture.trace
      .filter((call) => call.method === 'Input.dispatchMouseEvent')
      .map((call) => call.params),
    [
      { type: 'mouseMoved', x: 70, y: 40 },
      { type: 'mousePressed', x: 70, y: 40, button: 'left', clickCount: 1 },
      { type: 'mouseReleased', x: 70, y: 40, button: 'left', clickCount: 1 },
    ]
  );
  await fixture.assertReleased();
});

test('fully occluded targets fail without dispatching input and release their handle', async (t) => {
  const checked: { x: number; y: number }[] = [];
  const fixture = inspectorFixture(t, {
    getBoundingClientRect: () => ({ x: 10, y: 20, width: 80, height: 40 }),
    scrollIntoView() {},
    contains: () => false,
    ownerDocument: {
      elementFromPoint(x: number, y: number) {
        checked.push({ x, y });
        return { tagName: 'DIV', className: 'blocking-pane' };
      },
    },
  });
  await assert.rejects(
    fixture.board.point(fixture.root, 'hover'),
    /occluded\/outside the pane.*blocking-pane/
  );
  assert.equal(checked.length, 14);
  assert(checked.every(({ x, y }) => x > 10 && x < 90 && y > 20 && y < 60));
  assert.equal(
    fixture.trace.some((call) => call.method === 'Input.dispatchMouseEvent'),
    false
  );
  await fixture.assertReleased();
});

test('retained corner fallback dispatches only to the actual visible target', async (t) => {
  const checked: { x: number; y: number }[] = [];
  const descendant = { tagName: 'SPAN', className: 'target-child' };
  const fixture = inspectorFixture(t, {
    getBoundingClientRect: () => ({ x: 10, y: 20, width: 80, height: 40 }),
    scrollIntoView() {},
    contains: (hit: unknown) => hit === descendant,
    ownerDocument: {
      elementFromPoint(x: number, y: number) {
        checked.push({ x, y });
        return x === 18 && y === 24 ? descendant : { tagName: 'DIV', className: 'blocking-pane' };
      },
    },
  });
  await fixture.board.point(fixture.root, 'click');
  assert.equal(checked.length, 11);
  assert.deepEqual(checked.at(-1), { x: 18, y: 24 });
  assert.deepEqual(
    fixture.trace
      .filter((call) => call.method === 'Input.dispatchMouseEvent')
      .map((call) => call.params),
    [
      { type: 'mouseMoved', x: 18, y: 24 },
      { type: 'mousePressed', x: 18, y: 24, button: 'left', clickCount: 1 },
      { type: 'mouseReleased', x: 18, y: 24, button: 'left', clickCount: 1 },
    ]
  );
  await fixture.assertReleased();
});

test('RunSheet opener witness passes selector data separately and reads the actual focused control', async (t) => {
  const selectors: string[] = [];
  const control = {
    disabled: false,
    innerText: '  Open run graph  ',
    querySelector(selector: string) {
      assert.equal(selector, '.path-open');
      return {};
    },
  };
  const ownerDocument: { activeElement: unknown } = { activeElement: control };
  const fixture = inspectorFixture(t, {
    ownerDocument,
    querySelector(selector: string) {
      selectors.push(selector);
      return control;
    },
  });
  const selector = '[data-label="quotes \\" <tag> \u2028\u2029"]';
  assert.deepEqual(await fixture.board.runSheetOpenerWitness(selector), {
    focused: true,
    disabled: false,
    label: 'Open run graph',
    hasGraphAction: true,
  });
  ownerDocument.activeElement = null;
  control.disabled = true;
  const second = await fixture.board.runSheetOpenerWitness('.another-graph-action');
  assert(isRecord(second) && second.focused === false && second.disabled === true);
  assert.deepEqual(selectors, [selector, '.another-graph-action']);
  const probes = fixture.trace.filter((call) => call.method === 'Runtime.callFunctionOn');
  assert.equal(probes.length, 2);
  assert.equal(probes[0]?.params.functionDeclaration, probes[1]?.params.functionDeclaration);
  assert.equal(String(probes[0]?.params.functionDeclaration).includes(selector), false);
  assert.deepEqual(
    probes.map((call) => call.params.arguments),
    selectors.map((value) => [{ value }])
  );
  assert(
    fixture.trace
      .filter((call) => call.method === 'Runtime.evaluate')
      .every((call) => call.params.expression === fixture.root)
  );
  await fixture.assertReleased();
});

test('a DOM probe exception fails closed and releases the target and exception objects', async (t) => {
  const fixture = inspectorFixture(t, {
    getBoundingClientRect() {
      throw new Error('TEST geometry failure');
    },
  });
  await assert.rejects(fixture.board.box(), /Visual target CDP probe failed/);
  const released = fixture.trace.filter((call) => call.method === 'Runtime.releaseObject');
  assert.equal(released.length, 2);
  assert.notEqual(released[0]?.params.objectId, released[1]?.params.objectId);
  await fixture.assertReleased();
});

function openedMarkerFixture(
  t: TestContext,
  options: { targetX?: number; targetWidth?: number; gutterRight?: number } = {}
) {
  const state = { scrollLeft: 9811, blocked: false };
  const markerHeight = 8.48529052734375;
  const gutterRight = options.gutterRight ?? 532;
  const rect = (x: number, y: number, width: number, height: number) => ({
    x,
    y,
    width,
    height,
    left: x,
    top: y,
    right: x + width,
    bottom: y + height,
  });
  const rail = {};
  const blocker = { tagName: 'DIV', className: 'blocking-pane' };
  const gutter = {
    tagName: 'DIV',
    className: 'tooltip__trigger state num truncate tone-ship',
    getBoundingClientRect: () => rect(12, 166, gutterRight - 12, 58),
  };
  const row = { querySelector: (selector: string) => (selector === '.gutter' ? gutter : null) };
  const scroller = {
    get scrollLeft() {
      return state.scrollLeft;
    },
    clientLeft: 0,
    clientTop: 0,
    clientWidth: 1554,
    clientHeight: 706,
    getBoundingClientRect: () => rect(12, 58, 1566, 718),
    contains: (hit: unknown) => hit === rail || hit === gutter || hit === target,
  };
  const track = {
    closest: (selector: string) =>
      selector === '.scroller' ? scroller : selector === '.row' ? row : null,
  };
  const target = {
    closest: (selector: string) => (selector === '.track' ? track : null),
    getBoundingClientRect: () =>
      rect(
        (options.targetX ?? 481.6640625) + 9811 - state.scrollLeft,
        190 - markerHeight / 2,
        options.targetWidth ?? 8.484375,
        markerHeight
      ),
    scrollIntoView() {},
    contains: () => false,
    ownerDocument: {
      elementFromPoint(x: number, y: number): unknown {
        if (state.blocked) return blocker;
        if (x < gutterRight) return gutter;
        const box = target.getBoundingClientRect();
        return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom ? target : rail;
      },
    },
  };
  const fixture = inspectorFixture(t, target, (params) => {
    if (params.type === 'mouseWheel') {
      assert.equal(typeof params.deltaX, 'number');
      state.scrollLeft = Math.round(state.scrollLeft + Number(params.deltaX));
    }
  });
  return { ...fixture, state };
}

test('native horizontal pan exposes the original opened marker and detects focus undoing it', async (t) => {
  const fixture = openedMarkerFixture(t);
  const pan = await fixture.board.revealTimelineTarget(fixture.root);
  assert(pan);
  assert.equal(pan.before.target.x, 481.6640625);
  assert.equal(pan.before.left, 532);
  assert.equal(pan.before.deltaX, -58.3359375);
  assert.equal(pan.after.scrollLeft, 9753);
  assert.equal(pan.after.deltaX, 0);
  await fixture.board.assertTimelineTargetVisible(fixture.root);
  await fixture.board.point(fixture.root, 'hover');
  assert.deepEqual(
    fixture.trace
      .filter((call) => call.method === 'Input.dispatchMouseEvent')
      .map((call) => call.params),
    [
      { type: 'mouseWheel', x: 1307.5, y: 190, deltaX: -58.3359375, deltaY: 0 },
      { type: 'mouseMoved', x: 543.90625, y: 190 },
    ]
  );
  assert.equal(await fixture.board.revealTimelineTarget(fixture.root), null);
  fixture.state.scrollLeft = 9811;
  await assert.rejects(
    fixture.board.assertTimelineTargetVisible(fixture.root),
    /Keyboard re-entry hid/
  );
  const probes = fixture.trace.filter(
    (call) =>
      call.method === 'Runtime.callFunctionOn' &&
      String(call.params.functionDeclaration).includes("this.closest('.track')")
  );
  assert.equal(new Set(probes.map((call) => call.params.functionDeclaration)).size, 1);
  assert(probes.every((call) => !String(call.params.functionDeclaration).includes(fixture.root)));
  assert(probes.every((call) => JSON.stringify(call.params.arguments) === '[]'));
  await fixture.assertReleased();
});

test('a forecast hidden under the sticky gutter is exposed by native pan before hover', async (t) => {
  const fixture = openedMarkerFixture(t, {
    targetX: 531.46875,
    targetWidth: 20,
    gutterRight: 557,
  });
  const pan = await fixture.board.revealTimelineTarget(fixture.root);
  assert(pan);
  assert(pan.before.target.x + pan.before.target.width <= pan.before.left);
  assert.equal(pan.after.deltaX, 0);
  await fixture.board.point(fixture.root, 'hover');
  const inputs = fixture.trace
    .filter((call) => call.method === 'Input.dispatchMouseEvent')
    .map((call) => call.params);
  assert.equal(inputs.length, 2);
  assert.equal(inputs[0]?.type, 'mouseWheel');
  assert.equal(inputs[1]?.type, 'mouseMoved');
  assert(Number(inputs[1]?.x) > 557);
  await fixture.assertReleased();
});

test('timeline pan rejects a covering pane before any input and releases its target', async (t) => {
  const fixture = openedMarkerFixture(t);
  fixture.state.blocked = true;
  await assert.rejects(
    fixture.board.revealTimelineTarget(fixture.root),
    /occluded before its native horizontal pan/
  );
  assert.equal(fixture.state.scrollLeft, 9811);
  assert.equal(
    fixture.trace.some((call) => call.method === 'Input.dispatchMouseEvent'),
    false
  );
  await fixture.assertReleased();
});

test('tooltip baseline witness reads genuine Display focus and preserves hidden-strip scroll evidence', async (t) => {
  const display = { textContent: ' Display ' };
  const next = { scrollLeft: 0 };
  const ownerDocument = {
    activeElement: null as object | null,
    querySelector: () => null,
  };
  const fixture = inspectorFixture(t, {
    ownerDocument,
    querySelectorAll(selector: string) {
      assert.equal(selector, '.tb-controls button');
      return [display];
    },
    querySelector(selector: string) {
      assert.equal(selector, '.tb-next');
      return next;
    },
  });
  assert.deepEqual(await fixture.board.tooltipBaselineWitness(), {
    displayFocused: false,
    displayOpen: false,
    nextScrollLeft: 0,
  });
  ownerDocument.activeElement = display;
  assert.deepEqual(await fixture.board.tooltipBaselineWitness(), {
    displayFocused: true,
    displayOpen: false,
    nextScrollLeft: 0,
  });
  next.scrollLeft = 140;
  assert.deepEqual(await fixture.board.tooltipBaselineWitness(), {
    displayFocused: true,
    displayOpen: false,
    nextScrollLeft: 140,
  });
  assert.equal(next.scrollLeft, 140);
  assert.equal(
    fixture.trace.some((call) => call.method.startsWith('Input.')),
    false
  );
  await fixture.assertReleased();
});
