import assert from 'node:assert/strict';
import fs, { mkdtempSync, realpathSync, readFileSync, rmSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { createFilesystemTeamOwner as createOwner } from '../dist/adapters/team/createFilesystemTeamOwner.js';
import { FileRuntimeStore } from '../dist/adapters/runtime/FileRuntimeStore.js';
import { RuntimeOwner } from '../dist/runtime/RuntimeOwner.js';
import { TeamOwnerStore } from '../dist/adapters/team/TeamOwnerStore.js';
import { TeamOwnerError } from '../dist/team/contracts.js';
import { TeamRuntimeRegistration } from '../dist/team/TeamRuntimeRegistration.js';
import { TeamRosterTransitions } from '../dist/team/TeamRosterTransitions.js';
import { FileTeamRuntimeBindings } from '../dist/adapters/team/FileTeamRuntimeBindings.js';

import type { FilesystemTeamOwnerOptions } from '../dist/adapters/team/createFilesystemTeamOwner.js';
import type { DeliveryIntent } from '../dist/team/contracts.js';
import type { OwnerState } from '../dist/team/ownerState.js';
import type { RegisterTeamRuntime } from '../dist/team/runtimeRegistrationContracts.js';
import type { TestContext } from 'node:test';

const code = (expected: string) => (error: unknown) =>
  error instanceof TeamOwnerError && error.code === expected;
function fixture(t: TestContext, edit?: (options: FilesystemTeamOwnerOptions) => void) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-runtime-registration-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const binding = { backendId: 'TEST-backend', teamId: 'TEST-team', teamName: 'test-registration' };
  const store = new TeamOwnerStore(root, binding.teamName);
  const options: FilesystemTeamOwnerOptions = {
    root,
    binding,
    store,
    savedSettings: { cwd: '/TEST/project', model: 'TEST-configured', skipPermissions: false },
    members: [
      { memberId: 'lead-id', name: 'captain', role: 'lead' },
      {
        memberId: 'worker-id',
        name: 'worker',
        role: 'member',
        settings: { workflow: 'TEST-preserve' },
      },
    ],
    grants: [
      {
        principalId: 'human',
        memberName: 'user',
        permissions: ['read', 'admin', 'task.write', 'message.write'],
      },
      {
        principalId: 'bootstrap-agent',
        memberName: 'worker',
        permissions: ['read', 'task.write', 'message.write'],
      },
      { principalId: 'other-admin', memberName: 'user', permissions: ['read', 'admin'] },
    ],
    assertRosterEditable: () => {},
  };
  edit?.(options);
  const owner = createOwner(options),
    human = owner.connect('human');
  const request = (suffix = 'one'): RegisterTeamRuntime => ({
    commandId: `TEST-register-${suffix}`,
    expectedRevision: human.readRoster().revision,
    launchId: `TEST-launch-${suffix}`,
    members: human.readRoster().members.map((member) => ({
      memberId: member.memberId,
      principalId: `TEST-agent-${suffix}-${member.memberId}`,
      delivery: {
        ...binding,
        runId: `TEST-launch-${suffix}`,
        memberId: member.memberId,
        generation: '1',
      },
    })),
  });
  return {
    root,
    options,
    store,
    owner,
    human,
    request,
    state: () => store.read<OwnerState>('state.json')!,
    config: () => readFileSync(join(root, 'teams', binding.teamName, 'config.json'), 'utf8'),
  };
}

test('runtime registration atomically replaces only native bindings/grants, retaining product choices and original receipts', (t) => {
  const f = fixture(t);
  const initial = f.human.readRoster(),
    config = f.config();
  const first = f.request(),
    receipt = f.owner.registerRuntime('human', first);
  assert.deepEqual(receipt, {
    commandId: first.commandId,
    configurationRevision: initial.revision,
    launchId: first.launchId,
  });
  assert.deepEqual(f.human.readRoster(), initial);
  assert.equal(f.config(), config);
  assert.deepEqual(f.owner.runtimeCapture('human'), { ...receipt, members: first.members });
  assert.deepEqual(f.owner.runtimeCaptures('human'), [{ ...receipt, members: first.members }]);
  assert.equal('registerRuntime' in f.human, false);
  assert.equal(f.state().grants.find((grant) => grant.principalId === 'human')!.revoked, undefined);
  assert.equal(
    f.state().grants.find((grant) => grant.principalId === 'other-admin')!.revoked,
    undefined
  );
  assert.equal(
    f.state().grants.find((grant) => grant.principalId === 'bootstrap-agent')!.revoked,
    true
  );
  for (const member of first.members) {
    assert.deepEqual(
      f.state().members.find((row) => row.memberId === member.memberId)!.delivery,
      member.delivery
    );
    assert.deepEqual(
      f.state().grants.find((row) => row.principalId === member.principalId)!.permissions,
      ['read', 'task.write', 'message.write', 'process.write']
    );
    assert.ok(f.owner.connect(member.principalId).readRoster());
    const { teamName: _name, ...binding } = member.delivery;
    assert.equal(f.owner.hasRuntimeCapture('human', binding), true);
  }
  const second = f.request('two');
  f.owner.registerRuntime('human', second);
  assert.equal(f.owner.runtimeCapture('human')!.launchId, second.launchId);
  assert.equal(f.owner.runtimeCaptures('human').length, 2);
  assert.throws(
    () => f.owner.connect(first.members[0]!.principalId).readRoster(),
    code('forbidden')
  );
  assert.deepEqual(createOwner(f.options).registerRuntime('human', first), receipt);
  f.human.replaceRoster({
    commandId: 'TEST-product-edit',
    expectedRevision: initial.revision,
    members: [{ name: 'worker', model: 'TEST-new' }],
  });
  assert.equal(f.owner.runtimeCapture('human'), undefined);
  assert.equal(f.owner.runtimeCaptures('human').length, 2);
  assert.deepEqual(
    f.owner.registerRuntime('human', first),
    receipt,
    'replay precedes current product CAS'
  );
  f.human.revoke('human');
  assert.throws(() => f.owner.registerRuntime('human', first), code('forbidden'));
});

test('wrong membership, bindings, reused principals/runs and changed command payload cannot partially register', (t) => {
  const f = fixture(t);
  const original = f.request(),
    before = f.state(),
    config = f.config();
  const invalid: ((input: RegisterTeamRuntime) => void)[] = [
    (input) => {
      input.members.pop();
    },
    (input) => {
      input.members[1]!.memberId = 'unknown';
    },
    (input) => {
      input.members[1]!.memberId = input.members[0]!.memberId;
    },
    (input) => {
      input.members[1]!.delivery.backendId = 'FOREIGN';
    },
    (input) => {
      input.members[1]!.delivery.teamName = 'FOREIGN';
    },
    (input) => {
      input.members[1]!.delivery.memberId = 'FOREIGN';
    },
    (input) => {
      input.members[1]!.delivery.runId = 'FOREIGN';
    },
  ];
  for (const change of invalid) {
    const input = structuredClone(original);
    change(input);
    assert.throws(() => f.owner.registerRuntime('human', input), code('invalid'));
    assert.deepEqual(f.state(), before);
    assert.equal(f.config(), config);
  }
  for (const principalId of ['human', 'other-admin', 'bootstrap-agent']) {
    const input = structuredClone(original);
    input.members[0]!.principalId = principalId;
    assert.throws(() => f.owner.registerRuntime('human', input), code('conflict'));
    assert.deepEqual(f.state(), before);
  }
  const stale = { ...original, expectedRevision: '0'.repeat(64) };
  assert.throws(() => f.owner.registerRuntime('human', stale), code('conflict'));
  assert.throws(() => f.owner.registerRuntime('bootstrap-agent', original), code('forbidden'));
  const privateInput = {
    ...original,
    environment: { TOKEN: 'TEST-private' },
  } as RegisterTeamRuntime;
  assert.throws(() => f.owner.registerRuntime('human', privateInput), code('invalid'));
  f.owner.registerRuntime('human', original);
  const registered = f.state();
  assert.throws(
    () => f.owner.registerRuntime('human', { ...original, launchId: 'changed' }),
    code('conflict')
  );
  const reuse = f.request('two');
  reuse.members[0]!.principalId = original.members[0]!.principalId;
  assert.throws(() => f.owner.registerRuntime('human', reuse), code('conflict'));
  const sameRun = f.request('two');
  sameRun.launchId = original.launchId;
  assert.throws(() => f.owner.registerRuntime('human', sameRun), code('conflict'));
  assert.deepEqual(f.state(), registered);
});

for (const proof of ['live', 'unknown', 'async'] as const)
  test(`runtime registration refuses ${proof} custody proof without a partial publication`, (t) => {
    const f = fixture(t, (options) => {
      options.assertRosterEditable =
        proof === 'async'
          ? async () => {}
          : () => {
              throw new TeamOwnerError('hold');
            };
    });
    const before = f.state(),
      config = f.config();
    assert.throws(() => f.owner.registerRuntime('human', f.request()), code('hold'));
    assert.deepEqual(f.state(), before);
    assert.equal(f.config(), config);
  });

test('runtime registration rechecks current authority and configuration after the synchronous proof', (t) => {
  let revoke = () => {};
  const f = fixture(t, (options) => {
    options.assertRosterEditable = () => revoke();
  });
  revoke = () => f.human.revoke('human');
  assert.throws(() => f.owner.registerRuntime('human', f.request()), code('forbidden'));
  assert.equal(f.state().runtimeCaptures, undefined);
});

test('lost state acknowledgement reopens the exact capture without another proof or grant publication', (t) => {
  const f = fixture(t);
  const input = f.request(),
    write = f.store.write.bind(f.store);
  f.store.write = (name, value) => {
    write(name, value);
    if (name === 'state.json' && (value as OwnerState).runtimeCaptures?.length)
      throw new Error('TEST-ack-lost');
  };
  assert.throws(() => f.owner.registerRuntime('human', input), /TEST-ack-lost/);
  f.store.write = write;
  const before = f.state();
  const reopened = createOwner({
    ...f.options,
    assertRosterEditable: () => {
      throw new Error('must-not-repeat-proof');
    },
  });
  assert.deepEqual(reopened.registerRuntime('human', input), {
    commandId: input.commandId,
    configurationRevision: input.expectedRevision,
    launchId: input.launchId,
  });
  assert.deepEqual(f.state(), before);
});

test('runtime registration command IDs share the existing task/roster namespace', (t) => {
  const f = fixture(t);
  f.human.execute({
    commandId: 'TEST-task',
    operation: 'task.create',
    payload: { subject: 'TEST preserve' },
  });
  assert.throws(
    () => f.owner.registerRuntime('human', { ...f.request(), commandId: 'TEST-task' }),
    code('conflict')
  );
  f.human.replaceRoster({
    commandId: 'TEST-roster',
    expectedRevision: f.human.readRoster().revision,
    members: [{ name: 'worker', workflow: 'TEST-preserve' }],
  });
  assert.throws(
    () => f.owner.registerRuntime('human', { ...f.request(), commandId: 'TEST-roster' }),
    code('conflict')
  );
  const input = f.request();
  f.owner.registerRuntime('human', input);
  assert.throws(
    () =>
      f.human.execute({
        commandId: input.commandId,
        operation: 'task.create',
        payload: { subject: 'TEST forbidden collision' },
      }),
    code('conflict')
  );
});

test('a product edit during release proof rejects the older registration CAS', (t) => {
  let edit = () => {};
  const f = fixture(t, (options) => {
    options.assertRosterEditable = () => edit();
  });
  const input = f.request();
  edit = () => {
    edit = () => {};
    f.human.replaceRoster({
      commandId: 'TEST-proof-product-edit',
      expectedRevision: input.expectedRevision,
      members: [{ name: 'worker', model: 'TEST-newer-config' }],
    });
  };
  assert.throws(() => f.owner.registerRuntime('human', input), code('conflict'));
  assert.equal(f.state().runtimeCaptures, undefined);
  assert.equal(f.state().members[1]!.settings!.model, 'TEST-newer-config');
});

test('detached runtime history still requires an explicit release proof for new registration', (t) => {
  const f = fixture(t);
  f.owner.registerRuntime('human', f.request());
  f.human.replaceRoster({
    commandId: 'TEST-detach',
    expectedRevision: f.human.readRoster().revision,
    members: [{ name: 'worker', model: 'TEST-changed' }],
  });
  const input = f.request('two'),
    before = f.state();
  const { assertRosterEditable: _proof, ...withoutProof } = f.options;
  const unproven = createOwner(withoutProof);
  assert.ok(before.members.every((member) => !member.delivery));
  assert.throws(() => unproven.registerRuntime('human', input), code('hold'));
  assert.deepEqual(f.state(), before);
});

test('registration revokes an old bootstrap agent admin bound to native delivery, preserving operator and unbound admin grants', (t) => {
  const f = fixture(t, (options) => {
    options.members[0]!.delivery = {
      ...options.binding,
      runId: 'TEST-bootstrap-run',
      memberId: 'lead-id',
      generation: '1',
    };
    options.grants.push(
      {
        principalId: 'bootstrap-lead-admin',
        memberName: 'captain',
        permissions: ['read', 'admin', 'task.write', 'message.write'],
      },
      { principalId: 'unbound-admin', memberName: 'worker', permissions: ['read', 'admin'] }
    );
    // The actual trusted operator may also have a member-labelled admin grant.
    options.grants[0]!.memberName = 'captain';
  });
  f.owner.registerRuntime('human', f.request());
  assert.equal(
    f.state().grants.find((grant) => grant.principalId === 'bootstrap-lead-admin')!.revoked,
    true
  );
  assert.throws(() => f.owner.connect('bootstrap-lead-admin').readRoster(), code('forbidden'));
  assert.ok(f.owner.connect('human').readRoster());
  assert.ok(f.owner.connect('other-admin').readRoster());
  assert.ok(f.owner.connect('unbound-admin').readRoster());
});

test('corrupt runtime capture history blocks ordinary Team reads and mutations', (t) => {
  const f = fixture(t);
  f.owner.registerRuntime('human', f.request());
  const state = f.state();
  state.runtimeCaptures![0]!.fingerprint = '0'.repeat(64);
  f.store.write('state.json', state);
  assert.throws(() => f.human.readRoster(), code('hold'));
  assert.throws(
    () =>
      f.human.execute({
        commandId: 'TEST-corrupt-write',
        operation: 'task.create',
        payload: { subject: 'TEST-no-write' },
      }),
    code('hold')
  );
  assert.deepEqual(f.state(), state);
});

test('launch workspace preflight reuses registration guards and publishes neither grants nor receipts', (t) => {
  let released = true;
  const f = fixture(t, (options) => {
    options.assertRosterEditable = () => {
      if (!released) throw new TeamOwnerError('hold');
    };
  });
  const input = f.request(),
    before = f.state(),
    config = f.config();
  const proof = f.owner.assertRuntimeRegistration('human', input);
  assert.match(proof, /^[a-f0-9]{64}$/);
  assert.equal(f.owner.assertRuntimeRegistration('human', input), proof);
  assert.notEqual(
    f.owner.assertRuntimeRegistration('other-admin', input),
    proof,
    'the original operator is part of admission'
  );
  assert.deepEqual(f.state(), before);
  assert.equal(f.config(), config);
  assert.equal('assertRuntimeRegistration' in f.human, false);
  released = false;
  assert.throws(() => f.owner.assertRuntimeRegistration('human', input), code('hold'));
  assert.deepEqual(f.state(), before);
  released = true;
  f.human.revoke('human');
  assert.throws(() => f.owner.assertRuntimeRegistration('human', input), code('forbidden'));
  assert.equal(f.state().runtimeCaptures, undefined);
});

test('only never-captured owners without original delivery roots publish the offline declaration', (t) => {
  const f = fixture(t);
  const read = () => f.human.readSnapshot() as { runtimeNeverLaunched?: true };
  assert.equal(read().runtimeNeverLaunched, true);
  f.owner.registerRuntime('human', f.request());
  assert.equal(read().runtimeNeverLaunched, undefined);
  f.human.replaceRoster({
    commandId: 'TEST-history-not-current',
    expectedRevision: f.human.readRoster().revision,
    members: [{ name: 'worker', model: 'TEST-new' }],
  });
  assert.equal(f.owner.runtimeCapture('human'), undefined);
  assert.equal(
    read().runtimeNeverLaunched,
    undefined,
    'retained original obligations are not known offline'
  );
  assert.equal(
    (createOwner(f.options).connect('human').readSnapshot() as { runtimeNeverLaunched?: true })
      .runtimeNeverLaunched,
    undefined
  );
  const bound = fixture(t, (options) => {
    options.members[1]!.delivery = {
      ...options.binding,
      runId: 'TEST-original',
      memberId: options.members[1]!.memberId,
      generation: '1',
    };
  });
  assert.equal(
    (bound.human.readSnapshot() as { runtimeNeverLaunched?: true }).runtimeNeverLaunched,
    undefined
  );
  bound.human.replaceRoster({
    commandId: 'TEST-retire-original-binding',
    expectedRevision: bound.human.readRoster().revision,
    members: [{ name: 'replacement' }],
  });
  assert.equal(
    bound.state().members.some((member) => member.delivery),
    false
  );
  assert.equal(
    bound.state().removedMembers?.some((member) => member.delivery),
    true
  );
  assert.equal(
    (bound.human.readSnapshot() as { runtimeNeverLaunched?: true }).runtimeNeverLaunched,
    undefined
  );
});

test('same-member direct binding settings edit cannot recreate no-history proof on reopen', (t) => {
  const f = fixture(t, (options) => {
    options.members[1]!.delivery = {
      ...options.binding,
      runId: 'TEST-original',
      memberId: options.members[1]!.memberId,
      generation: '1',
    };
  });
  const before = f.human.readRoster().members.find((member) => member.name === 'worker')!;
  assert.equal(f.state().runtimeNeverLaunched, undefined);
  f.human.replaceRoster({
    commandId: 'TEST-same-worker-settings',
    expectedRevision: f.human.readRoster().revision,
    members: [{ name: 'worker', model: 'TEST-changed' }],
  });
  const after = f.human.readRoster().members.find((member) => member.name === 'worker')!;
  assert.equal(after.memberId, before.memberId);
  assert.equal(f.state().runtimeCaptures?.length ?? 0, 0);
  assert.equal(
    f.state().members.some((member) => member.delivery),
    false
  );
  assert.equal(f.state().removedMembers?.some((member) => member.delivery) ?? false, false);
  assert.equal(
    (f.human.readSnapshot() as { runtimeNeverLaunched?: true }).runtimeNeverLaunched,
    undefined
  );
  // Reopening accepts bootstrap options with the same binding, not immutable seed membership.
  const currentOptions = {
    ...f.options,
    members: f.options.members.map(({ delivery: _old, ...member }) => member),
  };
  assert.equal(
    (createOwner(currentOptions).connect('human').readSnapshot() as { runtimeNeverLaunched?: true })
      .runtimeNeverLaunched,
    undefined
  );
});

test('fresh product-only edits retain creation proof but old persisted missing proof stays UNKNOWN', (t) => {
  const f = fixture(t);
  f.human.replaceRoster({
    commandId: 'TEST-save-only-settings',
    expectedRevision: f.human.readRoster().revision,
    members: [{ name: 'worker', model: 'TEST-saved' }],
  });
  assert.equal(
    (createOwner(f.options).connect('human').readSnapshot() as { runtimeNeverLaunched?: true })
      .runtimeNeverLaunched,
    true
  );
  const old = f.state();
  delete old.runtimeNeverLaunched;
  f.store.write('state.json', old); // Exact old-version state: absence is not a creation proof.
  assert.equal(
    (createOwner(f.options).connect('human').readSnapshot() as { runtimeNeverLaunched?: true })
      .runtimeNeverLaunched,
    undefined
  );
});

function observeOwnerStateReads(t: TestContext, f: ReturnType<typeof fixture>) {
  const path = join(f.store.directory, 'state.json');
  // Distinct valid bytes make the first observation cold without replacing any authority.
  const text = readFileSync(path, 'utf8') + '\n';
  fs.writeFileSync(path, text);
  const counts = { fileReads: 0, parses: 0, validations: 0, recoveries: 0, bindings: 0 };
  const parse = JSON.parse, readFile = fs.readFileSync;
  const validate = TeamRuntimeRegistration.prototype.validate;
  const recover = TeamRosterTransitions.prototype.recover;
  const current = FileTeamRuntimeBindings.prototype.current;
  const mocks = [
    t.mock.method(JSON, 'parse', (...args: Parameters<typeof parse>) => {
      if (args[0] === text) counts.parses++;
      return parse(...args);
    }),
    t.mock.method(fs, 'readFileSync', (...args: Parameters<typeof readFile>) => {
      if (args[0] === path) counts.fileReads++;
      return readFile(...args);
    }),
    t.mock.method(TeamRuntimeRegistration.prototype, 'validate', function (this: TeamRuntimeRegistration, state: OwnerState) {
      counts.validations++;
      return validate.call(this, state);
    }),
    t.mock.method(TeamRosterTransitions.prototype, 'recover', function (this: TeamRosterTransitions, state: OwnerState) {
      counts.recoveries++;
      return recover.call(this, state);
    }),
    t.mock.method(FileTeamRuntimeBindings.prototype, 'current', function (this: FileTeamRuntimeBindings, ...args: Parameters<typeof current>) {
      counts.bindings++;
      return current.apply(this, args);
    }),
  ];
  syncBuiltinESMExports();
  t.after(() => { for (const mock of mocks) mock.mock.restore(); syncBuiltinESMExports(); });
  const read = (principal = 'human') => f.owner.withLaunchAuthority(principal, 'read', revision => revision);
  return { path, text, counts, read };
}

test('warm OwnerState bytes retain fresh parsing, file, recovery and binding reads without repeated validation', t => {
  const f = fixture(t);
  f.owner.registerRuntime('human', f.request());
  const observed = observeOwnerStateReads(t, f);
  assert.equal(observed.read(), 1);
  assert.equal(observed.read(), 1);
  assert.deepEqual(observed.counts, {
    fileReads: 2, parses: 2, validations: 1, recoveries: 2, bindings: 4,
  }, 'only pure registration validation is reused; every physical read, parse and later guard runs');
});

test('a warm OwnerState observes actual grant revocation and validates restored original bytes afresh', t => {
  const f = fixture(t), observed = observeOwnerStateReads(t, f);
  assert.equal(observed.read('bootstrap-agent'), 1);
  f.human.revoke('bootstrap-agent');
  assert.throws(() => observed.read('bootstrap-agent'), code('forbidden'));
  fs.writeFileSync(observed.path, observed.text);
  const before = observed.counts.parses, validationBefore = observed.counts.validations;
  assert.equal(observed.read('bootstrap-agent'), 1);
  assert.equal(observed.counts.validations, validationBefore + 1);
  assert.equal(observed.counts.parses, before + 1,
    'returning to earlier bytes must not reuse a row discarded after a different publication');
});

test('a rejected state write cannot carry mutated nested grants into a later validated OwnerState', t => {
  const f = fixture(t), observed = observeOwnerStateReads(t, f);
  assert.equal(observed.read('other-admin'), 1);
  const write = f.store.write.bind(f.store), failure = new Error('TEST-state-write-refused');
  const blocked = t.mock.method(f.store, 'write', (name: string, value: unknown) => {
    if (name === 'state.json') throw failure;
    write(name, value);
  });
  assert.throws(() => f.human.revoke('other-admin'), error => error === failure);
  blocked.mock.restore();
  assert.equal(observed.read('other-admin'), 1,
    'the real revoke mutated only its fresh state result, never the next parsed grant');
  assert.equal(readFileSync(observed.path, 'utf8'), observed.text);
});

test('missing, malformed, foreign and corrupt OwnerState bytes invalidate warm decoding before restored reads', t => {
  const f = fixture(t);
  f.owner.registerRuntime('human', f.request());
  const original = f.state(), observed = observeOwnerStateReads(t, f);
  observed.read();
  for (const mode of ['missing', 'json', 'foreign', 'history'] as const) {
    if (mode === 'missing') fs.unlinkSync(observed.path);
    else if (mode === 'json') fs.writeFileSync(observed.path, '{');
    else {
      const changed = structuredClone(original);
      if (mode === 'foreign') changed.binding.teamId = 'TEST-foreign';
      else changed.runtimeCaptures![0]!.fingerprint = '0'.repeat(64);
      fs.writeFileSync(observed.path, JSON.stringify(changed));
    }
    assert.throws(() => observed.read(), code('hold'), mode);
    fs.writeFileSync(observed.path, observed.text);
    const before = observed.counts.parses, validationBefore = observed.counts.validations;
    assert.equal(observed.read(), 1);
    assert.equal(observed.counts.validations, validationBefore + 1);
    assert.equal(observed.counts.parses, before + 1,
      mode + ': a failed observation discards the prior pure validation entry');
  }
});

test('an outer state-reader failure discards a successful actual same-owner reentrant decode', t => {
  const f = fixture(t), observed = observeOwnerStateReads(t, f);
  const read = f.store.read.bind(f.store), failure = new Error('TEST-state-outer-read');
  let fail = false, inside = false;
  t.mock.method(f.store, 'read', <T>(name: string, decode?: (text: string) => T): T | undefined => {
    const value = read<T>(name, decode);
    if (name === 'state.json' && fail && !inside) {
      inside = true;
      try { assert.equal(observed.read(), 1); } finally { inside = false; }
      throw failure;
    }
    return value;
  });
  observed.read(); fail = true;
  assert.throws(() => observed.read(), error => error === failure);
  const before = observed.counts.parses, validationBefore = observed.counts.validations; fail = false;
  assert.equal(observed.read(), 1);
  assert.equal(observed.counts.validations, validationBefore + 1);
  assert.equal(observed.counts.parses, before + 1,
    'the failed outer read must also discard the successful nested decode');
});

test('stores ignoring the state decoder stay uncached and only the actual final opaque token is accepted', t => {
  const f = fixture(t), observed = observeOwnerStateReads(t, f);
  const read = f.store.read.bind(f.store);
  const ignored = t.mock.method(f.store, 'read', <T>(name: string, _decode?: (text: string) => T): T | undefined =>
    read<T>(name));
  assert.equal(observed.read(), 1); assert.equal(observed.read(), 1);
  assert.deepEqual({ parses: observed.counts.parses, validations: observed.counts.validations },
    { parses: 2, validations: 2 }, 'ordinary custom-store results retain full validation');
  ignored.mock.restore();
  observed.read();
  for (const mode of ['cloned', 'earlier'] as const) {
    const replaced = t.mock.method(f.store, 'read', <T>(name: string, decode?: (text: string) => T): T | undefined => {
      if (name !== 'state.json' || !decode) return read<T>(name, decode);
      return read<T>(name, text => {
        const first = decode(text);
        assert.ok(first && typeof first === 'object');
        assert.equal(Object.isFrozen(first), true);
        assert.deepEqual(Object.keys(first), [], 'the store receives no parsed state alias');
        if (mode === 'cloned') return structuredClone(first);
        const last = decode(text);
        assert.notEqual(first, last, 'each decoder invocation has a distinct token');
        return first;
      });
    });
    assert.throws(() => observed.read(), code('hold'), mode);
    replaced.mock.restore();
    const before = observed.counts.parses, validationBefore = observed.counts.validations;
    assert.equal(observed.read(), 1);
    assert.equal(observed.counts.validations, validationBefore + 1);
    assert.equal(observed.counts.parses, before + 1);
  }
});

test('a failed real recovery cannot poison nested runtime captures on the next unchanged physical read', t => {
  const f = fixture(t);
  f.owner.registerRuntime('human', f.request());
  const expected = f.owner.runtimeCaptures('human');
  const recover = TeamRosterTransitions.prototype.recover;
  const observed = observeOwnerStateReads(t, f);
  assert.equal(observed.read(), 1);
  const failure = new Error('TEST-recovery-after-capture-mutation');
  const interrupted = t.mock.method(TeamRosterTransitions.prototype, 'recover',
    function (this: TeamRosterTransitions, state: OwnerState) {
      recover.call(this, state);
      const capture = state.runtimeCaptures?.[0];
      assert.ok(capture);
      capture.members[0]!.delivery.generation = 'TEST-unpublished-generation';
      throw failure;
    });
  assert.throws(() => observed.read(), error => error === failure);
  interrupted.mock.restore();
  assert.equal(readFileSync(observed.path, 'utf8'), observed.text);
  const before = observed.counts.fileReads;
  assert.equal(observed.read(), 1);
  assert.equal(observed.counts.fileReads, before + 1);
  assert.deepEqual(f.owner.runtimeCaptures('human'), expected,
    'a failed operation may mutate only its fresh state result, never the next parsed captures');
});


test('OwnerState canonical binding comparisons preserve key order independence before actual recovery', t => {
  const f = fixture(t);
  f.owner.registerRuntime('human', f.request());
  const original = f.state(), observed = observeOwnerStateReads(t, f);
  const reordered = { ...original, binding: {
    teamName: original.binding.teamName,
    teamId: original.binding.teamId,
    backendId: original.binding.backendId,
  } };
  const text = JSON.stringify(reordered);
  fs.writeFileSync(observed.path, text);
  assert.equal(observed.read(), 1);
  assert.equal(observed.read(), 1);
  for (const key of ['backendId', 'teamId', 'teamName'] as const) {
    const changed = structuredClone(reordered);
    changed.binding[key] += '-TEST-foreign';
    fs.writeFileSync(observed.path, JSON.stringify(changed));
    const recoveries = observed.counts.recoveries;
    assert.throws(() => observed.read(), code('hold'), key);
    assert.equal(observed.counts.recoveries, recoveries,
      'a current foreign binding must refuse before roster recovery or member projection');
    fs.writeFileSync(observed.path, text);
    assert.equal(observed.read(), 1);
  }
  assert.equal(readFileSync(observed.path, 'utf8'), text);
  assert.deepEqual(f.state().runtimeCaptures, original.runtimeCaptures);
});

test('OwnerState custom reader bindings retain canonical omissions and unsupported getter refusal', t => {
  const f = fixture(t), observed = observeOwnerStateReads(t, f);
  const read = f.store.read.bind(f.store);
  let extra: unknown;
  let getterReads = 0;
  t.mock.method(f.store, 'read', <T>(name: string, decode?: (text: string) => T): T | undefined => {
    if (name !== 'state.json') return read<T>(name, decode);
    const value = read<T>(name);
    assert.ok(value && typeof value === 'object' && 'binding' in value);
    const binding = value.binding;
    assert.ok(binding && typeof binding === 'object');
    Object.defineProperty(binding, 'TEST_optional_omission', {
      enumerable: true, get() { getterReads++; return extra; },
    });
    return value;
  });
  assert.equal(observed.read(), 1);
  assert.equal(observed.read(), 1);
  assert.equal(observed.counts.validations, 2, 'custom-store values never reuse decoded-byte validation');
  for (const unsupported of [Number.NaN, () => undefined]) {
    extra = unsupported;
    const recoveries = observed.counts.recoveries;
    assert.throws(() => observed.read(), code('invalid'));
    assert.equal(observed.counts.recoveries, recoveries);
  }
  extra = undefined;
  assert.equal(observed.read(), 1);
  assert.ok(getterReads >= 5, 'every current custom value is observed through its actual getter');
  assert.equal(readFileSync(observed.path, 'utf8'), observed.text);
});

test('retained queue lookup reads the exact registered original without authorizing new effects', async t => {
  const f = fixture(t), first = f.request();
  f.owner.registerRuntime('human', first);
  const receipt = f.human.execute({
    commandId: 'TEST-retained-queue-send', operation: 'message.send',
    payload: { to: 'worker', text: 'TEST-retained-queue-original' },
  });
  const file = `outbox/${receipt.effects.deliveryId}.json`;
  const intent = f.store.read<DeliveryIntent>(file)!;
  let opened = 0;
  const runtime = new RuntimeOwner({
    store: new FileRuntimeStore(f.root), profileId: 'TEST-retained-profile', hostIncarnation: 'TEST-retained-incarnation',
    driverFactory: { async open() { opened++; throw new Error('History lookup cannot allocate native work'); } },
    authorize: (binding, action, original) => original
      ? f.owner.authorizeDeliveryIntent(original, action)
      : f.owner.authorizeMemberBinding(binding, action),
    canDispatch: () => false,
  });
  const delivery = {
    fingerprintDelivery: runtime.fingerprintDelivery.bind(runtime),
    admitDelivery: runtime.admitDelivery.bind(runtime),
    lookupDelivery: runtime.lookupDelivery.bind(runtime),
    cancelDelivery: runtime.cancelDelivery.bind(runtime),
  };
  assert.equal((await f.owner.resumeDeliveries(delivery))[0]!.outcome, 'admitted');
  const admitted = f.store.read<DeliveryIntent>(file)!;
  f.owner.registerRuntime('human', f.request('replacement'));
  assert.equal(f.owner.authorizeDeliveryIntent(intent, 'read'), true);
  for (const action of ['admit', 'dispatch', 'control'] as const)
    assert.equal(f.owner.authorizeDeliveryIntent(intent, action), false);
  assert.equal((await runtime.lookupDelivery(intent)).outcome, 'admitted');
  assert.deepEqual((await f.owner.queuedMessages('human', delivery).list('worker')).messages.map(row => row.messageId),
    [intent.messageId]);
  assert.equal(f.owner.authorizeDeliveryIntent({ ...intent, content: 'TEST-forged' }, 'read'), false);
  assert.equal(f.owner.authorizeDeliveryIntent({ ...intent, binding: { ...intent.binding, generation: 'TEST-foreign' } }, 'read'), false);
  f.store.write(file, { ...admitted, content: 'TEST-tampered-original' });
  assert.equal(f.owner.authorizeDeliveryIntent({ ...intent, content: 'TEST-tampered-original' }, 'read'), false);
  f.store.write(file, admitted);
  f.human.revoke('human');
  assert.equal(f.owner.authorizeDeliveryIntent(intent, 'read'), false);
  await assert.rejects(runtime.lookupDelivery(intent));
  assert.equal(opened, 0);
});
