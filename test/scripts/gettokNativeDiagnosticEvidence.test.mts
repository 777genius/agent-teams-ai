import assert from 'node:assert/strict';
import { mkdtemp, open, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setImmediate as flush } from 'node:timers/promises';

import {
  publishNativeEvidence,
  retainDiagnosticEvidence,
} from '../../scripts/e2e/gettok-native/diagnosticEvidence.mts';

test('late diagnostic observation cannot publish after deadline and clock rollback', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
  const gate = Promise.withResolvers<unknown>();
  let writes = 0;
  const capture = retainDiagnosticEvidence(
    { evidence: async () => { writes++; } },
    'failed.json',
    () => gate.promise
  );
  let settled = false;
  void capture.then(() => { settled = true; });
  try {
    t.mock.timers.tick(5_000);
    await flush();
    assert.equal(settled, true, 'Capture must settle before its observation gate opens');
    t.mock.timers.setTime(1000);
    gate.resolve({ passed: false });
    await flush();
    assert.equal(writes, 0);
  } finally {
    gate.resolve({ passed: false });
    await capture;
  }
});

test('a stalled primary write releases cleanup and the next independent capture', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
  const gate = Promise.withResolvers<void>();
  const seen: string[] = [];
  let originalSignal: AbortSignal | undefined;
  const desktop = {
    evidence: async (name: string, _value: unknown, deadline?: number, signal?: AbortSignal) => {
      seen.push(name);
      if (name === 'failed.json') {
        assert.equal(deadline, 6000);
        originalSignal = signal;
        await gate.promise;
      }
    },
  };
  const primary = retainDiagnosticEvidence(desktop, 'failed.json', () => ({ passed: false }));
  let settled = false;
  void primary.then(() => { settled = true; });
  try {
    await flush();
    assert.deepEqual(seen, ['failed.json']);
    assert.ok(originalSignal && !originalSignal.aborted);
    t.mock.timers.tick(5_000);
    await flush();
    assert.equal(settled, true, 'Capture must settle before its writer gate opens');
    assert.equal(originalSignal.aborted, true);
    await retainDiagnosticEvidence(desktop, 'lifecycle.json', () => ({ observed: true }));
    assert.deepEqual(seen, ['failed.json', 'lifecycle.json']);
  } finally {
    gate.resolve();
    await primary;
  }
});

test('real atomic evidence writer refuses a late rename even after clock rollback', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'TEST-native-evidence-'));
  try {
    const filename = path.join(directory, 'failed.json');
    await writeFile(filename, '{"original":true}\n');
    const sample = await open(filename, 'r');
    const prototype: Pick<FileHandle, 'writeFile'> = Object.getPrototypeOf(sample);
    await sample.close();
    const original = prototype.writeFile;
    const entered = Promise.withResolvers<void>();
    const gate = Promise.withResolvers<void>();
    let writer: Promise<void> | undefined;
    let settled = false;
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
    t.mock.method(prototype, 'writeFile', async function (this: FileHandle, ...args: unknown[]) {
      entered.resolve();
      await gate.promise;
      return Reflect.apply(original, this, args);
    });
    const capture = retainDiagnosticEvidence(
      {
        evidence: (name, value, deadline, signal, elapsedDeadline) => {
          writer = publishNativeEvidence(
            directory, name, () => JSON.stringify(value), deadline, signal, elapsedDeadline
          );
          return writer;
        },
      },
      'failed.json',
      () => ({ passed: false })
    );
    void capture.then(() => { settled = true; });
    try {
      await Promise.race([
        entered.promise,
        capture.then(() => assert.fail('Capture settled before the atomic write started')),
      ]);
      t.mock.timers.tick(5_000);
      await flush();
      assert.equal(settled, true, 'Capture must settle while the real write is still blocked');
      t.mock.timers.setTime(1000);
      gate.resolve();
      assert(writer);
      await assert.rejects(writer, /publication deadline exceeded/);
      assert.equal(await readFile(filename, 'utf8'), '{"original":true}\n');
      assert.deepEqual(await readdir(directory), ['failed.json']);
    } finally {
      gate.resolve();
      await capture;
      await writer?.catch(() => undefined);
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('strict writer still publishes complete JSON and reports serialization failure', async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'TEST-native-evidence-'));
  try {
    await publishNativeEvidence(directory, 'passed.json', () => '{"passed":true}\n');
    assert.equal(await readFile(path.join(directory, 'passed.json'), 'utf8'), '{"passed":true}\n');
    const original = new Error('TEST serialization failure');
    await assert.rejects(
      publishNativeEvidence(directory, 'passed.json', () => { throw original; }),
      (error) => error === original
    );
    assert.deepEqual(await readdir(directory), ['passed.json']);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('a late observation cannot publish after a wall-clock rollback before its timer callback', async (t) => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
  let elapsed = 0;
  t.mock.method(performance, 'now', () => elapsed);
  let writes = 0;
  await retainDiagnosticEvidence({ evidence: async () => { writes++; } }, 'failed.json', () => {
    elapsed = 5000;
    t.mock.timers.setTime(1000);
    return { passed: false };
  });
  assert.equal(writes, 0);
});

test('the strict writer rejects an elapsed monotonic deadline independently of the wall clock', async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'TEST-native-evidence-'));
  try {
    t.mock.method(performance, 'now', () => 5000);
    await assert.rejects(
      publishNativeEvidence(directory, 'failed.json', () => '{}', Date.now() + 5000, undefined, 5000),
      /publication deadline exceeded/
    );
    assert.deepEqual(await readdir(directory), []);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
