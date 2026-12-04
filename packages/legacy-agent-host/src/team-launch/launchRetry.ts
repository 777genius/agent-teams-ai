import { TeamLaunchError } from './contracts.js';
import { runtimeDigest as digest } from '../runtime/identity.js';
import { conversationMarker, emptyConversation } from '../runtime/runtimeConversation.js';
import { memberActionBlocksSelection } from './memberActions.js';
import { reuseReadinessForRetry } from './launchReadiness.js';
import type {
  TeamLaunchRecord,
  TeamLaunchDefinition,
  LaunchMemberRecord,
  LaunchAttempt,
  ExpectedLaunchMember,
  TeamLaunchSummary,
  RuntimeLaunchObservation,
} from './contracts.js';
import type { RuntimeBinding } from '../runtime/contracts.js';
import type { MemberActionActor, MemberActionAuthority } from './memberActions.js';
/** An admitted/cancelled Team delivery may persist before any native open.
 * Only the exact unsealed queue with no native evidence is equivalent to no
 * Runtime allocation. The Launch owner still checks its original active attempt. */
export function hasUnopenedLaunchQueue(
  observation: RuntimeLaunchObservation,
  binding: RuntimeBinding,
  attempt: Pick<LaunchAttempt, 'contextApplied' | 'everReady'>
): boolean {
  const source = observation.record;
  return !!source && source.phase === 'unopened' && source.custody === 'released' &&
    !observation.attached && !observation.nativeReady && !observation.context &&
    !attempt.contextApplied && !attempt.everReady &&
    digest(source.binding) === digest(binding) &&
    !source.sealed && !source.nativeReady && source.config === null && source.openFingerprint === null &&
    source.sessionRef === undefined && source.control === undefined && !source.closeClaimed &&
    source.restoredFrom === undefined && source.diagnostic === undefined &&
    // State-only activity is published even before allocation; it is not native evidence.
    Number.isSafeInteger(source.activitySequence ?? 0) && (source.activitySequence ?? 0) >= 0 &&
    (source.conversation === undefined ||
      digest(source.conversation) === digest(conversationMarker(emptyConversation(binding)))) &&
    !source.checkpoints?.length && !source.contextEpochs?.length && source.interactions.length === 0 &&
    source.inputs.every(input =>
      (input.phase === 'admitted' || input.phase === 'cancelled' || input.phase === 'rejected') &&
      input.terminal === undefined && input.preparation === undefined && !input.representedContextEpochs?.length);
}

export interface LaunchRetryInput {
  commandId: string;
  attemptId: string;
  memberIds: string[];
  launchId: string;
  rosterRevision: string;
  expectedAttemptId?: string;
}
export interface NativeLaunchRetryAuthority extends MemberActionAuthority {
  assertCurrent(): void;
  captureTarget(memberId: string): () => void;
}
export interface LaunchRetryJournal {
  definition: TeamLaunchDefinition;
  load(): TeamLaunchRecord;
  write(record: TeamLaunchRecord): void;
  authorized<T>(action: 'read' | 'control', callback: () => T): T;
  project(record: TeamLaunchRecord): TeamLaunchRecord;
  current(member: LaunchMemberRecord): LaunchAttempt;
  initial(member: ExpectedLaunchMember, attemptId: string): LaunchAttempt;
  start(memberId: string, assertAuthority?: () => void): Promise<void> | undefined;
  assertModelReadiness?(memberId: string): void;
  summary(record: TeamLaunchRecord): TeamLaunchSummary;
}
const id = (value: string) => {
  if (typeof value !== 'string' || !value || value.length > 256 || value.includes('\0'))
    throw new TeamLaunchError('invalid', 'id');
};
export function retryLaunchMember(
  journal: LaunchRetryJournal,
  input: LaunchRetryInput,
  native?: NativeLaunchRetryAuthority
): TeamLaunchSummary {
  id(input.commandId);
  id(input.attemptId);
  if (input.expectedAttemptId !== undefined) id(input.expectedAttemptId);
  if (
    !input.memberIds.length ||
    input.memberIds.length > 256 ||
    (input.expectedAttemptId !== undefined && input.memberIds.length !== 1) ||
    new Set(input.memberIds).size !== input.memberIds.length ||
    input.launchId !== journal.definition.launchId ||
    input.rosterRevision !== journal.definition.rosterRevision
  )
    throw new TeamLaunchError('conflict', 'retry-scope');
  const authorized = native?.authorized ?? journal.authorized;
  const actor = native?.captureActor();
  native?.assertCurrent();
  const projected = journal.project(authorized('control', () => structuredClone(journal.load())));
  const fingerprint = digest({
    ...input,
    memberIds: [...input.memberIds].sort(),
    ...(actor ? { actor } : {}),
  });
  native?.assertCurrent();
  if (
    !projected.retries.some(
      (row) => row.commandId === input.commandId || row.attemptId === input.attemptId
    )
  ) {
    const selected = input.memberIds.map((memberId) => {
      const member = journal.definition.members.find((row) => row.memberId === memberId);
      if (!member) throw new TeamLaunchError('conflict', 'retry-member');
      return member;
    });
    for (const member of selected)
      if (member.binding && member.configurationDigest && member.contextDigest)
        journal.assertModelReadiness?.(member.memberId);
  }
  const duplicate = authorized('control', () => {
    const record = journal.load(),
      prior = record.retries.find(
        (row) => row.commandId === input.commandId || row.attemptId === input.attemptId
      );
    if (prior) {
      if (prior.fingerprint !== fingerprint)
        throw new TeamLaunchError('conflict', 'retry-identity');
      return true;
    }
    if (record.retries.length >= 64) throw new TeamLaunchError('hold', 'retry-budget');
    for (const memberId of input.memberIds) {
      if (memberActionBlocksSelection(record, memberId))
        throw new TeamLaunchError('hold', 'member-action-unresolved');
      const member = projected.members.find((m) => m.memberId === memberId),
        target = record.members.find((m) => m.memberId === memberId);
      if (!member || !target || member.currentAttemptId !== target.currentAttemptId)
        throw new TeamLaunchError('conflict', 'retry-member');
      // Only new admissions compare the original failed attempt; retained commands replay above.
      if (input.expectedAttemptId !== undefined && target.currentAttemptId !== input.expectedAttemptId)
        throw new TeamLaunchError('conflict', 'retry-attempt');
      const attempt = journal.current(member);
      if (attempt.status !== 'failed' || !attempt.noAllocation)
        throw new TeamLaunchError('hold', 'generation-replacement-required');
      if (target.attempts.some((a) => a.attemptId === input.attemptId))
        throw new TeamLaunchError('conflict', 'retry-identity');
    }
    for (const memberId of input.memberIds) {
      const target = record.members.find((m) => m.memberId === memberId)!,
        member = journal.definition.members.find((m) => m.memberId === memberId)!;
      target.currentAttemptId = input.attemptId;
      target.attempts.push(journal.initial(member, input.attemptId));
    }
    record.retries.push({
      commandId: input.commandId,
      attemptId: input.attemptId,
      memberIds: [...input.memberIds].sort(),
      fingerprint,
      ...(actor
        ? { native: { actor: structuredClone(actor), input: structuredClone(input) } }
        : {}),
    });
    journal.write(reuseReadinessForRetry(record, input.memberIds, input.commandId, input.attemptId, fingerprint));
    return false;
  });
  if (!duplicate)
    for (const memberId of input.memberIds)
      journal.start(memberId, native?.captureTarget(memberId));
  return journal.summary(
    journal.project(authorized('read', () => structuredClone(journal.load())))
  );
}
export function readNativeRetry(
  record: TeamLaunchRecord,
  commandId: string,
  memberId: string,
  actor: MemberActionActor
) {
  id(commandId);
  const row = record.retries.find((r) => r.commandId === commandId);
  if (!row) return null;
  if (
    !row.native ||
    row.memberIds.length !== 1 ||
    row.memberIds[0] !== memberId ||
    digest(row.native.actor) !== digest(actor)
  )
    throw new TeamLaunchError('forbidden', 'retry-actor');
  return {
    commandId: row.commandId,
    attemptId: row.attemptId,
    current: row.memberIds.every(
      (id) => record.members.find((m) => m.memberId === id)?.currentAttemptId === row.attemptId
    ),
  };
}
export function validateNativeRetries(record: TeamLaunchRecord): void {
  for (const row of record.retries) {
    if (!row.native) continue;
    const { actor, input } = row.native;
    if (
      !actor ||
      typeof actor.principalId !== 'string' ||
      !actor.principalId ||
      !Number.isSafeInteger(actor.authorityRevision) ||
      actor.authorityRevision < 1 ||
      !/^[a-f0-9]{64}$/.test(actor.inputAuthority ?? '') ||
      !input ||
      input.commandId !== row.commandId ||
      input.attemptId !== row.attemptId ||
      input.launchId !== record.definition.launchId ||
      digest([...input.memberIds].sort()) !== digest(row.memberIds) ||
      row.fingerprint !== digest({ ...input, memberIds: [...input.memberIds].sort(), actor })
    )
      throw new TeamLaunchError('hold', 'retry-native-corrupt');
  }
}
