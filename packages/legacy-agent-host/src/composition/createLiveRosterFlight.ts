import { TeamOwnerError } from '../team/contracts.js';
import { runtimeDigest } from '../runtime/identity.js';
import { TeamLaunchError } from '../team-launch/contracts.js';
import { captureTeamAccountRead } from './captureTeamAccountRead.js';
import type {
  LiveRosterOriginal,
  LiveRosterPreview,
  TeamLiveRosterMembership,
} from '../team/liveRosterMembership.js';
import type { LiveLaunchIntent } from '../team-launch/liveRosterMembership.js';
import type { HostedTeam, MemberEntry } from './MemberEntry.js';
import type { RetainedNativeLaunch } from './createRuntimeNativeMemberCreation.js';
import type {
  LiveRosterExecutionOptions,
  LiveRosterFlight,
  LiveRosterOperation,
  LiveRosterTarget,
} from './executeLiveRosterMembership.js';

export const held = (): never => {
  throw new TeamOwnerError('hold');
};
export const runId = (team: HostedTeam) => team.launchId ?? team.definition.scope.runId;

/** A Team receipt without its launch row would block every later edit, so the launch admits first. */
export function liveRosterLaunchAdmits(
  options: LiveRosterExecutionOptions,
  retained: RetainedNativeLaunch,
  preview: { delta: Pick<LiveRosterPreview['delta'], 'kind' | 'targetId'> },
  cutoff: number,
  transitions = 1
): 'ok' | 'full' | 'busy' {
  const owner = retained.team.owner;
  try {
    retained.launch
      .liveMembership((read) =>
        owner.withLaunchAuthority(options.profile.principalId, 'control', read)
      )
      .assertAdmission({
        launchId: runId(retained.team),
        cutoff,
        kind: preview.delta.kind,
        memberId: preview.delta.targetId,
        transitions,
      });
    return 'ok';
  } catch (error) {
    // `full` only ends with a stop; `busy` (another change, an unfinished restart, an expired deadline) passes.
    return error instanceof TeamLaunchError &&
      ['live-roster-launch-history-full', 'live-roster-member-budget'].includes(error.reason)
      ? 'full'
      : 'busy';
  }
}

/** One fresh receipt and launch intent; a retained receipt never recreates this first-call authority. */
export function createLiveRosterFlight(
  options: LiveRosterExecutionOptions,
  input: LiveRosterOperation,
  team: HostedTeam,
  owner: TeamLiveRosterMembership,
  preview: LiveRosterPreview,
  requestDigest: string,
  selected: { retained: RetainedNativeLaunch; lead?: MemberEntry },
  targets: LiveRosterTarget[],
  admittedAt: number
): LiveRosterFlight {
  if (input.conversation.phase !== 'capture') return held();
  const retained = selected.retained,
    teamOwner = team.owner;
  const sourceCaptureDigest = runtimeDigest(retained.team.capture ?? null);
  const source = {
    launchId: runId(retained.team),
    sourceCaptureDigest,
    hostIncarnation: options.hostIncarnation,
    cutoff: admittedAt + input.conversation.remainingMs,
    assertCurrent() {
      options.assertCurrent(input.teamId);
      if (
        team.owner !== teamOwner ||
        retained.team.owner !== teamOwner ||
        (selected.lead && selected.lead.team.owner !== teamOwner) ||
        runtimeDigest(retained.team.capture ?? null) !== sourceCaptureDigest ||
        options.retainedLaunches.get(
          runtimeDigest({ teamId: input.teamId, launchId: runId(retained.team) })
        ) !== retained
      )
        return held();
    },
  };
  const admitted = owner.begin(options.profile.principalId, preview.input, requestDigest, source);
  if (!admitted.fresh) return held();
  const original: LiveRosterOriginal = {
    ...source,
    principalId: options.profile.principalId,
    commandId: input.commandId,
    fingerprint: admitted.record.fingerprint,
    requestDigest,
    authorityRevision: admitted.record.liveMembership.authorityRevision,
  };
  const launch = retained.launch.liveMembership((callback) =>
    owner.withOriginal(original, callback)
  );
  const selectedMember = launch.inspect(preview.delta.targetId).member;
  const previous =
    [...targets].sort(
      (a, b) => (b.expected.runtimeGeneration ?? -1) - (a.expected.runtimeGeneration ?? -1)
    )[0]?.expected ?? selectedMember;
  if (preview.delta.kind === 'remove' && !previous) return held();
  const intent: LiveLaunchIntent = {
    commandId: input.commandId,
    requestDigest,
    originalFingerprint: admitted.record.fingerprint,
    authorityRevision: original.authorityRevision,
    principalId: original.principalId,
    launchId: source.launchId,
    sourceCaptureDigest,
    expectedRevision: preview.input.expectedRevision,
    hostIncarnation: source.hostIncarnation,
    cutoff: source.cutoff,
    kind: preview.delta.kind,
    memberId: preview.delta.targetId,
    source: selectedMember,
    previous,
  };
  try {
    if (!launch.begin(intent)) return held();
  } catch (error) {
    // The launch journal refused its row (for example its size budget): nothing else was started.
    if (!launch.inspect(intent.memberId).history.some((row) => row.intent.commandId === intent.commandId))
      owner.rejectReleased(original, 'hold');
    throw error;
  }
  return {
    input: structuredClone(input),
    requestDigest,
    bindingDigest: runtimeDigest(input.binding),
    team,
    retained,
    ...(selected.lead
      ? {
          lead: selected.lead,
          withTeamRead: captureTeamAccountRead({
            entry: selected.lead,
            principalId: options.profile.principalId,
            assertCurrent: source.assertCurrent,
          }),
        }
      : {}),
    owner,
    original,
    receipt: admitted.record,
    launch,
    targets,
    intent,
    cutoff: source.cutoff,
    continuation: false,
    openingInvoked: false,
    closed: new Map(),
    readinessCleanup: new Map(),
  };
}
