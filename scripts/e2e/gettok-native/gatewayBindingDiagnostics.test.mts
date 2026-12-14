import assert from 'node:assert/strict';
import { mkdtemp, mkdir, open, writeFile, rm } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setImmediate as flush } from 'node:timers/promises';
import { retainDiagnosticEvidence } from './diagnosticEvidence.mts';
import { readGatewayBindingDiagnostics } from './gatewayBindingDiagnostics.mts';

// A failed original TEST launch retains phase timings from its own log only.
// Untrusted rows and unrelated profile roots cannot expose private log contents.
test('projects and bounds the original gateway read timings', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'gettok-native-desktop-'));
  const userData = path.join(root, 'user-data');
  try {
    await mkdir(path.join(userData, 'logs'), { recursive: true });
    const value = {
      readId: 'a'.repeat(64),
      stage: 'ownership-started',
      elapsedMs: 12,
    };
    const record = (v: unknown) =>
      JSON.stringify({
        v: 1,
        process: 'main',
        level: 'diagnostic',
        namespace: 'Feature:GatewayProvider:IPC',
        message: 'Gateway binding read stage ' + JSON.stringify(v),
      });
    await writeFile(
      path.join(userData, 'logs', 'app-errors.ndjson'),
      [record({ ...value, secret: 'excluded' }), ...Array(65).fill(record(value))].join('\n')
    );
    const result = await readGatewayBindingDiagnostics(userData);
    assert.equal(result.stages.length, 64);
    assert.equal(result.truncated, true);
    assert.ok(result.stages.every((row) => JSON.stringify(row) === JSON.stringify(value)));
    assert.equal(JSON.stringify(result).includes('excluded'), false);
    assert.equal((await readGatewayBindingDiagnostics(tmpdir())).stages.length, 0);
    await writeFile(
      path.join(userData, 'logs', 'app-errors.ndjson'),
      [
        record({ ...value, readId: '[redacted]' }),
        record({ ...value, readId: 'unrecognized' }),
      ].join('\n')
    );
    const legacy = await readGatewayBindingDiagnostics(userData);
    assert.deepEqual(legacy.stages, [
      { readId: null, stage: value.stage, elapsedMs: value.elapsedMs },
    ]);
    const ownership = { readId: 'b'.repeat(64), stage: 'product-returned', elapsedMs: 23000 };
    await writeFile(
      path.join(userData, 'logs', 'app-errors.ndjson'),
      JSON.stringify({
        v: 1,
        process: 'main',
        level: 'diagnostic',
        namespace: 'Service:HostGatewayOwnership',
        message: 'Host gateway ownership stage ' + JSON.stringify(ownership),
      })
    );
    assert.deepEqual((await readGatewayBindingDiagnostics(userData)).stages, [ownership]);
    await writeFile(path.join(userData, 'logs', 'app-errors.1.ndjson'), record(value));
    const writes: unknown[] = [];
    await retainDiagnosticEvidence(
      {
        evidence: async (_name, receipt) => {
          writes.push(receipt);
        },
      },
      'gateway.json',
      (deadline, signal, elapsedDeadline) =>
        readGatewayBindingDiagnostics(userData, deadline, signal, elapsedDeadline)
    );
    assert.deepEqual(writes, [
      {
        observationOnly: true,
        stages: [value, ownership],
        truncated: false,
        files: [{ state: 'read' }, { state: 'read' }],
      },
    ]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

for (const delayed of ['stat', 'read'] as const) {
  test(`gateway diagnostic expiry stops further I/O after ${delayed}`, async (t) => {
    const root = await mkdtemp(path.join(tmpdir(), 'gettok-native-desktop-'));
    const userData = path.join(root, 'user-data');
    const logs = path.join(userData, 'logs');
    const gate = Promise.withResolvers<void>();
    const entered = Promise.withResolvers<void>();
    let observation: ReturnType<typeof readGatewayBindingDiagnostics> | undefined;
    let capture: Promise<void> | undefined;
    let blocked: FileHandle | undefined;
    const calls: string[] = [];
    const writes: string[] = [];
    let settled = false;
    try {
      await mkdir(logs, { recursive: true });
      const rotated = path.join(logs, 'app-errors.1.ndjson');
      await writeFile(rotated, '{}\n');
      await writeFile(path.join(logs, 'app-errors.ndjson'), '{}\n');
      const sample = await open(rotated);
      const prototype = Object.getPrototypeOf(sample) as FileHandle;
      await sample.close();
      const { stat, read } = prototype;
      const pause = async (handle: FileHandle, operation: string) => {
        calls.push(operation);
        if (operation === delayed && !blocked) {
          blocked = handle;
          entered.resolve();
          await gate.promise;
        }
      };
      t.mock.method(prototype, 'stat', async function (this: FileHandle, ...args: unknown[]) {
        const result = await Reflect.apply(stat, this, args);
        await pause(this, 'stat');
        return result;
      });
      t.mock.method(prototype, 'read', async function (this: FileHandle, ...args: unknown[]) {
        const result = await Reflect.apply(read, this, args);
        await pause(this, 'read');
        return result;
      });
      t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
      capture = retainDiagnosticEvidence(
        {
          evidence: async (name) => {
            writes.push(name);
          },
        },
        'gateway.json',
        (deadline, signal, elapsedDeadline) => {
          observation = readGatewayBindingDiagnostics(userData, deadline, signal, elapsedDeadline);
          return observation;
        }
      ).then(() => {
        settled = true;
      });
      await Promise.race([
        entered.promise,
        capture.then(() => assert.fail('Capture settled before the gated operation')),
      ]);
      const count = calls.length;
      t.mock.timers.tick(5000);
      await flush();
      assert.equal(settled, true);
      t.mock.timers.setTime(1000);
      gate.resolve();
      const result = await observation!;
      await capture;
      assert.equal(result.truncated, true);
      assert.deepEqual(calls.slice(count), []);
      assert.equal(blocked?.fd, -1);
      assert.deepEqual(writes, []);
    } finally {
      gate.resolve();
      await observation;
      await capture;
      t.mock.restoreAll();
      await rm(root, { recursive: true, force: true });
    }
  });
}
