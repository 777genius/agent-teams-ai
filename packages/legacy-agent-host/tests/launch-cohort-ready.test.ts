import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixture } from './native-member-actions-fixture.ts';
import { runtimeDigest as digest } from '../dist/runtime/identity.js';
import { TeamLaunchOwner } from '../dist/team-launch/TeamLaunchOwner.js';
import { retainLaunchCohortReady, validateLaunchCohortReady } from '../dist/team-launch/launchCohortReady.js';
import { readHostProjectBoardReadiness } from '../dist/composition/readHostProjectBoardReadiness.js';
import type { TeamLaunchRecord } from '../dist/team-launch/contracts.js';
import type { TeamHostProfile } from '../dist/composition/teamHostProfile.js';

const path = `launches/${digest('TEST-run')}.json`;
const tick = () => new Promise<void>(done => setImmediate(done));
const record = (f: Awaited<ReturnType<typeof fixture>>) => f.store.read<TeamLaunchRecord>(path)!;
function board(f: Awaited<ReturnType<typeof fixture>>) {
  const profile: TeamHostProfile = { schemaVersion: 1, principalId: 'profile-admin', teams: [],
    owner: { ownerId: 'TEST-backend', profileId: 'TEST-profile', revision: 'TEST-revision', storageRoot: f.root,
      protocolVersion: 1, buildId: 'TEST-build', nodeSha256: 'a'.repeat(64), hostEntrySha256: 'b'.repeat(64) } };
  return () => readHostProjectBoardReadiness({ profile, assertCurrent() {} }, f.team);
}
async function start(f: Awaited<ReturnType<typeof fixture>>) {
  f.launch.start('TEST-cohort-start');
  for (let index = 0; index < 4; index++) await tick();
  f.launch.refresh();
}

test('aggregate board witness refuses disjoint member readiness and does not qualify from a read', async t => {
  const ready = new Set(['L']), f = await fixture(t, true, { now: () => 1000, ready });
  await start(f);
  for (const member of ['A', 'B']) { ready.clear(); ready.add(member); f.launch.refresh(); }
  assert.ok(record(f).members.every(member => member.attempts.at(-1)!.everReady));
  assert.equal(record(f).cohortReady, undefined);
  assert.equal(board(f)(), false);
  for (const member of ['L', 'A', 'B']) ready.add(member);
  assert.equal(f.launch.read().status, 'ready');
  assert.equal(record(f).cohortReady, undefined, 'readonly live summary cannot publish history');
  f.launch.refresh();
  assert.equal(board(f)(), true);
  const original = record(f), bytes = JSON.stringify(original);
  assert.equal(board(f)(), true);
  assert.equal(JSON.stringify(record(f)), bytes, 'board GET has no persistence effect');
  for (const change of [
    (value: TeamLaunchRecord) => { value.cohortReady!.members.pop(); },
    (value: TeamLaunchRecord) => { value.cohortReady!.members[0]!.bindingDigest = 'f'.repeat(64); },
    (value: TeamLaunchRecord) => { value.definition.capture = { commandId: 'TEST-foreign-capture' }; value.fingerprint = digest(value.definition); },
    (value: TeamLaunchRecord) => { value.cohortReady!.hostIncarnation = 'TEST-foreign-host'; },
  ]) {
    const poisoned = structuredClone(original); change(poisoned); f.store.write(path, poisoned);
    assert.throws(() => board(f)(), { code: 'hold' });
    f.store.write(path, original);
  }
  const projected = structuredClone(original); delete projected.cohortReady;
  for (const change of [
    (value: TeamLaunchRecord) => { value.definition.members[0]!.binding!.generation = 'TEST-replaced'; },
    (value: TeamLaunchRecord) => { value.members[0]!.currentAttemptId = 'TEST-replaced'; },
  ]) {
    const current = structuredClone(projected); change(current);
    retainLaunchCohortReady(current, projected, 'TEST-host');
    assert.equal(current.cohortReady, undefined, 'late observation cannot qualify a replacement');
  }
});

test('a never-ready first launch remains incomplete after its original deadline', async t => {
  let now = 1000;
  const f = await fixture(t, true, { now: () => now, ready: new Set() });
  await start(f); now += 11000; f.launch.refresh();
  assert.equal(f.launch.read().status, 'failed');
  assert.equal(record(f).cohortReady, undefined);
  assert.equal(board(f)(), false);
});

test('one qualified original cohort survives failed member restart, later addition, Stop and cold read', async t => {
  let now = 1000;
  const ready = new Set(['L', 'A', 'B']), f = await fixture(t, true, { now: () => now, ready });
  await start(f);
  const original = structuredClone(record(f).cohortReady); assert.ok(original);
  const request = f.request('TEST-cohort-restart');
  await f.call('prepare', request.commandId, request.body);
  ready.delete('A');
  await f.call('execute', request.commandId, request.body);
  now += 11000; f.launch.refresh();
  assert.equal(f.launch.read().members.find(member => member.memberId === 'A')!.attempt.status, 'failed');
  assert.equal(board(f)(), true);
  f.launch.appendExpectedNativeMember({ commandId: 'TEST-later-add', inputAuthority: 'a'.repeat(64),
    rosterRevision: 'b'.repeat(64), capture: {}, member: {
      memberId: 'D', binding: { backendId: 'TEST-backend', teamId: 'TEST-team', runId: 'TEST-run', memberId: 'D', generation: 'TEST-D' },
      configurationDigest: 'c'.repeat(64), contextDigest: 'd'.repeat(64), configRevision: 'TEST-D', skipped: false, timeoutMs: 1000,
    } }, operation => f.owner.withLaunchAuthority('profile-admin', 'control', operation));
  validateLaunchCohortReady(record(f));
  assert.equal(board(f)(), true);
  for (const entry of f.entries.values()) await f.runtime.stopSession(entry.binding);
  f.launch.refresh(); f.launch.seal();
  const cold = TeamLaunchOwner.reopenOriginal({ launchId: 'TEST-run', hostIncarnation: 'TEST-cold', store: f.store,
    assertOriginal() {}, authorized: (action, operation) => f.owner.withLaunchAuthority('profile-admin', action, operation),
    runtime: { read: () => ({ attached: false, nativeReady: false }), async open() { assert.fail('readonly cold owner must not launch'); } } });
  assert.ok(cold); assert.notEqual(cold.read().status, 'ready'); cold.refresh();
  assert.deepEqual(record(f).cohortReady, original);
  assert.equal(board(f)(), true);
});
