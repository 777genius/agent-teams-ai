import assert from 'node:assert/strict';
import { test } from 'node:test';

import { inDisplayRead } from '../dist/composition/displayReadCache.js';
import { RuntimeTeamCaptures } from '../dist/composition/RuntimeTeamCaptures.js';
import { RuntimeTeamCoordinator } from '../dist/composition/RuntimeTeamCoordinator.js';
import { RuntimeOwnerError } from '../dist/runtime/contracts.js';
import { eventually, goalHost, success, type GoalMember } from './fixtures/autonomous-goal-host.ts';

type Launch = { launchId: string; rosterRevision: string };

// Desktop: Stop a launched Team, detach a member and Save. The saved roster leaves no current
// launch; liveness must read it as stopped only with the Host's released proof.
test('a Team stopped before a saved roster change reads as stopped only with the released proof', async t => {
  const f = await goalHost(t);
  // Release proofs precede definition edits; none of them may run inside a display read.
  const releaseProofs: boolean[] = [];
  const assertRosterReleased = RuntimeTeamCaptures.prototype.assertRosterReleased;
  t.mock.method(RuntimeTeamCaptures.prototype, 'assertRosterReleased', function (
    this: RuntimeTeamCaptures, ...args: Parameters<typeof assertRosterReleased>) {
    releaseProofs.push(inDisplayRead());
    return assertRosterReleased.apply(this, args);
  });
  success(await f.rpc('team.launch.capture', { initial: true }, 'TEST-stopped-roster-initial'));
  const initial = success<Launch>(await f.rpc('team.launch.read', {}));
  success(await f.rpc('team.launch.start', {
    launchId: initial.launchId, rosterRevision: initial.rosterRevision,
    configuration: { members: [{ memberId: 'lead-id', model: 'TEST-stopped-roster-model' }] },
  }, 'TEST-stopped-roster-start'));
  await eventually(() => f.opens() === 2 && f.session().ready && f.session('worker').ready,
    'the original lead and worker are ready');
  const proof = { requireReleased: true };
  // A current launch is returned unchanged: the flag never selects or hides it.
  assert.equal(success<Launch>(await f.rpc('team.launch.read', proof)).launchId, initial.launchId);

  for (const name of ['worker', 'lead'] as GoalMember[]) {
    const { generation } = f.contexts.get(name)!.endpoint.binding;
    success(await f.rpc('runtime.stop', { memberId: `${name}-id`, expectedGeneration: generation },
      `TEST-stopped-roster-stop-${name}`));
  }
  await eventually(() => (['lead', 'worker'] as GoalMember[]).every(name =>
    f.runtime(name)?.custody === 'released'), 'Stop releases both original members');
  // A saved replace outside the live-roster conversation does not re-capture the stopped launch,
  // which leaves it stale: the state the Desktop E2E reached after its detach Save.
  const roster = success<{ revision: string }>(await f.rpc('team.roster.read', {}));
  let proofs = releaseProofs.length;
  success(await f.rpc('team.roster.replace', { expectedRevision: roster.revision, members: [] },
    'TEST-stopped-roster-detach'));
  assert.ok(releaseProofs.length > proofs, 'the saved replace proves the original resources released');
  const detached = success<{ members: { memberId: string }[] }>(await f.rpc('team.roster.read', {}));
  assert.equal(detached.members.some(member => member.memberId === 'worker-id'), false);

  assert.deepEqual(await f.rpc('team.launch.read', {}), { ok: true, value: null },
    'the saved roster leaves no current launch');
  const snapshot = success<{ runtimeNeverLaunched?: true }>(await f.rpc('team.snapshot', {}));
  assert.equal(snapshot.runtimeNeverLaunched, undefined, 'launch history is not a never-launched proof');
  proofs = releaseProofs.length;
  assert.deepEqual(await f.rpc('team.launch.read', proof), { ok: true, value: null },
    'released launch history proves the absent launch is stopped');
  assert.ok(releaseProofs.length > proofs, 'the absent launch read runs the release proof');
  assert.ok(releaseProofs.every(inside => !inside), 'no release proof runs inside a display read');
  for (const invalid of [{ ...proof, launchId: initial.launchId }, { requireReleased: false }])
    assert.deepEqual(await f.rpc('team.launch.read', invalid),
      { ok: false, code: 'invalid', outcome: 'rejected' });

  // Unproven custody stays unknown; it is never reported as an empty launch.
  const refuse = t.mock.method(RuntimeTeamCoordinator.prototype, 'assertRosterEditable', () => {
    throw new RuntimeOwnerError('hold');
  });
  try {
    assert.deepEqual(await f.rpc('team.launch.read', proof),
      { ok: false, code: 'hold', outcome: 'unknown', reason: 'runtime-release-unproven' });
    assert.deepEqual(await f.rpc('team.launch.read', {}), { ok: true, value: null });
  } finally {
    refuse.mock.restore();
  }
  assert.equal(f.opens(), 2, 'launch reads and proofs never allocate a provider');
});
