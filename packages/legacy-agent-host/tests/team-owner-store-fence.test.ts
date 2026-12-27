import assert from 'node:assert/strict';
import fs from 'node:fs';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { TeamOwnerStore } from '../dist/adapters/team/TeamOwnerStore.js';
import { createFilesystemTeamOwner } from '../dist/adapters/team/createFilesystemTeamOwner.js';

// Linux before 6.13 stamps directory changes from the coarse clock. An entry added in the same
// tick as the fixture's own setup leaves mtime/ctime equal, so no stamp comparison can see it.
// Backdating mtime keeps the late change observable, which is what these rechecks rely on.
const backdate = (path: string) => {
  const past = new Date(Date.now() - 60_000);
  utimesSync(path, past, past);
};

test('nested synchronous same-store Team guards and cause reads retain outer authority lock', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-team-nested-fence-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = new TeamOwnerStore(root, 'test-fence');
  const binding = { backendId: 'TEST-backend', teamId: 'TEST-team', teamName: 'test-fence' };
  const delivery = { ...binding, runId: 'TEST-run', memberId: 'worker-id', generation: '1' };
  const owner = createFilesystemTeamOwner({
    root,
    binding,
    store,
    members: [{ name: 'worker', memberId: 'worker-id', role: 'member', delivery }],
    grants: [
      {
        principalId: 'human',
        memberName: 'user',
        permissions: ['read', 'task.write', 'message.write', 'admin'],
      },
      {
        principalId: 'worker-principal',
        memberName: 'worker',
        permissions: ['read', 'task.write', 'message.write'],
      },
    ],
  });
  const connection = owner.connect('human');
  const task = connection.execute({
    commandId: 'TEST-create',
    operation: 'task.create',
    payload: { subject: 'TEST fence', owner: 'worker' },
  });
  const start = connection.execute({
    commandId: 'TEST-start',
    operation: 'task.start',
    payload: { taskId: task.effects.taskId, notification: 'user' },
  });
  const pending = connection.pendingDeliveries();
  const intent = pending.find((row) => row.commandId === start.commandId);
  const assignment = pending.find((row) => row.commandId === task.commandId);
  assert.ok(intent, 'exact original Task-start delivery exists');
  assert.ok(assignment, 'assigned-create delivery remains distinct');
  owner.withLaunchAuthority('human', 'read', () => {
    assert.equal(owner.authorizeMemberBinding(delivery, 'dispatch'), true);
    assert.equal(owner.lookupTaskStartCause('worker-principal', assignment), null);
    const cause = owner.lookupTaskStartCause('worker-principal', intent);
    assert.ok(cause);
    assert.equal(cause.taskId, task.effects.taskId);
    assert.equal(cause.taskStartCommandId, start.commandId);
    store.fenced(() => store.write('TEST-nested.json', { captured: true }));
  });
  assert.deepEqual(store.read('TEST-nested.json'), { captured: true });
  assert.throws(() =>
    store.fenced(() => {
      throw new Error('TEST interrupted');
    })
  );
  assert.equal(
    store.fenced(() => true),
    true,
    'exception restores nesting state'
  );
  const state = store.read<{ grants: { principalId: string; revoked?: boolean }[] }>('state.json')!;
  state.grants.find((grant) => grant.principalId === 'human')!.revoked = true;
  store.fenced(() => store.write('state.json', state));
  assert.throws(
    () => owner.withLaunchAuthority('human', 'read', () => true),
    'fresh outer admission observes revocation'
  );
});

test('a second store instance cannot reuse another store held canonical lock', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-team-cross-store-fence-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const first = new TeamOwnerStore(root, 'test-fence');
  const second = new TeamOwnerStore(root, 'test-fence');
  first.fenced(() =>
    assert.throws(() => second.fenced(() => second.write('TEST-forbidden.json', true)))
  );
  assert.equal(first.read('TEST-forbidden.json'), undefined);
  assert.equal(
    second.fenced(() => true),
    true,
    'outer lock released after denied cross-store nesting'
  );
});

test('a captured authority fence never recreates a namespace detached after its preflight', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-owner-detached-fence-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = new TeamOwnerStore(root, 'test-detached');
  const team = join(root, 'teams', 'test-detached');
  // Controlled filesystem schedule: purge's async unlink can finish after the
  // synchronous preflight but before controller lock acquisition. No new API.
  const seam = store as unknown as { validateNamespace(): void };
  const validate = seam.validateNamespace.bind(store);
  let detach = true;
  seam.validateNamespace = () => {
    validate();
    if (detach) {
      detach = false;
      rmSync(team, { recursive: true });
    }
  };
  let entered = false;
  assert.throws(() =>
    store.fenced(() => {
      entered = true;
    })
  );
  assert.equal(entered, false);
  assert.equal(existsSync(team), false, 'lock acquisition must not recreate the purged pathname');
  assert.throws(() =>
    store.fenced(() => {
      entered = true;
    })
  );
  assert.equal(existsSync(team), false, 'a later captured read must remain inert');
});

test('captured controller fences refuse missing parents; ordinary legacy fences still create them', async (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-captured-parent-policy-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const controller = createRequire(import.meta.url)(
    'agent-teams-controller/src/internal/fileLock.js'
  ) as {
    withFileLockSync<T>(path: string, action: () => T, options?: { createParent?: boolean }): T;
    withFileLock<T>(
      path: string,
      action: () => Promise<T>,
      options?: { createParent?: boolean }
    ): Promise<T>;
  };
  const missing = join(root, 'missing', '.host-owner', 'authority');
  let entered = false;
  assert.throws(() =>
    controller.withFileLockSync(
      missing,
      () => {
        entered = true;
      },
      { createParent: false }
    )
  );
  await assert.rejects(
    controller.withFileLock(
      missing,
      async () => {
        entered = true;
      },
      { createParent: false }
    )
  );
  assert.equal(entered, false);
  assert.equal(existsSync(join(root, 'missing')), false);
  assert.equal(
    controller.withFileLockSync(missing, () => 'legacy-created'),
    'legacy-created'
  );
  assert.equal(
    await controller.withFileLock(missing, async () => 'captured-existing', {
      createParent: false,
    }),
    'captured-existing'
  );
});



test('a stable namespace census is revalidated without repeating recursive enumeration', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-team-fence-snapshot-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = new TeamOwnerStore(root, 'test-fence');
  const team = join(root, 'teams', 'test-fence');
  mkdirSync(join(team, 'nested', 'deeper'), { recursive: true });
  mkdirSync(join(root, 'tasks', 'test-fence', 'nested'), { recursive: true });
  const readdir = fs.readdirSync;
  let reads = 0;
  const mock = t.mock.method(fs, 'readdirSync', (...args: Parameters<typeof fs.readdirSync>) => {
    reads++;
    return readdir(...args);
  });
  syncBuiltinESMExports();
  try {
    store.fenced(() => {
      const completeCensus = reads;
      assert.ok(completeCensus > 0, 'the preflight performs the original complete recursive census');
      store.fenced(() => true);
      assert.equal(reads, completeCensus, 'the locked and nested rechecks use exact directory identities');
    });
    const previousTransaction = reads;
    store.fenced(() => true);
    assert.ok(reads > previousTransaction, 'a new top-level transaction always performs a fresh preflight');
  } finally {
    mock.mock.restore();
    syncBuiltinESMExports();
  }
});

test('one locked fence observes each outside directory once more under the lock, never twice', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-team-fence-cost-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = new TeamOwnerStore(root, 'test-fence');
  const team = join(root, 'teams', 'test-fence'), tasks = join(root, 'tasks', 'test-fence');
  mkdirSync(join(team, 'nested'), { recursive: true });
  mkdirSync(join(tasks, 'nested'), { recursive: true });
  const ancestors = [join(root, 'teams'), join(root, 'tasks')];
  for (let ancestor = root; dirname(ancestor) !== ancestor; ancestor = dirname(ancestor)) ancestors.push(ancestor);
  const lstats = new Map<string, number>(), readdirs = new Map<string, number>();
  const lstat = fs.lstatSync, readdir = fs.readdirSync;
  const note = (map: Map<string, number>, path: unknown) => {
    if (typeof path === 'string') map.set(path, (map.get(path) ?? 0) + 1);
  };
  const mocks = [
    t.mock.method(fs, 'lstatSync', (...args: Parameters<typeof fs.lstatSync>) => {
      note(lstats, args[0]);
      return lstat(...args);
    }),
    t.mock.method(fs, 'readdirSync', (...args: Parameters<typeof fs.readdirSync>) => {
      note(readdirs, args[0]);
      return readdir(...args);
    }),
  ];
  syncBuiltinESMExports();
  try {
    store.fenced(() => true);
    lstats.clear(); readdirs.clear();
    store.fenced(() => true);
    for (const ancestor of ancestors)
      assert.equal(lstats.get(ancestor), 2, 'shared ancestors: once at preflight, once under the lock');
    for (const owned of [join(team, 'nested'), join(tasks, 'nested')])
      assert.equal(lstats.get(owned), 3, 'owned outside tree: the preflight scan bracket and one locked check');
    for (const owned of [team, tasks])
      assert.equal(lstats.get(owned), 4, 'the walk to the owner, its scan bracket and one locked check');
    assert.equal(readdirs.get(team), 1, 'the Team tree is enumerated once');
    assert.equal(readdirs.get(tasks), 1, 'the Tasks tree is enumerated once');
    assert.equal(readdirs.get(store.directory), 2, 'the owner tree again only after the lock is published');
  } finally {
    for (const mock of mocks) mock.mock.restore();
    syncBuiltinESMExports();
  }
});

for (const stage of ['after-preflight', 'during-owner-rescan'] as const) {
  test(`foreign sibling changes preserve fresh ancestor observations without rescanning owned trees: ${stage}`, (t) => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-team-fence-sibling-')));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const store = new TeamOwnerStore(root, 'test-fence');
    const team = join(root, 'teams', 'test-fence');
    const tasks = join(root, 'tasks', 'test-fence');
    mkdirSync(join(team, 'nested'), { recursive: true });
    mkdirSync(join(tasks, 'nested'), { recursive: true });
    const parents = [root, join(root, 'teams'), join(root, 'tasks')];
    for (const parent of parents) backdate(parent);
    const watched = new Set(parents);
    for (let ancestor = dirname(root); dirname(ancestor) !== ancestor; ancestor = dirname(ancestor))
      watched.add(ancestor);
    const lock = join(store.directory, 'authority.lock');
    const reads = new Map<string, number>();
    let changed = false, teamScans = 0, taskScans = 0;
    const change = () => {
      changed = true;
      for (const parent of parents) mkdirSync(join(parent, 'TEST-foreign-sibling'));
    };
    const seam = store as unknown as {
      validateNamespace(snapshot?: unknown, lockHeld?: boolean): unknown;
    };
    const validate = seam.validateNamespace.bind(store);
    const readdir = fs.readdirSync, lstat = fs.lstatSync;
    const mocks = [
      t.mock.method(seam, 'validateNamespace', (snapshot?: unknown, lockHeld?: boolean) => {
        const result = validate(snapshot, lockHeld);
        if (stage === 'after-preflight' && !snapshot && !changed) change();
        return result;
      }),
      t.mock.method(fs, 'readdirSync', (...args: Parameters<typeof fs.readdirSync>) => {
        if (stage === 'during-owner-rescan' && args[0] === store.directory &&
            existsSync(lock) && !changed) change();
        if (args[0] === team) teamScans++;
        if (args[0] === tasks) taskScans++;
        return readdir(...args);
      }),
      t.mock.method(fs, 'lstatSync', (...args: Parameters<typeof fs.lstatSync>) => {
        const target = args[0];
        if (typeof target === 'string' && watched.has(target))
          reads.set(target, (reads.get(target) ?? 0) + 1);
        return lstat(...args);
      }),
    ];
    syncBuiltinESMExports();
    try {
      store.fenced(() => {
        const before = new Map(reads);
        store.fenced(() => true);
        for (const ancestor of watched)
          assert.ok((reads.get(ancestor) ?? 0) > (before.get(ancestor) ?? 0),
            'every captured ancestor is freshly observed by the nested guard');
      });
      assert.equal(changed, true);
      assert.equal(teamScans, 1, 'only the original Team preflight enumerates the owned subtree');
      assert.equal(taskScans, 1, 'only the original Tasks preflight enumerates the owned subtree');
      assert.equal(existsSync(lock), false);
      for (const parent of parents) assert.equal(existsSync(join(parent, 'TEST-foreign-sibling')), true);
    } finally {
      for (const mock of mocks) mock.mock.restore();
      syncBuiltinESMExports();
    }
  });
}

test('a replaced ancestor cannot alias the original contained authority root', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-team-fence-ancestor-alias-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = new TeamOwnerStore(root, 'test-fence');
  const teams = join(root, 'teams'), retired = join(root, 'TEST-retired-teams');
  const original = fs.lstatSync(store.directory, { bigint: true });
  const seam = store as unknown as {
    validateNamespace(snapshot?: unknown, lockHeld?: boolean): unknown;
  };
  const validate = seam.validateNamespace.bind(store);
  let replaced = false, entered = false;
  seam.validateNamespace = (snapshot?: unknown, lockHeld?: boolean) => {
    const result = validate(snapshot, lockHeld);
    if (!snapshot && !replaced) {
      replaced = true;
      renameSync(teams, retired);
      symlinkSync(retired, teams, process.platform === 'win32' ? 'junction' : 'dir');
      const aliased = fs.lstatSync(store.directory, { bigint: true });
      assert.equal(aliased.dev, original.dev); assert.equal(aliased.ino, original.ino);
    }
    return result;
  };
  try {
    assert.throws(() => store.fenced(() => { entered = true; }), { code: 'hold' });
    assert.equal(replaced, true); assert.equal(entered, false);
    assert.equal(existsSync(join(retired, 'test-fence', '.host-owner', 'authority.lock')), false);
  } finally {
    if (replaced) { rmSync(teams, { recursive: true, force: true }); renameSync(retired, teams); }
  }
});

test('a foreign symlink inserted after preflight is caught by the locked snapshot recheck', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-team-fence-snapshot-race-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = new TeamOwnerStore(root, 'test-fence');
  const team = join(root, 'teams', 'test-fence');
  const ambient = join(root, 'TEST-ambient');
  mkdirSync(ambient);
  backdate(team);
  const alias = join(team, 'TEST-foreign');
  const seam = store as unknown as { validateNamespace(snapshot?: unknown, lockHeld?: boolean): unknown };
  const validate = seam.validateNamespace.bind(store);
  let inserted = false;
  seam.validateNamespace = (snapshot?: unknown, lockHeld?: boolean) => {
    const result = validate(snapshot as never, lockHeld);
    if (!snapshot && !inserted) {
      inserted = true;
      symlinkSync(ambient, alias, process.platform === 'win32' ? 'junction' : 'dir');
    }
    return result;
  };
  let entered = false;
  assert.throws(() => store.fenced(() => { entered = true; }), { code: 'hold' });
  assert.equal(inserted, true);
  assert.equal(entered, false);
  assert.equal(existsSync(alias), true, 'the external symlink is refused, never traversed for a mutation');
  assert.equal(existsSync(join(store.directory, 'authority.lock')), false, 'the original lock is released');
  assert.deepEqual(fs.readdirSync(ambient), []);
});


test('a foreign symlink inserted into the lock-owned namespace is caught by its scoped rescan', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-team-fence-owner-snapshot-race-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = new TeamOwnerStore(root, 'test-fence');
  const ambient = join(root, 'TEST-ambient');
  mkdirSync(ambient);
  const alias = join(store.directory, 'TEST-foreign');
  const seam = store as unknown as { validateNamespace(snapshot?: unknown, lockHeld?: boolean): unknown };
  const validate = seam.validateNamespace.bind(store);
  let inserted = false;
  seam.validateNamespace = (snapshot?: unknown, lockHeld?: boolean) => {
    const result = validate(snapshot as never, lockHeld);
    if (!snapshot && !inserted) {
      inserted = true;
      symlinkSync(ambient, alias, process.platform === 'win32' ? 'junction' : 'dir');
    }
    return result;
  };
  let entered = false;
  assert.throws(() => store.fenced(() => { entered = true; }), { code: 'hold' });
  assert.equal(inserted, true);
  assert.equal(entered, false);
  assert.equal(existsSync(alias), true);
  assert.equal(existsSync(join(store.directory, 'authority.lock')), false);
  assert.deepEqual(fs.readdirSync(ambient), []);
});


test('a valid namespace change after preflight triggers a full recheck before admission', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-team-fence-valid-snapshot-race-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = new TeamOwnerStore(root, 'test-fence');
  const tasks = join(root, 'tasks', 'test-fence');
  const seam = store as unknown as { validateNamespace(snapshot?: unknown, lockHeld?: boolean): unknown };
  const validate = seam.validateNamespace.bind(store);
  let created = false;
  seam.validateNamespace = (snapshot?: unknown, lockHeld?: boolean) => {
    const result = validate(snapshot as never, lockHeld);
    if (!snapshot && !created) {
      created = true;
      mkdirSync(tasks, { recursive: true });
      fs.writeFileSync(join(tasks, 'TEST-original.json'), '{}', { flag: 'wx' });
    }
    return result;
  };
  let entered = false;
  store.fenced(() => { entered = true; });
  assert.equal(created, true);
  assert.equal(entered, true);
  assert.equal(fs.readFileSync(join(tasks, 'TEST-original.json'), 'utf8'), '{}');
});


test('a replaced lock-owned root is refused even when the replacement is a real directory', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-team-fence-owner-root-race-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = new TeamOwnerStore(root, 'test-fence');
  const retired = store.directory + '.retired';
  const seam = store as unknown as {
    validateNamespace(snapshot?: unknown, lockHeld?: boolean): unknown;
  };
  const validate = seam.validateNamespace.bind(store);
  let replaced = false;
  seam.validateNamespace = (snapshot?: unknown, lockHeld?: boolean) => {
    const result = validate(snapshot as never, lockHeld);
    if (!snapshot && !replaced) {
      replaced = true;
      renameSync(store.directory, retired);
      mkdirSync(store.directory);
    }
    return result;
  };
  let entered = false;
  assert.throws(() => store.fenced(() => { entered = true; }), { code: 'hold' });
  assert.equal(replaced, true);
  assert.equal(entered, false);
  assert.equal(existsSync(retired), true);
  assert.equal(existsSync(join(store.directory, 'authority.lock')), false);
});

test('a nested fallback cannot adopt a replacement of the held authority root', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-team-fence-nested-root-race-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = new TeamOwnerStore(root, 'test-fence');
  const retired = store.directory + '.retired';
  const lock = join(store.directory, 'authority.lock');
  let entered = false;
  store.fenced(() => {
    assert.equal(existsSync(lock), true);
    renameSync(store.directory, retired);
    mkdirSync(store.directory);
    try {
      assert.throws(() => store.fenced(() => { entered = true; }), { code: 'hold' });
      assert.equal(entered, false);
      assert.equal(existsSync(join(retired, 'authority.lock')), true);
      assert.deepEqual(fs.readdirSync(store.directory), []);
    } finally {
      rmSync(store.directory, { recursive: true });
      renameSync(retired, store.directory);
    }
  });
  assert.equal(existsSync(lock), false);
  assert.equal(store.fenced(() => true), true);
});

test('a pre-existing foreign Team or tasks subtree is refused before publishing the authority lock', (t) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-team-fence-preflight-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = new TeamOwnerStore(root, 'test-fence');
  const team = join(root, 'teams', 'test-fence');
  const tasks = join(root, 'tasks', 'test-fence');
  const ambient = join(root, 'TEST-ambient');
  mkdirSync(tasks, { recursive: true });
  mkdirSync(ambient);
  const lock = join(store.directory, 'authority.lock');
  let publications = 0;
  const link = fs.linkSync;
  const mock = t.mock.method(fs, 'linkSync', (...args: Parameters<typeof fs.linkSync>) => {
    const result = link(...args);
    if (args[1] === lock) publications++;
    return result;
  });
  syncBuiltinESMExports();
  try {
    assert.equal(store.fenced(() => true), true);
    assert.equal(publications, 1, 'positive control observes the real controller lock publication');
    for (const directory of [team, tasks]) {
      const alias = join(directory, 'TEST-foreign');
      symlinkSync(ambient, alias, process.platform === 'win32' ? 'junction' : 'dir');
      let entered = false;
      const before: number = publications;
      try {
        assert.throws(() => store.fenced(() => { entered = true; }), { code: 'hold' });
        assert.equal(entered, false);
        assert.equal(publications, before, 'pre-existing foreign subtree must not reach lock publication');
        assert.equal(existsSync(lock), false);
        assert.deepEqual(fs.readdirSync(ambient), []);
      } finally {
        rmSync(alias, { recursive: true });
      }
      assert.equal(store.fenced(() => true), true);
      assert.equal(publications, before + 1, 'fresh valid namespace still obtains the original lock');
    }
  } finally {
    mock.mock.restore();
    syncBuiltinESMExports();
  }
});

for (const [name, initiallyMissing, foreign] of [
  ['existing-tasks-foreign', false, true],
  ['missing-tasks-foreign', true, true],
  ['existing-tasks-valid', false, false],
  ['missing-tasks-valid', true, false],
] as const) {
  test(`a Tasks change during the lock-owned rescan is rechecked: ${name}`, (t) => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-team-fence-rescan-race-')));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const store = new TeamOwnerStore(root, 'test-fence');
    const tasks = join(root, 'tasks', 'test-fence');
    const nested = join(tasks, 'nested');
    const ambient = join(root, 'TEST-ambient');
    const lock = join(store.directory, 'authority.lock');
    mkdirSync(ambient);
    mkdirSync(join(root, 'tasks'));
    if (!initiallyMissing) {
      mkdirSync(nested, { recursive: true });
      backdate(nested);
    }
    const changed = join(initiallyMissing ? tasks : nested, 'TEST-entry');
    const readdir = fs.readdirSync;
    let inserted = false;
    let entered = false;
    let taskScansAfterChange = 0;
    const mock = t.mock.method(fs, 'readdirSync', (...args: Parameters<typeof fs.readdirSync>) => {
      if (args[0] === store.directory && existsSync(lock) && !inserted) {
        inserted = true;
        if (initiallyMissing) mkdirSync(tasks);
        if (foreign) symlinkSync(ambient, changed, process.platform === 'win32' ? 'junction' : 'dir');
        else fs.writeFileSync(changed, '{}', { flag: 'wx' });
      }
      if (inserted && args[0] === tasks) taskScansAfterChange++;
      return readdir(...args);
    });
    syncBuiltinESMExports();
    try {
      const enter = () => store.fenced(() => { entered = true; });
      if (foreign) assert.throws(enter, { code: 'hold' });
      else enter();
      assert.equal(inserted, true, 'change occurred inside the locked namespace enumeration');
      assert.equal(entered, !foreign);
      assert.ok(taskScansAfterChange > 0, 'a complete census observes the changed Tasks subtree');
      assert.equal(existsSync(lock), false, 'the original authority lock is released');
      assert.equal(existsSync(changed), true);
      if (foreign) assert.deepEqual(fs.readdirSync(ambient), []);
      else assert.equal(fs.readFileSync(changed, 'utf8'), '{}');
    } finally {
      mock.mock.restore();
      syncBuiltinESMExports();
    }
  });
}
