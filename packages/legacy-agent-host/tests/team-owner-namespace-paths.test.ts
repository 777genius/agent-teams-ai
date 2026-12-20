import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';

import { TeamOwnerStore } from '../dist/adapters/team/TeamOwnerStore.js';
import { TeamOwnerError } from '../dist/team/contracts.js';

type PathApi = Pick<typeof path, 'join' | 'parse' | 'sep'>;
type Namespace = { root: string; directory: string; teamName: string };
type Observation = ['lstat' | 'readdir', string, unknown];
type Fault = { target: string; kind: 'missing' | 'file' | 'alias' | 'denied' };
const native = { join: path.join, parse: path.parse, sep: path.sep };
const posix = { join: path.posix.join, parse: path.posix.parse, sep: path.posix.sep };
const windows = { join: path.win32.join, parse: path.win32.parse, sep: path.win32.sep };
const inspect = (store: TeamOwnerStore) =>
  (store as unknown as { validateNamespace(): void }).validateNamespace();

// Keep the independent segment/join walk as the path oracle. Stable empty trees
// also require BigInt observations and stamps around each final directory read.
// One census observes each ancestor shared by the Team and Tasks walks once.
function originalTraversal(namespace: Namespace, api: PathApi): void {
  const observed = new Set<string>();
  const directoryPath = (target: string, required = false): boolean => {
    let part = api.parse(target).root;
    for (const segment of target.slice(part.length).split(api.sep)) {
      part = api.join(part, segment);
      if (observed.has(part)) continue;
      try {
        const stat = fs.lstatSync(part, { bigint: true });
        if (!stat.isDirectory() || stat.isSymbolicLink()) throw new TeamOwnerError('hold');
        observed.add(part);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          if (required) throw new TeamOwnerError('hold');
          return false;
        }
        throw error;
      }
    }
    return true;
  };
  const emptyTree = (target: string, required: boolean): void => {
    try {
      const before = fs.lstatSync(target, { bigint: true });
      if (!before.isDirectory() || before.isSymbolicLink()) throw new TeamOwnerError('hold');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT' && !required) return;
      throw error;
    }
    fs.readdirSync(target, { withFileTypes: true });
    fs.lstatSync(target, { bigint: true });
  };
  const team = api.join(namespace.root, 'teams', namespace.teamName);
  const tasks = api.join(namespace.root, 'tasks', namespace.teamName);
  directoryPath(namespace.directory, true);
  const tasksPresent = directoryPath(tasks);
  emptyTree(team, true);
  emptyTree(tasks, tasksPresent);
}

function observe(namespace: Namespace, api: PathApi, legacy: boolean, fault?: Fault) {
  const saved = { lstat: fs.lstatSync, readdir: fs.readdirSync,
    join: path.join, parse: path.parse, sep: path.sep };
  const calls: Observation[] = [];
  const inodes = new Map<string, bigint>();
  let joins = 0, error: unknown;
  const selected = { ...api, join: (...parts: string[]) => { joins++; return api.join(...parts); } };
  try {
    path.join = selected.join; path.parse = selected.parse;
    Object.assign(path, { sep: selected.sep });
    Object.assign(fs, { lstatSync: ((target: string, options?: unknown) => {
      calls.push(['lstat', target, options]);
      const kind = fault?.target === target ? fault.kind : undefined;
      if (kind === 'missing' || kind === 'denied')
        throw Object.assign(new Error('TEST original filesystem refusal'), { code: kind === 'missing' ? 'ENOENT' : 'EACCES' });
      if (!inodes.has(target)) inodes.set(target, BigInt(inodes.size + 1));
      return { dev: 1n, ino: inodes.get(target)!,
        mode: kind === 'file' ? 0o100600n : kind === 'alias' ? 0o120777n : 0o40700n,
        nlink: 2n, size: 4096n, uid: 1n, gid: 1n,
        mtimeNs: 1000000n, ctimeNs: 1000000n, birthtimeNs: 1000000n,
        isDirectory: () => kind !== 'file' && kind !== 'alias', isSymbolicLink: () => kind === 'alias' };
    }) as typeof fs.lstatSync, readdirSync: ((target: string, options?: unknown) => {
      calls.push(['readdir', target, options]); return [];
    }) as typeof fs.readdirSync });
    syncBuiltinESMExports();
    try {
      if (legacy) originalTraversal(namespace, selected);
      else inspect(Object.assign(Object.create(TeamOwnerStore.prototype) as TeamOwnerStore, namespace));
    } catch (caught) { error = caught; }
  } finally {
    Object.assign(fs, { lstatSync: saved.lstat, readdirSync: saved.readdir });
    path.join = saved.join; path.parse = saved.parse; Object.assign(path, { sep: saved.sep });
    syncBuiltinESMExports();
  }
  return { calls, joins, error: error instanceof Error
    ? { name: error.name, message: error.message, code: (error as NodeJS.ErrnoException).code } : error };
}

const spellings = [
  { name: 'POSIX', api: posix, root: '/TEST/home/storage' },
  { name: 'POSIX trailing root', api: posix, root: '/TEST/home/storage/' },
  { name: 'POSIX filesystem root', api: posix, root: '/' },
  { name: 'Windows drive', api: windows, root: 'C:\\Users\\runneradmin\\AppData\\Local\\Temp\\TEST-original\\storage' },
  { name: 'Windows drive trailing root', api: windows, root: 'C:\\TEST\\storage\\' },
  { name: 'Windows drive root', api: windows, root: 'C:\\' },
  { name: 'Windows UNC', api: windows, root: '\\\\TEST-server\\share\\storage' },
  { name: 'Windows UNC root', api: windows, root: '\\\\TEST-server\\share' },
  { name: 'Windows UNC trailing root', api: windows, root: '\\\\TEST-server\\share\\' },
  { name: 'Windows extended drive', api: windows, root: '\\\\?\\C:\\TEST\\storage' },
  { name: 'Windows extended drive root', api: windows, root: '\\\\?\\C:\\' },
  { name: 'Windows extended UNC', api: windows, root: '\\\\?\\UNC\\TEST-server\\share\\storage' },
  { name: 'Windows extended UNC trailing root', api: windows, root: '\\\\?\\UNC\\TEST-server\\share\\' },
  { name: 'Windows normalized mixed separators', api: windows, root: 'C:/TEST/storage/' },
] as const;

for (const { name, api, root } of spellings) test(`fresh namespace traversal preserves ${name} paths and refusals`, () => {
  const teamName = 'TEST-team';
  const directory = api.join(root, 'teams', teamName, '.host-owner');
  const namespace = { root, directory, teamName };
  // Production targets come from join; roots and trailing targets also preserve
  // the old empty-segment observation without normalizing every ancestor.
  for (const target of [directory, directory + api.sep, api.parse(directory).root, api.join(root)]) {
    const selected = { ...namespace, directory: target };
    const previous = observe(selected, api, true), actual = observe(selected, api, false);
    assert.deepEqual(actual.calls, previous.calls);
    assert.deepEqual(actual.error, previous.error);
    for (const [, ancestor] of previous.calls.filter(row => row[0] === 'lstat')) {
      for (const kind of ['missing', 'file', 'alias', 'denied'] as const) {
        const fault = { target: ancestor, kind };
        const expected = observe(selected, api, true, fault), observed = observe(selected, api, false, fault);
        assert.deepEqual(observed.calls, expected.calls, `${target}: ${kind} at ${ancestor}`);
        assert.deepEqual(observed.error, expected.error, `${target}: ${kind} at ${ancestor}`);
      }
    }
  }
});

test('deep canonical namespace keeps every fresh observation within a fixed path-normalization budget', () => {
  const root = windows.join('C:\\', 'Users', 'runneradmin', 'AppData', 'Local', 'Temp', 'TEST-original', 'storage');
  const namespace = { root, teamName: 'TEST-team', directory: windows.join(root, 'teams', 'TEST-team', '.host-owner') };
  const previous = observe(namespace, windows, true), actual = observe(namespace, windows, false);
  assert.equal(actual.error, undefined); assert.deepEqual(actual.calls, previous.calls);
  assert.ok(previous.joins > 20, 'the original deep namespace repeatedly normalizes already canonical ancestors');
  assert.ok(actual.joins <= 4, 'normalization cost stays bounded while every ancestor still receives its original lstat');
});

test('real namespace reads still refuse missing directories, files and a late nested alias', (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(native.join(tmpdir(), 'TEST-namespace-paths-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const store = new TeamOwnerStore(root, 'TEST-team');
  let callbacks = 0;
  store.fenced(() => { callbacks++; });
  const detached = store.directory + '-detached';
  fs.renameSync(store.directory, detached);
  try { assert.throws(() => store.fenced(() => { callbacks++; }), { code: 'hold' }); }
  finally { fs.renameSync(detached, store.directory); }
  const tasks = native.join(root, 'tasks'); fs.writeFileSync(tasks, 'TEST regular file');
  try { assert.throws(() => store.fenced(() => { callbacks++; }), { code: 'hold' }); }
  finally { fs.rmSync(tasks); }
  const outside = native.join(root, 'TEST-outside'), alias = native.join(root, 'teams', 'TEST-team', 'TEST-late-alias');
  fs.mkdirSync(outside);
  // The rename above can share a coarse Linux (<6.13) clock tick with the late alias, leaving the
  // Team directory stamps unchanged. Backdate mtime so the alias is observable by the recheck.
  const past = new Date(Date.now() - 60_000);
  fs.utimesSync(native.join(root, 'teams', 'TEST-team'), past, past);
  store.fenced(() => {
    fs.symlinkSync(outside, alias, process.platform === 'win32' ? 'junction' : 'dir');
    try { assert.throws(() => store.fenced(() => { callbacks++; }), { code: 'hold' }); }
    finally { fs.rmSync(alias); }
  });
  store.fenced(() => { callbacks++; });
  assert.equal(callbacks, 2, 'only the two freshly valid namespace callbacks ran');
});

type FsHooks = {
  lstat?(target: string, stat: unknown): void;
  readdir?(target: string): void;
};
/** Real filesystem reads; each hook mutates the namespace right after the named read returned. */
function withFsHooks(hooks: FsHooks, run: () => void): void {
  const saved = { lstat: fs.lstatSync, readdir: fs.readdirSync };
  Object.assign(fs, {
    lstatSync: ((target: fs.PathLike, options?: unknown) => {
      const stat = (saved.lstat as (target: fs.PathLike, options?: unknown) => unknown)(target, options);
      hooks.lstat?.(String(target), stat);
      return stat;
    }) as typeof fs.lstatSync,
    readdirSync: ((target: fs.PathLike, options?: unknown) => {
      const entries = (saved.readdir as (target: fs.PathLike, options?: unknown) => unknown)(target, options);
      hooks.readdir?.(String(target));
      return entries;
    }) as typeof fs.readdirSync,
  });
  syncBuiltinESMExports();
  try { run(); } finally {
    Object.assign(fs, { lstatSync: saved.lstat, readdirSync: saved.readdir });
    syncBuiltinESMExports();
  }
}

/** One lock-held store whose nested fence must take a fresh owner census over `child`. */
function ownerCensusFixture(t: TestContext) {
  const root = fs.realpathSync(fs.mkdtempSync(native.join(tmpdir(), 'TEST-namespace-race-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const store = new TeamOwnerStore(root, 'TEST-team');
  const owner = store.directory, child = native.join(owner, 'TEST-owned-change');
  const gate = native.join(owner, 'authority.lock-transition-v2');
  let callbacks = 0;
  const nested = () => store.fenced(() => { callbacks++; });
  // Lock-owned changes require a fresh owner census in the nested fence. nlink is clock-independent;
  // the stable sibling keeps it changed even after a test removes `child` within one clock tick.
  const held = (run: () => void) => store.fenced(() => {
    fs.mkdirSync(native.join(owner, 'TEST-owned-stable'));
    fs.mkdirSync(child);
    run();
  });
  return { root, store, owner, child, gate, nested, held, callbacks: () => callbacks };
}

const OBSERVATION_ATTEMPTS = 8;

test('a contender gate published during the owner read is retaken once', (t) => {
  const f = ownerCensusFixture(t);
  let reads = 0;
  f.held(() => withFsHooks({ readdir: (target) => {
    if (target === f.owner && reads++ === 0) fs.mkdirSync(f.gate);
  } }, f.nested));
  assert.equal(reads, 2); assert.equal(f.callbacks(), 1);
});

test('a contender gate published right after the owner scan is retaken once', (t) => {
  const f = ownerCensusFixture(t);
  let reads = 0, afterScan = 0;
  // The scan's own closing lstat is the first owner lstat after its read; mutate after it, so only
  // the post-scan owner check (assertOriginalOwner with the scanned row) can observe the change.
  f.held(() => withFsHooks({
    readdir: (target) => { if (target === f.owner) { reads++; afterScan = 0; } },
    lstat: (target) => {
      if (target === f.owner && reads === 1 && afterScan++ === 0) fs.mkdirSync(f.gate);
    },
  }, f.nested));
  assert.equal(reads, 2); assert.equal(f.callbacks(), 1);
});

for (const phase of ['before-read', 'read', 'after-read'] as const) {
  test(`a listed directory that vanishes at its ${phase} observation is retaken once`, (t) => {
    const f = ownerCensusFixture(t);
    let reads = 0, removed = false, childLstats = 0;
    const remove = () => { if (!removed) { removed = true; fs.rmdirSync(f.child); } };
    f.held(() => withFsHooks({
      readdir: (target) => {
        if (target === f.owner) reads++;
        if (phase === 'before-read' && target === f.owner) remove();
        if (phase === 'after-read' && target === f.child) remove();
      },
      lstat: (target) => {
        if (phase === 'read' && target === f.child && childLstats++ === 0) remove();
      },
    }, f.nested));
    assert.equal(reads, 2); assert.equal(f.callbacks(), 1);
  });
}

test('a contender gate replaced by another contender directory is retaken once', (t) => {
  const f = ownerCensusFixture(t);
  let reads = 0, replaced = false;
  f.held(() => {
    fs.mkdirSync(f.gate);
    withFsHooks({ readdir: (target) => {
      if (target === f.owner) reads++;
      if (target === f.gate && !replaced) {
        replaced = true;
        fs.renameSync(f.gate, native.join(f.root, 'TEST-retired-gate'));
        fs.mkdirSync(f.gate);
      }
    } }, f.nested);
  });
  assert.equal(reads, 2); assert.equal(f.callbacks(), 1);
});

test('a replaced directory below an owner child is refused at once, never retaken', (t) => {
  const f = ownerCensusFixture(t);
  const nested = native.join(f.child, 'TEST-nested');
  let reads = 0, replaced = false;
  f.held(() => {
    fs.mkdirSync(nested);
    withFsHooks({ readdir: (target) => {
      if (target === f.owner) reads++;
      if (target === nested && !replaced) {
        replaced = true;
        fs.renameSync(nested, native.join(f.root, 'TEST-retired-nested'));
        fs.mkdirSync(nested);
      }
    } }, () => assert.throws(f.nested, { code: 'hold' }));
  });
  assert.equal(reads, 1); assert.equal(f.callbacks(), 0);
});

test('a listed directory that becomes a file during the scan is refused at once', (t) => {
  const f = ownerCensusFixture(t);
  let reads = 0, replaced = false;
  f.held(() => withFsHooks({ readdir: (target) => {
    if (target === f.owner) reads++;
    if (target === f.child && !replaced) {
      replaced = true;
      fs.rmdirSync(f.child);
      fs.writeFileSync(f.child, 'TEST file');
    }
  } }, () => assert.throws(f.nested, { code: 'hold' })));
  assert.equal(reads, 1); assert.equal(f.callbacks(), 0);
});

test('an owner change during the full census Tasks scan retakes only the owner subtree', (t) => {
  const f = ownerCensusFixture(t);
  const tasks = native.join(f.root, 'tasks', 'TEST-team');
  let ownerReads = 0, taskReads = 0;
  f.held(() => {
    // A new Tasks namespace forces the full census of the Team and Tasks trees.
    fs.mkdirSync(tasks, { recursive: true });
    withFsHooks({ readdir: (target) => {
      if (target === f.owner) ownerReads++;
      if (target === tasks && taskReads++ === 0) fs.mkdirSync(f.gate);
    } }, f.nested);
  });
  assert.equal(taskReads, 1, 'the Tasks tree is not scanned again');
  assert.equal(ownerReads, 2, 'only the owner subtree is retaken');
  assert.equal(f.callbacks(), 1);
});

test('owner churn that never settles is refused after the exact attempt budget', (t) => {
  const f = ownerCensusFixture(t);
  let reads = 0;
  f.held(() => withFsHooks({ readdir: (target) => {
    if (target === f.owner) fs.mkdirSync(native.join(f.owner, `TEST-unsettled-${reads++}`));
  } }, () => assert.throws(f.nested, { code: 'hold' })));
  assert.equal(reads, OBSERVATION_ATTEMPTS); assert.equal(f.callbacks(), 0);
});

test('a replaced scan root is refused at once, never retaken', (t) => {
  const f = ownerCensusFixture(t);
  const tasks = native.join(f.root, 'tasks', 'TEST-team');
  let reads = 0;
  f.held(() => {
    // A new Tasks namespace forces the full census, whose scan root is that directory.
    fs.mkdirSync(tasks, { recursive: true });
    withFsHooks({ readdir: (target) => {
      if (target === tasks && reads++ === 0) {
        fs.renameSync(tasks, native.join(f.root, 'tasks', 'TEST-replaced'));
        fs.mkdirSync(tasks);
      }
    } }, () => assert.throws(f.nested, { code: 'hold' }));
  });
  assert.equal(reads, 1); assert.equal(f.callbacks(), 0);
});

test('a replaced lock-held owner directory is refused at once, never retaken', (t) => {
  const f = ownerCensusFixture(t);
  const detached = f.owner + '-detached';
  let ownerLstats = 0;
  f.held(() => {
    fs.renameSync(f.owner, detached);
    fs.mkdirSync(f.owner);
    try {
      withFsHooks({ lstat: (target) => { if (target === f.owner) ownerLstats++; } },
        () => assert.throws(f.nested, { code: 'hold' }));
    } finally {
      fs.rmdirSync(f.owner);
      fs.renameSync(detached, f.owner);
    }
  });
  assert.equal(ownerLstats, 1, 'one observation attempt'); assert.equal(f.callbacks(), 0);
});
