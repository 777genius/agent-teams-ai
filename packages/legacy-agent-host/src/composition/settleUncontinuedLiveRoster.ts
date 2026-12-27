import { TeamOwnerError } from '../team/contracts.js';
import { digest } from '../team/identity.js';
import { runtimeDigest } from '../runtime/identity.js';
import { projectLiveRosterReceipt } from '../team/rosterContracts.js';
import type {
  LiveRosterOriginal,
  LiveRosterReceipt,
  TeamLiveRosterMembership,
} from '../team/liveRosterMembership.js';
import type { LiveLaunchIntent } from '../team-launch/liveRosterMembership.js';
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

/** The durable command joined to the launch that this Host retained for it; never a new authority. */
function retainedOriginal(
  options: SettlementOptions,
  team: HostedTeam,
  owner: TeamLiveRosterMembership,
  row: LiveRosterReceipt
) {
  const record = row.liveMembership,
    teamId = team.definition.binding.teamId,
    key = runtimeDigest({ teamId, launchId: record.launchId });
  const retained = options.retainedLaunches.get(key);
  if (!retained || retained.team.owner !== team.owner) return held();
  const current = () => {
    options.assertCurrent(teamId);
    if (
      options.teams.get(teamId) !== team ||
      options.capturedTeams.get(teamId) !== retained.team ||
      options.retainedLaunches.get(key) !== retained ||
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
  const live = retained.launch.liveMembership((work) => owner.withOriginal(original, work));
  return { current, original, live };
}

function sameIntent(intent: LiveLaunchIntent, row: LiveRosterReceipt): boolean {
  const record = row.liveMembership;
  return (
    intent.commandId === row.commandId &&
    intent.originalFingerprint === row.fingerprint &&
    intent.requestDigest === record.requestDigest &&
    intent.principalId === row.principalId &&
    intent.authorityRevision === record.authorityRevision &&
    intent.expectedRevision === record.input.expectedRevision &&
    intent.memberId === record.delta.targetId &&
    intent.kind === record.delta.kind &&
    intent.launchId === record.launchId &&
    intent.sourceCaptureDigest === record.sourceCaptureDigest &&
    intent.hostIncarnation === record.hostIncarnation &&
    intent.cutoff === record.cutoff
  );
}

/**
 * A member edit interrupted by its Host's end has no continuation left. Its published settings stay
 * and its proved-released target becomes a stopped attempt; an unpublished edit is rejected and
 * keeps the old settings. Anything without that proof leaves the original receipt held.
 */
export function settleColdLiveRosterUpdate(
  options: SettlementOptions & Pick<LiveRosterExecutionOptions, 'hostIncarnation'>,
  team: HostedTeam,
  owner: TeamLiveRosterMembership
): void {
  try {
    const row = owner
      .retained(options.profile.principalId)
      .find((value) => !['completed', 'rejected'].includes(value.liveMembership.phase));
    // The Host that began a command alone continues it, whatever its flight is doing now.
    if (
      row?.liveMembership.delta.kind !== 'update' ||
      row.principalId !== options.profile.principalId ||
      row.liveMembership.hostIncarnation === options.hostIncarnation
    )
      return;
    const published = row.liveMembership.publication !== undefined;
    const { current, original, live } = retainedOriginal(options, team, owner, row);
    current();
    const read = () => {
      const view = live.inspect(row.liveMembership.delta.targetId);
      return {
        launch: view.history.find((value) => value.intent.commandId === row.commandId),
        attempts: view.attempts,
      };
    };
    const { launch, attempts } = read();
    if (launch && !sameIntent(launch.intent, row)) return;
    if (published) {
      if (launch?.phase !== 'selected' || launch.rosterRevision !== row.revision) return;
    } else if (
      launch &&
      // A worktree that never reached its complete capture has no release proof.
      (['selected', 'removed', 'compensated'].includes(launch.phase) ||
        (launch.worktree && !launch.capture))
    )
      return;
    const binding = launch?.selected?.binding;
    if (published && !binding) return;
    // Runtime observation stays outside the Team fence.
    const observed = binding && options.runtime.readCapturedSession(binding);
    if (observed) {
      const record = observed.record;
      const claimed = attempts.some(
        (value) => value.attemptId === `live-${runtimeDigest(row.commandId)}` && value.claimed
      );
      const released =
        published && record
          ? ['closed', 'unopened'].includes(record.phase) && record.custody === 'released'
          : !record && !claimed;
      if (observed.attached || !released) return;
    }
    current();
    if (!equal(owner.original(original), row) || !equal(read(), { launch, attempts })) return;
    // Launch first: a failed Team write is recovered from the same durable rows next time.
    if (published) {
      live.failUnclaimed(row.commandId);
      owner.complete(original);
    } else {
      if (launch && launch.phase !== 'rejected') live.rejectReleased(row.commandId);
      owner.rejectReleased(original, 'hold');
    }
    options.onProgress();
  } catch {
    // Unproved or changed originals stay held; the following command reports that durable state.
  }
}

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
  const { current, original, live } = retainedOriginal(options, team, owner, row);
  current();
  const launch = live.read(input.commandId);
  if (
    !['captured', 'rejected'].includes(launch.phase) ||
    launch.rosterRevision !== undefined ||
    launch.captureDigest !== capture.captureDigest ||
    !launch.selected ||
    !equal(launch.selected.binding, binding) ||
    launch.selected.configurationDigest !== capture.target.configurationDigest ||
    !equal(launch.selected.configurationIdentity, capture.target.configurationIdentity) ||
    !sameIntent(launch.intent, row)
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
