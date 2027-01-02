import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { channel } from 'node:diagnostics_channel';
import {
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { performance } from 'node:perf_hooks';
import { PassThrough } from 'node:stream';
import { bracketedCheck } from '../dist/adapters/fs/verificationPass.js';
import { DEFAULT_HOST_LIMITS } from '../dist/contracts.js';
import {
  HostCustodyClient,
  HOST_CUSTODY_LAUNCH_MS,
  HOST_CUSTODY_MAX_ALLOCATIONS,
  HOST_CUSTODY_READY_METHOD,
  hostCustodyRequestSchema,
} from '../dist/owned-process/hostCustody.js';
import { HostWindowsLaunch } from '../dist/owned-process/HostWindowsLaunch.js';
import { RetainedWindowsCustody } from '../dist/owned-process/RetainedWindowsCustody.js';
import {
  captureExistingHostFingerprintIdentityReader,
  FileHostFingerprintIdentity,
} from '../dist/adapters/profile/FileHostFingerprintIdentity.js';
import type { RpcRequest } from '../dist/contracts.js';
import type {
  HostCustodyPort,
  HostCustodyReply,
  HostCustodyRequestContext,
  HostCustodySettlement,
} from '../dist/owned-process/hostCustody.js';
import type {
  OwnedLaunchPort,
  PreparedOwnedProcess,
  StopRequest,
  TreeReceipt,
} from '../dist/owned-process/contract.js';

const binding = { schemaVersion: 2 as const, mainEpoch: 'TEST-main', hostIncarnation: 'TEST-host' };
function launcherFixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-host-launcher-')));
  const expected = { ownerId: 'TEST-raw-owner', profileId: 'TEST-raw-profile' };
  let alive = true;
  const current = () => {
    assert.equal(alive, true);
  };
  const identity = new FileHostFingerprintIdentity(root, expected, current).createInitial(current);
  const reader = captureExistingHostFingerprintIdentityReader(root, expected, current);
  const originalLauncherSource = Object.freeze({
    fixture: 'TEST-native-custody',
    env: [['PRIVATE', 'actual-fixture-input']],
  });
  return {
    root,
    identity,
    originalLauncherSource,
    options: {
      profileId: 'TEST-profile',
      originalLauncherSource,
      fingerprintOwner: expected,
      assertOriginal: current,
      readFingerprintIdentity: () => reader.readExisting() ?? assert.fail('actual Header missing'),
    },
    context(deadline = performance.now() + 1000): HostCustodyRequestContext {
      return {
        deadline,
        assertCurrent() {
          current();
          assert.ok(performance.now() < deadline);
        },
      };
    },
    async qualify(port: HostCustodyPort) {
      const result = await port.handle(
        {
          operation: 'qualify-launcher',
          capability: 'TEST-actual-preparation',
          header: identity.value,
        },
        this.context()
      );
      if (result.operation !== 'qualify-launcher' || result.outcome.state !== 'prepared')
        assert.fail('actual launcher preparation unavailable');
      return result.outcome.launcher;
    },
    async prepared(bridge: HostWindowsLaunch) {
      const flight = bridge.prepareLauncher({
        identity,
        assertOriginal: current,
        assertPreparing: current,
      });
      const result = await flight.result;
      assert.deepEqual(await flight.settlement, { confirmed: true });
      return result;
    },
    close() {
      alive = false;
      rmSync(root, { recursive: true, force: true });
    },
  };
}
function client(bound = true) {
  const sent: RpcRequest[] = [];
  const transport = new HostCustodyClient({
    hostIncarnation: binding.hostIncarnation,
    timeoutMs: 1000,
    limits: { ...DEFAULT_HOST_LIMITS, maxPendingRequests: 4, reservedControlRequests: 1 },
    send(frame) {
      sent.push(frame);
      return true;
    },
  });
  if (bound) assert.equal(transport.bind(binding), true);
  const receive = (frame: unknown) =>
    transport.receive(frame, Buffer.byteLength(JSON.stringify(frame)));
  const hint = (capability: string, stream: 'stdout' | 'stderr' | 'state' = 'stdout') =>
    receive({
      jsonrpc: '2.0',
      method: HOST_CUSTODY_READY_METHOD,
      params: { binding, hint: { capability, stream } },
    });
  return { transport, sent, receive, hint };
}

function privateLauncherRefusal() {
  return Object.freeze(Object.defineProperties({}, Object.fromEntries(
    ['message', 'code', 'stack'].map(name => [name, {
      get() { assert.fail('Diagnostics must not inspect the original private refusal'); },
    }])
  )));
}

test('launcher observation preserves an exact local refusal and distinguishes a missing original bridge', (t) => {
  const original = launcherFixture();
  t.after(() => original.close());
  const f = client(), refusal = privateLauncherRefusal(), observed: string[] = [];
  const input = {
    identity: original.identity,
    assertOriginal: original.options.assertOriginal,
    assertPreparing() { throw refusal; },
    observePreparation(phase: string) { observed.push(phase); throw refusal; },
  };
  try {
    assert.throws(() => new HostWindowsLaunch(() => f.transport).prepareLauncher(input),
      error => error === refusal);
    assert.deepEqual(observed, ['prepare-win-local-failed']);
    assert.equal(f.sent.length, 0);
    observed.length = 0;
    assert.throws(() => new HostWindowsLaunch(() => undefined).prepareLauncher({
      ...input, assertPreparing: original.options.assertOriginal,
    }), /Original Main custody unavailable/);
    assert.deepEqual(observed, ['prepare-win-local-failed', 'prepare-win-bridge-failed']);
    assert.equal(f.sent.length, 0);
  } finally { f.transport.seal(); }
});

const launcherReplyCases: ReadonlyArray<{ phase: string; reply: HostCustodyReply }> = [
  { phase: 'prepare-win-reply-refused', reply: { status: 'refused' } },
  { phase: 'prepare-win-reply-unknown', reply: { status: 'unknown' } },
  { phase: 'prepare-win-reply-unavailable', reply: {
    status: 'completed', value: { operation: 'qualify-launcher', outcome: { state: 'unavailable' } },
  } },
];
for (const { phase, reply } of launcherReplyCases) test(`launcher observation retains ${phase} without replacing original settlement`, async (t) => {
  const original = launcherFixture();
  t.after(() => original.close());
  const f = client(), observed: string[] = [];
  try {
    const flight = new HostWindowsLaunch(() => f.transport).prepareLauncher({
      identity: original.identity,
      assertOriginal: original.options.assertOriginal,
      assertPreparing: original.options.assertOriginal,
      observePreparation(value) { observed.push(value); },
    });
    let settled = false;
    void flight.settlement.then(() => { settled = true; });
    assert.equal(f.sent.length, 1);
    const request = hostCustodyRequestSchema.parse(f.sent[0]);
    assert.equal(request.params.call.operation, 'qualify-launcher');
    assert.equal(f.receive({ jsonrpc: '2.0', id: request.id, result: { binding, reply } }), true);
    await assert.rejects(flight.result, /Original Main custody unavailable/);
    assert.deepEqual(observed, ['prepare-win-local-failed', 'prepare-win-bridge-failed',
      'prepare-win-request-failed', phase]);
    if (reply.status === 'unknown') {
      assert.equal(settled, false, 'Observation cannot confirm the original ambiguous reply');
      f.receive({ jsonrpc: '2.0', id: request.id, result: { binding, reply: {
        status: 'completed', value: { operation: 'qualify-launcher', outcome: { state: 'unavailable' } },
      } } });
    }
    assert.deepEqual(await flight.settlement, { confirmed: true });
    assert.equal(f.sent.length, 1, 'Observation neither retries nor issues a second request');
  } finally { f.transport.seal(); }
});

test('throwing launcher observers preserve request, reply, settlement, currentness and actual prepared success', async (t) => {
  const original = launcherFixture();
  t.after(() => original.close());
  const owner = new RetainedWindowsCustody({
    ...original.options,
    selectBroker() { assert.fail('Qualification cannot select a native broker'); },
    async verifyLaunch() { assert.fail('Qualification cannot prepare a native process'); },
    createPort() { assert.fail('Qualification cannot allocate a native port'); },
  });
  const signal = new AbortController(), ownedBinding = { ...binding, mainEpoch: owner.mainEpoch };
  const port = owner.attach({
    profileId: 'TEST-profile', originalLauncherSource: original.originalLauncherSource,
    binding: ownedBinding, signal: signal.signal, hostExited: new Promise<void>(() => {}),
  });
  const refusal = privateLauncherRefusal();
  try {
    const launcher = await original.qualify(port);
    for (const mode of ['request', 'reply-invalid', 'settlement', 'post', 'success'] as const) {
      const f = client(false), observed: string[] = [];
      assert.equal(f.transport.bind(ownedBinding), true);
      let checks = 0;
      const input = {
        identity: original.identity,
        assertOriginal: original.options.assertOriginal,
        assertPreparing() { if (++checks === 3 && mode === 'post') throw refusal; },
        observePreparation(phase: string) { observed.push(phase); throw refusal; },
      };
      // Defensive terminal guards are exercised at the existing private qualifier seam.
      // The success case below uses the actual transport and actual Main qualification.
      const qualify: HostCustodyClient['qualifyLauncher'] = (build, deadline) => {
        assert.equal(deadline, undefined);
        if (mode === 'request') throw refusal;
        build(performance.now() + 1000);
        const reply: HostCustodyReply = mode === 'reply-invalid'
          ? { status: 'completed', value: { operation: 'allocate', state: 'allocated' } }
          : { status: 'completed', value: { operation: 'qualify-launcher', outcome: { state: 'prepared', launcher } } };
        return { result: Promise.resolve(reply), settlement: Promise.resolve<HostCustodySettlement>(
          mode === 'settlement' ? { confirmed: false } : { confirmed: true }
        ) };
      };
      const mocked = mode === 'success' ? undefined : t.mock.method(f.transport, 'qualifyLauncher', qualify);
      try {
        const bridge = new HostWindowsLaunch(() => f.transport);
        const first = ['prepare-win-local-failed', 'prepare-win-bridge-failed', 'prepare-win-request-failed'];
        if (mode === 'request') {
          assert.throws(() => bridge.prepareLauncher(input), error => error === refusal);
          assert.deepEqual(observed, first); assert.equal(checks, 1); assert.equal(f.sent.length, 0);
          continue;
        }
        const flight = bridge.prepareLauncher(input);
        if (mode === 'success') {
          assert.equal(f.sent.length, 1);
          const request = hostCustodyRequestSchema.parse(f.sent[0]);
          const value = await port.handle(request.params.call, original.context());
          assert.equal(f.receive({ jsonrpc: '2.0', id: request.id,
            result: { binding: ownedBinding, reply: { status: 'completed', value } } }), true);
          const prepared = await flight.result;
          prepared.assertCurrent(); assert.deepEqual(prepared.launcher, launcher);
        } else if (mode === 'post') await assert.rejects(flight.result, error => error === refusal);
        else await assert.rejects(flight.result, /Original Main custody unavailable/);
        assert.deepEqual(await flight.settlement, { confirmed: mode !== 'settlement' });
        assert.equal(checks, mode === 'success' || mode === 'post' ? 3 : 2);
        assert.equal(f.sent.length, mode === 'success' ? 1 : 0);
        assert.deepEqual(observed, [...first, ...(mode === 'reply-invalid'
          ? ['prepare-win-reply-invalid'] : mode === 'settlement' ? ['prepare-win-settlement-failed']
            : ['prepare-win-settlement-failed', 'prepare-win-post-failed'])]);
      } finally { mocked?.mock.restore(); f.transport.seal(); }
    }
  } finally { assert.equal(await owner.close(), true); signal.abort(); }
});

test('only launcher qualification waits for the original binding and generic unknown retains settlement', async (t) => {
  const original = launcherFixture();
  t.after(() => original.close());
  const f = client(false);
  try {
    const flight = f.transport.qualifyLauncher(() => ({
      operation: 'qualify-launcher',
      capability: 'TEST-before-bind',
      header: original.identity.value,
    }));
    let settled = false;
    void flight.settlement.then(() => {
      settled = true;
    });
    assert.equal(f.sent.length, 0);
    assert.deepEqual(
      await f.transport.request({ operation: 'write', capability: 'TEST-unbound', bytes: 'YQ==' }),
      { status: 'refused' }
    );
    assert.equal(f.transport.bind(binding), true);
    assert.equal(f.sent.length, 1);
    const request = hostCustodyRequestSchema.parse(f.sent[0]);
    assert.equal(request.params.call.operation, 'qualify-launcher');
    f.receive({
      jsonrpc: '2.0',
      id: request.id,
      result: { binding, reply: { status: 'unknown' } },
    });
    assert.deepEqual(await flight.result, { status: 'unknown' });
    assert.equal(settled, false, 'An ambiguous reply is not the original callback settlement');
    f.receive({
      jsonrpc: '2.0',
      id: request.id,
      result: {
        binding,
        reply: {
          status: 'completed',
          value: { operation: 'qualify-launcher', outcome: { state: 'unavailable' } },
        },
      },
    });
    assert.deepEqual(await flight.settlement, { confirmed: true });
    f.transport.sealInput();
    assert.deepEqual(await f.transport.drainQualifications(Date.now() + 1000), { confirmed: true });
  } finally {
    f.transport.seal();
  }
});

test('qualification drain cutoff keeps its unconfirmed original even after a late terminal reply', async (t) => {
  const original = launcherFixture();
  t.after(() => original.close());
  const f = client();
  try {
    const flight = f.transport.qualifyLauncher(() => ({
      operation: 'qualify-launcher',
      capability: 'TEST-held-settlement',
      header: original.identity.value,
    }));
    const request = hostCustodyRequestSchema.parse(f.sent[0]);
    f.receive({
      jsonrpc: '2.0',
      id: request.id,
      result: { binding, reply: { status: 'unknown' } },
    });
    await flight.result;
    f.transport.sealInput();
    assert.deepEqual(await f.transport.drainQualifications(Date.now() - 1), { confirmed: false });
    assert.deepEqual(await flight.settlement, { confirmed: false });
    f.receive({
      jsonrpc: '2.0',
      id: request.id,
      result: {
        binding,
        reply: {
          status: 'completed',
          value: { operation: 'qualify-launcher', outcome: { state: 'unavailable' } },
        },
      },
    });
    assert.deepEqual(
      await f.transport.drainQualifications(Date.now() + 1000),
      { confirmed: false },
      'A later reply cannot erase the only held qualification dependency'
    );
  } finally {
    f.transport.seal();
  }
});

test('Main shares the actual launcher callback while retired callers and physical Header loss hold independently', async (t) => {
  const f = launcherFixture(),
    native = crypto.scrypt,
    entered = Promise.withResolvers<void>(),
    release = Promise.withResolvers<void>();
  let calls = 0,
    input: Buffer | undefined,
    firstCurrent = true;
  const spy = t.mock.method(
    crypto,
    'scrypt',
    (...[material, salt, length, parameters, callback]: Parameters<typeof crypto.scrypt>) => {
      calls++;
      assert.ok(Buffer.isBuffer(material));
      input = material;
      const value = JSON.parse(material.toString());
      assert.equal(value.domain, 'agent-teams/main-host-launcher/v1');
      assert.deepEqual(value.owner, { ownerId: 'TEST-raw-owner', profileId: 'TEST-raw-profile' });
      assert.deepEqual(value.launcher, f.originalLauncherSource);
      native(material, salt, length, parameters, (error, bytes) => {
        entered.resolve();
        void release.promise.then(() => callback(error, bytes));
      });
    }
  );
  syncBuiltinESMExports();
  const owner = new RetainedWindowsCustody({
    ...f.options,
    selectBroker() {
      assert.fail('Qualification cannot select a native broker');
    },
    async verifyLaunch() {
      assert.fail('Qualification cannot prepare a native process');
    },
    createPort() {
      assert.fail('Qualification cannot allocate a native port');
    },
  });
  const signal = new AbortController();
  const attached = owner.attach({
    profileId: 'TEST-profile',
    originalLauncherSource: f.originalLauncherSource,
    binding: { ...binding, mainEpoch: owner.mainEpoch },
    signal: signal.signal,
    hostExited: new Promise<void>(() => {}),
  });
  const call = {
    operation: 'qualify-launcher' as const,
    capability: 'TEST-first',
    header: f.identity.value,
  };
  const operations: Promise<unknown>[] = [];
  try {
    assert.equal(calls, 0, 'Metadata attachment starts no launcher derivation');
    assert.deepEqual(await attached.handle(call), {
      operation: call.operation,
      outcome: { state: 'unavailable' },
    });
    assert.deepEqual(
      await attached.handle(
        { ...call, header: { ...call.header, ownerId: 'TEST-foreign' } },
        f.context()
      ),
      { operation: call.operation, outcome: { state: 'unavailable' } }
    );
    assert.equal(calls, 0, 'Missing trusted context and foreign Header admit no job');
    const firstContext = f.context();
    const first = Promise.resolve(
      attached.handle(call, {
        deadline: firstContext.deadline,
        assertCurrent() {
          firstContext.assertCurrent();
          assert.equal(firstCurrent, true);
        },
      })
    );
    const second = Promise.resolve(
      attached.handle({ ...call, capability: 'TEST-second' }, f.context())
    );
    operations.push(first, second);
    let returned = false;
    void first.then(() => {
      returned = true;
    });
    await entered.promise;
    assert.equal(calls, 1);
    firstCurrent = false;
    await Promise.resolve();
    assert.equal(returned, false, 'Caller retirement does not settle the original crypto callback');
    assert.ok(input?.some((value) => value !== 0));
    release.resolve();
    assert.deepEqual(await first, { operation: call.operation, outcome: { state: 'unavailable' } });
    const prepared = await second;
    assert.equal(prepared.operation, 'qualify-launcher');
    if (prepared.operation !== 'qualify-launcher' || prepared.outcome.state !== 'prepared')
      assert.fail();
    assert.deepEqual(
      prepared.outcome.launcher.identity.fingerprintKdf,
      f.identity.value.fingerprintKdf
    );
    assert.ok(
      input?.every((value) => value === 0),
      'Actual crypto finalization precedes the terminal outcome'
    );
    assert.deepEqual(
      await attached.handle({ ...call, capability: 'TEST-reuse' }, f.context()),
      prepared
    );
    assert.equal(calls, 1, 'An exact current completed material cell is reused');
    const path = join(f.root, '.host-fingerprint-identity.json'),
      bytes = readFileSync(path);
    unlinkSync(path);
    assert.deepEqual(await attached.handle(call, f.context()), {
      operation: call.operation,
      outcome: { state: 'unavailable' },
    });
    writeFileSync(path, bytes, { mode: 0o600 });
    assert.deepEqual(await attached.handle(call, f.context()), {
      operation: call.operation,
      outcome: { state: 'unavailable' },
    });
    assert.equal(calls, 1, 'Identical bytes cannot repair a lost physical Header observation');
  } finally {
    release.resolve();
    await Promise.allSettled(operations);
    assert.equal(
      await owner.close(),
      true,
      'Original cleanup does not require fresh Header authority'
    );
    signal.abort();
    spy.mock.restore();
    syncBuiltinESMExports();
    f.close();
  }
});

test('Main terminal qualification and close join a selected finalizer after its public result failed', async (t) => {
  const f = launcherFixture(),
    native = crypto.scrypt,
    cryptoDone = Promise.withResolvers<void>();
  const selected = Promise.withResolvers<{ confirmed: true }>();
  let sealed = false,
    joined = 0,
    returned = false,
    closed = false;
  const spy = t.mock.method(
    crypto,
    'scrypt',
    (...[input, salt, length, parameters, callback]: Parameters<typeof crypto.scrypt>) => {
      native(input, salt, length, parameters, (error, bytes) => {
        callback(error, bytes);
        cryptoDone.resolve();
      });
    }
  );
  syncBuiltinESMExports();
  const owner = new RetainedWindowsCustody({
    ...f.options,
    selectBroker() {
      assert.fail('No native selection in this finalizer control');
    },
    async verifyLaunch() {
      assert.fail('No native prepare in this finalizer control');
    },
    prepareLauncherSelection() {
      assert.equal(sealed, false);
      joined++;
      return {
        result: Promise.reject(new Error('TEST public selected result retired')),
        settlement: selected.promise,
        assertCurrent() {
          assert.equal(sealed, false);
        },
      };
    },
    sealPreparations() {
      sealed = true;
    },
    settlePreparations: () => selected.promise,
  });
  const signal = new AbortController();
  const port = owner.attach({
    profileId: 'TEST-profile',
    originalLauncherSource: f.originalLauncherSource,
    binding: { ...binding, mainEpoch: owner.mainEpoch },
    signal: signal.signal,
    hostExited: new Promise<void>(() => {}),
  });
  const pending = Promise.resolve(
    port.handle(
      {
        operation: 'qualify-launcher',
        capability: 'TEST-selected-finalizer',
        header: f.identity.value,
        selection: {
          kind: 'management-source',
          sourceId: 'a'.repeat(64),
          revision: 'b'.repeat(64),
          index: 0,
          profileId: 'TEST-original-profile',
          configRevision: 'TEST-original-config',
        },
      },
      f.context()
    )
  );
  void pending.then(() => {
    returned = true;
  });
  let closing: Promise<boolean> | undefined;
  try {
    await cryptoDone.promise;
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(joined, 1);
    assert.equal(returned, false);
    closing = owner.close();
    void closing.then(() => {
      closed = true;
    });
    await Promise.resolve();
    assert.equal(sealed, true);
    assert.equal(closed, false);
    assert.equal(
      returned,
      false,
      'An empty native allocation map does not settle selected preparation'
    );
    selected.resolve({ confirmed: true });
    assert.deepEqual(await pending, {
      operation: 'qualify-launcher',
      outcome: { state: 'unavailable' },
    });
    assert.equal(await closing, true);
  } finally {
    selected.resolve({ confirmed: true });
    await pending;
    await (closing ?? owner.close());
    signal.abort();
    spy.mock.restore();
    syncBuiltinESMExports();
    f.close();
  }
});

test('new readiness during an empty original read wakes the same stream after its reply', async () => {
  const f = client(),
    notifications: string[] = [];
  f.transport.onReadable((hint) => notifications.push(hint.capability));
  try {
    f.hint('TEST-original');
    const read = f.transport.request({
      operation: 'read',
      capability: 'TEST-original',
      stream: 'stdout',
    });
    assert.equal(f.sent.length, 1);
    f.hint('TEST-original');
    assert.equal(notifications.length, 1, 'An in-flight read coalesces newer readiness');
    const empty = {
      status: 'completed',
      value: { operation: 'read', state: 'empty', bytes: '', more: false },
    };
    f.receive({ jsonrpc: '2.0', id: f.sent[0]!.id, result: { binding, reply: empty } });
    assert.deepEqual(await read, empty);
    assert.equal(notifications.length, 2, 'The original empty ACK must not strand a newer hint');
    const later = f.transport.request({
      operation: 'read',
      capability: 'TEST-original',
      stream: 'stdout',
    });
    f.receive({ jsonrpc: '2.0', id: f.sent[1]!.id, result: { binding, reply: empty } });
    await later;
    assert.equal(
      notifications.length,
      2,
      'An acknowledged hint is removed without a synthetic wake'
    );
  } finally {
    f.transport.seal();
  }
});

test('readiness capacity follows retained producers instead of simultaneous requests', () => {
  const f = client();
  let notifications = 0;
  f.transport.onReadable(() => {
    notifications++;
  });
  try {
    for (let i = 0; i < HOST_CUSTODY_MAX_ALLOCATIONS; i++)
      for (const stream of ['state', 'stdout', 'stderr'] as const)
        f.hint('TEST-owner-' + i, stream);
    assert.equal(notifications, HOST_CUSTODY_MAX_ALLOCATIONS * 3);
    f.hint('TEST-owner-0');
    assert.equal(
      notifications,
      HOST_CUSTODY_MAX_ALLOCATIONS * 3,
      'Repeated readiness stays coalesced'
    );
    assert.throws(() => f.hint('TEST-excess-owner'), /readiness capacity/);
    assert.equal(f.sent.length, 0, 'A readiness marker never consumes a request slot');
  } finally {
    f.transport.seal();
  }
});

test('Main retries an unconfirmed original cleanup on the next close with a new attempt', async (t) => {
  const launcher = launcherFixture();
  t.after(() => launcher.close());
  const attempts: StopRequest[] = [],
    released: TreeReceipt[] = [];
  let finishFirst!: () => void;
  const gate = new Promise<void>((resolve) => {
    finishFirst = resolve;
  });
  const primitive: OwnedLaunchPort = {
    allocate(owner) {
      return {
        owner,
        diagnostics: () => ({ writeCompleted: false }),
        async stop(request) {
          assert.deepEqual(request.expectedOwner, owner);
          attempts.push(request);
          if (attempts.length === 1) {
            await gate;
            return {
              kind: 'unknown',
              owner,
              attemptId: request.attemptId,
              reason: 'TEST no original ACK',
              creation: 'uncertain',
              deadlineExpired: false,
            };
          }
          assert.notEqual(request.attemptId, attempts[0]!.attemptId);
          return {
            kind: 'confirmed',
            receipt: {
              owner,
              attemptId: request.attemptId,
              coverage: 'no-local-dispatch',
              rootExited: false,
              proofDigest: 'c'.repeat(64),
            },
          };
        },
        async drain() {
          return { kind: 'incomplete' };
        },
        async release(receipt) {
          released.push(receipt);
        },
        abandonControl() {
          assert.fail('Cleanup must keep the original authority');
        },
      };
    },
    async prepare() {
      assert.fail('This test never launches a native process');
    },
  };
  const owner = new RetainedWindowsCustody({
    ...launcher.options,
    selectBroker: () => ({
      path: 'C:\\TEST\\broker.exe',
      sha256: 'b'.repeat(64),
      arch: 'x64',
      protocol: 1,
    }),
    async verifyLaunch() {
      assert.fail('No native prepare');
    },
    createPort: () => primitive,
  });
  const signal = new AbortController();
  const port = owner.attach({
    profileId: 'TEST-profile',
    originalLauncherSource: launcher.originalLauncherSource,
    binding: { ...binding, mainEpoch: owner.mainEpoch },
    signal: signal.signal,
    hostExited: new Promise<void>(() => {}),
  });
  await port.handle({
    operation: 'allocate',
    capability: 'TEST-original',
    owner: {
      teamIncarnation: 'TEST-team',
      runId: 'TEST-run',
      laneId: 'TEST-member',
      processGeneration: '00112233-4455-6677-8899-aabbccddeeff',
    },
    launcher: await launcher.qualify(port),
    brokerRef: 'b'.repeat(64),
    executableSha256: 'c'.repeat(64),
    launchSha256: 'd'.repeat(64),
    launchBytes: 1,
    budgetMs: 1000,
  });
  const first = owner.close();
  assert.equal(owner.close(), first, 'Concurrent close shares one original cleanup attempt');
  finishFirst();
  assert.equal(await first, false);
  assert.equal(released.length, 0);
  assert.equal(await owner.close(), true);
  assert.equal(attempts.length, 2);
  assert.equal(released.length, 1);
  assert.equal(await owner.close(), true);
  assert.equal(attempts.length, 2, 'A released allocation is never stopped again');
});

test('incomplete native drain replies before the original queued Host deadline and permits only genuine release', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let clock = 1000;
  t.mock.method(performance, 'now', () => clock);
  t.mock.method(process.hrtime, 'bigint', () => BigInt(clock) * 1_000_000n);
  const flush = async () => {
    for (let i = 0; i < 24; i++) await Promise.resolve();
  };
  const advance = async (ms: number) => {
    clock += ms;
    t.mock.timers.tick(ms);
    await flush();
  };
  for (const scenario of [
    { callerBudget: 300, clientTimeout: 1000, admissionDelay: 50 },
    { callerBudget: 50, clientTimeout: 1000, admissionDelay: 0 },
    { callerBudget: 1000, clientTimeout: 200, admissionDelay: 25 },
  ]) {
    const launcher = launcherFixture();
    let drainDeadline = 0,
      drained = false,
      stops = 0,
      releases = 0,
      blocked = false;
    let receipt: TreeReceipt | undefined, nativePending: PreparedOwnedProcess | undefined;
    const streams = [new PassThrough(), new PassThrough(), new PassThrough()];
    const primitive: OwnedLaunchPort = {
      allocate(owner) {
        nativePending = {
          owner,
          root: { pid: 421, birth: '0000000000001234' },
          stdin: streams[0]!,
          stdout: streams[1]!,
          stderr: streams[2]!,
          diagnostics: () => ({ writeCompleted: true }),
          observeRootExit: () => () => {},
          observeTransportFailure: () => () => {},
          async resume(_owner, installOwner) {
            await installOwner();
          },
          async stop(request) {
            stops++;
            assert.deepEqual(request.expectedOwner, owner);
            receipt = {
              owner,
              attemptId: request.attemptId,
              coverage: 'job-membership',
              rootExited: true,
              proofDigest: 'e'.repeat(64),
            };
            return { kind: 'confirmed', receipt };
          },
          drain(deadline) {
            drainDeadline = deadline;
            return new Promise((resolve) =>
              setTimeout(
                () => {
                  drained = true;
                  resolve({ kind: 'incomplete', reason: 'TEST bounded unconsumed tail' });
                },
                Math.max(0, deadline - performance.now())
              )
            );
          },
          async release(value, coverage) {
            assert.equal(value, receipt, 'Main accepts only its original synthetic native receipt');
            assert.equal(coverage, 'job-membership');
            assert.equal(drained, true);
            releases++;
          },
          abandonControl() {
            assert.fail('No cleanup authority may be abandoned');
          },
        };
        return nativePending;
      },
      async prepare(pending) {
        assert.equal(pending, nativePending);
        return { kind: 'prepared', process: nativePending! };
      },
    };
    const broker = {
      path: 'C:\\TEST\\broker.exe',
      sha256: 'b'.repeat(64),
      arch: 'x64' as const,
      protocol: 1 as const,
    };
    const owner = new RetainedWindowsCustody({
      ...launcher.options,
      selectBroker: () => broker,
      async verifyLaunch() {},
      createPort: () => primitive,
    });
    const wireBinding = { ...binding, mainEpoch: owner.mainEpoch },
      signal = new AbortController();
    const main = owner.attach({
      profileId: 'TEST-profile',
      originalLauncherSource: launcher.originalLauncherSource,
      binding: wireBinding,
      signal: signal.signal,
      hostExited: new Promise<void>(() => {}),
    });
    const transport = new HostCustodyClient({
      hostIncarnation: binding.hostIncarnation,
      timeoutMs: scenario.clientTimeout,
      limits: DEFAULT_HOST_LIMITS,
      canSend: () => !blocked,
      send(frame) {
        const request = hostCustodyRequestSchema.parse(frame);
        void Promise.resolve(
          main.handle(
            request.params.call,
            launcher.context(
              performance.now() +
                Math.min(
                  request.params.remainingMs,
                  Number(BigInt(request.params.expiresAtNs) - process.hrtime.bigint()) / 1_000_000
                )
            )
          )
        ).then((value) => {
          const reply = {
            jsonrpc: '2.0',
            id: frame.id,
            result: { binding: wireBinding, reply: { status: 'completed', value } },
          };
          const deliver = () => {
            transport.receive(reply, Buffer.byteLength(JSON.stringify(reply)));
          };
          if (request.params.call.operation === 'drain') setTimeout(deliver, 25);
          else deliver();
        });
        return true;
      },
    });
    assert.equal(transport.bind(wireBinding), true);
    try {
      const profile = {
        provider: 'codex',
        cwd: 'C:\\TEST',
        environment: {},
        windowsBroker: broker,
        executable: { path: 'C:\\TEST\\finite.exe', sha256: 'c'.repeat(64) },
      };
      const bridge = new HostWindowsLaunch(() => transport);
      const port = bridge.port(
        profile,
        () => true,
        undefined,
        undefined,
        await launcher.prepared(bridge)
      );
      const pending = port.allocate({
        teamIncarnation: 'TEST-team',
        runId: 'TEST-run',
        laneId: 'TEST-member',
        processGeneration: '00112233-4455-6677-8899-aabbccddeeff',
      });
      assert.equal(
        (
          await port.prepare(pending, {
            executable: profile.executable.path,
            commandLine: 'finite.exe',
            cwd: profile.cwd,
            environment: [],
          })
        ).kind,
        'prepared'
      );
      const stopped = await pending.stop({
        expectedOwner: pending.owner,
        attemptId: 'TEST-drain-stop',
        mode: 'force',
        deadlineMs: clock + 1000,
      });
      assert.equal(stopped.kind, 'confirmed');
      if (stopped.kind !== 'confirmed') assert.fail();
      const originalDeadline = clock + Math.min(scenario.callerBudget, scenario.clientTimeout);
      blocked = true;
      let outcome: unknown, error: unknown;
      const draining = pending.drain(clock + scenario.callerBudget).then(
        (value) => {
          outcome = value;
        },
        (value) => {
          error = value;
        }
      );
      await advance(scenario.admissionDelay);
      assert.equal(drainDeadline, 0, 'Queued drain has not invoked Main');
      blocked = false;
      transport.resumeAdmission();
      await flush();
      await advance(Math.max(0, drainDeadline - clock));
      assert.equal(
        outcome,
        undefined,
        'The original incomplete result still awaits its wire reply'
      );
      await advance(25);
      await draining;
      assert.equal(error, undefined);
      assert.deepEqual(outcome, { kind: 'incomplete' });
      assert.ok(
        clock < originalDeadline,
        'Neither queueing nor native drain extends the original Host deadline'
      );
      await assert.rejects(
        pending.release({ ...stopped.receipt }, 'job-membership'),
        /Original Main custody unavailable/
      );
      assert.equal(releases, 0);
      await pending.release(stopped.receipt, 'job-membership');
      assert.equal(releases, 1);
      assert.equal(stops, 1);
      assert.equal(await owner.close(), true);
    } finally {
      signal.abort();
      transport.seal();
      for (const stream of streams) stream.destroy();
      launcher.close();
    }
  }
});

async function resumeGuardFixture(
  preparation: {
    failAt?: number;
    holdCommit?: () => void;
    closingFailAt?: number;
    canSend?: () => boolean;
    observeResumeGuard?: (ordinal: number) => void;
    deliverResume?: (expiresAtNs: bigint, deliver: () => void) => void;
  } = {}
) {
  const launcher = launcherFixture();
  let guard = 0,
    failAt = 0,
    throwing = false,
    refusalReply = false,
    ownerInstalls = 0,
    nativeResumes = 0,
    launchChecks = 0,
    commitHeld = false;
  const sent: string[] = [];
  const closingOwner = {};
  const failure = new Error('TEST original currentness error'),
    order: string[] = [],
    wire: string[] = [];
  const streams = [new PassThrough(), new PassThrough(), new PassThrough()];
  let held: PreparedOwnedProcess | undefined,
    receipt: TreeReceipt | undefined,
    capability: string | undefined;
  const primitive: OwnedLaunchPort = {
    allocate(owner) {
      held = {
        owner,
        root: { pid: 421, birth: '0000000000001234' },
        stdin: streams[0]!,
        stdout: streams[1]!,
        stderr: streams[2]!,
        diagnostics: () => ({ writeCompleted: true }),
        observeRootExit: () => () => {},
        observeTransportFailure: () => () => {},
        async resume(expected, install) {
          assert.deepEqual(expected, owner);
          nativeResumes++;
          order.push('native');
          await install();
        },
        async stop(request) {
          assert.deepEqual(request.expectedOwner, owner);
          receipt = {
            owner,
            attemptId: request.attemptId,
            coverage: 'job-membership',
            rootExited: true,
            proofDigest: 'e'.repeat(64),
          };
          return { kind: 'confirmed', receipt };
        },
        async drain() {
          return { kind: 'complete' };
        },
        async release(original, coverage) {
          assert.equal(original, receipt);
          assert.equal(coverage, 'job-membership');
        },
        abandonControl() {
          assert.fail('Original native cleanup remains required');
        },
      };
      return held;
    },
    async prepare(original) {
      assert.equal(original, held);
      return { kind: 'prepared', process: held! };
    },
  };
  const broker = {
    path: 'C:\\TEST\\broker.exe',
    sha256: 'b'.repeat(64),
    arch: 'x64' as const,
    protocol: 1 as const,
  };
  const owner = new RetainedWindowsCustody({
    ...launcher.options,
    selectBroker: () => broker,
    async verifyLaunch() {},
    createPort: () => primitive,
  });
  const signal = new AbortController(),
    wireBinding = { ...binding, mainEpoch: owner.mainEpoch };
  const main = owner.attach({
    profileId: 'TEST-profile',
    originalLauncherSource: launcher.originalLauncherSource,
    binding: wireBinding,
    signal: signal.signal,
    hostExited: new Promise<void>(() => {}),
  });
  const transport = new HostCustodyClient({
    hostIncarnation: binding.hostIncarnation,
    timeoutMs: 1000,
    limits: DEFAULT_HOST_LIMITS,
    // Optionally hold the launch-commit request in the admission queue after the last chunk.
    canSend: () => !commitHeld && (preparation.canSend?.() ?? true),
    send(frame) {
      const request = hostCustodyRequestSchema.parse(frame),
        call = request.params.call;
      sent.push(call.operation);
      if (call.operation === 'launch-chunk' && preparation.holdCommit) {
        commitHeld = true;
        setTimeout(() => {
          preparation.holdCommit!();
          commitHeld = false;
          transport.resumeAdmission();
        }, 20);
      }
      if (call.operation === 'allocate') capability = call.capability;
      if (call.operation === 'resume') {
        wire.push(call.capability);
        order.push('wire');
      }
      void (
        call.operation === 'resume' && refusalReply
          ? Promise.resolve(undefined)
          : Promise.resolve(
              main.handle(
                call,
                launcher.context(
                  performance.now() +
                    Math.min(
                      request.params.remainingMs,
                      Number(BigInt(request.params.expiresAtNs) - process.hrtime.bigint()) /
                        1_000_000
                    )
                )
              )
            )
      ).then((value) => {
        const reply = {
          jsonrpc: '2.0',
          id: frame.id,
          result: {
            binding: wireBinding,
            reply: value === undefined ? { status: 'refused' } : { status: 'completed', value },
          },
        };
        const deliver = () => transport.receive(reply, Buffer.byteLength(JSON.stringify(reply)));
        if (call.operation === 'resume' && value?.operation === 'resume' && preparation.deliverResume)
          preparation.deliverResume(BigInt(request.params.expiresAtNs), deliver);
        else deliver();
      });
      return true;
    },
  });
  assert.equal(transport.bind(wireBinding), true);
  const profile = {
    provider: 'codex',
    cwd: 'C:\\TEST',
    environment: {},
    windowsBroker: broker,
    executable: { path: 'C:\\TEST\\finite.exe', sha256: 'c'.repeat(64) },
  };
  const bridge = new HostWindowsLaunch(() => transport),
    preparedLauncher = await launcher.prepared(bridge);
  const port = bridge.port(
    profile,
    () => {
      launchChecks++;
      if (launchChecks === preparation.failAt) return false;
      if (launchChecks === preparation.closingFailAt) {
        // A nested guard check that passes when first run in the launch guard's bracket and is
        // refused by that bracket's closing check.
        let runs = 0;
        bracketedCheck(closingOwner, () => {
          if (++runs > 1) throw new Error('TEST lost in the closing check');
        });
      }
      if (!failAt) return true;
      guard++;
      order.push('current-' + guard);
      preparation.observeResumeGuard?.(guard);
      if (guard === failAt) {
        if (throwing) throw failure;
        return false;
      }
      return true;
    },
    undefined,
    undefined,
    preparedLauncher
  );
  // Only frames of this launch preparation, after the launcher qualification above.
  sent.length = 0;
  if (preparation.holdCommit) {
    const hold = preparation.holdCommit;
    preparation.holdCommit = () => {
      hold();
      preparation.failAt = launchChecks + 1;
    };
  }
  const pending = port.allocate({
    teamIncarnation: 'TEST-team',
    runId: 'TEST-run',
    laneId: 'TEST-member',
    processGeneration: '00112233-4455-6677-8899-aabbccddeeff',
  });
  const prepared = await port.prepare(pending, {
    executable: profile.executable.path,
    commandLine: 'finite.exe',
    cwd: profile.cwd,
    environment: [],
  });
  const refusing =
    preparation.failAt !== undefined ||
    preparation.holdCommit !== undefined ||
    preparation.closingFailAt !== undefined;
  if (!refusing) {
    assert.equal(prepared.kind, 'prepared');
    assert.ok(capability);
    assert.equal(wire.length, 0);
    assert.equal(nativeResumes, 0);
  }
  const preparationChecks = launchChecks;
  return {
    refused: prepared.kind,
    sent,
    preparationChecks,
    failure,
    order,
    wire,
    capability,
    counts: () => ({ guard, ownerInstalls, nativeResumes }),
    resumeAdmission: () => transport.resumeAdmission(),
    resume(index: number, throwCurrent = false, refuse = false) {
      failAt = index;
      throwing = throwCurrent;
      refusalReply = refuse;
      return (pending as PreparedOwnedProcess).resume(pending.owner, async () => {
        ownerInstalls++;
        order.push('owner');
      });
    },
    async close() {
      failAt = 0;
      try {
        const stopped = await pending.stop({
          expectedOwner: pending.owner,
          attemptId: 'TEST-original-stop',
          mode: 'force',
          deadlineMs: performance.now() + 1000,
        });
        assert.equal(stopped.kind, 'confirmed');
        if (stopped.kind !== 'confirmed') assert.fail();
        assert.deepEqual(await pending.drain(performance.now() + 1000), { kind: 'complete' });
        await pending.release(stopped.receipt, 'job-membership');
        assert.equal(await owner.close(), true);
      } finally {
        signal.abort();
        transport.seal();
        for (const stream of streams) stream.destroy();
        launcher.close();
      }
    },
  };
}

test('one Windows launch preparation runs one full currentness check per launch step', async () => {
  const f = await resumeGuardFixture();
  try {
    // capture, allocate (before its send), one launch chunk, launch-commit (its closing check),
    // post-commit, prepare (before its send) and post-prepare: a check just before a request is
    // run by that request's own builder or send check, not twice.
    assert.equal(f.preparationChecks, 7);
  } finally {
    await f.close();
  }
});

// Sequence of full checks in one launch preparation (see the count above): capture, allocate,
// launch-chunk, launch-commit, post-commit, prepare, post-prepare.
for (const [failAt, lastSent] of [
  [2, undefined],
  [3, 'allocate'],
  [4, 'launch-chunk'],
  [6, 'launch-commit'],
] as const)
  test(`lost currentness at launch check ${failAt} sends no later launch frame`, async () => {
    const f = await resumeGuardFixture({ failAt });
    assert.equal(f.refused, 'failed');
    assert.equal(f.sent.at(-1), lastSent);
    if (failAt <= 4) assert.ok(!f.sent.includes('launch-commit'), 'no commit after a refused check');
    assert.ok(!f.sent.includes('prepare'));
  });

test('a nested guard refused by the launch guard closing check refuses the launch', async () => {
  const diagnostic = channel('agent-teams.legacy-host.first-refusal'),
    observed: Record<string, unknown>[] = [];
  const receive = (value: unknown) => {
    observed.push(value as Record<string, unknown>);
  };
  diagnostic.subscribe(receive);
  try {
    // Check 2 is the allocate check right before its send.
    const f = await resumeGuardFixture({ closingFailAt: 2 });
    assert.equal(f.refused, 'failed');
    assert.deepEqual(f.sent, [], 'no allocate or launch frame after the closing refusal');
    // The closing refusal throws from the launch guard rather than returning false.
    assert.equal(observed[0]?.reason, 'current-threw');
  } finally {
    diagnostic.unsubscribe(receive);
  }
});

test('a launch-commit waiting for capacity checks currentness again before its send', async () => {
  let held = 0;
  const f = await resumeGuardFixture({ holdCommit: () => held++ });
  assert.equal(held, 1);
  assert.equal(f.refused, 'failed');
  assert.deepEqual(f.sent, ['allocate', 'launch-chunk'], 'currentness lost in the queue sends no commit');
});

for (const [index, site] of [
  'before-owner',
  'after-owner',
  'request-builder',
  'after-reply',
].entries())
  for (const throwing of [false, true])
    test(
      'original Windows resume refusal identifies ' +
        site +
        (throwing ? ' throwing' : ' false') +
        ' without extra guards',
      async () => {
        const diagnostic = channel('agent-teams.legacy-host.first-refusal'),
          observed: unknown[] = [];
        const receive = (value: unknown) => {
          observed.push(value);
        };
        diagnostic.subscribe(receive);
        const f = await resumeGuardFixture();
        try {
          await assert.rejects(f.resume(index + 1, throwing), (error) => {
            if (throwing && index !== 2) return error === f.failure;
            assert.ok(error instanceof Error);
            assert.match(error.message, /Original Main custody unavailable/);
            return true;
          });
          assert.deepEqual(f.counts(), {
            guard: index + 1,
            ownerInstalls: index > 0 ? 1 : 0,
            nativeResumes: index === 3 ? 1 : 0,
          });
          const expected = [
            'current-1',
            ...(index > 0 ? ['owner', 'current-2'] : []),
            ...(index > 1 ? ['current-3'] : []),
            ...(index > 2 ? ['wire', 'native', 'current-4'] : []),
          ];
          assert.deepEqual(f.order, expected);
          assert.deepEqual(f.wire, index === 3 ? [f.capability] : []);
          assert.equal(observed.length, 1);
          const row = observed[0] as Record<string, unknown>;
          assert.equal(row.kind, 'native');
          assert.equal(row.phase, 'resume');
          assert.equal(row.capability, f.capability);
          assert.equal(row.reason, throwing ? 'current-threw' : 'current-false');
          assert.equal(row.dispatched, true);
          assert.equal(row.staged, true);
          assert.equal(row.rootCaptured, true);
          assert.equal(row.deadlineExpired, null);
          assert.equal(row.checkSite, site, 'the original refusal must retain its own guard site');
        } finally {
          diagnostic.unsubscribe(receive);
          await f.close();
        }
      }
    );

test('a refused original resume reply has no guard-site attribution and performs no native resume', async () => {
  const diagnostic = channel('agent-teams.legacy-host.first-refusal'),
    observed: unknown[] = [];
  const receive = (value: unknown) => {
    observed.push(value);
  };
  diagnostic.subscribe(receive);
  const f = await resumeGuardFixture();
  try {
    await assert.rejects(f.resume(5, false, true), /Original Main custody unavailable/);
    assert.deepEqual(f.counts(), { guard: 3, ownerInstalls: 1, nativeResumes: 0 });
    assert.deepEqual(f.wire, [f.capability]);
    assert.equal(observed.length, 1);
    const row = observed[0] as Record<string, unknown>;
    assert.equal(row.reason, 'refused');
    assert.equal(row.phase, 'resume');
    assert.equal(row.capability, f.capability);
    assert.equal(row.checkSite, null, 'a request refusal is not attributed to a currentness guard');
  } finally {
    diagnostic.unsubscribe(receive);
    await f.close();
  }
});

test('a native resume completed before the deadline remains unknown when Host receives it after the cutoff', async (t) => {
  let lateResumeDelivered = false;
  const f = await resumeGuardFixture({
    deliverResume(expiresAtNs, deliver) {
      assert.ok(process.hrtime.bigint() < expiresAtNs, 'Main completed within the original budget');
      const lateClock = t.mock.method(process.hrtime, 'bigint', () => expiresAtNs + 1n);
      try {
        deliver();
        lateResumeDelivered = true;
      } finally {
        lateClock.mock.restore();
      }
    },
  });
  try {
    await assert.rejects(f.resume(5), /Original Main custody unavailable/);
    assert.equal(lateResumeDelivered, true);
    assert.deepEqual(f.counts(), { guard: 3, ownerInstalls: 1, nativeResumes: 1 });
    assert.deepEqual(f.wire, [f.capability]);
  } finally {
    await f.close();
  }
});

test('Windows resume cutoff retains the original queue and builder budgets without sending resume', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let clock = 1000;
  t.mock.method(performance, 'now', () => clock);
  t.mock.method(process.hrtime, 'bigint', () => BigInt(clock) * 1_000_000n);
  const stderr = t.mock.method(process.stderr, 'write');
  const held = Promise.withResolvers<void>();
  let blocked = false;
  const f = await resumeGuardFixture({
    canSend() {
      if (blocked) held.resolve();
      return !blocked;
    },
    observeResumeGuard(ordinal) {
      if (ordinal === 3) clock += 11;
    },
  });
  try {
    clock += HOST_CUSTODY_LAUNCH_MS - 20;
    blocked = true;
    const refused = assert.rejects(f.resume(5), /Original Main custody unavailable/);
    await held.promise;
    assert.deepEqual(f.counts(), { guard: 2, ownerInstalls: 1, nativeResumes: 0 });
    clock += 12;
    blocked = false;
    f.resumeAdmission();
    await refused;
    assert.deepEqual(f.counts(), { guard: 3, ownerInstalls: 1, nativeResumes: 0 });
    assert.deepEqual(f.wire, []);
    const prefix = 'legacy-agent-host: windows-launch-refusal ';
    const rows = stderr.mock.calls.map((call) => String(call.arguments[0]))
      .filter((line) => line.startsWith(prefix))
      .map((line) => JSON.parse(line.slice(prefix.length)));
    assert.deepEqual(rows, [{
      phase: 'resume',
      dispatched: true,
      staged: true,
      rootCaptured: true,
      reason: 'launch-deadline',
      deadlineExpired: true,
      checkSite: 'request-builder',
      resumeBudgetMs: [20, 8, -3],
    }]);
  } finally {
    blocked = false;
    await f.close();
  }
});

test('failure of the original refusal publisher cannot replace a currentness throw or add resume work', async (t) => {
  const diagnostic = channel('agent-teams.legacy-host.first-refusal'),
    receive = () => {};
  diagnostic.subscribe(receive);
  const f = await resumeGuardFixture();
  try {
    t.mock.method(diagnostic, 'publish', () => {
      throw new Error('TEST observer failure');
    });
    await assert.rejects(f.resume(1, true), (error) => error === f.failure);
    assert.deepEqual(f.counts(), { guard: 1, ownerInstalls: 0, nativeResumes: 0 });
    assert.deepEqual(f.wire, []);
  } finally {
    diagnostic.unsubscribe(receive);
    await f.close();
  }
});

// A settled launcher loses its captured owner before the next allocation.
// Main must preserve refusal and report only completed guards before native staging.
test('allocation checkpoints identify original owner refusal before any native port', async () => {
  const launcher = launcherFixture();
  const phases: string[] = [];
  let changed = false;
  const owner = new RetainedWindowsCustody({
    ...launcher.options,
    assertOriginal: () => {
      launcher.options.assertOriginal();
      if (changed) throw new Error('TEST original source lost');
    },
    observeAllocation: (phase) => phases.push(phase),
    selectBroker: () => assert.fail('Refused launcher cannot select a broker'),
    createPort: () => assert.fail('Refused launcher cannot allocate a native port'),
    verifyLaunch: async () => assert.fail('Refused launcher cannot prepare a native root'),
  });
  try {
    const port = owner.attach({
      profileId: 'TEST-profile',
      originalLauncherSource: launcher.originalLauncherSource,
      binding: { ...binding, mainEpoch: owner.mainEpoch },
      signal: new AbortController().signal,
      hostExited: new Promise<void>(() => {}),
    });
    const pair = await launcher.qualify(port);
    changed = true;
    await assert.rejects(
      async () =>
        port.handle({
          operation: 'allocate',
          capability: 'TEST-original',
          owner: {
            teamIncarnation: 'TEST-team',
            runId: 'TEST-run',
            laneId: 'TEST-member',
            processGeneration: '00112233-4455-6677-8899-aabbccddeeff',
          },
          launcher: pair,
          brokerRef: 'b'.repeat(64),
          executableSha256: 'c'.repeat(64),
          launchSha256: 'd'.repeat(64),
          launchBytes: 1,
          budgetMs: 1000,
        }),
      /Original native custody unavailable/
    );
    assert.deepEqual(phases, [
      'entered',
      'attachment-returned',
      'admission-returned',
      'launcher-started',
      'launcher-pair-returned',
      'launcher-material-returned',
    ]);
  } finally {
    // The refused allocation retained no native process. Close its original owner
    // before removing the private fixture, preserving normal physical custody ordering.
    assert.equal(await owner.close(), true);
    launcher.close();
  }
});

test('a refused qualification reports only the guard that was running and its request deadline', async (t) => {
  const f = launcherFixture();
  t.after(() => f.close());
  const observed: [string, number, number | undefined, unknown][] = [];
  const owner = new RetainedWindowsCustody({
    ...f.options,
    observeQualification: (stage, startedAt, deadline, failure) =>
      observed.push([stage, startedAt, deadline, failure]),
    selectBroker: () => assert.fail('Qualification cannot select a native broker'),
    verifyLaunch: async () => assert.fail('Qualification cannot prepare a native process'),
  });
  const attached = owner.attach({
    profileId: 'TEST-profile',
    originalLauncherSource: f.originalLauncherSource,
    binding: { ...binding, mainEpoch: owner.mainEpoch },
    signal: new AbortController().signal,
    hostExited: new Promise<void>(() => {}),
  });
  const call = { operation: 'qualify-launcher' as const, capability: 'TEST-q', header: f.identity.value };
  const refused = { operation: call.operation, outcome: { state: 'unavailable' } };
  const context = f.context();
  assert.deepEqual(await attached.handle(call), refused);
  assert.deepEqual(
    await attached.handle({ ...call, header: { ...call.header, ownerId: 'TEST-foreign' } }, context),
    refused
  );
  assert.deepEqual(
    observed.map(([stage, , deadline]) => [stage, deadline]),
    [
      ['admission', undefined],
      ['header', context.deadline],
    ]
  );
  assert.ok(observed.every(([, startedAt]) => startedAt <= performance.now()));
  // The original failure reaches the observer, so Main can name its closed stack frames.
  assert.ok(observed.every(([, , , failure]) => failure instanceof Error));
  assert.equal(await owner.close(), true);
});
