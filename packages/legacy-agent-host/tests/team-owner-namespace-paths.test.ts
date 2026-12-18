import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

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
function originalTraversal(namespace: Namespace, api: PathApi): void {
  const directoryPath = (target: string, required = false): boolean => {
    let part = api.parse(target).root;
    for (const segment of target.slice(part.length).split(api.sep)) {
      part = api.join(part, segment);
      try {
        const stat = fs.lstatSync(part, { bigint: true });
        if (!stat.isDirectory() || stat.isSymbolicLink()) throw new TeamOwnerError('hold');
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

test('an owner census that races an authority-lock contender is retaken, while unsettled churn is refused', (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(native.join(tmpdir(), 'TEST-namespace-race-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const store = new TeamOwnerStore(root, 'TEST-team');
  const saved = fs.readdirSync;
  // A contender publishes its gate directory while the owner directory is being read.
  const withOwnerReads = (onOwnerRead: (read: number) => void, run: () => void) => {
    let read = 0;
    Object.assign(fs, { readdirSync: ((target: fs.PathLike, options?: unknown) => {
      const entries = (saved as (target: fs.PathLike, options?: unknown) => unknown)(target, options);
      if (target === store.directory) onOwnerRead(read++);
      return entries;
    }) as typeof fs.readdirSync });
    syncBuiltinESMExports();
    try { run(); } finally {
      Object.assign(fs, { readdirSync: saved });
      syncBuiltinESMExports();
    }
    return read;
  };
  let callbacks = 0;
  store.fenced(() => {
    // Lock-owned changes require a fresh owner census in the nested fence (nlink is clock-independent).
    fs.mkdirSync(native.join(store.directory, 'TEST-owned-change'));
    const reads = withOwnerReads((read) => {
      if (read === 0) fs.mkdirSync(native.join(store.directory, 'authority.lock-transition-v2'));
    }, () => store.fenced(() => { callbacks++; }));
    assert.equal(reads, 2, 'the raced owner observation is retaken once');
    fs.rmdirSync(native.join(store.directory, 'authority.lock-transition-v2'));
    withOwnerReads((read) => fs.mkdirSync(native.join(store.directory, `TEST-unsettled-${read}`)), () =>
      assert.throws(() => store.fenced(() => { callbacks++; }), { code: 'hold' }));
  });
  assert.equal(callbacks, 1, 'only the settled observation admitted its callback');
});
