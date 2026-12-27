import assert from 'node:assert/strict';
import { test } from 'node:test';
import { TeamLaunchOwner } from '../dist/team-launch/TeamLaunchOwner.js';
import { TeamLaunchError } from '../dist/team-launch/contracts.js';
import { readLaunchRestorations } from '../dist/composition/readLaunchRestorations.js';
import { emptySession } from '../dist/runtime/sessionState.js';
import { runtimeDigest } from '../dist/runtime/identity.js';
import { restoreSelectionFingerprint } from '../dist/team-launch/validateRestoreJournal.js';
import type {
  ExpectedLaunchMember,
  TeamLaunchOptions,
  TeamLaunchRecord,
} from '../dist/team-launch/contracts.js';
import type { RuntimeBinding } from '../dist/runtime/contracts.js';

function fixture(initialGeneration = 1) {
  const binding: RuntimeBinding = {
    backendId: 'TEST-backend',
    teamId: 'TEST-team',
    runId: 'TEST-run',
    memberId: 'TEST-member',
    generation: 'TEST-original',
  };
  const source: ExpectedLaunchMember = {
    memberId: binding.memberId,
    binding,
    configurationDigest: 'a'.repeat(64),
    contextDigest: 'b'.repeat(64),
    configRevision: 'TEST-private-config',
    timeoutMs: 1000,
    runtimeGeneration: initialGeneration,
    skipped: false,
  };
  let saved: TeamLaunchRecord | undefined,
    writes = 0,
    forbidden = false,
    controlDepth = 0;
  const runtimeReadDepths: number[] = [];
  const options: TeamLaunchOptions = {
    definition: { launchId: 'TEST-launch', rosterRevision: 'TEST-roster', members: [source] },
    hostIncarnation: 'TEST-old-host',
    captureActor: () => ({ principalId: 'TEST-human', authorityRevision: 1 }),
    store: {
      fenced: (fn) => fn(),
      read<T>() {
        return saved ? (structuredClone(saved) as T) : undefined;
      },
      write(_path, value) {
        writes++;
        saved = structuredClone(value) as TeamLaunchRecord;
      },
    },
    authorized(action, fn) {
      if (forbidden) throw new TeamLaunchError('forbidden', 'TEST-authority');
      if (action === 'control') controlDepth++;
      try { return fn(); }
      finally { if (action === 'control') controlDepth--; }
    },
    runtime: {
      read() {
        runtimeReadDepths.push(controlDepth);
        return observed();
      },
      async open() {
        assert.fail('read must never allocate');
      },
    },
  };
  const owner = new TeamLaunchOwner(options);
  let observed: () => ReturnType<TeamLaunchOptions['runtime']['read']> = () => {
    const record = emptySession(binding, 'TEST-profile', 'TEST-host');
    record.phase = 'closed';
    return { record, attached: false, nativeReady: false };
  };
  const select = (commandId: string, prior = source, generation = 2,
    onPublished?: (created: boolean) => void, change: Partial<Parameters<TeamLaunchOwner['selectRestore']>[0]> = {}) => {
    const reference = change.member?.restore?.reference ?? `cp1-${String(generation).repeat(64)}`;
    return owner.selectRestore(
      {
        commandId,
        member: {
          ...prior,
          binding: { ...prior.binding!, generation: `TEST-selected-${generation}` },
          runtimeGeneration: generation,
          configurationDigest: 'c'.repeat(64),
          baseConfigurationDigest: source.configurationDigest!,
          skipped: false,
          restore: { commandId, reference, sourceBinding: prior.binding! },
          ...change.member,
        },
        ...(change.configuration === undefined ? {} : { configuration: change.configuration }),
        ...(change.replaces === undefined ? {} : { replaces: change.replaces }),
      },
      () => {}, onPublished
    );
  };
  return {
    owner,
    select,
    observe: (read: typeof observed) => { observed = read; },
    writes: () => writes,
    controlDepth: () => controlDepth,
    runtimeReadDepths,
    add() {
      const commandId = 'TEST-live-add', memberId = 'TEST-live-member';
      const requestDigest = runtimeDigest({ memberId });
      const live = owner.liveMembership(operation => options.authorized('control', operation));
      assert.equal(live.begin({ commandId, requestDigest, memberId, kind: 'add',
        launchId: saved!.definition.launchId, originalFingerprint: saved!.fingerprint,
        principalId: 'TEST-human', authorityRevision: 1, sourceCaptureDigest: runtimeDigest(null),
        expectedRevision: runtimeDigest(saved!.definition.rosterRevision),
        hostIncarnation: 'TEST-old-host', cutoff: Date.now() + 60000, source: null, previous: null }), true);
      const selected = { ...source, memberId, baseConfigurationDigest: source.configurationDigest!,
        binding: { ...binding, memberId, runId: saved!.definition.launchId,
          generation: `live-${runtimeDigest({ commandId, requestDigest, previous: null })}` } };
      live.seed(commandId, { memberId });
      live.capture(commandId, { memberId }, selected);
      assert.deepEqual(live.publish(commandId, runtimeDigest({ memberId })), selected);
      return selected;
    },
    action(kind: 'restart' | 'skip') {
      const current = structuredClone(saved!.definition.members[0]!);
      const commandId = `TEST-${kind}`, actions = owner.memberActions();
      const selected = kind === 'skip' ? { ...current, skipped: true } : {
        ...current, configurationDigest: 'd'.repeat(64),
        binding: { ...current.binding!, generation: `restart-${runtimeDigest({ commandId, sourceBinding: current.binding })}` },
        runtimeGeneration: current.runtimeGeneration! + 1,
      };
      if (kind === 'restart') delete selected.restore;
      const prepared = actions.prepare({ commandId, launchId: saved!.definition.launchId,
        rosterRevision: saved!.definition.rosterRevision, memberId: current.memberId,
        expectedGeneration: current.binding!.generation, action: kind }, selected);
      actions.request(commandId);
      if (prepared.record.noAllocation) actions.unallocated(commandId);
      else actions.closed(commandId, () => true);
      actions.publish(commandId);
      return selected;
    },
    forbid: () => {
      forbidden = true;
    },
    cold() {
      return new TeamLaunchOwner({
        ...options,
        hostIncarnation: 'TEST-cold-host',
        definition: structuredClone(saved!.definition),
      });
    },
    corrupt() {
      saved!.restorations = Array(65).fill(saved!.restorations![0]);
    },
    state: () => structuredClone(saved!),
    mutate: (operation: (record: TeamLaunchRecord) => void) => operation(saved!),
  };
}

test('restore adoption stays inside the selected publication fence and replay retains original bytes', () => {
  const f = fixture(), observed: boolean[] = [];
  const adopted = (created: boolean) => {
    assert.equal(f.controlDepth(), 1);
    const selected = f.owner.restoreSelection('TEST-command', 'TEST-member', `cp1-${'2'.repeat(64)}`);
    assert.equal(selected?.binding?.generation, 'TEST-selected-2');
    assert.equal(f.state().definition.members[0]!.binding?.generation, 'TEST-selected-2');
    observed.push(created);
  };
  f.select('TEST-command', undefined, 2, adopted);
  assert.deepEqual(f.state().restorations![0]!.source!.binding, {
    backendId: 'TEST-backend', teamId: 'TEST-team', runId: 'TEST-run',
    memberId: 'TEST-member', generation: 'TEST-original',
  });
  assert.equal(f.state().restorations![0]!.source!.configurationDigest, 'a'.repeat(64));
  assert.equal(f.state().restorations![0]!.source!.baseConfigurationDigest, undefined);
  const bytes = JSON.stringify(f.state()), writes = f.writes();
  f.select('TEST-command', undefined, 2, adopted);
  assert.deepEqual(observed, [true, false]);
  assert.equal(f.writes(), writes);
  assert.ok(f.runtimeReadDepths.every(depth => depth === 0), 'Runtime validation keeps its own outer fence');
  assert.throws(() => f.select('TEST-command', undefined, 2, () => Promise.resolve()), { code: 'hold' });
  assert.equal(JSON.stringify(f.state()), bytes);
});

test('original restore selection is queryable before allocation and after cold reopen without writes', () => {
  const f = fixture();
  assert.deepEqual(f.owner.readRestorations().restorations, []);
  f.select('TEST-command');
  const before = f.state(),
    writes = f.writes();
  const result = readLaunchRestorations(f.cold(), {
    readSession: () => ({ record: undefined, attached: false }),
  });
  assert.equal(result.launchId, 'TEST-launch');
  assert.equal(result.rosterRevision, before.definition.rosterRevision);
  assert.deepEqual(result.restorations, [
    {
      commandId: 'TEST-command',
      memberId: 'TEST-member',
      reference: `cp1-${'2'.repeat(64)}`,
      sourceGeneration: 'TEST-original',
      selectedGeneration: 'TEST-selected-2',
      current: true,
      phase: 'unopened',
      custody: 'released',
      attached: false,
    },
  ]);
  assert.equal(f.writes(), writes);
  assert.deepEqual(f.state(), before);
  assert.equal(JSON.stringify(result).includes('TEST-private-config'), false);
});

test('older original commands remain visible and exact Runtime read failure stays unknown', () => {
  const f = fixture(),
    first = f.select('TEST-first');
  f.select('TEST-second', first, 3);
  const seen: RuntimeBinding[] = [];
  const result = readLaunchRestorations(f.owner, {
    readSession(binding) {
      seen.push(binding);
      if (binding.generation === 'TEST-selected-2') throw new Error('/TEST/private-error');
      const record = emptySession(binding, 'TEST-profile', 'TEST-host');
      record.phase = 'closed';
      return { record, attached: false };
    },
  });
  assert.deepEqual(
    seen.map((row) => row.generation),
    ['TEST-selected-2', 'TEST-selected-3']
  );
  assert.deepEqual(
    result.restorations.map((row) => [row.commandId, row.current, row.phase, row.custody]),
    [
      ['TEST-first', false, 'unavailable', 'unknown'],
      ['TEST-second', true, 'closed', 'released'],
    ]
  );
  assert.equal(JSON.stringify(result).includes('/TEST/private-error'), false);
});

test('revoked reads and corrupt oversized journals refuse without hiding original entries', () => {
  const f = fixture();
  f.select('TEST-command');
  f.forbid();
  assert.throws(
    () => f.owner.readRestorations(),
    (error) => error instanceof TeamLaunchError && error.code === 'forbidden'
  );
  const corrupt = fixture();
  corrupt.select('TEST-command');
  corrupt.corrupt();
  assert.throws(
    () => corrupt.owner.readRestorations(),
    (error) => error instanceof TeamLaunchError && error.code === 'hold'
  );
});

test('Restore retains the exact initial source with generation zero and a nonconsecutive successor', () => {
  const f = fixture(0), original = f.state().definition.members[0]!;
  f.select('TEST-zero-source', undefined, 4);
  assert.deepEqual(f.state().restorations![0]!.source, original);
  const bytes = JSON.stringify(f.state()), writes = f.writes();
  assert.equal(f.cold().restoreSelection('TEST-zero-source', 'TEST-member', `cp1-${'4'.repeat(64)}`)?.runtimeGeneration, 4);
  assert.equal(JSON.stringify(f.state()), bytes);
  assert.equal(f.writes(), writes);
});

test('a legacy source-absent Restore replays and cold-reads without backfilling history', () => {
  const f = fixture();
  f.select('TEST-legacy');
  f.mutate(record => {
    const row = record.restorations![0]!;
    delete row.source;
    row.fingerprint = runtimeDigest({ memberId: row.member.memberId, reference: row.member.restore!.reference });
  });
  const bytes = JSON.stringify(f.state()), writes = f.writes();
  f.select('TEST-legacy');
  assert.equal(f.cold().readRestorations().restorations.length, 1);
  assert.equal(JSON.stringify(f.state()), bytes);
  assert.equal(f.writes(), writes);
});

const changedSources: [string, (row: NonNullable<TeamLaunchRecord['restorations']>[number]) => void][] = [
  ...(['backendId', 'teamId', 'runId', 'memberId', 'generation'] as const).map(key =>
    [key, (row: NonNullable<TeamLaunchRecord['restorations']>[number]) => {
      row.source!.binding![key] = 'TEST-foreign';
    }] as [string, (row: NonNullable<TeamLaunchRecord['restorations']>[number]) => void]),
  ['actor', row => { row.source!.memberId = 'TEST-foreign'; }],
  ['generation ordering', row => { row.source!.runtimeGeneration = row.member.runtimeGeneration!; }],
  ['configuration revision', row => { row.source!.configRevision = 'TEST-foreign'; }],
  ['context', row => { row.source!.contextDigest = 'f'.repeat(64); }],
  ['timeout', row => { row.source!.timeoutMs = 2000; }],
  ['base identity', row => {
    row.source!.baseConfigurationDigest = 'a'.repeat(64);
    row.source!.baseConfigurationIdentity = { version: 1, fingerprintKdf: { version: 1, salt: 'a'.repeat(32) } };
  }],
  ['null source', row => { Reflect.set(row, 'source', null); }],
  ['undefined source', row => { Reflect.set(row, 'source', undefined); }],
];
for (const [name, change] of changedSources) test(`Restore refuses ${name} even with a recomputed source fingerprint`, () => {
  const f = fixture();
  f.select('TEST-corrupt');
  f.mutate(record => {
    const row = record.restorations![0]!;
    change(row);
    row.fingerprint = restoreSelectionFingerprint(row.member.memberId, row.member.restore!.reference, row.source);
  });
  const bytes = JSON.stringify(f.state()), writes = f.writes();
  assert.throws(() => f.cold().readRestorations(), { code: 'hold' });
  assert.equal(JSON.stringify(f.state()), bytes);
  assert.equal(f.writes(), writes);
});

for (const change of ['remove', 'digest', 'skipped'] as const) test(`Restore refuses ${change} of a source under its original fingerprint`, () => {
  const f = fixture();
  f.select('TEST-original');
  f.mutate(record => {
    const row = record.restorations![0]!;
    if (change === 'remove') delete row.source;
    else if (change === 'skipped') row.source!.skipped = !row.source!.skipped;
    else row.source!.configurationDigest = 'f'.repeat(64);
  });
  assert.throws(() => f.owner.readRestorations(), { code: 'hold' });
});

for (const kind of ['restart', 'skip'] as const) test(`Restore retains its exact selected ${kind} predecessor`, () => {
  const f = fixture();
  f.select('TEST-first');
  const predecessor = f.action(kind);
  f.select('TEST-next', predecessor, 4);
  assert.deepEqual(f.state().restorations![1]!.source, predecessor);
  assert.equal(f.cold().readRestorations().restorations.length, 2);
  f.mutate(record => {
    const row = record.restorations![1]!;
    row.source!.configurationDigest = 'f'.repeat(64);
    row.fingerprint = restoreSelectionFingerprint(row.member.memberId, row.member.restore!.reference, row.source);
  });
  assert.throws(() => f.owner.readRestorations(), { code: 'hold' });
});

test('first Restore retains the exact published live Add descriptor with no prior source', () => {
  const f = fixture(), predecessor = f.add();
  assert.equal(f.state().liveMembership![0]!.intent.source, null);
  f.select('TEST-after-add', predecessor, 2);
  assert.deepEqual(f.state().restorations![0]!.source, predecessor);
  const bytes = JSON.stringify(f.state()), writes = f.writes();
  assert.equal(f.cold().readRestorations().restorations.length, 1);
  assert.equal(JSON.stringify(f.state()), bytes);
  assert.equal(f.writes(), writes);
  f.mutate(record => {
    const row = record.restorations![0]!;
    row.source!.configurationDigest = 'f'.repeat(64);
    row.fingerprint = restoreSelectionFingerprint(row.member.memberId, row.member.restore!.reference, row.source);
  });
  assert.throws(() => f.cold().readRestorations(), { code: 'hold' });
});

const configuration = { model: 'TEST-next', effort: 'high' };
/** S (original) -> F (new selection), with F closed; the return target is generation 3. */
function changed() {
  const f = fixture(), original = structuredClone(f.state().definition.members[0]!);
  const failed = f.select('TEST-change', undefined, 2, undefined, {
    configuration, member: { configRevision: 'TEST-next-config' } as ExpectedLaunchMember });
  const closed = (binding = failed.binding!, phase: 'closed' | 'held' = 'closed', attached = false) =>
    f.observe(() => {
      const record = emptySession(binding, 'TEST-profile', 'TEST-host');
      record.phase = phase;
      if (phase === 'held') record.custody = 'unknown';
      return { record, attached, nativeReady: false };
    });
  closed();
  const back = (commandId = 'TEST-return', replaces: RuntimeBinding = failed.binding!,
    member: Partial<ExpectedLaunchMember> = {}, sourceBinding = original.binding!) =>
    f.select(commandId, failed, 3, undefined, { replaces, member: { configRevision: original.configRevision,
      restore: { commandId, reference: failed.restore!.reference, sourceBinding }, ...member } as ExpectedLaunchMember });
  return { f, original, failed, closed, back };
}

test('one return replaces a closed failed selection and survives a cold read and a later Restart', () => {
  const { f, original, failed, closed, back } = changed();
  const returned = back();
  const rows = f.state().restorations!;
  assert.deepEqual(rows[1]!.replaces, failed.binding);
  assert.deepEqual(rows[1]!.source, rows[0]!.member);
  assert.equal(returned.configRevision, original.configRevision);
  assert.deepEqual(returned.restore!.sourceBinding, original.binding);
  const writes = f.writes();
  back();
  assert.equal(f.writes(), writes, 'the same command is the same return');
  assert.throws(() => back('TEST-return', original.binding!), { code: 'conflict' });
  assert.equal(f.cold().readRestorations().restorations.length, 2);
  assert.throws(() => back('TEST-second-return'), { code: 'conflict' });
  closed(returned.binding!);
  assert.throws(() => back('TEST-second-return', returned.binding!), { code: 'conflict' });
  f.action('restart');
  assert.equal(f.cold().readRestorations().restorations.length, 2);
});

test('a return needs the exact closed failed generation, or no record and no claim of it', () => {
  for (const [phase, attached] of [['held', false], ['closed', true]] as const) {
    const { f, failed, closed, back } = changed(), bytes = JSON.stringify(f.state());
    closed(failed.binding!, phase, attached);
    assert.throws(() => back(), { code: 'hold' });
    assert.equal(JSON.stringify(f.state()), bytes);
    closed();
    back(); // The refusal is not remembered.
  }
  const foreign = changed();
  foreign.closed(foreign.original.binding!);
  assert.throws(() => foreign.back(), { code: 'hold' });
  for (const claimed of [true, false]) {
    const { f, back } = changed();
    f.mutate(record => { record.members[0]!.attempts.at(-1)!.claimed = claimed; });
    f.observe(() => ({ attached: false, nativeReady: false }));
    if (claimed) assert.throws(() => back(), { code: 'hold' });
    else back();
  }
});

test('a return cannot select another run, checkpoint, source or revision', () => {
  const { f, original, failed, back } = changed(), bytes = JSON.stringify(f.state());
  const attempts = [
    () => back('TEST-return', { ...failed.binding!, runId: 'TEST-other-run' }),
    () => back('TEST-return', original.binding!),
    () => back('TEST-return', failed.binding!, {}, { ...original.binding!, runId: 'TEST-other-run' }),
    () => back('TEST-return', failed.binding!, {}, { ...original.binding!, generation: 'TEST-older' }),
    () => back('TEST-return', failed.binding!, { configRevision: failed.configRevision }),
    () => back('TEST-return', failed.binding!, { restore: { commandId: 'TEST-return',
      reference: `cp1-${'9'.repeat(64)}`, sourceBinding: original.binding! } }),
  ];
  for (const attempt of attempts)
    assert.throws(attempt, (error) => error instanceof TeamLaunchError && ['conflict', 'hold'].includes(error.code));
  assert.equal(JSON.stringify(f.state()), bytes);
});

test('a plain restore that never opened is replaced by a return only from a released, unattached record', () => {
  const attempt = (phase: 'closed' | 'held', attached: boolean) => {
    const plain = fixture();
    const first = plain.select('TEST-plain');
    plain.observe(() => {
      const record = emptySession(first.binding!, 'TEST-profile', 'TEST-host');
      record.phase = phase;
      if (phase === 'closed') record.custody = 'released';
      return { record, attached, nativeReady: false };
    });
    const bytes = JSON.stringify(plain.state());
    const back = () => plain.select('TEST-return', first, 3, undefined, { replaces: first.binding!,
      member: { restore: { commandId: 'TEST-return', reference: first.restore!.reference,
        sourceBinding: first.restore!.sourceBinding } } as ExpectedLaunchMember });
    return { plain, bytes, back };
  };
  const released = attempt('closed', false);
  released.back();
  assert.equal(released.plain.state().restorations!.length, 2, 'the lost open is replaced by the return');
  for (const [phase, attached] of [['held', false], ['closed', true]] as const) {
    const refused = attempt(phase, attached);
    assert.throws(() => refused.back(), { code: 'hold' });
    assert.equal(JSON.stringify(refused.plain.state()), refused.bytes);
  }
  // A return is never itself replaced: a second loss in a row stays a conflict.
  const second = attempt('closed', false);
  const returned = second.back();
  second.plain.observe(() => {
    const record = emptySession(returned.binding!, 'TEST-profile', 'TEST-host');
    record.phase = 'closed';
    record.custody = 'released';
    return { record, attached: false, nativeReady: false };
  });
  assert.throws(() => second.plain.select('TEST-return-2', returned, 4, undefined, { replaces: returned.binding!,
    member: { restore: { commandId: 'TEST-return-2', reference: returned.restore!.reference,
      sourceBinding: returned.restore!.sourceBinding } } as ExpectedLaunchMember }), { code: 'conflict' });
});

for (const [name, change] of [
  ['a revision change without its options', row => { delete row.configuration; }],
  ['a foreign replaced generation', row => { row.replaces!.generation = 'TEST-foreign'; }],
  ['a removed replacement', row => { delete row.replaces; }],
  ['options on a return', row => { row.configuration = configuration; }],
] as [string, (row: NonNullable<TeamLaunchRecord['restorations']>[number]) => void][])
  test(`a stored selection refuses ${name} even with a recomputed fingerprint`, () => {
    const { f, back } = changed();
    back();
    f.mutate(record => {
      const row = record.restorations![name.startsWith('a revision') ? 0 : 1]!;
      change(row);
      row.fingerprint = restoreSelectionFingerprint(row.member.memberId, row.member.restore!.reference, row.source, row);
    });
    assert.throws(() => f.cold().readRestorations(), { code: 'hold' });
  });

test('a selection refuses an unexplained revision, equal revisions and replay with other options', () => {
  const f = fixture();
  assert.throws(() => f.select('TEST-change', undefined, 2, undefined,
    { member: { configRevision: 'TEST-next-config' } as ExpectedLaunchMember }), { code: 'conflict' });
  assert.throws(() => f.select('TEST-change', undefined, 2, undefined, { configuration }), { code: 'conflict' });
  const member = { configRevision: 'TEST-next-config' } as ExpectedLaunchMember;
  f.select('TEST-change', undefined, 2, undefined, { configuration, member });
  assert.throws(() => f.select('TEST-change', undefined, 2, undefined,
    { configuration: { model: 'TEST-other' }, member }), { code: 'conflict' });
});
