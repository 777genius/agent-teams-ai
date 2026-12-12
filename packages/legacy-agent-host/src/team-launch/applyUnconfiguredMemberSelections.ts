import { runtimeDigest, normalizeBinding } from '../runtime/identity.js';
import { isDeepStrictEqual } from 'node:util';
import { projectInitialLaunchAttempt } from './projectLaunchRestorations.js';
import { validateLaunchRecord } from './validateLaunchRecord.js';
import { validateMemberSelectionChain } from './memberActions.js';
import { validProfileDigestPairs } from '../management/commandIdentity.js';
import { TeamLaunchError } from './contracts.js';
import type {
  TeamLaunchDefinition,
  TeamLaunchRecord,
  ExpectedLaunchMember,
  LaunchMemberRecord,
} from './contracts.js';
import type { RuntimeBinding } from '../runtime/contracts.js';
import { validateRestoreJournal } from './validateRestoreJournal.js';
import {
  liveRosterOriginalDefinition,
  liveRosterValidationRecord,
} from './liveRosterMembership.js';
import type { ActionLaunchRecord } from './memberActions.js';
/** Cold reconstruction of an SDK-free unconfigured skip only. Configured selections use the normal private binding reader. */
export function applyUnconfiguredMemberSelections(
  definition: TeamLaunchDefinition,
  record: ActionLaunchRecord | undefined
): TeamLaunchDefinition {
  if (definition.members.some((member) => !validProfileDigestPairs(member)))
    throw new TeamLaunchError('hold', 'member-action-record');
  if (!record) return definition;
  if (
    record.schemaVersion !== 1 ||
    record.definition.launchId !== definition.launchId ||
    record.fingerprint !== runtimeDigest(record.definition) ||
    record.definition.members.some((member) => !validProfileDigestPairs(member))
  )
    throw new TeamLaunchError('hold', 'member-action-record');
  validateRestoreJournal(record);
  const original = record.liveMembership?.length
    ? liveRosterOriginalDefinition(record)
    : record.definition;
  const members = definition.members.map((member) => {
    if (member.configurationDigest !== null) return member;
    const skip = record.memberActions
      ?.filter(
        (a) =>
          a.phase === 'selected' &&
          a.noAllocation &&
          a.input.action === 'skip' &&
          a.input.memberId === member.memberId
      )
      .at(-1);
    if (!skip) return member;
    if (
      runtimeDigest(skip.source) !== runtimeDigest(member) ||
      runtimeDigest(skip.selected) !==
        runtimeDigest(original.members.find((m) => m.memberId === member.memberId))
    )
      throw new TeamLaunchError('hold', 'member-action-source');
    return structuredClone(skip.selected);
  });
  return {
    ...definition,
    members,
    rosterRevision: runtimeDigest({
      scope: definition.rosterScope ?? definition.launchId,
      members,
    }),
  };
}

export interface UnconfiguredInitialMember {
  readonly member: ExpectedLaunchMember;
  readonly state: LaunchMemberRecord;
}

/** An actual initial null tuple is metadata, never proof of Runtime release or absent material. */
export function readUnconfiguredInitialMember(
  record: TeamLaunchRecord,
  binding: RuntimeBinding
): UnconfiguredInitialMember | undefined {
  const member = record.definition.members.find((row) => row.memberId === binding.memberId);
  if (member?.configurationDigest !== null) return undefined;
  function held(): never {
    throw new TeamLaunchError('hold', 'initial-member-original');
  }
  const expected: ExpectedLaunchMember = {
    memberId: binding.memberId,
    binding: normalizeBinding(binding),
    configurationDigest: null,
    contextDigest: null,
    configRevision: null,
    skipped: member.skipped,
    timeoutMs: 30_000,
  };
  const state = record.members.find((row) => row.memberId === binding.memberId);
  const attempt = state?.attempts[0];
  const attemptId = `initial-${runtimeDigest({ launchId: record.definition.launchId, memberId: binding.memberId })}`;
  if (
    record.definition.launchId !== binding.runId ||
    Object.hasOwn(record.definition, 'capture') ||
    Object.hasOwn(record, 'worktreePreparation') ||
    Object.hasOwn(record, 'worktrees') ||
    typeof member.skipped !== 'boolean' ||
    !isDeepStrictEqual(member, expected) ||
    !state ||
    !attempt ||
    !isDeepStrictEqual(state, {
      memberId: binding.memberId,
      currentAttemptId: attemptId,
      attempts: [projectInitialLaunchAttempt(expected, attemptId, attempt.hostIncarnation)],
    }) ||
    record.preparation?.members.some((row) => row.memberId === binding.memberId) ||
    record.memberActions?.some((row) => row.input.memberId === binding.memberId) ||
    record.retries.some((row) => row.memberIds.includes(binding.memberId)) ||
    record.restorations?.some((row) => row.member.memberId === binding.memberId) ||
    record.resumePreparations?.some((row) =>
      row.members.some((member) => member.memberId === binding.memberId)
    ) ||
    record.nativeAdditions?.some((row) => row.member.memberId === binding.memberId) ||
    record.liveMembership?.some((row) => row.intent.memberId === binding.memberId) ||
    record.readiness?.consumers.some((row) => row.memberId === binding.memberId) ||
    record.readiness?.capture?.targets.some((row) => row.memberId === binding.memberId)
  )
    held();
  return structuredClone({ member, state });
}

/** Same-owner publication replaces only the exact never-qualified initial member and its empty attempt. */
export function applyInitialMemberPreparations(
  record: TeamLaunchRecord,
  inputs: readonly Readonly<{ source: UnconfiguredInitialMember; selected: ExpectedLaunchMember }>[]
): TeamLaunchRecord {
  function held(): never {
    throw new TeamLaunchError('hold', 'initial-member-original');
  }
  if (
    !inputs.length ||
    inputs.length > 256 ||
    new Set(inputs.map((row) => row.selected.memberId)).size !== inputs.length
  )
    held();
  const next = structuredClone(record);
  for (const { source, selected } of inputs) {
    const binding = selected.binding;
    if (
      !binding ||
      !isDeepStrictEqual(readUnconfiguredInitialMember(record, binding), source) ||
      selected.memberId !== source.member.memberId ||
      !isDeepStrictEqual(binding, source.member.binding) ||
      selected.skipped !== source.member.skipped ||
      !validProfileDigestPairs(selected) ||
      !selected.configurationIdentity ||
      !selected.baseConfigurationIdentity ||
      !isDeepStrictEqual(selected.configurationIdentity, selected.baseConfigurationIdentity) ||
      !/^[a-f0-9]{64}$/.test(selected.configurationDigest ?? '') ||
      !/^[a-f0-9]{64}$/.test(selected.baseConfigurationDigest ?? '') ||
      !/^[a-f0-9]{64}$/.test(selected.contextDigest ?? '') ||
      !selected.configRevision ||
      selected.configRevision.length > 256 ||
      !Number.isSafeInteger(selected.runtimeGeneration) ||
      selected.runtimeGeneration! < 0 ||
      Object.hasOwn(selected, 'restore') ||
      !Number.isSafeInteger(selected.timeoutMs) ||
      selected.timeoutMs < 1 ||
      selected.timeoutMs > 300000
    )
      held();
    const index = next.definition.members.findIndex((row) => row.memberId === selected.memberId);
    const state = next.members.find((row) => row.memberId === selected.memberId) ?? held();
    const attempt = source.state.attempts[0] ?? held();
    next.definition.members[index] = structuredClone(selected);
    state.attempts[0] = projectInitialLaunchAttempt(
      selected,
      attempt.attemptId,
      attempt.hostIncarnation
    );
  }
  next.definition.rosterRevision = runtimeDigest({
    scope: next.definition.rosterScope ?? next.definition.launchId,
    members: next.definition.members,
  });
  next.fingerprint = runtimeDigest(next.definition);
  validateLaunchRecord(
    liveRosterValidationRecord(next),
    next.fingerprint,
    next.definition.members.length
  );
  validateMemberSelectionChain(next);
  return next;
}
