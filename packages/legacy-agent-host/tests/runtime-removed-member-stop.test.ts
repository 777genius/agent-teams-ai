import assert from 'node:assert/strict';
import { test } from 'node:test';
import { executeCapturedRuntimeControl } from '../dist/composition/executeCapturedRuntimeControl.js';
import { HostInteractionControls } from '../dist/composition/HostInteractionControls.js';
import { projectRuntimeMember } from '../dist/composition/projectRuntimeMember.js';
import { runtimeDigest } from '../dist/runtime/identity.js';
import type { OwnerState } from '../dist/team/ownerState.js';
import type { LiveLaunchIntent } from '../dist/team-launch/liveRosterMembership.js';
import { fixture } from './native-member-actions-fixture.ts';

test('Team Stop settles a live-removed member as its released receipt without new authority', async (t) => {
  const f = await fixture(t);
  const teamId = f.team.definition.binding.teamId;
  const member = (memberId: string) =>
    [...f.entries.values()].find((entry) => entry.binding.memberId === memberId)!;
  const removed = member('B'),
    unrecorded = member('A');
  const interactionControls = new HostInteractionControls({
    principalId: 'profile-admin',
    runtime: f.runtime,
    assertCurrent() {},
    kick() {},
  });
  const options = (principalId: string): Parameters<typeof executeCapturedRuntimeControl>[0] => ({
    teams: new Map([[teamId, f.team]]),
    capturedTeams: new Map([[teamId, f.team]]),
    entries: f.entries,
    launches: new Map([[teamId, f.launch]]),
    retainedLaunches: new Map([
      [runtimeDigest({ teamId, launchId: 'TEST-run' }), { team: f.team, launch: f.launch }],
    ]),
    runtime: f.runtime,
    interactionControls,
    principalId,
    hostIncarnation: 'TEST-host',
    isSealed: () => false,
    assertWriter() {},
    kick() {},
    async dispatchSettled() {},
    async closeEndpoint() {},
    rekey() {
      assert.fail('Stop cannot adopt a new binding');
    },
    // Production also authorizes reads of retained launch history; this fixture Runtime only
    // authorizes current roster members, so its projection reads the same record directly.
    projection: (entry, record, binding = entry.binding) =>
      projectRuntimeMember({
        entry,
        record,
        binding,
        runtime: { readSession: (value) => f.runtime.readCapturedSession(value) },
        isCurrent: () => false,
      }),
    activityProjection() {
      assert.fail('Stop does not read activity');
    },
  });
  const stop = (memberId: string, expectedGeneration?: string, principalId = 'profile-admin') =>
    executeCapturedRuntimeControl(
      options(principalId),
      teamId,
      'stop',
      { memberId, ...(expectedGeneration === undefined ? {} : { expectedGeneration }) },
      `TEST-stop-${memberId}`
    );
  const leaveRoster = (name: string) =>
    f.store.fenced(() => {
      const state = f.store.read<OwnerState>('state.json')!;
      state.members = state.members.filter((row) => row.name !== name);
      f.store.write('state.json', state);
    });
  try {
    // Published live removal: the launch keeps bob's exact binding as history, the Team does not.
    const journal = f.launch.liveMembership((read) =>
      f.owner.withLaunchAuthority('profile-admin', 'control', read)
    );
    const source = journal.inspect('B').member!;
    const intent: LiveLaunchIntent = {
      commandId: 'TEST-live-remove',
      requestDigest: '1'.repeat(64),
      originalFingerprint: '2'.repeat(64),
      authorityRevision: 1,
      principalId: 'profile-admin',
      launchId: 'TEST-run',
      sourceCaptureDigest: '3'.repeat(64),
      expectedRevision: '4'.repeat(64),
      hostIncarnation: 'TEST-host',
      cutoff: Date.now() + 100_000,
      kind: 'remove',
      memberId: 'B',
      source,
      previous: source,
    };
    assert.equal(journal.begin(intent), true);
    journal.publish(intent.commandId, '5'.repeat(64));
    leaveRoster('bob');
    const generation = removed.binding.generation;
    assert.equal(
      f.launch.read().members.find((row) => row.memberId === 'B')?.binding?.generation,
      generation,
      'the launch snapshot still names the removed generation'
    );
    assert.equal(
      f.owner.authorizeRuntimeAccess('profile-admin', removed.binding, 'control'),
      false
    );

    await assert.rejects(
      stop('B', generation),
      { code: 'forbidden' },
      'a still attached generation is never settled by the removal record alone'
    );
    assert.equal(f.runtime.readCapturedSession(removed.binding).attached, true);
    assert.equal(f.drivers.get('B:1')!.closed, 0, 'the refused Stop has no Runtime effect');

    // The removal itself closes and releases its target before publication.
    await f.runtime.stopCapturedSession(removed.binding);
    const released = f.runtime.readCapturedSession(removed.binding);
    const receipt = await stop('B', generation);
    assert.deepEqual(
      receipt && typeof receipt === 'object' && !Array.isArray(receipt)
        ? {
            memberId: receipt.memberId,
            generation: receipt.generation,
            phase: receipt.phase,
            custody: receipt.custody,
            attached: receipt.attached,
          }
        : receipt,
      { memberId: 'B', generation, phase: 'closed', custody: 'released', attached: false }
    );
    assert.deepEqual(await stop('B', generation), receipt, 'a replayed Stop is the same receipt');
    assert.deepEqual(f.runtime.readCapturedSession(removed.binding), released);
    assert.equal(f.drivers.get('B:1')!.closed, 1);

    await assert.rejects(
      stop('B', generation, 'TEST-other-A-grant'),
      { code: 'forbidden' },
      'the receipt still needs the Team admin authority an ordinary Stop needs'
    );
    await assert.rejects(stop('B'), { code: 'forbidden' }, 'only the exact removed generation');
    await assert.rejects(stop('B', 'TEST-other-generation'), { code: 'conflict' });

    // Leaving the roster without a recorded removal is not a release proof.
    await f.runtime.stopCapturedSession(unrecorded.binding);
    leaveRoster('alice');
    await assert.rejects(stop('A', unrecorded.binding.generation), { code: 'forbidden' });
  } finally {
    interactionControls.seal();
    for (const entry of f.entries.values()) await f.runtime.stopCapturedSession(entry.binding);
  }
});
