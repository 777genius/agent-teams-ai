import assert from 'node:assert/strict';
import { test } from 'node:test';
import { settleColdLiveRosterUpdate } from '../dist/composition/settleUncontinuedLiveRoster.js';
import { runtimeDigest } from '../dist/runtime/identity.js';

type Parameters3 = Parameters<typeof settleColdLiveRosterUpdate>;

/** Durable rows of one interrupted member edit; every case removes exactly one piece of its proof. */
function fixture(published: boolean) {
  const commandId = 'TEST-edit', principalId = 'TEST-user', launchId = 'TEST-launch', teamId = 'TEST-team';
  const effects: string[] = [];
  const shared = { requestDigest: 'request', authorityRevision: 1, launchId,
    sourceCaptureDigest: runtimeDigest(null), hostIncarnation: 'TEST-old-host', cutoff: 1 };
  const row = { commandId, principalId, fingerprint: 'fingerprint', revision: 'new-revision', liveMembership: {
    ...shared, phase: published ? 'published' : 'preparing', delta: { kind: 'update', targetId: 'bob-id' },
    input: { expectedRevision: 'old-revision' }, ...(published ? { publication: {} } : {}) } };
  const launch: Record<string, unknown> = { phase: published ? 'selected' : 'captured', capture: {},
    selected: { binding: { generation: 'TEST-target' } }, ...(published ? { rosterRevision: 'new-revision' } : {}),
    intent: { ...shared, commandId, principalId, originalFingerprint: 'fingerprint',
      expectedRevision: 'old-revision', memberId: 'bob-id', kind: 'update' } };
  const attempt = { attemptId: `live-${runtimeDigest(commandId)}`, claimed: published };
  const observed: { attached: boolean; record?: { phase: string; custody: string } } = { attached: false,
    ...(published ? { record: { phase: 'closed', custody: 'released' } } : {}) };
  const team = { definition: { binding: { teamId } } }, state = { host: 'TEST-new-host' };
  const owner = { retained: () => [row], original: () => row,
    complete: () => { effects.push('team-complete'); }, rejectReleased: () => { effects.push('team-reject'); } };
  const live = { inspect: () => ({ history: [launch], attempts: [attempt] }),
    failUnclaimed: () => { effects.push('launch-fail'); }, rejectReleased: () => { effects.push('launch-reject'); } };
  const settle = () => {
    settleColdLiveRosterUpdate({
      profile: { principalId }, hostIncarnation: state.host, teams: new Map([[teamId, team]]),
      capturedTeams: new Map([[teamId, team]]), assertCurrent() {}, onProgress() {},
      retainedLaunches: new Map([[runtimeDigest({ teamId, launchId }), { team, launch: { liveMembership: () => live } }]]),
      runtime: { readCapturedSession: () => observed },
    } as unknown as Parameters3[0], team as unknown as Parameters3[1], owner as unknown as Parameters3[2]);
    return effects;
  };
  return { launch, attempt, observed, state, settle };
}
type Fixture = ReturnType<typeof fixture>;

test('an interrupted edit with its complete proof is settled in Launch before Team', () => {
  assert.deepEqual(fixture(true).settle(), ['launch-fail', 'team-complete']);
  assert.deepEqual(fixture(false).settle(), ['launch-reject', 'team-reject']);
});

const missing: Record<string, [published: boolean, change: (f: Fixture) => void]> = {
  'published target is not released': [true, f => { f.observed.record = { phase: 'held', custody: 'unknown' }; }],
  'published target closed without released custody': [true, f => { f.observed.record = { phase: 'closed', custody: 'unknown' }; }],
  'published target is still attached': [true, f => { f.observed.attached = true; }],
  'published target was claimed and has no record': [true, f => { delete f.observed.record; }],
  'published Launch row is not selected': [true, f => { f.launch.phase = 'captured'; }],
  'published Launch row has another revision': [true, f => { f.launch.rosterRevision = 'other'; }],
  'the same Host still owns the edit': [false, f => { f.state.host = 'TEST-old-host'; }],
  'a planned worktree has no complete capture': [false, f => { f.launch.worktree = {}; delete f.launch.capture; delete f.launch.selected; }],
  'an unpublished target has a session record': [false, f => { f.observed.record = { phase: 'closed', custody: 'released' }; }],
  'an unpublished target was claimed': [false, f => { f.attempt.claimed = true; }],
};
for (const [name, [published, change]] of Object.entries(missing))
  test(`an interrupted edit stays held when ${name}`, () => {
    const f = fixture(published);
    change(f);
    assert.deepEqual(f.settle(), []);
  });
