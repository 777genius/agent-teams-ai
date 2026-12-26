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
  t.mock.timers.tick(5_000);
  await capture;
  t.mock.timers.setTime(1000);
  gate.resolve({ passed: false });
  await flush();
  assert.equal(writes, 0);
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
  try {
    await flush();
    assert.deepEqual(seen, ['failed.json']);
    assert.ok(originalSignal && !originalSignal.aborted);
    t.mock.timers.tick(5_000);
    await primary;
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
  const filename = path.join(directory, 'failed.json');
  await writeFile(filename, '{"original":true}\n');
  const sample = await open(filename, 'r');
  const prototype: Pick<FileHandle, 'writeFile'> = Object.getPrototypeOf(sample);
  await sample.close();
  const original = prototype.writeFile;
  const entered = Promise.withResolvers<void>();
  const gate = Promise.withResolvers<void>();
  const settled = Promise.withResolvers<unknown>();
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
  t.mock.method(prototype, 'writeFile', async function (this: FileHandle, ...args: unknown[]) {
    entered.resolve();
    await gate.promise;
    return Reflect.apply(original, this, args);
  });
  const capture = retainDiagnosticEvidence(
    {
      evidence: async (name, value, deadline, signal, elapsedDeadline) => {
        try {
          await publishNativeEvidence(
            directory, name, () => JSON.stringify(value), deadline, signal, elapsedDeadline
          );
          settled.resolve(null);
        } catch (error) {
          settled.resolve(error);
          throw error;
        }
      },
    },
    'failed.json',
    () => ({ passed: false })
  );
  try {
    await entered.promise;
    t.mock.timers.tick(5_000);
    await capture;
    t.mock.timers.setTime(1000);
    gate.resolve();
    const error = await settled.promise;
    assert(error instanceof Error);
    assert.match(error.message, /publication deadline exceeded/);
    assert.equal(await readFile(filename, 'utf8'), '{"original":true}\n');
    assert.deepEqual(await readdir(directory), ['failed.json']);
  } finally {
    gate.resolve();
    await capture;
    await settled.promise;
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
