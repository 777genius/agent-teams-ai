import assert from 'node:assert/strict';
import type { FixtureCdp } from './cdp.ts';

export const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const JAVASCRIPT_STRING_LITERAL_ESCAPES: Readonly<Record<string, string>> = {
  '<': '\\u003c',
  '>': '\\u003e',
  '&': '\\u0026',
  '/': '\\u002f',
  '\u2028': '\\u2028',
  '\u2029': '\\u2029',
};

/** Encode untrusted data as one complete JavaScript string literal for CDP expressions. */
export function javascriptStringLiteral(value: string): string {
  const encoded = JSON.stringify(value);
  if (encoded === undefined) throw new TypeError('Unable to encode JavaScript string literal.');
  return encoded.replace(
    /[<>&\/\u2028\u2029]/g,
    (character) => JAVASCRIPT_STRING_LITERAL_ESCAPES[character] ?? character
  );
}
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface Geometry {
  boxes: Record<string, Box[]>;
  groups: string[];
  selected: string[];
  style: Record<string, string>;
  scroll: { left: number; top: number };
}
interface TimelineViewport {
  target: Box;
  scrollLeft: number;
  left: number;
  right: number;
  deltaX: number;
  wheelPoint: { x: number; y: number };
  wheelAllowed: boolean;
}
export interface TimelinePan {
  before: TimelineViewport;
  after: TimelineViewport;
}
export interface TooltipBaseline {
  displayFocused: boolean;
  displayOpen: boolean;
  nextScrollLeft: number;
}

const BOX_PROBE = `function() {
  const r = this.getBoundingClientRect();
  return { x: r.x, y: r.y, width: r.width, height: r.height };
}`;
const HIT_PROBE = `function(point) {
  const hit = this.ownerDocument.elementFromPoint(point.x, point.y);
  return hit === this || this.contains(hit)
    ? true
    : (hit ? hit.tagName + '.' + String(hit.className).slice(0, 80) : 'none');
}`;
const SCROLL_PROBE = `function(block) {
  this.scrollIntoView({ block, inline: 'nearest' });
  return true;
}`;
const TIMELINE_VIEWPORT_PROBE = `function() {
  const track = this.closest('.track');
  if (!track) return null;
  const scroller = track.closest('.scroller');
  const gutter = track.closest('.row')?.querySelector('.gutter');
  if (!scroller || !gutter) throw new Error('Timeline target has no owned scroller/gutter');
  const r = this.getBoundingClientRect(), v = scroller.getBoundingClientRect();
  const left = Math.max(v.left + scroller.clientLeft, gutter.getBoundingClientRect().right);
  const right = v.left + scroller.clientLeft + scroller.clientWidth;
  if (right <= left || r.width <= 0 || r.height <= 0) throw new Error('Timeline target has no exposed viewport');
  const visible = Math.min(r.right, right) > Math.max(r.left, left);
  const deltaX = visible ? 0 : r.right <= left ? r.left - left - 8 : r.right - right + 8;
  const wheelPoint = {
    x: left + (right - left) * 0.75,
    y: Math.max(v.top + scroller.clientTop + 8, Math.min(v.top + scroller.clientTop + scroller.clientHeight - 8, r.top + r.height / 2)),
  };
  const hit = this.ownerDocument.elementFromPoint(wheelPoint.x, wheelPoint.y);
  return {
    target: { x: r.x, y: r.y, width: r.width, height: r.height },
    scrollLeft: scroller.scrollLeft, left, right, deltaX, wheelPoint,
    wheelAllowed: hit === scroller || scroller.contains(hit),
  };
}`;
const TOOLTIP_BASELINE_PROBE = `function() {
  const display = Array.from(this.querySelectorAll('.tb-controls button'))
    .find(button => button.textContent?.trim() === 'Display');
  const next = this.querySelector('.tb-next');
  if (!display || !next) throw new Error('Tooltip family baseline controls are missing');
  return {
    displayFocused: this.ownerDocument.activeElement === display,
    displayOpen: Boolean(this.ownerDocument.querySelector('.display-pop')),
    nextScrollLeft: next.scrollLeft,
  };
}`;
const RUN_SHEET_OPENER_PROBE = `function(selector) {
  const e = this.querySelector(selector);
  return {
    focused: this.ownerDocument.activeElement === e,
    disabled: e?.disabled ?? null,
    label: e?.innerText?.trim() ?? null,
    hasGraphAction: Boolean(e?.querySelector('.path-open')),
  };
}`;

const TOOLTIP_PROBE =
  "function(selector) {\n  const trigger = this.querySelector(selector);\n  const active = document.activeElement;\n  const describedBy = trigger?.getAttribute('aria-describedby') ?? null;\n  const tooltip = (describedBy ?? '').split(/\\s+/)\n    .map((id) => document.getElementById(id))\n    .find((element) => element?.getAttribute('role') === 'tooltip' && getComputedStyle(element).visibility === 'visible');\n  const rect = trigger?.getBoundingClientRect();\n  const state = {\n    target: Boolean(trigger),\n    focused: active === trigger,\n    active: active ? active.tagName + '.' + String(active.className).slice(0, 60) : null,\n    describedBy,\n    box: rect ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height } : null,\n    tooltips: Array.from(document.querySelectorAll('[role=\"tooltip\"]')).map((item) => item.innerText.slice(0, 60)),\n  };\n  if (!tooltip) return { visible: false, state, value: null };\n  const r = tooltip.getBoundingClientRect();\n  const clips = [];\n  let left = 0, top = 0, right = innerWidth, bottom = innerHeight;\n  for (let p = tooltip.parentElement; p; p = p.parentElement) {\n    const style = getComputedStyle(p), bounds = p.getBoundingClientRect();\n    const clipX = /^(hidden|clip|auto|scroll|overlay)$/.test(style.overflowX);\n    const clipY = /^(hidden|clip|auto|scroll|overlay)$/.test(style.overflowY);\n    if (clipX || clipY) clips.push({ tag: p.tagName, overflowX: style.overflowX, overflowY: style.overflowY, left: bounds.left + p.clientLeft, top: bounds.top + p.clientTop, right: bounds.left + p.clientLeft + p.clientWidth, bottom: bounds.top + p.clientTop + p.clientHeight });\n    if (clipX) { left = Math.max(left, bounds.left + p.clientLeft); right = Math.min(right, bounds.left + p.clientLeft + p.clientWidth); }\n    if (clipY) { top = Math.max(top, bounds.top + p.clientTop); bottom = Math.min(bottom, bounds.top + p.clientTop + p.clientHeight); }\n  }\n  return { visible: true, state, value: { geometry: { tooltip: { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height }, clip: { left, top, right, bottom }, clips }, text: tooltip.innerText, focused: active === trigger, unclipped: r.width > 0 && r.height > 0 && r.left >= left - 1 && r.right <= right + 1 && r.top >= top - 1 && r.bottom <= bottom + 1 } };\n}";

export async function freezeVisualEnvironment(
  cdp: FixtureCdp,
  clock: number,
  pageClock = true
): Promise<void> {
  const script = `(() => {const NativeDate=Date,fixed=${clock};globalThis.Date=new Proxy(NativeDate,{construct(target,args){return Reflect.construct(target,args.length?args:[fixed]);},apply(){return new NativeDate(fixed).toString();},get(target,key,receiver){return key==='now'?()=>fixed:Reflect.get(target,key,receiver);}});})()`;
  if (pageClock) await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: script });
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
    source: 'performance.setResourceTimingBufferSize(5000);',
  });
  await cdp.send('Emulation.setTimezoneOverride', { timezoneId: 'UTC' });
  await cdp.send('Emulation.setLocaleOverride', { locale: 'en-US' });
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 1920,
    height: 1200,
    deviceScaleFactor: 1,
    mobile: false,
  });
  await reloadPage(cdp);
}

const loadWaiters = new WeakMap<FixtureCdp, Set<() => void>>();

/**
 * Page.reload returns before the old document is replaced; an evaluation sent in
 * that window is rejected as a navigated target. Wait for the new load event.
 * Requires Page.enable on the client.
 */
export async function reloadPage(cdp: FixtureCdp): Promise<void> {
  let waiters = loadWaiters.get(cdp);
  if (!waiters) {
    const created = new Set<() => void>();
    waiters = created;
    loadWaiters.set(cdp, created);
    cdp.on('Page.loadEventFired', () => {
      for (const resolve of created) resolve();
      created.clear();
    });
  }
  const pending = waiters;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const loaded = new Promise<void>((resolve, reject) => {
    pending.add(resolve);
    timer = setTimeout(() => {
      pending.delete(resolve);
      reject(new Error('Reloaded page did not fire its load event'));
    }, 90_000);
  });
  try {
    await cdp.send('Page.reload', { ignoreCache: true });
    await loaded;
  } finally {
    clearTimeout(timer);
  }
}

/** Small original-board operations on the repository's existing CDP transport. */
export class VisualBoard {
  cdp: FixtureCdp;
  root: string;
  constructor(cdp: FixtureCdp, root: string) {
    this.cdp = cdp;
    this.root = root;
  }
  private async withObject<T>(
    expression: string,
    inspect: (objectId: string) => Promise<T>
  ): Promise<T> {
    // Resolve the existing target expression without embedding it in another
    // JavaScript function. All subsequent DOM probes use this owned handle.
    const evaluated = await this.cdp.send('Runtime.evaluate', {
      expression,
      returnByValue: false,
    });
    assert(
      isRecord(evaluated) &&
        isRecord(evaluated.result) &&
        typeof evaluated.result.objectId === 'string',
      'Visual target missing'
    );
    const objectId = evaluated.result.objectId;
    try {
      assert(!evaluated.exceptionDetails, 'Visual target evaluation failed');
      return await inspect(objectId);
    } finally {
      await this.cdp.send('Runtime.releaseObject', { objectId }).catch(() => undefined);
    }
  }
  private async callObject(
    objectId: string,
    functionDeclaration: string,
    values: unknown[] = []
  ): Promise<unknown> {
    const response = await this.cdp.send('Runtime.callFunctionOn', {
      objectId,
      functionDeclaration,
      arguments: values.map((value) => ({ value })),
      returnByValue: true,
    });
    if (
      isRecord(response) &&
      response.exceptionDetails &&
      isRecord(response.result) &&
      typeof response.result.objectId === 'string'
    ) {
      await this.cdp
        .send('Runtime.releaseObject', {
          objectId: response.result.objectId,
        })
        .catch(() => undefined);
    }
    assert(
      isRecord(response) &&
        !response.exceptionDetails &&
        isRecord(response.result) &&
        'value' in response.result,
      'Visual target CDP probe failed'
    );
    return response.result.value;
  }
  private async objectBox(objectId: string): Promise<Box> {
    const result = await this.callObject(objectId, BOX_PROBE);
    assert(
      isRecord(result) &&
        ['x', 'y', 'width', 'height'].every((key) => typeof result[key] === 'number')
    );
    return result as unknown as Box;
  }
  private async objectTimelineViewport(objectId: string): Promise<TimelineViewport | null> {
    const result = await this.callObject(objectId, TIMELINE_VIEWPORT_PROBE);
    if (result === null) return null;
    assert(
      isRecord(result) &&
        isRecord(result.target) &&
        isRecord(result.wheelPoint) &&
        typeof result.wheelAllowed === 'boolean' &&
        ['scrollLeft', 'left', 'right', 'deltaX'].every(
          (key) => typeof result[key] === 'number' && Number.isFinite(result[key])
        )
    );
    const target = result.target;
    const wheelPoint = result.wheelPoint;
    assert(
      ['x', 'y', 'width', 'height'].every(
        (key) => typeof target[key] === 'number' && Number.isFinite(target[key])
      ) &&
        ['x', 'y'].every(
          (key) => typeof wheelPoint[key] === 'number' && Number.isFinite(wheelPoint[key])
        )
    );
    return result as unknown as TimelineViewport;
  }
  /** Native Tab can expose a marker to the scroller while leaving it under the sticky gutter. */
  async revealTimelineTarget(expression: string): Promise<TimelinePan | null> {
    return this.withObject(expression, async (objectId) => {
      const before = await this.objectTimelineViewport(objectId);
      if (!before || before.deltaX === 0) return null;
      assert(
        before.wheelAllowed,
        'The exposed timeline is occluded before its native horizontal pan'
      );
      await this.cdp.send('Input.dispatchMouseEvent', {
        type: 'mouseWheel',
        ...before.wheelPoint,
        deltaX: before.deltaX,
        deltaY: 0,
      });
      let after = await this.objectTimelineViewport(objectId);
      for (let attempt = 0; after && after.deltaX !== 0 && attempt < 50; attempt++) {
        await pause(100);
        after = await this.objectTimelineViewport(objectId);
      }
      assert(
        after && after.deltaX === 0,
        'Native horizontal pan did not expose its owned target: ' +
          JSON.stringify({ before, after })
      );
      return { before, after };
    });
  }
  async assertTimelineTargetVisible(expression: string): Promise<void> {
    const viewport = await this.withObject(expression, (id) => this.objectTimelineViewport(id));
    assert(
      viewport === null || viewport.deltaX === 0,
      'Keyboard re-entry hid its timeline target under the sticky gutter: ' +
        JSON.stringify(viewport)
    );
  }
  async tooltipBaselineWitness(): Promise<TooltipBaseline> {
    const result = await this.withObject(this.root, (id) =>
      this.callObject(id, TOOLTIP_BASELINE_PROBE)
    );
    assert(
      isRecord(result) &&
        typeof result.displayFocused === 'boolean' &&
        typeof result.displayOpen === 'boolean' &&
        typeof result.nextScrollLeft === 'number'
    );
    return result as unknown as TooltipBaseline;
  }
  element(selector: string): string {
    return `${this.root}.querySelector(${javascriptStringLiteral(selector)})`;
  }
  button(label: string): string {
    return `Array.from(${this.root}.querySelectorAll('button')).find(e=>e.textContent?.trim()===${javascriptStringLiteral(label)})`;
  }
  async ready(): Promise<void> {
    await this.cdp.waitFor(
      `${this.root}?.querySelectorAll('[data-pr]').length>5`,
      'independent demo rows'
    );
    await this.cdp.waitFor(
      `Array.from(document.fonts).some(f=>f.family.replace(/["']/g,'')==='Allo'&&f.status==='loaded')`,
      'actual original Allo font loaded'
    );
    await this.cdp.evaluate('document.fonts.ready.then(()=>true)');
    assert.equal(await this.cdp.evaluate('devicePixelRatio'), 1);
  }
  async fontWitness(): Promise<{ url: string; sha256: string }> {
    const result = await this.cdp.evaluate(
      `(async()=>{
        await document.fonts.ready;
        const resources=performance.getEntriesByType('resource').map(r=>r.name);
        const cssResources=[];
        const visit=(rules,base)=>{
          for(const rule of Array.from(rules)){
            if(rule.type===CSSRule.FONT_FACE_RULE){
              const family=rule.style.getPropertyValue('font-family').replace(/["']/g,'').trim();
              if(family!=='Allo')continue;
              const src=rule.style.getPropertyValue('src');
              for(const match of src.matchAll(/url\\(\\s*(?:"([^"]+)"|'([^']+)'|([^)"']+))\\s*\\)/g)){
                const raw=(match[1]??match[2]??match[3]).trim();
                cssResources.push(new URL(raw,base).href);
              }
            }else if(rule.cssRules){
              visit(rule.cssRules,base);
            }else if(rule.styleSheet?.cssRules){
              const imported=rule.styleSheet;
              visit(imported.cssRules,imported.href||base);
            }
          }
        };
        for(const sheet of Array.from(document.styleSheets)){
          const owner=sheet.ownerNode;
          const viteId=owner?.getAttribute?.('data-vite-dev-id');
          const base=sheet.href||(viteId?new URL(viteId,location.origin).href:document.baseURI);
          try{visit(sheet.cssRules,base);}catch{}
        }
        const faces=Array.from(document.fonts).filter(face=>face.family.replace(/["']/g,'').trim()==='Allo');
        const loaded=faces.some(face=>face.status==='loaded');
        const candidates=[...resources,...cssResources].filter(n=>/Allo[^/]*\\.woff2(?:$|\\?)/.test(n));
        const name=candidates.find(n=>{try{return new URL(n).origin===location.origin;}catch{return false;}});
        const fontOrigin=name?new URL(name).origin:(candidates[0]?new URL(candidates[0]).origin:null);
        if(!loaded||!name)throw new Error('Allo must load from this owned bundle: '+JSON.stringify({resources:resources.length,cssResources,fontFaces:faces.map(face=>({family:face.family,status:face.status})),fontResourceFound:Boolean(name),fontOrigin,locationOrigin:location.origin}));
        const response=await fetch(name,{credentials:'same-origin'});
        if(!response.ok)throw new Error('Allo font fetch failed: '+response.status+' '+name);
        const bytes=await response.arrayBuffer();
        const digest=await crypto.subtle.digest('SHA-256',bytes);
        return{url:name,sha256:Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')};
      })()`
    );
    assert(
      isRecord(result) &&
        typeof result.url === 'string' &&
        result.url.length > 0 &&
        typeof result.sha256 === 'string' &&
        /^[a-f0-9]{64}$/.test(result.sha256),
      'Font witness returned an invalid URL or SHA-256 digest'
    );
    return { url: result.url, sha256: result.sha256 };
  }
  async animationWitness(): Promise<unknown> {
    await this.cdp.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }],
    });
    await this.cdp.evaluate(`document.querySelector('#pr-monitor-static-capture')?.remove()`);
    const expression = `${this.root}.getAnimations({subtree:true}).filter(a=>a.effect.getComputedTiming().iterations===Infinity).map(a=>({name:a.animationName,duration:a.effect.getComputedTiming().duration,time:a.currentTime}))`;
    await this.cdp.waitFor(`${expression}.length>0`, 'original ongoing activity animation');
    const first = await this.cdp.evaluate(expression);
    await pause(120);
    const second = await this.cdp.evaluate(expression);
    assert(
      Array.isArray(first) && Array.isArray(second) && isRecord(first[0]) && isRecord(second[0])
    );
    assert(
      typeof first[0].time === 'number' &&
        typeof second[0].time === 'number' &&
        second[0].time > first[0].time,
      'Original activity animation did not advance'
    );
    return { first, second };
  }
  async settle(): Promise<void> {
    // Identical reduced-motion/static settings; no pixels or elements are masked.
    await this.cdp.send('Emulation.setEmulatedMedia', {
      features: [
        { name: 'prefers-reduced-motion', value: 'reduce' },
        { name: 'prefers-color-scheme', value: 'dark' },
      ],
    });
    await this.cdp.evaluate(
      `(() => {if(!document.querySelector('#pr-monitor-static-capture')){const s=document.createElement('style');s.id='pr-monitor-static-capture';s.textContent='*,*::before,*::after{animation-duration:0s!important;animation-delay:0s!important;transition-duration:0s!important;caret-color:transparent!important}';document.head.append(s);}return new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))));})()`
    );
    await pause(220);
  }
  async box(expression = this.root): Promise<Box> {
    return this.withObject(expression, (objectId) => this.objectBox(objectId));
  }
  async point(expression: string, type: 'click' | 'hover'): Promise<void> {
    await this.cdp.waitFor(`Boolean(${expression})`, 'visual interaction target');
    await this.withObject(expression, async (objectId) => {
      const hit = (point: { x: number; y: number }) =>
        this.callObject(objectId, HIT_PROBE, [point]);
      const center = (box: Box) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });
      await this.callObject(objectId, SCROLL_PROBE, ['nearest']);
      let box = await this.objectBox(objectId);
      assert(box.width > 0 && box.height > 0, 'Visual control is not displayed');
      let point = center(box);
      let result = await hit(point);
      if (result !== true) {
        // "nearest" can align a row under the board's sticky time axis. Both boards
        // apply the same deterministic fallback before the real pointer input.
        await this.callObject(objectId, SCROLL_PROBE, ['center']);
        box = await this.objectBox(objectId);
        point = center(box);
        result = await hit(point);
        if (result !== true) {
          // Some small timeline markers intentionally straddle the sticky gutter.
          // Probe only points inside the real target; never dispatch through an
          // overlapping row label or synthesize a DOM event.
          for (const [x, y] of [
            [0.75, 0.5],
            [0.25, 0.5],
            [0.5, 0.25],
            [0.5, 0.75],
            [0.75, 0.25],
            [0.75, 0.75],
            [0.25, 0.25],
            [0.25, 0.75],
            [0.1, 0.1],
            [0.9, 0.1],
            [0.1, 0.9],
            [0.9, 0.9],
          ]) {
            point = { x: box.x + box.width * x, y: box.y + box.height * y };
            result = await hit(point);
            if (result === true) break;
          }
        }
      }
      assert.equal(
        result,
        true,
        'Visual interaction is occluded/outside the pane: ' +
          JSON.stringify({ root: this.root, box, occludedBy: result })
      );
      await this.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
      if (type === 'click')
        for (const event of ['mousePressed', 'mouseReleased'])
          await this.cdp.send('Input.dispatchMouseEvent', {
            type: event,
            ...point,
            button: 'left',
            clickCount: 1,
          });
    });
  }
  async click(expression: string): Promise<void> {
    await this.point(expression, 'click');
    await this.settle();
  }
  async key(key: string, modifiers = 0): Promise<void> {
    const code =
      key === '+' || key === '='
        ? 'Equal'
        : key === '-'
          ? 'Minus'
          : key.length === 1
            ? `Key${key.toUpperCase()}`
            : key;
    for (const type of ['keyDown', 'keyUp'])
      await this.cdp.send('Input.dispatchKeyEvent', {
        type,
        key,
        code,
        modifiers,
        ...(key.length === 1 && type === 'keyDown' ? { text: key } : {}),
      });
    await this.settle();
  }
  /** Original Inflight keyboard contract: '+' zooms 1.4×; 'n' recenters the timeline on now. */
  async zoomInAndCenterNow(): Promise<void> {
    await this.key('+');
    await this.key('n');
  }
  /** Match a reloaded reference's vertical viewport with real wheel input. */
  async scrollToTop(): Promise<{
    before: number;
    after: number;
    viewport: Box;
    contentHeight: number;
  }> {
    const scroller = this.element('.scroller');
    const value = await this.cdp.evaluate(
      `(()=>{const e=${scroller};return{top:e.scrollTop,height:e.scrollHeight};})()`
    );
    assert(isRecord(value) && typeof value.top === 'number' && typeof value.height === 'number');
    const box = await this.box(scroller);
    const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    assert.equal(
      await this.cdp.evaluate(
        `(${scroller}).contains(document.elementFromPoint(${point.x},${point.y}))`
      ),
      true,
      'The board viewport is occluded before its real scroll input: ' +
        JSON.stringify({ root: this.root, box, point })
    );
    await this.cdp.send('Input.dispatchMouseEvent', {
      type: 'mouseWheel',
      ...point,
      deltaX: 0,
      deltaY: -Math.max(1, value.height),
    });
    await this.cdp.waitFor(`${scroller}.scrollTop===0`, 'common top row after snapshot change');
    await this.neutralPointer();
    const after = await this.cdp.evaluate(`${scroller}.scrollTop`);
    assert.equal(after, 0);
    return { before: value.top, after, viewport: box, contentHeight: value.height };
  }
  /** Reach an existing focusable control using native Tab events, without forcing DOM focus. */
  async keyboardFocus(expression: string): Promise<number> {
    await this.neutralPointer();
    await this.cdp.waitFor(`Boolean(${expression})`, 'keyboard interaction target');
    assert.equal(
      await this.cdp.evaluate(
        `(()=>{const e=${expression};return e instanceof HTMLElement&&e.tabIndex>=0&&!e.closest('[inert]')&&e.getBoundingClientRect().width>0&&e.getBoundingClientRect().height>0;})()`
      ),
      true,
      'Tooltip/control is not in the native keyboard order'
    );
    let initialSteps = 0;
    if (await this.cdp.evaluate(`document.activeElement===(${expression})`)) {
      // A preceding mouse click may already own focus. Leave and re-enter using
      // Tab so this witness really exercises keyboard focus-visible behavior.
      for (const type of ['keyDown', 'keyUp'])
        await this.cdp.send('Input.dispatchKeyEvent', {
          type,
          key: 'Tab',
          code: 'Tab',
          modifiers: 0,
        });
      initialSteps = 1;
    }
    const modifiers = await this.cdp.evaluate(
      `(()=>{const target=${expression},active=document.activeElement;return active&&active!==document.body&&(target.compareDocumentPosition(active)&Node.DOCUMENT_POSITION_FOLLOWING)?8:0;})()`
    );
    assert(modifiers === 0 || modifiers === 8);
    for (let index = 0; index < 2000; index++) {
      if (await this.cdp.evaluate(`document.activeElement===(${expression})`)) {
        await this.settle();
        return index + initialSteps;
      }
      for (const type of ['keyDown', 'keyUp'])
        await this.cdp.send('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', modifiers });
    }
    throw new Error('Native Tab navigation did not reach the requested board control');
  }
  async tooltipWitness(
    selector: string
  ): Promise<{ text: string; focused: boolean; unclipped: boolean }> {
    const evaluated = await this.cdp.send('Runtime.evaluate', {
      expression: this.root,
      returnByValue: false,
    });
    assert(
      isRecord(evaluated) &&
        isRecord(evaluated.result) &&
        typeof evaluated.result.objectId === 'string',
      'Board root is unavailable for the tooltip witness'
    );
    const objectId = evaluated.result.objectId;
    try {
      const inspect = async (): Promise<unknown> => {
        const response = await this.cdp.send('Runtime.callFunctionOn', {
          objectId,
          functionDeclaration: TOOLTIP_PROBE,
          arguments: [{ value: selector }],
          returnByValue: true,
        });
        assert(
          isRecord(response) &&
            !response.exceptionDetails &&
            isRecord(response.result) &&
            'value' in response.result,
          'Tooltip witness CDP probe failed'
        );
        return response.result.value;
      };
      const deadline = Date.now() + 5_000;
      let probe: unknown;
      do {
        probe = await inspect();
        if (isRecord(probe) && probe.visible === true) break;
        await pause(50);
      } while (Date.now() < deadline);
      assert(
        isRecord(probe) && isRecord(probe.state),
        'Tooltip witness returned an invalid probe result'
      );
      if (probe.visible !== true)
        throw new Error(
          'Timed out waiting for visible tooltip associated with its actual trigger in ' +
            this.root +
            '; state ' +
            JSON.stringify(probe.state)
        );
      const value = probe.value;
      assert(
        isRecord(value) &&
          typeof value.text === 'string' &&
          typeof value.focused === 'boolean' &&
          typeof value.unclipped === 'boolean',
        'Visible tooltip witness returned incomplete geometry or text'
      );
      assert(value.text.trim(), 'Tooltip has no accessible content');
      assert.equal(
        value.unclipped,
        true,
        'Tooltip is clipped by the viewport or an ancestor: ' + JSON.stringify(value.geometry)
      );
      return { text: value.text, focused: value.focused, unclipped: value.unclipped };
    } finally {
      await this.cdp.send('Runtime.releaseObject', { objectId }).catch(() => undefined);
    }
  }
  async runSheetOpenerWitness(selector: string): Promise<unknown> {
    return this.withObject(this.root, (objectId) =>
      this.callObject(objectId, RUN_SHEET_OPENER_PROBE, [selector])
    );
  }
  async neutralPointer(): Promise<void> {
    const box = await this.box(this.element('.corner'));
    await this.cdp.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: box.x + 4,
      y: box.y + 4,
    });
    await pause(250);
  }
  async choose(label: 'Grouping' | 'Ordering', choice: string): Promise<void> {
    if (!(await this.cdp.evaluate(`Boolean(document.querySelector('.display-pop'))`)))
      await this.click(this.button('Display'));
    const row = `Array.from(document.querySelectorAll('.display-row')).find(e=>e.querySelector('[data-slot="label"],label')?.textContent?.trim()===${javascriptStringLiteral(label)})?.querySelector('button')`;
    await this.click(row);
    const menu = `document.querySelector(${javascriptStringLiteral(`[role="menu"][aria-label="${label}"]`)})`;
    await this.cdp.waitFor(menu, label + ' choice menu');
    await this.click(
      `Array.from(${menu}.querySelectorAll('[role^="menuitem"]')).find(e=>e.textContent?.trim()===${javascriptStringLiteral(choice)})`
    );
    await this.cdp.waitFor(
      `(${row})?.textContent?.trim()===${javascriptStringLiteral(choice)}`,
      'applied ' + choice
    );
    await this.key('Escape');
    await this.cdp.waitFor(`!document.querySelector('.display-pop')`, 'Display closes');
    await this.neutralPointer();
  }
  async geometry(): Promise<Geometry> {
    const result = await this.cdp.evaluate(`(() => {
      const root=${this.root},r=root.getBoundingClientRect(),style=getComputedStyle(root),scroller=root.querySelector('.scroller');
      const selectors=['.topbar','.board','.axis-row','.corner','.section-head','.row','.gutter','.track','.panel','.panel-head','.path-item','.sheet','.node','.display-pop','[role="tooltip"]'];
      const boxes=Object.fromEntries(selectors.map(selector=>[selector,Array.from(document.querySelectorAll(selector)).filter(e=>root.contains(e)||e.matches('.display-pop,[role="tooltip"]')).filter(e=>{const b=e.getBoundingClientRect();return b.width>0&&b.height>0&&b.bottom>r.top&&b.top<r.bottom&&b.right>r.left&&b.left<r.right;}).map(e=>{const b=e.getBoundingClientRect();return{x:b.x-r.x,y:b.y-r.y,width:b.width,height:b.height};})]));
      let bg=root;while(bg.parentElement&&getComputedStyle(bg).backgroundColor==='rgba(0, 0, 0, 0)')bg=bg.parentElement;
      return{boxes,groups:Array.from(root.querySelectorAll('.section-name')).map(e=>e.textContent.trim()),selected:Array.from(root.querySelectorAll('.row.selected')).map(e=>e.getAttribute('data-pr')),style:{...Object.fromEntries(['fontFamily','fontSize','fontVariationSettings','lineHeight','color'].map(key=>[key,style[key]])),backgroundColor:getComputedStyle(bg).backgroundColor},scroll:{left:scroller.scrollLeft,top:scroller.scrollTop}};
    })()`);
    assert(
      isRecord(result) &&
        isRecord(result.boxes) &&
        Array.isArray(result.groups) &&
        Array.isArray(result.selected) &&
        isRecord(result.style) &&
        isRecord(result.scroll)
    );
    return result as unknown as Geometry;
  }
  async screenshot(): Promise<Buffer> {
    const rect = await this.box();
    const clip = {
      x: rect.x,
      y: rect.y,
      width: Math.round(rect.width),
      height: Math.round(rect.height),
      scale: 1,
    };
    assert(
      clip.x >= 0 && clip.y >= 0 && clip.width > 0 && clip.height > 0,
      'Board must be visible in its pane'
    );
    const result = await this.cdp
      .send('Page.captureScreenshot', {
        format: 'png',
        fromSurface: true,
        captureBeyondViewport: false,
        clip,
      })
      .catch((error: unknown) => {
        throw new Error(`Surface screenshot failed for ${this.root}: ${String(error)}`, {
          cause: error,
        });
      });
    assert(isRecord(result) && typeof result.data === 'string');
    return Buffer.from(result.data, 'base64');
  }
}

export function compareGeometry(left: Geometry, right: Geometry): string[] {
  const errors: string[] = [];
  for (const key of ['groups', 'selected', 'style'] as const)
    if (JSON.stringify(left[key]) !== JSON.stringify(right[key])) errors.push(key + ' differs');
  for (const [selector, boxes] of Object.entries(left.boxes)) {
    const actual = right.boxes[selector] ?? [];
    if (actual.length !== boxes.length) {
      errors.push(
        `${selector}: ${boxes.length} original / ${actual.length} embedded visible elements`
      );
      continue;
    }
    for (let i = 0; i < boxes.length; i++)
      for (const axis of ['x', 'y', 'width', 'height'] as const)
        if (Math.abs(boxes[i]![axis] - actual[i]![axis]) > 1)
          errors.push(`${selector}[${i}].${axis}: ${boxes[i]![axis]} / ${actual[i]![axis]}`);
  }
  return errors;
}

/** Only the new first-focus tooltip may differ in the explicit accessibility correction. */
export function compareFirstKeyboardGeometry(original: Geometry, embedded: Geometry): string[] {
  const tooltip = '[role="tooltip"]';
  const title = 'first-keyboard-truncated-title';
  const errors = compareGeometry(
    { ...original, boxes: { ...original.boxes, [tooltip]: [] } },
    { ...embedded, boxes: { ...embedded.boxes, [tooltip]: [] } }
  );
  if (original.boxes[title]?.length !== 1 || embedded.boxes[title]?.length !== 1)
    errors.push('Both first-focus states must record exactly one title trigger');
  if ((original.boxes[tooltip]?.length ?? 0) !== 0)
    errors.push('The original first-focus state unexpectedly contains a tooltip');
  if ((embedded.boxes[tooltip]?.length ?? 0) !== 1)
    errors.push('The embedded first-focus correction must add exactly one visible tooltip');
  for (const axis of ['left', 'top'] as const)
    if (Math.abs(original.scroll[axis] - embedded.scroll[axis]) > 1)
      errors.push(`scroll.${axis}: ${original.scroll[axis]} / ${embedded.scroll[axis]}`);
  return errors;
}
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
