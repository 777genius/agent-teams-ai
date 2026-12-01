import { createElement } from 'react';
import ReactMarkdown from 'react-markdown';
import { renderToStaticMarkup } from 'react-dom/server';

import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { captureDesktopCodexCostReply } from '../../scripts/legacy-agent-host/desktop-native-commands-ui-proof.ts';
import { revealDesktopReply } from '../../scripts/legacy-agent-host/desktop-reply-visibility.ts';
import { createDesktopUiControls } from '../../scripts/legacy-agent-host/desktop-ui-controls.ts';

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

// This finite transport delivers only the helper's actual UI input to a controlled
// DOM. Geometry models the captured narrow sidebar; it is not Chromium proof.
function costLayout(options: { fullScreen: boolean; expanded: boolean; duplicate?: boolean }) {
  let fullScreen = options.fullScreen;
  const fullScreenControl = document.createElement('button');
  fullScreenControl.setAttribute('role', 'switch');
  fullScreenControl.setAttribute('aria-label', 'Full Screen');
  fullScreenControl.setAttribute('aria-checked', String(fullScreen));
  const clicks: string[] = [];
  fullScreenControl.addEventListener('click', () => {
    clicks.push('fullscreen');
    fullScreen = !fullScreen;
    fullScreenControl.setAttribute('aria-checked', String(fullScreen));
  });
  document.body.appendChild(fullScreenControl);
  const viewport = document.createElement('div');
  document.body.appendChild(viewport);
  target = appendReport(messageId);
  const reportBody = target.firstElementChild!;
  const card = document.createElement('article');
  card.className = 'activity-timeline-card';
  card.setAttribute('data-expanded', String(options.expanded));
  const header = document.createElement('div');
  header.setAttribute('role', 'button');
  header.textContent = 'Cost report';
  header.addEventListener('click', () => {
    clicks.push('header');
    card.setAttribute('data-expanded', 'true');
  });
  card.append(header, reportBody);
  target.appendChild(card);
  viewport.appendChild(target);
  if (options.duplicate) viewport.appendChild(target.cloneNode(true));
  Object.defineProperties(viewport, {
    clientHeight: { configurable: true, get: () => (fullScreen ? 400 : 12) },
    scrollHeight: { configurable: true, value: 500 },
  });
  const rect = (element: HTMLElement) => {
    if (element === fullScreenControl) return new DOMRect(350, 20, 80, 30);
    if (element === viewport)
      return fullScreen ? new DOMRect(0, 120, 330, 400) : new DOMRect(0, 100, 330, 12);
    if (element === header)
      return fullScreen ? new DOMRect(20, 140, 300, 32) : new DOMRect(20, 90, 300, 32);
    return new DOMRect(0, 0, 800, 600);
  };
  vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(function (
    this: HTMLElement
  ) {
    return rect(this);
  });
  vi.mocked(Range.prototype.getClientRects).mockReturnValue(
    rectList(report.split('\n').map((_, index) => new DOMRect(20, 200 + index * 20, 300, 18)))
  );
  const hit = (x: number, y: number): HTMLElement | null => {
    for (const element of [fullScreenControl, header]) {
      const bounds = rect(element);
      if (x >= bounds.left && x < bounds.right && y >= bounds.top && y < bounds.bottom)
        return element;
    }
    return reportBody as HTMLElement;
  };
  vi.mocked(document.elementFromPoint).mockImplementation(hit);
  vi.stubGlobal('getComputedStyle', (element: HTMLElement) => ({
    visibility: 'visible',
    opacity: '1',
    pointerEvents: 'auto',
    overflowX: 'visible',
    overflowY: element === viewport ? 'auto' : 'visible',
  }));
  const send = vi.fn(async (method: string, params?: Record<string, unknown>) => {
    expect(['Page.bringToFront', 'Input.dispatchMouseEvent']).toContain(method);
    if (method === 'Input.dispatchMouseEvent' && params?.type === 'mouseReleased')
      hit(Number(params.x), Number(params.y))?.click();
    return {};
  });
  const evaluate = vi.fn(
    async (expression: string): Promise<unknown> => Function(`return ${expression}`)()
  );
  const assertOwnedRenderer = vi.fn();
  const step = vi.fn();
  const cdp = { evaluate, send };
  const ui = createDesktopUiControls(cdp, { assertOwnedRenderer, step });
  const screenshot = vi.fn(async () => {
    expect(fullScreenControl.getAttribute('aria-checked')).toBe('true');
    expect(card.getAttribute('data-expanded')).toBe('true');
    expect(
      step.mock.calls.some(
        ([value]) =>
          value.assertion === 'exact native reply fully visible within all clipped ancestors'
      )
    ).toBe(true);
    return 'TEST-original-cost-screenshot';
  });
  return { cdp, ui, clicks, fullScreenControl, card, step, screenshot, assertOwnedRenderer };
}

it.each([
  {
    label: 'collapsed report in a clipped sidebar',
    fullScreen: false,
    expanded: false,
    clicks: ['fullscreen', 'header', 'fullscreen'],
  },
  {
    label: 'already expanded original report',
    fullScreen: false,
    expanded: true,
    clicks: ['fullscreen', 'fullscreen'],
  },
  {
    label: 'original chat already full screen',
    fullScreen: true,
    expanded: false,
    clicks: ['header'],
  },
])('proves the original cost reply after preparing its viewport: $label', async (state) => {
  const fixture = costLayout(state);
  const assertion = expect(
    captureDesktopCodexCostReply(fixture.cdp, fixture.ui, { messageId, text: report }, fixture)
  ).resolves.toBe('TEST-original-cost-screenshot');
  await Promise.all([assertion, vi.runAllTimersAsync()]);
  expect(fixture.clicks).toEqual(state.clicks);
  expect(fixture.screenshot).toHaveBeenCalledTimes(1);
  expect(fixture.fullScreenControl.getAttribute('aria-checked')).toBe(String(state.fullScreen));
  expect(fixture.step.mock.calls.filter(([value]) => value.action === 'mouseWheel')).toEqual([]);
  const visible = fixture.step.mock.calls.find(
    ([value]) => value.assertion === 'exact native reply fully visible within all clipped ancestors'
  )?.[0];
  expect(visible?.observation).toMatchObject({ visible: true, messageId });
});

it('refuses ambiguous original cost cards without an expansion or screenshot', async () => {
  const fixture = costLayout({ fullScreen: true, expanded: false, duplicate: true });
  const assertion = expect(
    captureDesktopCodexCostReply(fixture.cdp, fixture.ui, { messageId, text: report }, fixture)
  ).rejects.toThrow('one original Codex /cost report card');
  await Promise.all([assertion, vi.runAllTimersAsync()]);
  expect(fixture.clicks).toEqual([]);
  expect(fixture.screenshot).not.toHaveBeenCalled();
  expect(fixture.cdp.send).not.toHaveBeenCalled();
});

type FooterFixtureMode =
  | 'fade'
  | 'footer-only'
  | 'foreign-footer'
  | 'nested-footer'
  | 'duplicate-footer'
  | 'duplicate-fade'
  | 'hidden-footer'
  | 'hidden-ancestor'
  | 'zero-size-footer'
  | 'horizontal-neighbor'
  | 'below-viewport'
  | 'unknown-cover';

// Report and scrollport coordinates are retained from the original 09ff Codex
// receipt. Footer780/fade752 are explicit modeled geometry: that receipt did not
// record their bounds. This exercises the real expression, not an accepted reply.
function capturedCostFooter(mode: FooterFixtureMode) {
  vi.stubGlobal('innerWidth', 1_400);
  vi.stubGlobal('innerHeight', 900);
  const layout = document.createElement('div');
  layout.dataset.messagesThreadLayout = 'wide';
  const wrapper = document.createElement('div');
  const scroll = document.createElement('div');
  scroll.dataset.messagesThreadScroll = 'true';
  wrapper.append(scroll);
  layout.append(wrapper);
  document.body.append(layout);
  target = appendReport(messageId);
  scroll.append(target);
  const footerParent = document.createElement('div');
  const footer = document.createElement('div');
  footer.dataset.messagesThreadFooter = 'true';
  footerParent.append(footer);
  layout.append(footerParent);
  const fade = document.createElement('div');
  fade.dataset.messagesThreadFooterFade = 'true';
  if (mode !== 'footer-only') wrapper.append(fade);
  const cover = document.createElement('div');
  document.body.append(cover);
  if (mode === 'foreign-footer' || mode === 'nested-footer') {
    const foreign = document.createElement('div');
    foreign.dataset.messagesThreadLayout = 'wide';
    (mode === 'foreign-footer' ? document.body : layout).append(foreign);
    foreign.append(footerParent, fade);
  }
  if (mode === 'duplicate-footer') footerParent.append(footer.cloneNode(true));
  if (mode === 'duplicate-fade') wrapper.append(fade.cloneNode(true));
  Object.defineProperties(scroll, {
    offsetHeight: { configurable: true, value: 779 },
    clientHeight: { configurable: true, value: 779 },
    offsetWidth: { configurable: true, value: 780 },
    clientWidth: { configurable: true, value: 780 },
    scrollHeight: { configurable: true, value: 1_600 },
  });
  const positive = mode === 'fade' || mode === 'footer-only';
  const alreadyAboveFooter = ['unknown-cover', 'duplicate-footer', 'duplicate-fade'].includes(mode);
  let firstLine = positive ? 1_027.125 : alreadyAboveFooter ? 680 : 818.125;
  const lineRects = () =>
    [555.71875, 550, 562.953125].map(
      (width, index) => new DOMRect(372, firstLine + index * 21.125, width, 15)
    );
  const rect = (element: HTMLElement): DOMRect => {
    if (element === scroll || element === wrapper)
      return new DOMRect(340, 121.5, 780, 778.5);
    if (element.matches('[data-messages-thread-footer]')) {
      if (mode === 'zero-size-footer') return new DOMRect(340, 780, 0, 0);
      if (mode === 'horizontal-neighbor') return new DOMRect(1_200, 780, 100, 120);
      if (mode === 'below-viewport') return new DOMRect(340, 900, 780, 120);
      return new DOMRect(340, 780, 780, 120);
    }
    if (element.matches('[data-messages-thread-footer-fade]'))
      return new DOMRect(340, 752, 780, 28);
    return new DOMRect(0, 0, 1_400, 900);
  };
  vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(function (
    this: HTMLElement
  ) {
    return rect(this);
  });
  vi.mocked(HTMLElement.prototype.getClientRects).mockImplementation(function (
    this: HTMLElement
  ) {
    return rectList([rect(this)]);
  });
  vi.mocked(Range.prototype.getClientRects).mockImplementation(() => rectList(lineRects()));
  vi.mocked(document.elementFromPoint).mockImplementation((_x, y) =>
    mode === 'unknown-cover' || y >= 780 ? cover : target!.querySelector('p')
  );
  vi.stubGlobal('getComputedStyle', (element: HTMLElement) => ({
    display: 'block',
    visibility: mode === 'hidden-footer' && element === footer ? 'hidden' : 'visible',
    opacity: mode === 'hidden-ancestor' && element === footerParent ? '0' : '1',
    overflowY: element === scroll ? 'auto' : 'visible',
    overflowX: 'visible',
  }));
  const { cdp, options } = reader();
  cdp.send.mockImplementation(async (method: string, parameters: Record<string, unknown>) => {
    expect(method).toBe('Input.dispatchMouseEvent');
    expect(parameters).toMatchObject({ type: 'mouseWheel', x: 730, y: 161.5, deltaX: 0 });
    const distance = Number(parameters.deltaY);
    expect(Number.isInteger(distance)).toBe(true);
    firstLine -= distance;
  });
  return { cdp, options, lineRects };
}

it.each([
  { mode: 'fade', bottom: 752, wheel: 357 },
  { mode: 'footer-only', bottom: 780, wheel: 329 },
] as const)('reveals the original report above its owned $mode with fresh fragment proof', async (row) => {
  const f = capturedCostFooter(row.mode);
  const assertion = expect(revealDesktopReply(f.cdp, report, f.options)).resolves.toMatchObject({
    visible: true,
    messageId,
    fragments: [0, 1, 2].map(() => ({
      visible: true,
      hitWithinTarget: true,
      clip: { bottom: row.bottom },
    })),
  });
  await Promise.all([assertion, vi.runAllTimersAsync()]);
  expect(f.cdp.evaluate).toHaveBeenCalledTimes(2);
  expect(f.cdp.send).toHaveBeenCalledTimes(1);
  expect(f.cdp.send).toHaveBeenCalledWith(
    'Input.dispatchMouseEvent',
    expect.objectContaining({ deltaY: row.wheel })
  );
  expect(f.lineRects().every((line) => line.bottom < row.bottom)).toBe(true);
  expect(f.options.assertOwnedRenderer).toHaveBeenCalledTimes(3);
});

it.each([
  'foreign-footer',
  'nested-footer',
  'duplicate-footer',
  'duplicate-fade',
  'hidden-footer',
  'hidden-ancestor',
  'zero-size-footer',
  'horizontal-neighbor',
  'below-viewport',
  'unknown-cover',
] as const)('does not grant visibility or wheel authority from %s', async (mode) => {
  const f = capturedCostFooter(mode);
  const assertion = expect(revealDesktopReply(f.cdp, report, f.options)).rejects.toThrow(
    'Reply viewport visibility unconfirmed; no business mutation replay'
  );
  await Promise.all([assertion, vi.runAllTimersAsync()]);
  expect(f.cdp.evaluate).toHaveBeenCalledTimes(12);
  expect(f.cdp.send).not.toHaveBeenCalled();
  expect(f.options.step.mock.calls.some(([value]) => value.assertion)).toBe(false);
});
