import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

import { createDesktopUiControls } from '../legacy-agent-host/desktop-ui-controls.ts';
import { isRetryableWindowsHostRead, readWindowsHostMemberGeneration, readWindowsHostRestartGeneration,
  readWindowsHostTeam, retainWindowsCreateFailure, windowsModelStabilityExpression } from './windows-product-host-ui.ts';

test('only transient Host read errors qualify for waiting', () => {
  assert.equal(isRetryableWindowsHostRead(new Error(
    'HostTeamOperationError: Host team operation runtime-unavailable (not-dispatched)')), true);
  assert.equal(isRetryableWindowsHostRead(new Error(
    'HostTeamOperationError: Host runtime state unavailable (not-dispatched)\n    at alive')), true);
  assert.equal(isRetryableWindowsHostRead(new Error('Error: Stale Host product snapshot')), true);
  assert.equal(isRetryableWindowsHostRead(new Error(
    'Error: Stale Host launch read\n    at TeamProductReadOrder.ts:32')), true);
  assert.equal(isRetryableWindowsHostRead(new Error('Stale Host launch read (dispatched)')), false);
  assert.equal(isRetryableWindowsHostRead(new Error('Host read crossed a mutation boundary')), false);
  assert.equal(isRetryableWindowsHostRead(new Error('Team context changed')), false);
  assert.equal(isRetryableWindowsHostRead(new Error('Inconsistent Host product snapshot')), false);
  assert.equal(isRetryableWindowsHostRead(new Error('HostTeamOperationError: Host runtime state unavailable (dispatched)')), false);
  assert.equal(isRetryableWindowsHostRead(new Error('Original provisioning ended before Restart')), false);
});

test('model stability follows the selected grid, not an unrelated provider spinner', () => {
  let now = 0, x = 10, gridBusy = false, visible = true, duplicate = false;
  const model = {
    getClientRects: () => visible ? [{}] : [],
    getAttribute: () => 'claude-sonnet-4-6',
    getBoundingClientRect: () => ({ x, y: 20, width: visible ? 100 : 0, height: visible ? 40 : 0 }),
    closest: () => grid,
  };
  const grid = {
    querySelectorAll: () => [model],
    matches: () => false,
    querySelector: () => gridBusy ? {} : null,
  };
  const document = { querySelectorAll: () => duplicate ? [model, model] : [model], querySelector: () => ({ unrelatedSpinner: true }) };
  const context = { document, window: {}, Date: { now: () => now }, Math };
  const expression = windowsModelStabilityExpression('[data-model-id="claude-sonnet-4-6"]');
  const read = () => runInNewContext(expression, context);
  assert.equal(read(), false);
  now = 300;
  assert.equal(read(), true, 'an unrelated loading indicator cannot block the selected grid');
  duplicate = true;
  assert.equal(read(), false, 'two visible model candidates cannot qualify');
  duplicate = false;
  assert.equal(read(), false, 'ambiguity resets stability');
  now = 600;
  assert.equal(read(), true);
  x++;
  assert.equal(read(), false, 'a geometry change restarts the observation');
  now = 900;
  gridBusy = true;
  assert.equal(read(), false, 'loading inside the selected grid still blocks');
  gridBusy = false;
  visible = false;
  assert.equal(read(), false, 'a hidden or missing target cannot qualify');
  visible = true;
  assert.equal(read(), false);
  now = 1200;
  assert.equal(read(), true);
});

test('model scrolling ignores hidden duplicates and refuses two visible targets', async () => {
  for (const ambiguous of [false, true]) {
    const scroller = { parentElement: null, scrollHeight: 800, clientHeight: 600,
      getBoundingClientRect: () => ({ x: 0, top: 0, bottom: 600, width: 800 }) };
    const card = (visible: boolean) => ({ parentElement: scroller,
      getBoundingClientRect: () => visible
        ? { x: 20, y: 100, top: 100, bottom: 140, width: 100, height: 40 }
        : { x: 0, y: 0, top: 0, bottom: 0, width: 0, height: 0 } });
    const cards = [card(false), card(true), ...(ambiguous ? [card(true)] : [])];
    let sends = 0;
    const ui = createDesktopUiControls({
      async evaluate(expression) {
        const result = runInNewContext(expression, { innerWidth: 800, innerHeight: 600,
          getComputedStyle: () => ({ overflowY: 'auto' }),
          document: { documentElement: scroller, querySelectorAll: () => cards } });
        if (result === null) throw new Error('ambiguous target');
        return result;
      },
      async send() { sends++; },
    }, { assertOwnedRenderer() {}, step() {} });
    const action = ui.scrollTo('[data-model-id="sonnet"]', 'model', undefined, 12, { visibleOnly: true });
    if (ambiguous) await assert.rejects(action, /ambiguous target/);
    else await action;
    assert.equal(sends, 0, 'no input is dispatched for an already visible or ambiguous target');
  }
});

test('native Windows focus observation never enables Chromium focus emulation', async () => {
  const calls: string[] = [];
  const cdp = { send: async (method: string) => { calls.push(method); },
    evaluate: async (expression: string) => expression === 'document.visibilityState' ? 'visible' : true };
  await createDesktopUiControls(cdp, {
    assertOwnedRenderer() {}, step() {}, nativeFocus: true,
  }).observeInput();
  assert.deepEqual(calls, []);
  await createDesktopUiControls(cdp, { assertOwnedRenderer() {}, step() {} }).observeInput();
  assert.deepEqual(calls, ['Emulation.setFocusEmulationEnabled'], 'Existing TEST callers retain their prior mode');
});

const team = { key: 'host-team:owned', name: 'test-opencode-owned' };
const snapshot = () => ({ data: { config: { name: team.name } },
  runtime: { teamName: team.key }, alive: true, aliveTeams: [team.key] });

test('Host generation is an opaque string while a numeric generation is refused', () => {
  assert.equal(readWindowsHostMemberGeneration({ alive: true, runtimeGeneration: 'generation:owned-v1' }),
    'generation:owned-v1');
  for (const runtimeGeneration of [1, '', 'bad\0generation', 'x'.repeat(257), undefined])
    assert.throws(() => readWindowsHostMemberGeneration({ alive: true, runtimeGeneration }));
  assert.throws(() => readWindowsHostMemberGeneration({ alive: false, runtimeGeneration: 'original' }));
});

test('canonical Host reads cannot accept a legacy destination', async () => {
  let called = false;
  await assert.rejects(readWindowsHostTeam({ evaluate: async () => { called = true; return snapshot(); } },
    { ...team, key: team.name }), /Invalid Host team/);
  assert.equal(called, false);
});

test('canonical read refuses a different Team label or runtime handle', async () => {
  const label = snapshot(); label.data.config.name = 'another-team';
  const runtime = snapshot(); runtime.runtime.teamName = 'host-team:foreign';
  for (const value of [label, runtime])
    await assert.rejects(readWindowsHostTeam({ evaluate: async () => value }, team));
});

test('ordinary Team observation uses only public read operations', async () => {
  let expression = '';
  const observed = await readWindowsHostTeam({ evaluate: async source => {
    expression = source; return snapshot();
  } }, team);
  assert.equal(observed.alive, true);
  assert(expression.includes("import('/api/index.ts')"));
  assert(!/\.(?:createTeam|addMember|sendMessage|stop)\(/.test(expression));
});

test('a refused Host read drains already-dispatched siblings before another poll can start', async () => {
  const refusal = new Error('HostTeamOperationError: Host runtime state unavailable (not-dispatched)');
  const pendingSibling = Promise.withResolvers<boolean>();
  const dispatched = Promise.withResolvers<void>();
  let settled = false;
  const api = { teams: {
    getData: async () => snapshot().data,
    getTeamAgentRuntime: async () => { throw refusal; },
    processAlive: () => pendingSibling.promise,
    aliveList: async () => { dispatched.resolve(); return [team.key]; },
  } };
  const observed = readWindowsHostTeam({
    evaluate: async source => await runInNewContext(
      source.replace("const {api}=await import('/api/index.ts');", ''), { api }),
  }, team);
  const rejected = assert.rejects(observed, error => error === refusal).finally(() => { settled = true; });
  await dispatched.promise;
  await new Promise<void>(resolve => setImmediate(resolve));
  try {
    assert.equal(settled, false);
  } finally {
    pendingSibling.resolve(true);
    await rejected;
  }
});

const runtime = (generation: string) => ({ teamName: team.key, runId: 'original-run', members: {
  worker: { alive: true, runtimeGeneration: generation, providerId: 'anthropic',
    runtimeModel: 'claude-sonnet-4-6', cwd: 'C:\\TEST\\original-project' },
} });

test('Restart qualifies a new native generation only for the same run, provider, model and project', () => {
  assert.equal(readWindowsHostRestartGeneration(runtime('generation:1'), runtime('generation:2'), 'worker'),
    'generation:2');
});

test('Restart cannot accept an unchanged generation, retired member or redirected Team/run', () => {
  for (const change of [
    (value: ReturnType<typeof runtime>) => { value.members.worker.runtimeGeneration = 'generation:1'; },
    (value: ReturnType<typeof runtime>) => { value.members.worker.alive = false; },
    (value: ReturnType<typeof runtime>) => { value.teamName = 'host-team:foreign'; },
    (value: ReturnType<typeof runtime>) => { value.runId = 'another-run'; },
    (value: ReturnType<typeof runtime>) => { value.members.worker.providerId = 'opencode'; },
    (value: ReturnType<typeof runtime>) => { value.members.worker.runtimeModel = 'another-model'; },
    (value: ReturnType<typeof runtime>) => { value.members.worker.cwd = 'C:\\TEST\\foreign-project'; },
  ]) {
    const after = runtime('generation:2'); change(after);
    assert.throws(() => readWindowsHostRestartGeneration(runtime('generation:1'), after, 'worker'));
  }
});

const createObservation = () => ({ pageCount: 1, buttonCount: 20, launch: 'checked',
  actions: Object.fromEntries(['create', 'skipPreflight', 'queued', 'creating', 'finishSetup']
    .map(key => [key, { count: key === 'skipPreflight' ? 1 : 0,
      visible: key === 'skipPreflight' ? 1 : 0, disabled: 0 }])),
  alerts: 0, invalid: 0, authorityNotices: 1, spinners: 1,
});

test('failed Create retains only closed button facts and the same error without mutations', async () => {
  const original = new Error('original Create lookup failed'), rows: unknown[] = [];
  let reads = 0, guards = 0, mutations = 0;
  const source = { ...createObservation(), privateText: 'PRIVATE_NOT_FOR_ARTIFACT' };
  const cdp = { evaluate: async (expression: string) => {
    reads++; assert(!/\.click\(|dispatch|writeText|setAttribute|innerHTML|scrollIntoView/.test(expression));
    return source;
  }, send: async () => { mutations++; } };
  await assert.rejects(retainWindowsCreateFailure(cdp, {
    assertOwnedRenderer() { guards++; }, step(value) { rows.push(value); },
  }, original), error => error === original);
  assert.equal(reads, 1); assert.equal(guards, 2); assert.equal(mutations, 0);
  assert.deepEqual(rows, [{ action: 'create-action-unavailable', schemaVersion: 1,
    status: 'observed', ...createObservation(), authority: { role: 'unknown', v: 1, state: 'unknown' } }]);
  assert(!JSON.stringify(rows).includes(source.privateText));
});

test('Create failure retains only closed submit-state facts', async () => {
  const run = async (submit: unknown) => {
    const rows: unknown[] = [];
    await assert.rejects(retainWindowsCreateFailure({ evaluate: async () => ({ ...createObservation(), submit }) },
      { assertOwnedRenderer() {}, step(row) { rows.push(row); } }, new Error('x'), 'create-completion-unavailable'));
    return (rows[0] as { submit?: unknown }).submit;
  };
  assert.deepEqual(await run({ state: 'pending', prepare: 'loading', gates: 'gateway-pending,prepare-loading' }),
    { state: 'pending', prepare: 'loading', gates: 'gateway-pending,prepare-loading' });
  assert.deepEqual(await run({ state: 'C:\\Users\\x', prepare: 'idle', gates: '' }),
    { state: undefined, prepare: 'idle', gates: '' });
  assert.equal((await run({ state: 'ready', prepare: 'ready', gates: 'PRIVATE path' }) as { gates?: string }).gates, undefined);
});

test('malformed or oversized observations stay unknown instead of inventing absent buttons', async () => {
  for (const value of [null, { pageCount: 257 }, { ...createObservation(), buttonCount: 257 },
    { ...createObservation(), launch: ['checked'] }, { ...createObservation(), alerts: 'PRIVATE' },
    { ...createObservation(), actions: { create: { count: 0, visible: 1, disabled: 0 } } }]) {
    const original = new Error('original failure'), rows: unknown[] = [];
    await assert.rejects(retainWindowsCreateFailure({ evaluate: async () => value }, {
      assertOwnedRenderer() {}, step(row) { rows.push(row); },
    }, original), error => error === original);
    assert.deepEqual(rows, [{ action: 'create-action-unavailable', schemaVersion: 1, status: 'unavailable' }]);
  }
});

test('read, owner and evidence failures never replace the original Create error', async () => {
  for (const phase of ['before', 'read', 'after', 'step']) {
    const original = new Error('original failure'), rows: unknown[] = [];
    let guards = 0, reads = 0;
    await assert.rejects(retainWindowsCreateFailure({ evaluate: async () => {
      reads++; if (phase === 'read') throw new Error('PRIVATE'); return createObservation();
    } }, {
      assertOwnedRenderer() { guards++; if (phase === 'before' || phase === 'after' && guards === 2) throw new Error('owner changed'); },
      step(row) { rows.push(row); if (phase === 'step') throw new Error('retention failed'); },
    }, original), error => error === original);
    assert.equal(reads, phase === 'before' ? 0 : 1);
    if (phase !== 'step') assert.deepEqual(rows, [{ action: 'create-action-unavailable', schemaVersion: 1, status: 'unavailable' }]);
  }
});

test('completion failure facts survive sink mutation and preserve the original error', async (t) => {
  const secret = 'PRIVATE_NOT_FOR_STDOUT', output: string[] = [];
  let phase = '';
  t.mock.method(console, 'error', (line: string) => {
    if (phase === 'stdout') throw new Error(secret);
    output.push(line);
  });
  for (phase of ['completion', 'step-throw', 'stdout', 'read', 'before', 'after', 'malformed']) {
    output.length = 0;
    const original = new Error('original completion failure'), rows: unknown[] = [];
    let reads = 0, guards = 0, mutations = 0;
    const source = { ...createObservation(), privateText: secret };
    const cdp = { evaluate: async (expression: string) => {
      reads++; assert(!/\.click\(|dispatch|writeText|setAttribute|innerHTML|scrollIntoView/.test(expression));
      if (phase === 'read') throw new Error(secret);
      return phase === 'malformed' ? { pageCount: 257 } : source;
    }, send: async () => { mutations++; } };
    await assert.rejects(retainWindowsCreateFailure(cdp, {
      assertOwnedRenderer() { guards++; if (phase === 'before' || phase === 'after' && guards === 2) throw new Error(secret); },
      step(value) {
        rows.push({ ...value });
        value.status = secret; value.actions = secret; value.privateText = secret;
        if (phase === 'step-throw') throw new Error(secret);
      },
    }, original, 'create-completion-unavailable'), error => error === original);
    const unavailable = ['read', 'before', 'after', 'malformed'].includes(phase);
    const expected = { action: 'create-completion-unavailable', schemaVersion: 1,
      ...(unavailable ? { status: 'unavailable' } : { status: 'observed', ...createObservation(),
        authority: { role: 'unknown', v: 1, state: 'unknown' } }) };
    assert.deepEqual(rows, [expected]);
    assert.equal(reads, phase === 'before' ? 0 : 1);
    assert.equal(guards, ['read', 'before'].includes(phase) ? 1 : 2);
    assert.equal(mutations, 0);
    assert.deepEqual(output.map((line) => {
      assert(line.startsWith('TEST_WINDOWS_CREATE_FAILURE '));
      return JSON.parse(line.slice('TEST_WINDOWS_CREATE_FAILURE '.length));
    }), phase === 'stdout' ? [] : [expected]);
    assert(!JSON.stringify(output).includes(secret));
  }
});

const markerValue = { v: 1, state: 'observed', providers: [{
  provider: 'anthropic', check: 'failed', loading: false, supported: true, authenticated: true,
  teamLaunch: false, outcome: 'pending', error: 'partial_response', verification: 'unknown',
  refresh: 'idle', modelCheck: 'idle', catalog: null,
}] };

test('Create authority evidence requires a unique notice and canonical own marker data', async (t) => {
  const marker = JSON.stringify(markerValue), secret = 'PRIVATE_NOT_FOR_EVIDENCE', output: string[] = [];
  const unknown = { role: 'unknown', v: 1, state: 'unknown' };
  let accessed = 0;
  t.mock.method(console, 'error', (line: string) => { output.push(line); });
  const valid = { ...createObservation(), authorityRole: 'alert', authorityMarker: marker };
  const accessor = Object.defineProperties(createObservation(), {
    authorityRole: { get() { accessed++; throw new Error(secret); } },
    authorityMarker: { get() { accessed++; throw new Error(secret); } },
  });
  const sources: Record<string, unknown>[] = [valid, accessor,
    Object.setPrototypeOf(createObservation(), { authorityRole: 'alert', authorityMarker: marker }),
    ...[0, 2].map(authorityNotices => ({ ...valid, authorityNotices })),
    ...[undefined, null, 1, secret, ' ' + marker, 'x'.repeat(1537),
      JSON.stringify({ ...markerValue, privateText: secret }),
      { toJSON() { accessed++; throw new Error(secret); } },
    ].map(authorityMarker => ({ ...createObservation(), authorityRole: secret, authorityMarker })),
  ];
  for (const source of sources) {
    const original = new Error('original Create failure'), rows: Record<string, unknown>[] = [];
    let reads = 0, guards = 0;
    await assert.rejects(retainWindowsCreateFailure({ evaluate: async () => { reads++; return source; } }, {
      assertOwnedRenderer() { guards++; }, step(value) { rows.push(value); },
    }, original), error => error === original);
    assert.deepEqual(rows, [{ action: 'create-action-unavailable', schemaVersion: 1,
      status: 'observed', ...createObservation(), authorityNotices: source.authorityNotices,
      authority: source === valid ? { role: 'alert', ...markerValue } : unknown }]);
    assert.equal(reads, 1); assert.equal(guards, 2);
  }
  assert.equal(accessed, 0);
  assert.equal(output.length, sources.length);
  assert(!JSON.stringify(output).includes(secret));
});

test('same Create DOM sample retains facts when optional notice attributes fail', async () => {
  for (const mode of ['single', 'absent', 'multiple', 'role-throw', 'marker-throw']) {
    const original = new Error('original Create failure'), attributes: string[] = [];
    const rows: Record<string, unknown>[] = [];
    const notice = { getAttribute(name: string) {
      attributes.push(name);
      assert(['role', 'data-provider-launch-authority'].includes(name));
      if (mode === 'role-throw' && name === 'role' ||
          mode === 'marker-throw' && name === 'data-provider-launch-authority') throw new Error('PRIVATE');
      return name === 'role' ? 'status' : JSON.stringify(markerValue);
    }, get textContent() { throw new Error('PRIVATE text must not be read'); } };
    const notices = mode === 'absent' ? [] : mode === 'multiple' ? [notice, notice] : [notice];
    const page = { querySelectorAll(selector: string) {
      if (selector === 'button' || selector === '[aria-invalid="true"]' || selector === 'button[data-submit-state]') return [];
      if (selector === '#create-team-launch-authority-blocker') return notices;
      assert(['[role="alert"]', 'svg.animate-spin,svg[class~="motion-safe:animate-spin"]'].includes(selector));
      return [{}];
    }, querySelector(selector: string) {
      assert.equal(selector, '#launch-team');
      return { getAttribute(name: string) { assert.equal(name, 'data-state'); return 'checked'; } };
    } };
    let reads = 0, guards = 0;
    await assert.rejects(retainWindowsCreateFailure({ evaluate: async expression => {
      reads++;
      return runInNewContext(expression, { document: { querySelectorAll(selector: string) {
        assert.equal(selector, '[data-testid="create-team-page"]'); return [page];
      } } });
    } }, { assertOwnedRenderer() { guards++; }, step(value) { rows.push(value); } }, original),
    error => error === original);
    const unique = notices.length === 1;
    assert.deepEqual(rows, [{ action: 'create-action-unavailable', schemaVersion: 1,
      status: 'observed', pageCount: 1, buttonCount: 0, launch: 'checked', alerts: 1, invalid: 0,
      authorityNotices: notices.length, spinners: 1,
      actions: Object.fromEntries(Object.keys(createObservation().actions)
        .map(key => [key, { count: 0, visible: 0, disabled: 0 }])),
      authority: { role: unique && mode !== 'role-throw' ? 'status' : 'unknown',
        ...(unique && mode !== 'marker-throw' ? markerValue : { v: 1, state: 'unknown' }) } }]);
    assert.deepEqual(attributes, unique ? ['role', 'data-provider-launch-authority'] : []);
    assert.equal(reads, 1); assert.equal(guards, 2);
  }
});

const createActionSelector = '[data-testid="create-team-page"] button';
const createActionAliases = ['Create', 'Skip preflight and create'] as const;

function createActionFixture(labels: readonly string[], options: {
  disabled?: boolean; covered?: boolean; finalLabel?: string; refusedRead?: Error;
} = {}) {
  const events: Record<string, unknown>[] = [];
  const bounds = { x: 20, y: 20, width: 100, height: 30, top: 20, bottom: 50 };
  const parent = { scrollHeight: 300, clientHeight: 300, parentElement: null,
    getBoundingClientRect: () => ({ x: 0, y: 0, width: 400, height: 300, top: 0, bottom: 300 }) };
  let reads = 0, current = labels;
  const document = { fonts: { status: 'loaded' }, documentElement: parent,
    querySelectorAll: (selector: string) => {
      assert.equal(selector, createActionSelector);
      return current.map(textContent => ({ textContent, tagName: 'BUTTON', parentElement: parent,
        getBoundingClientRect: () => bounds, matches: () => options.disabled === true,
        contains: () => !options.covered, getAttribute: () => null, closest: () => null }));
    },
    elementFromPoint: () => ({}),
  };
  const cdp = {
    evaluate: async (expression: string) => {
      reads++;
      if (reads === 5 && options.finalLabel !== undefined) current = [options.finalLabel];
      const value: unknown = runInNewContext(expression, { document, innerWidth: 400, innerHeight: 300,
        getComputedStyle: () => ({ overflowY: 'visible', pointerEvents: 'auto' }) });
      if (options.refusedRead) {
        assert.ok(value && typeof value === 'object' && 'unavailableTarget' in value);
        assert.equal(value.unavailableTarget, true);
        throw options.refusedRead;
      }
      return value;
    },
    send: async (method: string, params?: Record<string, unknown>) => { events.push({ method, ...params }); },
  };
  return { events, ui: createDesktopUiControls(cdp, {
    assertOwnedRenderer() {}, step() {}, nativeFocus: true,
  }) };
}

test('Create aliases and the original exact string retain one physical click', async () => {
  for (const [label, requested] of [
    ['Create', createActionAliases],
    ['Skip preflight and create', createActionAliases],
    ['Create', 'Create'],
  ] as const) {
    const f = createActionFixture([label]);
    await f.ui.scrollTo(createActionSelector, 'original Create action', requested);
    await f.ui.click(createActionSelector, 'create original Host Team once', requested);
    assert.equal(f.events.filter(e => e.type === 'mousePressed').length, 1);
    assert.equal(f.events.filter(e => e.type === 'mouseReleased').length, 1);
  }
});

test('Create aliases reject ambiguous, disabled, covered and unrelated targets before input', async () => {
  for (const [labels, options] of [
    [createActionAliases, {}],
    [['Create'], { disabled: true }],
    [['Skip preflight and create'], { covered: true }],
    [['Checking the setup, then creating...'], {}],
    [['Creating...'], {}],
    [['Finish team setup'], {}],
    [['Create another team'], {}],
  ] as const) {
    const refusedRead = new Error('TEST original target refused');
    const f = createActionFixture(labels, { ...options, refusedRead });
    await assert.rejects(f.ui.click(createActionSelector, 'create original Host Team once', createActionAliases),
      error => error === refusedRead);
    assert.equal(f.events.filter(e => e.method === 'Input.dispatchMouseEvent').length, 0);
  }
});

test('Create alias cannot change to an ineligible caption at the final target read', async () => {
  const f = createActionFixture(['Create'], { finalLabel: 'Checking the setup, then creating...' });
  await assert.rejects(f.ui.click(createActionSelector, 'create original Host Team once', createActionAliases),
    /Original UI target unavailable after ownership check/);
  assert.equal(f.events.filter(e => e.type === 'mousePressed' || e.type === 'mouseReleased').length, 0);
});
