import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import { FileTeamRuntimeBindings } from '../dist/adapters/team/FileTeamRuntimeBindings.js';
import { RuntimeTeamCaptures } from '../dist/composition/RuntimeTeamCaptures.js';
import { RuntimeTeamCoordinator } from '../dist/composition/RuntimeTeamCoordinator.js';
import { TeamOwner } from '../dist/team/TeamOwner.js';
import { goalHost, success } from './fixtures/autonomous-goal-host.ts';

/**
 * retained-capture-guard.test.ts checks original capture authority across relaunch
 * preparation and Team registration. The fixture restarts a real Host with retained
 * launch records, then observes its production release checks while provider Sessions
 * remain controlled and no replacement process needs to be allocated.
 *
 * Cases inject original loss before preparation and around the capture write fence.
 * They require the relaunch to stop before registration when any original becomes
 * uncertain, while retaining the single proof that guards each preparation boundary.
 * Physical read and closing checks are counted separately from those preparation proofs.
 */

type Launch = { launchId: string; rosterRevision: string };
type Read = Parameters<FileTeamRuntimeBindings['profileOriginal']>;
type Proof = Parameters<RuntimeTeamCoordinator['assertRosterEditable']>;
type Authority = Parameters<TeamOwner['withLaunchAuthority']>;

const save = 'TEST-retained-guard-save';
/**
 * CHECKS_PER_PROOF counts the retained launch's physical capture checks in one
 * complete release proof. Record loads share one check inside the Team fence,
 * and the original closing guard checks again after that fence.
 */
const CHECKS_PER_PROOF = 2;

/** Desktop relaunch after a Host restart: the saved roster's earlier capture is a retained launch. */
async function relaunchHost(t: TestContext, cleanup?: 'failed') {
  const f = await goalHost(t, cleanup ? { cleanup } : {});
  const roster = success<{ revision: string }>(await f.rpc('team.roster.read', {}));
  success(await f.rpc('team.roster.replace', {
    expectedRevision: roster.revision, members: [{ name: 'worker' }],
    savedSettings: { cwd: f.workspace, providerId: 'anthropic' },
  }, save));
  const retained = success<{ launch: Launch }>(await f.rpc('team.launch.capture',
    { rosterCommandId: save }, 'TEST-retained-guard-first')).launch.launchId;
  await f.restart();
  const assertRosterEditable = RuntimeTeamCoordinator.prototype.assertRosterEditable;
  const originals = t.mock.method(RuntimeTeamCaptures.prototype, 'assertOriginals');
  const proofs = t.mock.method(RuntimeTeamCoordinator.prototype, 'assertRosterEditable');
  const capture = async (commandId: string) => {
    const checks = originals.mock.callCount(), released = proofs.mock.callCount();
    // Known slow path: every preparation check of a capture reruns the full release proof.
    const result = await f.rpc('team.launch.capture', { rosterCommandId: save }, commandId,
      undefined, 120_000);
    const retainedChecks = originals.mock.calls.slice(checks)
      .filter((call) => call.arguments[1] === retained).length;
    return { result, checks: originals.mock.callCount() - checks, retainedChecks,
      proofs: proofs.mock.callCount() - released };
  };
  return { f, retained, proofs, assertRosterEditable, capture };
}

/** Replace only the physical member reader's answer for the retained launch; the read still runs. */
function loseRetainedOriginal(t: TestContext, retained: string, lost: () => boolean) {
  const actual = FileTeamRuntimeBindings.prototype.profileOriginal;
  t.mock.method(FileTeamRuntimeBindings.prototype, 'profileOriginal', function (
    this: FileTeamRuntimeBindings, ...args: Read
  ) {
    const value = actual.apply(this, args);
    return args[0].runId === retained && lost() ? { selection: undefined, pairs: undefined } : value;
  });
}

const refusedHold = { ok: false, code: 'hold', outcome: 'unknown', reason: 'runtime-owner' };

test('a relaunch capture runs one release proof per preparation check', async t => {
  const r = await relaunchHost(t);
  const relaunched = await r.capture('TEST-retained-guard-relaunch');
  t.diagnostic(`relaunch: ${JSON.stringify({ ...relaunched, result: undefined })}`);
  const launch = success<{ launch: Launch }>(relaunched.result).launch;
  assert.notEqual(launch.launchId, r.retained, 'the relaunch has its own launch');
  assert.equal(relaunched.retainedChecks, relaunched.checks, 'only the retained launch is checked');
  assert.equal(relaunched.checks, CHECKS_PER_PROOF * relaunched.proofs);
  // At 629e473a62 every assertCurrent boundary ran its release proof twice in a row: 167 proofs.
  assert.ok(relaunched.proofs < 167, `${relaunched.proofs} release proofs`);
  assert.equal(r.f.opens(), 0, 'a capture never allocates a provider');
});

test('a relaunch capture refuses a retained original lost before it starts', async t => {
  const r = await relaunchHost(t, 'failed');
  loseRetainedOriginal(t, r.retained, () => true);
  const refused = await r.capture('TEST-retained-guard-lost');
  t.diagnostic(`lost before capture: ${JSON.stringify(refused)}`);
  assert.deepEqual(refused.result, refusedHold);
  assert.equal(refused.proofs, 1, 'the first release proof refuses');
  assert.equal(r.f.opens(), 0);
});

/**
 * The first capture write fence reads its authority ({ revision, state }), runs one assertCurrent
 * check, then re-reads that authority inside the fence. `guarding` counts the release proofs
 * between the two reads; reads made inside a release proof never count.
 */
function traceFirstFence(t: TestContext, r: Awaited<ReturnType<typeof relaunchHost>>,
  onProof: (reads: number) => void = () => {}) {
  const trace = { reads: 0, guarding: 0 };
  let proving = 0;
  const authority = TeamOwner.prototype.withLaunchAuthority;
  t.mock.method(TeamOwner.prototype, 'withLaunchAuthority', function (this: TeamOwner, ...args: Authority) {
    const value: unknown = authority.apply(this, args);
    if (!proving && args[1] === 'control' && typeof value === 'object' && value !== null &&
      'revision' in value && 'state' in value) trace.reads++;
    return value;
  });
  r.proofs.mock.mockImplementation(function (this: RuntimeTeamCoordinator, ...args: Proof) {
    if (!proving) {
      if (trace.reads === 1) trace.guarding++;
      onProof(trace.reads);
    }
    proving++;
    try {
      return r.assertRosterEditable.apply(this, args);
    } finally {
      proving--;
    }
  });
  return trace;
}

test('a relaunch capture refuses a retained original lost at the release proof guarding its fence', async t => {
  const r = await relaunchHost(t, 'failed');
  let lost = false;
  loseRetainedOriginal(t, r.retained, () => lost);
  const trace = traceFirstFence(t, r, (reads) => {
    if (reads === 1) lost = true;
  });
  const late = await r.capture('TEST-retained-guard-lost-at-fence');
  t.diagnostic(`lost at the fence: ${JSON.stringify({ ...late, trace })}`);
  assert.equal(lost, true, 'a release proof guards the capture authority fence');
  assert.deepEqual(trace, { reads: 1, guarding: 1 }, 'that proof refuses before the fenced re-read');
  assert.deepEqual(late.result, refusedHold);
  assert.equal(r.f.opens(), 0);
});

test('a retained original lost right after the fence proof is still refused before registration', async t => {
  const r = await relaunchHost(t, 'failed');
  const trace = traceFirstFence(t, r);
  // Lost from the fenced re-read on: the fence's own assertCurrent check has already passed.
  loseRetainedOriginal(t, r.retained, () => trace.reads >= 2);
  const late = await r.capture('TEST-retained-guard-lost-after-fence');
  t.diagnostic(`lost after the fence proof: ${JSON.stringify({ ...late, trace })}`);
  // At 629e473a62 this check ran the same release proof twice back to back, with no work
  // between the two runs: guarding was 2. A guard that skips the proof leaves it at 0.
  assert.equal(trace.guarding, 1, 'exactly one release proof guards the fence');
  assert.ok(trace.reads >= 2, 'the capture passed its fence before the loss');
  assert.deepEqual(late.result, refusedHold, 'a later release proof refuses before registration');
  assert.equal(r.f.opens(), 0);
});
