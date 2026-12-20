import assert from 'node:assert/strict';
import type { ChildProcess } from 'node:child_process';
import { test } from 'node:test';
import { DefaultProcessLedger, type ProcessIdentity } from './packaged-default-processes.ts';

const root = { pid: 42, parent: 1, birth: '2026-09-10T01:00:00.0000000Z' };
const child = { pid: 43, parent: 42, birth: '2026-09-10T01:00:01.0000000Z' };
const other = { pid: 44, parent: 1, birth: '2026-09-10T01:00:02.0000000Z' };

test('idle observation retains only the exact live packaged Host and reports its worker', async () => {
  const app = { ...root, executable: '/TEST/app' };
  const host = { ...child, executable: '/TEST/host/node' };
  const worker = { ...other, parent: host.pid, executable: '/TEST/claude' };
  const ledger = new DefaultProcessLedger(() => [app, host, worker]);
  ledger.roots.push(app);
  assert.deepEqual(await ledger.runtimeQuiet(app.executable, host), [worker]);
  assert.deepEqual(await ledger.runtimeQuiet(app.executable), [host, worker]);
  await assert.rejects(ledger.stop({ requireQuiet: true }), /did not settle naturally/);
});

for (const change of ['birth', 'parent', 'executable', 'missing'] as const) {
  test('idle observation refuses a changed original packaged Host ' + change, async () => {
    const app = { ...root, executable: '/TEST/app' };
    const host = { ...child, executable: '/TEST/host/node' };
    const changed = { ...host, ...(change === 'birth' ? { birth: other.birth } : {}),
      ...(change === 'parent' ? { parent: other.pid } : {}),
      ...(change === 'executable' ? { executable: '/TEST/replacement' } : {}) };
    const ledger = new DefaultProcessLedger(() => change === 'missing' ? [app] : [app, changed]);
    ledger.roots.push(app);
    await assert.rejects(ledger.runtimeQuiet(app.executable, host), /original packaged Host/);
  });
}

function fixture() {
  let rows: ProcessIdentity[] = [root, other];
  const signals: number[] = [];
  const ledger = new DefaultProcessLedger(
    (required = []) => {
      if (required.includes(child.pid)) throw new Error('missing birth');
      return rows;
    },
    (pid) => {
      signals.push(pid);
      rows = rows.filter((row) => row.pid !== pid);
      return true;
    }
  );
  ledger.roots.push(root, other);
  for (const identity of [root, child, other]) {
    ledger.observed.set(`${identity.pid}:${identity.birth}`, identity);
  }
  return { ledger, signals };
}

test('failed census still cleans verified roots and never signals the uncertain child', async () => {
  const { ledger, signals } = fixture();
  await assert.rejects(ledger.stop(), /Process inventory failed: Error: missing birth/);
  assert.deepEqual(signals, [root.pid, other.pid]);
});

test('qualification does not fall back to permissive census or signal processes', async () => {
  const { ledger, signals } = fixture();
  await assert.rejects(ledger.stop({ requireQuiet: true }), /missing birth/);
  assert.deepEqual(signals, []);
});

test('a PID reused between sampling and signaling does not prevent cleanup of another root', async () => {
  let rows: ProcessIdentity[] = [root, other];
  const signals: number[] = [];
  const ledger = new DefaultProcessLedger(
    (required = []) => {
      if (required.length === 1 && required[0] === root.pid) {
        rows = rows.map((row) => (row.pid === root.pid ? { ...row, birth: child.birth } : row));
      }
      return rows;
    },
    (pid) => {
      signals.push(pid);
      rows = rows.filter((row) => row.pid !== pid);
      return true;
    }
  );
  ledger.roots.push(root, other);
  for (const identity of [root, other]) {
    ledger.observed.set(`${identity.pid}:${identity.birth}`, identity);
  }
  await assert.rejects(ledger.stop(), /PID reused/);
  assert.deepEqual(signals, [other.pid]);
});

for (const lateRead of ['fallback', 'signal'] as const) {
  test(
    'failure cleanup stops after a late ' + lateRead + ' census and retains the first error',
    async (t) => {
      let now = 0;
      t.mock.method(Date, 'now', () => now);
      const inventoryError = new Error('missing captured birth');
      const reads: number[][] = [];
      const signals: number[] = [];
      const ledger = new DefaultProcessLedger(
        (required = []) => {
          reads.push([...required]);
          if (required.includes(child.pid)) throw inventoryError;
          if (
            (lateRead === 'fallback' && required.length === 0) ||
            (lateRead === 'signal' && required.length === 1)
          ) {
            now += 30_000;
            if (lateRead === 'signal') throw new Error('later census failure');
          }
          return [root, other];
        },
        (pid) => {
          signals.push(pid);
          return true;
        }
      );
      ledger.roots.push(root, other);
      for (const identity of [root, child, other]) {
        ledger.observed.set(String(identity.pid) + ':' + identity.birth, identity);
      }
      await assert.rejects(ledger.stop(), (error) => error === inventoryError);
      assert.deepEqual(signals, []);
      assert.deepEqual(
        reads,
        lateRead === 'fallback'
          ? [[root.pid, child.pid, other.pid], []]
          : [[root.pid, child.pid, other.pid], [], [root.pid]]
      );
    }
  );
}

test('failure cleanup shares its deadline across progress and does not signal after a late read', async (t) => {
  let now = 0;
  t.mock.method(Date, 'now', () => now);
  const inventoryError = new Error('missing captured birth');
  const last = { ...other, pid: 45 };
  let rows: ProcessIdentity[] = [root, other, last];
  const reads: number[][] = [];
  const signals: number[] = [];
  const ledger = new DefaultProcessLedger(
    (required = []) => {
      reads.push([...required]);
      if (required.includes(child.pid)) throw inventoryError;
      if (required.length === 1) now += 6000;
      return rows;
    },
    (pid) => {
      signals.push(pid);
      rows = rows.filter((row) => row.pid !== pid);
      return true;
    }
  );
  ledger.roots.push(root, other, last);
  for (const identity of [root, child, other, last]) {
    ledger.observed.set(String(identity.pid) + ':' + identity.birth, identity);
  }
  await assert.rejects(ledger.stop(), (error) => error === inventoryError);
  assert.deepEqual(signals, [root.pid]);
  assert.deepEqual(reads, [
    [root.pid, child.pid, other.pid, last.pid],
    [],
    [root.pid],
    [other.pid],
  ]);
});

test('healthy cleanup does not activate the failure deadline', async (t) => {
  let clockReads = 0;
  t.mock.method(Date, 'now', () => {
    clockReads++;
    return 0;
  });
  let rows: ProcessIdentity[] = [root];
  const signals: number[] = [];
  const ledger = new DefaultProcessLedger(
    () => rows,
    (pid) => {
      signals.push(pid);
      rows = rows.filter((row) => row.pid !== pid);
      return true;
    }
  );
  ledger.roots.push(root);
  ledger.observed.set(String(root.pid) + ':' + root.birth, root);
  const result = await ledger.stop();
  assert.deepEqual(result.remaining, []);
  assert.deepEqual(signals, [root.pid]);
  assert.equal(clockReads, 0);
});

function naturalQuitFixture() {
  let rows: ProcessIdentity[] = [root, child, other];
  let beforeRead = () => {};
  const signals: { pid: number; signal: NodeJS.Signals }[] = [];
  const handle = {
    pid: root.pid,
    exitCode: null as number | null,
    signalCode: null as NodeJS.Signals | null,
  };
  const ledger = new DefaultProcessLedger(
    () => {
      beforeRead();
      return rows;
    },
    (pid, signal) => {
      signals.push({ pid, signal });
      return true;
    }
  );
  ledger.roots.push(root);
  ledger.observed.set(`${root.pid}:${root.birth}`, root);
  return {
    ledger,
    signals,
    handle,
    ownedChild: handle as ChildProcess,
    rows: (value: ProcessIdentity[]) => {
      rows = value;
    },
    onRead: (read: () => void) => {
      beforeRead = read;
    },
  };
}

for (const acknowledgement of ['acknowledged', 'target-closed-before-reply']) {
  test('native quit observes descendant retirement after ' + acknowledgement, async () => {
    const f = naturalQuitFixture();
    const events: string[] = [];
    let afterRequest = 0;
    const result = await f.ledger.quitNaturally(f.ownedChild, async () => {
      events.push('native-close');
      f.handle.exitCode = 0;
      f.rows([child, other]);
      f.onRead(() => {
        afterRequest++;
        events.push('observe-' + afterRequest);
        if (afterRequest > 1) f.rows([other]);
      });
      return acknowledgement;
    });
    assert.equal(events[0], 'native-close');
    assert(afterRequest >= 3, 'natural exit needs observation and an independent quiet census');
    assert.equal(result.request, acknowledgement);
    assert.equal(result.exitCode, 0);
    assert.equal(result.signal, null);
    assert.deepEqual(result.remaining, []);
    assert.deepEqual(result.observed.map((entry) => entry.pid).sort(), [root.pid, child.pid]);
    assert.deepEqual(f.signals, [], 'qualification must not send any termination signal');
  });
}

test('a native close rejection stays a failure and does not force cleanup', async () => {
  const f = naturalQuitFixture();
  const failure = new Error('TEST native close refused');
  await assert.rejects(
    f.ledger.quitNaturally(f.ownedChild, async () => {
      throw failure;
    }),
    (error) => error === failure
  );
  assert.deepEqual(f.signals, []);
  assert.equal(f.handle.exitCode, null);
});

test('native quit refuses a replaced original root before requesting close', async () => {
  const f = naturalQuitFixture();
  f.rows([{ ...root, birth: child.birth }, other]);
  let requested = false;
  await assert.rejects(
    f.ledger.quitNaturally(f.ownedChild, async () => {
      requested = true;
    }),
    /original live owned app root/
  );
  assert.equal(requested, false);
  assert.deepEqual(f.signals, []);
});

test('a lingering descendant cannot qualify through a late quiet census', async (t) => {
  const f = naturalQuitFixture();
  let now = 0;
  t.mock.method(Date, 'now', () => now);
  await assert.rejects(
    f.ledger.quitNaturally(
      f.ownedChild,
      async () => {
        f.handle.exitCode = 0;
        f.rows([child, other]);
        f.onRead(() => {
          now = 1001;
        });
      },
      1000
    ),
    /quit census exceeded its deadline/
  );
  assert.deepEqual(f.signals, []);
});

test('a missed natural quit names the lingering census without paths', async (t) => {
  const f = naturalQuitFixture();
  let now = 0;
  t.mock.method(Date, 'now', () => now);
  const lingering = { ...child, executable: 'C:\\private\\profile\\tool.exe' };
  await assert.rejects(
    f.ledger.quitNaturally(
      f.ownedChild,
      async () => {
        f.handle.exitCode = 0;
        f.rows([lingering, other]);
        f.onRead(() => {
          now = 1001;
        });
      },
      1000
    ),
    (error: Error) =>
      error.message.startsWith('Native app quit census exceeded its deadline ') &&
      error.message.includes('"census":[{"pid":43,"parent":42,"executable":"tool.exe"}]') &&
      error.message.includes('"rootExitCode":0') &&
      !error.message.includes('private')
  );
  assert.deepEqual(f.signals, []);
});

for (const termination of [
  { exitCode: 1, signalCode: null },
  { exitCode: null, signalCode: 'SIGTERM' as const },
]) {
  test('a retired app with failed or signalled exit is not a normal quit', async () => {
    const f = naturalQuitFixture();
    await assert.rejects(
      f.ledger.quitNaturally(f.ownedChild, async () => {
        Object.assign(f.handle, termination);
        f.rows([other]);
      }),
      /did not exit successfully|exited through a signal/
    );
    assert.deepEqual(f.signals, []);
  });
}

test('native quit retains a failed owned-process observation without fallback', async () => {
  const f = naturalQuitFixture();
  const failure = new Error('TEST captured birth unreadable');
  await assert.rejects(
    f.ledger.quitNaturally(f.ownedChild, async () => {
      f.onRead(() => {
        throw failure;
      });
    }),
    (error) => error === failure
  );
  assert.deepEqual(f.signals, []);
});

test('a pending native quit request is bounded and late rejection cannot trigger cleanup', async () => {
  const f = naturalQuitFixture();
  let rejectRequest: ((error: Error) => void) | undefined;
  let reads = 0;
  f.onRead(() => {
    reads++;
  });
  const pending = new Promise<never>((_resolve, reject) => {
    rejectRequest = reject;
  });
  await assert.rejects(
    f.ledger.quitNaturally(f.ownedChild, () => pending, 20),
    /quit request exceeded its deadline/
  );
  const readsAtDeadline = reads;
  rejectRequest?.(new Error('TEST late close rejection'));
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(reads, readsAtDeadline, 'expired request must not resume process observations');
  assert.deepEqual(f.signals, []);
});

test('an independent final quiet census cannot qualify after the same quit deadline', async (t) => {
  const f = naturalQuitFixture();
  let now = 0;
  t.mock.method(Date, 'now', () => now);
  let reads = 0;
  await assert.rejects(
    f.ledger.quitNaturally(
      f.ownedChild,
      async () => {
        f.handle.exitCode = 0;
        f.rows([other]);
        f.onRead(() => {
          if (++reads === 2) now = 1001;
        });
      },
      1000
    ),
    /final quiet census exceeded its deadline/
  );
  assert.equal(reads, 2);
  assert.deepEqual(f.signals, []);
});

// Regression: the Windows 1 Hz census ran PowerShell synchronously and blocked the harness event loop.
test('async timer census keeps one query in flight and ignores a result after stop', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval'] });
  const calls: { required: number[]; signal: AbortSignal; resolve(rows: ProcessIdentity[]): void }[] = [];
  const ledger = new DefaultProcessLedger(() => [], () => true, (required, signal) =>
    new Promise((resolve) => calls.push({ required, signal, resolve })));
  ledger.roots.push(root);
  ledger.start();
  t.mock.timers.tick(1000);
  t.mock.timers.tick(1000);
  assert.equal(calls.length, 1, 'A slow census is never overlapped');
  calls[0]!.resolve([root, child, other]);
  await new Promise(setImmediate);
  assert.deepEqual([...ledger.observed.values()], [root, child]);
  t.mock.timers.tick(1000);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[1]!.required, [root.pid, child.pid]);
  await ledger.stop();
  assert.equal(calls[1]!.signal.aborted, true, 'stop() kills the in-flight census');
  calls[1]!.resolve([root, child, { pid: 45, parent: child.pid, birth: '2026-09-10T01:00:03.0000000Z' }]);
  await new Promise(setImmediate);
  assert.deepEqual([...ledger.observed.values()], [root, child]);
});
