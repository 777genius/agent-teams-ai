import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { OpenCodeV2ManagementHost } from '../dist/adapters/providers/OpenCodeV2ManagementHost.js';
import { OpenCodeCatalogReadLanes } from '../dist/composition/OpenCodeCatalogReadLanes.js';
import { ProviderManagementCoordinator } from '../dist/composition/ProviderManagementCoordinator.js';
import { openCodeV2CatalogRequestKey, readOpenCodeV2CatalogLane } from '../dist/composition/readOpenCodeV2CatalogLane.js';
import { retainOpenCodeV2CatalogResultGuard } from '../dist/adapters/providers/openCodeV2CatalogResultGuards.js';
import type { ProviderManagementOperationPorts } from '../dist/composition/createProviderManagementMethods.js';
import type { ProviderManagementCatalog } from '../dist/management/contracts.js';
import type { OpenCodeManagementProfile } from '../dist/management/profile.js';
import { openCodeManagementProfileSchema } from '../dist/management/profile.js';

type Result = { read: number; nested: { values: string[] } };
type Gate = ReturnType<typeof Promise.withResolvers<void>>;

function lanes() {
  const owner = new OpenCodeCatalogReadLanes<string, Result>();
  type Read = { profile: string; deadline: number; observe: unknown; gate: Gate; fail?: Error };
  const reads: Read[] = [];
  const events: string[] = [];
  // Deadlines are relative to a far base so no participant timer fires unless a test asks for it.
  const base = Date.now() + 600_000;
  const physical = (profile: string, deadline: number, observe: unknown) => {
    const row: Read = { profile, deadline: deadline - base, observe, gate: Promise.withResolvers<void>() };
    reads.push(row);
    const read = reads.length;
    return row.gate.promise.then(() => {
      if (row.fail) throw row.fail;
      return { read, nested: { values: ['TEST-' + read] } };
    });
  };
  const participant = (name: string, deadline: number,
    options: { refuseStart?: Error; refuseFinish?: Error; absoluteDeadline?: number } = {}) => ({
    start: () => {
      events.push(name + ':start');
      if (options.refuseStart) throw options.refuseStart;
      return { profile: 'TEST-profile:' + name, deadline: options.absoluteDeadline ?? base + deadline, observe: () => name };
    },
    expired: () => new Error('TEST expired:' + name),
    finish: (result: Result) => {
      events.push(name + ':finish:' + result.read);
      if (options.refuseFinish) throw options.refuseFinish;
    },
  });
  const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); };
  return { owner, reads, events, physical, participant, flush };
}

test('identical requests waiting in a lane share one physical read and receive separate copies', async () => {
  const f = lanes();
  const blocker = f.owner.read('lane', 'mode-a', f.participant('blocker', 100), f.physical);
  await f.flush();
  const first = f.owner.read('lane', 'mode-b', f.participant('first', 300), f.physical);
  const second = f.owner.read('lane', 'mode-b', f.participant('second', 200), f.physical);
  assert.deepEqual([blocker.joined, first.joined, second.joined], [false, false, true]);
  f.reads[0]!.gate.resolve();
  await blocker.result;
  await f.flush();
  assert.equal(f.reads.length, 2, 'the identical waiting request joins instead of reading again');
  assert.equal(f.reads[1]!.deadline, 300, 'a shorter joined deadline never cuts the shared read short');
  assert.equal(f.reads[1]!.profile, 'TEST-profile:first');
  assert.equal((f.reads[1]!.observe as () => string)(), 'first', 'only the latest-deadline participant observes read stages');
  f.reads[1]!.gate.resolve();
  const [a, b] = await Promise.all([first.result, second.result]);
  assert.deepEqual(a, { read: 2, nested: { values: ['TEST-2'] } });
  assert.deepEqual(b, a);
  assert.notEqual(a, b, 'participants never share one result object');
  assert.notEqual(a.nested, b.nested, 'the copy is deep');
  assert.deepEqual(f.events.filter(event => event.includes(':finish:')), ['blocker:finish:1', 'first:finish:2', 'second:finish:2']);
});

test('a started read and a completed read are never handed to a later identical request', async () => {
  const f = lanes();
  const running = f.owner.read('lane', 'mode', f.participant('running', 100), f.physical);
  await f.flush();
  assert.equal(f.reads.length, 1);
  const late = f.owner.read('lane', 'mode', f.participant('late', 100), f.physical);
  assert.equal(late.joined, false, 'a read that already started is older than this admission');
  f.reads[0]!.gate.resolve();
  assert.equal((await running.result).read, 1);
  await f.flush();
  assert.equal(f.reads.length, 2, 'the late request waits for the lane and reads again');
  f.reads[1]!.gate.resolve();
  assert.equal((await late.result).read, 2);
  const after = f.owner.read('lane', 'mode', f.participant('after', 100), f.physical);
  assert.equal(after.joined, false);
  await f.flush();
  f.reads[2]!.gate.resolve();
  assert.equal((await after.result).read, 3, 'no result cache and no freshness window');
  assert.equal(f.reads.length, 3);
});

test('a failed read reaches only its own participants and the next request reads again', async () => {
  const f = lanes();
  const blocker = f.owner.read('lane', 'other', f.participant('blocker', 100), f.physical);
  await f.flush();
  const first = f.owner.read('lane', 'mode', f.participant('first', 100), f.physical);
  const second = f.owner.read('lane', 'mode', f.participant('second', 100), f.physical);
  const failure = new Error('TEST read failed');
  const rejected = [first, second].map(row => assert.rejects(row.result, error => error === failure));
  f.reads[0]!.gate.resolve();
  await blocker.result;
  await f.flush();
  f.reads[1]!.fail = failure;
  f.reads[1]!.gate.resolve();
  await Promise.all(rejected);
  const retry = f.owner.read('lane', 'mode', f.participant('retry', 100), f.physical);
  assert.equal(retry.joined, false, 'the error is not cached');
  await f.flush();
  assert.equal(f.reads.length, 3);
  f.reads[2]!.gate.resolve();
  assert.equal((await retry.result).read, 3);
});

test('different modes and different lanes never join', async () => {
  const f = lanes();
  const blocker = f.owner.read('lane-a', 'blocker', f.participant('blocker', 100), f.physical);
  await f.flush();
  const directory = f.owner.read('lane-a', 'directory', f.participant('directory', 100), f.physical);
  const models = f.owner.read('lane-a', 'include-models', f.participant('models', 100), f.physical);
  const otherLane = f.owner.read('lane-b', 'directory', f.participant('other-lane', 100), f.physical);
  assert.deepEqual([directory.joined, models.joined, otherLane.joined], [false, false, false]);
  await f.flush();
  assert.deepEqual(f.reads.map(read => read.profile), ['TEST-profile:blocker', 'TEST-profile:other-lane'],
    'another lane is not serialized behind this one');
  f.reads[1]!.gate.resolve();
  f.reads[0]!.gate.resolve();
  await Promise.all([blocker.result, otherLane.result]);
  await f.flush();
  f.reads[2]!.gate.resolve();
  await f.flush();
  f.reads[3]!.gate.resolve();
  assert.deepEqual((await Promise.all([directory.result, models.result])).map(row => row.read), [3, 4]);
  assert.deepEqual(openCodeV2CatalogRequestKey({ profileId: 'p', configRevision: 'c' }),
    openCodeV2CatalogRequestKey({ profileId: 'p', configRevision: 'c', providerId: undefined }));
  const keys = [
    { profileId: 'p', configRevision: 'c' },
    { profileId: 'p', configRevision: 'c', includeModels: false },
    { profileId: 'p', configRevision: 'c', includeModels: true },
    { profileId: 'p', configRevision: 'c', providerId: 'x' },
    { profileId: 'p', configRevision: 'c', providerId: 'x', includeModels: true },
    { profileId: 'p', configRevision: 'd' },
    { profileId: 'q', configRevision: 'c' },
  ].map(openCodeV2CatalogRequestKey);
  assert.equal(new Set(keys).size, keys.length, 'only byte-identical requests share a key');
  assert.equal(openCodeV2CatalogRequestKey({ includeModels: true, configRevision: 'c', profileId: 'p' }),
    openCodeV2CatalogRequestKey({ profileId: 'p', configRevision: 'c', includeModels: true }), 'field order is not identity');
  assert.equal(openCodeV2CatalogRequestKey({ profileId: 'p', configRevision: 'c', runtimeOnly: true }),
    openCodeV2CatalogRequestKey({ profileId: 'p', configRevision: 'c' }), 'the V2 read ignores runtimeOnly, so it is one read');
});

test('one participant refusing at start or delivery does not cancel the read for the others', async () => {
  const f = lanes();
  const blocker = f.owner.read('lane', 'blocker', f.participant('blocker', 100), f.physical);
  await f.flush();
  const expired = new Error('TEST expired'), stale = new Error('TEST stale');
  const leader = f.owner.read('lane', 'mode', f.participant('leader', 500, { refuseStart: expired }), f.physical);
  const joiner = f.owner.read('lane', 'mode', f.participant('joiner', 400), f.physical);
  const refused = f.owner.read('lane', 'mode', f.participant('refused', 300, { refuseFinish: stale }), f.physical);
  let leaderSettled = false;
  const leaderRejected = assert.rejects(leader.result, error => error === expired).then(() => { leaderSettled = true; });
  const refusedRejected = assert.rejects(refused.result, error => error === stale);
  f.reads[0]!.gate.resolve();
  await blocker.result;
  await f.flush();
  assert.equal(f.reads.length, 2, 'the remaining participants still read');
  assert.equal(f.reads[1]!.profile, 'TEST-profile:joiner', 'a refused leader does not choose the read');
  assert.equal(f.reads[1]!.deadline, 400, 'a refused participant deadline does not set the read deadline');
  assert.equal((f.reads[1]!.observe as () => string)(), 'joiner', 'a refused leader does not observe read stages');
  assert.equal(leaderSettled, true, 'a refused participant does not wait for the others\' read');
  f.reads[1]!.gate.resolve();
  await leaderRejected;
  await refusedRejected;
  assert.deepEqual(f.events.filter(event => event.includes(':finish:')),
    ['blocker:finish:1', 'joiner:finish:2', 'refused:finish:2'], 'a refused participant is never finished');
  assert.equal((await joiner.result).read, 2);
});

test('a short participant deadline stops only its own wait, never the shared read', async () => {
  const f = lanes();
  const blocker = f.owner.read('lane', 'blocker', f.participant('blocker', 100), f.physical);
  await f.flush();
  const short = f.owner.read('lane', 'mode', f.participant('short', 0, { absoluteDeadline: Date.now() + 30 }), f.physical);
  const long = f.owner.read('lane', 'mode', f.participant('long', 400), f.physical);
  assert.equal(long.joined, true);
  const shortRejected = assert.rejects(short.result, /TEST expired:short/);
  f.reads[0]!.gate.resolve();
  await blocker.result;
  await f.flush();
  assert.equal(f.reads.length, 2);
  assert.equal(f.reads[1]!.deadline, 400, 'the shared read keeps the long participant deadline');
  assert.equal((f.reads[1]!.observe as () => string)(), 'long',
    'stage diagnostics follow the participant still waiting, not the one that leaves first');
  await shortRejected;
  let longSettled = false;
  void long.result.finally(() => { longSettled = true; });
  await f.flush();
  assert.equal(longSettled, false, 'the long participant still waits for the shared read');
  f.reads[1]!.gate.resolve();
  assert.equal((await long.result).read, 2);
  assert.deepEqual(f.events.filter(event => event.includes(':finish:')), ['blocker:finish:1', 'long:finish:2'],
    'an expired participant is never finished');
});

test('a participant past its deadline is refused at delivery even when its timer has not fired yet', async t => {
  const f = lanes();
  const blocker = f.owner.read('lane', 'blocker', f.participant('blocker', 100), f.physical);
  await f.flush();
  const shortDeadline = Date.now() + 120_000;
  const short = f.owner.read('lane', 'mode', f.participant('short', 0, { absoluteDeadline: shortDeadline }), f.physical);
  const long = f.owner.read('lane', 'mode', f.participant('long', 400), f.physical);
  f.reads[0]!.gate.resolve();
  await blocker.result;
  await f.flush();
  assert.equal(f.reads.length, 2);
  // A long synchronous parse delays timers: the clock passes the deadline before the timer runs.
  t.mock.method(Date, 'now', () => shortDeadline);
  f.reads[1]!.gate.resolve();
  await assert.rejects(short.result, /TEST expired:short/);
  assert.equal((await long.result).read, 2);
  assert.deepEqual(f.events.filter(event => event.includes(':finish:')), ['blocker:finish:1', 'long:finish:2'],
    'a participant past its deadline never receives the result');
});

test('a read with no admitted participant never runs and the lane continues', async () => {
  const f = lanes();
  const blocker = f.owner.read('lane', 'blocker', f.participant('blocker', 100), f.physical);
  await f.flush();
  const first = new Error('TEST first'), second = new Error('TEST second');
  const a = f.owner.read('lane', 'mode', f.participant('a', 100, { refuseStart: first }), f.physical);
  const b = f.owner.read('lane', 'mode', f.participant('b', 100, { refuseStart: second }), f.physical);
  const rejected = [assert.rejects(a.result, error => error === first), assert.rejects(b.result, error => error === second)];
  f.reads[0]!.gate.resolve();
  await blocker.result;
  await Promise.all(rejected);
  assert.equal(f.reads.length, 1, 'nothing physical runs when every participant refused');
  const next = f.owner.read('lane', 'mode', f.participant('next', 100), f.physical);
  await f.flush();
  f.reads[1]!.gate.resolve();
  assert.equal((await next.result).read, 2);
  await Promise.all(f.owner.settled());
  assert.deepEqual(f.owner.settled(), [], 'settled lanes are released');
});

for (const change of ['none', 'queued-target', 'owner', 'target', 'proof', 'unguarded'] as const)
test(`joined catalog participants re-prove their delivery checks [${change}]`, async () => {
  const lanes = new OpenCodeCatalogReadLanes<OpenCodeManagementProfile, ProviderManagementCatalog>();
  const state = { owner: true, selection: 'TEST-selection-1', proof: true };
  const gate = Promise.withResolvers<void>();
  let reads = 0;
  const profile = { profileId: 'TEST-profile', configRevision: 'TEST-config', timeoutMs: 1000 } as OpenCodeManagementProfile;
  const ports = {
    v2CatalogReads: lanes,
    select: () => profile,
    credentialTarget: () => ({ profileId: 'TEST-profile', configRevision: 'TEST-config',
      selectionDigest: state.selection, resourceId: 'TEST-resource' }),
    assertCurrent: () => { if (!state.owner) throw new Error('TEST owner'); },
    readV2Catalog: async () => {
      reads++;
      await gate.promise;
      const result = { profileId: 'TEST-profile', configRevision: 'TEST-config', configuredDefaultModelId: null, providers: [] };
      if (change !== 'unguarded')
        retainOpenCodeV2CatalogResultGuard(result, () => { if (!state.proof) throw new Error('TEST proof'); });
      return result;
    },
  } as unknown as ProviderManagementOperationPorts;
  const blocker = Promise.withResolvers<void>();
  const blocking = lanes.read('TEST-profile', 'blocker', {
    start: () => ({ profile, deadline: Date.now() + 1000 }), finish: () => {}, expired: () => new Error('TEST expired'),
  }, async () => { await blocker.promise; return { profileId: 'TEST-profile', configRevision: 'TEST-config', configuredDefaultModelId: null, providers: [] }; });
  await Promise.resolve();
  const input = { profileId: 'TEST-profile', configRevision: 'TEST-config' };
  const deadline = Date.now() + 1000;
  const first = readOpenCodeV2CatalogLane(ports, input, profile, deadline);
  // The V2 read ignores runtimeOnly, so this request joins; it still re-proves its own checks.
  const second = readOpenCodeV2CatalogLane(ports, { ...input, runtimeOnly: true }, profile, deadline);
  if (change === 'queued-target') state.selection = 'TEST-selection-2';
  blocker.resolve();
  await blocking.result;
  for (let i = 0; i < 10 && reads === 0; i++) await Promise.resolve();
  if (change === 'queued-target') {
    const refused = await Promise.allSettled([first, second]);
    assert.deepEqual(refused.map(row => row.status), ['rejected', 'rejected'], 'each participant checks its own target at start');
    assert.equal(reads, 0, 'no native read starts for a changed target');
    return;
  }
  assert.equal(reads, 1);
  if (change === 'owner') state.owner = false;
  if (change === 'target') state.selection = 'TEST-selection-2';
  if (change === 'proof') state.proof = false;
  gate.resolve();
  const settled = await Promise.allSettled([first, second]);
  assert.equal(reads, 1, 'one physical read for both participants');
  if (change === 'none') {
    assert.deepEqual(settled.map(row => row.status), ['fulfilled', 'fulfilled']);
    return;
  }
  const expected = { owner: /TEST owner/, target: /./, proof: /TEST proof/, unguarded: /held/ }[change];
  assert.ok(expected);
  for (const row of settled) {
    assert.equal(row.status, 'rejected', 'every participant re-runs the ' + change + ' check');
    assert.match(String((row as PromiseRejectedResult).reason?.message ?? row), expected);
  }
});

function testProfile(root: string, profileId = 'TEST-profile') {
  return openCodeManagementProfileSchema.parse({
    provider: 'opencode', nativeGeneration: 'v2', protocolRevision: '2.1.4',
    profileId, configRevision: 'TEST-config', accountBinding: 'TEST-account',
    cwd: root, executable: { path: join(root, 'TEST-bun'), sha256: 'a'.repeat(64) },
    environment: Object.fromEntries(['HOME', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME']
      .map(key => [key, root])),
    endpoint: 'http://127.0.0.1:19332', timeoutMs: 1000,
    nativeModel: { providerId: 'TEST-provider', modelId: 'TEST-model' },
    embedded: { version: '2.1.4', platform: process.platform, arch: process.arch,
      directory: join(root, 'engine'), manifestSha256: 'b'.repeat(64), externalDirectory: 'deny' },
  });
}

test('the Host coordinator joins identical queued catalog requests per profile only', async t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-v2-catalog-single-flight-')));
  const profiles = ['TEST-profile', 'TEST-other'].map(profileId => {
    const cwd = join(root, profileId);
    mkdirSync(join(cwd, 'opencode'), { recursive: true, mode: 0o700 });
    writeFileSync(join(cwd, 'opencode/auth.json'), JSON.stringify({ 'TEST-provider': { type: 'api', key: 'TEST-key' } }), { mode: 0o600 });
    return testProfile(cwd, profileId);
  });
  const [profile, other] = profiles as [typeof profiles[number], typeof profiles[number]];
  const calls: { profileId: string; includeModels: boolean | undefined; deadline: number | undefined; gate: Gate }[] = [];
  const phases = new Map<string, string[]>();
  const hashId = (id: string) => createHash('sha256').update(id, 'utf8').digest('hex');
  const phasesFor = (id: string) => phases.get(hashId(id)) ?? [];
  t.mock.method(process.stderr, 'write', (chunk: unknown) => {
    const prefix = 'legacy-agent-host: opencode-catalog ';
    if (typeof chunk === 'string' && chunk.startsWith(prefix)) {
      const row: { requestIdHash: string; phase: string } = JSON.parse(chunk.slice(prefix.length));
      phases.set(row.requestIdHash, [...(phases.get(row.requestIdHash) ?? []), row.phase]);
    }
    return true;
  });
  let clock = Date.now();
  t.mock.method(Date, 'now', () => clock);
  t.mock.method(OpenCodeV2ManagementHost.prototype, 'catalog', async function (
    this: OpenCodeV2ManagementHost, _providerId?: string, includeModels?: boolean, deadline?: number
  ) {
    const gate = Promise.withResolvers<void>();
    const profileId = (this as unknown as { profile: { profileId: string } }).profile.profileId;
    calls.push({ profileId, includeModels, deadline, gate });
    await gate.promise;
    const result = { profileId, configRevision: 'TEST-config', configuredDefaultModelId: 'TEST-' + calls.length, providers: [] };
    retainOpenCodeV2CatalogResultGuard(result, () => {});
    return result;
  });
  t.mock.method(OpenCodeV2ManagementHost.prototype, 'close', async () => true);
  const owner = new ProviderManagementCoordinator(profiles, () => {}, root);
  const request = { profileId: profile.profileId, configRevision: profile.configRevision };
  const failures: unknown[] = [];
  const until = async (condition: () => boolean) => {
    const started = performance.now();
    while (!condition() && failures.length === 0 && performance.now() - started < 10_000)
      await new Promise(resolve => setTimeout(resolve, 5));
    assert.deepEqual(failures, []);
    assert.ok(condition());
  };
  try {
    const admittedAt = clock;
    const status = owner.catalog({ ...request, includeModels: true }, 'TEST-status');
    status.catch(error => failures.push(error));
    await until(() => calls.length === 1);
    const expiring = owner.catalog(request, 'TEST-expiring');
    const expiry = assert.rejects(expiring, /held/);
    await until(() => phasesFor('TEST-expiring').length === 1);
    clock += 10;
    const directory = owner.catalog(request, 'TEST-directory');
    const otherDirectory = owner.catalog({ profileId: other.profileId, configRevision: other.configRevision }, 'TEST-other');
    await until(() => phasesFor('TEST-directory').length === 1 && calls.length === 2);
    assert.deepEqual(phasesFor('TEST-expiring'), ['queued']);
    assert.deepEqual(phasesFor('TEST-directory'), ['joined']);
    assert.deepEqual(phasesFor('TEST-other'), ['queued', 'started'], 'another profile is neither joined nor queued here');
    assert.equal(calls[1]!.profileId, other.profileId);
    clock = admittedAt + profile.timeoutMs + 5;
    calls[0]!.gate.resolve();
    await status;
    await until(() => calls.length === 3);
    await expiry;
    assert.deepEqual(phasesFor('TEST-expiring'), ['queued', 'started']);
    assert.deepEqual([calls[2]!.profileId, calls[2]!.includeModels], [profile.profileId, undefined]);
    assert.equal(calls[2]!.deadline, admittedAt + 10 + profile.timeoutMs,
      'the expired participant leaves; the joined read keeps the remaining caller deadline');
    calls[2]!.gate.resolve(); calls[1]!.gate.resolve();
    assert.equal((await directory).profileId, profile.profileId);
    assert.equal((await otherDirectory).profileId, other.profileId);
    assert.deepEqual(phasesFor('TEST-directory'), ['joined', 'started', 'returned']);
    assert.equal(calls.length, 3, 'two identical queued directory requests made one physical read');
  } finally {
    for (const call of calls) call.gate.resolve();
    await owner.close().catch(() => {});
    rmSync(root, { recursive: true, force: true });
  }
});
