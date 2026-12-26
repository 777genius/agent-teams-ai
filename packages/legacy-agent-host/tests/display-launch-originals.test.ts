import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import { noteOriginalWrite, verificationBarrier } from '../dist/adapters/fs/verificationPass.js';
import { withDisplayRead } from '../dist/composition/displayReadCache.js';
import { installRuntimeTeamLaunchMetadata } from '../dist/composition/retainedRuntimeCapture.js';
import { assertRuntimeRosterReleased } from '../dist/composition/runtimeControlAuthority.js';
import { RuntimeTeamCaptures } from '../dist/composition/RuntimeTeamCaptures.js';
import { RuntimeOwnerError } from '../dist/runtime/contracts.js';
import { TeamLaunchOwner } from '../dist/team-launch/TeamLaunchOwner.js';
import { eventually, goalHost, success } from './fixtures/autonomous-goal-host.ts';

type Install = Parameters<typeof installRuntimeTeamLaunchMetadata>;
type Launch = { launchId: string; rosterRevision: string };
type RpcResult = { ok: boolean; code?: string; outcome?: string; reason?: string };

/** A retained launch installed through the actual metadata path; its original guard is captured. */
function retainedLaunch(launchId = 'TEST-launch') {
  const counts = { originals: 0, writer: 0 };
  let failOriginals = false,
    failWriter = false;
  let guard: (() => void) | undefined;
  const team = {
    launchId,
    definition: { binding: { teamId: 'TEST-team' }, scope: { runId: 'TEST-run' } },
  } as unknown as Install[1];
  installRuntimeTeamLaunchMetadata(
    {
      retainedLaunches: new Map(),
      capturedTeams: new Map(),
      launches: new Map(),
      profile: { owner: { storageRoot: '/TEST-root' }, principalId: 'TEST-principal' },
      hostIncarnation: 'TEST-host',
      assertWriter() {
        counts.writer++;
        if (failWriter) throw new Error('TEST-writer');
      },
      inventory: {
        readObservations: () => [],
        assertOriginals(teamId: string, launch: string) {
          assert.equal(teamId, 'TEST-team');
          assert.equal(launch, launchId);
          counts.originals++;
          if (failOriginals) throw new Error('TEST-original');
        },
      },
    } as unknown as Install[0],
    team,
    false,
    ((options: { assertOriginal(): void }) => {
      guard = options.assertOriginal;
      return {};
    }) as unknown as Install[3]
  );
  assert(guard, 'the launch factory received the original guard');
  return {
    counts,
    guard,
    failOriginals(value: boolean) {
      failOriginals = value;
    },
    failWriter(value: boolean) {
      failWriter = value;
    },
  };
}

test('one display read checks a retained launch original once; every other check runs it', async () => {
  const launch = retainedLaunch();
  launch.guard();
  launch.guard();
  assert.equal(launch.counts.originals, 2, 'actions and public reads always check the captures');
  withDisplayRead(() => {
    for (let index = 0; index < 6; index++) launch.guard();
  });
  assert.equal(launch.counts.originals, 3, 'the launch loads of one display read share one check');
  assert.equal(launch.counts.writer, 8, 'the writer lease is checked on every call');
  withDisplayRead(() => launch.guard());
  withDisplayRead(() => launch.guard());
  assert.equal(launch.counts.originals, 5, 'every later display read checks again');
  let later: Promise<void> | undefined;
  withDisplayRead(() => {
    launch.guard();
    later = (async () => {
      await null;
      launch.guard();
    })();
  });
  await later;
  assert.equal(launch.counts.originals, 7, 'work after an await is outside the display read');
  const other = retainedLaunch('TEST-other-launch');
  withDisplayRead(() => {
    launch.guard();
    other.guard();
    other.guard();
  });
  assert.equal(launch.counts.originals, 8);
  assert.equal(other.counts.originals, 1, 'another retained launch keeps its own verdict');
});

test('a write, a failure or a refused writer inside a display read is never covered by its verdict', () => {
  const launch = retainedLaunch();
  withDisplayRead(() => {
    launch.guard();
    noteOriginalWrite();
    launch.guard();
    verificationBarrier();
    launch.guard();
    launch.guard();
  });
  assert.equal(launch.counts.originals, 3, 'an in-process authority write invalidates the verdict');
  launch.counts.originals = 0;
  withDisplayRead(() => {
    launch.failOriginals(true);
    assert.throws(() => launch.guard(), /TEST-original/);
    launch.failOriginals(false);
    launch.guard();
    launch.guard();
  });
  assert.equal(launch.counts.originals, 2, 'a failed check is never remembered');
  withDisplayRead(() => {
    launch.guard();
    launch.failWriter(true);
    assert.throws(() => launch.guard(), /TEST-writer/, 'a lost writer lease refuses every call');
    launch.failWriter(false);
  });
});

test('two retained launches of one Team keep their own verdicts inside one display read', () => {
  const healthy = retainedLaunch('TEST-launch-a'),
    failing = retainedLaunch('TEST-launch-b');
  withDisplayRead(() => {
    healthy.guard();
    failing.failOriginals(true);
    assert.throws(() => failing.guard(), /TEST-original/);
    healthy.guard();
    assert.throws(
      () => failing.guard(),
      /TEST-original/,
      'a refused launch is checked and refused again'
    );
  });
  assert.equal(
    healthy.counts.originals,
    1,
    'the healthy launch keeps its verdict for the rest of the read'
  );
  assert.equal(failing.counts.originals, 2);
  failing.failOriginals(false);
  withDisplayRead(() => {
    healthy.guard();
    failing.guard();
  });
  assert.equal(healthy.counts.originals, 2, 'the next display read checks both launches');
  assert.equal(failing.counts.originals, 3);
});

test('a released proof never runs inside a display read', () => {
  let reached = 0;
  const ports = {} as Parameters<typeof assertRuntimeRosterReleased>[0];
  const input = {
    assertCurrent() {
      reached++;
      throw new Error('TEST-proof-reached');
    },
  } as unknown as Parameters<typeof assertRuntimeRosterReleased>[1];
  assert.throws(
    () => withDisplayRead(() => assertRuntimeRosterReleased(ports, input)),
    (error) => error instanceof RuntimeOwnerError && error.code === 'hold'
  );
  assert.equal(reached, 0, 'the proof is refused before it reads anything');
  assert.throws(() => assertRuntimeRosterReleased(ports, input), /TEST-proof-reached/);
});

/** A launched Team after a Host restart: its launch is retained and checked against its captures. */
async function retainedHost(t: TestContext, cleanup?: 'failed') {
  const f = await goalHost(t, cleanup ? { cleanup } : {});
  success(await f.rpc('team.launch.capture', { initial: true }, 'TEST-retained-initial'));
  const initial = success<Launch>(await f.rpc('team.launch.read', {}));
  success(
    await f.rpc(
      'team.launch.start',
      {
        launchId: initial.launchId,
        rosterRevision: initial.rosterRevision,
        configuration: { members: [{ memberId: 'lead-id', model: 'TEST-retained-model' }] },
      },
      'TEST-retained-start'
    )
  );
  await eventually(
    () => f.opens() === 2 && f.session().ready && f.session('worker').ready,
    'the lead and worker are ready'
  );
  await f.restart();
  const assertOriginals = RuntimeTeamCaptures.prototype.assertOriginals;
  const originals = t.mock.method(RuntimeTeamCaptures.prototype, 'assertOriginals');
  const checked = async (method: string, payload: unknown) => {
    const before = originals.mock.callCount();
    const result = (await f.rpc(method, payload)) as RpcResult;
    return { result, checks: originals.mock.callCount() - before };
  };
  return { f, launchId: initial.launchId, assertOriginals, originals, checked };
}

test('a restarted Host checks retained originals once per read fence and again for later operations', async (t) => {
  const r = await retainedHost(t);
  for (const [method, payload] of [
    ['team.launch.read', {}],
    ['team.launch.configuration.read', {}],
    ['team.changes.read', {}],
    ['team.messages.page', {}],
    ['team.lead.activity.read', {}],
    ['team.activity.logs.read', { memberName: 'lead' }],
    ['team.activity.logs.read', { memberName: 'worker' }],
    ['team.activity.stats.read', { memberName: 'worker' }],
  ] as const) {
    const { result, checks } = await r.checked(method, payload);
    assert.equal(result.ok, true, `${method}: ${JSON.stringify(result)}`);
    assert.equal(checks, 1, `${method} checks the retained captures once for both members`);
  }
  // These are not display reads, but each read owns a Team fence whose unchanged loads share a
  // successful original check. Every later operation opens a fresh region.
  for (const [method, payload] of [
    ['team.launch.read', { requireReleased: true }],
    ['team.launch.restorations.read', { launchId: r.launchId }],
  ] as const) {
    const { result, checks } = await r.checked(method, payload);
    assert.equal(result.ok, true, `${method}: ${JSON.stringify(result)}`);
    assert.equal(checks, 1, `${method} checks the captures in its own read fence`);
  }
  const current = success<Launch>(await r.f.rpc('team.launch.read', {}));
  // An action is never a display read, even when it is refused: every one of its loads is checked.
  const retry = await r.checked('team.launch.retry', {
    launchId: current.launchId,
    rosterRevision: current.rosterRevision,
    memberIds: ['worker-id'],
    attemptId: 'TEST-retained-retry',
  });
  assert.ok(
    retry.checks > 6,
    `the retry checks the captures on all of its loads: ${JSON.stringify(retry)}`
  );

  // A launch write inside a display read is refused; the same write in a released proof read is not.
  const read = TeamLaunchOwner.prototype.read;
  t.mock.method(
    TeamLaunchOwner.prototype,
    'read',
    function (this: TeamLaunchOwner, ...args: Parameters<typeof read>) {
      const value = read.apply(this, args);
      const owner = this as unknown as {
        options: { store: { fenced<T>(run: () => T): T } };
        load(): unknown;
        write(record: unknown): void;
      };
      owner.options.store.fenced(() => owner.write(owner.load()));
      return value;
    }
  );
  assert.deepEqual((await r.checked('team.launch.read', {})).result, {
    ok: false,
    code: 'hold',
    outcome: 'unknown',
    reason: 'display-read-write',
  });
  assert.equal((await r.checked('team.launch.read', { requireReleased: true })).result.ok, true);
});

test('a retained original refused outside a display read is never revived by a display read', async (t) => {
  const r = await retainedHost(t, 'failed');
  r.originals.mock.mockImplementationOnce(() => {
    throw new Error('TEST original refused');
  });
  const refused = await r.checked('team.launch.restorations.read', { launchId: r.launchId });
  assert.equal(refused.result.code, 'hold');
  assert.equal(refused.checks, 1);
  const display = await r.checked('team.launch.read', {});
  assert.deepEqual(display.result, {
    ok: false,
    code: 'hold',
    outcome: 'unknown',
    reason: 'original-lost',
  });
  assert.equal(
    display.checks,
    0,
    'the lost original is refused before any verdict or capture check'
  );
});

test('a retained original refused inside a display read stays refused by the next one', async (t) => {
  const r = await retainedHost(t, 'failed');
  r.originals.mock.mockImplementationOnce(() => {
    throw new Error('TEST original refused');
  });
  const first = await r.checked('team.launch.read', {});
  assert.equal(first.result.code, 'hold');
  const next = await r.checked('team.launch.read', {});
  assert.deepEqual(next.result, {
    ok: false,
    code: 'hold',
    outcome: 'unknown',
    reason: 'original-lost',
  });
  assert.equal(next.checks, 0);
});

test('a capture replaced after its one check in a display read is refused by the next read', async (t) => {
  const r = await retainedHost(t, 'failed');
  let replaced = false;
  r.originals.mock.mockImplementation(function (
    this: RuntimeTeamCaptures,
    ...args: Parameters<RuntimeTeamCaptures['assertOriginals']>
  ) {
    if (replaced) throw new Error('TEST capture replaced');
    r.assertOriginals.apply(this, args);
    // The original changes right after the read's only physical check.
    replaced = true;
  });
  const first = await r.checked('team.activity.logs.read', { memberName: 'worker' });
  assert.equal(first.result.ok, true, 'the same display read keeps its completed verdict');
  assert.equal(first.checks, 1);
  const next = await r.checked('team.launch.read', {});
  assert.equal(next.result.code, 'hold', 'the next display read checks the original again');
  assert.equal(next.checks, 1);
});
