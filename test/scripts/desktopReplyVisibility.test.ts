import { createElement } from 'react';
import ReactMarkdown from 'react-markdown';
import { renderToStaticMarkup } from 'react-dom/server';

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { revealDesktopReply } from '../../scripts/legacy-agent-host/desktop-reply-visibility.ts';

const messageId = 'TEST-host-cost-output';
const report = [
  'Codex usage reported to this Host',
  'Scope: retained activity for the captured session.',
  'Input tokens reported: 720',
  'Output tokens reported: 42',
  'Price: not reported by Codex.',
  'Elapsed since this launch: 26s',
].join('\n');
const fragments = report.split('\n').map((_, index) => new DOMRect(20, 20 + index * 20, 300, 18));
const rectList = (rects: DOMRect[]): DOMRectList =>
  Object.assign(rects, { item: (index: number) => rects[index] ?? null });
let target: HTMLElement | null;
let clipped: boolean;

function appendReport(key: string, text = report): HTMLElement {
  const row = document.createElement('div');
  row.setAttribute('data-timeline-row-key', key);
  row.innerHTML = renderToStaticMarkup(createElement(ReactMarkdown, { children: text }));
  document.body.appendChild(row);
  return row;
}

function reader(onRead?: () => void) {
  const send = vi.fn();
  const step = vi.fn();
  const assertOwnedRenderer = vi.fn();
  const evaluate = vi.fn(async (expression: string): Promise<unknown> => {
    const value: unknown = Function(`return ${expression}`)();
    onRead?.();
    return value;
  });
  return { cdp: { evaluate, send }, options: { messageId, step, assertOwnedRenderer } };
}

beforeEach(() => {
  vi.useFakeTimers();
  target = null;
  clipped = false;
  vi.stubGlobal('innerWidth', 800);
  vi.stubGlobal('innerHeight', 600);
  // happy-dom has no layout and drops the first soft newline in innerText. Model
  // Chromium's whitespace collapse from the actual Markdown text, not an expected answer.
  vi.spyOn(HTMLElement.prototype, 'innerText', 'get').mockImplementation(function (this: HTMLElement) {
    return this.textContent.replace(/\s+/g, ' ').trim();
  });
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue(
    rectList([new DOMRect(0, 0, 800, 600)])
  );
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 800, 600)
  );
  vi.spyOn(Range.prototype, 'getClientRects').mockReturnValue(rectList(fragments));
  vi.spyOn(document, 'elementFromPoint').mockImplementation(() => target?.querySelector('p') ?? null);
  vi.stubGlobal('getComputedStyle', (element: HTMLElement) => ({
    visibility: 'visible',
    opacity: '1',
    overflowY: clipped && element === target ? 'hidden' : 'visible',
    overflowX: 'visible',
  }));
});

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('waits for the exact report row after the receipt, then proves every visible text fragment', async () => {
  appendReport('TEST-older-report');
  const { cdp, options } = reader(() => {
    target ??= appendReport(messageId);
  });
  const assertion = expect(revealDesktopReply(cdp, report, options)).resolves.toMatchObject({
    visible: true,
    messageId,
    fragments: fragments.map(() => ({ visible: true })),
  });
  await Promise.all([assertion, vi.runAllTimersAsync()]);
  expect(cdp.evaluate).toHaveBeenCalledTimes(2);
  expect(options.assertOwnedRenderer).toHaveBeenCalledTimes(2);
  expect(options.step).toHaveBeenCalledTimes(1);
  expect(cdp.send).not.toHaveBeenCalled();
});

it.each(['wrong identity', 'missing final line', 'clipped final line'] as const)(
  'refuses an incomplete report proof: %s',
  async (failure) => {
    appendReport('TEST-older-report');
    if (failure !== 'wrong identity') {
      target = appendReport(
        messageId,
        failure === 'missing final line' ? report.split('\n').slice(0, -1).join('\n') : report
      );
    }
    if (failure === 'clipped final line') {
      clipped = true;
      Object.defineProperty(target, 'clientHeight', { configurable: true, value: 120 });
    }
    const { cdp, options } = reader();
    const assertion = expect(revealDesktopReply(cdp, report, options)).rejects.toThrow(
      'Reply viewport visibility unconfirmed; no business mutation replay'
    );
    await Promise.all([assertion, vi.runAllTimersAsync()]);
    expect(cdp.evaluate).toHaveBeenCalledTimes(12);
    expect(options.step).not.toHaveBeenCalled();
    expect(cdp.send).not.toHaveBeenCalled();
  }
);

function mountScrollableReport(): HTMLElement {
  const port = document.createElement('div');
  document.body.appendChild(port);
  target = appendReport(messageId);
  port.appendChild(target);
  Object.defineProperties(port, {
    clientHeight: { configurable: true, value: 600 },
    clientWidth: { configurable: true, value: 800 },
    scrollHeight: { configurable: true, value: 1_200 },
  });
  vi.stubGlobal('getComputedStyle', (element: HTMLElement) => ({
    visibility: 'visible',
    opacity: '1',
    overflowY: element === port ? 'auto' : clipped && element === target ? 'hidden' : 'visible',
    overflowX: 'visible',
  }));
  return port;
}

it.each(['occluded', 'inner clipping'] as const)(
  'does not wheel away from a positioned report on %s',
  async (failure) => {
    mountScrollableReport();
    if (failure === 'occluded') {
      vi.mocked(document.elementFromPoint).mockReturnValue(null);
    } else {
      clipped = true;
      Object.defineProperty(target, 'clientHeight', { configurable: true, value: 120 });
    }
    const { cdp, options } = reader();
    const assertion = expect(revealDesktopReply(cdp, report, options)).rejects.toThrow(
      'Reply viewport visibility unconfirmed; no business mutation replay'
    );
    await Promise.all([assertion, vi.runAllTimersAsync()]);
    expect(cdp.evaluate).toHaveBeenCalledTimes(12);
    expect(cdp.send).not.toHaveBeenCalled();
    expect(options.step).toHaveBeenCalledTimes(12);
    expect(options.step).toHaveBeenLastCalledWith(
      expect.objectContaining({
        observation: 'scoped reply not yet visible',
        deltaY: 0,
        firstHidden: expect.objectContaining({ visible: false }),
      })
    );
  }
);

it('uses integral wheel input for actual scrollport clipping and verifies every fragment again', async () => {
  mountScrollableReport();
  let offset = 462.25;
  vi.mocked(Range.prototype.getClientRects).mockImplementation(() =>
    rectList(fragments.map((rect) => new DOMRect(rect.x, rect.y + offset, rect.width, rect.height)))
  );
  const { cdp, options } = reader();
  cdp.send.mockImplementation(async (_method: string, parameters: { deltaY: number }) => {
    offset -= parameters.deltaY;
  });
  const assertion = expect(revealDesktopReply(cdp, report, options)).resolves.toMatchObject({
    visible: true,
    fragments: fragments.map(() => ({ visible: true })),
  });
  await Promise.all([assertion, vi.runAllTimersAsync()]);
  expect(cdp.send).toHaveBeenCalledTimes(1);
  expect(cdp.send).toHaveBeenCalledWith(
    'Input.dispatchMouseEvent',
    expect.objectContaining({ type: 'mouseWheel', deltaY: 25 })
  );
});

it('observes the outcome of the twelfth wheel without sending a thirteenth', async () => {
  let reads = 0;
  const { cdp, options } = reader();
  cdp.evaluate.mockImplementation(async () => ({
    visible: ++reads === 13,
    scroll: { x: 50, y: 50 },
    deltaY: 1,
  }));
  const assertion = expect(revealDesktopReply(cdp, report, options)).resolves.toMatchObject({
    visible: true,
  });
  await Promise.all([assertion, vi.runAllTimersAsync()]);
  expect(cdp.evaluate).toHaveBeenCalledTimes(13);
  expect(cdp.send).toHaveBeenCalledTimes(12);
  expect(options.assertOwnedRenderer).toHaveBeenCalledTimes(25);
});

it('targets the outer visible scrollport when the inner scrollport is entirely offscreen', async () => {
  const inner = mountScrollableReport();
  const outer = document.createElement('div');
  document.body.appendChild(outer);
  outer.appendChild(inner);
  Object.defineProperties(outer, {
    clientHeight: { configurable: true, value: 300 },
    clientWidth: { configurable: true, value: 800 },
    scrollHeight: { configurable: true, value: 1_200 },
  });
  Object.defineProperty(inner, 'clientHeight', { configurable: true, value: 150 });
  let offset = 350;
  vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(function (
    this: HTMLElement
  ) {
    if (this === outer) return new DOMRect(0, 0, 800, 300);
    if (this === inner) return new DOMRect(0, offset, 800, 150);
    return new DOMRect(0, 0, 800, 600);
  });
  vi.mocked(Range.prototype.getClientRects).mockImplementation(() =>
    rectList(fragments.map((rect) => new DOMRect(rect.x, rect.y + offset, rect.width, rect.height)))
  );
  vi.stubGlobal('getComputedStyle', (element: HTMLElement) => ({
    visibility: 'visible',
    opacity: '1',
    overflowY: element === outer || element === inner ? 'auto' : 'visible',
    overflowX: 'visible',
  }));
  const { cdp, options } = reader();
  cdp.send.mockImplementation(async (_method: string, parameters: { y: number; deltaY: number }) => {
    expect(parameters.y).toBe(40);
    offset -= parameters.deltaY;
  });
  const assertion = expect(revealDesktopReply(cdp, report, options)).resolves.toMatchObject({
    visible: true,
  });
  await Promise.all([assertion, vi.runAllTimersAsync()]);
  expect(cdp.send).toHaveBeenCalledTimes(1);
  expect(cdp.send).toHaveBeenCalledWith(
    'Input.dispatchMouseEvent',
    expect.objectContaining({ type: 'mouseWheel', deltaY: 212 })
  );
});
