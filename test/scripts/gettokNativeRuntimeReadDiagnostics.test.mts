import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compileFunction, createContext } from 'node:vm';

import { installHostRuntimeReadTiming } from '../../scripts/e2e/gettok-native/runtimeReadDiagnostics.mts';

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));
const serialized = (now: () => number): typeof installHostRuntimeReadTiming => {
  // Compile only the statically imported function's intrinsic source, with no external text or
  // ambient module helpers. The separate context supplies just the controlled diagnostic clock.
  const source = Function.prototype.toString.call(installHostRuntimeReadTiming);
  const create = compileFunction(`return (${source});`, [], {
    parsingContext: createContext({ performance: { now } }),
  });
  const value: unknown = Reflect.apply(create, undefined, []);
  assert.equal(typeof value, 'function');
  return value as typeof installHostRuntimeReadTiming;
};

await test('runtime timing preserves original Promise, receiver, argument and resolution identities', async () => {
  const deferred = Promise.withResolvers<object>();
  const request = { operation: 'runtime.read', payload: { secret: 'TEST-request-private' } };
  const extra = { secret: 'TEST-extra-private' };
  const receiver = { secret: 'TEST-receiver-private' };
  const result = { secret: 'TEST-result-private' };
  let calls = 0;
  const backend = {
    getConnections: () => Promise.resolve([]),
    invoke(this: unknown, ...args: unknown[]) {
      calls++;
      assert.equal(this, receiver);
      assert.equal(args[0], request);
      assert.equal(args[1], extra);
      return deferred.promise;
    },
  };
  const original: unknown = Object.getOwnPropertyDescriptor(backend, 'invoke')?.value;
  const observer = installHostRuntimeReadTiming(backend);
  assert.equal(backend.invoke.call(receiver, request, extra), deferred.promise);
  deferred.resolve(result);
  assert.equal(await deferred.promise, result);
  await flush();
  const snapshot = observer.stop();
  assert.equal(Object.getOwnPropertyDescriptor(backend, 'invoke')?.value, original);
  assert.equal(calls, 1);
  assert.equal(snapshot.records[0]?.result, 'success');
  assert.equal(snapshot.inFlight, 0);
  assert.equal(snapshot.maxActive, 1);
  assert(!JSON.stringify(snapshot).includes('TEST-'));
});

await test('runtime timing preserves the exact original synchronous exception', () => {
  const original = new Error('TEST-original-private-error');
  let calls = 0;
  const backend = { invoke() { calls++; throw original; } };
  const observer = installHostRuntimeReadTiming(backend);
  assert.throws(() => backend.invoke(), (error) => error === original);
  const snapshot = observer.stop();
  assert.equal(calls, 1);
  assert.equal(snapshot.records[0]?.result, 'rejected');
  assert.equal(snapshot.inFlight, 0);
  assert(!JSON.stringify(snapshot).includes(original.message));
});

await test('runtime timing preserves Promise rejection identity without creating an unhandled child', async () => {
  const deferred = Promise.withResolvers<never>();
  const original = new Error('TEST-original-private-rejection');
  const backend = { invoke: () => deferred.promise };
  const observer = installHostRuntimeReadTiming(backend);
  const returned = backend.invoke();
  assert.equal(returned, deferred.promise);
  deferred.reject(original);
  await assert.rejects(returned, (error) => error === original);
  await flush();
  const snapshot = observer.stop();
  assert.equal(snapshot.records[0]?.result, 'rejected');
  assert.equal(snapshot.inFlight, 0);
  assert(!JSON.stringify(snapshot).includes(original.message));
});

await test('standalone serialized function observes cross-realm Promises with monotonic elapsed times', async () => {
  let now = 100;
  const deferred = Promise.withResolvers<void>();
  const backend = { getConnections: () => deferred.promise, invoke: () => 42 };
  const observer = serialized(() => now)(backend);
  now = 112;
  assert.equal(backend.getConnections(), deferred.promise);
  now = 110;
  assert.equal(backend.invoke(), 42);
  now = 125;
  deferred.resolve();
  await flush();
  const snapshot = observer.stop();
  assert.equal(snapshot.records[0]?.startElapsedMs, 12);
  assert.equal(snapshot.records[0]?.endElapsedMs, 25);
  assert.equal(snapshot.records[1]?.startElapsedMs, 12);
  assert.equal(snapshot.records[1]?.endElapsedMs, 12);
  assert.equal(snapshot.records[0]?.result, 'success');
  assert.equal(snapshot.maxActive, 2);
});

await test('stop retains pending calls, returns copied records and disables late settlement recording', async () => {
  const deferred = Promise.withResolvers<void>();
  const original = () => deferred.promise;
  const backend = { invoke: original };
  const observer = installHostRuntimeReadTiming(backend);
  const retainedWrapper = backend.invoke;
  assert.equal(backend.invoke(), deferred.promise);
  const first = observer.stop();
  assert.equal(first.inFlight, 1);
  assert.equal(first.records[0]?.result, 'pending');
  assert.equal(first.records[0]?.endElapsedMs, null);
  first.records[0].result = 'rejected';
  first.installed.invoke = false;
  assert.equal(backend.invoke, original);
  assert.equal(retainedWrapper(), deferred.promise);
  deferred.resolve();
  await flush();
  const second = observer.stop();
  assert.equal(second.records.length, 1);
  assert.equal(second.records[0]?.result, 'pending');
  assert.equal(second.installed.invoke, true);
  assert.equal(second.inFlight, 1);
});

await test('runtime timing uses only closed operation labels and never invokes request accessors', () => {
  let getters = 0;
  const invoke: (...args: unknown[]) => undefined = () => undefined;
  const backend = { getConnections: () => undefined, invoke };
  const observer = installHostRuntimeReadTiming(backend);
  backend.getConnections();
  for (const operation of ['team.launch.read', 'runtime.read', 'team.launch.configuration.read',
    'TEST-unknown-operation-private']) backend.invoke({ operation, private: 'TEST-private' });
  backend.invoke({ get operation() { getters++; throw new Error('TEST-getter-private'); } });
  const snapshot = observer.stop();
  assert.equal(getters, 0);
  assert.deepEqual(snapshot.records.map((record) => record.operation), ['catalog', 'team.launch.read',
    'runtime.read', 'team.launch.configuration.read', 'other', 'other']);
  assert(!JSON.stringify(snapshot).includes('TEST-'));
  assert(snapshot.records.every((record) => record.result === 'success'));
});

await test('runtime timing caps records while counting every original concurrent call and overflow', async () => {
  const deferred = Promise.withResolvers<void>();
  let calls = 0;
  const backend = { invoke() { calls++; return deferred.promise; } };
  const observer = installHostRuntimeReadTiming(backend);
  for (let count = 0; count < 140; count++) assert.equal(backend.invoke(), deferred.promise);
  const snapshot = observer.stop();
  assert.equal(calls, 140);
  assert.equal(snapshot.records.length, 128);
  assert.equal(snapshot.overflow, 12);
  assert.equal(snapshot.inFlight, 140);
  assert.equal(snapshot.maxActive, 140);
  assert.deepEqual(snapshot.records.map((record) => record.ordinal),
    Array.from({ length: 128 }, (_, index) => index + 1));
  deferred.resolve();
  await flush();
});

for (const fault of ['throw', 'nan', 'infinite'] as const) {
  await test(`runtime timing cannot change original outcomes when its clock is ${fault}`, async () => {
    const value = Promise.resolve({ private: 'TEST-result' });
    const backend = { invoke: () => value };
    const observer = serialized(() => {
      if (fault === 'throw') throw new Error('TEST-clock-private');
      return fault === 'nan' ? Number.NaN : Number.POSITIVE_INFINITY;
    })(backend);
    assert.equal(backend.invoke(), value);
    await flush();
    const snapshot = observer.stop();
    assert.equal(snapshot.clockUnavailable, true);
    assert.equal(snapshot.records[0]?.startElapsedMs, null);
    assert.equal(snapshot.records[0]?.endElapsedMs, null);
    assert.equal(snapshot.records[0]?.result, 'success');
  });
}

await test('runtime timing skips readonly, accessor, inherited and non-object targets', () => {
  let getters = 0;
  const original = () => 42;
  const frozen = Object.freeze({ invoke: original });
  const accessor = { get invoke() { getters++; return original; } };
  for (const backend of [frozen, accessor, Object.create({ invoke: original }), null, undefined, 1]) {
    const snapshot = installHostRuntimeReadTiming(backend).stop();
    assert.deepEqual(snapshot.installed, { getConnections: false, invoke: false });
    assert.deepEqual(snapshot.records, []);
  }
  assert.equal(getters, 0);
  assert.equal(frozen.invoke, original);
});

await test('cleanup never overwrites a concurrent replacement and restores original descriptors', () => {
  const original = () => 42;
  const replacement = () => 84;
  const backend = { getConnections: original, invoke: original };
  const descriptor = Object.getOwnPropertyDescriptor(backend, 'getConnections');
  const observer = installHostRuntimeReadTiming(backend);
  backend.invoke = replacement;
  observer.stop();
  observer.stop();
  assert.equal(backend.invoke, replacement);
  assert.deepEqual(Object.getOwnPropertyDescriptor(backend, 'getConnections'), descriptor);
});

await test('a throwing diagnostic record sink does not change the original Promise', async () => {
  const value = Promise.resolve(42);
  const backend = { invoke: () => value };
  const observer = installHostRuntimeReadTiming(backend);
  const push = Array.prototype.push;
  const descriptor = Object.getOwnPropertyDescriptor(Array.prototype, 'push')!;
  Object.defineProperty(Array.prototype, 'push', {
    ...descriptor,
    value: function (this: unknown[], ...items: unknown[]) {
      const item = items[0];
      if (item && typeof item === 'object' && 'startElapsedMs' in item)
        throw new Error('TEST-observation-sink-private');
      return Reflect.apply(push, this, items);
    },
  });
  let returned: Promise<number>;
  try { returned = backend.invoke(); }
  finally { Object.defineProperty(Array.prototype, 'push', descriptor); }
  assert.equal(returned, value);
  assert.equal(await returned, 42);
  const snapshot = observer.stop();
  assert.equal(snapshot.incomplete, true);
  assert.equal(snapshot.inFlight, 0);
  assert.deepEqual(snapshot.records, []);
});

await test('failed Promise observation leaves the original return untouched and diagnostic pending', async () => {
  const deferred = Promise.withResolvers<void>();
  const value = deferred.promise;
  void Object.defineProperty(value, 'constructor', { configurable: true,
    get() { throw new Error('TEST-observation-private'); } });
  const backend = { invoke: () => value };
  const observer = installHostRuntimeReadTiming(backend);
  assert.equal(backend.invoke(), value);
  const snapshot = observer.stop();
  assert.equal(snapshot.incomplete, true);
  assert.equal(snapshot.records[0]?.result, 'pending');
  assert.equal(snapshot.records[0]?.endElapsedMs, null);
  delete (value as { constructor?: unknown }).constructor;
  deferred.resolve();
  await value;
});
