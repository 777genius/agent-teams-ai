import { HOST_LAUNCH_PROGRESS_MESSAGES } from '../../contracts/launchProgressMessages';
import { hostLaunchRunId } from '../../contracts/teamRunSelection';
import { hostTeamSelectionKey } from '../../contracts/teamSelection';

import {
  isExplicitlyStoppedHostLaunch,
  isExplicitlyStoppedHostMember,
} from './isExplicitlyStoppedHostLaunch';

import type { BackendLaunchConfigurationView } from '../../contracts/launch';
import type { TeamLaunchDiagnosticItem, TeamProvisioningProgress } from '@shared/types/team';

/** Reuses the existing progress DTO without inventing native PIDs, logs or readiness. */
export function projectHostProvisioningProgress(
  handleId: string,
  view: BackendLaunchConfigurationView
): TeamProvisioningProgress {
  const launch = view.launch;
  const timestamp = (value: unknown): number => {
    if (!Number.isSafeInteger(value) || Number(value) < 0 || Number(value) > 8_640_000_000_000_000)
      throw new Error('Host launch timestamps are unavailable');
    return Number(value);
  };
  const startedAt = timestamp(launch.startedAtMs),
    observedAt = timestamp(launch.observedAtMs);
  if (observedAt < startedAt) throw new Error('Host launch clock is inconsistent');
  if (!launch.expected || launch.expected !== launch.members.length)
    throw new Error('Host launch roster is unavailable');
  const members = launch.members;
  const unknown = members.some((member) => member.status === 'unknown');
  const failed = members.filter(
    (member) => member.status === 'failed' && !isExplicitlyStoppedHostMember(member)
  );
  const stopped = isExplicitlyStoppedHostLaunch(launch);
  const human = members.some((member) => member.status === 'pending-human');
  const pending = members.some((member) =>
    ['not-started', 'pending-bootstrap', 'pending-human'].includes(member.status)
  );
  const partialFailure = failed.length > 0 && pending;
  const partialStop =
    !stopped &&
    !pending &&
    !unknown &&
    failed.length === 0 &&
    members.some(isExplicitlyStoppedHostMember);
  const allReady =
    members.some((member) => member.usable) &&
    members.every(
      (member) =>
        member.status === 'skipped' ||
        (member.status === 'ready' && member.usable && member.nativeReady)
    );
  const leadId = view.members.find((member) => member.role === 'lead')?.memberId;
  // A usable lead makes the launch finished with teammate errors, not a failed team.
  const leadUsable = members.some(
    (member) => member.memberId === leadId && member.usable && member.nativeReady
  );
  const readyWithFailures = failed.length > 0 && !pending && !unknown && leadUsable;
  const ready = launch.status === 'ready' && allReady;
  if (launch.status === 'ready' && !allReady) throw new Error('Invalid Host aggregate readiness');
  // One unobservable member never hides the progress of the members that are still starting.
  const state: TeamProvisioningProgress['state'] =
    unknown && !pending
      ? 'disconnected'
      : // Nobody is starting any more once some members were stopped and the rest settled.
        // A team whose lead works is still running, whoever else was stopped.
        stopped || (partialStop && !leadUsable)
        ? 'disconnected'
        : readyWithFailures || partialStop
          ? 'ready'
          : failed.length && !pending
            ? 'failed'
            : ready
              ? 'ready'
              : human
                ? 'verifying'
                : 'assembling';
  const message = unknown
    ? HOST_LAUNCH_PROGRESS_MESSAGES.unobservable
    : stopped
      ? HOST_LAUNCH_PROGRESS_MESSAGES.stopped
      : partialStop
        ? HOST_LAUNCH_PROGRESS_MESSAGES.partialStop
        : partialFailure
          ? HOST_LAUNCH_PROGRESS_MESSAGES.partialFailure
          : failed.length
            ? HOST_LAUNCH_PROGRESS_MESSAGES.failed
            : ready
              ? HOST_LAUNCH_PROGRESS_MESSAGES.ready
              : human
                ? HOST_LAUNCH_PROGRESS_MESSAGES.awaitingDecision
                : HOST_LAUNCH_PROGRESS_MESSAGES.awaitingReadiness;
  const observedAtIso = new Date(observedAt).toISOString();
  const diagnostics: TeamLaunchDiagnosticItem[] = [];
  for (const member of members) {
    const name = view.members.find((selected) => selected.memberId === member.memberId)?.label;
    if (!name) throw new Error('Host launch member is unavailable');
    if (member.status === 'not-started' || member.status === 'skipped') continue;
    const memberStopped = isExplicitlyStoppedHostMember(member);
    const code: TeamLaunchDiagnosticItem['code'] = memberStopped
      ? 'runtime_not_found'
      : member.status === 'ready' && member.usable
        ? 'bootstrap_confirmed'
        : member.status === 'pending-human'
          ? 'permission_pending'
          : member.status === 'unknown'
            ? 'bootstrap_stalled'
            : member.status === 'failed'
              ? 'bootstrap_stalled'
              : 'spawn_accepted';
    diagnostics.push({
      id: `host-launch:${member.memberId}:${member.attemptId}`,
      memberName: name,
      code,
      label: member.reason,
      severity: memberStopped
        ? 'info'
        : member.status === 'failed'
          ? 'error'
          : member.status === 'ready'
            ? 'info'
            : 'warning',
      observedAt: observedAtIso,
    });
  }
  return {
    runId: hostLaunchRunId(handleId, launch),
    teamName: hostTeamSelectionKey(handleId),
    state,
    message,
    startedAt: new Date(startedAt).toISOString(),
    updatedAt: observedAtIso,
    configReady: true,
    launchDiagnostics: diagnostics,
    ...(state === 'failed' ? { error: message, messageSeverity: 'error' as const } : {}),
    ...(unknown || human || partialFailure || (partialStop && !leadUsable) || readyWithFailures
      ? { messageSeverity: 'warning' as const }
      : {}),
    ...(partialFailure || readyWithFailures
      ? { warnings: [HOST_LAUNCH_PROGRESS_MESSAGES.failed] }
      : {}),
  };
}
