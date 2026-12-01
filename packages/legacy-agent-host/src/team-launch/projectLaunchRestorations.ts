import { runtimeDigest } from '../runtime/identity.js';
import { validateMemberActions } from './memberActions.js';
import { liveRosterSelectionEdges, validateLiveRosterLaunch } from './liveRosterMembership.js';
import { TeamLaunchError } from './contracts.js';
import type { TeamLaunchRecord, TeamLaunchSummary, LaunchAttempt, ExpectedLaunchMember } from './contracts.js';
/** Same original immutable selections/preparations projection, extracted to preserve owner cohesion. */
export function projectLaunchRestorations(record: TeamLaunchRecord) {
  return structuredClone({
    launchId: record.definition.launchId,
    rosterRevision: record.definition.rosterRevision,
    preparations: (record.resumePreparations ?? []).map(
      ({ fingerprint: _fingerprint, ...group }) => group
    ),
    restorations: (record.restorations ?? []).map(({ commandId, member }) => ({
      commandId,
      member,
      current:
        runtimeDigest(
          record.definition.members.find((row) => row.memberId === member.memberId)?.binding
        ) === runtimeDigest(member.binding),
    })),
  });
}

/** One original validated record supplies read-only lineage and allocation witnesses. */
export function projectLaunchActivityLineage(record: TeamLaunchRecord, memberId: string) {
  validateMemberActions(record);
  validateLiveRosterLaunch(record);
  const member = record.definition.members.find(row => row.memberId === memberId);
  const state = record.members.find(row => row.memberId === memberId);
  const attempt = state?.attempts.find(row => row.attemptId === state.currentAttemptId);
  if (!member || !state || !attempt) throw new TeamLaunchError('hold', 'member-action-source');
  const liveSelections = liveRosterSelectionEdges(record).filter(row => row.member.memberId === memberId)
    .map(row => {
      const target = state.attempts.findIndex(item => item.attemptId === `live-${runtimeDigest(row.commandId)}`);
      const sourceAttempt = state.attempts[target - 1];
      // Membership publication appends its new attempt. The preceding attempt
      // belongs to the retained source, including any original no-allocation retry.
      if (!sourceAttempt) throw new TeamLaunchError('hold', 'live-roster-original-attempt');
      return { ...row, sourceRecordRequired: sourceAttempt.everReady };
    });
  return structuredClone({
    launchId: record.definition.launchId, member, recordRequired: attempt.everReady,
    liveSelections,
    actions: (record.memberActions ?? []).filter(row => row.input.memberId === memberId),
    restorations: (record.restorations ?? []).filter(row => row.member.memberId === memberId),
  });
}

/** Pure Launch projections; observation time and Host identity remain supplied by the same owner. */
export function projectLaunchSummary(record: TeamLaunchRecord, observedAtMs: number,
  current: (member: TeamLaunchRecord['members'][number]) => LaunchAttempt): TeamLaunchSummary {
  const members = record.members.map((member) => ({
    memberId: member.memberId,
    binding: record.definition.members.find((item) => item.memberId === member.memberId)!.binding,
    attempt: publicAttempt(current(member)),
  }));
  const ready = members.filter((member) => member.attempt.usable).length;
  const memberStarts = record.members.flatMap((member) =>
    member.attempts.filter((attempt) => attempt.claimed).map((attempt) => attempt.startedAtMs)
  );
  return {
    launchId: record.definition.launchId,
    rosterRevision: record.definition.rosterRevision,
    startedAtMs: record.startedAtMs ?? (memberStarts.length ? Math.min(...memberStarts) : null),
    observedAtMs,
    status:
      ready > 0 && members.every((item) => ['ready', 'skipped'].includes(item.attempt.status))
        ? 'ready'
        : ready > 0
          ? 'partial'
          : members.some((item) => item.attempt.status === 'failed')
            ? 'failed'
            : 'pending',
    ready,
    expected: members.length,
    retryCapability: 'same-binding-no-allocation-only',
    ...(record.preparation
      ? {
          admission: {
            commandId: record.preparation.commandId,
            sourceRosterRevision: record.preparation.sourceRosterRevision,
            members: record.preparation.members.map(({ memberId, configuration }) => ({
              memberId,
              configuration,
            })),
          },
        }
      : record.startCommandId && record.sourceRosterRevision
        ? {
            admission: {
              commandId: record.startCommandId,
              sourceRosterRevision: record.sourceRosterRevision,
              members: [],
            },
          }
        : {}),
    members,
  };
}
function publicAttempt(attempt: LaunchAttempt): LaunchAttempt {
  return {
    attemptId: attempt.attemptId,
    hostIncarnation: attempt.hostIncarnation,
    startedAtMs: attempt.startedAtMs,
    deadlineMs: attempt.deadlineMs,
    claimed: attempt.claimed,
    status: attempt.status,
    reason: attempt.reason,
    nativeReady: attempt.nativeReady,
    contextApplied: attempt.contextApplied,
    everReady: attempt.everReady,
    usable: attempt.usable,
    controlAvailable: attempt.controlAvailable,
    noAllocation: attempt.noAllocation,
  };
}
export function projectInitialLaunchAttempt(member: ExpectedLaunchMember, attemptId: string,
  hostIncarnation: string): LaunchAttempt {
  const missing = !member.binding || !member.configurationDigest || !member.contextDigest;
  return {
    attemptId,
    hostIncarnation,
    startedAtMs: 0,
    deadlineMs: 0,
    claimed: false,
    status: member.skipped ? 'skipped' : missing ? 'failed' : 'not-started',
    reason: member.skipped ? 'launch-policy' : missing ? 'runtime-unconfigured' : 'not-started',
    nativeReady: false,
    contextApplied: false,
    everReady: false,
    usable: false,
    controlAvailable: false,
    noAllocation: missing,
  };
}
