import { isHostTeamRunId } from '@features/agent-backend/contracts';
import { api } from '@renderer/api';

import { isActiveProvisioningState } from './teamProvisioningStateRules';

import type { AppConfig, TeamProvisioningProgress, TeamSummary } from '@shared/types';

/** Bounded by the notification contract; the same launch yields the same key in every window. */
const MAX_DEDUPE_KEY_LENGTH = 1_900;

/**
 * "Team launched" / "Team launch incomplete" for Host teams; Main sends them for its own launches.
 * Only a launch seen running notifies, so a state replayed at app start stays silent.
 */
export function notifyHostLaunchFinished(
  progress: TeamProvisioningProgress,
  replacedState: TeamProvisioningProgress['state'] | '' | null | undefined,
  state: { appConfig?: AppConfig | null; teamByName?: Record<string, TeamSummary> }
): void {
  if (!isHostTeamRunId(progress.runId)) return;
  if (!replacedState || !isActiveProvisioningState(replacedState)) return;
  const members = progress.launchDiagnostics ?? [];
  const joined = members.filter((item) => item.code === 'bootstrap_confirmed').length;
  const failed = members.filter(
    (item) => item.severity === 'error' || item.code === 'runtime_not_found'
  );
  const launched = progress.state === 'ready' && failed.length === 0;
  if (!launched && (failed.length === 0 || !['ready', 'failed'].includes(progress.state))) return;
  const { teamName } = progress;
  const displayName = state.teamByName?.[teamName]?.displayName ?? teamName;
  const teamEventType = launched ? 'team_launched' : 'team_launch_incomplete';
  const names = failed.flatMap((item) => (item.memberName ? [`@${item.memberName}`] : []));
  // The attempt ids tell a resumed or retried launch from the earlier one of the same run.
  const attempts = members.map((item) => item.id).sort((left, right) => left.localeCompare(right));
  void api.teams
    .showMessageNotification({
      teamName,
      teamDisplayName: displayName,
      from: 'system',
      summary: launched ? 'Team launched' : 'Team launch incomplete',
      body: launched
        ? `Team "${displayName}" has been launched and is ready for tasks.`
        : `${joined}/${members.length} joined · failed: ${names.join(', ')}`,
      teamEventType,
      dedupeKey: [teamEventType, progress.runId, ...attempts]
        .join(':')
        .slice(0, MAX_DEDUPE_KEY_LENGTH),
      target: { kind: 'team', teamName, section: launched ? 'overview' : 'members' },
      suppressToast: state.appConfig?.notifications?.notifyOnTeamLaunched === false,
    })
    .catch(() => undefined);
}
