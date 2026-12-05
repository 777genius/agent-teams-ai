import assert from 'node:assert/strict';
import { Session } from 'node:inspector/promises';
import test, { type TestContext } from 'node:test';

import type { FixtureCdp } from './cdp.ts';
import { isRecord, VisualBoard } from './visual-driver.ts';

interface Call {
  method: string;
  params: Record<string, unknown>;
}

/** Real V8 CDP argument/handle semantics, without a socket or a native window. */
function inspectorFixture(t: TestContext, target: object) {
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
      if (method === 'Input.dispatchMouseEvent') return {};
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
  const selector = '[data-label="quotes \\" <tag> \u2028\u2029"]';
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
  assert.equal(checked.length, 10);
  assert(checked.every(({ x, y }) => x > 10 && x < 90 && y > 20 && y < 60));
  assert.equal(
    fixture.trace.some((call) => call.method === 'Input.dispatchMouseEvent'),
    false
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
