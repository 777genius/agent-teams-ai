import assert from 'node:assert/strict';
import type { StatOptions } from 'node:fs';
import fsPromises, {
  appendFile,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readdir,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setImmediate as flush } from 'node:timers/promises';

import { createHostPreparationTail } from '../../scripts/e2e/gettok-native/preparationDiagnostics.mts';
import {
  captureOriginalHostProbeDiagnostics,
  observeOriginalHostProbeDiagnostics,
} from '../../scripts/e2e/gettok-native/runtimeDiagnostic.mts';
import {
  createDesktopFixture,
  createNativeFixtureRoot,
  type DesktopFixture,
} from '../../scripts/e2e/gettok-native/support.mts';

const timing = {
  ordinal: 1,
  stage: 'account',
  edge: 'enter',
  atMs: 100,
  elapsedMs: 80,
  authorityCount: 2,
  authorityTotalMs: 20,
  authorityMaxMs: 12,
};
const hostPid = 512345;
const preparationRow = (value: Record<string, unknown> = timing, pid: unknown = hostPid) => ({
  v: 1,
  process: 'main',
  level: 'diagnostic',
  namespace: 'Host:Preparation',
  message: 'Host preparation timing ' + JSON.stringify({ ...value, hostPid: pid }),
});
const line = (row: unknown) => JSON.stringify(row) + '\n';
const probeRow = (elapsedMs: number) => ({
  v: 1,
  process: 'main',
  level: 'diagnostic',
  namespace: 'Host:OpenCodeProbe',
  message:
    'OpenCode probe phase ' +
    JSON.stringify({
      profileHash: 'a'.repeat(64),
      commandHash: 'b'.repeat(64),
      probeDigest: 'c'.repeat(64),
      hostPid,
      phase: 'identity-request-start',
      sequence: 1,
      elapsedMs,
    }),
});

test('preparation projection reuses the strict Main decoder and never retains private fields', () => {
  const tail = createHostPreparationTail();
  const privateValue = 'TEST_PRIVATE_PREPARATION_PATH_KEY_ERROR';
  for (const fields of [
    { secret: privateValue },
    { path: privateValue },
    { profileHash: 'd'.repeat(64) },
    { stage: privateValue },
    { edge: privateValue },
    { ordinal: 0 },
    { ordinal: 33 },
    { elapsedMs: 101 },
    { authorityTotalMs: 81 },
    { authorityMaxMs: 21 },
    { authorityCount: 0 },
    { atMs: 86_400_001 },
    { atMs: '100' },
  ])
    tail.accept(preparationRow({ ...timing, ...fields }));
  for (const pid of [null, 1, -1, 2.5, Number.MAX_SAFE_INTEGER + 1, privateValue])
    tail.accept(preparationRow(timing, pid));
  tail.accept({
    ...preparationRow(),
    message: 'Host preparation timing ' + JSON.stringify(timing),
  });
  for (const outer of [
    { v: 2 },
    { process: 'renderer' },
    { level: 'error' },
    { namespace: 'Host:Other' },
    { message: 'Host preparation timing {' },
    { message: 'Host preparation timing []' },
    { message: 'Host preparation timing ' + privateValue.repeat(20) },
  ])
    tail.accept({ ...preparationRow(), ...outer });
  tail.accept(preparationRow({ stage: 'truncated', reason: privateValue }));
  tail.accept(preparationRow({ stage: 'truncated', reason: 'clock', path: privateValue }));
  assert.deepEqual(tail.snapshot(), { events: [], truncated: false });
  tail.accept({ ...preparationRow(), timestamp: privateValue, context: { secret: privateValue } });
  assert.deepEqual(tail.snapshot(), {
    events: [{ ...timing, processOrdinal: 1 }],
    truncated: false,
  });
  const snapshot = tail.snapshot();
  tail.accept(preparationRow({ stage: 'truncated', reason: 'capacity' }));
  assert.equal(snapshot.events.length, 1, 'Published snapshots do not acquire later events');
  assert.deepEqual(tail.snapshot().events[1], {
    stage: 'truncated',
    reason: 'capacity',
    processOrdinal: 1,
  });
  assert.equal(tail.snapshot().truncated, true);
  const encoded = JSON.stringify(tail.snapshot());
  for (const forbidden of [privateValue, 'hostPid', String(hostPid), 'Hash', 'timestamp'])
    assert(!encoded.includes(forbidden));
});

test('clearing accepted preparation rows preserves evidence loss', () => {
  const tail = createHostPreparationTail();
  tail.clear();
  assert.deepEqual(tail.snapshot(), { events: [], truncated: false });
  tail.accept(preparationRow());
  const previous = tail.snapshot();
  tail.clear();
  assert.deepEqual(tail.snapshot(), { events: [], truncated: true });
  assert.equal(previous.events.length, 1);
  tail.clear();
  assert.deepEqual(tail.snapshot(), { events: [], truncated: true });
});

test('preparation process ordinals admit only eight validated Host processes', () => {
  const tail = createHostPreparationTail();
  for (let i = 0; i < 20; i++)
    tail.accept(preparationRow({ ...timing, secret: 'TEST' }, hostPid + i));
  for (let i = 0; i < 9; i++) tail.accept(preparationRow(timing, hostPid + i));
  tail.accept(preparationRow({ ...timing, edge: 'return' }, hostPid));
  assert.deepEqual(
    tail.snapshot().events.map((event) => event.processOrdinal),
    [1, 2, 3, 4, 5, 6, 7, 8, 1]
  );
  assert.equal(tail.snapshot().truncated, true);
});

test(
  'one fixed-log observation retains independent preparation256 and probe64 tails',
  {
    skip: process.platform !== 'linux',
  },
  async () => {
    const root = await createNativeFixtureRoot(os.tmpdir());
    const data = path.join(root, 'data'),
      logs = path.join(root, 'user-data', 'logs');
    try {
      await mkdir(data, { mode: 0o700 });
      await mkdir(logs, { recursive: true, mode: 0o700 });
      const rows = Array.from({ length: 310 }, (_, i) =>
        line(
          preparationRow(
            {
              ...timing,
              ordinal: (i % 32) + 1,
              atMs: i + 1000,
              elapsedMs: i + 1000,
            },
            hostPid + (i % 2)
          )
        )
      );
      await writeFile(path.join(logs, 'app-errors.1.ndjson'), rows.slice(0, 10).join(''));
      await writeFile(
        path.join(logs, 'app-errors.ndjson'),
        Array.from({ length: 70 }, (_, i) => line(probeRow(i))).join('') +
          rows.slice(10).join('') +
          JSON.stringify(preparationRow())
      );
      const observed = await observeOriginalHostProbeDiagnostics(data);
      assert.equal(observed.code, 'observed');
      assert.deepEqual(
        observed.files.map((file) => file.state),
        ['read', 'read']
      );
      assert.equal(observed.events.length, 64);
      assert.equal(observed.events[0]!.elapsedMs, 6);
      assert.equal(observed.events.at(-1)!.elapsedMs, 69);
      assert.equal(observed.eventsTruncated, true);
      assert.equal(observed.preparation.events.length, 256);
      assert.equal(observed.preparation.events[0]!.stage, 'account');
      assert.deepEqual(observed.preparation.events[0], {
        ...timing,
        ordinal: 23,
        atMs: 1054,
        elapsedMs: 1054,
        processOrdinal: 1,
      });
      assert.deepEqual(observed.preparation.events.at(-1), {
        ...timing,
        ordinal: 22,
        atMs: 1309,
        elapsedMs: 1309,
        processOrdinal: 2,
      });
      assert.equal(observed.preparation.truncated, true);
      assert.equal(observed.sourceTruncated, true);
      const encoded = JSON.stringify(observed);
      assert(Buffer.byteLength(encoded) <= 192 * 1024);
      for (const forbidden of [
        root,
        'hostPid',
        String(hostPid),
        'profileHash',
        'commandHash',
        'probeDigest',
      ])
        assert(!encoded.includes(forbidden));
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
);

for (const rotation of ['none', 'between files', 'after a missing rotated file', 'growth after read'] as const) {
  test(
    `fixed-log observation reports cross-scan changes: ${rotation}`,
    {
      skip: process.platform !== 'linux',
    },
    async (t) => {
      const root = await createNativeFixtureRoot(os.tmpdir());
      const data = path.join(root, 'data'),
        logs = path.join(root, 'user-data', 'logs');
      const rotated = path.join(logs, 'app-errors.1.ndjson'),
        current = path.join(logs, 'app-errors.ndjson');
      const missingRotated = rotation === 'after a missing rotated file';
      const growthAfterRead = rotation === 'growth after read';
      const retainedHandles = new Set<FileHandle>();
      const markerHandles = new WeakSet<FileHandle>();
      let reads = 0,
        rotatedOnce = false;
      try {
        await mkdir(data, { mode: 0o700 });
        await mkdir(logs, { recursive: true, mode: 0o700 });
        if (!missingRotated)
          await writeFile(rotated, line(preparationRow({ ...timing, atMs: 100 })));
        await writeFile(current, line(preparationRow({ ...timing, atMs: 200 })));
        const rotateAfter = (await lstat(missingRotated || growthAfterRead ? current : rotated)).ino;
        const ownerMarker = await lstat(path.join(root, '.gettok-native-e2e-owner'));
        const sample = await open(current, 'r');
        const prototype: Pick<FileHandle, 'stat' | 'read'> = Object.getPrototypeOf(sample);
        await sample.close();
        const { stat, read } = prototype;
        t.mock.method(prototype, 'stat', async function (this: FileHandle, options?: StatOptions) {
          const value = await stat.call(this, options);
          if (value.dev === ownerMarker.dev && value.ino === ownerMarker.ino)
            markerHandles.add(this);
          if (rotation !== 'none' && value.ino === rotateAfter && !retainedHandles.has(this)) {
            retainedHandles.add(this);
            const close = this.close;
            t.mock.method(this, 'close', async () => {
              await close.call(this);
              // Change only after this file's last verification and parsing have completed.
              if (growthAfterRead) {
                await appendFile(current, line(preparationRow({ ...timing, atMs: 300 })));
              } else {
                await rename(current, rotated);
                await writeFile(current, line(preparationRow({ ...timing, atMs: 300 })));
              }
              rotatedOnce = true;
            });
          }
          return value;
        });
        t.mock.method(prototype, 'read', async function (this: FileHandle, ...args: unknown[]) {
          // The bounded owner-marker verifier also uses FileHandle.read now.
          // Count every non-marker read to retain the original no-rescan assertion.
          if (!markerHandles.has(this)) reads++;
          return Reflect.apply(read, this, args);
        });
        const result = await observeOriginalHostProbeDiagnostics(data);
        assert.equal(result.code, 'observed');
        assert.equal(result.sourceTruncated, rotation !== 'none');
        assert.equal(rotatedOnce, rotation !== 'none');
        assert.deepEqual(
          result.preparation.events.map((event) => ('atMs' in event ? event.atMs : null)),
          missingRotated ? [200] : rotation === 'none' || growthAfterRead ? [100, 200] : [100, 300]
        );
        assert.equal(reads, missingRotated ? 1 : 2, 'Rotation does not retry or add a scanner');
        assert([...retainedHandles].every((handle) => handle.fd === -1));
        const encoded = JSON.stringify(result);
        for (const forbidden of [root, 'dev', 'ino', 'hostPid', String(hostPid)])
          assert(!encoded.includes(forbidden));
      } finally {
        t.mock.restoreAll();
        await rm(root, { recursive: true, force: true });
      }
    }
  );
}

test(
  'preparation evidence cannot cross an unowned root or aliased fixed-log path',
  {
    skip: process.platform !== 'linux',
  },
  async () => {
    const root = await createNativeFixtureRoot(os.tmpdir());
    const data = path.join(root, 'data'),
      logs = path.join(root, 'user-data', 'logs');
    try {
      await mkdir(data, { mode: 0o700 });
      await mkdir(logs, { recursive: true, mode: 0o700 });
      const elsewhere = path.join(root, 'TEST-unselected.ndjson');
      await writeFile(elsewhere, line(preparationRow()));
      await symlink(elsewhere, path.join(logs, 'app-errors.ndjson'));
      const aliased = await observeOriginalHostProbeDiagnostics(data);
      assert.equal(aliased.files[1]!.state, 'refused');
      assert.deepEqual(aliased.preparation.events, []);
      await rm(path.join(root, '.gettok-native-e2e-owner'));
      const unowned = await observeOriginalHostProbeDiagnostics(data);
      assert.equal(unowned.code, 'owner_unverified');
      assert.deepEqual(unowned.files, []);
      assert.deepEqual(unowned.preparation.events, []);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
);

for (const late of [false, true]) {
  test(`final fixture-root rejection retains the original deadline classification: late=${late}`, {
    skip: process.platform !== 'linux',
  }, async (t) => {
    const root = await createNativeFixtureRoot(os.tmpdir());
    const data = path.join(root, 'data'), logs = path.join(root, 'user-data', 'logs');
    let reads = 0, now = 1000;
    try {
      await mkdir(data, { mode: 0o700 });
      await mkdir(logs, { recursive: true, mode: 0o700 });
      for (const name of ['app-errors.1.ndjson', 'app-errors.ndjson'])
        await writeFile(path.join(logs, name), line(preparationRow()) + line(probeRow(1)));
      const realpath = fsPromises.realpath;
      t.mock.method(Date, 'now', () => now);
      t.mock.method(fsPromises, 'realpath', async (...args: Parameters<typeof realpath>) => {
        if (args[0] === data && ++reads === 4) {
          if (late) now = 6000;
          throw Object.assign(new Error('TEST-private-root-error'), { code: 'EIO' });
        }
        return Reflect.apply(realpath, fsPromises, args);
      });
      syncBuiltinESMExports();
      const result = await observeOriginalHostProbeDiagnostics(data, 6000);
      assert.equal(reads, 4, 'The refusal is at the final fixture-root check');
      assert.equal(result.code, late ? 'observation_deadline' : 'operation_failed');
      assert.deepEqual(result.events, []);
      assert.equal(result.eventsTruncated, true);
      assert.deepEqual(result.preparation, { events: [], truncated: true });
      assert(!JSON.stringify(result).includes('TEST-private-root-error'));
    } finally {
      t.mock.restoreAll();
      syncBuiltinESMExports();
      await rm(root, { recursive: true, force: true });
    }
  });
}

for (const phase of ['after-first-readiness', 'after-failure'] as const) {
  for (const delayed of ['read', 'write']) {
    test(`${phase} capture bounds a delayed ${delayed} and starts no late write`, async (t) => {
      t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
      const gate = Promise.withResolvers<void>();
      const writes: { name: string; value: unknown }[] = [];
      let settled = false;
      const desktop = {
        dirs: { data: '/TEST-owned/data' },
        evidence: async (name: string, value: unknown, deadline?: number) => {
          assert.equal(deadline, 6000, 'Publication shares the original observation deadline');
          writes.push({ name, value });
          if (delayed === 'write') await gate.promise;
        },
      } as Parameters<typeof captureOriginalHostProbeDiagnostics>[0];
      const pending = captureOriginalHostProbeDiagnostics(
        desktop,
        phase,
        async (data, deadline) => {
          assert.equal(data, desktop.dirs.data);
          assert.equal(deadline, 6000);
          if (delayed === 'read') await gate.promise;
          return {
            diagnosticOnly: true,
            correlation: 'file-order-only',
            code: 'unknown',
            files: [],
            events: [],
            eventsTruncated: false,
            sourceTruncated: false,
            preparation: { events: [], truncated: false },
          };
        }
      ).then(() => {
        settled = true;
      });
      try {
        await flush();
        t.mock.timers.tick(4999);
        await flush();
        assert.equal(settled, false);
        t.mock.timers.tick(1);
        await flush();
        assert.equal(settled, true);
        assert.equal(writes.length, delayed === 'read' ? 0 : 1);
        if (delayed === 'write') {
          assert.equal(writes[0]!.name, `runtime-host-probe-${phase}.json`);
          assert.equal(
            (writes[0]!.value as { phase: string }).phase,
            phase === 'after-failure' ? 'before-desktop-stop' : phase
          );
        }
        gate.resolve();
        await flush();
        assert.equal(writes.length, delayed === 'read' ? 0 : 1);
      } finally {
        gate.resolve();
        await pending;
      }
    });
  }
}

for (const fault of ['read', 'write']) {
  test(`Host ${fault} diagnostic failure preserves the original owner failure`, async () => {
    const original = new Error('TEST-original-owner-failure');
    const desktop: Parameters<typeof captureOriginalHostProbeDiagnostics>[0] = {
      dirs: { data: '/TEST-owned/data' } as DesktopFixture['dirs'],
      evidence: async () => {
        throw new Error('TEST-diagnostic-write');
      },
    };
    await assert.rejects(
      async () => {
        try {
          throw original;
        } finally {
          await captureOriginalHostProbeDiagnostics(desktop, 'after-failure', async () => {
            if (fault === 'read') throw new Error('TEST-diagnostic-read');
            return {
              diagnosticOnly: true,
              correlation: 'file-order-only',
              code: 'unknown',
              files: [],
              events: [],
              eventsTruncated: false,
              sourceTruncated: false,
              preparation: { events: [], truncated: false },
            };
          });
        }
      },
      (error) => error === original
    );
  });
}

for (const delayed of [
  'on time',
  'log read',
  'current read',
  'owner marker read',
  'open stat',
  'retained stat',
  'read rejection',
]) {
  test(
    `Host fixed-log capture stops follow-up I/O after expiry: ${delayed}`,
    {
      skip: process.platform !== 'linux',
    },
    async (t) => {
      const root = await createNativeFixtureRoot(os.tmpdir());
      const data = path.join(root, 'data'),
        logs = path.join(root, 'user-data', 'logs');
      const rotated = path.join(logs, 'app-errors.1.ndjson'),
        current = path.join(logs, 'app-errors.ndjson');
      const marker = path.join(root, '.gettok-native-e2e-owner');
      const gate = Promise.withResolvers<void>(),
        entered = Promise.withResolvers<void>();
      const events: string[] = [],
        writes: string[] = [];
      let blocked: FileHandle | undefined,
        blockedAt = 0,
        settled = false;
      let observation: ReturnType<typeof observeOriginalHostProbeDiagnostics> | undefined;
      let capture: Promise<void> | undefined;
      try {
        await mkdir(data, { mode: 0o700 });
        await mkdir(logs, { recursive: true, mode: 0o700 });
        for (const filename of [rotated, current])
          await writeFile(filename, line(preparationRow()));
        const identities = new Map<number, string>();
        for (const [filename, label] of [
          [marker, 'owner'],
          [rotated, 'rotated'],
          [current, 'current'],
        ])
          identities.set((await lstat(filename!)).ino, label!);
        const sample = await open(rotated, 'r');
        const prototype: Pick<FileHandle, 'stat' | 'read'> = Object.getPrototypeOf(sample);
        await sample.close();
        const { stat, read } = prototype;
        const handles = new Map<FileHandle, string>();
        let rotatedStats = 0;
        const block = async (handle: FileHandle) => {
          blocked = handle;
          blockedAt = events.length;
          entered.resolve();
          await gate.promise;
        };
        t.mock.method(prototype, 'stat', async function (this: FileHandle, options?: StatOptions) {
          const result = await stat.call(this, options);
          const label = typeof result.ino === 'number' ? identities.get(result.ino) : undefined;
          if (label) {
            handles.set(this, label);
            events.push(`stat:${label}`);
            if (label === 'rotated') {
              rotatedStats++;
              if (
                !blocked &&
                ((delayed === 'open stat' && rotatedStats === 1) ||
                  (delayed === 'retained stat' && rotatedStats === 2))
              )
                await block(this);
            }
          }
          return result;
        });
        t.mock.method(prototype, 'read', async function (this: FileHandle, ...args: unknown[]) {
          const label = handles.get(this);
          events.push(`read:${label}`);
          const result = await Reflect.apply(read, this, args);
          if (
            !blocked &&
            ((label === 'rotated' && ['on time', 'log read', 'read rejection'].includes(delayed)) ||
              (label === 'current' && delayed === 'current read') ||
              (label === 'owner' && delayed === 'owner marker read'))
          ) {
            await block(this);
            if (delayed === 'read rejection') throw new Error('TEST-private-delayed-read');
          }
          return result;
        });
        const pathStat = fsPromises.lstat;
        t.mock.method(fsPromises, 'lstat', (...args: Parameters<typeof pathStat>) => {
          events.push(`lstat:${String(args[0])}`);
          return Reflect.apply(pathStat, fsPromises, args);
        });
        syncBuiltinESMExports();
        t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000 });
        capture = captureOriginalHostProbeDiagnostics(
          {
            dirs: { data } as DesktopFixture['dirs'],
            evidence: async (name) => {
              writes.push(name);
            },
          },
          'after-failure',
          (ownedData, deadline, signal, elapsedDeadline) => {
            observation = observeOriginalHostProbeDiagnostics(ownedData, deadline, signal, elapsedDeadline);
            return observation;
          }
        ).then(() => {
          settled = true;
        });
        await Promise.race([
          entered.promise,
          capture.then(() => assert.fail('Capture settled before the delayed fixed-log operation')),
        ]);
        t.mock.timers.tick(delayed === 'on time' ? 4999 : 5000);
        await flush();
        assert.equal(settled, delayed !== 'on time');
        if (delayed !== 'on time') t.mock.timers.setTime(1000);
        gate.resolve();
        const result = await observation!;
        await capture;
        assert.equal(
          blocked?.fd,
          -1,
          'Every acquired handle closes even after the capture deadline'
        );
        if (delayed === 'on time') {
          assert.equal(result.code, 'observed');
          assert.equal(result.preparation.events.length, 2);
          assert.deepEqual(writes, ['runtime-host-probe-after-failure.json']);
        } else {
          assert.deepEqual(
            events.slice(blockedAt),
            [],
            'Expiry permits unconditional cleanup only, not another stat/read/owner-marker read'
          );
          assert.equal(result.code, 'observation_deadline');
          assert.deepEqual(result.events, []);
          assert.deepEqual(result.preparation.events, []);
          assert.deepEqual(writes, []);
        }
      } finally {
        gate.resolve();
        try {
          await Promise.allSettled([observation, capture]);
        } finally {
          t.mock.restoreAll();
          syncBuiltinESMExports();
          await rm(root, { recursive: true, force: true });
        }
      }
    }
  );
}

for (const constructionFails of [false, true]) {
  test(`disposable Desktop fixture owns cleanup and enables diagnostics: construction fails=${constructionFails}`, async () => {
    const parent = await mkdtemp(path.join(os.tmpdir(), 'gettok-preparation-fixture-parent-'));
    const previousParent = process.env.GETTOK_NATIVE_E2E_TMP;
    const original = new Error('TEST-fixture-construction-failure');
    try {
      process.env.GETTOK_NATIVE_E2E_TMP = parent;
      const creation = createDesktopFixture({
        get password() {
          if (constructionFails) throw original;
          return 'TEST-synthetic-password';
        },
        origin: 'http://127.0.0.1:18421',
        email: 'TEST@example.test',
        userId: '1',
        modelId: 'TEST-model',
        groupId: '2',
        profiles: [{ groupId: '2', groupName: 'Standard' }],
        subscriptionId: '3',
        meteredCost: true,
        denialWitness: '/TEST-unused-denial-witness',
      });
      if (constructionFails) {
        await assert.rejects(creation, (error) => error === original);
        assert.equal((await readdir(parent)).length, 1, 'Construction allocated a partial fixture');
      } else {
        const desktop = await creation;
        assert.equal(desktop.env.LEGACY_DESKTOP_STARTUP_DIAGNOSTICS, '1');
      }
    } finally {
      if (previousParent === undefined) delete process.env.GETTOK_NATIVE_E2E_TMP;
      else process.env.GETTOK_NATIVE_E2E_TMP = previousParent;
      await rm(parent, { recursive: true, force: true });
    }
    await assert.rejects(lstat(parent), { code: 'ENOENT' });
  });
}
