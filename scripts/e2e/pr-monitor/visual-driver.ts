import assert from 'node:assert/strict';
import type { FixtureCdp } from './cdp.ts';

export const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
export interface Box { x: number; y: number; width: number; height: number }
export interface Geometry { boxes: Record<string, Box[]>; groups: string[]; selected: string[]; style: Record<string, string>; scroll: { left: number; top: number } }

export async function freezeVisualEnvironment(cdp: FixtureCdp, clock: number, pageClock = true): Promise<void> {
  const script = `(() => {const NativeDate=Date,fixed=${clock};globalThis.Date=new Proxy(NativeDate,{construct(target,args){return Reflect.construct(target,args.length?args:[fixed]);},apply(){return new NativeDate(fixed).toString();},get(target,key,receiver){return key==='now'?()=>fixed:Reflect.get(target,key,receiver);}});})()`;
  if (pageClock) await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: script });
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: 'performance.setResourceTimingBufferSize(5000);' });
  await cdp.send('Emulation.setTimezoneOverride', { timezoneId: 'UTC' });
  await cdp.send('Emulation.setLocaleOverride', { locale: 'en-US' });
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1200, deviceScaleFactor: 1, mobile: false });
  await cdp.send('Page.reload', { ignoreCache: true });
}

/** Small original-board operations on the repository's existing CDP transport. */
export class VisualBoard {
  cdp: FixtureCdp;
  root: string;
  constructor(cdp: FixtureCdp, root: string) { this.cdp = cdp; this.root = root; }
  element(selector: string): string { return `${this.root}.querySelector(${JSON.stringify(selector)})`; }
  button(label: string): string { return `Array.from(${this.root}.querySelectorAll('button')).find(e=>e.textContent?.trim()===${JSON.stringify(label)})`; }
  async ready(): Promise<void> {
    await this.cdp.waitFor(`${this.root}?.querySelectorAll('[data-pr]').length>5`, 'independent demo rows');
    await this.cdp.waitFor(`Array.from(document.fonts).some(f=>f.family.replace(/["']/g,'')==='Allo'&&f.status==='loaded')`, 'actual original Allo font loaded');
    await this.cdp.evaluate('document.fonts.ready.then(()=>true)');
    assert.equal(await this.cdp.evaluate('devicePixelRatio'), 1);
  }
  async fontWitness(): Promise<{ url: string; sha256: string }> {
    const result = await this.cdp.evaluate(`(async()=>{const r=performance.getEntriesByType('resource').find(r=>/Allo[^/]*\\.woff2(?:$|\\?)/.test(r.name));if(!r||new URL(r.name).origin!==location.origin)throw new Error('Allo must load from this owned bundle');const bytes=await(await fetch(r.name)).arrayBuffer();const digest=await crypto.subtle.digest('SHA-256',bytes);return{url:r.name,sha256:Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')};})()`);
    assert(isRecord(result) && typeof result.url === 'string' && typeof result.sha256 === 'string');
    return { url: result.url, sha256: result.sha256 };
  }
  async animationWitness(): Promise<unknown> {
    await this.cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
    await this.cdp.evaluate(`document.querySelector('#pr-monitor-static-capture')?.remove()`);
    const expression = `${this.root}.getAnimations({subtree:true}).filter(a=>a.effect.getComputedTiming().iterations===Infinity).map(a=>({name:a.animationName,duration:a.effect.getComputedTiming().duration,time:a.currentTime}))`;
    await this.cdp.waitFor(`${expression}.length>0`, 'original ongoing activity animation');
    const first = await this.cdp.evaluate(expression);
    await pause(120);
    const second = await this.cdp.evaluate(expression);
    assert(Array.isArray(first) && Array.isArray(second) && isRecord(first[0]) && isRecord(second[0]));
    assert(typeof first[0].time === 'number' && typeof second[0].time === 'number' && second[0].time > first[0].time, 'Original activity animation did not advance');
    return { first, second };
  }
  async settle(): Promise<void> {
    // Identical reduced-motion/static settings; no pixels or elements are masked.
    await this.cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'prefers-color-scheme', value: 'dark' }] });
    await this.cdp.evaluate(`(() => {if(!document.querySelector('#pr-monitor-static-capture')){const s=document.createElement('style');s.id='pr-monitor-static-capture';s.textContent='*,*::before,*::after{animation-duration:0s!important;animation-delay:0s!important;transition-duration:0s!important;caret-color:transparent!important}';document.head.append(s);}return new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))));})()`);
    await pause(220);
  }
  async box(expression = this.root): Promise<Box> {
    const result = await this.cdp.evaluate(`(() => {const e=${expression};if(!e)throw new Error('Visual target missing');const r=e.getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height};})()`);
    assert(isRecord(result) && ['x', 'y', 'width', 'height'].every((key) => typeof result[key] === 'number'));
    return result as unknown as Box;
  }
  async point(expression: string, type: 'click' | 'hover'): Promise<void> {
    await this.cdp.waitFor(`Boolean(${expression})`, 'visual interaction target');
    await this.cdp.evaluate(`(${expression}).scrollIntoView({block:'nearest',inline:'nearest'})`);
    const box = await this.box(expression);
    assert(box.width > 0 && box.height > 0, 'Visual control is not displayed');
    const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    assert.equal(await this.cdp.evaluate(`(()=>{const e=${expression},hit=document.elementFromPoint(${point.x},${point.y});return hit===e||e.contains(hit);})()`), true, 'Visual interaction is occluded/outside the pane');
    await this.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
    if (type === 'click') for (const event of ['mousePressed', 'mouseReleased']) await this.cdp.send('Input.dispatchMouseEvent', { type: event, ...point, button: 'left', clickCount: 1 });
  }
  async click(expression: string): Promise<void> { await this.point(expression, 'click'); await this.settle(); }
  async key(key: string): Promise<void> {
    const code = key.length === 1 ? `Key${key.toUpperCase()}` : key;
    for (const type of ['keyDown', 'keyUp']) await this.cdp.send('Input.dispatchKeyEvent', { type, key, code, ...(key.length === 1 && type === 'keyDown' ? { text: key } : {}) });
    await this.settle();
  }
  async neutralPointer(): Promise<void> {
    const box = await this.box(this.element('.corner'));
    await this.cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x + 4, y: box.y + 4 });
    await pause(250);
  }
  async choose(label: 'Grouping' | 'Ordering', choice: string): Promise<void> {
    if (!await this.cdp.evaluate(`Boolean(document.querySelector('.display-pop'))`)) await this.click(this.button('Display'));
    const row = `Array.from(document.querySelectorAll('.display-row')).find(e=>e.querySelector('[data-slot="label"],label')?.textContent?.trim()===${JSON.stringify(label)})?.querySelector('button')`;
    await this.click(row);
    const menu = `document.querySelector('[role="menu"][aria-label="${label}"]')`;
    await this.cdp.waitFor(menu, label + ' choice menu');
    await this.click(`Array.from(${menu}.querySelectorAll('[role^="menuitem"]')).find(e=>e.textContent?.trim()===${JSON.stringify(choice)})`);
    await this.cdp.waitFor(`(${row})?.textContent?.trim()===${JSON.stringify(choice)}`, 'applied ' + choice);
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
    assert(isRecord(result) && isRecord(result.boxes) && Array.isArray(result.groups) && Array.isArray(result.selected) && isRecord(result.style) && isRecord(result.scroll));
    return result as unknown as Geometry;
  }
  async screenshot(): Promise<Buffer> {
    const rect = await this.box();
    const clip = { x: rect.x, y: rect.y, width: Math.round(rect.width), height: Math.round(rect.height), scale: 1 };
    assert(clip.x >= 0 && clip.y >= 0 && clip.width > 0 && clip.height > 0, 'Board must be visible in its pane');
    const result = await this.cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false, clip });
    assert(isRecord(result) && typeof result.data === 'string');
    return Buffer.from(result.data, 'base64');
  }
}

export function compareGeometry(left: Geometry, right: Geometry): string[] {
  const errors: string[] = [];
  for (const key of ['groups', 'selected', 'style'] as const) if (JSON.stringify(left[key]) !== JSON.stringify(right[key])) errors.push(key + ' differs');
  for (const [selector, boxes] of Object.entries(left.boxes)) {
    const actual = right.boxes[selector] ?? [];
    if (actual.length !== boxes.length) { errors.push(`${selector}: ${boxes.length} original / ${actual.length} embedded visible elements`); continue; }
    for (let i = 0; i < boxes.length; i++) for (const axis of ['x', 'y', 'width', 'height'] as const) if (Math.abs(boxes[i]![axis] - actual[i]![axis]) > 1) errors.push(`${selector}[${i}].${axis}: ${boxes[i]![axis]} / ${actual[i]![axis]}`);
  }
  return errors;
}
export function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null && !Array.isArray(value); }
