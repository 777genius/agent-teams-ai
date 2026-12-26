import { teamRosterRevision } from '../team/rosterSchema.js';
import { settledRuntimeWork } from '../runtime/settledRuntimeInput.js';
import { TeamOwnerError } from '../team/contracts.js';
import { memberBinding } from '../team/DeliveryRecovery.js';
import { runtimeDigest } from '../runtime/identity.js';
import { RuntimeOwnerError } from '../runtime/contracts.js';
import { TeamLaunchError } from '../team-launch/contracts.js';
import { runtimeLaunchMembers } from './runtimeLaunchMembers.js';
import type { RuntimeMemberBinding, TeamMember } from '../team/contracts.js';
import type { RuntimeOwner } from '../runtime/RuntimeOwner.js';
import type { TeamLaunchOwner } from '../team-launch/TeamLaunchOwner.js';
import type { MemberEntry, HostedTeam, RuntimeMemberObservation } from './MemberEntry.js';
import type { CapturedProviderCurrent } from '../team/TeamOwner.js';
export interface RetainedLaunchInspection {
  team: HostedTeam;
  launch: TeamLaunchOwner;
  entries?: readonly MemberEntry[];
}

function capturedRosterExpectation(team: HostedTeam, principalId?: string) {
  const capturePrincipal = principalId ?? team.operatorPrincipalId;
  const actor = team.definition.grants.find(row => row.principalId === capturePrincipal)?.memberName;
  const member = team.definition.members.find(row => row.name === actor) ?? team.definition.members.find(row => row.role === 'lead') ??
    // A live-published target's private definition holds only that member; its own lineage is the proof.
    (team.definition.members.length === 1 ? team.definition.members[0] : undefined);
  return {
    principalId: capturePrincipal,
    revision: team.configurationRevision ?? teamRosterRevision(team.definition.members, 0, team.definition.savedSettings),
    member: member && { memberId: member.memberId, name: member.name, role: member.role,
      ...(member.settings ? { settings: member.settings } : {}), ...(member.delivery ? { delivery: member.delivery } : {}) },
  };
}

/** Closed provider path; only validated unavailable native lineage may use the old fallback. */
export function readCapturedProviderAuthority(team: HostedTeam, principalId: string, binding: RuntimeMemberBinding,
  onCurrent?: CapturedProviderCurrent) {
  const expected = capturedRosterExpectation(team, principalId);
  return team.owner.capturedProviderAuthority(principalId, binding, expected.revision,
    expected.member, team.definition.savedSettings, onCurrent);
}

/** A static native capture must not silently launch old options after a saved roster edit. */
export function assertCapturedRosterCurrent(team: HostedTeam, principalId?: string): void {
  const expected = capturedRosterExpectation(team, principalId), capturePrincipal = expected.principalId;
  if (capturePrincipal && expected.member && team.owner.nativeRoster.capturedMemberCurrent(capturePrincipal,
    expected.revision, expected.member, team.definition.savedSettings)) return;

  const selected =
    capturePrincipal === undefined ? undefined : team.owner.runtimeCapture(capturePrincipal);
  if (
    team.configurationRevision !== undefined
      ? !selected || selected.launchId !== team.launchId
      : selected !== undefined
  )
    throw new TeamOwnerError('hold');
  if (
    team.configurationRevision !== undefined
      ? (principalId === undefined ? team.connection : team.owner.connect(principalId)).readRoster()
          .revision !== team.configurationRevision
      : !team.owner.matchesCapturedRoster(team.definition.members, team.definition.savedSettings)
  )
    throw new TeamOwnerError('hold');
}

/** Proves released/offline custody; this function never stops or allocates a provider. */
export function assertRosterEditable(options: {
  members: readonly { memberId: string; delivery?: TeamMember['delivery'] }[];
  entries: readonly (MemberEntry | RuntimeMemberObservation)[];
  launch: TeamLaunchOwner;
  runtime: RuntimeOwner;
  action?: 'read' | 'control';
}): void {
  const summary = options.launch.read(options.action ?? 'control');
  for (const member of options.members) {
    if (options.launch.memberActions().pending(member.memberId).length)
      throw new TeamOwnerError('hold');
    if (!member.delivery) continue;
    const entry = options.entries.find((entry) => entry.profile.memberId === member.memberId);
    if (!entry || runtimeDigest(entry.binding) !== runtimeDigest(memberBinding(member.delivery)))
      throw new TeamOwnerError('hold');
    if ('assertOriginal' in entry) entry.assertOriginal();
    options.runtime.assertMemberReleased(entry.binding);
    const observed = options.runtime.readCapturedSession(entry.binding),
      record = observed.record;
    const attempt = summary.members.find((item) => item.memberId === member.memberId)?.attempt;
    if (!attempt || observed.attached) throw new TeamOwnerError('hold');
    if (!record) {
      if (attempt.claimed) throw new TeamOwnerError('hold');
      continue;
    }
    if (record.custody !== 'released' || !settledRuntimeWork(record))
      throw new TeamOwnerError('hold');
    if (record.phase === 'closed') continue;
    if (
      record.phase !== 'unopened' ||
      record.config !== null ||
      record.openFingerprint !== null ||
      record.sealed ||
      attempt.claimed
    )
      throw new TeamOwnerError('hold');
  }
}

function neverStarted(summary: ReturnType<TeamLaunchOwner['read']>): boolean {
  return summary.admission === undefined && summary.startedAtMs === null &&
    summary.members.every(member => !member.attempt.claimed);
}

/** Original Create recovery reads only its own complete capture, never a later Team run. */
export function readCreatedLaunchAdmission(options: {
  selected: RetainedLaunchInspection;
  entries: readonly MemberEntry[];
  runtime: RuntimeOwner;
  commandId: string;
  readObservations?(teamId: string, launchId: string): readonly RuntimeMemberObservation[];
}) {
  const { selected, runtime, commandId } = options;
  if (!selected.team.capture) throw new TeamLaunchError('hold', 'creation-capture-pending');
  const admitted = selected.launch.readOriginalStart(commandId);
  if (admitted) return { launch: admitted };
  const launch = selected.launch.read();
  if (!neverStarted(launch)) throw new TeamLaunchError('hold', 'creation-launch-unresolved');
  const entries = options.readObservations
    ? options.readObservations(selected.team.definition.binding.teamId,
      selected.team.launchId ?? selected.team.definition.scope.runId)
    : selected.entries ?? options.entries.filter(entry => entry.team === selected.team);
  const members = runtimeLaunchMembers(selected.team, entries);
  try {
    assertRosterEditable({ members, entries, launch: selected.launch, runtime, action: 'read' });
  } catch (error) {
    if (error instanceof RuntimeOwnerError && error.code === 'hold')
      throw new TeamLaunchError('hold', 'creation-launch-unresolved');
    throw error;
  }
  return { launch, partialCreated: true as const };
}

/** An unadmitted seed or complete capture can inspect prospective models only with released custody. */
export function isUnstartedCaptureEditable(options: {
  team: HostedTeam | undefined;
  launch: TeamLaunchOwner | undefined;
  retainedLaunches: ReadonlyMap<string, RetainedLaunchInspection>;
  entries: readonly MemberEntry[];
  runtime: RuntimeOwner;
  readObservations?(teamId: string, launchId: string): readonly RuntimeMemberObservation[];
}): boolean {
  const { team, launch } = options;
  if (!team || !launch) return false;
  const seed = team.capture === undefined && team.configurationRevision === undefined &&
    team.launchId === undefined;
  if (!team.capture && !seed) return false;
  try {
    if (!neverStarted(launch.read())) return false;
    assertCapturedRosterCurrent(team);
    for (const retained of options.retainedLaunches.values()) {
      if (retained.team.definition.binding.teamId !== team.definition.binding.teamId) continue;
      const entries = options.readObservations
        ? options.readObservations(retained.team.definition.binding.teamId,
          retained.team.launchId ?? retained.team.definition.scope.runId)
        : retained.entries ?? options.entries.filter(entry => entry.team === retained.team);
      assertRosterEditable({ members: runtimeLaunchMembers(retained.team, entries), entries,
        launch: retained.launch, runtime: options.runtime, action: 'read' });
    }
    return true;
  } catch (error) {
    // A seed keeps its retained model read when prospective release cannot be proven.
    if (seed) return false;
    throw error;
  }
}
