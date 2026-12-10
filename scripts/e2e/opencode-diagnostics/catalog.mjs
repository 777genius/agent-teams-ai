import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { processes } from './platform.mjs';

export async function readPendingArtifact(file) {
  try {
    return await readFile(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return '';
    throw error;
  }
}

export const catalogScenarios = [
  'delayed8s',
  'directory-error',
  'models-four-errors',
  'partial-success',
  'catalog-retry',
  'connected-summary',
  'catalog-timeout',
];
const sources = ['opencode', 'anthropic', 'google', 'openrouter'];
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The ready fixture has three external connections; OpenCode itself is not counted. */
export async function hasReadyCatalogConnection(evaluate) {
  const view = await evaluate(`(() => {
    const page = document.querySelector('[data-testid="provider-settings-page"]');
    const count = page?.querySelector('[data-testid="dashboard-opencode-provider-count"]');
    if (!page?.getClientRects().length || !count?.getClientRects().length) return null;
    return {
      text: count.textContent?.trim() ?? '',
      pending: Boolean(count.querySelector('[role="status"]')),
    };
  })()`);
  if (view?.pending !== false || typeof view.text !== 'string') return false;
  // The current component adds a status child while checking and a second
  // separator before unknown/stale evidence. Neither is a settled count.
  const match = view.text.match(/^OpenCode\s*·\s*[^0-9·]*([0-9]+)[^0-9·]*$/u);
  return match?.[1] === String(sources.filter((source) => source !== 'opencode').length);
}

// Fixture records are append ordered. A response belongs only to the latest start of
// its PID (Windows can reuse PIDs), and only to that start's operation/source.
function catalogFixtureRequests(calls) {
  const requests = [];
  const latest = new Map();
  for (const [index, event] of calls.entries()) {
    if (event.event === 'start') {
      const args = event.args ?? [];
      const scoped = (flag, value) => args[args.indexOf(flag) + 1] === value && args.includes(flag);
      const operation =
        args[0] === 'runtime' &&
        args[1] === 'status' &&
        args.includes('--summary') &&
        scoped('--provider', 'opencode')
          ? 'status'
          : args[0] === 'runtime' &&
              args[1] === 'providers' &&
              scoped('--runtime', 'opencode') &&
              ['directory', 'models'].includes(args[2])
            ? args[2]
            : null;
      const request = {
        start: event,
        index,
        operation,
        source: operation === 'models' ? args[args.indexOf('--provider') + 1] : null,
      };
      latest.set(event.pid, request);
      if (operation) requests.push(request);
    } else if (event.event === 'response') {
      const request = latest.get(event.pid);
      if (
        request?.operation &&
        request.operation === event.operation &&
        event.scenario === request.start.scenario &&
        event.at >= request.start.at &&
        (event.operation !== 'models' || event.source === request.source)
      )
        request.response = { ...event, index };
    }
  }
  return requests;
}

export function catalogRefreshEvidence(calls, { requireSummary = false } = {}) {
  const requests = catalogFixtureRequests(calls);
  const summary = requests.filter((r) => r.operation === 'status').at(-1);
  if (requireSummary && (!summary?.response || summary.response.failed)) return null;
  const directory = requests
    .filter(
      (r) =>
        r.operation === 'directory' &&
        // Connected-only probes are count evidence, not model catalog pages.
        (!r.start.args.includes('--filter') ||
          r.start.args[r.start.args.indexOf('--filter') + 1] === 'all') &&
        (!requireSummary || (r.index > summary.response.index && r.start.at >= summary.response.at))
    )
    .at(-1);
  if (
    !directory?.response ||
    directory.response.failed ||
    !directory.start.args.includes('--summary')
  )
    return null;
  const expectedSources = calls.some((call) => call.scenario === 'connected-summary')
    ? [...sources, 'fixture-connected']
    : sources;
  const models = expectedSources.map((source) =>
    requests
      .filter(
        (r) =>
          r.operation === 'models' &&
          r.source === source &&
          r.index > directory.response.index &&
          r.start.at >= directory.response.at
      )
      .at(-1)
  );
  if (
    models.some(
      (r) =>
        !r?.response || r.response.failed || r.response.response?.models?.catalogState !== 'fresh'
    )
  )
    return null;
  if (requests.some((r) => !r.response)) return null;
  return { summary, directory, models };
}

export async function waitForReadyCatalog({ root, started, evaluate, send }) {
  for (let attempt = 0; attempt < 240; attempt++) {
    const calls = (await readPendingArtifact(path.join(root, 'calls.ndjson')))
      .trim()
      .split('\n')
      .filter(Boolean)
      .map(JSON.parse)
      .filter((c) => c.scenario === 'ready' && c.at >= started);
    const requests = catalogFixtureRequests(calls);
    // Drain the superseded work, which need not itself form a fresh generation.
    // Two overlapping directories may straddle the first source's model request.
    const drained =
      requests.some((r) => r.operation === 'directory' && r.response) &&
      sources.every((source) =>
        requests.some((r) => r.operation === 'models' && r.source === source && r.response)
      ) &&
      requests.every((r) => r.response);
    if (drained) {
      await writeFile(
        path.join(root, 'ready-catalog-subprocess.json'),
        JSON.stringify(calls, null, 2)
      );
      // A superseded overlapping generation may have painted a stale warning.
      // Recover through the real UI only after its requests drain, keeping the
      // scenario fixed until this new summary and catalog have both completed.
      await verifyCatalog({ root, scenario: 'ready', evaluate, send, requireSummary: true });
      return;
    }
    await pause(500);
  }
  assert.fail('Ready scenario catalog requests did not settle before the next fixture scenario');
}

export async function clickControl(evaluate, send, expression, preparePoint) {
  const readPoint = () => evaluate(`(() => { const b = ${expression}; if (!b || b.disabled) return null;
      b.scrollIntoView({block:'center'}); const r=b.getBoundingClientRect();
      return {x:r.x+r.width/2,y:r.y+r.height/2}; })()`);
  const point = await (preparePoint ? preparePoint(readPoint) : readPoint());
  assert(point, 'Required desktop control unavailable');
  for (const type of ['mousePressed', 'mouseReleased'])
    await send('Input.dispatchMouseEvent', { type, button: 'left', clickCount: 1, ...point });
}

/**
 * Follow the real Dashboard -> Settings -> Providers route before using the
 * existing provider controls. Idempotent for subsequent fixture scenarios.
 */
export async function enterProviderSettings(evaluate, send) {
  const page = `document.querySelector('[data-testid="provider-settings-page"]')`;
  const dashboardButton = `document.querySelector('[data-testid="dashboard-manage-providers"]')`;
  let clicked = false;
  // First app launch includes native service startup before React mounts.
  for (let attempt = 0; attempt < 480; attempt++) {
    if (await evaluate(`Boolean(${page}?.getClientRects().length)`)) return;
    // A CSS-visible button can still sit under the boot splash, so a mouse
    // event would hit the splash and silently lose the one allowed click.
    const buttonReady = await evaluate(`(() => {
      const button = ${dashboardButton};
      if (document.getElementById('splash') || !button?.isConnected || button.disabled) return false;
      // Hit-testing an off-screen element always fails; scroll before checking
      // which element actually owns the prospective native mouse event.
      button.scrollIntoView({ block: 'center', inline: 'nearest' });
      const rect = button.getBoundingClientRect();
      if (!rect.width || !rect.height) return false;
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      return hit === button || button.contains(hit);
    })()`);
    if (!clicked && buttonReady) {
      assert(
        !(await evaluate(`Boolean(document.querySelector('[data-testid="runtime-manage-opencode"]')?.getClientRects().length)`)),
        'Dashboard still mounts the full provider management UI'
      );
      await clickControl(evaluate, send, dashboardButton);
      clicked = true;
    }
    await pause(250);
  }
  const diagnostic = await evaluate(`(async () => ({
    splash: Boolean(document.getElementById('splash')),
    text: document.body.innerText.slice(0, 450),
    dashboardAction: Boolean(${dashboardButton}),
    settingsPage: Boolean(${page}),
    startup: await window.electronAPI?.startup?.getStatus?.()
  }))()`);
  assert.fail(`Providers page did not become visible: ${JSON.stringify(diagnostic).slice(0, 1500)}`);
}

export function correlateReport(copied, logs) {
  const ids = [
    ...new Set([...copied.matchAll(/reportId[:=]\s*(oc-[a-f0-9]{32})/g)].map((m) => m[1])),
  ];
  assert(ids.length, 'No main report IDs in clipboard');
  for (const id of ids) assert(logs.includes(id), `Persistent main log missing ${id}`);
  return ids;
}

export async function verifyCatalog({
  root,
  scenario,
  evaluate,
  send,
  requireSummary = scenario === 'delayed8s',
}) {
  const save = (name, value) => writeFile(path.join(root, `${scenario}-${name}`), value);
  const screenshot = async (name) => {
    const shot = await send('Page.captureScreenshot');
    await save(`${name}.png`, Buffer.from(shot.data, 'base64'));
  };
  const click = (expression) => clickControl(evaluate, send, expression);
  const alert = `document.querySelector('[data-testid="opencode-catalog-error"]')`;
  const started = Date.now();
  try {
    // Existing dashboard action. No replacement APIs, synthetic responses or clipboard shims.
    await click(`[...document.querySelectorAll('button')].find(b =>
      /re-?check.*opencode|opencode.*re-?check/i.test(b.getAttribute('title') || ''))`);
    const previousClipboard = await evaluate('navigator.clipboard.readText()');
    const requiredModelFailures =
      scenario === 'models-four-errors'
        ? sources
        : scenario === 'partial-success'
          ? sources.filter((source) => source !== 'opencode')
          : [];
    const expectedFailures =
      requiredModelFailures.length || (['directory-error', 'catalog-timeout'].includes(scenario) ? 1 : 0);
    let calls = [];
    let text = '';
    let copied = '';
    let loadingCaptured = false;
    let completedCatalog;
    let beforeFilteredCount = null;
    let filteredBeforeSecondPage = null;
    const maxAttempts = scenario === 'catalog-timeout' ? 660 : 240;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      await pause(500);
      calls = (await readPendingArtifact(path.join(root, 'calls.ndjson')))
        .trim()
        .split('\n')
        .filter(Boolean)
        .map(JSON.parse)
        .filter((c) => c.scenario === scenario && c.at >= started);
      completedCatalog = catalogRefreshEvidence(calls, {
        requireSummary,
      });
      if (scenario === 'connected-summary' && !filteredBeforeSecondPage) {
        const reads = catalogFixtureRequests(calls).filter((r) => r.operation === 'directory');
        const first = reads.find((r) => r.response?.response.directory?.filter === 'all' &&
          r.response.response.directory.nextCursor === '100');
        const connected = reads.find((r) => r.response?.response.directory?.filter === 'connected' &&
          r.start.args.includes('--summary'));
        const second = reads.find((r) => r.start.args.includes('--cursor') &&
          r.start.args[r.start.args.indexOf('--cursor') + 1] === '100');
        const label = await evaluate(
          `document.querySelector('[data-testid="dashboard-opencode-provider-count"]')?.textContent || ''`
        );
        // Read-only DOM observation on opposite sides of a held filtered response.
        if (first?.response && !connected?.response && !second?.response &&
            !/^\D*4\D*$/.test(label.trim())) {
          beforeFilteredCount = { label, at: Date.now(), firstPageAt: first.response.at };
        }
        if (beforeFilteredCount && connected?.response && !second?.response &&
            /^\D*4\D*$/.test(label.trim())) {
          filteredBeforeSecondPage = {
            before: beforeFilteredCount, after: { label, at: Date.now() },
            connectedResponseAt: connected.response.at,
          };
        }
      }
      text = await evaluate('document.body.innerText');
      const visible = await evaluate(`${alert}?.innerText || ''`);
      if (scenario === 'delayed8s' && Date.now() - started < 7000) {
        assert(!visible, 'Delayed successful summary displayed an error before completion');
        if (!loadingCaptured && calls.some((c) => c.args?.[2] === 'directory')) {
          await screenshot('loading');
          loadingCaptured = true;
        }
      }
      if (expectedFailures && visible) {
        await click(`${alert}.querySelector('button')`);
        await pause(150);
        copied = await evaluate('navigator.clipboard.readText()');
        const ids = [...copied.matchAll(/origin=main reportId=(oc-[a-f0-9]{32})/g)];
        // Clipboard and subprocess audit are emitted independently. Do not stop
        // just because the fourth report is visible before its audit row is read.
        if (
          ids.length === expectedFailures &&
          copied !== previousClipboard &&
          requiredModelFailures.every((source) =>
            calls.some((c) => c.event === 'response' && c.source === source && c.failed)
          )
        ) break;
      } else if (
        !expectedFailures &&
        !visible &&
        completedCatalog &&
        (scenario !== 'delayed8s' ||
          completedCatalog.summary.response.at - completedCatalog.summary.start.at >= 7900) &&
        /fixture-model|Fixture .* model/.test(text)
      )
        break;
    }
    if (scenario === 'connected-summary') {
      // This is a *real Electron -> preload -> IPC -> CLI subprocess* proof.
      // >100 available-only rows force the active QuickConnect hook to probe
      // --summary --filter connected; model catalog still walks all pages.
      let proof = null;
      for (let attempt = 0; attempt < 80; attempt++) {
        const recorded = (await readPendingArtifact(path.join(root, 'calls.ndjson')))
          .trim().split('\n').filter(Boolean).map(JSON.parse)
          .filter((event) => event.scenario === scenario && event.at >= started);
        const records = catalogFixtureRequests(recorded);
        const directoryReads = records.filter((record) => record.operation === 'directory');
        // Anchor both pages to the refresh that actually qualified all model reads.
        // An unrelated later background refresh must not replace that evidence.
        const allSecond = completedCatalog?.directory;
        const allFirst = directoryReads.filter((record) =>
          record.response?.response.directory?.filter === 'all' &&
          record.response.response.directory.nextCursor === '100' &&
          record.response.index < (allSecond?.index ?? -1)).at(-1);
        const connected = directoryReads.filter((record) =>
          record.start.args.includes('--summary') &&
          record.start.args.includes('--filter') &&
          record.start.args[record.start.args.indexOf('--filter') + 1] === 'connected' &&
          record.response?.response.directory?.filter === 'connected' &&
          record.response.index > (allFirst?.response?.index ?? -1)).at(-1);
        const renderedCount = await evaluate(
          `document.querySelector('[data-testid="dashboard-opencode-provider-count"]')?.textContent || ''`
        );
        // Only one numeric token, independent of the translated count label.
        if (allFirst && allSecond &&
          allSecond.response.response.directory.cursor === '100' &&
          allSecond.response.response.directory.nextCursor === null &&
          connected && /^\D*4\D*$/.test(renderedCount.trim())) {
          proof = { allFirst, allSecond, connected, renderedCount };
          break;
        }
        await pause(250);
      }
      assert(proof, 'Filtered connected-summary subprocess and live header were not observed');
      assert(filteredBeforeSecondPage, 'Connected summary did not update the UI before page two completed');
      assert(filteredBeforeSecondPage.after.at >= proof.connected.response.at);
      assert(filteredBeforeSecondPage.after.at < proof.allSecond.response.at);
      proof.filteredBeforeSecondPage = filteredBeforeSecondPage;
      assert.equal(proof.allFirst.response.response.directory.totalCount, 105);
      assert.equal(proof.allFirst.response.response.directory.returnedCount, 100);
      assert.equal(proof.allFirst.response.response.directory.entries.filter(
        (entry) => entry.state === 'connected').length, 0);
      assert.equal(proof.allSecond.response.response.directory.returnedCount, 5);
      assert.equal(proof.allSecond.response.response.directory.entries.filter(
        (entry) => entry.state === 'connected').length, 5);
      assert.equal(proof.connected.response.response.directory.totalCount, 5);
      assert.equal(proof.connected.response.response.directory.returnedCount, 5);
      assert.equal(proof.connected.response.response.directory.nextCursor, null);
      assert(proof.connected.response.response.directory.entries.every(
        (entry) => entry.state === 'connected'
      ));
      await save('connected-count-proof.json', JSON.stringify(proof, null, 2));
    }
    await save('ui.txt', text);
    await save('subprocess.json', JSON.stringify(calls, null, 2));
    const directoryStart = calls.find((c) => c.event === 'start' && c.args[2] === 'directory');
    assert(
      directoryStart?.args.includes('--summary'),
      'Dashboard did not request a real summary subprocess'
    );
    if (scenario === 'delayed8s') {
      assert(
        completedCatalog?.summary,
        'No completed provider summary and subsequent catalog refresh'
      );
      assert(
        completedCatalog.summary.response.at - completedCatalog.summary.start.at >= 7900,
        '8s status summary delay not observed'
      );
    }
    if (expectedFailures)
      assert.notEqual(copied, previousClipboard, 'Copy retained previous scenario report');
    const logs = await readPendingArtifact(path.join(root, 'user-data/logs/app-errors.ndjson'));
    assert(!logs.includes('DO_NOT_COPY_THIS_SECRET'));
    if (expectedFailures) {
      const ids = [...copied.matchAll(/origin=main reportId=(oc-[a-f0-9]{32})/g)].map((m) => m[1]);
      assert.equal(
        new Set(ids).size,
        expectedFailures,
        'Missing distinct main report IDs in actual clipboard'
      );
      correlateReport(copied, logs);
      if (scenario === 'models-four-errors' || scenario === 'partial-success') {
        for (const source of requiredModelFailures) {
          assert(copied.includes(`provider_models source=${source}`));
          assert(calls.some((c) => c.event === 'response' && c.source === source && c.failed));
        }
      } else assert(copied.includes('provider_directory source=null'));
      if (scenario === 'catalog-timeout') {
        assert.match(copied, /timedOut: true/);
        assert.match(copied, /timeoutMs: 300000/);
        assert(Date.now() - directoryStart.at >= 299000);
        assert(!calls.some((c) => c.event === 'response' && c.pid === directoryStart.pid));
        const snapshot = processes();
        await save('timeout-processes.json', JSON.stringify(snapshot, null, 2));
        assert(
          !snapshot.some((p) => p.pid === directoryStart.pid),
          'Timed-out fixture subprocess is still present'
        );
      }
      assert.match(copied, /stage: runtime_command/);
      assert.match(copied, /Command: runtime providers (directory|models)/);
      assert.match(copied, /timeoutMs: 300000/);
      assert(!copied.includes('DO_NOT_COPY_THIS_SECRET'));
      await save('clipboard.txt', copied);
      await save(
        'main-log.ndjson',
        logs
          .split('\n')
          .filter((line) => ids.some((id) => line.includes(id)))
          .join('\n')
      );
    } else {
      assert(completedCatalog, 'No completed fresh catalog refresh');
      assert.equal(await evaluate(`${alert}?.innerText || ''`), '', 'Stale catalog error retained');
      assert.equal(
        new Set(
          calls
            .filter((c) => c.event === 'response' && c.operation === 'models' && !c.failed)
            .map((c) => c.source)
        ).size,
        scenario === 'connected-summary' ? 5 : 4
      );
    }
    if (scenario === 'partial-success' || !expectedFailures)
      assert.match(
        text,
        /fixture-model|Fixture .* model/,
        'Successful models missing from real dashboard'
      );
    await screenshot('dashboard');
    if (expectedFailures) {
      await click(`${alert}?.querySelector('button[aria-expanded="false"]')`);
      let expanded = false;
      for (let attempt = 0; attempt < 20 && !expanded; attempt++) {
        expanded = await evaluate(`(() => {
        const trigger = ${alert}?.querySelector('button[aria-expanded="true"]');
        const content = trigger && document.getElementById(trigger.getAttribute('aria-controls'));
        if (!content || !content.getClientRects().length || !content.innerText.trim()) return false;
        for (let element = content; element; element = element.parentElement) {
          const style = getComputedStyle(element);
          if (style.visibility !== 'visible' || Number(style.opacity) === 0) return false;
        }
        return true;
        })()`);
        if (!expanded) await pause(50);
      }
      assert.equal(expanded, true, 'Diagnostic details are missing, collapsed, or empty');
      await screenshot('details');
    }

    // Independent normal preload IPC probe, explicitly a separate attempt from the UI.
    // Record its own IDs and correlate those to main logs, never substitute it into UI state.
    const inputs = expectedFailures > 1 ? sources : [null];
    const ipc = [];
    for (const source of inputs) {
      const input = source
        ? { runtimeId: 'opencode', providerId: source, projectPath: null, refresh: true }
        : {
            runtimeId: 'opencode',
            projectPath: null,
            summary: true,
            filter: 'all',
            limit: 100,
            refresh: true,
          };
      await evaluate(`window.__catalogProbe = {done:false};
        window.electronAPI.runtimeProviderManagement.${source ? 'loadModels' : 'loadProviderDirectory'}(${JSON.stringify(input)})
        .then(value => window.__catalogProbe = {done:true,value}, error => window.__catalogProbe = {done:true,error:String(error)}); void 0`);
      let result;
      for (let i = 0; i < maxAttempts; i++) {
        result = await evaluate('window.__catalogProbe');
        if (result.done) break;
        await pause(500);
      }
      assert(result?.done && !result.error, 'Normal preload IPC probe failed');
      assert.equal(result.value.schemaVersion, 1);
      const id = result.value.error?.diagnostics?.reportId;
      const shouldFail = source
        ? scenario === 'models-four-errors' ||
          (scenario === 'partial-success' && source !== 'opencode')
        : ['directory-error', 'catalog-timeout'].includes(scenario);
      assert.equal(Boolean(id), shouldFail, 'IPC error outcome differs from fixture scenario');
      if (scenario === 'catalog-timeout')
        assert.equal(result.value.error.diagnostics.timedOut, true);
      if (id)
        assert(
          (await readPendingArtifact(path.join(root, 'user-data/logs/app-errors.ndjson'))).includes(
            id
          )
        );
      ipc.push({ input, ...result });
    }
    await save('ipc.json', JSON.stringify(ipc, null, 2));
    console.log(JSON.stringify({ passed: true, scenario, root }));
  } catch (error) {
    try {
      await screenshot('failure');
    } catch {
      /* Preserve original failure. */
    }
    throw error;
  }
}
