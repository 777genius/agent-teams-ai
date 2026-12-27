import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TeamOwnerStore } from '../dist/adapters/team/TeamOwnerStore.js';
import { FileTeamRuntimeBindings } from '../dist/adapters/team/FileTeamRuntimeBindings.js';
import { runtimeDigest } from '../dist/runtime/identity.js';
import { launchPreparationFingerprint } from '../dist/team-launch/launchPreparation.js';
import { validateLaunchRecord } from '../dist/team-launch/validateLaunchRecord.js';
import { liveRosterValidationRecord, validateLiveLaunchPreparation } from '../dist/team-launch/liveRosterMembership.js';
import { applyUnconfiguredMemberSelections } from '../dist/team-launch/applyUnconfiguredMemberSelections.js';
import { attachLaunchReadiness, selectedReadiness, selectedReadinessSource,
  validateLaunchReadiness } from '../dist/team-launch/launchReadiness.js';
import type { TestContext } from 'node:test';
import type { ProfileDigestIdentity } from '../src/management/commandIdentity.ts';
import type { MemberActionRecord } from '../src/team-launch/memberActions.ts';
import type { ExpectedLaunchMember, TeamLaunchRecord } from '../src/team-launch/contracts.ts';
import type { LiveLaunchIntent, LiveLaunchMembership } from '../src/team-launch/liveRosterMembership.ts';

const d = runtimeDigest;
const binding = {
  backendId: 'TEST-backend', teamId: 'TEST-team', runId: 'TEST-launch',
  memberId: 'TEST-member', generation: 'TEST-original',
};
const recipe = { provider: 'TEST-provider', generation: 1 };
const preparedDigest = d(recipe);
const baseDigest = d({ base: 'TEST-selected-base' });
const source: ExpectedLaunchMember = {
  memberId: binding.memberId, binding, skipped: false, timeoutMs: 10_000,
  runtimeGeneration: 1, configRevision: 'TEST-revision',
  configurationDigest: preparedDigest, baseConfigurationDigest: baseDigest,
  contextDigest: d({ context: 'TEST' }),
};
const actor = { principalId: 'TEST-human', authorityRevision: 1 };
function action(
  commandId: string, original: ExpectedLaunchMember,
  selected: ExpectedLaunchMember, kind: 'restart' | 'skip'
): MemberActionRecord {
  const input = {
    commandId, launchId: binding.runId, rosterRevision: 'TEST-original-roster',
    memberId: binding.memberId, expectedGeneration: original.binding!.generation,
    action: kind,
  };
  const record = {
    input, actor, noAllocation: false, sourceAttemptId: 'TEST-attempt-' + commandId,
    source: original, selected,
  };
  return { ...record, fingerprint: d(record), phase: 'selected' };
}
function makeRecord(includeSkip: boolean): TeamLaunchRecord {
  const restarted: ExpectedLaunchMember = {
    ...source, binding: {
      ...binding,
      generation: 'restart-' + d({ commandId: 'TEST-restart', sourceBinding: binding }),
    },
    runtimeGeneration: 2, configurationDigest: d({ ...recipe, generation: 2 }),
  };
  const restart = action('TEST-restart', source, restarted, 'restart');
  const skip = action('TEST-skip', restarted, { ...restarted, skipped: true }, 'skip');
  const definition = {
    launchId: binding.runId, rosterRevision: 'TEST-current-roster',
    members: [includeSkip ? skip.selected : restart.selected],
  };
  const preparationInput = {
    commandId: 'TEST-launch', sourceRosterRevision: 'TEST-original-roster',
    members: [{
      memberId: binding.memberId, configuration: { model: 'TEST-configured-model' },
      configurationDigest: preparedDigest, baseConfigurationDigest: baseDigest,
      configRevision: 'TEST-revision',
    }],
  };
  return {
    schemaVersion: 1,
    definition,
    fingerprint: d(definition),
    preparation: { ...preparationInput, fingerprint: launchPreparationFingerprint(preparationInput) },
    memberActions: includeSkip ? [restart, skip] : [restart],
    members: [{
      memberId: binding.memberId,
      currentAttemptId: 'TEST-current-attempt',
      attempts: [{
        attemptId: 'TEST-current-attempt', hostIncarnation: 'TEST-host',
        startedAtMs: 0, deadlineMs: 10_000, claimed: false,
        status: 'not-started', reason: 'pending',
        nativeReady: false, contextApplied: false, everReady: false,
        usable: false, controlAvailable: false, noAllocation: true,
      }],
    }],
    retries: [],
  };
}
function checked(record: TeamLaunchRecord) {
  record.fingerprint = d(record.definition);
  validateLaunchRecord(record, record.fingerprint, 1);
}
function changed<T>(value: T): T { return structuredClone(value); }

test('configured Restart and Restart-then-Skip preserve original preparation through full journal validation', () => {
  for (const skipped of [false, true]) {
    const record = makeRecord(skipped), before = JSON.stringify(record.preparation);
    assert.doesNotThrow(() => checked(record));
    assert.equal(JSON.stringify(record.preparation), before);
    assert.notEqual(record.definition.members[0]!.configurationDigest, preparedDigest);
  }
});

test('prepared Restart cannot borrow another digest, source, generation or unresolved action', () => {
  for (const mutate of [
    (r: TeamLaunchRecord) => {
      r.memberActions![0]!.source.configurationDigest = d('TEST-forged-origin');
      const row = r.memberActions![0]!;
      row.fingerprint = d({
        input: row.input, actor: row.actor, noAllocation: row.noAllocation,
        sourceAttemptId: row.sourceAttemptId, source: row.source, selected: row.selected,
      });
    },
    (r: TeamLaunchRecord) => { r.memberActions![0]!.phase = 'requested'; },
    (r: TeamLaunchRecord) => { r.definition.members[0]!.configurationDigest = d('TEST-injected'); },
    (r: TeamLaunchRecord) => { r.definition.members[0]!.configRevision = 'TEST-replacement'; },
    (r: TeamLaunchRecord) => { r.memberActions = []; },
  ]) {
    const record = changed(makeRecord(false));
    mutate(record);
    assert.throws(() => checked(record), /Team launch hold/);
  }
});

test('a forged Skip and changed prepared bytes cannot authorize the original launch', () => {
  const forged = makeRecord(true);
  forged.definition.members[0]!.skipped = false;
  assert.throws(() => checked(forged), /Team launch hold/);
  const changedPreparation = makeRecord(false);
  changedPreparation.preparation!.members[0]!.configurationDigest = d('TEST-forged-preparation');
  assert.throws(() => checked(changedPreparation), /Team launch hold/);
});

test('prepared origin survives a qualified Restore followed by fresh Restart and Skip', () => {
  const record = changed(makeRecord(true)), previous = record.definition.members[0]!;
  const reference = 'cp1-' + d('TEST-checkpoint');
  const restored: ExpectedLaunchMember = {
    ...previous, skipped: false,
    binding: { ...binding, generation: 'TEST-restored-generation' },
    runtimeGeneration: 3, configurationDigest: d('TEST-restored-recipe'),
    restore: { commandId: 'TEST-restore', reference, sourceBinding: previous.binding! },
  };
  record.restorations = [{
    commandId: 'TEST-restore', fingerprint: d({ memberId: binding.memberId, reference }),
    member: restored,
  }];
  const { restore: _restore, ...fresh } = restored;
  const restarted: ExpectedLaunchMember = {
    ...fresh, binding: { ...binding,
      generation: 'restart-' + d({ commandId: 'TEST-restart-after-restore', sourceBinding: restored.binding }),
    },
    runtimeGeneration: 4, configurationDigest: d('TEST-restarted-restored-recipe'),
  };
  const restart = action('TEST-restart-after-restore', restored, restarted, 'restart');
  const skip = action('TEST-skip-after-restore', restarted, { ...restarted, skipped: true }, 'skip');
  record.memberActions!.push(restart, skip);
  record.definition.members = [skip.selected];
  const prepared = JSON.stringify(record.preparation);
  assert.doesNotThrow(() => checked(record));
  assert.doesNotThrow(() => checked(changed(record)));
  assert.equal(JSON.stringify(record.preparation), prepared);
  const unmatched = changed(record);
  const row = unmatched.restorations![0]!;
  row.member = { ...row.member, configurationDigest: d('TEST-unmatched-restore') };
  assert.equal(unmatched.memberActions!.at(-2)!.source.configurationDigest, restored.configurationDigest);
  assert.throws(() => checked(unmatched), /Team launch hold/);
});

test('prepared Restart and Skip remain readable through the live Remove and Restore owning wrapper', () => {
  const record = changed(makeRecord(true)), previous = record.definition.members[0]!;
  const intent = (commandId: string, kind: 'remove' | 'restore'): LiveLaunchIntent => ({
    commandId, kind, requestDigest: d(commandId), originalFingerprint: d('TEST-original-command'),
    authorityRevision: 1, principalId: 'TEST-human', launchId: binding.runId,
    sourceCaptureDigest: d(previous), expectedRevision: d('TEST-expected-roster'),
    hostIncarnation: 'TEST-host', cutoff: 1000, memberId: binding.memberId,
    source: previous, previous,
  });
  const removed = intent('TEST-live-remove', 'remove');
  const restored = intent('TEST-live-restore', 'restore');
  const next: ExpectedLaunchMember = {
    ...previous, skipped: false,
    binding: { ...binding, generation: 'live-' + d({
      commandId: restored.commandId, requestDigest: restored.requestDigest,
      previous: previous.binding,
    }) },
    runtimeGeneration: 3, configurationDigest: d('TEST-fresh-base'),
    baseConfigurationDigest: d('TEST-fresh-base'), configRevision: 'TEST-fresh-revision',
    contextDigest: d('TEST-fresh-context'),
  };
  const capture = { provider: 'TEST-fresh-provider' };
  const rows: LiveLaunchMembership[] = [
    { intent: removed, fingerprint: d(removed), phase: 'removed', rosterRevision: d('TEST-removed') },
    { intent: restored, fingerprint: d(restored), phase: 'selected', rosterRevision: d('TEST-restored'),
      selected: next, capture, captureDigest: d(capture) },
  ];
  record.liveMembership = rows;
  record.definition.members = [next];
  record.fingerprint = d(record.definition);
  const before = JSON.stringify(record);
  const check = (value: TeamLaunchRecord) => validateLaunchRecord(
    liveRosterValidationRecord(value), value.fingerprint, value.members.length
  );
  assert.doesNotThrow(() => validateLiveLaunchPreparation(record));
  assert.doesNotThrow(() => check(record));
  assert.doesNotThrow(() => check(changed(record)));
  assert.equal(JSON.stringify(record), before, 'historical preparation and graph bytes stay immutable');
  const forged = changed(record);
  forged.preparation!.members[0]!.configurationDigest = d('TEST-forged-prepared-origin');
  assert.throws(() => check(forged), /Team launch hold/);
  assert.throws(() => validateLiveLaunchPreparation(forged), /Team launch hold/);
  const forgedHistory = changed(record);
  forgedHistory.liveMembership![0]!.fingerprint = d('TEST-forged-live-history');
  assert.throws(() => check(forgedHistory), /Team launch hold/);
  assert.throws(() => validateLiveLaunchPreparation(forgedHistory), /Team launch hold/);
});

const protectedIdentity: ProfileDigestIdentity = {
  version: 1, fingerprintKdf: { version: 1, salt: '1'.repeat(32) },
};
const foreignIdentity: ProfileDigestIdentity = {
  version: 1, fingerprintKdf: { version: 1, salt: '2'.repeat(32) },
};
function reseal(record: TeamLaunchRecord): TeamLaunchRecord {
  for (const row of record.memberActions ?? []) {
    const { fingerprint: _fingerprint, phase: _phase, ...body } = row;
    row.fingerprint = d(body);
  }
  if (record.preparation) record.preparation.fingerprint = launchPreparationFingerprint(record.preparation);
  record.fingerprint = d(record.definition);
  return record;
}
function protectedRecord(skipped: boolean, protectedBase: boolean): TeamLaunchRecord {
  const record = changed(makeRecord(skipped));
  for (const member of [
    ...record.definition.members, ...record.preparation!.members,
    ...record.memberActions!.flatMap(row => [row.source, row.selected]),
  ]) {
    member.configurationIdentity = changed(protectedIdentity);
    if (protectedBase) member.baseConfigurationIdentity = changed(protectedIdentity);
  }
  return reseal(record);
}
function physicalBindings(t: TestContext, record: TeamLaunchRecord) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-paired-launch-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = new TeamOwnerStore(root, 'TEST-paired-team');
  store.write('launches/' + d(binding.runId) + '.json', record);
  return new FileTeamRuntimeBindings(store);
}

for (const protectedBase of [false, true]) {
  test((protectedBase ? 'protected' : 'legacy') + ' base and protected effective pairs survive Restart and Skip', t => {
    const record = protectedRecord(true, protectedBase), before = changed(record);
    assert.doesNotThrow(() => checked(record));
    const selected = physicalBindings(t, record).current(binding)!;
    assert.deepEqual(selected.configurationIdentity, protectedIdentity);
    assert.equal(Object.hasOwn(selected, 'baseConfigurationIdentity'), protectedBase);
    if (protectedBase) assert.deepEqual(selected.baseConfigurationIdentity, protectedIdentity);
    assert.equal(selected.configurationDigest, record.definition.members[0]!.configurationDigest);
    assert.equal(selected.baseConfigurationDigest, baseDigest);
    assert.equal(selected.skipped, true);
    assert.equal(selected.workAllowed, false);
    assert.deepEqual(record, before);
  });
}

for (const field of ['configurationIdentity', 'baseConfigurationIdentity'] as const) {
  for (const loss of ['missing', 'foreign', 'own-undefined'] as const) {
    test('preparation ' + field + ' ' + loss + ' cannot borrow the unchanged selection hash', () => {
      const record = protectedRecord(true, true), member = record.preparation!.members[0]!;
      if (loss === 'missing') delete member[field];
      else if (loss === 'foreign') member[field] = changed(foreignIdentity);
      else Reflect.set(member, field, undefined);
      reseal(record);
      assert.throws(() => checked(record), /Team launch hold/);
    });
  }
}

test('paired metadata cannot replace required hashes or turn null Skip into a configured selection', () => {
  for (const field of ['configurationDigest', 'baseConfigurationDigest'] as const) {
    const record = protectedRecord(false, true);
    Reflect.deleteProperty(record.preparation!.members[0]!, field);
    reseal(record);
    assert.throws(() => checked(record), /Team launch hold/);
  }
  const member: ExpectedLaunchMember = { memberId: 'TEST-unconfigured', binding: null,
    configurationDigest: null, contextDigest: null, configRevision: null, skipped: true, timeoutMs: 1000 };
  const definition = { launchId: binding.runId, rosterRevision: 'TEST-unconfigured', members: [member] };
  assert.deepEqual(applyUnconfiguredMemberSelections(definition, undefined), definition);
  for (const identity of [protectedIdentity, undefined]) {
    const invalid = changed(definition);
    Reflect.set(invalid.members[0]!, 'configurationIdentity', identity);
    assert.throws(() => applyUnconfiguredMemberSelections(invalid, undefined), /Team launch hold/);
  }
});

test('readiness consumers and direct selectors compare the actual effective and base pairs', () => {
  const record = protectedRecord(false, true), member = record.definition.members[0]!;
  const withReadiness = attachLaunchReadiness(record, { consumer: {
    memberId: member.memberId, actionId: 'TEST-continuation', actorDigest: d(actor), inputDigest: d('TEST-input'),
    binding: member.binding!, baseConfigurationDigest: member.baseConfigurationDigest!,
    baseConfigurationIdentity: changed(protectedIdentity), configurationDigest: member.configurationDigest!,
    configurationIdentity: changed(protectedIdentity), configRevision: member.configRevision!,
    continuation: { reference: 'cp1-' + d('TEST-source'), sourceBinding: binding },
  } });
  const selected = { binding: member.binding!, configRevision: member.configRevision!,
    configurationDigest: member.configurationDigest!, configurationIdentity: changed(protectedIdentity) };
  assert.doesNotThrow(() => selectedReadiness(withReadiness, selected));
  assert.ok(selectedReadinessSource(withReadiness, selected));
  for (const field of ['configurationIdentity', 'baseConfigurationIdentity'] as const) {
    for (const identity of [undefined, foreignIdentity]) {
      const changedRecord = changed(withReadiness), consumer = changedRecord.readiness!.consumers[0]!;
      if (identity === undefined) delete consumer[field];
      else consumer[field] = changed(identity);
      const { consumerId: _consumerId, disposition: _disposition, ...body } = consumer;
      consumer.consumerId = d(body);
      assert.throws(() => validateLaunchReadiness(changedRecord), /Team launch hold/);
      Reflect.set(consumer, field, undefined);
      assert.throws(() => validateLaunchReadiness(changedRecord), /Team launch hold/);
    }
  }
  const absent = { ...selected };
  Reflect.deleteProperty(absent, 'configurationIdentity');
  assert.throws(() => selectedReadiness(withReadiness, absent), /Team launch hold/);
  Reflect.set(absent, 'configurationIdentity', undefined);
  assert.throws(() => selectedReadinessSource(withReadiness, absent), /Team launch hold/);
});

test('checkpoint fallback projects the effective pair from its one actual prepared parent', t => {
  const record = protectedRecord(false, true), original = record.memberActions![0]!.source;
  delete record.memberActions;
  const reference = 'cp1-' + d('TEST-checkpoint-pair');
  const restored: ExpectedLaunchMember = { ...original,
    binding: { ...binding, generation: 'TEST-paired-restore' }, runtimeGeneration: 2,
    configurationDigest: d('TEST-protected-restored-profile'),
    restore: { commandId: 'TEST-paired-restore', reference, sourceBinding: binding },
  };
  record.definition.members = [restored];
  record.restorations = [{ commandId: restored.restore!.commandId,
    fingerprint: d({ memberId: binding.memberId, reference }), member: restored }];
  const attempt = record.members[0]!.attempts[0]!;
  record.members[0]!.attempts = [
    { ...attempt, attemptId: 'TEST-source-attempt', claimed: true, noAllocation: false },
    { ...attempt, attemptId: 'restore-' + d(restored.restore!.commandId) },
  ];
  record.members[0]!.currentAttemptId = record.members[0]!.attempts[1]!.attemptId;
  reseal(record);
  assert.doesNotThrow(() => checked(record));
  const selected = physicalBindings(t, record).current(binding, reference)!;
  assert.equal(selected.configurationDigest, restored.configurationDigest);
  assert.equal(selected.checkpointSource!.configurationDigest, preparedDigest);
  assert.deepEqual(selected.checkpointSource!.configurationIdentity, protectedIdentity);
  assert.deepEqual(selected.checkpointSource!.baseConfigurationIdentity, protectedIdentity);
  assert.equal(selected.checkpointSource!.generation, undefined);
});
