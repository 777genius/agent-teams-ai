import { isDeepStrictEqual } from 'node:util';
import { hasUnopenedLaunchQueue } from './launchRetry.js';
import type { TeamLaunchOptions, RuntimeLaunchObservation } from './contracts.js';
import type { LaunchOpening } from './launchPreparation.js';
import { normalizeBinding, runtimeDigest } from '../runtime/identity.js';
import { validateMemberActions } from './memberActions.js';
import { liveRosterSelectionEdges, validateLiveRosterLaunch } from './liveRosterMembership.js';
import { TeamLaunchError } from './contracts.js';
import type {
  TeamLaunchRecord,
  TeamLaunchSummary,
  LaunchAttempt,
  ExpectedLaunchMember,
} from './contracts.js';
/** Same original immutable selections/preparations projection, extracted to preserve owner cohesion. */
export function projectLaunchRestorations(record: TeamLaunchRecord) {
  return structuredClone({
    launchId: record.definition.launchId,
    rosterRevision: record.definition.rosterRevision,
    preparations: (record.resumePreparations ?? []).map(
      ({ fingerprint: _fingerprint, members, ...group }) => ({
        ...group,
        members: members.map(({ stopCommandId: _stop, ...member }) => member),
      })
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
  const member = record.definition.members.find((row) => row.memberId === memberId);
  const state = record.members.find((row) => row.memberId === memberId);
  const attempt = state?.attempts.find((row) => row.attemptId === state.currentAttemptId);
  if (!member || !state || !attempt) throw new TeamLaunchError('hold', 'member-action-source');
  const liveSelections = liveRosterSelectionEdges(record)
    .filter((row) => row.member.memberId === memberId)
    .map((row) => {
      const target = state.attempts.findIndex(
        (item) => item.attemptId === `live-${runtimeDigest(row.commandId)}`
      );
      const sourceAttempt = state.attempts[target - 1];
      // Membership publication appends its new attempt. The preceding attempt
      // belongs to the retained source, including any original no-allocation retry.
      if (!sourceAttempt) throw new TeamLaunchError('hold', 'live-roster-original-attempt');
      return { ...row, sourceRecordRequired: sourceAttempt.everReady };
    });
  return structuredClone({
    launchId: record.definition.launchId,
    member,
    recordRequired: attempt.everReady,
    liveSelections,
    actions: (record.memberActions ?? []).filter((row) => row.input.memberId === memberId),
    restorations: (record.restorations ?? []).filter((row) => row.member.memberId === memberId),
  });
}

/** Pure Launch projections; observation time and Host identity remain supplied by the same owner. */
export function projectLaunchSummary(
  record: TeamLaunchRecord,
  observedAtMs: number,
  current: (member: TeamLaunchRecord['members'][number]) => LaunchAttempt
): TeamLaunchSummary {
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
export function projectInitialLaunchAttempt(
  member: ExpectedLaunchMember,
  attemptId: string,
  hostIncarnation: string
): LaunchAttempt {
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

export function projectLaunchRecord(
  this: LaunchProjectionPorts,
  record: TeamLaunchRecord
): TeamLaunchRecord {
  for (const member of record.members) {
    const definition = record.definition.members.find((item) => item.memberId === member.memberId)!,
      attempt = this.current(member);
    if (definition.skipped) {
      attempt.status = 'skipped';
      attempt.usable = false;
      continue;
    }
    if (!definition.binding || !definition.configurationDigest || !definition.contextDigest) {
      attempt.status = 'failed';
      attempt.reason = 'runtime-unconfigured';
      attempt.noAllocation = true;
      attempt.usable = false;
      continue;
    }
    const preparing = this.active.get(`${member.memberId}:${attempt.attemptId}`);
    if (preparing && !preparing.claimReady) {
      const current =
        !preparing.lost &&
        isDeepStrictEqual(member, preparing.expected) &&
        isDeepStrictEqual(record.definition, preparing.definition) &&
        isDeepStrictEqual(this.options.definition, preparing.definition) &&
        this.now() < attempt.deadlineMs;
      attempt.nativeReady = false;
      attempt.usable = false;
      attempt.controlAvailable = false;
      attempt.status = current ? 'pending-bootstrap' : 'unknown';
      attempt.reason = current ? 'preparing' : 'preparation-unsettled';
      continue;
    }
    if (!attempt.claimed) {
      if (
        attempt.noAllocation &&
        attempt.startedAtMs > 0 &&
        ['pending-bootstrap', 'unknown'].includes(attempt.status)
      ) {
        attempt.status = 'failed';
        attempt.reason = 'no-allocation';
      }
      continue;
    }
    attempt.nativeReady = false;
    attempt.usable = false;
    attempt.controlAvailable = false;
    let observation: RuntimeLaunchObservation;
    try {
      observation = this.options.runtime.read(member.memberId, definition.binding);
    } catch {
      attempt.status = 'unknown';
      attempt.reason = 'observation-unavailable';
      attempt.usable = false;
      continue;
    }
    const source = observation.record;
    attempt.nativeReady = false;
    attempt.usable = false;
    attempt.controlAvailable = false;
    if (!source || hasUnopenedLaunchQueue(observation, definition.binding, attempt)) {
      // Private preparation can still own the original open with no allocated Runtime.
      // Its expiry is uncertainty, not proof that a replacement attempt may allocate.
      const preparing =
        attempt.hostIncarnation === this.options.hostIncarnation &&
        this.active.has(`${member.memberId}:${attempt.attemptId}`);
      const pending = preparing && this.now() < attempt.deadlineMs;
      attempt.status = pending ? 'pending-bootstrap' : preparing ? 'unknown' : 'failed';
      attempt.reason = pending ? 'opening' : preparing ? 'custody-unresolved' : 'no-allocation';
      attempt.noAllocation = !preparing;
      continue;
    }
    attempt.noAllocation = false;
    if (source.phase === 'closed' && source.custody === 'released') {
      attempt.status = 'failed';
      // The Runtime records explicit intent only while the original allocated
      // session is healthy. Its confirmed close does not depend on whether a
      // Team refresh has already persisted context/readiness for that attempt.
      // In particular, Cancel before context confirmation is not a spawn failure.
      attempt.reason = source.explicitStop?.bindingDigest === runtimeDigest(normalizeBinding(definition.binding)) &&
        source.closeClaimed === true &&
        runtimeDigest(normalizeBinding(source.binding)) === runtimeDigest(normalizeBinding(definition.binding)) &&
        source.config?.configRevision === definition.configRevision
        ? 'explicit-stop' : 'stopped';
      continue;
    }
    if (
      runtimeDigest(normalizeBinding(source.binding)) !== runtimeDigest(normalizeBinding(definition.binding)) ||
      source.config?.configRevision !== definition.configRevision
    ) {
      attempt.status = 'unknown';
      attempt.reason = 'binding-mismatch';
      continue;
    }
    // The original factory is still running; unknown custody grants no work/control authority.
    // A cold, completed or expired open continues through the existing UNKNOWN projection below.
    if (
      source.phase === 'opening' &&
      !source.sealed &&
      source.hostIncarnation === this.options.hostIncarnation &&
      attempt.hostIncarnation === this.options.hostIncarnation &&
      this.active.has(`${member.memberId}:${attempt.attemptId}`) &&
      this.now() < attempt.deadlineMs &&
      !source.interactions.some((item) => item.phase !== 'resolved')
    ) {
      attempt.status = 'pending-bootstrap';
      attempt.reason = 'opening';
      continue;
    }
    if (
      !observation.attached ||
      source.hostIncarnation !== this.options.hostIncarnation ||
      source.custody === 'unknown'
    ) {
      attempt.status = 'unknown';
      attempt.reason = source.interactions.some((item) => item.phase !== 'resolved')
        ? 'retained-interaction-unavailable'
        : 'custody-unresolved';
      continue;
    }
    attempt.nativeReady =
      source.nativeReady && observation.nativeReady && source.phase === 'allocated';
    const proof = observation.context;
    if (
      proof &&
      proof.kind === 'native-configuration' &&
      proof.contextDigest === definition.contextDigest &&
      proof.generation === definition.binding.generation &&
      proof.configRevision === definition.configRevision
    )
      attempt.contextApplied = true;
    const permission = source.interactions.some(
      (item) => item.phase === 'pending' || item.phase === 'responding'
    );
    attempt.controlAvailable =
      observation.attached &&
      source.hostIncarnation === this.options.hostIncarnation &&
      !source.sealed;
    if (permission) {
      attempt.controlAvailable =
        source.interactions.some(
          (item) => item.phase === 'pending' && item.expiresAt > this.now()
        ) && !source.sealed;
      attempt.status = 'pending-human';
      attempt.reason = source.interactions.some(
        (item) => item.phase === 'pending' && item.expiresAt <= this.now()
      )
        ? 'interaction-expired'
        : 'human-decision';
      continue;
    }
    if (source.phase === 'closed' || source.sealed) {
      attempt.status = 'failed';
      attempt.reason = 'stopped';
      continue;
    }
    // A lost process ends Runtime observation for good: nativeReady is only set when a session
    // opens. Report it instead of waiting on a bootstrap that cannot finish. The session stays
    // owned, so no retry allocates until its custody is released.
    if (
      source.phase === 'allocated' &&
      !source.closeClaimed &&
      (source.diagnostic === 'observe-ended' || source.diagnostic === 'observe-failed')
    ) {
      attempt.status = 'failed';
      attempt.reason = 'runtime-lost';
      continue;
    }
    if (attempt.status === 'failed' && attempt.reason === 'bootstrap-timeout') continue;
    attempt.usable = attempt.nativeReady && attempt.contextApplied;
    if (attempt.usable) {
      attempt.status = 'ready';
      attempt.reason = 'context-applied';
      attempt.everReady = true;
    } else if (!attempt.everReady && this.now() >= attempt.deadlineMs) {
      attempt.status = 'failed';
      attempt.reason = 'bootstrap-timeout';
    } else {
      attempt.status = 'pending-bootstrap';
      attempt.reason = attempt.contextApplied ? 'dependency-unavailable' : 'context-unconfirmed';
    }
  }
  return record;
}
interface LaunchProjectionPorts {
  readonly options: TeamLaunchOptions;
  readonly active: Pick<ReadonlyMap<string, LaunchOpening>, 'has' | 'get'>;
  current(member: TeamLaunchRecord['members'][number]): LaunchAttempt;
  now(): number;
}
