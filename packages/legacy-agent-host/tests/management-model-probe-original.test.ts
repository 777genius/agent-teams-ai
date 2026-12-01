import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { FileManagementCommandStore } from '../dist/adapters/providers/FileManagementCommandStore.js';
import { ManagementResourceFence } from '../dist/management/ManagementResourceFence.js';
import { ModelProbeOwner } from '../dist/management/ModelProbeOwner.js';
import { managementDigest } from '../dist/management/identity.js';

import type { TestContext } from 'node:test';
import type {
  ManagementCommandStore,
  ModelReadinessProbeScope,
  NativeLocalReadinessEvidence,
  StoredModelProbe,
} from '../dist/management/commandRecords.js';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const input = {
  commandId: 'TEST-original-model-probe',
  profileId: 'TEST-profile',
  configRevision: 'TEST-config',
  providerId: 'TEST-provider',
  modelId: 'TEST-model',
  context: 'd'.repeat(64),
};
const target = {
  profileId: input.profileId,
  configRevision: input.configRevision,
  selectionDigest: 'a'.repeat(64),
  resourceId: 'b'.repeat(64),
};
const evidence: NativeLocalReadinessEvidence = {
  schemaVersion: 1,
  ordinary: 'confirmed',
  coordination: 'compatible',
  decision: 'allow',
  reasons: [],
  routeDigest: '1'.repeat(64),
  configurationDigest: '2'.repeat(64),
  accountDigest: '3'.repeat(64),
  metadata: {
    provider: 'custom',
    tools: true,
    modelListed: true,
    contextTokens: null,
    parameterCount: null,
    configuredContextTokens: null,
    trainedContextTokens: null,
    contextSource: 'unknown',
  },
};

function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-probe-original-')));
  const base = new FileManagementCommandStore(root);
  let ownWrites = 0,
    runs = 0,
    closes = 0,
    evidenceReads = 0,
    refuseRead = false,
    aborts = 0;
  let retirementWriteFault: 'before' | 'after' | undefined;
  let failWriteAfterCommit = false;
  let finalReadInterference: 'released replacement' | 'missing original' | 'read unavailable' | undefined;
  let finalReadUnavailable = false;
  const finalReadFailure = new Error('TEST final original read unavailable');
  const store: ManagementCommandStore = {
    read: (commandId) => {
      if (finalReadUnavailable) {
        finalReadUnavailable = false;
        throw finalReadFailure;
      }
      if (refuseRead) throw new Error('TEST original receipt read unavailable');
      return base.read(commandId);
    },
    list: () => base.list(),
    write: (record) => {
      ownWrites++;
      const fault =
        record.kind === 'model.probe' && record.readinessRetired ? retirementWriteFault : undefined;
      if (fault) {
        retirementWriteFault = undefined;
        if (fault === 'before') throw new Error('TEST retirement write did not publish');
        base.write(record);
        throw new Error('TEST retirement write published before failure');
      }
      base.write(record);
      if (failWriteAfterCommit) throw new Error('TEST original write acknowledgement unavailable');
      if (
        record.kind === 'model.probe' && record.phase === 'cancelled' &&
        !record.resourceHeld && record.readinessRetired && finalReadInterference
      ) {
        const released = record;
        const interference = finalReadInterference;
        finalReadInterference = undefined;
        queueMicrotask(() => {
          if (interference === 'released replacement')
            base.write({ ...released, expiresAt: released.expiresAt + 1_000 });
          else if (interference === 'missing original') unlinkSync(file());
          else finalReadUnavailable = true;
        });
      }
    },
  };
  const fence = new ManagementResourceFence(store.list());
  const result = deferred<boolean>(),
    closed = deferred<boolean>(),
    closeStarted = deferred<void>();
  const owner = new ModelProbeOwner({
    store,
    fence,
    assertWriter: () => {},
    select: () => ({ ...target }),
    prepare: () => ({
      timeoutMs: 30_000,
      run: async (signal) => {
        runs++;
        signal.addEventListener(
          'abort',
          () => {
            aborts++;
          },
          { once: true }
        );
        return result.promise;
      },
      readiness: () => {
        evidenceReads++;
        return structuredClone(evidence);
      },
      close: async () => {
        closes++;
        closeStarted.resolve();
        return closed.promise;
      },
    }),
  });
  t.after(async () => {
    result.resolve(false);
    closed.resolve(true);
    await owner.close().catch(() => {});
    rmSync(root, { recursive: true, force: true });
  });
  const read = (): StoredModelProbe => {
    const saved = base.read(input.commandId);
    assert.ok(saved && saved.kind === 'model.probe');
    return saved;
  };
  const file = () => {
    const names = readdirSync(join(root, 'management-commands'));
    assert.equal(names.length, 1);
    return join(root, 'management-commands', names[0]!);
  };
  const bytes = () => {
    const names = readdirSync(join(root, 'management-commands'));
    return names.map((name) => [
      name,
      readFileSync(join(root, 'management-commands', name), 'utf8'),
    ]);
  };
  return {
    root,
    base,
    owner,
    fence,
    result,
    closed,
    closeStarted,
    read,
    file,
    bytes,
    setReadRefusal: (value: boolean) => {
      refuseRead = value;
    },
    setWriteFailure: (value: boolean) => {
      failWriteAfterCommit = value;
    },
    setRetirementWriteFault: (value: 'before' | 'after') => {
      retirementWriteFault = value;
    },
    setFinalReadInterference: (value: typeof finalReadInterference) => {
      finalReadInterference = value;
    },
    finalReadFailure,
    aborts: () => aborts,
    counts: () => ({ ownWrites, runs, closes, evidenceReads }),
  };
}

function captureRead(owner: ModelProbeOwner) {
  const read = () => owner.readPreparationContextual(input.commandId, input.context);
  return owner.captureReadCurrent(read(), read);
}

const changes: readonly {
  name: string;
  replace?: (original: StoredModelProbe) => StoredModelProbe;
}[] = [
  {
    name: 'changed original expiry',
    replace: (saved) => ({ ...saved, expiresAt: saved.expiresAt + 1_000 }),
  },
  { name: 'changed original context', replace: (saved) => ({ ...saved, context: 'e'.repeat(64) }) },
  {
    name: 'changed original resource',
    replace: (saved) => ({ ...saved, resourceId: 'f'.repeat(64) }),
  },
  { name: 'missing original' },
];

for (const boundary of ['native result', 'native close'] as const) {
  for (const change of changes) {
    test(`model probe retains ${change.name} after awaited ${boundary} and holds original custody`, async (t) => {
      const f = fixture(t);
      f.owner.startNativeReadiness(input, () => true);
      const original = f.read(), current = captureRead(f.owner);
      assert.equal(current(), true);
      assert.equal(f.counts().runs, 1);
      if (boundary === 'native close') {
        f.result.resolve(true);
        await f.closeStarted.promise;
      }
      if (change.replace) {
        const replacement = change.replace(original);
        assert.equal(
          replacement.fingerprint,
          original.fingerprint,
          'the request fingerprint alone cannot bind this original'
        );
        f.base.write(replacement);
      } else unlinkSync(f.file());
      const retained = f.bytes();
      assert.equal(current(), false);
      if (boundary === 'native result') {
        f.result.resolve(true);
        await f.closeStarted.promise;
      }
      f.closed.resolve(true);
      const failure = await f.owner.close().then(
        () => undefined,
        (error: unknown) => error
      );
      assert.equal(current(), false);
      assert.deepEqual(
        f.bytes(),
        retained,
        'late completion must neither overwrite a replacement nor recreate a missing receipt'
      );
      assert.ok(
        failure && typeof failure === 'object' && 'code' in failure && failure.code === 'held'
      );
      assert.equal(f.counts().ownWrites, 1, 'only the original running claim is published');
      assert.equal(f.counts().runs, 1);
      assert.equal(f.counts().closes, 1, 'the original native owner is still closed once');
      assert.equal(f.counts().evidenceReads, boundary === 'native result' ? 0 : 1);
      assert.throws(() => f.fence.reserve(target.resourceId, 'TEST-next-probe'), { code: 'held' });
    });
  }
}

for (const cause of ['replacement', 'read failure'] as const) {
  test(`model probe keeps observed original ${cause} uncertainty when the original reappears during cleanup`, async (t) => {
    const f = fixture(t);
    f.owner.startNativeReadiness(input, () => true);
    const original = f.read(), current = captureRead(f.owner);
    const delayedCurrent = captureRead(f.owner);
    assert.equal(current(), true);
    if (cause === 'replacement') f.base.write({ ...original, context: 'e'.repeat(64) });
    else f.setReadRefusal(true);
    f.result.resolve(true);
    await f.closeStarted.promise;
    assert.equal(current(), false);
    if (cause === 'replacement') f.base.write(original);
    else f.setReadRefusal(false);
    assert.equal(current(), false, 'restoring the original cannot revive this read');
    assert.equal(delayedCurrent(), false, 'the live writer already observed original loss before this first read');
    const retained = f.bytes();
    f.closed.resolve(true);
    const failure = await f.owner.close().then(
      () => undefined,
      (error: unknown) => error
    );
    assert.deepEqual(f.bytes(), retained, 'restoring exact bytes cannot grant a late publication');
    assert.ok(
      failure && typeof failure === 'object' && 'code' in failure && failure.code === 'held'
    );
    assert.deepEqual(f.counts(), { ownWrites: 1, runs: 1, closes: 1, evidenceReads: 0 });
    assert.throws(() => f.fence.reserve(target.resourceId, 'TEST-next-probe'), { code: 'held' });
  });
}

test('unchanged model probe still publishes confirmed evidence after the original native close', async (t) => {
  const f = fixture(t);
  f.owner.startNativeReadiness(input, () => true);
  const original = f.read(), current = captureRead(f.owner);
  assert.equal(current(), true);
  f.result.resolve(true);
  await f.closeStarted.promise;
  assert.deepEqual(f.read(), original, 'running original remains durable until physical close');
  assert.equal(current(), true);
  f.closed.resolve(true);
  await f.owner.awaitPrepared(input.commandId, input.context);
  const completed = f.read();
  assert.equal(current(), true, 'this same live writer acknowledged the complete row');
  assert.equal(current(), true, 'repeated observation creates no work');
  const retained = f.bytes();
  await f.owner.close();
  assert.equal(current(), false, 'sealing the original owner retires its read');
  assert.deepEqual(f.bytes(), retained);
  assert.equal(completed.phase, 'completed');
  assert.equal(completed.ok, true);
  assert.equal(completed.resourceHeld, false);
  assert.deepEqual(completed.readiness?.evidence, evidence);
  assert.equal(completed.fingerprint, original.fingerprint);
  assert.equal(completed.expiresAt, original.expiresAt);
  assert.deepEqual(f.counts(), { ownWrites: 2, runs: 1, closes: 1, evidenceReads: 1 });
  f.fence.reserve(target.resourceId, 'TEST-next-probe');
  f.fence.release(target.resourceId, 'TEST-next-probe', true);
});

test('original owner cancellation may retire its own receipt while native completion is pending', async (t) => {
  const f = fixture(t);
  f.owner.startNativeReadiness(input, () => true);
  const current = captureRead(f.owner);
  assert.equal(current(), true);
  const cancellation = f.owner.cancelRetained(input.commandId, input.context);
  await f.closeStarted.promise;
  assert.equal(f.read().readinessRetired, true);
  assert.equal(current(), false);
  const retiringCurrent = captureRead(f.owner);
  assert.equal(retiringCurrent(), true, 'an exact acknowledged retirement remains readable');
  f.result.resolve(true);
  f.closed.resolve(true);
  await cancellation;
  assert.equal(current(), false);
  assert.equal(retiringCurrent(), true, 'confirmed final publication may advance this retired read');
  await f.owner.close();
  assert.equal(retiringCurrent(), false, 'owner sealing still retires the read');
  const saved = f.read();
  assert.equal(saved.phase, 'cancelled');
  assert.equal(saved.ok, false);
  assert.equal(saved.resourceHeld, false);
  assert.equal(saved.readinessRetired, true);
  assert.equal(saved.readiness, undefined);
  assert.deepEqual(f.counts(), { ownWrites: 3, runs: 1, closes: 1, evidenceReads: 0 });
  f.fence.reserve(target.resourceId, 'TEST-next-probe');
  f.fence.release(target.resourceId, 'TEST-next-probe', true);
});

function cancellationFailure(pending: Promise<void>): Promise<unknown> {
  return pending.then(
    () => undefined,
    (error: unknown) => error
  );
}

function assertFailureCode(error: unknown, code: 'held' | 'conflict'): void {
  assert.ok(
    error && typeof error === 'object' && 'code' in error && error.code === code,
    `expected original cancellation to refuse ${code}`
  );
}

async function assertHeldOriginal(f: ReturnType<typeof fixture>): Promise<void> {
  assertFailureCode(await cancellationFailure(f.owner.close()), 'held');
  assert.throws(() => f.fence.reserve(target.resourceId, 'TEST-next-probe'), { code: 'held' });
}

for (const field of ['expiresAt', 'resourceId'] as const) {
  test(`retained cancellation never writes to a replaced ${field} with the same context`, async (t) => {
    const f = fixture(t);
    f.owner.startNativeReadiness(input, () => true);
    const original = f.read();
    const replacement =
      field === 'expiresAt'
        ? { ...original, expiresAt: original.expiresAt + 1_000 }
        : { ...original, resourceId: 'f'.repeat(64) };
    assert.equal(replacement.context, original.context);
    assert.equal(replacement.fingerprint, original.fingerprint);
    f.base.write(replacement);
    const retained = f.bytes();
    const cancellation = cancellationFailure(
      f.owner.cancelRetained(input.commandId, input.context)
    );
    await f.closeStarted.promise;
    assert.deepEqual(f.bytes(), retained, 'retirement must not modify the foreign original');
    assert.equal(f.counts().ownWrites, 1, 'only the initial running claim was written');
    f.result.resolve(true);
    f.closed.resolve(true);
    assertFailureCode(await cancellation, 'held');
    assert.deepEqual(f.bytes(), retained);
    assert.equal(f.counts().runs, 1);
    assert.equal(f.counts().closes, 1);
    assert.equal(f.counts().evidenceReads, 0);
    await assertHeldOriginal(f);
  });
}

for (const failure of ['missing original', 'read failure'] as const) {
  test(`retained cancellation closes its matching active owner after ${failure}`, async (t) => {
    const f = fixture(t);
    f.owner.startNativeReadiness(input, () => true);
    if (failure === 'missing original') unlinkSync(f.file());
    else f.setReadRefusal(true);
    const retained = f.bytes();
    const cancellation = cancellationFailure(
      f.owner.cancelRetained(input.commandId, input.context)
    );
    await Promise.resolve();
    assert.equal(f.counts().closes, 1, 'owned cleanup starts without a late native result');
    assert.equal(f.aborts(), 1);
    assert.equal(f.counts().ownWrites, 1);
    f.result.resolve(true);
    f.closed.resolve(true);
    assertFailureCode(await cancellation, 'held');
    f.setReadRefusal(false);
    assert.deepEqual(f.bytes(), retained, 'no retirement or missing-receipt repair is written');
    await assertHeldOriginal(f);
  });
}

test('retained cancellation cannot revive an original restored after its mismatch was observed', async (t) => {
  const f = fixture(t);
  f.owner.startNativeReadiness(input, () => true);
  const original = f.read();
  f.base.write({ ...original, expiresAt: original.expiresAt + 1_000 });
  const cancellation = cancellationFailure(f.owner.cancelRetained(input.commandId, input.context));
  await f.closeStarted.promise;
  f.base.write(original);
  const retained = f.bytes();
  f.result.resolve(true);
  f.closed.resolve(true);
  assertFailureCode(await cancellation, 'held');
  assert.deepEqual(f.bytes(), retained);
  assert.deepEqual(f.counts(), { ownWrites: 1, runs: 1, closes: 1, evidenceReads: 0 });
  await assertHeldOriginal(f);
});

test('retained cancellation cannot acknowledge a foreign released receipt installed during close', async (t) => {
  const f = fixture(t);
  f.owner.startNativeReadiness(input, () => true);
  const cancellation = cancellationFailure(f.owner.cancelRetained(input.commandId, input.context));
  await f.closeStarted.promise;
  const retired = f.read();
  assert.equal(retired.readinessRetired, true);
  f.base.write({ ...retired, phase: 'held', resourceHeld: false, ok: false });
  const retained = f.bytes();
  f.result.resolve(true);
  f.closed.resolve(true);
  assertFailureCode(await cancellation, 'held');
  assert.deepEqual(
    f.bytes(),
    retained,
    'released replacement bytes are not an original cleanup ACK'
  );
  assert.deepEqual(f.counts(), { ownWrites: 2, runs: 1, closes: 1, evidenceReads: 0 });
  await assertHeldOriginal(f);
});

for (const boundary of ['before', 'after'] as const) {
  test(`retained cancellation preserves uncertain retirement write ${boundary} publication`, async (t) => {
    const f = fixture(t);
    f.owner.startNativeReadiness(input, () => true);
    const original = f.read();
    f.setRetirementWriteFault(boundary);
    const cancellation = cancellationFailure(
      f.owner.cancelRetained(input.commandId, input.context)
    );
    await Promise.resolve();
    assert.equal(f.counts().closes, 1);
    assert.equal(f.aborts(), 1);
    const retained = f.bytes();
    assert.deepEqual(
      f.read(),
      boundary === 'before' ? original : { ...original, readinessRetired: true }
    );
    f.result.resolve(true);
    f.closed.resolve(true);
    assertFailureCode(await cancellation, 'held');
    assert.deepEqual(f.bytes(), retained);
    assert.deepEqual(f.counts(), { ownWrites: 2, runs: 1, closes: 1, evidenceReads: 0 });
    await assertHeldOriginal(f);
  });
}

for (const replacement of [false, true]) {
  test(`retained cancellation refuses a foreign active context${replacement ? ' even when the stored replacement matches it' : ''}`, async (t) => {
    const f = fixture(t);
    f.owner.startNativeReadiness(input, () => true);
    const foreignContext = 'e'.repeat(64);
    if (replacement) f.base.write({ ...f.read(), context: foreignContext });
    const retained = f.bytes();
    const cancellation = cancellationFailure(
      f.owner.cancelRetained(input.commandId, foreignContext)
    );
    await Promise.resolve();
    assert.deepEqual(f.bytes(), retained);
    assert.equal(f.counts().ownWrites, 1);
    assert.equal(f.counts().closes, 0, 'a foreign selector cannot start original native cleanup');
    assert.equal(f.aborts(), 0);
    assertFailureCode(await cancellation, 'conflict');
  });
}

test('cold retained cancellation retires only its released original without fresh selection or native work', async (t) => {
  const f = fixture(t);
  f.owner.startNativeReadiness(input, () => true);
  f.result.resolve(true);
  await f.closeStarted.promise;
  f.closed.resolve(true);
  await f.owner.close();
  const completed = f.read(),
    counts = f.counts();
  const coldStore = new FileManagementCommandStore(f.root);
  let selections = 0,
    preparations = 0;
  const cold = new ModelProbeOwner({
    store: coldStore,
    fence: new ManagementResourceFence(coldStore.list()),
    assertWriter: () => {},
    select: () => {
      selections++;
      throw new Error('TEST cold retirement must not select');
    },
    prepare: () => {
      preparations++;
      throw new Error('TEST cold retirement must not prepare');
    },
  });
  cold.seal();
  await cold.cancelRetained(input.commandId, input.context);
  assert.deepEqual(coldStore.read(input.commandId), { ...completed, readinessRetired: true });
  const retained = f.bytes();
  await assert.rejects(cold.cancelRetained(input.commandId, 'e'.repeat(64)), { code: 'conflict' });
  await assert.rejects(cold.cancelRetained('TEST-missing-original', input.context), {
    code: 'conflict',
  });
  assert.deepEqual(f.bytes(), retained);
  assert.deepEqual(f.counts(), counts);
  assert.equal(selections, 0);
  assert.equal(preparations, 0);
  await cold.close();
});

for (const boundary of ['before', 'after'] as const) {
  test(`released original stays held after uncertain retirement write ${boundary} publication`, async (t) => {
    const f = fixture(t);
    f.owner.startNativeReadiness(input, () => true, cleanupScope(f.root));
    f.result.resolve(true);
    await f.closeStarted.promise;
    f.closed.resolve(true);
    await f.owner.awaitPrepared(input.commandId, input.context);
    const original = f.read();
    const locator = {
      commandId: input.commandId,
      profileId: input.profileId,
      configRevision: input.configRevision,
    };
    const current = captureRead(f.owner);
    assert.equal(original.resourceHeld, false);
    assert.equal(f.owner.readNativeReadiness({ ...locator, context: input.context })?.ok, true);
    assert.equal(current(), true);

    f.setRetirementWriteFault(boundary);
    await assert.rejects(f.owner.cancelRetained(input.commandId, input.context), /TEST retirement write/);
    assert.deepEqual(f.read(), boundary === 'before' ? original : { ...original, readinessRetired: true });
    const retained = f.bytes();
    assert.equal(current(), false);
    assert.equal(captureRead(f.owner)(), false);
    assert.equal(f.owner.read(locator)?.phase, 'held');
    assert.equal(f.owner.read(locator)?.ok, false);
    assert.throws(() => f.owner.readNativeReadiness({ ...locator, context: input.context }), { code: 'held' });
    await assert.rejects(f.owner.cancelRetained(input.commandId, input.context), { code: 'held' });
    await assert.rejects(f.owner.cancelTeamPreparations(cleanupTeam, cleanupAction, cleanupDestination), {
      code: 'held',
    });
    await f.owner.cancelTeamPreparations('8'.repeat(64));
    await assert.rejects(f.owner.close(), { code: 'held' });
    assert.deepEqual(f.bytes(), retained);
    assert.deepEqual(f.counts(), { ownWrites: 3, runs: 1, closes: 1, evidenceReads: 1 });
  });
}

test('duplicate retained cancellation joins one original close and acknowledges only its released receipt', async (t) => {
  const f = fixture(t);
  f.owner.startNativeReadiness(input, () => true);
  const first = f.owner.cancelRetained(input.commandId, input.context);
  await f.closeStarted.promise;
  const second = f.owner.cancelRetained(input.commandId, input.context);
  await Promise.resolve();
  assert.equal(f.counts().closes, 1);
  assert.equal(f.aborts(), 1);
  assert.equal(f.read().resourceHeld, true);
  f.result.resolve(true);
  f.closed.resolve(true);
  await Promise.all([first, second]);
  await f.owner.close();
  const saved = f.read();
  assert.equal(saved.phase, 'cancelled');
  assert.equal(saved.readinessRetired, true);
  assert.equal(saved.resourceHeld, false);
  assert.equal(saved.ok, false);
  assert.equal(f.counts().closes, 1);
  assert.equal(f.counts().evidenceReads, 0);
  f.fence.reserve(target.resourceId, 'TEST-next-probe');
  f.fence.release(target.resourceId, 'TEST-next-probe', true);
});

for (const clean of [true, false]) {
  test(`retained cancellation retry preserves original debt after native close ${clean ? 'confirmed' : 'unconfirmed'}`, async (t) => {
    const f = fixture(t);
    f.owner.startNativeReadiness(input, () => true);
    const cancellation = cancellationFailure(
      f.owner.cancelRetained(input.commandId, input.context)
    );
    await f.closeStarted.promise;
    const retired = f.read();
    assert.equal(retired.readinessRetired, true);
    f.base.write({ ...retired, phase: 'held', resourceHeld: false, ok: false });
    const retained = f.bytes();
    f.result.resolve(true);
    f.closed.resolve(clean);
    assertFailureCode(await cancellation, 'held');
    assert.deepEqual(f.bytes(), retained, 'the first refusal preserves the released replacement');
    const counts = f.counts();
    assert.deepEqual(counts, { ownWrites: 2, runs: 1, closes: 1, evidenceReads: 0 });
    assert.equal(f.aborts(), 1);

    const retry = cancellationFailure(f.owner.cancelRetained(input.commandId, input.context));
    assertFailureCode(await retry, 'held');
    assert.deepEqual(
      f.bytes(),
      retained,
      'known original debt cannot retire a replacement on retry'
    );
    assert.deepEqual(
      f.counts(),
      counts,
      'retry performs no further receipt write or native operation'
    );
    assert.equal(f.aborts(), 1);
    await assertHeldOriginal(f);
    assert.deepEqual(f.bytes(), retained);
    assert.deepEqual(
      f.counts(),
      counts,
      'held shutdown does not re-close the removed original entry'
    );
  });
}

test('a read cannot adopt later admission or a mismatched initial live original', async (t) => {
  const f = fixture(t), absent = captureRead(f.owner);
  assert.equal(absent(), true);
  f.owner.startNativeReadiness(input, () => true);
  const original = f.read(), retained = f.bytes();
  assert.equal(absent(), false, 'an absent original cannot acquire a later live writer');
  const mismatched = f.owner.captureReadCurrent({ ...original, expiresAt: original.expiresAt + 1_000 },
    () => f.owner.readPreparationContextual(input.commandId, input.context));
  assert.equal(mismatched(), false, 'initial full equality is required even when the journal is unchanged');
  assert.equal(captureRead(f.owner)(), true);
  assert.deepEqual(f.bytes(), retained);
  assert.deepEqual(f.counts(), { ownWrites: 1, runs: 1, closes: 0, evidenceReads: 0 });
});

test('cold completed reads retain all protected and account metadata and cannot recover observed loss', async (t) => {
  const f = fixture(t);
  f.owner.startNativeReadiness(input, () => true);
  f.result.resolve(true);
  await f.closeStarted.promise;
  f.closed.resolve(true);
  await f.owner.awaitPrepared(input.commandId, input.context);
  await f.owner.close();
  const original = f.read();
  assert.ok(original.readiness);
  const cold = new ModelProbeOwner({
    store: f.base, fence: new ManagementResourceFence(f.base.list()), assertWriter: () => {},
    select: () => ({ ...target }), prepare: () => assert.fail('Cold read cannot prepare a native probe'),
  });
  t.after(() => cold.close());
  const replacements: StoredModelProbe[] = [
    { ...original, preparationContext: input.context },
    { ...original, selectionFingerprintKdf: { version: 1, salt: '8'.repeat(32) } },
    { ...original, readiness: { ...original.readiness,
      evidence: { ...original.readiness.evidence, accountDigest: '9'.repeat(64) } } },
  ];
  for (const replacement of replacements) {
    const current = captureRead(cold);
    assert.equal(current(), true);
    f.base.write(replacement);
    const retained = f.bytes();
    assert.equal(current(), false);
    assert.deepEqual(f.bytes(), retained, 'a rejected read cannot repair the changed original');
    f.base.write(original);
    assert.equal(current(), false, 'restoration cannot revive the old read');
    assert.equal(captureRead(cold)(), true, 'an independent read sees the restored exact original');
  }
  assert.deepEqual(f.counts(), { ownWrites: 2, runs: 1, closes: 1, evidenceReads: 1 });
});

test('an acknowledged held cleanup is readable without becoming successful readiness', async (t) => {
  const f = fixture(t);
  f.owner.startNativeReadiness(input, () => true);
  const current = captureRead(f.owner);
  f.result.resolve(true);
  await f.closeStarted.promise;
  f.closed.resolve(false);
  await f.owner.awaitPrepared(input.commandId, input.context);
  assert.equal(current(), true, 'only the actual acknowledged row is observed');
  assert.equal(f.read().phase, 'held');
  assert.equal(f.read().resourceHeld, true);
  assert.equal(f.read().readiness, undefined);
  assert.equal(f.owner.readCurrent({ commandId: input.commandId, profileId: input.profileId, configRevision: input.configRevision })?.ok, false);
  assert.throws(() => f.fence.reserve(target.resourceId, 'TEST-next-probe'), { code: 'held' });
  await assert.rejects(f.owner.close(), { code: 'held' });
  assert.equal(current(), false);
  assert.deepEqual(f.counts(), { ownWrites: 2, runs: 1, closes: 1, evidenceReads: 1 });
});

test('a completed row with lost write acknowledgement cannot qualify captured or fresh reads', async (t) => {
  const f = fixture(t);
  f.owner.startNativeReadiness(input, () => true, cleanupScope(f.root));
  const current = captureRead(f.owner);
  f.result.resolve(true);
  await f.closeStarted.promise;
  f.setWriteFailure(true);
  f.closed.resolve(true);
  await f.owner.awaitPrepared(input.commandId, input.context);
  assert.equal(f.read().phase, 'completed', 'publication preceded the injected acknowledgement failure');
  const retained = f.bytes();
  assert.equal(current(), false, 'the captured writer never acknowledged this completed row');
  f.setWriteFailure(false);
  assert.equal(current(), false, 'restored storage availability cannot revive uncertainty');
  assert.equal(captureRead(f.owner)(), false, 'a fresh read cannot adopt known unacknowledged completion');
  const locator = { commandId: input.commandId, profileId: input.profileId, configRevision: input.configRevision };
  for (const shown of [f.owner.read(locator), f.owner.readCurrent(locator), f.owner.readContextual(input.commandId, input.context)]) {
    assert.equal(shown?.phase, 'held');
    assert.equal(shown?.ok, false);
  }
  assert.throws(() => f.owner.readNativeReadiness({ ...locator, context: input.context }), { code: 'held' });
  const original = f.read(), inspect = () => ({ target, originCurrent: true, accountDigest: evidence.accountDigest });
  assert.throws(() => f.owner.captureReadinessReference(input.commandId, input.context, inspect), { code: 'held' });
  const reference = { ...locator, context: input.context, fingerprint: original.fingerprint,
    selectionDigest: original.selectionDigest, resourceId: original.resourceId,
    purpose: 'native-local-readiness-v1' as const, expiresAt: original.expiresAt,
    mechanismDigest: original.readinessScope!.mechanismDigest,
    preparationDigest: managementDigest({ scope: original.readinessScope, anchor: null, origin: null }) };
  assert.throws(() => f.owner.readReadinessProvenance(reference, inspect), { code: 'held' });
  assert.deepEqual(f.bytes(), retained);
  assert.throws(() => f.fence.reserve(target.resourceId, 'TEST-next-probe'), { code: 'held' });
  await assert.rejects(f.owner.close(), { code: 'held' });
  assert.deepEqual(f.counts(), { ownWrites: 2, runs: 1, closes: 1, evidenceReads: 1 });
});

test('a native coordination completion with known lost acknowledgement cannot qualify a fresh read', async t => {
  const f = fixture(t);
  f.owner.startNativeCoordination(input, () => true);
  f.result.resolve(true);
  await f.closeStarted.promise;
  f.setWriteFailure(true);
  f.closed.resolve(true);
  await f.owner.awaitPrepared(input.commandId, input.context);
  f.setWriteFailure(false);
  const original = f.read(), retained = f.bytes();
  assert.equal(original.phase, 'completed');
  assert.equal(original.ok, true);
  assert.equal(original.resourceHeld, false);
  const locator = { commandId: input.commandId, profileId: input.profileId, configRevision: input.configRevision };
  assert.equal(f.owner.read(locator)?.ok, false);
  assert.equal(f.owner.readCurrent(locator)?.phase, 'held');
  assert.equal(captureRead(f.owner)(), false);
  assert.throws(() => f.owner.readNativeCoordination({ ...locator, context: input.context }), { code: 'held' });
  assert.deepEqual(f.bytes(), retained);
  await assert.rejects(f.owner.close(), { code: 'held' });
  assert.deepEqual(f.counts(), { ownWrites: 2, runs: 1, closes: 1, evidenceReads: 0 });
});

test('a completed row with lost write acknowledgement cannot qualify the captured read', async (t) => {
  const f = fixture(t);
  f.owner.startNativeReadiness(input, () => true);
  const current = captureRead(f.owner);
  f.result.resolve(true);
  await f.closeStarted.promise;
  f.setWriteFailure(true);
  f.closed.resolve(true);
  await f.owner.awaitPrepared(input.commandId, input.context);
  assert.equal(f.read().phase, 'completed', 'publication preceded the injected acknowledgement failure');
  const retained = f.bytes();
  assert.equal(current(), false, 'the captured writer never acknowledged this completed row');
  f.setWriteFailure(false);
  assert.equal(current(), false, 'restored storage availability cannot revive uncertainty');
  assert.deepEqual(f.bytes(), retained);
  assert.throws(() => f.fence.reserve(target.resourceId, 'TEST-next-probe'), { code: 'held' });
  await assert.rejects(f.owner.close(), { code: 'held' });
  assert.deepEqual(f.counts(), { ownWrites: 2, runs: 1, closes: 1, evidenceReads: 1 });
});

test('a held row with lost write acknowledgement cannot qualify the captured read', async (t) => {
  const f = fixture(t);
  f.owner.startNativeReadiness(input, () => true);
  const current = captureRead(f.owner);
  assert.equal(current(), true);
  f.result.resolve(true);
  await f.closeStarted.promise;
  f.setWriteFailure(true);
  f.closed.resolve(false);
  await f.owner.awaitPrepared(input.commandId, input.context);
  const saved = f.read(), retained = f.bytes();
  assert.equal(saved.phase, 'held');
  assert.equal(saved.ok, false);
  assert.equal(saved.resourceHeld, true);
  assert.equal(saved.readiness, undefined);
  assert.equal(current(), false, 'the captured writer never acknowledged this held row');
  assert.deepEqual(f.bytes(), retained, 'a rejected read cannot repair the original held row');
  f.setWriteFailure(false);
  assert.equal(current(), false, 'restored storage availability cannot revive uncertainty');
  assert.equal(current(), false, 'repeated observation cannot replay the original operation');
  assert.equal(f.owner.readCurrent({ commandId: input.commandId, profileId: input.profileId,
    configRevision: input.configRevision })?.ok, false);
  assert.deepEqual(f.bytes(), retained);
  assert.throws(() => f.fence.reserve(target.resourceId, 'TEST-next-probe'), { code: 'held' });
  await assert.rejects(f.owner.close(), { code: 'held' });
  assert.equal(current(), false);
  assert.deepEqual(f.bytes(), retained);
  assert.deepEqual(f.counts(), { ownWrites: 2, runs: 1, closes: 1, evidenceReads: 1 });
});

const cleanupTeam = '4'.repeat(64);
const cleanupAction = '5'.repeat(64);
const cleanupDestination = 'TEST-original-destination';

function cleanupScope(workspace: string): ModelReadinessProbeScope {
  return {
    schemaVersion: 1,
    kind: 'team',
    teamBindingDigest: cleanupTeam,
    actionDigest: cleanupAction,
    selectionDigest: '6'.repeat(64),
    sourceRevision: 'TEST-source',
    rosterRevision: 'TEST-roster',
    mechanismDigest: '7'.repeat(64),
    workspace,
    cutoff: Date.now() + 60_000,
    destinationKeys: [cleanupDestination],
  };
}

test('team cleanup includes its active original even when its journal row disappeared', async (t) => {
  const f = fixture(t);
  f.owner.startNativeReadiness(input, () => true, cleanupScope(f.root));
  unlinkSync(f.file());
  const cancellation = cancellationFailure(
    f.owner.cancelTeamPreparations(cleanupTeam, cleanupAction, cleanupDestination)
  );
  await Promise.resolve();
  assert.equal(f.counts().closes, 1);
  assert.equal(f.aborts(), 1);
  f.result.resolve(true);
  f.closed.resolve(true);
  assertFailureCode(await cancellation, 'held');
  assert.deepEqual(f.bytes(), []);
  assert.deepEqual(f.counts(), { ownWrites: 1, runs: 1, closes: 1, evidenceReads: 0 });
  await assertHeldOriginal(f);
});

for (const dimension of ['team', 'action', 'destination'] as const) {
  test(`team cleanup does not close an active original for a replacement's foreign ${dimension}`, async (t) => {
    const f = fixture(t);
    const scope = cleanupScope(f.root);
    f.owner.startNativeReadiness(input, () => true, scope);
    const replacement = {
      ...scope,
      ...(dimension === 'team' ? { teamBindingDigest: '8'.repeat(64) } : {}),
      ...(dimension === 'action' ? { actionDigest: '9'.repeat(64) } : {}),
      ...(dimension === 'destination' ? { destinationKeys: ['TEST-other-destination'] } : {}),
    };
    f.base.write({ ...f.read(), readinessScope: replacement });
    const retained = f.bytes();
    const foreign = cancellationFailure(
      f.owner.cancelTeamPreparations(
        replacement.teamBindingDigest!,
        replacement.actionDigest,
        replacement.destinationKeys[0]!
      )
    );
    await Promise.resolve();
    assert.deepEqual(f.counts(), { ownWrites: 1, runs: 1, closes: 0, evidenceReads: 0 });
    assert.equal(f.aborts(), 0);
    assertFailureCode(await foreign, 'held');
    assert.deepEqual(f.bytes(), retained);

    const original = cancellationFailure(
      f.owner.cancelTeamPreparations(cleanupTeam, cleanupAction, cleanupDestination)
    );
    await f.closeStarted.promise;
    f.result.resolve(true);
    f.closed.resolve(true);
    assertFailureCode(await original, 'held');
    assert.deepEqual(f.bytes(), retained);
    assert.deepEqual(f.counts(), { ownWrites: 1, runs: 1, closes: 1, evidenceReads: 0 });
    await assertHeldOriginal(f);
  });
}

test('team cleanup preserves debt of a missing original without blocking unrelated scopes', async (t) => {
  const f = fixture(t);
  f.owner.startNativeReadiness(input, () => true, cleanupScope(f.root));
  unlinkSync(f.file());
  const cancellation = cancellationFailure(f.owner.cancelRetained(input.commandId, input.context));
  await f.closeStarted.promise;
  f.result.resolve(true);
  f.closed.resolve(true);
  assertFailureCode(await cancellation, 'held');
  const counts = f.counts();

  await assert.rejects(f.owner.cancelTeamPreparations(cleanupTeam, cleanupAction, cleanupDestination), {
    code: 'held',
  });
  await assert.rejects(f.owner.cancelTeamPreparations(cleanupTeam), { code: 'held' });
  await f.owner.cancelTeamPreparations('8'.repeat(64));
  await f.owner.cancelTeamPreparations(cleanupTeam, '9'.repeat(64));
  await f.owner.cancelTeamPreparations(cleanupTeam, cleanupAction, 'TEST-other-destination');
  assert.deepEqual(f.bytes(), []);
  assert.deepEqual(f.counts(), counts);
  await assertHeldOriginal(f);
});

test('team cleanup keeps exact selectors and joins each coherent original once', async (t) => {
  const f = fixture(t);
  f.owner.startNativeReadiness(input, () => true, cleanupScope(f.root));
  await f.owner.cancelTeamPreparations('8'.repeat(64));
  await f.owner.cancelTeamPreparations(cleanupTeam, '9'.repeat(64));
  await f.owner.cancelTeamPreparations(cleanupTeam, cleanupAction, 'TEST-other-destination');
  assert.deepEqual(f.counts(), { ownWrites: 1, runs: 1, closes: 0, evidenceReads: 0 });
  const cancellation = f.owner.cancelTeamPreparations(cleanupTeam, cleanupAction, cleanupDestination);
  await f.closeStarted.promise;
  f.result.resolve(true);
  f.closed.resolve(true);
  await cancellation;
  await f.owner.close();
  assert.equal(f.read().phase, 'cancelled');
  assert.equal(f.read().readinessRetired, true);
  assert.equal(f.read().resourceHeld, false);
  assert.deepEqual(f.counts(), { ownWrites: 3, runs: 1, closes: 1, evidenceReads: 0 });
});

test('team cleanup retires an exact cold released original without native work', async (t) => {
  const f = fixture(t);
  f.owner.startNativeReadiness(input, () => true, cleanupScope(f.root));
  f.result.resolve(true);
  await f.closeStarted.promise;
  f.closed.resolve(true);
  await f.owner.close();
  const completed = f.read();
  const counts = f.counts();
  await f.owner.cancelTeamPreparations(cleanupTeam, cleanupAction, cleanupDestination);
  assert.deepEqual(f.read(), { ...completed, readinessRetired: true });
  assert.deepEqual(f.counts(), { ...counts, ownWrites: counts.ownWrites + 1 });
});

for (const failure of ['released replacement', 'missing original', 'read unavailable'] as const) {
  test(`retained cancellation keeps post-close ${failure} uncertainty after its active entry is removed`, async (t) => {
    const f = fixture(t);
    f.owner.startNativeReadiness(input, () => true, cleanupScope(f.root));
    const cancellation = cancellationFailure(f.owner.cancelRetained(input.commandId, input.context));
    await f.closeStarted.promise;
    const retired = f.read();
    assert.equal(retired.readinessRetired, true);
    const retiringCurrent = captureRead(f.owner);
    const completed: StoredModelProbe = { ...retired, phase: 'cancelled', resourceHeld: false, ok: false };
    f.setFinalReadInterference(failure);
    f.result.resolve(true);
    f.closed.resolve(true);
    const first = await cancellation;
    if (failure === 'read unavailable') assert.equal(first, f.finalReadFailure);
    else assertFailureCode(first, 'held');

    const retained = f.bytes();
    const counts = f.counts();
    assert.deepEqual(counts, { ownWrites: 3, runs: 1, closes: 1, evidenceReads: 0 });
    assert.equal(f.aborts(), 1);
    if (failure === 'missing original') assert.deepEqual(retained, []);
    else assert.deepEqual(f.read(), failure === 'released replacement'
      ? { ...completed, expiresAt: completed.expiresAt + 1_000 } : completed);

    assertFailureCode(await cancellationFailure(f.owner.cancelRetained(input.commandId, input.context)), 'held');
    await assert.rejects(f.owner.cancelTeamPreparations(cleanupTeam, cleanupAction, cleanupDestination), {
      code: 'held',
    });
    await f.owner.cancelTeamPreparations('8'.repeat(64));
    assert.deepEqual(f.bytes(), retained, 'known final-observation debt cannot rewrite the foreign or missing row');
    assert.deepEqual(f.counts(), counts, 'retry cannot repeat native close, evidence or durable publication');

    f.base.write(completed);
    const restored = f.bytes();
    assert.equal(retiringCurrent(), false, 'the live writer observed loss before this first retired read');
    assert.equal(retiringCurrent(), false, 'exact released-row restoration cannot revive that read');
    assertFailureCode(await cancellationFailure(f.owner.cancelRetained(input.commandId, input.context)), 'held');
    await assert.rejects(f.owner.close(), { code: 'held' });
    assert.deepEqual(f.bytes(), restored);
    assert.deepEqual(f.counts(), counts);
    assert.equal(f.aborts(), 1, 'logical observation debt does not repeat physical cleanup');
  });
}

test('joined retained cancellations cannot clear the first final-read failure after storage recovers', async (t) => {
  const f = fixture(t);
  f.owner.startNativeReadiness(input, () => true, cleanupScope(f.root));
  const first = cancellationFailure(f.owner.cancelRetained(input.commandId, input.context));
  await f.closeStarted.promise;
  const retiringCurrent = captureRead(f.owner);
  const second = cancellationFailure(f.owner.cancelRetained(input.commandId, input.context));
  f.setFinalReadInterference('read unavailable');
  f.result.resolve(true);
  f.closed.resolve(true);
  assert.equal(await first, f.finalReadFailure, 'the first waiter retains its original thrown error');
  assertFailureCode(await second, 'held');
  const retained = f.bytes();
  const counts = f.counts();
  assert.deepEqual(counts, { ownWrites: 4, runs: 1, closes: 1, evidenceReads: 0 });
  assert.equal(f.read().phase, 'cancelled');
  assert.equal(f.read().resourceHeld, false);
  assert.equal(f.read().readinessRetired, true);
  assert.equal(retiringCurrent(), false, 'a joined waiter cannot revive the captured live writer');
  assertFailureCode(await cancellationFailure(f.owner.cancelRetained(input.commandId, input.context)), 'held');
  await assert.rejects(f.owner.cancelTeamPreparations(cleanupTeam), { code: 'held' });
  await assert.rejects(f.owner.close(), { code: 'held' });
  assert.deepEqual(f.bytes(), retained);
  assert.deepEqual(f.counts(), counts);
  assert.equal(f.aborts(), 1);
});
