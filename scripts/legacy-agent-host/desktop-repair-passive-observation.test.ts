import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { createDesktopUiControls } from './desktop-ui-controls.ts';
import { projectRepairPassiveObservation, repairPassiveExpression } from './desktop-repair-passive-observation.ts';

const revision = 'a'.repeat(64);

test('Repair passive observation shares target reads and preserves deadline/refusal', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 0 });
  let reads = 0, samples = 0, effects = 0;
  let last: Record<string, unknown> | null = null;
  try {
    t.mock.method(globalThis, 'setTimeout', (done: () => void, delay: number) => {
      t.mock.timers.setTime(Date.now() + delay); done(); return {} as ReturnType<typeof setTimeout>;
    });
    const ui = createDesktopUiControls({
      async evaluate(expression) {
        reads++;
        const result = runInNewContext(expression, {
          document: { querySelectorAll: () => [] },
          window: { __agentTeamsDevStore: { getState() {
            samples++;
            return { openCodeRuntimeStatusLoading: true, openCodeRuntimeInstallInFlight: false, openCodeRuntimeStatus: {
              installed: true, updateAvailable: true, latestVersion: '3.0.0',
              state: 'ready', source: 'app-managed', version: '2.6.6', compatibleV2Version: '2.1.4',
              sourceRevision: revision, v2Support: 'ready', secret: 'PRIVATE-NEVER-RETURN',
            } };
          } } },
        });
        t.mock.timers.setTime(29_900);
        return result;
      },
      async send() { effects++; return {}; },
    }, { assertOwnedRenderer() {}, step() { assert.fail('no mutation is dispatched'); } });
    await assert.rejects(ui.scrollTo('button', 'TEST-repair', 'Reinstall V2 support', 12, {
      repairRevision: revision, observe: facts => { last = projectRepairPassiveObservation(facts); },
    }), { message: 'UI read timed out: TEST-repair; no mutation retry' });
    assert.equal(reads, 1); assert.equal(samples, 1); assert.equal(effects, 0);
    assert.deepEqual(last, { matches: 0, present: true, loading: true, inFlight: false, installed: true,
      updateAvailable: true, latestVersion: '3.0.0', state: 'ready', source: 'app-managed',
      version: '2.6.6', compatibleV2Version: '2.1.4', support: 'ready', revisionPresent: true, revisionMatches: true });
    assert.doesNotMatch(JSON.stringify(last), /PRIVATE|aaaaaaaa/);
  } finally { t.mock.restoreAll(); t.mock.timers.reset(); }
});

test('repair projection fails closed on missing, malformed and accessor values', () => {
  assert.throws(() => repairPassiveExpression('not-a-revision'), TypeError);
  assert.equal(projectRepairPassiveObservation(null), null);
  let invoked = false;
  const raw = Object.defineProperty({ state: 'SECRET', loading: 'SECRET', revisionMatches: false }, 'version', {
    get() { invoked = true; return 'PRIVATE'; },
  });
  const result = projectRepairPassiveObservation({ repair: raw, unrelated: 'PRIVATE' });
  assert.equal(invoked, false);
  assert.equal(result?.state, null); assert.equal(result?.loading, null); assert.equal(result?.version, null);
  assert.equal(result?.revisionMatches, false); assert.doesNotMatch(JSON.stringify(result), /PRIVATE|SECRET/);
});

for (const observe of [false, true]) {
  test(`Repair missing target retains original gate with observation=${observe}`, async t => {
    t.mock.timers.enable({ apis: ['Date'], now: 0 });
    let reads = 0, effects = 0, samples = 0;
    try {
      t.mock.method(globalThis, 'setTimeout', (done: () => void, delay: number) => {
        t.mock.timers.setTime(Date.now() + delay); done(); return {} as ReturnType<typeof setTimeout>;
      });
      const ui = createDesktopUiControls({
        async evaluate(expression) {
          reads++;
          const result = runInNewContext(expression, {
            document: { querySelectorAll: () => [] },
            window: { __agentTeamsDevStore: { getState() { samples++; throw new Error('PRIVATE'); } } },
          });
          t.mock.timers.setTime(29_900);
          return result;
        },
        async send() { effects++; return {}; },
      }, { assertOwnedRenderer() {}, step() { assert.fail('unexpected action'); } });
      await assert.rejects(ui.scrollTo('button', 'TEST-repair', 'Reinstall V2 support', 12,
        observe ? { repairRevision: revision, observe() {} } : {}),
      { message: 'UI read timed out: TEST-repair; no mutation retry' });
      assert.equal(reads, 1); assert.equal(effects, 0); assert.equal(samples, observe ? 1 : 0);
    } finally { t.mock.restoreAll(); t.mock.timers.reset(); }
  });
}

test('renderer snapshot never invokes diagnostic field getters or returns their contents', () => {
  let getters = 0, calls = 0;
  const status: Record<string, unknown> = {};
  for (const key of ['state', 'source', 'version', 'compatibleV2Version', 'v2Support', 'sourceRevision'])
    Object.defineProperty(status, key, { get() { getters++; return 'PRIVATE-GETTER-VALUE'; } });
  const state = Object.defineProperty({ openCodeRuntimeStatus: status }, 'openCodeRuntimeStatusLoading', {
    get() { getters++; return getters === 1 ? true : 'PRIVATE-GETTER-VALUE'; },
  });
  const value = runInNewContext(`(() => { const facts={}; ${repairPassiveExpression(revision)}; return facts; })()`, {
    window: { __agentTeamsDevStore: { getState() { calls++; return state; } } },
  });
  const projected = projectRepairPassiveObservation(value);
  assert.equal(calls, 1); assert.equal(getters, 0); assert.equal(projected?.loading, null);
  assert.equal(projected?.state, null); assert.equal(projected?.source, null);
  assert.equal(projected?.version, null); assert.equal(projected?.compatibleV2Version, null);
  assert.equal(projected?.support, null); assert.equal(projected?.revisionPresent, false);
  assert.doesNotMatch(JSON.stringify(value), /PRIVATE-GETTER-VALUE/);
});

test('original Update timeout retains bounded facts without dispatching a click', async () => {
  const { createSourceMaintenance } = await import('./desktop-source-maintenance.ts');
  const refusal = new Error('UI read timed out: original OpenCode maintenance control; no mutation retry');
  const phase: Record<string, unknown> = {}; let clicks = 0;
  const ui = {
    async scrollTo(_selector: string, _label: string, _text: unknown, _limit: number,
      options: { repairRevision: string; observe(value: unknown): void }) {
      assert.equal(options.repairRevision, revision);
      options.observe({ matches: 0, repair: { present: true, updateAvailable: false, latestVersion: '3.0.0' } });
      throw refusal;
    },
    async click() { clicks++; },
  } as unknown as ReturnType<typeof createDesktopUiControls>;
  await assert.rejects(createSourceMaintenance(ui, 'card', phase)('Update v2 → v3', undefined, revision),
    error => error === refusal);
  assert.equal(clicks, 0);
  assert.equal((phase.updatePassiveObservation as Record<string, unknown>).updateAvailable, false);
  assert.equal((phase.updatePassiveObservation as Record<string, unknown>).matches, 0);
});
