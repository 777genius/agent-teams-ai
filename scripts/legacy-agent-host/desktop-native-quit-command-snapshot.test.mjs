import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire, stripTypeScriptTypes } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Worker } from 'node:worker_threads';

const require = createRequire(import.meta.url);
const lockPath = require.resolve('agent-teams-controller/src/internal/fileLock.js');
const atomicPath = require.resolve('agent-teams-controller/src/internal/atomicFile.js');
const canonical = require(lockPath);
const source = stripTypeScriptTypes(
  fs.readFileSync(new URL('./desktop-native-quit-ui-smoke.ts', import.meta.url), 'utf8'),
  { mode: 'strip' }
);

// Execute the current private TS bodies, not a copied scanner or a Desktop/provider import closure.
function declaration(name, async = false) {
  const value = source.match(
    new RegExp(`^${async ? 'async ' : ''}function ${name}\\b[\\s\\S]*?^}`, 'm')
  );
  assert.ok(value, `original ${name} declaration`);
  return value[0];
}
const recordSource = source.slice(source.indexOf('const record ='), source.indexOf('const json ='));
assert.ok(recordSource.startsWith('const record ='));
const snapshot = new Function(
  'assert',
  'readFileSync',
  'readdirSync',
  'acquireFileLockSync',
  'join',
  'console',
  `${recordSource}\n${declaration('assertRecordEntries')}\n${declaration('liveCommandFiles')}\nreturn liveCommandFiles;`
);

function fixture(t, cleanup = true) {
  const root = fs.mkdtempSync(join(tmpdir(), 'TEST-quit-command-snapshot-'));
  const owner = join(root, 'hoststore/teams/test-desktop-backend/.host-owner');
  const directory = join(owner, 'commands');
  fs.mkdirSync(directory, { recursive: true });
  if (cleanup) t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return { root, owner, directory, authority: join(owner, 'authority') };
}
function reader(f, overrides = {}) {
  const counts = { scans: 0, reads: 0, acquisitions: 0, releases: 0 };
  function held() {
    assert.equal(
      fs.readFileSync(f.authority + '.lock', 'utf8').split('\n')[0],
      String(process.pid)
    );
  }
  const read = snapshot(
    assert,
    (...args) => {
      counts.reads++;
      held();
      return fs.readFileSync(...args);
    },
    (...args) => {
      counts.scans++;
      held();
      if (overrides.scanError) throw overrides.scanError;
      return fs.readdirSync(...args);
    },
    (scope, options) => {
      counts.acquisitions++;
      assert.equal(scope, f.authority);
      assert.deepEqual(options, { createParent: false, acquireTimeoutMs: 0 });
      if (overrides.acquireError) throw overrides.acquireError;
      const release = canonical.acquireFileLockSync(scope, options);
      return () => {
        try {
          release();
        } finally {
          counts.releases++;
        }
      };
    },
    join,
    { log() {} }
  );
  return { read: () => read(f.root), counts };
}
function released(f) {
  assert.deepEqual(
    fs.readdirSync(f.owner).filter((name) => name.startsWith('authority.lock')),
    []
  );
}

test(
  'live Quit command read defers without scanning during the actual canonical atomic write',
  {
    timeout: 15_000,
  },
  async (t) => {
    const f = fixture(t, false),
      live = reader(f),
      signal = new SharedArrayBuffer(4);
    fs.writeFileSync(join(f.directory, 'a.json'), '{"commandId":"first"}');
    fs.writeFileSync(join(f.directory, 'b.json'), '{"commandId":"second"}');
    const worker = new Worker(
      `
    const { parentPort, workerData: d } = require('node:worker_threads');
    const fs = require('node:fs');
    const { withFileLockSync } = require(d.lockPath);
    const { writeJsonFileSync } = require(d.atomicPath);
    const rename = fs.renameSync, signal = new Int32Array(d.signal);
    let writes = 0;
    fs.renameSync = (from, to) => {
      if (to === d.target) {
        writes++;
        parentPort.postMessage({ kind: 'paused', temporary: require('node:path').basename(from) });
        Atomics.wait(signal, 0, 0, 10000);
        if (Atomics.load(signal, 0) !== 1) throw new Error('Finite writer was not released');
      }
      return rename(from, to);
    };
    try {
      withFileLockSync(d.authority, () => writeJsonFileSync(d.target, { commandId: 'third' }), { createParent: false });
      parentPort.postMessage({ kind: 'complete', writes });
    } finally { fs.renameSync = rename; parentPort.close(); }
  `,
      {
        eval: true,
        execArgv: [],
        workerData: {
          signal,
          lockPath,
          atomicPath,
          authority: f.authority,
          target: join(f.directory, 'c.json'),
        },
      }
    );
    let pausedResolve, pausedReject, completeResolve, completeReject;
    const paused = new Promise((resolve, reject) => {
      pausedResolve = resolve;
      pausedReject = reject;
    });
    const complete = new Promise((resolve, reject) => {
      completeResolve = resolve;
      completeReject = reject;
    });
    let exited = false;
    const exit = new Promise((resolve) =>
      worker.once('exit', (code) => {
        exited = true;
        resolve(code);
      })
    );
    worker.on('message', (value) => {
      if (value.kind === 'paused') pausedResolve(value);
      if (value.kind === 'complete') completeResolve(value);
    });
    worker.on('error', (error) => {
      pausedReject(error);
      completeReject(error);
    });
    // Settle both message promises even if the worker fails before publishing the pause.
    void complete.catch(() => {});
    t.after(async () => {
      Atomics.store(new Int32Array(signal), 0, 1);
      Atomics.notify(new Int32Array(signal), 0);
      if (!exited) await worker.terminate();
      await exit;
      fs.rmSync(f.root, { recursive: true, force: true });
    });
    const atRename = await paused;
    try {
      assert.match(atRename.temporary, /^\.tmp\.[a-f0-9-]{36}$/);
      const entries = fs.readdirSync(f.directory, { withFileTypes: true });
      assert.equal(entries.length, 3);
      assert.ok(entries.every((entry) => entry.isFile()));
      assert.equal(entries.filter((entry) => /^[a-zA-Z0-9_-]+\.json$/.test(entry.name)).length, 2);
      assert.equal(live.read(), undefined);
      assert.equal(live.counts.scans, 0);
      assert.equal(live.counts.reads, 0);
    } finally {
      Atomics.store(new Int32Array(signal), 0, 1);
      Atomics.notify(new Int32Array(signal), 0);
    }
    assert.equal((await complete).writes, 1, 'one original producer write, no replay');
    assert.equal(await exit, 0);
    assert.deepEqual(
      live.read(),
      ['first', 'second', 'third'].map((commandId, index) => ({
        name: String.fromCharCode(97 + index) + '.json',
        value: { commandId },
      }))
    );
    assert.equal(live.counts.scans, 1);
    assert.equal(live.counts.reads, 3);
    released(f);
  }
);

test('live Quit busy acquisition stays inside the original 20s and 100ms poll', async (t) => {
  const f = fixture(t),
    live = reader(f);
  const release = canonical.acquireFileLockSync(f.authority, { createParent: false });
  let now = 0;
  const ticks = [];
  const tick = source.match(/^const tick =[^\n]+/m)?.[0];
  assert.ok(tick);
  const until = new Function(
    'Date',
    'setTimeout',
    `${tick}\n${declaration('until', true)}\nreturn until;`
  )({ now: () => now }, (callback, ms) => {
    ticks.push(ms);
    now += ms;
    queueMicrotask(callback);
  });
  try {
    await assert.rejects(
      until(async () => live.read() !== undefined, 'original budget'),
      {
        message: 'original budget; no action retry',
      }
    );
    assert.equal(now, 20_000);
    assert.equal(ticks.length, 200);
    assert.ok(ticks.every((ms) => ms === 100));
    assert.equal(live.counts.acquisitions, 200);
    assert.equal(live.counts.scans, 0);
    assert.equal(live.counts.reads, 0);
  } finally {
    release();
  }
  released(f);
});

test('live Quit strict persistent-entry refusals release the original fence', async (t) => {
  const cases = [
    [
      'unknown regular file',
      (f) => fs.writeFileSync(join(f.directory, 'unknown.txt'), '{}'),
      'ERR_ASSERTION',
    ],
    [
      'stale canonical temp',
      (f) => fs.writeFileSync(join(f.directory, '.tmp.01234567-89ab-4cde-8123-0123456789ab'), '{}'),
      'ERR_ASSERTION',
    ],
    ['directory', (f) => fs.mkdirSync(join(f.directory, 'bad.json')), 'ERR_ASSERTION'],
    ['malformed JSON', (f) => fs.writeFileSync(join(f.directory, 'bad.json'), '{'), 'SyntaxError'],
    [
      'null object',
      (f) => fs.writeFileSync(join(f.directory, 'bad.json'), 'null'),
      'ERR_ASSERTION',
    ],
    ['array object', (f) => fs.writeFileSync(join(f.directory, 'bad.json'), '[]'), 'ERR_ASSERTION'],
  ];
  for (const [name, install, kind] of cases)
    await t.test(name, (child) => {
      const f = fixture(child),
        live = reader(f);
      install(f);
      assert.throws(
        () => live.read(),
        (error) => (kind === 'SyntaxError' ? error.name === kind : error.code === kind)
      );
      assert.equal(live.counts.releases, 1);
      released(f);
    });
  await t.test('symlink', (child) => {
    const f = fixture(child),
      live = reader(f);
    // Directory junctions require no extra Windows symlink privilege and must also be refused.
    fs.mkdirSync(join(f.root, 'target'));
    fs.symlinkSync(
      join(f.root, 'target'),
      join(f.directory, 'bad.json'),
      process.platform === 'win32' ? 'junction' : 'dir'
    );
    assert.throws(() => live.read(), { code: 'ERR_ASSERTION' });
    assert.equal(live.counts.releases, 1);
    released(f);
  });
});

test('live Quit exact 256-entry cap and acquisition-versus-scan errors stay fail closed', (t) => {
  const f = fixture(t),
    live = reader(f);
  for (let i = 0; i < 256; i++)
    fs.writeFileSync(join(f.directory, `${String(i).padStart(3, '0')}.json`), '{}');
  assert.equal(live.read().length, 256);
  released(f);
  fs.writeFileSync(join(f.directory, 'overflow.json'), '{}');
  assert.throws(() => live.read(), { code: 'ERR_ASSERTION' });
  released(f);
  const denied = Object.assign(new Error('original acquisition refused'), { code: 'EACCES' });
  const acquisition = reader(f, { acquireError: denied });
  assert.throws(
    () => acquisition.read(),
    (error) => error === denied
  );
  assert.equal(acquisition.counts.scans, 0);
  released(f);
  const scanError = new Error(`File lock timeout: ${f.authority}`);
  const scanning = reader(f, { scanError });
  assert.throws(
    () => scanning.read(),
    (error) => error === scanError
  );
  assert.equal(scanning.counts.releases, 1);
  released(f);
});

const nativeCommandSource = stripTypeScriptTypes(
  fs.readFileSync(new URL('./desktop-native-commands-ui-proof.ts', import.meta.url), 'utf8'),
  { mode: 'strip' }
);
const nativeCommandDeclaration = nativeCommandSource.match(
  /^async function waitForOriginalDesktopNativeCommand\b[\s\S]*?^}/m
);
assert.ok(nativeCommandDeclaration, 'actual original command observation declaration');
const nativeCommandRecord = nativeCommandSource.slice(
  nativeCommandSource.indexOf('const record ='),
  nativeCommandSource.indexOf('const json =')
);
assert.ok(nativeCommandRecord.startsWith('const record ='));
const commandObservation = new Function(
  'assert',
  'Date',
  'setTimeout',
  nativeCommandRecord +
    '\n' +
    nativeCommandDeclaration[0] +
    '\nreturn waitForOriginalDesktopNativeCommand;'
);
const atomic = require(atomicPath);

function commandObservationFixture(t, phase = 'applying') {
  const f = fixture(t);
  const commandId = '9b76cbd4-381d-5e12-91e7-81d9a8a0e134';
  const raw = '/cost';
  const original = {
    schemaVersion: 1,
    binding: { backendId: 'TEST-owner', teamId: 'TEST-team', teamName: 'test-desktop-backend' },
    commandId,
    principalId: 'TEST-human',
    fingerprint: 'a'.repeat(64),
    command: {
      commandId,
      operation: 'message.send',
      payload: { to: 'alice', text: raw, messageId: commandId, nativeCommand: true },
    },
    effects: {
      taskId: 'original-task',
      commentId: 'original-comment',
      messageId: commandId,
      deliveryId: 'original-delivery',
    },
    createdAt: '2026-12-04T00:00:00.000Z',
    authorityRevision: 7,
    deliveryBinding: {
      backendId: 'TEST-owner',
      teamId: 'TEST-team',
      memberId: 'alice-id',
      runId: 'original-run',
    },
    phase,
  };
  const path = join(f.directory, commandId + '.json');
  let now = 0,
    reads = 0,
    writes = 0,
    guards = 0,
    onTick;
  const ticks = [];
  const write = (value, target = path) => {
    canonical.withFileLockSync(f.authority, () => atomic.writeJsonFileSync(target, value), {
      createParent: false,
    });
    writes++;
  };
  const complete = () => ({
    ...structuredClone(original),
    phase: 'completed',
    result: {
      messageId: commandId,
      deliveryId: original.effects.deliveryId,
      message: {
        from: 'user',
        to: 'alice',
        text: raw,
        timestamp: original.createdAt,
        messageId: commandId,
        read: false,
      },
    },
  });
  const read = async () => {
    reads++;
    const names = (await fs.promises.readdir(f.directory))
      .filter((name) => /^[A-Za-z0-9_-]+\.json$/.test(name))
      .sort();
    return Promise.all(
      names.map(async (name) =>
        JSON.parse(await fs.promises.readFile(join(f.directory, name), 'utf8'))
      )
    );
  };
  const wait = commandObservation(assert, { now: () => now }, (callback, ms) => {
    ticks.push(ms);
    now += ms;
    if (onTick) onTick();
    queueMicrotask(callback);
  });
  write(phase === 'completed' ? complete() : original);
  return {
    ...f,
    path,
    original,
    raw,
    write,
    complete,
    read,
    ticks,
    setNow(value) {
      now = value;
    },
    onTick(callback) {
      onTick = callback;
    },
    get now() {
      return now;
    },
    get reads() {
      return reads;
    },
    get writes() {
      return writes;
    },
    get guards() {
      return guards;
    },
    observe(options = {}) {
      return wait(options.read ?? read, options.before ?? new Set(), raw, () => {
        guards++;
        options.assertCurrent?.();
      });
    },
  };
}

test('native command observes the same prepared or applying receipt through actual atomic completion', async (t) => {
  for (const phase of ['prepared', 'applying'])
    await t.test(phase, async (child) => {
      const f = commandObservationFixture(child, phase);
      f.onTick(() => f.write(Object.fromEntries(Object.entries(f.complete()).reverse())));
      const receipt = await f.observe();
      assert.deepEqual(receipt, f.complete());
      assert.deepEqual(f.ticks, [100]);
      assert.equal(f.reads, 2);
      assert.equal(f.writes, 2, 'one prepared record and one producer completion, no replay');
      assert.equal(fs.readdirSync(f.directory).length, 1);
      released(f);
    });
  await t.test('already completed is accepted without observing applying', async (child) => {
    const f = commandObservationFixture(child, 'completed');
    assert.deepEqual(await f.observe(), f.complete());
    assert.deepEqual(f.ticks, []);
    assert.equal(f.writes, 1);
    assert.equal(f.reads, 1);
    released(f);
  });
});

test('native command uses one original 60s cutoff before and after each read', async (t) => {
  for (const at of [60_000, 60_001])
    await t.test('completed read at ' + at, async (child) => {
      const f = commandObservationFixture(child, 'completed');
      await assert.rejects(
        f.observe({
          read: async () => {
            const rows = await f.read();
            f.setNow(at);
            return rows;
          },
        }),
        /original mutation is never repeated/
      );
      assert.equal(f.reads, 1);
      assert.deepEqual(f.ticks, []);
    });
  await t.test('absence cannot extend the original budget', async (child) => {
    const f = commandObservationFixture(child);
    fs.unlinkSync(f.path);
    await assert.rejects(f.observe(), /original mutation is never repeated/);
    assert.equal(f.now, 60_000);
    assert.equal(f.reads, 600);
    assert.equal(f.ticks.length, 600);
    assert.ok(f.ticks.every((ms) => ms === 100));
  });
  await t.test('late first receipt does not start a new completion budget', async (child) => {
    const f = commandObservationFixture(child);
    fs.unlinkSync(f.path);
    f.onTick(() => {
      if (f.ticks.length === 1) {
        f.setNow(59_900);
        f.write({ ...structuredClone(f.original), phase: 'prepared' });
      } else f.write(f.complete());
    });
    await assert.rejects(f.observe(), /original mutation is never repeated/);
    assert.equal(f.now, 60_000);
    assert.equal(f.reads, 2);
    assert.deepEqual(f.ticks, [100, 100]);
  });
});

test('native command refuses replacement, missing or ambiguous original receipts', async (t) => {
  const mutations = [
    [
      'command ID',
      (row) => {
        row.commandId = 'replacement';
      },
    ],
    [
      'canonical command ID',
      (row) => {
        row.command.commandId = 'replacement';
      },
    ],
    [
      'fingerprint',
      (row) => {
        row.fingerprint = 'b'.repeat(64);
      },
    ],
    [
      'full command',
      (row) => {
        row.command.payload.nativeCommand = false;
      },
    ],
    [
      'command text',
      (row) => {
        row.command.payload.text = '/review';
      },
    ],
    [
      'binding',
      (row) => {
        row.binding.teamId = 'other-team';
      },
    ],
    [
      'delivery binding',
      (row) => {
        row.deliveryBinding.runId = 'other-run';
      },
    ],
    [
      'effects',
      (row) => {
        row.effects.deliveryId = 'other-delivery';
      },
    ],
    [
      'authority',
      (row) => {
        row.authorityRevision++;
      },
    ],
    [
      'createdAt',
      (row) => {
        row.createdAt = '2026-12-04T01:00:00.000Z';
      },
    ],
    [
      'additional original field',
      (row) => {
        row.taskHash = 'not-a-message-field';
      },
    ],
  ];
  for (const [name, mutate] of mutations)
    await t.test(name, async (child) => {
      const f = commandObservationFixture(child);
      f.onTick(() => {
        const row = f.complete();
        mutate(row);
        f.write(row);
      });
      await assert.rejects(f.observe(), { code: 'ERR_ASSERTION' });
      assert.equal(f.reads, 2);
      assert.deepEqual(f.ticks, [100]);
    });
  await t.test('missing after capture', async (child) => {
    const f = commandObservationFixture(child);
    f.onTick(() => fs.unlinkSync(f.path));
    await assert.rejects(f.observe(), { code: 'ERR_ASSERTION' });
    assert.equal(f.reads, 2);
  });
  await t.test('duplicate after capture', async (child) => {
    const f = commandObservationFixture(child);
    f.onTick(() => {
      const duplicate = f.complete();
      duplicate.commandId = duplicate.command.commandId = 'another-original';
      f.write(duplicate, join(f.directory, 'another-original.json'));
    });
    await assert.rejects(f.observe(), { code: 'ERR_ASSERTION' });
    assert.equal(f.reads, 2);
  });
});

test('native command refuses failed phases and unrelated completed results', async (t) => {
  for (const phase of ['held', 'rejected', 'unknown'])
    await t.test(phase, async (child) => {
      const f = commandObservationFixture(child, phase);
      await assert.rejects(f.observe(), /original UI command receipt did not complete/);
      assert.equal(f.reads, 1);
      assert.deepEqual(f.ticks, []);
    });
  const results = [
    [
      'missing result',
      (row) => {
        delete row.result;
      },
    ],
    [
      'message ID',
      (row) => {
        row.result.messageId = 'other';
      },
    ],
    [
      'delivery ID',
      (row) => {
        row.result.deliveryId = 'other';
      },
    ],
    [
      'message identity',
      (row) => {
        row.result.message.messageId = 'other';
      },
    ],
    [
      'recipient',
      (row) => {
        row.result.message.to = 'bob';
      },
    ],
    [
      'content',
      (row) => {
        row.result.message.text = '/review';
      },
    ],
    [
      'timestamp',
      (row) => {
        row.result.message.timestamp = 'other';
      },
    ],
  ];
  for (const [name, mutate] of results)
    await t.test(name, async (child) => {
      const f = commandObservationFixture(child, 'completed');
      const row = f.complete();
      mutate(row);
      f.write(row);
      await assert.rejects(f.observe(), { code: 'ERR_ASSERTION' });
      assert.equal(f.reads, 1);
      assert.deepEqual(f.ticks, []);
    });
});

test('native command preserves original renderer/model and I/O failures without another action', async (t) => {
  for (const boundary of [1, 2])
    await t.test('guard call ' + boundary, async (child) => {
      const f = commandObservationFixture(child, 'completed');
      const failure = new Error('original renderer or model failed');
      let calls = 0;
      await assert.rejects(
        f.observe({
          assertCurrent() {
            if (++calls === boundary) throw failure;
          },
        }),
        (error) => error === failure
      );
      assert.equal(f.reads, boundary - 1);
      assert.equal(f.writes, 1);
      assert.deepEqual(f.ticks, []);
    });
  const f = commandObservationFixture(t);
  const failure = new Error('original receipt read failed');
  await assert.rejects(
    f.observe({
      read: async () => {
        throw failure;
      },
    }),
    (error) => error === failure
  );
  assert.equal(f.writes, 1);
  assert.deepEqual(f.ticks, []);
});
