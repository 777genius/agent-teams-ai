import assert from 'node:assert/strict';
import {
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { FileRuntimeStore } from '../dist/adapters/runtime/FileRuntimeStore.js';
import { TeamOwnerStore } from '../dist/adapters/team/TeamOwnerStore.js';
import { DeliveryRecovery } from '../dist/team/DeliveryRecovery.js';
import { createRuntimeDeliveryPort } from '../dist/composition/runtimeDeliveryPort.js';
import type { DeliveryIntent } from '../dist/team/contracts.js';
import { RuntimeOwner } from '../dist/runtime/RuntimeOwner.js';
import { TeamLaunchOwner } from '../dist/team-launch/TeamLaunchOwner.js';
import { RuntimeSessionPreparation } from '../dist/runtime/RuntimeOpenPreparation.js';
import type { RuntimeSessionPreparationRequest } from '../dist/runtime/RuntimeOpenPreparation.js';
import { readRuntimeAllocationOriginal } from '../dist/runtime/RuntimeOpenPreparation.js';
import { RuntimeOwnerError } from '../dist/runtime/contracts.js';
import { runtimeDigest } from '../dist/runtime/identity.js';
import { settledRuntimeWork } from '../dist/runtime/settledRuntimeInput.js';
import { assertUnavailableRuntimeReleased } from '../dist/composition/runtimeControlAuthority.js';
import {
  assertLaunchReadinessConsumable,
  launchReadinessSchema,
} from '../dist/team-launch/launchReadiness.js';
import type {
  ExpectedLaunchMember,
  LaunchAttempt,
  TeamLaunchOptions,
  TeamLaunchRecord,
} from '../dist/team-launch/contracts.js';
import type {
  RuntimeBinding,
  RuntimeLaunchPreparationEvidence,
  RuntimeOpenPreparationContext,
  RuntimeOwnerOptions,
  RuntimePreparedOpen,
  RuntimeSessionRecord,
  RuntimeStore,
} from '../dist/runtime/contracts.js';
import type { RestoreSessionRequest } from '../dist/runtime/checkpointContracts.js';
import type { Event, OpenConfig, Session } from '@agent-teams/provider-session-contracts';
import type { TestContext } from 'node:test';

const binding = (generation = 1): RuntimeBinding => ({
  backendId: 'TEST-backend',
  teamId: 'TEST-team',
  runId: 'TEST-run',
  memberId: 'TEST-member',
  generation: 'TEST-generation-' + generation,
});
const config = (generation = 1): OpenConfig => ({
  tenantId: 'TEST-tenant',
  projectId: 'TEST-project',
  sessionId: 'TEST-session',
  generation,
  configRevision: 'TEST-config',
  requiredCapabilities: ['tools'],
});
const held = (error: unknown): boolean =>
  error instanceof RuntimeOwnerError && error.code === 'hold';
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

function fixture(t: TestContext, withEvents = false, withoutPreparation = false) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-runtime-preclaim-')));
  const files = new FileRuntimeStore(root),
    writes: RuntimeSessionRecord[] = [];
  const store: RuntimeStore = {
    fenced: (selected, action) =>
      files.fenced(selected, (tx) =>
        action({
          get: () => tx.get(),
          siblings: () => tx.siblings(),
          put: (record, purpose) => {
            writes.push(structuredClone(record));
            tx.put(record, purpose);
          },
        })
      ),
  };
  const ends: Array<ReturnType<typeof Promise.withResolvers<void>>> = [];
  const drivers: Session[] = [];
  const work = new Set<Promise<unknown>>();
  const cleanup: (() => void | Promise<void>)[] = [];
  const track = <T>(promise: Promise<T>): Promise<T> => {
    work.add(promise);
    void promise.then(
      () => work.delete(promise),
      () => work.delete(promise)
    );
    return promise;
  };
  let entered = Promise.withResolvers<RuntimeOpenPreparationContext>(),
    release = Promise.withResolvers<void>();
  let armed = false,
    prepares = 0,
    opens = 0,
    admitted = true,
    controlled = true,
    sourceReadable = true;
  let providerCurrent = true,
    preparationFails = false;
  let checkProvider: (() => void) | undefined;
  let openBarrier: ReturnType<typeof Promise.withResolvers<void>> | undefined;
  const openEntered = Promise.withResolvers<() => void>();
  let preclaimOpaque: unknown, postclaimOpaque: unknown;
  const nativeOpen: RuntimeOwnerOptions['driverFactory']['open'] = async (
    request,
    assertAuthority
  ) => {
    if (withoutPreparation && openBarrier) {
      assert.ok(assertAuthority);
      openEntered.resolve(assertAuthority);
      await openBarrier.promise;
      assertAuthority();
    }
    opens++;
    const end = Promise.withResolvers<void>();
    ends.push(end);
    const driver: Session = {
      sessionRef: 'TEST-native-' + opens,
      submit: async () => assert.fail('TEST no model input'),
      observe: async function* (): AsyncIterable<Event> {
        await end.promise;
      },
      respondToInteraction: async () => assert.fail('TEST no interaction'),
      interrupt: async () => assert.fail('TEST no interrupt'),
      checkReadiness: async () => ({ ok: true, value: undefined }),
      checkpoint: () => ({
        ok: true,
        value: {
          engine: 'TEST-engine',
          nativeSessionToken: 'TEST-original-native-token',
          nested: { marker: 'TEST-original' },
        },
      }),
      close: async () => {
        end.resolve();
        return { logicallyClosed: true, cleanup: 'confirmed' };
      },
    };
    drivers.push(driver);
    assert.equal(owner.readCapturedSession(binding(request.generation)).record?.phase, 'opening');
    return { driver, capabilities: ['tools'] };
  };
  const factory: RuntimeOwnerOptions['driverFactory'] = {
    open: nativeOpen,
    prepareOpen: (request, context) => {
      if (!armed) return undefined;
      prepares++;
      entered.resolve(context);
      return track(
        (async (): Promise<RuntimePreparedOpen> => {
          if (context.checkpoint)
            preclaimOpaque = await context.checkpoint.readCheckpoint(
              request.checkpointRef!,
              request
            );
          await release.promise;
          context.assertCurrent();
          if (preparationFails) throw new Error('TEST preparation failed before any effect');
          return {
            assertCurrent: () => {
              if (!providerCurrent) throw new RuntimeOwnerError('hold');
              checkProvider?.();
            },
            open: async (next, assertAuthority) => {
              assertAuthority?.();
              if (openBarrier) {
                assert.ok(assertAuthority);
                openEntered.resolve(assertAuthority);
                await openBarrier.promise;
                assertAuthority();
              }
              if (context.checkpoint)
                postclaimOpaque = await context.checkpoint.readCheckpoint(
                  next.checkpointRef!,
                  next
                );
              return nativeOpen(next, assertAuthority);
            },
          };
        })()
      );
    },
  };
  let authorizations = 0;
  const authorize: RuntimeOwnerOptions['authorize'] = (_binding, action) => {
    authorizations++;
    return action === 'control' ? controlled : action === 'read' ? sourceReadable : admitted;
  };
  const options: RuntimeOwnerOptions = {
    store,
    checkpoints: files,
    ...(withEvents ? { events: files } : {}),
    driverFactory: withoutPreparation ? { open: nativeOpen } : factory,
    profileId: 'TEST-profile',
    hostIncarnation: 'TEST-host',
    authorize,
  };
  const owner = new RuntimeOwner(options);
  t.after(async () => {
    release.resolve();
    openBarrier?.resolve();
    for (const close of cleanup) await close();
    await Promise.allSettled([...work]);
    for (const end of ends) end.resolve();
    await tick();
    rmSync(root, { recursive: true, force: true });
  });
  return {
    root,
    files,
    owner,
    reopen: (hostIncarnation: string) => new RuntimeOwner({ ...options, hostIncarnation }),
    onCleanup: (close: () => void | Promise<void>) => cleanup.push(close),
    writes,
    track,
    drivers,
    arm: () => {
      armed = true;
      entered = Promise.withResolvers<RuntimeOpenPreparationContext>();
      release = Promise.withResolvers<void>();
      preparationFails = false;
      providerCurrent = true;
      checkProvider = undefined;
    },
    entered: () => entered.promise,
    release: () => release.resolve(),
    holdOpen: () => {
      openBarrier = Promise.withResolvers<void>();
    },
    openEntered: () => openEntered.promise,
    releaseOpen: () => openBarrier?.resolve(),
    count: () => ({ prepares, opens }),
    authorizations: () => authorizations,
    opaque: () => ({ preclaimOpaque, postclaimOpaque }),
    admit: (value: boolean) => {
      admitted = value;
    },
    control: (value: boolean) => {
      controlled = value;
    },
    readSource: (value: boolean) => {
      sourceReadable = value;
    },
    assertSourceRead: (selected: RuntimeBinding) => {
      if (!authorize(selected, 'read')) throw new RuntimeOwnerError('forbidden');
    },
    provider: (value: boolean) => {
      providerCurrent = value;
    },
    providerCheck: (check: () => void) => {
      checkProvider = check;
    },
    failPreparation: () => {
      preparationFails = true;
    },
    targetWrites: (generation = 1) =>
      writes.filter((row) => row.binding.generation === binding(generation).generation),
  };
}

async function retained(f: ReturnType<typeof fixture>): Promise<RestoreSessionRequest> {
  await f.owner.openSession({ binding: binding(), config: config() });
  const receipt = await f.owner.captureCheckpoint({
    binding: binding(),
    checkpointId: 'TEST-original',
  });
  assert.equal(receipt.status, 'published');
  assert.ok(receipt.reference);
  await f.owner.stopSession(binding());
  f.arm();
  return {
    sourceBinding: binding(),
    binding: binding(2),
    config: config(2),
    reference: receipt.reference,
  };
}

test(
  'Runtime preparation has no opening/unknown record and exact callers share one captured opener',
  { timeout: 10000 },
  async (t) => {
    const f = fixture(t);
    f.arm();
    const a = f.track(f.owner.openSession({ binding: binding(), config: config() }));
    await f.entered();
    const b = f.track(
      f.owner.openSession({ binding: binding(), config: structuredClone(config()) })
    );
    assert.equal(f.owner.readCapturedSession(binding()).record, undefined);
    assert.deepEqual(f.targetWrites(), []);
    assert.deepEqual(f.count(), { prepares: 1, opens: 0 });
    f.release();
    const [first, replay] = await Promise.all([a, b]);
    assert.equal(first.phase, 'allocated');
    assert.deepEqual(replay, first);
    assert.deepEqual(f.count(), { prepares: 1, opens: 1 });
    assert.equal(f.targetWrites().filter((row) => row.phase === 'opening').length, 1);
  }
);

for (const withEvents of [false, true]) {
  for (const restoring of [false, true])
    test(
      `provider rechecks the original Runtime preclaim inside its commit fence (events=${withEvents}, restore=${restoring})`,
      { timeout: 10000 },
      async (t) => {
        const f = fixture(t, withEvents);
        const request = restoring ? await retained(f) : undefined;
        if (!restoring) f.arm();
        const target = request?.binding ?? binding();
        const opening = f.track(
          request
            ? f.owner.restoreSession(request)
            : f.owner.openSession({ binding: target, config: config() })
        );
        const context = await f.entered();
        let checks = 0;
        f.providerCheck(() => {
          context.assertCurrent();
          context.assertCurrent();
          checks++;
        });
        f.release();
        const record = await opening;
        assert.equal(record.phase, 'allocated');
        assert.equal(record.nativeReady, true);
        assert.ok(checks > 0);
        assert.equal(f.count().opens, restoring ? 2 : 1);
        assert.equal(
          f.targetWrites(restoring ? 2 : 1).filter((row) => row.phase === 'opening').length,
          1
        );
        assert.throws(() => context.assertCurrent(), held);
        await f.owner.stopSession(target);
      }
    );

  test(
    `nested provider preclaim recheck retains sticky authority loss (events=${withEvents})`,
    { timeout: 10000 },
    async (t) => {
      const f = fixture(t, withEvents);
      f.arm();
      const opening = f.track(f.owner.openSession({ binding: binding(), config: config() }));
      const context = await f.entered();
      f.providerCheck(() => {
        context.assertCurrent();
        f.admit(false);
        try {
          assert.throws(() => context.assertCurrent(), { code: 'forbidden' });
        } finally {
          f.admit(true);
        }
        context.assertCurrent();
      });
      f.release();
      await assert.rejects(opening, held);
      assert.deepEqual(f.targetWrites(), []);
      assert.deepEqual(f.count(), { prepares: 1, opens: 0 });
      assert.throws(() => context.assertCurrent(), held);
    }
  );
}

for (const withEvents of [false, true])
  for (const withPrior of [false, true])
    test(
      `new Team outbox admission waits for its original preclaim (events=${withEvents}, prior=${withPrior})`,
      { timeout: 10000 },
      async (t) => {
        const f = fixture(t, withEvents);
        const existing = {
          binding: binding(),
          deliveryId: 'TEST-prior',
          inputId: 'TEST-prior',
          messageId: 'TEST-prior-message',
          content: 'TEST already queued',
        };
        const priorReceipt = withPrior ? await f.owner.admitDelivery(existing) : undefined;
        const team = new TeamOwnerStore(f.root, 'TEST-team');
        const intent: DeliveryIntent = {
          schemaVersion: 1,
          binding: { ...binding(), teamName: 'TEST-team' },
          deliveryId: 'TEST-initial-prompt',
          inputId: 'TEST-initial-prompt',
          messageId: 'TEST-message',
          commandId: 'TEST-original-launch-prompt',
          principalId: 'TEST-human',
          content: 'TEST original prompt',
          authorityRevision: 1,
          phase: 'pending',
        };
        const path = `outbox/${intent.deliveryId}.json`;
        team.fenced(() => team.write(path, intent));
        const recovery = new DeliveryRecovery(team, () => true, () => {});
        const port = createRuntimeDeliveryPort(f.owner, () => {});
        f.arm();
        const opening = f.track(f.owner.openSession({ binding: binding(), config: config() }));
        const context = await f.entered();
        const before = f.owner.readCapturedSession(binding()).record;
        const beforeWrites = f.targetWrites().length;
        assert.deepEqual(await recovery.resume(port), [
          { deliveryId: intent.deliveryId, outcome: 'pending' },
        ]);
        assert.deepEqual(
          team.fenced(() => team.read(path)),
          intent,
          'the durable Team intent is unchanged'
        );
        assert.deepEqual(f.owner.readCapturedSession(binding()).record, before);
        assert.equal(
          f.targetWrites().length,
          beforeWrites,
          'deferral writes no Runtime row or receipt'
        );
        assert.deepEqual(await f.owner.lookupDelivery(intent), {
          inputId: intent.inputId,
          outcome: 'not_admitted',
        });
        if (withPrior) {
          assert.deepEqual(
            await f.owner.admitDelivery(existing),
            priorReceipt,
            'existing receipt is still readable'
          );
          await assert.rejects(
            f.owner.admitDelivery({ ...existing, content: 'TEST foreign payload' }),
            { code: 'conflict' }
          );
        }
        f.admit(false);
        await assert.rejects(f.owner.admitDelivery(intent), { code: 'forbidden' });
        f.admit(true);
        const unrelated = { ...binding(), memberId: 'TEST-unrelated' };
        assert.equal(
          (
            await f.owner.admitDelivery({
              binding: unrelated,
              deliveryId: 'TEST-other',
              inputId: 'TEST-other',
              messageId: 'TEST-other-message',
              content: 'TEST unrelated member',
            })
          ).outcome,
          'admitted'
        );
        context.assertCurrent();
        f.release();
        assert.equal((await opening).phase, 'allocated');
        assert.deepEqual(await recovery.resume(port), [
          { deliveryId: intent.deliveryId, outcome: 'admitted' },
        ]);
        const published = team.fenced(() => team.read<DeliveryIntent>(path))!;
        assert.equal(published.phase, 'admitted');
        const admitted = await f.owner.lookupDelivery(intent);
        assert.equal(admitted.outcome, 'admitted');
        assert.deepEqual(published.runtimeReceipt, admitted.receipt);
        assert.deepEqual(
          { ...published, phase: 'pending', runtimeReceipt: undefined },
          { ...intent, runtimeReceipt: undefined }
        );
        const record = f.owner.readCapturedSession(binding()).record!;
        assert.equal(record.inputs.length, withPrior ? 2 : 1);
        assert.equal(record.inputs.at(-1)?.intent.inputId, intent.inputId);
        assert.equal(record.inputs.at(-1)?.intent.content, intent.content);
        assert.deepEqual(await recovery.resume(port), []);
        assert.deepEqual(await f.owner.admitDelivery(intent), admitted);
        assert.deepEqual(f.owner.readCapturedSession(binding()).record, record);
        assert.deepEqual(f.count(), { prepares: 1, opens: 1 });
      }
    );

test(
  'authorized cancellation of a deferred unseen delivery still publishes its original tombstone and refuses allocation',
  { timeout: 10000 },
  async (t) => {
    const f = fixture(t);
    f.arm();
    const opening = f.track(f.owner.openSession({ binding: binding(), config: config() }));
    const rejected = assert.rejects(opening, held);
    const context = await f.entered();
    const input = {
      binding: binding(),
      deliveryId: 'TEST-input',
      inputId: 'TEST-input',
      messageId: 'TEST-message',
      content: 'TEST original queued delivery',
    };
    assert.deepEqual(await f.owner.admitDelivery(input), {
      inputId: input.inputId,
      outcome: 'not_admitted',
    });
    const cancelled = await f.owner.cancelDelivery(input);
    assert.equal(cancelled.outcome, 'not_admitted');
    assert.ok(cancelled.receipt);
    assert.equal(f.owner.readCapturedSession(binding()).record?.inputs[0]?.phase, 'cancelled');
    assert.throws(context.assertCurrent, held);
    f.release();
    await rejected;
    assert.deepEqual(await f.owner.admitDelivery(input), cancelled);
    assert.equal(f.count().opens, 0);
  }
);

test(
  'Stop still retires deferred admission without waiting for private preparation or creating a replacement',
  { timeout: 10000 },
  async (t) => {
    const f = fixture(t);
    f.arm();
    const opening = f.track(f.owner.openSession({ binding: binding(), config: config() }));
    const rejected = assert.rejects(opening, held);
    await f.entered();
    const input = {
      binding: binding(),
      deliveryId: 'TEST-stop-input',
      inputId: 'TEST-stop-input',
      messageId: 'TEST-message',
      content: 'TEST input before Stop',
    };
    const absent = { inputId: input.inputId, outcome: 'not_admitted' };
    assert.deepEqual(await f.owner.admitDelivery(input), absent);
    const stopped = await f.owner.stopSession(binding());
    await rejected;
    assert.equal(stopped.phase, 'closed');
    assert.equal(stopped.custody, 'released');
    assert.equal(stopped.openFingerprint, null);
    assert.deepEqual(await f.owner.admitDelivery(input), absent);
    f.release();
    await tick();
    assert.deepEqual(f.owner.readCapturedSession(binding()).record, stopped);
    assert.equal(f.count().opens, 0);
  }
);

test(
  'a settled preparation refusal releases deferred admission without creating native custody',
  { timeout: 10000 },
  async (t) => {
    const f = fixture(t);
    f.arm();
    f.failPreparation();
    const opening = f.track(f.owner.openSession({ binding: binding(), config: config() }));
    const rejected = assert.rejects(opening, /TEST preparation failed/);
    await f.entered();
    const input = {
      binding: binding(),
      deliveryId: 'TEST-input',
      inputId: 'TEST-input',
      messageId: 'TEST-message',
      content: 'TEST original queued delivery',
    };
    assert.deepEqual(await f.owner.admitDelivery(input), {
      inputId: input.inputId,
      outcome: 'not_admitted',
    });
    f.release();
    await rejected;
    assert.equal((await f.owner.admitDelivery(input)).outcome, 'admitted');
    assert.equal(f.owner.readCapturedSession(binding()).record?.phase, 'unopened');
    assert.equal(f.count().opens, 0);
  }
);

test(
  'same pending Runtime binding rejects different configuration and a competing generation',
  { timeout: 10000 },
  async (t) => {
    const f = fixture(t);
    f.arm();
    const pending = f.track(f.owner.openSession({ binding: binding(), config: config() }));
    await f.entered();
    await assert.rejects(
      f.owner.openSession({
        binding: binding(),
        config: { ...config(), configRevision: 'TEST-other' },
      }),
      { code: 'conflict' }
    );
    await assert.rejects(f.owner.openSession({ binding: binding(2), config: config(2) }), held);
    assert.deepEqual(f.count(), { prepares: 1, opens: 0 });
    f.release();
    await pending;
    assert.equal(f.count().opens, 1);
  }
);

for (const captured of [false, true])
  test(
    'authorized ' +
      (captured ? 'captured cleanup' : 'Stop') +
      ' retires preclaim work without waiting for crypto or inventing unknown custody',
    { timeout: 10000 },
    async (t) => {
      const f = fixture(t);
      f.arm();
      const pending = f.track(f.owner.openSession({ binding: binding(), config: config() }));
      const rejected = assert.rejects(pending, held);
      await f.entered();
      const stopped = await (captured
        ? f.owner.stopCapturedSession(binding())
        : f.owner.stopSession(binding()));
      assert.equal(stopped.phase, 'closed');
      assert.equal(stopped.custody, 'released');
      assert.equal(stopped.openFingerprint, null);
      assert.equal(f.count().opens, 0);
      assert.equal(
        f.targetWrites().some((row) => row.phase === 'opening' || row.custody === 'unknown'),
        false
      );
      await rejected; // Settles while the captured preparation barrier is still closed.
      f.release();
      await tick();
      assert.deepEqual(f.owner.readCapturedSession(binding()).record, stopped);
      await assert.rejects(f.owner.openSession({ binding: binding(), config: config() }), held);
      assert.equal(f.count().opens, 0);
    }
  );

test(
  'foreign Stop cannot retire a permitted original preparation',
  { timeout: 10000 },
  async (t) => {
    const f = fixture(t);
    f.arm();
    const pending = f.track(f.owner.openSession({ binding: binding(), config: config() }));
    const context = await f.entered();
    f.control(false);
    await assert.rejects(f.owner.stopSession(binding()), { code: 'forbidden' });
    context.assertCurrent();
    assert.deepEqual(f.targetWrites(), []);
    f.control(true);
    f.release();
    assert.equal((await pending).phase, 'allocated');
    assert.equal(f.count().opens, 1);
  }
);

test(
  'Stop retains its running preparation slot until the actual callback settles',
  { timeout: 10000 },
  async (t) => {
    const f = fixture(t);
    f.arm();
    const pending = f.track(f.owner.openSession({ binding: binding(), config: config() }));
    const refused = assert.rejects(pending, held);
    await f.entered();
    const stopped = await f.owner.stopSession(binding());
    await refused;
    assert.equal(stopped.custody, 'released');
    const replacement = f.track(f.owner.openSession({ binding: binding(2), config: config(2) }));
    const replacementOutcome = Promise.allSettled([replacement]);
    try {
      await tick();
      assert.deepEqual(
        f.count(),
        { prepares: 1, opens: 0 },
        'no replacement callback before original settlement'
      );
      await assert.rejects(replacement, held);
    } finally {
      f.release();
      await replacementOutcome;
      await tick();
    }
    assert.deepEqual(f.owner.readCapturedSession(binding()).record, stopped);
    f.arm();
    const next = f.track(f.owner.openSession({ binding: binding(2), config: config(2) }));
    await f.entered();
    f.release();
    assert.equal((await next).phase, 'allocated');
    assert.deepEqual(f.count(), { prepares: 2, opens: 1 });
  }
);

test(
  'a failed preparation creates no durable uncertainty and releases its in-memory reservation',
  { timeout: 10000 },
  async (t) => {
    const f = fixture(t);
    f.arm();
    f.failPreparation();
    const pending = f.track(f.owner.openSession({ binding: binding(), config: config() }));
    const rejected = assert.rejects(pending, /TEST preparation failed/);
    await f.entered();
    f.release();
    await rejected;
    assert.deepEqual(f.targetWrites(), []);
    assert.equal(f.count().opens, 0);
    f.arm();
    const next = f.track(f.owner.openSession({ binding: binding(), config: config() }));
    await f.entered();
    f.release();
    assert.equal((await next).phase, 'allocated');
    assert.deepEqual(f.count(), { prepares: 2, opens: 1 });
  }
);

test(
  'provider proof is rechecked inside the original claim fence before opening is written',
  { timeout: 10000 },
  async (t) => {
    const f = fixture(t);
    f.arm();
    const pending = f.track(f.owner.openSession({ binding: binding(), config: config() }));
    const rejected = assert.rejects(pending, held);
    await f.entered();
    f.provider(false);
    f.release();
    await rejected;
    assert.deepEqual(f.targetWrites(), []);
    assert.equal(f.count().opens, 0);
  }
);

for (const kind of ['initial', 'prepared', 'continuation'] as const)
  test(
    'original ' + kind + ' readiness cutoff is enforced before durable Runtime allocation',
    { timeout: 10000 },
    async (t) => {
      const f = fixture(t);
      f.arm();
      let clock = Date.now();
      t.mock.method(Date, 'now', () => clock);
      const startedAtMs = clock,
        deadlineMs = startedAtMs + 1000;
      const attempt: LaunchAttempt = {
        attemptId: 'TEST-original-attempt',
        hostIncarnation: 'TEST-host',
        startedAtMs,
        deadlineMs,
        claimed: true,
        status: 'pending-bootstrap',
        reason: 'opening',
        nativeReady: false,
        contextApplied: false,
        everReady: false,
        usable: false,
        controlAvailable: false,
        noAllocation: false,
      };
      const consumer = launchReadinessSchema.parse({
        schemaVersion: 1,
        groups: [],
        consumers: [
          {
            consumerId: 'a'.repeat(64),
            memberId: binding().memberId,
            actionId: 'TEST-original-action',
            actorDigest: 'b'.repeat(64),
            inputDigest: 'c'.repeat(64),
            binding: binding(),
            sourceAttemptId: attempt.attemptId,
            baseConfigurationDigest: 'd'.repeat(64),
            configurationDigest: 'e'.repeat(64),
            configRevision: config().configRevision,
            disposition: 'pending',
            ...(kind === 'initial'
              ? {
                  initialProfile: {
                    kind: 'native-bootstrap',
                    captureDigest: 'f'.repeat(64),
                    commandId: 'TEST-original-action',
                    actionDigest: 'a'.repeat(64),
                  },
                }
              : kind === 'prepared'
                ? { cutoff: deadlineMs, groupCommandId: 'TEST-original-group' }
                : {
                    continuation: {
                      reference: 'TEST-original-checkpoint',
                      sourceBinding: binding(),
                    },
                    cutoff: deadlineMs,
                  }),
          },
        ],
      }).consumers[0]!;
      const check = () => assertLaunchReadinessConsumable(consumer, () => attempt);
      f.providerCheck(check);
      assert.doesNotThrow(check);
      const opening = f.track(f.owner.openSession({ binding: binding(), config: config() }));
      const result =
        kind === 'continuation'
          ? opening
          : assert.rejects(opening, {
              code: 'hold',
              reason:
                kind === 'initial' ? 'launch-readiness-initial-claim' : 'launch-readiness-expired',
            });
      await f.entered();
      assert.deepEqual(f.targetWrites(), []);
      clock = deadlineMs;
      f.release();
      if (kind === 'continuation') {
        assert.equal(
          (await opening).phase,
          'allocated',
          'original continuation is not given a new cutoff policy'
        );
        assert.equal(f.count().opens, 1);
      } else {
        await result;
        assert.deepEqual(
          f.targetWrites(),
          [],
          'expired preparation cannot publish opening or unknown custody'
        );
        assert.equal(f.owner.readCapturedSession(binding()).record, undefined);
        assert.equal(f.count().opens, 0);
      }
    }
  );

test(
  'a changed full prior row cannot regain its preclaim original after observed restoration',
  { timeout: 10000 },
  async (t) => {
    const f = fixture(t);
    await f.owner.admitDelivery({
      binding: binding(),
      deliveryId: 'TEST-input',
      inputId: 'TEST-input',
      messageId: 'TEST-message',
      content: 'TEST original queued content',
    });
    const original = f.owner.readCapturedSession(binding()).record;
    assert.ok(original);
    f.arm();
    const pending = f.track(f.owner.openSession({ binding: binding(), config: config() }));
    const rejected = assert.rejects(pending, held);
    const context = await f.entered();
    f.files.fenced(binding(), (tx) => {
      const row = tx.get();
      assert.ok(row);
      row.activitySequence = 7;
      tx.put(row);
    });
    assert.throws(context.assertCurrent, held);
    f.files.fenced(binding(), (tx) => tx.put(original));
    f.release();
    await rejected;
    assert.deepEqual(f.owner.readCapturedSession(binding()).record, original);
    assert.equal(f.count().opens, 0);
  }
);

test(
  'shared Runtime waiters retain independent sticky original loss',
  { timeout: 10000 },
  async (t) => {
    const f = fixture(t);
    f.arm();
    let aCurrent = true;
    const a = f.track(
      f.owner.openSession({ binding: binding(), config: config() }, () => {
        if (!aCurrent) throw new RuntimeOwnerError('forbidden');
      })
    );
    const aRejected = assert.rejects(a, held);
    const context = await f.entered();
    const b = f.track(f.owner.openSession({ binding: binding(), config: config() }, () => {}));
    aCurrent = false;
    context.assertCurrent();
    aCurrent = true;
    f.release();
    assert.equal((await b).phase, 'allocated');
    await aRejected;
    assert.deepEqual(f.count(), { prepares: 1, opens: 1 });
  }
);

test(
  'observed admission loss remains sticky even when authorization later returns',
  { timeout: 10000 },
  async (t) => {
    const f = fixture(t);
    f.arm();
    const pending = f.track(f.owner.openSession({ binding: binding(), config: config() }));
    const rejected = assert.rejects(pending);
    const context = await f.entered();
    f.admit(false);
    assert.throws(context.assertCurrent, { code: 'forbidden' });
    f.admit(true);
    f.release();
    await rejected;
    assert.deepEqual(f.targetWrites(), []);
    assert.equal(f.count().opens, 0);
  }
);

test(
  'restore captures full opaque data before preparation and retains the opening-only reader after claim',
  { timeout: 10000 },
  async (t) => {
    const f = fixture(t),
      request = await retained(f);
    f.holdOpen();
    const original = f.files.readCheckpointPayload(request.reference);
    const pending = f.track(f.owner.restoreSession(request));
    const context = await f.entered();
    assert.ok(context.checkpoint);
    await tick();
    assert.deepEqual(context.checkpoint.value, original.opaque);
    assert.deepEqual(f.opaque().preclaimOpaque, original.opaque);
    assert.equal(f.owner.readCapturedSession(request.binding).record, undefined);
    assert.deepEqual(f.targetWrites(2), []);
    await assert.rejects(
      f.owner.readCheckpoint(request.reference, {
        ...request.config,
        checkpointRef: request.reference,
      }),
      held
    );
    f.release();
    const allocation = await f.openEntered();
    assert.equal(
      readRuntimeAllocationOriginal(allocation),
      undefined,
      'a restore without an original callback cannot invent allocation provenance'
    );
    f.releaseOpen();
    assert.equal((await pending).phase, 'allocated');
    assert.deepEqual(f.opaque().postclaimOpaque, original.opaque);
    assert.equal(f.count().opens, 2);
  }
);

test(
  'Stop of a pending restore releases only its original target without waiting or changing retained checkpoint bytes',
  { timeout: 10000 },
  async (t) => {
    const f = fixture(t),
      request = await retained(f);
    const path = join(f.root, 'runtime-checkpoints', request.reference + '.json'),
      before = readFileSync(path, 'utf8');
    const source = f.owner.readCapturedSession(request.sourceBinding).record;
    const pending = f.track(f.owner.restoreSession(request)),
      rejected = assert.rejects(pending, held);
    await f.entered();
    const stopped = await f.owner.stopSession(request.binding);
    assert.equal(stopped.phase, 'closed');
    assert.equal(stopped.custody, 'released');
    await rejected;
    assert.equal(f.count().opens, 1);
    assert.equal(readFileSync(path, 'utf8'), before);
    assert.deepEqual(f.owner.readCapturedSession(request.sourceBinding).record, source);
    f.release();
    await tick();
    assert.equal(
      f.targetWrites(2).some((row) => row.custody === 'unknown'),
      false
    );
  }
);

test(
  'restore rechecks full sibling originals even when the modified field is outside checkpoint compatibility',
  { timeout: 10000 },
  async (t) => {
    const f = fixture(t),
      request = await retained(f);
    const pending = f.track(f.owner.restoreSession(request)),
      rejected = assert.rejects(pending, held);
    await f.entered();
    f.files.fenced(request.sourceBinding, (tx) => {
      const row = tx.get();
      assert.ok(row);
      row.activitySequence = 11;
      tx.put(row);
    });
    f.release();
    await rejected;
    assert.deepEqual(f.targetWrites(2), []);
    assert.equal(f.count().opens, 1);
  }
);

test(
  'restore source authority is checked during preparation and its observed loss cannot heal',
  { timeout: 10000 },
  async (t) => {
    const f = fixture(t),
      request = await retained(f);
    const pending = f.track(f.owner.restoreSession(request)),
      rejected = assert.rejects(pending);
    const context = await f.entered();
    f.readSource(false);
    assert.throws(context.assertCurrent, { code: 'forbidden' });
    f.readSource(true);
    f.release();
    await rejected;
    assert.deepEqual(f.targetWrites(2), []);
    assert.equal(f.count().opens, 1);
  }
);

test(
  'undefined preparation preserves synchronous opening admission for existing providers',
  { timeout: 10000 },
  async (t) => {
    const f = fixture(t);
    const opened = f.track(f.owner.openSession({ binding: binding(), config: config() }));
    assert.equal(f.owner.readCapturedSession(binding()).record?.phase, 'opening');
    assert.deepEqual(f.count(), { prepares: 0, opens: 1 });
    assert.equal((await opened).phase, 'allocated');
  }
);

test(
  'a sole Runtime allocation retains exact callback provenance through its sticky waiter',
  { timeout: 10000 },
  async (t) => {
    const f = fixture(t);
    f.arm();
    f.holdOpen();
    const calls: unknown[][] = [];
    let current = true;
    const original = (...args: unknown[]) => {
      calls.push(args);
      if (!current) throw new RuntimeOwnerError('forbidden');
    };
    const pending = f.track(
      f.owner.openSession({ binding: binding(), config: config() }, original)
    );
    const rejected = assert.rejects(pending, held);
    await f.entered();
    f.release();
    const allocation = await f.openEntered();
    assert.equal(readRuntimeAllocationOriginal(allocation), original);
    assert.equal(readRuntimeAllocationOriginal(original), undefined);
    assert.equal(
      readRuntimeAllocationOriginal(() => allocation()),
      undefined
    );
    assert.equal(readRuntimeAllocationOriginal(allocation.bind(undefined)), undefined);
    assert.equal(
      readRuntimeAllocationOriginal(Object.assign(() => {}, { original })),
      undefined,
      'public callback properties cannot mint Runtime provenance'
    );
    assert.ok(calls.length > 0);
    assert.ok(
      calls.every((args) => args.length === 0),
      'ordinary preparation/allocation checks keep zero arguments'
    );
    const before = calls.length;
    allocation();
    assert.deepEqual(calls.slice(before), [[]]);
    const token = Object.freeze({});
    Reflect.apply(allocation, undefined, [token]);
    assert.deepEqual(
      calls.at(-1),
      [token],
      'the opaque mode reaches the exact original through the aggregate'
    );
    current = false;
    assert.throws(() => Reflect.apply(allocation, undefined, [token]), held);
    current = true;
    const afterLoss = calls.length;
    assert.throws(allocation, held);
    assert.throws(() => Reflect.apply(allocation, undefined, [token]), held);
    assert.equal(
      calls.length,
      afterLoss,
      'neither invocation mode can bypass the observed waiter loss'
    );
    f.releaseOpen();
    await rejected;
    assert.deepEqual(f.count(), { prepares: 1, opens: 0 });
  }
);

test(
  'a shared caller observed lost after claim cannot revive while the other original caller survives',
  { timeout: 10000 },
  async (t) => {
    const f = fixture(t);
    f.arm();
    f.holdOpen();
    let aCurrent = true;
    const a = f.track(
      f.owner.openSession({ binding: binding(), config: config() }, () => {
        if (!aCurrent) throw new RuntimeOwnerError('forbidden');
      })
    );
    const aRejected = assert.rejects(a, held);
    await f.entered();
    const b = f.track(f.owner.openSession({ binding: binding(), config: config() }, () => {}));
    f.release();
    const allocation = await f.openEntered();
    assert.equal(
      readRuntimeAllocationOriginal(allocation),
      undefined,
      'multiple original waiters retain their independent aggregate without a single-caller alias'
    );
    assert.equal(f.owner.readCapturedSession(binding()).record?.phase, 'opening');
    aCurrent = false;
    allocation();
    aCurrent = true;
    f.releaseOpen();
    assert.equal((await b).phase, 'allocated');
    await aRejected;
    assert.deepEqual(f.count(), { prepares: 1, opens: 1 });
  }
);

// A provider may retain a preparation step that checks this context. After its first await the
// allocation runs outside any physical original check scope, so the claimed preparation must refuse
// there by itself, without losing the allocation it already owns.
test(
  'a claimed preparation context holds during its allocation and after it',
  { timeout: 10000 },
  async (t) => {
    const f = fixture(t);
    f.arm();
    f.holdOpen();
    const opening = f.track(f.owner.openSession({ binding: binding(), config: config() }));
    const context = await f.entered();
    f.release();
    await f.openEntered();
    assert.equal(f.owner.readCapturedSession(binding()).record?.phase, 'opening');
    const authorized = f.authorizations();
    assert.throws(() => context.assertCurrent(), held, 'refused while its allocation runs');
    assert.equal(f.authorizations(), authorized, 'as claimed, before reading any authority');
    f.releaseOpen();
    assert.equal((await opening).phase, 'allocated', 'the refusal never fails the claimed allocation');
    assert.throws(() => context.assertCurrent(), held);
    await f.owner.stopSession(binding());
  }
);

function originalPath(root: string, selected = binding()): string {
  return join(
    root,
    'runtime-sessions',
    runtimeDigest({
      backendId: selected.backendId,
      teamId: selected.teamId,
      memberId: selected.memberId,
    }),
    `${runtimeDigest(selected)}.json`
  );
}

test('checking initial member release writes nothing and requires supported exact activity evidence', async (t) => {
  const f = fixture(t, true),
    unsupported = fixture(t);
  assert.doesNotThrow(() => f.owner.assertMemberReleased(binding()));
  assert.throws(() => unsupported.owner.assertMemberReleased(binding()), held);
  f.readSource(false);
  assert.doesNotThrow(
    () => f.owner.assertMemberReleased(binding()),
    'trusted composition keeps its own Team read authority'
  );
  const unavailable = t.mock.method(f.files, 'hasRetainedActivity', () => {
    throw new Error('TEST unreadable original');
  });
  assert.throws(() => f.owner.assertMemberReleased(binding()), held);
  unavailable.mock.restore();
  assert.deepEqual(f.writes, []);
  assert.deepEqual(f.count(), { prepares: 0, opens: 0 });
  f.arm();
  const other = { ...binding(), memberId: 'TEST-unrelated' };
  const opening = f.track(f.owner.openSession({ binding: other, config: config() }));
  const rejected = assert.rejects(opening, held);
  await f.entered();
  assert.doesNotThrow(
    () => f.owner.assertMemberReleased(binding()),
    'another member does not own this release'
  );
  f.owner.sealPreparations();
  f.release();
  await rejected;
  await f.owner.settlePreparations();
  assert.deepEqual(f.writes, []);
});

test('abandoned and completed but unconsumed preparation block initial release until actual settlement', async (t) => {
  for (const completed of [false, true]) {
    const f = fixture(t, true);
    f.arm();
    const opening = f.track(f.owner.openSession({ binding: binding(), config: config() }));
    const rejected = assert.rejects(opening, held);
    await f.entered();
    if (completed) f.release();
    const writes = f.writes.length;
    assert.throws(() => f.owner.assertMemberReleased(binding()), held);
    assert.throws(
      () => f.owner.assertMemberReleased({ ...binding(2), runId: 'TEST-new-run' }),
      held
    );
    assert.equal(f.writes.length, writes);
    await f.owner.stopCapturedSession(binding());
    await rejected;
    if (!completed) {
      assert.throws(
        () => f.owner.assertMemberReleased(binding()),
        held,
        'public rejection cannot release the still-owned original callback'
      );
      f.release();
    }
    await f.owner.settlePreparations();
    assert.doesNotThrow(() => f.owner.assertMemberReleased(binding()));
    assert.deepEqual(f.count(), { prepares: 1, opens: 0 });
  }
});

for (const withoutPreparation of [false, true])
  test(`claimed native open remains owned when its durable row disappears (without preparation=${withoutPreparation})`, async (t) => {
    const f = fixture(t, true, withoutPreparation);
    f.arm();
    f.holdOpen();
    const opening = f.track(f.owner.openSession({ binding: binding(), config: config() }));
    if (!withoutPreparation) {
      await f.entered();
      f.release();
    }
    await f.openEntered();
    assert.equal(f.count().opens, 0);
    const path = originalPath(f.root),
      bytes = readFileSync(path);
    unlinkSync(path);
    try {
      const writes = f.writes.length;
      assert.throws(
        () => f.owner.assertMemberReleased({ ...binding(3), runId: 'TEST-new-run' }),
        held,
        'the actual pending native open is found across all sibling runs and generations'
      );
      await assert.rejects(
        f.owner.openSession({ binding: binding(2), config: config(2) }),
        held,
        'lost durable state cannot create a competing original while its actual opener is pending'
      );
      assert.equal(f.writes.length, writes);
      let settled = false;
      const drain = f.owner.settlePreparations().then(() => {
        settled = true;
      });
      await tick();
      assert.equal(settled, false);
      writeFileSync(path, bytes);
      f.releaseOpen();
      assert.equal((await opening).phase, 'allocated');
      await drain;
      await f.owner.stopCapturedSession(binding());
      assert.doesNotThrow(() => f.owner.assertMemberReleased(binding()));
    } finally {
      if (f.count().opens === 0) writeFileSync(path, bytes);
      f.releaseOpen();
    }
  });

test('live driver and pending physical close block every member alias after original row loss', async (t) => {
  const f = fixture(t, true);
  await f.owner.openSession({ binding: binding(), config: config() });
  const path = originalPath(f.root),
    allocated = readFileSync(path);
  unlinkSync(path);
  try {
    const writes = f.writes.length;
    assert.throws(
      () => f.owner.assertMemberReleased({ ...binding(2), runId: 'TEST-other-run' }),
      held
    );
    assert.equal(f.writes.length, writes);
  } finally {
    writeFileSync(path, allocated);
  }
  const driver = f.drivers[0]!,
    originalClose = driver.close.bind(driver);
  const entered = Promise.withResolvers<void>(),
    release = Promise.withResolvers<void>();
  t.mock.method(driver, 'close', async () => {
    entered.resolve();
    await release.promise;
    return originalClose();
  });
  const closing = f.track(f.owner.stopCapturedSession(binding()));
  await entered.promise;
  const inFlight = readFileSync(path);
  unlinkSync(path);
  try {
    const writes = f.writes.length;
    assert.throws(
      () => f.owner.assertMemberReleased({ ...binding(4), runId: 'TEST-newer-run' }),
      held
    );
    assert.equal(f.writes.length, writes);
  } finally {
    writeFileSync(path, inFlight);
    release.resolve();
  }
  assert.equal((await closing).custody, 'released');
  assert.doesNotThrow(() => f.owner.assertMemberReleased(binding()));
});

test('initial release keeps unresolved durable work and orphan original activity held without rewriting either', async (t) => {
  const f = fixture(t, true),
    selected = binding();
  const delivery = {
    binding: selected,
    deliveryId: 'TEST-queued',
    inputId: 'TEST-queued',
    messageId: 'TEST-message',
    content: 'TEST original',
  };
  await f.owner.admitDelivery(delivery);
  assert.throws(() => f.owner.assertMemberReleased(selected), held);
  await f.owner.cancelDelivery(delivery);
  assert.doesNotThrow(() => f.owner.assertMemberReleased(selected));
  await f.owner.openSession({ binding: selected, config: config() });
  await f.owner.stopCapturedSession(selected);
  const original = f.owner.readCapturedSession(selected).record!;
  assert.ok(original.checkpoints?.some((row) => row.status === 'published'));
  const changes: Array<(row: RuntimeSessionRecord) => void> = [
    (row) => {
      row.sealed = false;
    },
    (row) => {
      row.custody = 'unknown';
    },
    (row) => {
      // Only a confirmed close turns interrupted work into unknown history; a claim stays live.
      row.inputs[0]!.phase = 'consumed';
    },
    (row) => {
      row.control = {
        inputId: row.inputs[0]!.intent.inputId,
        operationRef: row.inputs[0]!.operationRef,
        phase: 'pending',
      };
    },
    (row) => {
      row.interactions.push({
        interactionRef: 'TEST-pending-interaction',
        inputId: row.inputs[0]!.intent.inputId,
        operationRef: row.inputs[0]!.operationRef,
        kind: 'permission',
        expiresAt: Date.now() + 1000,
        phase: 'pending',
      });
    },
    (row) => {
      const checkpoint = row.checkpoints![0]!;
      checkpoint.status = 'capturing';
      delete checkpoint.reference;
      delete checkpoint.payloadDigest;
      delete checkpoint.historyDigest;
    },
  ];
  for (const change of changes) {
    const changed = structuredClone(original);
    change(changed);
    f.files.fenced(selected, (tx) => tx.put(changed));
    const writes = f.writes.length,
      bytes = readFileSync(originalPath(f.root));
    assert.throws(
      () => f.owner.assertMemberReleased({ ...binding(2), runId: 'TEST-other-run' }),
      held
    );
    assert.equal(f.writes.length, writes);
    assert.deepEqual(readFileSync(originalPath(f.root)), bytes);
  }
  f.files.fenced(selected, (tx) => tx.put(original));
  assert.doesNotThrow(() => f.owner.assertMemberReleased(selected));
  const bytes = readFileSync(originalPath(f.root));
  unlinkSync(originalPath(f.root));
  try {
    assert.equal(f.files.hasRetainedActivity(selected), true);
    const writes = f.writes.length;
    assert.throws(
      () => f.owner.assertMemberReleased(selected),
      held,
      'retained exact activity cannot become empty initial state'
    );
    assert.equal(f.writes.length, writes);
  } finally {
    writeFileSync(originalPath(f.root), bytes);
  }
});

/** A closed, sealed, released record whose interrupted work was left uncertain. */
async function interruptedRecord(t: TestContext) {
  const f = fixture(t, true), selected = binding();
  const delivery = { binding: selected, deliveryId: 'TEST-queued', inputId: 'TEST-queued',
    messageId: 'TEST-message', content: 'TEST original' };
  await f.owner.admitDelivery(delivery);
  await f.owner.cancelDelivery(delivery);
  await f.owner.openSession({ binding: selected, config: config() });
  await f.owner.stopCapturedSession(selected);
  const record = f.owner.readCapturedSession(selected).record!;
  const input = record.inputs[0]!, base = { inputId: input.intent.inputId, operationRef: input.operationRef };
  const unknownWork: Record<string, (row: RuntimeSessionRecord) => void> = {
    input: (row) => { row.inputs[0]!.phase = 'unknown'; },
    interaction: (row) => { row.interactions.push({ ...base, interactionRef: 'TEST-unknown',
      kind: 'permission', expiresAt: Date.now() + 1000, phase: 'unknown' }); },
    control: (row) => { row.control = { ...base, phase: 'unknown' }; },
  };
  return { f, selected, record, unknownWork };
}

test('a confirmed close turns unknown work into history; anything less keeps it held', async (t) => {
  const { f, selected, record, unknownWork } = await interruptedRecord(t);
  assert.equal(record.phase, 'closed');
  assert.equal(record.sealed, true);
  assert.equal(record.custody, 'released');
  const live: Record<string, (row: RuntimeSessionRecord) => void> = {
    claimedInput: (row) => { row.inputs[0]!.phase = 'consumed'; },
    pendingControl: (row) => { row.control = { inputId: row.inputs[0]!.intent.inputId,
      operationRef: row.inputs[0]!.operationRef, phase: 'pending' }; },
  };
  const weaken: Record<string, (row: RuntimeSessionRecord) => void> = {
    unsealed: (row) => { row.sealed = false; },
    custodyUnknown: (row) => { row.custody = 'unknown'; },
    custodyOwned: (row) => { row.custody = 'owned'; },
  };
  for (const [kind, apply] of Object.entries(unknownWork)) {
    const row = structuredClone(record);
    apply(row);
    assert.equal(settledRuntimeWork(row), true, kind + ' is history after a confirmed close');
    f.files.fenced(selected, (tx) => tx.put(row));
    assert.doesNotThrow(() => f.owner.assertMemberReleased(selected), kind);
    for (const [how, weakenRow] of Object.entries(weaken)) {
      const weak = structuredClone(row);
      weakenRow(weak);
      assert.equal(settledRuntimeWork(weak), false, kind + ' stays held when ' + how);
    }
  }
  for (const [kind, apply] of Object.entries(live)) {
    const row = structuredClone(record);
    apply(row);
    assert.equal(settledRuntimeWork(row), false, kind + ' is never history');
  }
});

test('unavailable-material release accepts unknown work only after a confirmed close', async (t) => {
  const { record, unknownWork } = await interruptedRecord(t);
  const check = (row: RuntimeSessionRecord) => () => assertUnavailableRuntimeReleased({
    unavailable: new Map([['TEST-team', []]]),
    teams: new Map([['TEST-team', { definition: { binding: { backendId: 'TEST-backend', teamId: 'TEST-team' },
      scope: { runId: 'TEST-run' }, members: [{ delivery: binding() }] } } as never]]),
    store: () => ({}) as never,
    record: () => undefined,
    assertRecordScope() {},
    source: () => undefined,
    readRuntimeSiblings: () => [row],
  });
  for (const [kind, apply] of Object.entries(unknownWork)) {
    const row = structuredClone(record);
    apply(row);
    assert.doesNotThrow(check(row), kind);
    row.sealed = false;
    assert.throws(check(row), held, kind + ' without a seal');
  }
});

for (const kind of ['open', 'restore'] as const) {
  test('prepared ' + kind + ' matches and consumes the same actual flight without a replacement', async t => {
    const f = fixture(t);
    const request: RuntimeSessionPreparationRequest = kind === 'restore'
      ? { kind, ...await retained(f) }
      : { kind, binding: binding(), config: config() };
    if (kind === 'open') f.arm();
    const authority = request.kind === 'restore' ? () => f.assertSourceRead(request.sourceBinding) : undefined;
    const flight = f.owner.prepareSession(request, authority);
    await f.entered(); f.release();
    const prepared = await flight.result;
    assert.deepEqual(await flight.settlement, { confirmed: true });
    const before = f.count(), writes = f.targetWrites(request.config.generation).length;
    assert.equal(before.prepares, 1);
    const wrong = request.kind === 'restore'
      ? { ...request, reference: 'cp1-' + 'f'.repeat(64) }
      : { ...request, binding: binding(2), config: config(2) };
    assert.throws(() => prepared.open(wrong), held);
    assert.deepEqual(f.count(), before);
    assert.equal(f.targetWrites(request.config.generation).length, writes);
    const opened = await prepared.open(structuredClone(request));
    assert.equal(opened.phase, 'allocated');
    assert.deepEqual(opened.binding, request.binding);
    assert.deepEqual(f.count(), { prepares: 1, opens: before.opens + 1 });
    await f.owner.stopSession(request.binding);
    await f.owner.settlePreparations();
  });
}

for (const fault of ['stale-original', 'getter-revocation', 'getter-throw'] as const) {
  test('prepared request matching refuses ' + fault + ' before any Runtime allocation', async t => {
    const f = fixture(t); f.arm();
    const request: RuntimeSessionPreparationRequest = { kind: 'open', binding: binding(), config: config() };
    const flight = f.owner.prepareSession(request);
    await f.entered(); f.release();
    const prepared = await flight.result;
    assert.deepEqual(await flight.settlement, { confirmed: true });
    const error = new Error('TEST selected request getter');
    let gets = 0;
    const selected = fault === 'stale-original'
      ? { ...request, binding: binding(2), config: config(2) }
      : { ...request, get config() {
          gets++;
          if (fault === 'getter-throw') throw error;
          f.admit(false);
          return request.config;
        } };
    if (fault !== 'getter-revocation') f.admit(false);
    assert.throws(() => prepared.open(selected), { code: 'forbidden' });
    assert.equal(gets, fault === 'stale-original' ? 0 : 1);
    assert.deepEqual(f.count(), { prepares: 1, opens: 0 });
    assert.deepEqual(f.targetWrites(), []);
    f.admit(true);
    assert.throws(() => prepared.open(request), held, 'observed original loss cannot revive');
    flight.abandon();
    await f.owner.settlePreparations();
  });
}

function aggregatePreparation(
  f: ReturnType<typeof fixture>,
  inspect?: (prepared: RuntimeSessionPreparation) => void
) {
  const store = new TeamOwnerStore(f.root, 'TEST-team'),
    launchId = 'TEST-owned-preclaim';
  let now = Date.now(),
    inspection: Promise<void> | undefined;
  const launch = new TeamLaunchOwner({
    definition: {
      launchId,
      rosterRevision: 'TEST-roster',
      members: [
        {
          memberId: binding().memberId,
          binding: binding(),
          configurationDigest: runtimeDigest(config()),
          contextDigest: runtimeDigest('TEST-context'),
          configRevision: config().configRevision,
          timeoutMs: 30_000,
          skipped: false,
        },
      ],
    },
    store,
    hostIncarnation: 'TEST-host',
    now: () => now,
    authorized: (_action, action) => store.fenced(action),
    runtime: {
      read: () => {
        const original = f.owner.readCapturedSession(binding());
        return {
          ...(original.record ? { record: original.record } : {}),
          attached: original.attached,
          nativeReady: false,
        };
      },
      prepareMember: (_memberId, authority, original) => {
        const flight = f.owner.prepareSession(
          { kind: 'open', binding: binding(), config: config() },
          authority,
          original
        );
        if (inspect) inspection = flight.result.then(inspect);
        return flight;
      },
      open: async (_memberId, _authority, prepared) => {
        assert.ok(prepared instanceof RuntimeSessionPreparation);
        await RuntimeSessionPreparation.prototype.open.call(prepared, {
          kind: 'open',
          binding: binding(),
          config: config(),
        });
      },
    },
  });
  return {
    launch,
    store,
    inspection: () => inspection,
    advance: (ms: number) => {
      now += ms;
    },
    path: `launches/${runtimeDigest(launchId)}.json`,
    readAttempt: () =>
      store.fenced(() => {
        const member = store.read<TeamLaunchRecord>(
          `launches/${runtimeDigest(launchId)}.json`
        )!.members[0]!;
        return structuredClone(
          member.attempts.find((row) => row.attemptId === member.currentAttemptId)!
        );
      }),
  };
}

test(
  'aggregate preclaim consumes one actual Runtime preparation only after its own durable claim',
  { timeout: 10000 },
  async (t) => {
    const f = fixture(t);
    f.arm();
    let premature = 0;
    const a = aggregatePreparation(f, (prepared) => {
      assert.throws(() => prepared.open(), /Team launch hold/);
      assert.throws(
        () => prepared.assertMatches({ kind: 'open', binding: binding(2), config: config(2) }),
        held
      );
      assert.equal(f.owner.readCapturedSession(binding()).record, undefined);
      premature++;
    });
    const opening = a.launch.startMember(binding().memberId)!;
    const context = await f.entered();
    const original = a.launch.read().members[0]!.attempt;
    assert.equal(original.claimed, false);
    assert.equal(original.noAllocation, true);
    assert.equal(original.reason, 'preparing');
    assert.ok(context.assertLaunchAttempt);
    const exactAttempt = a.readAttempt();
    assert.equal(context.assertLaunchAttempt(exactAttempt, exactAttempt), 'preparing');
    assert.deepEqual(f.targetWrites(), []);
    assert.equal(a.launch.startMember(binding().memberId), opening);
    await assert.rejects(f.owner.openSession({ binding: binding(), config: config() }), held);
    f.release();
    await opening;
    await a.inspection();
    assert.equal(premature, 1);
    assert.deepEqual(f.count(), { prepares: 1, opens: 1 });
    const claimed = a.launch.read().members[0]!.attempt;
    assert.equal(claimed.claimed, true);
    assert.equal(claimed.startedAtMs, original.startedAtMs);
    assert.equal(claimed.deadlineMs, original.deadlineMs);
    await f.owner.stopSession(binding());
    a.launch.seal();
    await a.launch.settlePreparations();
  }
);

for (const fault of ['foreign-attempt', 'expired', 'runtime-denied'] as const)
  test(
    'joined Launch and Runtime preparation guard rejects ' + fault + ' without allocation',
    { timeout: 10000 },
    async (t) => {
      const f = fixture(t);
      f.arm();
      const a = aggregatePreparation(f);
      const opening = a.launch.startMember(binding().memberId)!;
      const context = await f.entered();
      const original = a.readAttempt();
      assert.ok(context.assertLaunchAttempt);
      const check = context.assertLaunchAttempt;
      assert.equal(check(original, original), 'preparing');
      if (fault === 'expired') a.advance(30_001);
      if (fault === 'runtime-denied') f.admit(false);
      assert.throws(
        () =>
          check(
            original,
            fault === 'foreign-attempt' ? { ...original, attemptId: 'TEST-foreign' } : original
          ),
        fault === 'runtime-denied' ? { code: 'forbidden' } : /Team launch hold/
      );
      f.admit(true);
      assert.throws(() => check(original, original), held, 'Observed loss is sticky');
      f.release();
      await opening;
      await a.launch.settlePreparations();
      await f.owner.settlePreparations();
      assert.deepEqual(f.count(), { prepares: 1, opens: 0 });
      assert.deepEqual(f.targetWrites(), []);
      a.launch.seal();
    }
  );

test(
  'aggregate public abandonment retains the actual unfinished preparation and has no Runtime claim',
  { timeout: 10000 },
  async (t) => {
    const f = fixture(t);
    f.arm();
    const a = aggregatePreparation(f),
      finalizer = Promise.withResolvers<{ confirmed: true }>();
    const opening = a.launch.startMember(binding().memberId)!;
    const context = await f.entered();
    context.retainSettlement(finalizer.promise);
    a.launch.abandonPreparation(binding().memberId);
    await opening;
    let drained = false;
    const draining = a.launch.settlePreparations().then(() => {
      drained = true;
    });
    await tick();
    assert.equal(drained, false);
    assert.equal(f.owner.readCapturedSession(binding()).record, undefined);
    assert.deepEqual(f.count(), { prepares: 1, opens: 0 });
    f.release();
    await tick();
    assert.equal(drained, false);
    finalizer.resolve({ confirmed: true });
    await draining;
    await f.owner.settlePreparations();
    assert.deepEqual(f.targetWrites(), []);
    assert.equal(a.launch.read().members[0]!.attempt.claimed, false);
    a.launch.seal();
  }
);

test(
  'aggregate and Runtime preserve unconfirmed preparation debt after public abandonment',
  { timeout: 10000 },
  async (t) => {
    const f = fixture(t, true);
    f.arm();
    const a = aggregatePreparation(f),
      finalizer = Promise.withResolvers<{ confirmed: false }>();
    const opening = a.launch.startMember(binding().memberId)!;
    const context = await f.entered();
    context.retainSettlement(finalizer.promise);
    a.launch.abandonPreparation(binding().memberId);
    await opening;
    f.release();
    finalizer.resolve({ confirmed: false });
    await assert.rejects(a.launch.settlePreparations(), /Team launch hold/);
    await assert.rejects(f.owner.settlePreparations(), held);
    assert.throws(() => f.owner.assertMemberReleased(binding()), held);
    assert.deepEqual(f.count(), { prepares: 1, opens: 0 });
    assert.deepEqual(f.targetWrites(), []);
    assert.equal(a.launch.read().members[0]!.attempt.status, 'unknown');
    a.launch.seal();
  }
);

test(
  'aggregate preparation does not renew its original attempt deadline before claim',
  { timeout: 10000 },
  async (t) => {
    const f = fixture(t);
    f.arm();
    const a = aggregatePreparation(f);
    const opening = a.launch.startMember(binding().memberId)!;
    await f.entered();
    const original = a.launch.read().members[0]!.attempt;
    a.advance(30_001);
    f.release();
    await opening;
    await a.launch.settlePreparations();
    const current = a.launch.read().members[0]!.attempt;
    assert.equal(current.claimed, false);
    assert.equal(current.noAllocation, true);
    assert.equal(current.startedAtMs, original.startedAtMs);
    assert.equal(current.deadlineMs, original.deadlineMs);
    assert.equal(a.launch.startMember(binding().memberId), undefined);
    assert.deepEqual(f.count(), { prepares: 1, opens: 0 });
    assert.deepEqual(f.targetWrites(), []);
    a.launch.seal();
  }
);

test(
  'late aggregate preparation cannot claim a replacement original attempt',
  { timeout: 10000 },
  async (t) => {
    const f = fixture(t);
    f.arm();
    const a = aggregatePreparation(f);
    const opening = a.launch.startMember(binding().memberId)!;
    await f.entered();
    a.store.fenced(() => {
      const record = a.store.read<TeamLaunchRecord>(a.path)!;
      const member = record.members[0]!,
        original = member.attempts[0]!;
      member.currentAttemptId = 'TEST-replacement-attempt';
      member.attempts.push({ ...original, attemptId: member.currentAttemptId });
      a.store.write(a.path, record);
    });
    f.release();
    await opening;
    await a.launch.settlePreparations();
    const current = a.launch.read().members[0]!.attempt;
    assert.equal(current.attemptId, 'TEST-replacement-attempt');
    assert.equal(current.claimed, false);
    assert.deepEqual(f.count(), { prepares: 1, opens: 0 });
    assert.deepEqual(f.targetWrites(), []);
    a.launch.seal();
  }
);

async function retainedAggregatePreparation(
  t: TestContext,
  options: {
    hostIncarnation?: string;
    prepare?: boolean;
    inspect?: (prepared: RuntimeSessionPreparation) => void;
  } = {}
) {
  const f = fixture(t),
    request = await retained(f);
  const store = new TeamOwnerStore(f.root, 'TEST-team');
  const launchId = 'TEST-retained-aggregate',
    path = `launches/${runtimeDigest(launchId)}.json`;
  const source: ExpectedLaunchMember = {
    memberId: request.binding.memberId,
    binding: request.sourceBinding,
    configurationDigest: runtimeDigest(config()),
    contextDigest: runtimeDigest('TEST-context'),
    configRevision: request.config.configRevision,
    runtimeGeneration: 1,
    timeoutMs: 30_000,
    skipped: false,
  };
  const originalSource = f.owner.readSession(request.sourceBinding).record;
  assert.equal(originalSource?.phase, 'closed');
  assert.equal(originalSource?.custody, 'released');
  assert.ok(
    originalSource?.checkpoints?.some(
      (row) => row.status === 'published' && row.reference === request.reference
    )
  );
  const sourcePath = originalPath(f.root, request.sourceBinding),
    sourceBytes = readFileSync(sourcePath),
    checkpointPath = join(f.root, 'runtime-checkpoints', request.reference + '.json'),
    sourceCheckpoint = readFileSync(checkpointPath);
  assert.deepEqual(JSON.parse(sourceBytes.toString('utf8')), originalSource);
  const assertSource = () => {
    // Runtime already validates its complete journal original under this member's transaction.
    // The independent source guard checks the same authority and captured bytes without relocking it.
    f.assertSourceRead(request.sourceBinding);
    assert.deepEqual(readFileSync(sourcePath), sourceBytes);
    assert.deepEqual(readFileSync(checkpointPath), sourceCheckpoint);
    f.assertSourceRead(request.sourceBinding);
  };
  let selected = request.sourceBinding,
    now = Date.now();
  const entered = Promise.withResolvers<void>(),
    release = Promise.withResolvers<void>();
  const old = new TeamLaunchOwner({
    definition: { launchId, rosterRevision: 'TEST-roster', members: [source] },
    store,
    hostIncarnation: 'TEST-host',
    now: () => now,
    authorized: (_action, action) => store.fenced(action),
    runtime: {
      read: () => {
        const original = f.owner.readCapturedSession(selected);
        return {
          ...(original.record ? { record: original.record } : {}),
          attached: original.attached,
          nativeReady: false,
        };
      },
      open: async () => {
        entered.resolve();
        await release.promise;
        // Simulate a crash after the actual aggregate claim and before Runtime admission.
      },
    },
  });
  const commandId = 'TEST-retained-restore';
  old.selectRestore(
    {
      commandId,
      member: {
        ...source,
        binding: request.binding,
        runtimeGeneration: request.config.generation,
        configurationDigest: runtimeDigest(request.config),
        baseConfigurationDigest: source.configurationDigest!,
        restore: { commandId, reference: request.reference, sourceBinding: request.sourceBinding },
      },
    },
    assertSource,
    () => {
      selected = request.binding;
    }
  );
  const opening = old.startMember(request.binding.memberId, assertSource);
  assert.ok(opening);
  try {
    await Promise.race([
      entered.promise,
      opening.then(() => assert.fail('original open was not entered')),
    ]);
  } finally {
    old.seal();
    release.resolve();
    await opening;
  }
  const saved = store.fenced(() => store.read<TeamLaunchRecord>(path)!);
  const member = saved.members[0]!;
  const originalAttempt = structuredClone(
    member.attempts.find((row) => row.attemptId === member.currentAttemptId)!
  );
  assert.equal(originalAttempt.claimed, true);
  assert.equal(originalAttempt.hostIncarnation, 'TEST-host');
  assert.equal(originalAttempt.status, 'pending-bootstrap');
  assert.equal(f.owner.readCapturedSession(request.binding).record, undefined);
  const bytes = readFileSync(join(store.directory, path));
  const checkpoint = readFileSync(join(f.root, 'runtime-checkpoints', request.reference + '.json'));
  const hostIncarnation = options.hostIncarnation ?? 'TEST-cold-host';
  const owner = f.reopen(hostIncarnation),
    adopted: LaunchAttempt[] = [];
  const readAttempt = () =>
    store.fenced(() => {
      const current = store.read<TeamLaunchRecord>(path)!.members[0]!;
      return structuredClone(
        current.attempts.find((row) => row.attemptId === current.currentAttemptId)!
      );
    });
  let evidence: RuntimeLaunchPreparationEvidence | undefined;
  let inspection: Promise<void> | undefined;
  const runtime: TeamLaunchOptions['runtime'] = {
    read: () => {
      const original = owner.readCapturedSession(request.binding);
      return {
        ...(original.record ? { record: original.record } : {}),
        attached: original.attached,
        nativeReady: false,
      };
    },
    open: async (_memberId, authority, prepared) => {
      const current = readAttempt();
      assert.equal(current.claimed, true);
      assert.equal(current.noAllocation, false);
      assert.equal(current.hostIncarnation, hostIncarnation);
      assert.equal(current.status, 'pending-bootstrap');
      assert.equal(current.reason, 'opening');
      assert.equal(current.startedAtMs, originalAttempt.startedAtMs);
      assert.equal(current.deadlineMs, originalAttempt.deadlineMs);
      adopted.push(current);
      if (options.prepare === false) {
        assert.equal(prepared, undefined);
        await owner.restoreSession(request, authority);
      } else {
        assert.ok(prepared instanceof RuntimeSessionPreparation);
        assert.ok(evidence);
        assert.equal(evidence.assertAttempt(originalAttempt, current), 'claimed');
        evidence.assertClaimed();
        await RuntimeSessionPreparation.prototype.open.call(prepared, {
          kind: 'restore',
          ...request,
        });
      }
    },
  };
  if (options.prepare !== false)
    runtime.prepareMember = (_memberId, authority, original) => {
      evidence = original;
      const flight = owner.prepareSession({ kind: 'restore', ...request }, authority, original);
      const inspect = options.inspect;
      if (inspect) inspection = flight.result.then(inspect);
      return flight;
    };
  const launch = TeamLaunchOwner.reopenOriginal({
    launchId,
    store,
    hostIncarnation,
    runtime,
    now: () => now,
    authorized: (_action, action) => store.fenced(action),
    assertOriginal: () => {
      const original = store.read<TeamLaunchRecord>(path);
      assert.deepEqual(original?.definition, saved.definition);
    },
  });
  assert.ok(launch);
  f.onCleanup(async () => {
    launch.seal();
    const stopping = owner.stopCapturedSession(request.binding);
    await Promise.allSettled([stopping, launch.settlePreparations()]);
    await owner.settlePreparations();
  });
  return {
    f,
    request,
    store,
    path,
    owner,
    launch,
    originalAttempt,
    bytes,
    checkpoint,
    assertSource,
    readAttempt,
    adopted,
    inspection: () => inspection,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

for (const hostIncarnation of ['TEST-host', 'TEST-cold-host'])
  test(
    'retained restore qualifies its original claim before adoption by ' + hostIncarnation,
    { timeout: 10000 },
    async (t) => {
      let premature = 0;
      const a = await retainedAggregatePreparation(t, {
        hostIncarnation,
        inspect(prepared) {
          assert.throws(() => prepared.open(), /Team launch hold/);
          premature++;
        },
      });
      const opening = a.launch.startMember(a.request.binding.memberId, a.assertSource)!;
      const context = await a.f.entered();
      assert.ok(context.launch);
      assert.equal(context.launch.assertAttempt(a.originalAttempt, a.readAttempt()), 'retained');
      assert.ok(context.assertLaunchAttempt);
      assert.equal(context.assertLaunchAttempt(a.originalAttempt, a.readAttempt()), 'retained');
      assert.throws(() => context.launch!.assertClaimed(), /Team launch hold/);
      assert.throws(
        () =>
          context.launch!.assertAttempt(
            { ...a.originalAttempt, hostIncarnation: 'TEST-foreign-host' },
            a.readAttempt()
          ),
        /Team launch hold/
      );
      assert.equal(context.launch.assertAttempt(a.originalAttempt, a.readAttempt()), 'retained');
      assert.equal(a.launch.read().members[0]!.attempt.reason, 'preparing');
      a.launch.refresh();
      assert.deepEqual(
        readFileSync(join(a.store.directory, a.path)),
        a.bytes,
        'read and refresh cannot rewrite the original retained attempt before adoption'
      );
      assert.deepEqual(a.f.targetWrites(2), []);
      await assert.rejects(
        a.owner.restoreSession(a.request),
        held,
        'an ordinary same-request waiter cannot consume the aggregate preparation'
      );
      a.f.release();
      await opening;
      await a.inspection();
      assert.equal(premature, 1);
      assert.equal(a.adopted.length, 1);
      assert.deepEqual(a.f.count(), { prepares: 1, opens: 2 });
      assert.equal(
        a.owner.readCapturedSession(a.request.binding).record?.hostIncarnation,
        hostIncarnation
      );
      assert.deepEqual(
        readFileSync(join(a.f.root, 'runtime-checkpoints', a.request.reference + '.json')),
        a.checkpoint
      );
      await a.owner.stopSession(a.request.binding);
      a.launch.seal();
      await a.launch.settlePreparations();
    }
  );

test(
  'retained restore preserves its original after actual source authority refusal before adoption',
  { timeout: 10000 },
  async (t) => {
    const a = await retainedAggregatePreparation(t);
    const opening = a.launch.startMember(a.request.binding.memberId, a.assertSource)!;
    const context = await a.f.entered();
    assert.ok(context.launch);
    a.f.readSource(false);
    assert.throws(() => context.launch!.assertCurrent(), { code: 'forbidden' });
    a.f.readSource(true);
    assert.throws(() => context.launch!.assertCurrent(), /Team launch hold/);
    a.f.release();
    await opening;
    await a.launch.settlePreparations();
    assert.equal(a.adopted.length, 0);
    assert.deepEqual(a.f.targetWrites(2), []);
    assert.deepEqual(a.f.count(), { prepares: 1, opens: 1 });
    assert.deepEqual(readFileSync(join(a.store.directory, a.path)), a.bytes);
    a.launch.seal();
  }
);

test(
  'retained restore cannot replace its original expired deadline with a new Host budget',
  { timeout: 10000 },
  async (t) => {
    const a = await retainedAggregatePreparation(t);
    const opening = a.launch.startMember(a.request.binding.memberId, a.assertSource)!;
    await a.f.entered();
    a.advance(30_001);
    a.f.release();
    await opening;
    await a.launch.settlePreparations();
    assert.equal(a.adopted.length, 0);
    assert.deepEqual(a.f.targetWrites(2), []);
    assert.deepEqual(a.f.count(), { prepares: 1, opens: 1 });
    assert.deepEqual(readFileSync(join(a.store.directory, a.path)), a.bytes);
    a.launch.seal();
  }
);

for (const denied of [false, true])
  test(
    'standalone retained restore keeps synchronous original adoption (authority denied=' +
      denied +
      ')',
    { timeout: 10000 },
    async (t) => {
      const a = await retainedAggregatePreparation(t, { prepare: false });
      if (denied) {
        a.f.readSource(false);
        assert.throws(() => a.launch.startMember(a.request.binding.memberId, a.assertSource), {
          code: 'forbidden',
        });
        assert.deepEqual(readFileSync(join(a.store.directory, a.path)), a.bytes);
        assert.equal(a.adopted.length, 0);
        assert.deepEqual(a.f.targetWrites(2), []);
        assert.deepEqual(a.f.count(), { prepares: 0, opens: 1 });
      } else {
        const opening = a.launch.startMember(a.request.binding.memberId, a.assertSource)!;
        const current = a.readAttempt();
        assert.equal(current.hostIncarnation, 'TEST-cold-host');
        assert.equal(current.reason, 'opening');
        assert.equal(current.noAllocation, false);
        assert.equal(current.startedAtMs, a.originalAttempt.startedAtMs);
        assert.equal(current.deadlineMs, a.originalAttempt.deadlineMs);
        const context = await a.f.entered();
        assert.equal(context.launch, undefined);
        assert.equal(a.adopted.length, 1);
        assert.deepEqual(a.f.targetWrites(2), []);
        a.f.release();
        await opening;
        assert.deepEqual(a.f.count(), { prepares: 1, opens: 2 });
        await a.owner.stopSession(a.request.binding);
      }
      a.launch.seal();
      await a.launch.settlePreparations();
    }
  );

for (const pastDeadline of [0, 1])
  test(
    'standalone retained restore refuses adoption at its original cutoff plus ' + pastDeadline,
    { timeout: 10000 },
    async (t) => {
      const a = await retainedAggregatePreparation(t, { prepare: false });
      a.advance(a.originalAttempt.deadlineMs - a.originalAttempt.startedAtMs + pastDeadline);
      const writes = a.f.writes.length;
      assert.throws(
        () => a.launch.startMember(a.request.binding.memberId, a.assertSource),
        /Team launch hold/
      );
      assert.deepEqual(
        readFileSync(join(a.store.directory, a.path)),
        a.bytes,
        'an expired original cannot acquire a new Host before Runtime refusal'
      );
      assert.equal(a.adopted.length, 0);
      assert.equal(a.f.writes.length, writes);
      assert.deepEqual(a.f.targetWrites(2), []);
      assert.deepEqual(a.f.count(), { prepares: 0, opens: 1 });
      assert.deepEqual(
        readFileSync(join(a.f.root, 'runtime-checkpoints', a.request.reference + '.json')),
        a.checkpoint
      );
      a.launch.seal();
      await a.launch.settlePreparations();
    }
  );
