import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import { RuntimeTeamCaptures } from '../dist/composition/RuntimeTeamCaptures.js';
import { TeamLaunchOwner } from '../dist/team-launch/TeamLaunchOwner.js';
import { TeamOwner } from '../dist/team/TeamOwner.js';
import { eventually, goalHost, success } from './fixtures/autonomous-goal-host.ts';

/**
 * release-proof-region-host.test.ts checks release authority through real Host
 * roster and launch operations after a cold restart. Provider sessions are controlled,
 * while launch records, Team registration and original capture guards use production
 * implementations so a successful read cannot hide a later original loss.
 *
 * The trace identifies guarded custody reads and the registration they precede.
 * It verifies fresh closing guards, rejects configuration projection during release,
 * and injects original refusals before publication. Public display reads retain their
 * ordinary projection checks, and a failed original remains held for subsequent work.
 */

type Launch = { launchId: string; rosterRevision: string };
type RpcResult = { ok: boolean; code?: string; outcome?: string; reason?: string };

/**
 * retainedHost opens a real launched Team after a Host restart and observes its
 * retained capture checks during later public operations. Only the provider Session
 * boundary is controlled; the Host, Team registration, original stores and release
 * authority remain the production implementations.
 *
 * Tests can refuse an original guard or change its answer during a read. The
 * trace separates checks inside the guarded read from its closing guard and from
 * new launch registration, so an uncertain original cannot silently reach another
 * allocation or revive a previously lost owner.
 */
async function retainedHost(t: TestContext, cleanup?: 'failed') {
  const f = await goalHost(t, cleanup ? { cleanup } : {});
  success(await f.rpc('team.launch.capture', { initial: true }, 'TEST-proof-initial'));
  const initial = success<Launch>(await f.rpc('team.launch.read', {}));
  success(
    await f.rpc(
      'team.launch.start',
      {
        launchId: initial.launchId,
        rosterRevision: initial.rosterRevision,
        configuration: { members: [{ memberId: 'lead-id', model: 'TEST-proof-model' }] },
      },
      'TEST-proof-start'
    )
  );
  await eventually(
    () => f.opens() === 2 && f.session().ready && f.session('worker').ready,
    'the lead and worker are ready'
  );
  await f.restart();
  const assertOriginals = RuntimeTeamCaptures.prototype.assertOriginals;
  let depth = 0,
    reentered = 0,
    proving = 0,
    reading = 0,
    refuseInRead = false,
    changeInRead = false,
    changed = false,
    changedRefusals = 0;
  const originals = t.mock.method(
    RuntimeTeamCaptures.prototype,
    'assertOriginals',
    function (this: RuntimeTeamCaptures, ...args: Parameters<typeof assertOriginals>) {
      if (changed) {
        changedRefusals++;
        throw new Error('TEST captures changed');
      }
      if (refuseInRead && reading) {
        refuseInRead = false;
        throw new Error('TEST original refused');
      }
      if (depth) reentered++;
      depth++;
      try {
        assertOriginals.apply(this, args);
      } finally {
        depth--;
      }
      // Another process changes the captures right after this check, in the middle of the read.
      if (changeInRead && reading) {
        changeInRead = false;
        changed = true;
      }
    }
  );
  // Release proof reads in order, with markers around the Team registration of a capture. Only a
  // launch reopened from its retained original checks its captures; a launch the relaunch prepares
  // itself has no capture guard.
  type Proof = { original: boolean; checks: number };
  const timeline: (Proof | 'register' | 'registered')[] = [];
  const released = RuntimeTeamCaptures.prototype.assertRosterReleased;
  t.mock.method(
    RuntimeTeamCaptures.prototype,
    'assertRosterReleased',
    function (this: RuntimeTeamCaptures, ...args: Parameters<typeof released>) {
      proving++;
      try {
        return released.apply(this, args);
      } finally {
        proving--;
      }
    }
  );
  const read = TeamLaunchOwner.prototype.assertControlOriginal;
  t.mock.method(
    TeamLaunchOwner.prototype,
    'assertControlOriginal',
    function (this: TeamLaunchOwner, ...args: Parameters<typeof read>) {
      if (!proving) return read.apply(this, args);
      const before = originals.mock.callCount(),
        original = (this as unknown as { originalGuard?: unknown }).originalGuard !== undefined;
      reading++;
      try {
        return read.apply(this, args);
      } finally {
        reading--;
        timeline.push({ original, checks: originals.mock.callCount() - before });
      }
    }
  );
  // Public display reads own the configuration projection. A custody proof that
  // reaches it mixes display observations into release authority and must fail.
  /** Projected exposes the public projection seam used by this Host fixture. */
  type Projected = {
    /** project produces the public launch observation for display callers. */
    project(record: unknown): unknown;
  };
  const projectable = TeamLaunchOwner.prototype as unknown as Projected,
    project = projectable.project;
  let forbidProjection = false;
  t.mock.method(projectable, 'project', function (this: Projected, record: unknown) {
    if (forbidProjection && proving) assert.fail('custody proof projected public configuration');
    return project.call(this, record);
  });
  const register = TeamOwner.prototype.registerRuntime;
  t.mock.method(
    TeamOwner.prototype,
    'registerRuntime',
    function (this: TeamOwner, ...args: Parameters<typeof register>) {
      timeline.push('register');
      try {
        return register.apply(this, args);
      } finally {
        timeline.push('registered');
      }
    }
  );
  const checked = async (method: string, payload: unknown, commandId?: string) => {
    const before = originals.mock.callCount(),
      from = timeline.length;
    const result = (await f.rpc(method, payload, commandId)) as RpcResult;
    const proofs = timeline.slice(from).filter((row): row is Proof => typeof row === 'object');
    return {
      result,
      checks: originals.mock.callCount() - before,
      /** Capture checks of each release proof read of the retained original launch. */
      proofs: proofs.filter((row) => row.original).map((row) => row.checks),
      /** Capture checks of proof reads of launches without a retained original. */
      prepared: proofs.filter((row) => !row.original).map((row) => row.checks),
    };
  };
  return {
    f,
    launchId: initial.launchId,
    timeline,
    checked,
    reentered: () => reentered,
    /** The next capture check inside a release proof read refuses. */
    refuseNextProofCheck() {
      refuseInRead = true;
    },
    /**
     * forbidProjectionInProof refuses public configuration projection during later
     * release proofs of this fixture. Other reads retain their ordinary projection,
     * and the test context restores the spy at completion.
     */
    forbidProjectionInProof() {
      forbidProjection = true;
    },
    /** The captures change right after the next capture check inside a release proof read. */
    changeCapturesAfterNextProofCheck() {
      changeInRead = true;
    },
    /** Capture checks refused since the captures changed. */
    changedRefusals: () => changedRefusals,
  };
}

// A restarted Host retains its capture guards through roster replacement and relaunch.
// Every release proof must check inside its fence and close physically afterward.
test('a restarted Host brackets each release proof with original checks and checks fully elsewhere', async (t) => {
  const r = await retainedHost(t);
  // A public read is no release proof: its three launch loads each check before and after.
  const restorations = await r.checked('team.launch.restorations.read', { launchId: r.launchId });
  assert.equal(restorations.result.ok, true, JSON.stringify(restorations.result));
  assert.equal(restorations.checks, 6, 'a launch read outside a release proof checks every load');

  const roster = success<{ revision: string }>(await r.f.rpc('team.roster.read', {}));
  const saved = await r.checked(
    'team.roster.replace',
    { expectedRevision: roster.revision, members: [], savedSettings: { cwd: r.f.workspace } },
    'TEST-proof-roster'
  );
  assert.equal(saved.result.ok, true, JSON.stringify(saved.result));
  t.diagnostic(`roster save: ${saved.checks} checks, proofs ${JSON.stringify(saved.proofs)}`);
  const capture = await r.checked(
    'team.launch.capture',
    { rosterCommandId: 'TEST-proof-roster' },
    'TEST-proof-capture'
  );
  t.diagnostic(
    `relaunch capture: ${capture.checks} checks, ${capture.proofs.length} retained proofs ` +
      `${JSON.stringify(capture.proofs)}, prepared launch proofs ${JSON.stringify(capture.prepared)}`
  );
  assert.equal(capture.result.ok, true, JSON.stringify(capture.result));

  assert.ok(saved.proofs.length > 0, 'the saved roster proves the retained launch released');
  assert.deepEqual(
    saved.proofs,
    saved.proofs.map(() => 2),
    'each proof checks the captures in its fence and again at close'
  );
  assert.ok(capture.proofs.length > 1, 'the relaunch proves the retained launch released');
  assert.deepEqual(
    capture.proofs,
    capture.proofs.map(() => 2),
    'every release proof of the relaunch keeps its physical closing guard'
  );
  assert.equal(capture.checks, capture.proofs.length * 2, 'the relaunch checks each read and its closing guard');
  assert.deepEqual(
    capture.prepared,
    capture.prepared.map(() => 0),
    'a launch prepared by the relaunch has no retained captures to check'
  );
  // The closing checks right before and inside the Team registration still check physically.
  type Row = (typeof r.timeline)[number];
  const retained = (row: Row): row is Extract<Row, object> =>
    typeof row === 'object' && row.original;
  const register = r.timeline.indexOf('register'),
    registered = r.timeline.indexOf('registered');
  assert.ok(register > 0 && registered > register, 'the relaunch registered with Team');
  assert.equal(
    r.timeline.slice(0, register).filter(retained).at(-1)?.checks,
    2,
    'the closing check right before registration checked the captures'
  );
  const admission = r.timeline.slice(register, registered).filter(retained);
  assert.ok(admission.length > 0, 'registration admission proves the retained launch released');
  assert.deepEqual(
    admission.map((row) => row.checks),
    admission.map(() => 2),
    'with its own physical check'
  );
  assert.equal(r.reentered(), 0, 'a capture check never reenters another capture check');
});

// A completed read cannot carry its shared guard verdict outside the Team fence.
// Its closing original check must run physically even when the caller retains the lock.
test('a release proof closing original guard is physical after its Team fence', async (t) => {
  const r = await retainedHost(t);
  const roster = success<{ revision: string }>(await r.f.rpc('team.roster.read', {}));
  const saved = await r.checked(
    'team.roster.replace',
    { expectedRevision: roster.revision, members: [], savedSettings: { cwd: r.f.workspace } },
    'TEST-projection-roster'
  );
  assert.equal(saved.result.ok, true, JSON.stringify(saved.result));
  assert.ok(saved.proofs.length > 0, 'the saved roster proves the retained launch released');
  assert.deepEqual(
    saved.proofs,
    saved.proofs.map(() => 2),
    'the record loads share one check and the closing guard after their fence checks again'
  );
});

test('a refused capture check refuses its release proof and is never revived', async (t) => {
  const r = await retainedHost(t, 'failed');
  const roster = success<{ revision: string }>(await r.f.rpc('team.roster.read', {}));
  r.refuseNextProofCheck();
  const refused = await r.checked(
    'team.roster.replace',
    { expectedRevision: roster.revision, members: [] },
    'TEST-refused-roster'
  );
  assert.equal(refused.result.ok, false, JSON.stringify(refused.result));
  assert.equal(refused.result.code, 'hold');
  assert.deepEqual(refused.proofs, [1], 'the first check of the proof refused the proof');
  const next = await r.checked(
    'team.roster.replace',
    { expectedRevision: roster.revision, members: [] },
    'TEST-refused-roster-again'
  );
  assert.equal(next.result.code, 'hold', 'the lost original stays refused');
  assert.deepEqual(next.proofs, [0], 'its next proof is refused before any shared verdict');
});

// Changing an original immediately after the read's first check must fail its closing guard.
// No new Team registration may appear after that source identity is lost.
test('captures changed during a proof read refuse its closing guard before registration', async (t) => {
  const r = await retainedHost(t, 'failed');
  const roster = success<{ revision: string }>(await r.f.rpc('team.roster.read', {}));
  success(
    await r.f.rpc(
      'team.roster.replace',
      { expectedRevision: roster.revision, members: [], savedSettings: { cwd: r.f.workspace } },
      'TEST-changed-roster'
    )
  );
  r.changeCapturesAfterNextProofCheck();
  const capture = await r.checked(
    'team.launch.capture',
    { rosterCommandId: 'TEST-changed-roster' },
    'TEST-changed-capture'
  );
  t.diagnostic(`changed capture: ${JSON.stringify({ ...capture, result: undefined })}`);
  assert.equal(capture.result.ok, false, JSON.stringify(capture.result));
  assert.equal(capture.result.code, 'hold');
  assert.deepEqual(
    capture.proofs.slice(0, 2),
    [2],
    'the closing guard refuses captures changed after the read fence'
  );
  assert.ok(r.changedRefusals() > 0, 'and refuses the changed captures');
  assert.ok(!r.timeline.includes('register'), 'the relaunch never reaches its Team registration');
});

// Saving an already released roster needs the retained originals and Runtime custody records.
// It must not require the public status projection, whose model observations serve display callers.
test('release proof never projects public launch configuration', async t => {
  const r = await retainedHost(t);
  const roster = success<{ revision: string }>(await r.f.rpc('team.roster.read', {}));
  r.forbidProjectionInProof();
  const saved = await r.checked('team.roster.replace', {
    expectedRevision: roster.revision, members: [], savedSettings: { cwd: r.f.workspace },
  }, 'TEST-release-without-display-projection');
  assert.equal(saved.result.ok, true, JSON.stringify(saved.result));
});
