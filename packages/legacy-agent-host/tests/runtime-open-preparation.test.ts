import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { FileRuntimeStore } from '../dist/adapters/runtime/FileRuntimeStore.js';
import { RuntimeOwner } from '../dist/runtime/RuntimeOwner.js';
import { readRuntimeAllocationOriginal } from '../dist/runtime/RuntimeOpenPreparation.js';
import { RuntimeOwnerError } from '../dist/runtime/contracts.js';
import { assertLaunchReadinessConsumable, launchReadinessSchema } from '../dist/team-launch/launchReadiness.js';
import type { LaunchAttempt } from '../dist/team-launch/contracts.js';
import type { RuntimeBinding, RuntimeOpenPreparationContext, RuntimeOwnerOptions,
  RuntimePreparedOpen, RuntimeSessionRecord, RuntimeStore } from '../dist/runtime/contracts.js';
import type { RestoreSessionRequest } from '../dist/runtime/checkpointContracts.js';
import type { Event, OpenConfig, Session } from '@agent-teams/provider-session-contracts';
import type { TestContext } from 'node:test';

const binding = (generation = 1): RuntimeBinding => ({
  backendId: 'TEST-backend', teamId: 'TEST-team', runId: 'TEST-run', memberId: 'TEST-member',
  generation: 'TEST-generation-' + generation,
});
const config = (generation = 1): OpenConfig => ({
  tenantId: 'TEST-tenant', projectId: 'TEST-project', sessionId: 'TEST-session',
  generation, configRevision: 'TEST-config', requiredCapabilities: ['tools'],
});
const held = (error: unknown): boolean => error instanceof RuntimeOwnerError && error.code === 'hold';
const tick = () => new Promise<void>(resolve => setImmediate(resolve));

function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-runtime-preclaim-')));
  const files = new FileRuntimeStore(root), writes: RuntimeSessionRecord[] = [];
  const store: RuntimeStore = { fenced: (selected, action) => files.fenced(selected, tx => action({
    get: () => tx.get(), siblings: () => tx.siblings(), put: (record, purpose) => {
      writes.push(structuredClone(record)); tx.put(record, purpose);
    },
  })) };
  const ends: Array<ReturnType<typeof Promise.withResolvers<void>>> = [];
  const work = new Set<Promise<unknown>>();
  const track = <T>(promise: Promise<T>): Promise<T> => {
    work.add(promise); void promise.then(() => work.delete(promise), () => work.delete(promise));
    return promise;
  };
  let entered = Promise.withResolvers<RuntimeOpenPreparationContext>(), release = Promise.withResolvers<void>();
  let armed = false, prepares = 0, opens = 0, admitted = true, controlled = true, sourceReadable = true;
  let providerCurrent = true, preparationFails = false;
  let checkProvider: (() => void) | undefined;
  let openBarrier: ReturnType<typeof Promise.withResolvers<void>> | undefined;
  const openEntered = Promise.withResolvers<() => void>();
  let preclaimOpaque: unknown, postclaimOpaque: unknown;
  const nativeOpen: RuntimeOwnerOptions['driverFactory']['open'] = async request => {
    opens++;
    const end = Promise.withResolvers<void>(); ends.push(end);
    const driver: Session = {
      sessionRef: 'TEST-native-' + opens,
      submit: async () => assert.fail('TEST no model input'),
      observe: async function* (): AsyncIterable<Event> { await end.promise; },
      respondToInteraction: async () => assert.fail('TEST no interaction'),
      interrupt: async () => assert.fail('TEST no interrupt'),
      checkReadiness: async () => ({ ok: true, value: undefined }),
      checkpoint: () => ({ ok: true, value: { engine: 'TEST-engine',
        nativeSessionToken: 'TEST-original-native-token', nested: { marker: 'TEST-original' } } }),
      close: async () => { end.resolve(); return { logicallyClosed: true, cleanup: 'confirmed' }; },
    };
    assert.equal(owner.readCapturedSession(binding(request.generation)).record?.phase, 'opening');
    return { driver, capabilities: ['tools'] };
  };
  const factory: RuntimeOwnerOptions['driverFactory'] = {
    open: nativeOpen,
    prepareOpen: (request, context) => {
      if (!armed) return undefined;
      prepares++;
      entered.resolve(context);
      return track((async (): Promise<RuntimePreparedOpen> => {
        if (context.checkpoint) preclaimOpaque = await context.checkpoint.readCheckpoint(request.checkpointRef!, request);
        await release.promise;
        context.assertCurrent();
        if (preparationFails) throw new Error('TEST preparation failed before any effect');
        return {
          assertCurrent: () => { if (!providerCurrent) throw new RuntimeOwnerError('hold'); checkProvider?.(); },
          open: async (next, assertAuthority) => {
            assertAuthority?.();
            if (openBarrier) {
              assert.ok(assertAuthority); openEntered.resolve(assertAuthority);
              await openBarrier.promise; assertAuthority();
            }
            if (context.checkpoint) postclaimOpaque = await context.checkpoint.readCheckpoint(next.checkpointRef!, next);
            return nativeOpen(next, assertAuthority);
          },
        };
      })());
    },
  };
  const owner = new RuntimeOwner({
    store, checkpoints: files, driverFactory: factory, profileId: 'TEST-profile',
    hostIncarnation: 'TEST-host', authorize: (_binding, action) =>
      action === 'control' ? controlled : action === 'read' ? sourceReadable : admitted,
  });
  t.after(async () => {
    release.resolve(); openBarrier?.resolve();
    await Promise.allSettled([...work]);
    for (const end of ends) end.resolve();
    await tick();
    rmSync(root, { recursive: true, force: true });
  });
  return {
    root, files, owner, writes, track,
    arm: () => { armed = true; entered = Promise.withResolvers<RuntimeOpenPreparationContext>();
      release = Promise.withResolvers<void>(); preparationFails = false; providerCurrent = true; checkProvider = undefined; },
    entered: () => entered.promise, release: () => release.resolve(),
    holdOpen: () => { openBarrier = Promise.withResolvers<void>(); },
    openEntered: () => openEntered.promise, releaseOpen: () => openBarrier?.resolve(),
    count: () => ({ prepares, opens }), opaque: () => ({ preclaimOpaque, postclaimOpaque }),
    admit: (value: boolean) => { admitted = value; },
    control: (value: boolean) => { controlled = value; },
    readSource: (value: boolean) => { sourceReadable = value; },
    provider: (value: boolean) => { providerCurrent = value; },
    providerCheck: (check: () => void) => { checkProvider = check; },
    failPreparation: () => { preparationFails = true; },
    targetWrites: (generation = 1) => writes.filter(row => row.binding.generation === binding(generation).generation),
  };
}

async function retained(f: ReturnType<typeof fixture>): Promise<RestoreSessionRequest> {
  await f.owner.openSession({ binding: binding(), config: config() });
  const receipt = await f.owner.captureCheckpoint({ binding: binding(), checkpointId: 'TEST-original' });
  assert.equal(receipt.status, 'published'); assert.ok(receipt.reference);
  await f.owner.stopSession(binding());
  f.arm();
  return { sourceBinding: binding(), binding: binding(2), config: config(2), reference: receipt.reference };
}

test('Runtime preparation has no opening/unknown record and exact callers share one captured opener', { timeout: 10000 }, async t => {
  const f = fixture(t); f.arm();
  const a = f.track(f.owner.openSession({ binding: binding(), config: config() }));
  await f.entered();
  const b = f.track(f.owner.openSession({ binding: binding(), config: structuredClone(config()) }));
  assert.equal(f.owner.readCapturedSession(binding()).record, undefined);
  assert.deepEqual(f.targetWrites(), []);
  assert.deepEqual(f.count(), { prepares: 1, opens: 0 });
  f.release();
  const [first, replay] = await Promise.all([a, b]);
  assert.equal(first.phase, 'allocated'); assert.deepEqual(replay, first);
  assert.deepEqual(f.count(), { prepares: 1, opens: 1 });
  assert.equal(f.targetWrites().filter(row => row.phase === 'opening').length, 1);
});

test('same pending Runtime binding rejects different configuration and a competing generation', { timeout: 10000 }, async t => {
  const f = fixture(t); f.arm();
  const pending = f.track(f.owner.openSession({ binding: binding(), config: config() }));
  await f.entered();
  await assert.rejects(f.owner.openSession({ binding: binding(), config: { ...config(), configRevision: 'TEST-other' } }),
    { code: 'conflict' });
  await assert.rejects(f.owner.openSession({ binding: binding(2), config: config(2) }), held);
  assert.deepEqual(f.count(), { prepares: 1, opens: 0 });
  f.release(); await pending;
  assert.equal(f.count().opens, 1);
});

for (const captured of [false, true]) test('authorized ' + (captured ? 'captured cleanup' : 'Stop') +
  ' retires preclaim work without waiting for crypto or inventing unknown custody', { timeout: 10000 }, async t => {
  const f = fixture(t); f.arm();
  const pending = f.track(f.owner.openSession({ binding: binding(), config: config() }));
  const rejected = assert.rejects(pending, held);
  await f.entered();
  const stopped = await (captured ? f.owner.stopCapturedSession(binding()) : f.owner.stopSession(binding()));
  assert.equal(stopped.phase, 'closed'); assert.equal(stopped.custody, 'released');
  assert.equal(stopped.openFingerprint, null);
  assert.equal(f.count().opens, 0);
  assert.equal(f.targetWrites().some(row => row.phase === 'opening' || row.custody === 'unknown'), false);
  await rejected; // Settles while the captured preparation barrier is still closed.
  f.release(); await tick();
  assert.deepEqual(f.owner.readCapturedSession(binding()).record, stopped);
  await assert.rejects(f.owner.openSession({ binding: binding(), config: config() }), held);
  assert.equal(f.count().opens, 0);
});

test('foreign Stop cannot retire a permitted original preparation', { timeout: 10000 }, async t => {
  const f = fixture(t); f.arm();
  const pending = f.track(f.owner.openSession({ binding: binding(), config: config() }));
  const context = await f.entered();
  f.control(false);
  await assert.rejects(f.owner.stopSession(binding()), { code: 'forbidden' });
  context.assertCurrent();
  assert.deepEqual(f.targetWrites(), []);
  f.control(true); f.release();
  assert.equal((await pending).phase, 'allocated');
  assert.equal(f.count().opens, 1);
});

test('a failed preparation creates no durable uncertainty and releases its in-memory reservation', { timeout: 10000 }, async t => {
  const f = fixture(t); f.arm(); f.failPreparation();
  const pending = f.track(f.owner.openSession({ binding: binding(), config: config() }));
  const rejected = assert.rejects(pending, /TEST preparation failed/);
  await f.entered(); f.release(); await rejected;
  assert.deepEqual(f.targetWrites(), []); assert.equal(f.count().opens, 0);
  f.arm();
  const next = f.track(f.owner.openSession({ binding: binding(), config: config() }));
  await f.entered(); f.release();
  assert.equal((await next).phase, 'allocated');
  assert.deepEqual(f.count(), { prepares: 2, opens: 1 });
});

test('provider proof is rechecked inside the original claim fence before opening is written', { timeout: 10000 }, async t => {
  const f = fixture(t); f.arm();
  const pending = f.track(f.owner.openSession({ binding: binding(), config: config() }));
  const rejected = assert.rejects(pending, held);
  await f.entered(); f.provider(false); f.release(); await rejected;
  assert.deepEqual(f.targetWrites(), []); assert.equal(f.count().opens, 0);
});

for (const kind of ['initial', 'prepared', 'continuation'] as const)
test('original ' + kind + ' readiness cutoff is enforced before durable Runtime allocation', { timeout: 10000 }, async t => {
  const f = fixture(t); f.arm();
  let clock = Date.now();
  t.mock.method(Date, 'now', () => clock);
  const startedAtMs = clock, deadlineMs = startedAtMs + 1000;
  const attempt: LaunchAttempt = { attemptId: 'TEST-original-attempt', hostIncarnation: 'TEST-host',
    startedAtMs, deadlineMs, claimed: true, status: 'pending-bootstrap', reason: 'opening',
    nativeReady: false, contextApplied: false, everReady: false, usable: false,
    controlAvailable: false, noAllocation: false };
  const consumer = launchReadinessSchema.parse({ schemaVersion: 1, groups: [], consumers: [{
    consumerId: 'a'.repeat(64), memberId: binding().memberId, actionId: 'TEST-original-action',
    actorDigest: 'b'.repeat(64), inputDigest: 'c'.repeat(64), binding: binding(),
    sourceAttemptId: attempt.attemptId, baseConfigurationDigest: 'd'.repeat(64),
    configurationDigest: 'e'.repeat(64), configRevision: config().configRevision, disposition: 'pending',
    ...(kind === 'initial' ? { initialProfile: { kind: 'native-bootstrap', captureDigest: 'f'.repeat(64),
      commandId: 'TEST-original-action', actionDigest: 'a'.repeat(64) } }
      : kind === 'prepared' ? { cutoff: deadlineMs, groupCommandId: 'TEST-original-group' }
        : { continuation: { reference: 'TEST-original-checkpoint', sourceBinding: binding() }, cutoff: deadlineMs }),
  }] }).consumers[0]!;
  const check = () => assertLaunchReadinessConsumable(consumer, () => attempt);
  f.providerCheck(check);
  assert.doesNotThrow(check);
  const opening = f.track(f.owner.openSession({ binding: binding(), config: config() }));
  const result = kind === 'continuation' ? opening : assert.rejects(opening, {
    code: 'hold', reason: kind === 'initial' ? 'launch-readiness-initial-claim' : 'launch-readiness-expired',
  });
  await f.entered();
  assert.deepEqual(f.targetWrites(), []);
  clock = deadlineMs;
  f.release();
  if (kind === 'continuation') {
    assert.equal((await opening).phase, 'allocated', 'original continuation is not given a new cutoff policy');
    assert.equal(f.count().opens, 1);
  } else {
    await result;
    assert.deepEqual(f.targetWrites(), [], 'expired preparation cannot publish opening or unknown custody');
    assert.equal(f.owner.readCapturedSession(binding()).record, undefined);
    assert.equal(f.count().opens, 0);
  }
});

test('a changed full prior row cannot regain its preclaim original after observed restoration', { timeout: 10000 }, async t => {
  const f = fixture(t);
  await f.owner.admitDelivery({ binding: binding(), deliveryId: 'TEST-input', inputId: 'TEST-input',
    messageId: 'TEST-message', content: 'TEST original queued content' });
  const original = f.owner.readCapturedSession(binding()).record;
  assert.ok(original); f.arm();
  const pending = f.track(f.owner.openSession({ binding: binding(), config: config() }));
  const rejected = assert.rejects(pending, held);
  const context = await f.entered();
  f.files.fenced(binding(), tx => { const row = tx.get(); assert.ok(row); row.activitySequence = 7; tx.put(row); });
  assert.throws(context.assertCurrent, held);
  f.files.fenced(binding(), tx => tx.put(original));
  f.release(); await rejected;
  assert.deepEqual(f.owner.readCapturedSession(binding()).record, original);
  assert.equal(f.count().opens, 0);
});

test('shared Runtime waiters retain independent sticky original loss', { timeout: 10000 }, async t => {
  const f = fixture(t); f.arm(); let aCurrent = true;
  const a = f.track(f.owner.openSession({ binding: binding(), config: config() }, () => {
    if (!aCurrent) throw new RuntimeOwnerError('forbidden');
  }));
  const aRejected = assert.rejects(a, held);
  const context = await f.entered();
  const b = f.track(f.owner.openSession({ binding: binding(), config: config() }, () => {}));
  aCurrent = false; context.assertCurrent(); aCurrent = true;
  f.release();
  assert.equal((await b).phase, 'allocated'); await aRejected;
  assert.deepEqual(f.count(), { prepares: 1, opens: 1 });
});

test('observed admission loss remains sticky even when authorization later returns', { timeout: 10000 }, async t => {
  const f = fixture(t); f.arm();
  const pending = f.track(f.owner.openSession({ binding: binding(), config: config() }));
  const rejected = assert.rejects(pending);
  const context = await f.entered();
  f.admit(false); assert.throws(context.assertCurrent, { code: 'forbidden' }); f.admit(true);
  f.release(); await rejected;
  assert.deepEqual(f.targetWrites(), []); assert.equal(f.count().opens, 0);
});

test('restore captures full opaque data before preparation and retains the opening-only reader after claim', { timeout: 10000 }, async t => {
  const f = fixture(t), request = await retained(f);
  f.holdOpen();
  const original = f.files.readCheckpointPayload(request.reference);
  const pending = f.track(f.owner.restoreSession(request));
  const context = await f.entered(); assert.ok(context.checkpoint);
  await tick();
  assert.deepEqual(context.checkpoint.value, original.opaque);
  assert.deepEqual(f.opaque().preclaimOpaque, original.opaque);
  assert.equal(f.owner.readCapturedSession(request.binding).record, undefined);
  assert.deepEqual(f.targetWrites(2), []);
  await assert.rejects(f.owner.readCheckpoint(request.reference, { ...request.config, checkpointRef: request.reference }), held);
  f.release();
  const allocation = await f.openEntered();
  assert.equal(readRuntimeAllocationOriginal(allocation), undefined,
    'a restore without an original callback cannot invent allocation provenance');
  f.releaseOpen();
  assert.equal((await pending).phase, 'allocated');
  assert.deepEqual(f.opaque().postclaimOpaque, original.opaque);
  assert.equal(f.count().opens, 2);
});

test('Stop of a pending restore releases only its original target without waiting or changing retained checkpoint bytes', { timeout: 10000 }, async t => {
  const f = fixture(t), request = await retained(f);
  const path = join(f.root, 'runtime-checkpoints', request.reference + '.json'), before = readFileSync(path, 'utf8');
  const source = f.owner.readCapturedSession(request.sourceBinding).record;
  const pending = f.track(f.owner.restoreSession(request)), rejected = assert.rejects(pending, held);
  await f.entered();
  const stopped = await f.owner.stopSession(request.binding);
  assert.equal(stopped.phase, 'closed'); assert.equal(stopped.custody, 'released');
  await rejected;
  assert.equal(f.count().opens, 1);
  assert.equal(readFileSync(path, 'utf8'), before);
  assert.deepEqual(f.owner.readCapturedSession(request.sourceBinding).record, source);
  f.release(); await tick();
  assert.equal(f.targetWrites(2).some(row => row.custody === 'unknown'), false);
});

test('restore rechecks full sibling originals even when the modified field is outside checkpoint compatibility', { timeout: 10000 }, async t => {
  const f = fixture(t), request = await retained(f);
  const pending = f.track(f.owner.restoreSession(request)), rejected = assert.rejects(pending, held);
  await f.entered();
  f.files.fenced(request.sourceBinding, tx => { const row = tx.get(); assert.ok(row); row.activitySequence = 11; tx.put(row); });
  f.release(); await rejected;
  assert.deepEqual(f.targetWrites(2), []); assert.equal(f.count().opens, 1);
});

test('restore source authority is checked during preparation and its observed loss cannot heal', { timeout: 10000 }, async t => {
  const f = fixture(t), request = await retained(f);
  const pending = f.track(f.owner.restoreSession(request)), rejected = assert.rejects(pending);
  const context = await f.entered();
  f.readSource(false); assert.throws(context.assertCurrent, { code: 'forbidden' }); f.readSource(true);
  f.release(); await rejected;
  assert.deepEqual(f.targetWrites(2), []); assert.equal(f.count().opens, 1);
});

test('undefined preparation preserves synchronous opening admission for existing providers', { timeout: 10000 }, async t => {
  const f = fixture(t);
  const opened = f.track(f.owner.openSession({ binding: binding(), config: config() }));
  assert.equal(f.owner.readCapturedSession(binding()).record?.phase, 'opening');
  assert.deepEqual(f.count(), { prepares: 0, opens: 1 });
  assert.equal((await opened).phase, 'allocated');
});

test('a sole Runtime allocation retains exact callback provenance through its sticky waiter', { timeout: 10000 }, async t => {
  const f = fixture(t); f.arm(); f.holdOpen();
  const calls: unknown[][] = [];
  let current = true;
  const original = (...args: unknown[]) => {
    calls.push(args);
    if (!current) throw new RuntimeOwnerError('forbidden');
  };
  const pending = f.track(f.owner.openSession({ binding: binding(), config: config() }, original));
  const rejected = assert.rejects(pending, held);
  await f.entered(); f.release();
  const allocation = await f.openEntered();
  assert.equal(readRuntimeAllocationOriginal(allocation), original);
  assert.equal(readRuntimeAllocationOriginal(original), undefined);
  assert.equal(readRuntimeAllocationOriginal(() => allocation()), undefined);
  assert.equal(readRuntimeAllocationOriginal(allocation.bind(undefined)), undefined);
  assert.equal(readRuntimeAllocationOriginal(Object.assign(() => {}, { original })), undefined,
    'public callback properties cannot mint Runtime provenance');
  assert.ok(calls.length > 0);
  assert.ok(calls.every(args => args.length === 0), 'ordinary preparation/allocation checks keep zero arguments');
  const before = calls.length;
  allocation();
  assert.deepEqual(calls.slice(before), [[]]);
  const token = Object.freeze({});
  Reflect.apply(allocation, undefined, [token]);
  assert.deepEqual(calls.at(-1), [token], 'the opaque mode reaches the exact original through the aggregate');
  current = false;
  assert.throws(() => Reflect.apply(allocation, undefined, [token]), held);
  current = true;
  const afterLoss = calls.length;
  assert.throws(allocation, held);
  assert.throws(() => Reflect.apply(allocation, undefined, [token]), held);
  assert.equal(calls.length, afterLoss, 'neither invocation mode can bypass the observed waiter loss');
  f.releaseOpen(); await rejected;
  assert.deepEqual(f.count(), { prepares: 1, opens: 0 });
});

test('a shared caller observed lost after claim cannot revive while the other original caller survives', { timeout: 10000 }, async t => {
  const f = fixture(t); f.arm(); f.holdOpen(); let aCurrent = true;
  const a = f.track(f.owner.openSession({ binding: binding(), config: config() }, () => {
    if (!aCurrent) throw new RuntimeOwnerError('forbidden');
  }));
  const aRejected = assert.rejects(a, held);
  await f.entered();
  const b = f.track(f.owner.openSession({ binding: binding(), config: config() }, () => {}));
  f.release();
  const allocation = await f.openEntered();
  assert.equal(readRuntimeAllocationOriginal(allocation), undefined,
    'multiple original waiters retain their independent aggregate without a single-caller alias');
  assert.equal(f.owner.readCapturedSession(binding()).record?.phase, 'opening');
  aCurrent = false; allocation(); aCurrent = true;
  f.releaseOpen();
  assert.equal((await b).phase, 'allocated'); await aRejected;
  assert.deepEqual(f.count(), { prepares: 1, opens: 1 });
});
