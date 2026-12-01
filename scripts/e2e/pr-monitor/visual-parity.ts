import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { connectFixtureCdp, type FixtureCdp } from './cdp.ts';
import { compareGeometry, freezeVisualEnvironment, isRecord, VisualBoard } from './visual-driver.ts';
import { ORIGINAL_PIN, type OriginalFixture, type OriginalServer, writeOriginalReceipt } from './visual-original.ts';
import { compareScreenshots } from './visual-pixels.ts';

interface CaseResult { name: string; passed: boolean; original: string; embedded: string; diff: string; geometryErrors: string[]; pixels: Record<string, number>; snapshotSha256: string }

/** Actual pairs from two independent windows; no generated expected image or pixel masks. */
export async function qualifyVisualParity(input: {
  embedded: FixtureCdp; cdpPort: string; fixture: OriginalFixture; server: OriginalServer; output: string;
}): Promise<string[]> {
  const { fixture, server } = input;
  const output = path.join(input.output, 'visual');
  await mkdir(output, { recursive: true });
  await writeOriginalReceipt(output, fixture);
  const list: unknown = await (await fetch(`http://127.0.0.1:${input.cdpPort}/json/list`)).json();
  assert(Array.isArray(list));
  const target: unknown = list.find((entry: unknown) => isRecord(entry) && entry.type === 'page' && entry.url === server.url);
  assert(isRecord(target) && typeof target.webSocketDebuggerUrl === 'string', 'Independent original demo window missing');
  const originalCdp = await connectFixtureCdp(target.webSocketDebuggerUrl);
  const embedded = new VisualBoard(input.embedded, 'document.querySelector(".inflight-board")');
  const original = new VisualBoard(originalCdp, 'document.querySelector("#root")');
  const boards = [original, embedded];
  const results: CaseResult[] = [];
  const exceptions: unknown[] = [];
  let snapshot = fixture.demo;
  let failure: unknown;
  const both = async (action: (board: VisualBoard) => Promise<void>) => { for (const board of boards) await action(board); };
  const capture = async (name: string) => {
    await both((board) => board.settle());
    assert.equal(await input.embedded.evaluate(`(()=>{const root=document.querySelector('.inflight-board');return Array.from(document.querySelectorAll('.display-pop,[data-slot="dropdown-popover"],[role="tooltip"]')).filter(e=>{const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&!root.contains(e);}).length;})()`), 0, 'An original overlay escaped the scoped embedded root');
    const [a, b] = await Promise.all(boards.map((board) => board.screenshot()));
    const [left, right] = await Promise.all(boards.map((board) => board.geometry()));
    assert(a && b && left && right);
    const { diff, ...pixels } = compareScreenshots(a, b);
    const geometryErrors = compareGeometry(left, right);
    const originalName = name + '-original.png'; const embeddedName = name + '-embedded.png'; const diffName = name + '-diff.png';
    const result = { name, passed: pixels.changedFraction <= 0.005 && geometryErrors.length === 0, original: originalName, embedded: embeddedName, diff: diffName, geometryErrors, pixels, snapshotSha256: createHash('sha256').update(JSON.stringify(snapshot)).digest('hex') };
    results.push(result);
    await Promise.all([writeFile(path.join(output, originalName), a), writeFile(path.join(output, embeddedName), b), writeFile(path.join(output, diffName), diff), writeFile(path.join(output, name + '-geometry.json'), JSON.stringify({ originalGeometry: left, embeddedGeometry: right, ...result }, null, 2))]);
    process.stdout.write(`[PR Monitor E10] ${name}: ${(pixels.changedFraction * 100).toFixed(3)}% differing pixels; ${geometryErrors.length} geometry differences\n`);
  };
  const matchViewport = async (reload = true) => {
    const rect = await embedded.box();
    await originalCdp.send('Emulation.setDeviceMetricsOverride', { width: Math.round(rect.width), height: Math.round(rect.height), deviceScaleFactor: 1, mobile: false });
    if (reload) await originalCdp.send('Page.reload', { ignoreCache: true });
    await original.ready();
  };
  const shipped = (board: VisualBoard) => `Array.from(${board.root}.querySelectorAll('.section-head')).find(e=>e.querySelector('.section-name')?.textContent?.trim()==='Shipped')`;
  try {
    originalCdp.on('Runtime.exceptionThrown', (event) => exceptions.push(event));
    await originalCdp.send('Runtime.enable'); await originalCdp.send('Page.enable');
    await freezeVisualEnvironment(originalCdp, fixture.clock);
    await embedded.ready(); await matchViewport();
    const fonts = [];
    for (const board of boards) { const witness = await board.fontWitness(); assert.equal(witness.sha256, ORIGINAL_PIN.fontSha256, 'Renderer used a different Allo asset'); fonts.push(witness); }
    await writeFile(path.join(output, 'fonts.json'), JSON.stringify({ original: fonts[0], embedded: fonts[1] }, null, 2));
    await writeFile(path.join(output, 'browser.json'), JSON.stringify(await input.embedded.send('Browser.getVersion'), null, 2));
    const animations = [];
    for (const board of boards) animations.push(await board.animationWitness());
    await writeFile(path.join(output, 'animations.json'), JSON.stringify({ original: animations[0], embedded: animations[1], realTimeAdvance: true }, null, 2));
    await both((board) => board.neutralPointer());
    await capture('01-stage-merge-default');

    // Same explicit stale-source variant, independently rendered by each source tree.
    assert(isRecord(fixture.demo.sources));
    snapshot = { ...fixture.demo, sources: { ...fixture.demo.sources, githubAt: new Date(fixture.clock - 30 * 60_000).toISOString(), localAt: new Date(fixture.clock - 30 * 60_000).toISOString() } };
    server.setSnapshot(snapshot);
    await input.embedded.evaluate(`window.dispatchEvent(new CustomEvent('pr-monitor-visual-snapshot',{detail:${JSON.stringify(snapshot)}}))`);
    await originalCdp.send('Page.reload', { ignoreCache: true });
    await both(async (board) => { await board.ready(); await board.cdp.waitFor(`${board.element('.board')}?.classList.contains('stale')`, 'stale source dimming'); });
    await capture('02-stale-source');
    snapshot = fixture.demo; server.setSnapshot(snapshot);
    await input.embedded.evaluate(`window.dispatchEvent(new CustomEvent('pr-monitor-visual-snapshot',{detail:${JSON.stringify(snapshot)}}))`);
    await originalCdp.send('Page.reload', { ignoreCache: true }); await original.ready();

    for (const [name, selector] of [['03-needs-hover', '.tb-needs'], ['04-landed-registry-hover', '.tb-landed'], ['05-time-split-hover', '.tb-split']]) {
      assert(name && selector);
      await both(async (board) => { await board.point(board.element(selector), 'hover'); await board.cdp.waitFor('document.querySelector("[role=tooltip]")', name); });
      await capture(name); await both((board) => board.neutralPointer());
    }
    await both((board) => board.click(board.button('Display'))); await capture('06-display-popover');
    await both((board) => board.choose('Grouping', 'Conversation')); await capture('07-conversation-group');
    await both((board) => board.choose('Grouping', 'No grouping')); await capture('08-no-grouping');
    for (const [name, order] of [['09-activity-order', 'Last activity'], ['10-created-order', 'Created'], ['11-number-order', 'PR number']]) {
      assert(name && order); await both((board) => board.choose('Ordering', order)); await capture(name);
    }
    await both(async (board) => { await board.choose('Grouping', 'Stage'); await board.choose('Ordering', 'Merge status'); });
    await both((board) => board.click(shipped(board))); await capture('12-shipped-history');
    await both((board) => board.click(shipped(board)));

    assert(Array.isArray(fixture.demo.prs));
    const pr: unknown = fixture.demo.prs.find((entry: unknown) => isRecord(entry) && entry.state === 'open' && Array.isArray(entry.sessionIds) && entry.sessionIds.length && Array.isArray(entry.spans) && entry.spans.some((span: unknown) => isRecord(span) && Array.isArray(span.lanes) && span.lanes.length));
    assert(isRecord(pr) && typeof pr.number === 'number', 'Pinned demo has no agent/run detail case');
    await both((board) => board.click(board.element(`[data-pr="${pr.number}"] .gutter .title`)));
    await both((board) => board.cdp.waitFor(board.element('.panel .convo'), 'original agent conversation detail'));
    await capture('13-agent-detail');
    await both((board) => board.click(board.element('.panel button.path-item')));
    await both((board) => board.cdp.waitFor(board.element('[aria-label="Run graph"] .node'), 'run DAG nodes'));
    await capture('14-run-dag');
    await both(async (board) => { await board.point(board.element('.sheet .node:not(.inert)'), 'hover'); await board.cdp.waitFor('document.querySelector("[role=tooltip]")', 'run node detail tooltip'); });
    await capture('15-run-node-hover');
    await both((board) => board.neutralPointer());
    await both((board) => board.key('Escape'));
    await both((board) => board.cdp.waitFor(`!${board.element('.sheet')}`, 'Escape closes run graph'));
    await both((board) => board.click(board.element('.panel [aria-label="Close"]')));
    await both((board) => board.click(board.element('.corner')));
    await both((board) => board.key('j')); await capture('16-keyboard-next-row');
    await both((board) => board.key('k')); await capture('17-keyboard-previous-row');
    await both((board) => board.key('Escape'));
    await both((board) => board.click(board.element('[aria-label="Zoom in"]'))); await capture('18-zoom-in');
    await both((board) => board.click(board.element('[aria-label="Zoom out"]')));
    await both(async (board) => { const r = await board.box(board.element('.scroller')); await board.cdp.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: r.x + r.width - 180, y: r.y + 100, deltaX: 0, deltaY: -32, modifiers: 2 }); });
    await capture('19-trackpad-pinch');
    await both((board) => board.click(board.element('.corner')));
    await both((board) => board.key('n')); await capture('20-keyboard-now');

    // The original demo intentionally disables persistence; compare the restored
    // embedded view against the independently driven equivalent original view.
    await both(async (board) => { await board.choose('Grouping', 'Conversation'); await board.choose('Ordering', 'PR number'); });
    const prefs = `Object.fromEntries(Object.entries(localStorage).filter(([key])=>key.startsWith('inflight:view:v1:')))`;
    const saved = await input.embedded.evaluate(prefs);
    assert(isRecord(saved) && Object.keys(saved).length === 1, 'Preference is not scoped to the single fixture project');
    await input.embedded.send('Page.reload', { ignoreCache: true }); await embedded.ready(); await embedded.settle();
    assert.deepEqual(await input.embedded.evaluate(prefs), saved, 'Renderer reload lost scoped board preferences');
    await capture('21-restored-preferences');

    const hostTheme = await input.embedded.evaluate('document.documentElement.className');
    await input.embedded.evaluate(`document.documentElement.classList.remove('dark');document.documentElement.classList.add('light')`);
    await capture('22-light-host-isolation');
    await input.embedded.evaluate(`document.documentElement.className=${JSON.stringify(hostTheme)}`);

    // Stage only the host's existing pane model; actual board interactions remain CDP input.
    const wideWidth = (await embedded.box()).width;
    await input.embedded.evaluate(`(()=>{const s=window.__agentTeamsDevStore.getState(),tab=s.getAllPaneTabs().find(t=>t.type==='pr-monitor'),pane=s.getPaneForTab(tab.id);s.splitPane(pane,tab.id,'right');})()`);
    await input.embedded.waitFor('window.__agentTeamsDevStore.getState().paneLayout.panes.length===2', 'actual host split pane');
    await input.embedded.waitFor(`(()=>{const r=document.querySelector('.inflight-board')?.getBoundingClientRect();return r&&r.width>0&&r.width<${wideWidth * 0.75};})()`, 'board resized into its actual narrow pane');
    await embedded.ready(); await matchViewport(false);
    // A common minimum zoom is reached by real keyboard actions at both widths.
    await both(async (board) => { await board.click(board.element('.corner')); for (let i = 0; i < 16; i++) await board.key('-'); await board.key('n'); });
    await capture('23-narrow-split-pane');
    await both((board) => board.click(board.element(`[data-pr="${pr.number}"] .gutter .title`)));
    await capture('24-narrow-detail');
    for (const board of boards) {
      const panel = await board.box(board.element('.panel')); const pane = await board.box();
      assert(panel.x >= pane.x - 1 && panel.x + panel.width <= pane.x + pane.width + 1, 'Detail escaped the split pane');
    }
    assert.equal(exceptions.length, 0, JSON.stringify(exceptions));
    assert(results.length >= 24, 'Incomplete canonical visual matrix');
  } catch (error) { failure = error; }
  finally {
    await writeFile(path.join(output, 'comparison.json'), JSON.stringify({ threshold: { channelDelta: 16, differingFraction: 0.005, geometryCssPixels: 1 }, masks: [], independentBaseline: true, passed: !failure && results.every((result) => result.passed), cases: results, error: failure instanceof Error ? failure.stack : failure ? String(failure) : undefined }, null, 2));
    await writeFile(path.join(output, 'index.html'), gallery(results));
    await originalCdp.close();
  }
  if (failure) throw failure;
  const failed = results.filter((result) => !result.passed);
  assert.equal(failed.length, 0, `Visual parity failed: ${failed.map((result) => result.name).join(', ')}; inspect visual/index.html and comparison.json`);
  return [`E10: ${results.length} independent original/embedded pairs; exact pinned demo/font, same Electron/DPR/clock; <=0.5% pixel difference and <=1px geometry; no masks`, 'E10: grouping/ordering, stale, summary/registry hovers, agent detail, DAG, keyboard, zoom/pinch, preferences reload, light shell and real split pane'];
}

function gallery(results: CaseResult[]): string {
  const escape = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');
  return `<!doctype html><html lang="en"><meta charset="utf-8"><title>Inflight original / Desktop E10</title><style>body{font:14px system-ui;background:#101013;color:#ededf0;margin:24px}section{margin-bottom:32px}article{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}img{width:100%;border:1px solid #555}a{color:#9aa1ff}.fail{color:#ef5b60}</style><h1>Independent original / Desktop comparison</h1><p>Same data, clock, Allo font, Electron version, DPR and root dimensions. No pixels are masked. Red pixels show channel differences above 16/255; gate allows at most 0.5% and no geometry error above 1 CSS px. Actual metrics are in comparison.json.</p>${results.map((result) => `<section><h2 class="${result.passed ? '' : 'fail'}">${escape(result.name)} · ${result.passed ? 'PASS' : 'FAIL'} · ${(result.pixels.changedFraction! * 100).toFixed(3)}%</h2><article>${[['Original', result.original], ['Embedded', result.embedded], ['Unmasked diff', result.diff]].map(([label, file]) => `<div><h3>${label}</h3><a href="${escape(file!)}"><img src="${escape(file!)}" alt="${escape(result.name)} ${label}"></a></div>`).join('')}</article></section>`).join('')}</html>`;
}
