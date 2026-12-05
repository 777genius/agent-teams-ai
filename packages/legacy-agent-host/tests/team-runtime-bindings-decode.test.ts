import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { FileTeamRuntimeBindings } from '../dist/adapters/team/FileTeamRuntimeBindings.js';
import { TeamOwnerStore } from '../dist/adapters/team/TeamOwnerStore.js';
import { runtimeDigest } from '../dist/runtime/identity.js';
import { launchPreparationFingerprint } from '../dist/team-launch/launchPreparation.js';
import type { TeamLaunchRecord } from '../dist/team-launch/contracts.js';
import type { TeamStore } from '../dist/team/ports.js';

function fixture(t: TestContext) {
  const root = fs.realpathSync(fs.mkdtempSync(join(tmpdir(), 'TEST-launch-decode-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 20 }));
  const store = new TeamOwnerStore(root, 'test-team');
  const binding = {
    backendId: 'TEST-backend',
    teamId: 'TEST-team',
    runId: 'TEST-run',
    memberId: 'A',
    generation: 'original-1',
  };
  const members = ['A', 'B'].map((memberId) => ({
    memberId,
    binding: { ...binding, memberId },
    runtimeGeneration: 1,
    configurationDigest: runtimeDigest({ memberId }),
    baseConfigurationDigest: runtimeDigest({ base: memberId }),
    contextDigest: runtimeDigest({ context: memberId }),
    configRevision: 'TEST-config',
    skipped: false,
    timeoutMs: 10000,
  }));
  const definition = { launchId: binding.runId, rosterRevision: 'TEST-roster', members };
  const row: TeamLaunchRecord = {
    schemaVersion: 1,
    definition,
    fingerprint: runtimeDigest(definition),
    members: members.map((member) => ({
      memberId: member.memberId,
      currentAttemptId: 'initial',
      attempts: [
        {
          attemptId: 'initial',
          hostIncarnation: 'TEST-host',
          startedAtMs: 0,
          deadlineMs: 0,
          claimed: false,
          status: 'not-started',
          reason: 'TEST',
          nativeReady: false,
          contextApplied: false,
          everReady: false,
          usable: false,
          controlAvailable: false,
          noAllocation: false,
        },
      ],
    })),
    retries: [],
  };
  const name = `launches/${runtimeDigest(binding.runId)}.json`,
    path = join(store.directory, name);
  store.write(name, row);
  fs.writeFileSync(path, JSON.stringify(row));
  const text = fs.readFileSync(path, 'utf8'),
    bindings = new FileTeamRuntimeBindings(store);
  const counts = { parses: 0, validations: 0, fileReads: 0 };
  let definitionDigests = 0;
  const parse = JSON.parse,
    stringify = JSON.stringify,
    readFile = fs.readFileSync;
  const mocks = [
    t.mock.method(JSON, 'parse', (...args: Parameters<typeof parse>) => {
      if (/"launchId"\s*:\s*"TEST-run"/.test(args[0])) counts.parses++;
      return parse(...args);
    }),
    t.mock.method(JSON, 'stringify', (...args: Parameters<typeof stringify>) => {
      if (args[0]?.schemaVersion === 1 && args[0]?.definition) counts.validations++;
      if (args[0]?.launchId === 'TEST-run' && Array.isArray(args[0]?.members)) definitionDigests++;
      return stringify(...args);
    }),
    t.mock.method(fs, 'readFileSync', (...args: Parameters<typeof readFile>) => {
      if (args[0] === path) {
        counts.fileReads++;
        assert.equal(args[1], 'utf8');
      }
      return readFile(...args);
    }),
  ];
  syncBuiltinESMExports();
  t.after(() => {
    for (const mock of mocks) mock.mock.restore();
    syncBuiltinESMExports();
  });
  const reading = (read: TeamStore['read']) => new FileTeamRuntimeBindings({ read });
  return {
    store,
    row,
    name,
    path,
    text,
    binding,
    bindings,
    counts,
    reading,
    definitionDigests: () => definitionDigests,
    write: (value: string) => fs.writeFileSync(path, value),
    stringify,
  };
}

test('same fresh launch text reuses only its private decoded row while reads and projections stay fresh', (t) => {
  const f = fixture(t);
  const first = f.bindings.current(f.binding)!;
  first.binding.generation = 'TEST-caller-mutation';
  assert.equal(f.bindings.current(f.binding)!.binding.generation, 'original-1');
  assert.equal(f.bindings.current({ ...f.binding, memberId: 'B' })!.binding.memberId, 'B');
  assert.equal(f.bindings.retained(f.binding, f.binding), false);
  assert.deepEqual(f.counts, { parses: 1, validations: 1, fileReads: 4 });
  assert.throws(() => f.bindings.current(f.binding, 'cp1-' + 'a'.repeat(64)), /hold/);
  assert.throws(() => f.bindings.current({ ...f.binding, memberId: 'unknown' }), /hold/);
  assert.equal(f.counts.fileReads, 6);
  assert.equal(f.counts.parses, 1);
});

test('nested preparation, restore and checkpoint projections cannot mutate the privately decoded launch', (t) => {
  const f = fixture(t),
    member = f.row.definition.members[0]!;
  const configuration = { model: 'TEST-model', settings: { limits: [1, 2], enabled: true } };
  const preparation = {
    commandId: 'TEST-preparation',
    sourceRosterRevision: f.row.definition.rosterRevision,
    members: [
      {
        memberId: member.memberId,
        configuration,
        configurationDigest: member.configurationDigest!,
        baseConfigurationDigest: member.baseConfigurationDigest!,
        configRevision: member.configRevision!,
      },
    ],
  };
  f.row.preparation = { ...preparation, fingerprint: launchPreparationFingerprint(preparation) };
  const commandId = 'TEST-restore',
    reference = 'cp1-' + 'a'.repeat(64);
  member.binding = { ...f.binding, generation: 'restored-2' };
  member.runtimeGeneration = 2;
  member.configurationDigest = runtimeDigest({ restored: true });
  member.restore = { commandId, reference, sourceBinding: { ...f.binding } };
  f.row.restorations = [
    {
      commandId,
      fingerprint: runtimeDigest({ memberId: member.memberId, reference }),
      member: structuredClone(member),
    },
  ];
  f.row.fingerprint = runtimeDigest(f.row.definition);
  const history = f.row.members[0]!,
    original = history.attempts[0]!;
  original.claimed = true;
  history.currentAttemptId = 'restore-' + runtimeDigest(commandId);
  history.attempts.push({ ...original, attemptId: history.currentAttemptId, claimed: false });
  const text = f.stringify(f.row);
  f.write(text);
  const first = f.bindings.current(f.binding, reference)!,
    expected = structuredClone(first);
  assert.deepEqual(first.configuration, configuration);
  const validatedDigests = f.definitionDigests();
  assert.ok(first.restore);
  assert.ok(first.checkpointSource);
  (first.configuration as typeof configuration).settings.limits.push(99);
  (first.configuration as typeof configuration).settings.enabled = false;
  first.restore.sourceBinding.generation = 'TEST-mutation';
  first.restore.reference = 'cp1-' + 'b'.repeat(64);
  first.checkpointSource.sourceBinding.memberId = 'TEST-mutation';
  first.checkpointSource.commandId = 'TEST-mutation';
  assert.deepEqual(f.bindings.current(f.binding, reference), expected);
  assert.equal(f.bindings.retained(f.binding, f.binding), true);
  assert.equal(f.counts.parses, 1);
  assert.equal(f.counts.fileReads, 3);
  const { checkpointSource: _checkpoint, ...withoutCheckpoint } = expected;
  assert.deepEqual(f.bindings.profileOriginal(f.binding).selection, withoutCheckpoint);
  assert.throws(() => f.bindings.current(f.binding, 'cp1-' + 'b'.repeat(64)), /hold/);
  assert.equal(
    f.definitionDigests(),
    validatedDigests,
    'full proof is shared, checkpoint reference checks are not'
  );
  assert.equal(f.counts.fileReads, 5);
  assert.equal(
    fs.readFileSync(f.path, 'utf8'),
    text,
    'projection mutation must never publish private state'
  );
});

test('same-sized changed bytes with restored mtime and malformed history invalidate warm validation', (t) => {
  const f = fixture(t);
  f.bindings.current(f.binding);
  const stat = fs.statSync(f.path);
  const changed = structuredClone(f.row);
  changed.fingerprint = '0'.repeat(64);
  const invalid = f.stringify(changed);
  assert.equal(invalid.length, f.text.length);
  f.write(invalid);
  fs.utimesSync(f.path, stat.atime, stat.mtime);
  assert.throws(() => f.bindings.current(f.binding), /hold/);
  f.write(f.text);
  assert.equal(f.bindings.current(f.binding)!.generation, 1);
  assert.equal(f.counts.validations, 2);
  const corrupt = { ...f.row, restorations: [{}] };
  f.write(f.stringify(corrupt));
  assert.throws(() => f.bindings.current(f.binding), /hold/);
  const afterFailure = f.counts.validations;
  f.write(f.text);
  f.bindings.current(f.binding);
  assert.equal(f.counts.parses, 5);
  assert.equal(f.counts.validations, afterFailure + 1);
});

test('different valid launch data and exact text formatting are reread without stale selections', (t) => {
  const f = fixture(t);
  f.bindings.current(f.binding);
  const changed = structuredClone(f.row);
  changed.definition.members[0]!.skipped = true;
  changed.fingerprint = runtimeDigest(changed.definition);
  f.write(f.stringify(changed));
  assert.equal(f.bindings.current(f.binding)!.workAllowed, false);
  f.write(' ' + f.text);
  assert.equal(f.bindings.current(f.binding)!.workAllowed, true);
  assert.equal(f.counts.parses, 3);
  assert.equal(f.counts.validations, 3);
});

test('missing, malformed JSON and parse ENOENT preserve old store behavior and discard the warm memo', (t) => {
  const f = fixture(t);
  f.bindings.current(f.binding);
  fs.unlinkSync(f.path);
  assert.equal(f.bindings.current(f.binding), undefined);
  f.write(f.text);
  f.bindings.current(f.binding);
  assert.equal(f.counts.parses, 2);
  assert.equal(f.counts.validations, 2);
  f.write('{');
  assert.throws(() => f.bindings.current(f.binding), /hold/);
  f.write(f.text);
  f.bindings.current(f.binding);
  assert.equal(f.counts.parses, 3);
  assert.equal(f.counts.validations, 3);
  const parse = JSON.parse;
  const missing = t.mock.method(JSON, 'parse', () => {
    throw Object.assign(new Error('TEST'), { code: 'ENOENT' });
  });
  f.write(' ' + f.text);
  assert.equal(f.bindings.current(f.binding), undefined);
  missing.mock.restore();
  assert.equal(JSON.parse, parse);
  f.write(f.text);
  f.bindings.current(f.binding);
  assert.equal(f.counts.parses, 4);
  assert.equal(f.counts.validations, 4);
});

test('oversized UTF8 decoder input bypasses reuse without adding a record acceptance limit', (t) => {
  const f = fixture(t);
  f.write(' '.repeat(1024 * 1024) + f.text);
  f.bindings.profileOriginal(f.binding);
  f.bindings.profileOriginal(f.binding);
  assert.equal(f.counts.parses, 2);
  assert.equal(f.counts.validations, 2);
  assert.equal(f.definitionDigests(), 4, 'each uncached read repeats both structural validators');
});

test('a mutation of initial runId after the original store read still refuses warm validation', (t) => {
  const f = fixture(t),
    read = f.store.read.bind(f.store);
  let change = false;
  const bindings = f.reading(<T>(name: string, decode?: (text: string) => T) => {
    const result = read<T>(name, decode);
    if (change) f.binding.runId = 'TEST-other-run';
    return result;
  });
  bindings.current(f.binding);
  change = true;
  assert.throws(() => bindings.current(f.binding), /hold/);
  change = false;
  f.binding.runId = 'TEST-run';
  bindings.current(f.binding);
  assert.equal(f.counts.parses, 2);
  assert.equal(f.counts.validations, 2);
  assert.equal(f.counts.fileReads, 3);
});

test('ignored decoders and foreign returned objects keep original validation without JS-value memo keys', (t) => {
  const f = fixture(t);
  for (const invoke of [false, true]) {
    let value = structuredClone(f.row);
    const bindings = f.reading(<T>(_name: string, decode?: (text: string) => T) => {
      if (invoke) decode!(f.text);
      return value as T;
    });
    bindings.current(f.binding);
    const firstValidation = f.counts.validations;
    bindings.current(f.binding);
    assert.equal(f.counts.validations, firstValidation + 1);
    const beforeFull = f.definitionDigests();
    bindings.profileOriginal(f.binding);
    bindings.profileOriginal(f.binding);
    assert.equal(
      f.definitionDigests(),
      beforeFull + 4,
      'foreign objects never inherit a private full proof'
    );
    const members = structuredClone(value.members);
    Object.defineProperty(value, 'members', { get: () => members });
    bindings.profileOriginal(f.binding);
    members[0]!.currentAttemptId = 'missing';
    assert.throws(() => bindings.profileOriginal(f.binding), /hold/);
    value.fingerprint = '0'.repeat(64);
    assert.throws(() => bindings.current(f.binding), /hold/);
    value = structuredClone(f.row);
    Object.defineProperty(value, 'schemaVersion', { get: () => 2 });
    assert.throws(() => bindings.current(f.binding), /hold/);
    value = structuredClone(f.row);
    value.definition = undefined as unknown as TeamLaunchRecord['definition'];
    assert.throws(() => bindings.current(f.binding), /hold/);
  }
});

test('every decoder invocation has a fresh frozen token and only the last completed token is accepted', (t) => {
  const f = fixture(t),
    read = f.store.read.bind(f.store),
    tokens = new Set<unknown>();
  let mode: 'last' | 'first' | 'interrupted' = 'last';
  const bindings = f.reading(<T>(name: string, decode?: (text: string) => T) =>
    read<T>(name, (text) => {
      const select = (value: string) => {
        const token = decode!(value);
        assert.ok(Object.isFrozen(token));
        assert.deepEqual(Object.keys(token as object), []);
        assert.equal(
          tokens.has(token),
          false,
          'even equal fresh text must receive a distinct private token'
        );
        tokens.add(token);
        return token;
      };
      const first = select(text);
      if (mode === 'interrupted') {
        assert.throws(() => select('{'));
        return first;
      }
      const second = select(text);
      return mode === 'first' ? first : second;
    })
  );
  bindings.profileOriginal(f.binding);
  assert.deepEqual(f.counts, { parses: 2, validations: 1, fileReads: 1 });
  bindings.profileOriginal(f.binding);
  assert.deepEqual(f.counts, { parses: 2, validations: 1, fileReads: 2 });
  assert.equal(f.definitionDigests(), 2, 'only the accepted private token can carry a full proof');
  assert.equal(tokens.size, 4);
  for (const refusal of ['first', 'interrupted'] as const) {
    mode = refusal;
    const before = { ...f.counts };
    assert.throws(() => bindings.current(f.binding), /hold/);
    assert.equal(f.counts.fileReads, before.fileReads + 1);
    mode = 'last';
    bindings.current(f.binding);
    assert.equal(
      f.counts.parses,
      before.parses + 2,
      'a refused store result discards the prior private row'
    );
    assert.equal(f.counts.fileReads, before.fileReads + 2);
  }
});

test('each decoder callback compares its own exact text even after an earlier warm cache hit', (t) => {
  const f = fixture(t),
    read = f.store.read.bind(f.store);
  const changed = structuredClone(f.row);
  changed.definition.members[0]!.skipped = true;
  changed.fingerprint = runtimeDigest(changed.definition);
  const changedText = f.stringify(changed);
  let replace = false;
  const bindings = f.reading(<T>(name: string, decode?: (text: string) => T) =>
    read<T>(name, (text) => {
      const first = decode!(text);
      return replace ? decode!(changedText) : first;
    })
  );
  assert.equal(bindings.current(f.binding)!.workAllowed, true);
  replace = true;
  assert.equal(bindings.current(f.binding)!.workAllowed, false);
  assert.deepEqual(f.counts, { parses: 2, validations: 2, fileReads: 2 });
  replace = false;
  assert.equal(bindings.current(f.binding)!.workAllowed, true);
  assert.deepEqual(f.counts, { parses: 3, validations: 3, fileReads: 3 });
});

test('a previously accepted token cannot stand in for this fresh store read', (t) => {
  const f = fixture(t),
    read = f.store.read.bind(f.store);
  let prior: unknown,
    stale = false;
  const bindings = f.reading(<T>(name: string, decode?: (text: string) => T) => {
    const result = read<T>(name, decode);
    if (stale) return prior as T;
    prior = result;
    return result;
  });
  bindings.current(f.binding);
  stale = true;
  assert.throws(() => bindings.current(f.binding), /hold/);
  stale = false;
  bindings.current(f.binding);
  assert.deepEqual(f.counts, { parses: 2, validations: 2, fileReads: 3 });
});

test('outer throw after a reentrant successful decode clears both provisional and nested entries', (t) => {
  const f = fixture(t),
    read = f.store.read.bind(f.store);
  let fail = false,
    inside = false;
  const bindings = f.reading(<T>(name: string, decode?: (text: string) => T) => {
    const result = read<T>(name, decode);
    if (fail && !inside) {
      inside = true;
      try {
        bindings.profileOriginal(f.binding);
      } finally {
        inside = false;
      }
      throw new Error('TEST-outer-failure');
    }
    return result;
  });
  bindings.profileOriginal(f.binding);
  fail = true;
  assert.throws(() => bindings.profileOriginal(f.binding), /TEST-outer-failure/);
  const afterFailure = { ...f.counts },
    digestsAfterFailure = f.definitionDigests();
  fail = false;
  bindings.profileOriginal(f.binding);
  assert.equal(f.counts.parses, afterFailure.parses + 1);
  assert.equal(f.counts.validations, afterFailure.validations + 1);
  assert.equal(
    f.definitionDigests(),
    digestsAfterFailure + 2,
    'failed outer read discards the nested full proof'
  );
});

test('public projection clone failure propagates unchanged and the next call still reads afresh', (t) => {
  const f = fixture(t);
  f.bindings.current(f.binding);
  const failure = new Error('TEST-clone');
  const clone = t.mock.method(globalThis, 'structuredClone', () => {
    throw failure;
  });
  assert.throws(
    () => f.bindings.current(f.binding),
    (error) => error === failure
  );
  clone.mock.restore();
  assert.equal(f.bindings.current(f.binding)!.binding.generation, 'original-1');
  assert.equal(f.counts.parses, 1);
  assert.equal(f.counts.fileReads, 3);
});

test('the optional decoder does not change malformed row header error boundaries', (t) => {
  const f = fixture(t);
  f.write('null');
  assert.throws(() => f.bindings.current(f.binding), TypeError);
});

test('full launch validation is reused only after success while member and pair projections stay fresh', (t) => {
  const f = fixture(t);
  f.bindings.current(f.binding);
  const preliminaryDigests = f.definitionDigests();
  const first = f.bindings.profileOriginal(f.binding),
    expected = structuredClone(first);
  assert.equal(
    f.definitionDigests(),
    preliminaryDigests + 1,
    'basic decoding does not imply full validation'
  );
  assert.ok(first.selection);
  assert.ok(first.pairs);
  first.selection.binding.generation = 'TEST-caller-mutation';
  first.pairs.baseConfigurationDigest = '0'.repeat(64);
  assert.deepEqual(f.bindings.profileOriginal(f.binding), expected);
  const other = f.bindings.profileOriginal({ ...f.binding, memberId: 'B' });
  assert.equal(other.selection?.binding.memberId, 'B');
  assert.equal(
    other.pairs?.baseConfigurationDigest,
    f.row.definition.members[1]!.baseConfigurationDigest
  );
  assert.throws(() => f.bindings.profileOriginal({ ...f.binding, memberId: 'unknown' }), /hold/);
  assert.throws(
    () => f.bindings.profileOriginal({ ...f.binding, generation: 'TEST-foreign' }),
    /hold/
  );
  assert.equal(f.definitionDigests(), preliminaryDigests + 1);
  assert.equal(f.counts.parses, 1);
  assert.equal(f.counts.fileReads, 6);
});

test('same-sized changed history invalidates a full proof and failed full validation is never reused', (t) => {
  const f = fixture(t);
  const expected = f.bindings.profileOriginal(f.binding),
    stat = fs.statSync(f.path);
  const changed = structuredClone(f.row);
  changed.members[0]!.currentAttemptId = 'missing';
  const corrupt = f.stringify(changed);
  assert.equal(corrupt.length, f.text.length);
  f.write(corrupt);
  fs.utimesSync(f.path, stat.atime, stat.mtime);
  assert.equal(
    f.bindings.current(f.binding)?.generation,
    1,
    'the original preliminary projection remains unchanged'
  );
  const beforeFull = f.definitionDigests();
  assert.throws(() => f.bindings.profileOriginal(f.binding), /hold/);
  assert.throws(() => f.bindings.profileOriginal(f.binding), /hold/);
  assert.equal(f.definitionDigests(), beforeFull + 2, 'a failed full proof never becomes reusable');
  f.write(f.text);
  assert.deepEqual(f.bindings.profileOriginal(f.binding), expected);
  const restored = f.definitionDigests();
  assert.deepEqual(f.bindings.profileOriginal(f.binding), expected);
  assert.equal(f.definitionDigests(), restored);
  assert.equal(f.counts.parses, 3);
  assert.equal(f.counts.fileReads, 6);
});

test('a reentrant read cannot receive full validation completed for a different private row', (t) => {
  const f = fixture(t);
  f.bindings.current(f.binding);
  const changed = structuredClone(f.row);
  changed.members[0]!.currentAttemptId = 'missing';
  const corrupt = f.stringify(changed),
    stringify = JSON.stringify;
  let enter = true;
  const reentrant = t.mock.method(JSON, 'stringify', (...args: Parameters<typeof stringify>) => {
    if (enter && args[0]?.launchId === 'TEST-run' && Array.isArray(args[0]?.members)) {
      enter = false;
      f.write(corrupt);
      assert.equal(f.bindings.current(f.binding)?.generation, 1);
    }
    return stringify(...args);
  });
  const outer = f.bindings.profileOriginal(f.binding);
  reentrant.mock.restore();
  assert.equal(outer.selection?.binding.generation, 'original-1');
  assert.equal(enter, false);
  const beforeFull = f.definitionDigests();
  assert.throws(() => f.bindings.profileOriginal(f.binding), /hold/);
  assert.equal(
    f.definitionDigests(),
    beforeFull + 1,
    'outer success cannot mark the nested incomplete row'
  );
  f.write(f.text);
  assert.equal(f.bindings.profileOriginal(f.binding).selection?.generation, 1);
  assert.equal(f.counts.fileReads, 5);
});

test('profile original keeps nested identity copies separate while preserving private-row aliases', (t) => {
  const f = fixture(t),
    member = f.row.definition.members[0]!;
  const identity: NonNullable<typeof member.configurationIdentity> = {
    version: 1,
    fingerprintKdf: { version: 1, salt: 'a'.repeat(32) },
  };
  member.configurationIdentity = identity;
  member.baseConfigurationIdentity = identity;
  f.row.fingerprint = runtimeDigest(f.row.definition);
  const text = f.stringify(f.row);
  f.write(text);
  const read = f.store.read.bind(f.store);
  for (const ignoreDecoder of [false, true]) {
    const bindings = ignoreDecoder
      ? f.reading(<T>(name: string): T | undefined => {
          const value = read<TeamLaunchRecord>(name);
          if (!value) return undefined;
          const selected = value.definition.members[0]!;
          // The original fallback may return shared objects, unlike a decoded JSON graph.
          selected.baseConfigurationIdentity = selected.configurationIdentity!;
          return value as T;
        })
      : f.bindings;
    const reads = f.counts.fileReads,
      first = bindings.profileOriginal(f.binding);
    const expected = structuredClone(first);
    assert.ok(first.selection?.configurationIdentity);
    assert.ok(first.selection.baseConfigurationIdentity);
    assert.ok(first.pairs?.configurationIdentity);
    assert.ok(first.pairs.baseConfigurationIdentity);
    assert.notEqual(first.selection.configurationIdentity, first.pairs.configurationIdentity);
    assert.notEqual(
      first.selection.configurationIdentity.fingerprintKdf,
      first.pairs.configurationIdentity.fingerprintKdf
    );
    if (ignoreDecoder) {
      assert.equal(
        first.selection.configurationIdentity,
        first.selection.baseConfigurationIdentity
      );
      assert.equal(first.pairs.configurationIdentity, first.pairs.baseConfigurationIdentity);
    }
    first.selection.configurationIdentity.fingerprintKdf.salt = 'b'.repeat(32);
    assert.equal(first.pairs.configurationIdentity.fingerprintKdf.salt, 'a'.repeat(32));
    first.pairs.configurationIdentity.fingerprintKdf.salt = 'c'.repeat(32);
    assert.equal(first.selection.configurationIdentity.fingerprintKdf.salt, 'b'.repeat(32));
    if (ignoreDecoder)
      assert.equal(first.pairs.baseConfigurationIdentity.fingerprintKdf.salt, 'c'.repeat(32));
    assert.deepEqual(bindings.profileOriginal(f.binding), expected);
    assert.deepEqual(bindings.current(f.binding), expected.selection);
    assert.equal(f.counts.fileReads, reads + 3, 'each current projection reads the actual file');
  }
  assert.equal(fs.readFileSync(f.path, 'utf8'), text);
});

test('one bindings reader routes exact launch files across warm hits, misses and failed reads', (t) => {
  const f = fixture(t),
    other = structuredClone(f.row),
    otherRunId = 'TEST-other-run';
  other.definition.launchId = otherRunId;
  for (const member of other.definition.members) {
    assert.ok(member.binding);
    member.binding.runId = otherRunId;
  }
  other.definition.members[0]!.skipped = true;
  other.fingerprint = runtimeDigest(other.definition);
  const otherName = `launches/${runtimeDigest(otherRunId)}.json`;
  f.store.write(otherName, other);
  const otherBinding = { ...f.binding, runId: otherRunId };
  const missing = { ...f.binding, runId: 'TEST-missing-run' };
  const missingName = `launches/${runtimeDigest(missing.runId)}.json`;
  const seen: string[] = [],
    read = f.store.read.bind(f.store);
  const failure = new Error('TEST-after-physical-read');
  let failNext: string | undefined;
  const bindings = f.reading(<T>(name: string, decode?: (text: string) => T): T | undefined => {
    seen.push(name);
    const value = read<T>(name, decode);
    if (name === failNext) {
      failNext = undefined;
      throw failure;
    }
    return value;
  });
  assert.equal(bindings.current(f.binding)?.workAllowed, true);
  assert.equal(bindings.current(f.binding)?.binding.runId, f.binding.runId);
  assert.equal(bindings.current(otherBinding)?.workAllowed, false);
  assert.equal(bindings.current(otherBinding)?.binding.runId, otherRunId);
  assert.equal(bindings.current(missing), undefined);
  assert.equal(bindings.profileOriginal(f.binding).selection?.workAllowed, true);
  failNext = otherName;
  assert.throws(
    () => bindings.profileOriginal(otherBinding),
    (error) => error === failure
  );
  assert.equal(bindings.current(f.binding)?.binding.runId, f.binding.runId);
  assert.equal(bindings.current(otherBinding)?.workAllowed, false);
  assert.equal(bindings.current(f.binding)?.workAllowed, true);
  assert.deepEqual(seen, [
    f.name,
    f.name,
    otherName,
    otherName,
    missingName,
    f.name,
    otherName,
    f.name,
    otherName,
    f.name,
  ]);
  assert.equal(fs.readFileSync(f.path, 'utf8'), f.text);
  assert.deepEqual(f.store.read<TeamLaunchRecord>(otherName), other);
});
