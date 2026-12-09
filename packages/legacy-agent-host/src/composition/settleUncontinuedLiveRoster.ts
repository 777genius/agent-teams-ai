import { TeamOwnerError } from '../team/contracts.js';
import { digest } from '../team/identity.js';
import { runtimeDigest } from '../runtime/identity.js';
import { projectLiveRosterReceipt } from '../team/rosterContracts.js';
import type { TeamLiveRosterMembership, LiveRosterOriginal } from '../team/liveRosterMembership.js';
import type { HostedTeam } from './MemberEntry.js';
import type {
  LiveRosterExecutionOptions,
  LiveRosterFlight,
  LiveRosterOperation,
} from './executeLiveRosterMembership.js';
import type { RuntimeOwner } from '../runtime/RuntimeOwner.js';

type SettlementOptions = Pick<
  LiveRosterExecutionOptions,
  'profile' | 'teams' | 'capturedTeams' | 'retainedLaunches' | 'assertCurrent' | 'onProgress'
> & {
  runtime: Pick<RuntimeOwner, 'readCapturedSession'>;
};
const held = (): never => {
  throw new TeamOwnerError('hold');
};
const equal = (left: unknown, right: unknown) =>
  runtimeDigest(left ?? null) === runtimeDigest(right ?? null);

/** Existing Team/Launch owners can reject only an exact capture that never entered Runtime. */
export function settleUncontinuedLiveRoster(
  options: SettlementOptions,
  input: LiveRosterOperation,
  team: HostedTeam,
  owner: TeamLiveRosterMembership,
  flight?: Pick<LiveRosterFlight, 'continuation' | 'settling'>
) {
  if (input.method !== 'team.roster.lookup' || input.conversation.phase !== 'settle') return held();
  const row = owner
    .retained(options.profile.principalId)
    .find((value) => value.commandId === input.commandId);
  if (!row) return held();
  const record = row.liveMembership,
    capture = record.capture;
  if (
    row.principalId !== options.profile.principalId ||
    record.requestDigest !== digest({ commandId: input.commandId, payload: input.payload }) ||
    !capture ||
    capture.captureDigest !== input.conversation.captureDigest ||
    !capture.runtimeBinding ||
    capture.teamId !== input.teamId ||
    !['captured', 'rejected'].includes(record.phase) ||
    record.publication ||
    record.selection ||
    record.delta.kind === 'remove' ||
    (flight?.continuation && !flight.settling && record.phase !== 'rejected')
  )
    return held();
  const binding = capture.runtimeBinding;
  const retained = options.retainedLaunches.get(
    runtimeDigest({ teamId: input.teamId, launchId: record.launchId })
  );
  if (!retained || retained.team.owner !== team.owner) return held();
  const current = () => {
    options.assertCurrent(input.teamId);
    if (
      options.teams.get(input.teamId) !== team ||
      options.capturedTeams.get(input.teamId) !== retained.team ||
      options.retainedLaunches.get(
        runtimeDigest({ teamId: input.teamId, launchId: record.launchId })
      ) !== retained ||
      runtimeDigest(retained.team.capture ?? null) !== record.sourceCaptureDigest
    )
      return held();
  };
  const original: LiveRosterOriginal = {
    commandId: row.commandId,
    principalId: row.principalId,
    fingerprint: row.fingerprint,
    requestDigest: record.requestDigest,
    authorityRevision: record.authorityRevision,
    launchId: record.launchId,
    sourceCaptureDigest: record.sourceCaptureDigest,
    hostIncarnation: record.hostIncarnation,
    cutoff: record.cutoff,
    assertCurrent: current,
  };
  current();
  const live = retained.launch.liveMembership((work) => owner.withOriginal(original, work));
  const launch = live.read(input.commandId);
  if (
    !['captured', 'rejected'].includes(launch.phase) ||
    launch.rosterRevision !== undefined ||
    launch.captureDigest !== capture.captureDigest ||
    !launch.selected ||
    !equal(launch.selected.binding, binding) ||
    launch.selected.configurationDigest !== capture.target.configurationDigest ||
    !equal(launch.selected.configurationIdentity, capture.target.configurationIdentity) ||
    launch.intent.commandId !== row.commandId ||
    launch.intent.originalFingerprint !== row.fingerprint ||
    launch.intent.requestDigest !== record.requestDigest ||
    launch.intent.principalId !== row.principalId ||
    launch.intent.authorityRevision !== record.authorityRevision ||
    launch.intent.expectedRevision !== record.input.expectedRevision ||
    launch.intent.memberId !== record.delta.targetId ||
    launch.intent.kind !== record.delta.kind ||
    launch.intent.launchId !== record.launchId ||
    launch.intent.sourceCaptureDigest !== record.sourceCaptureDigest ||
    launch.intent.hostIncarnation !== record.hostIncarnation ||
    launch.intent.cutoff !== record.cutoff
  )
    return held();
  const before = owner.original(original);
  // Runtime observation stays outside the Team fence and must show no allocation at all.
  const observed = options.runtime.readCapturedSession(binding);
  if (observed.attached || observed.record !== undefined) return held();
  current();
  if (!equal(owner.original(original), before) || !equal(live.read(input.commandId), launch))
    return held();
  if (flight) flight.settling = true;
  // The first write can be recovered from its exact durable Launch row if Team publication fails.
  if (launch.phase !== 'rejected') live.rejectReleased(input.commandId);
  const result =
    record.phase === 'rejected'
      ? projectLiveRosterReceipt(owner.original(original))
      : owner.rejectReleased(original, 'hold');
  current();
  options.onProgress();
  return result;
}
