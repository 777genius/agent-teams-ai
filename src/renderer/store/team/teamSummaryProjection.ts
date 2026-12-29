import type { TeamSummary, TeamViewSnapshot } from '@shared/types';

interface SummaryIndexes {
  teams: TeamSummary[];
  teamByName: Record<string, TeamSummary>;
  teamBySessionId: Record<string, TeamSummary>;
}

/**
 * Applies only the summary fields one Team's own detail read states unambiguously: display name,
 * description, color and task count. A row that folds verified project histories keeps its
 * aggregate counts until the next list reconciliation.
 *
 * After a Host change, the other fields of a visible Host Team's row wait for the deferred list
 * read (`HOST_AGGREGATE_RECONCILE_MS`). Projecting some of them here would not close that gap:
 * - `lastActivity` is the latest message time, and the detail snapshot carries no messages.
 * - `memberCount`, `members` and `leadName` come from the Host roster roles in the list read. The
 *   detail holds presentation members, so a count from it would be a second roster projection that
 *   can disagree with the members and lead on the same row.
 * - `deletedAt`: Trash moves made in this app refresh the list themselves; others wait.
 * The open Team view shows the current detail, so only its list row lags.
 */
export function projectTeamSnapshotOntoTeamSummary(
  summary: TeamSummary,
  snapshot: TeamViewSnapshot
): TeamSummary {
  const displayName = snapshot.config.name || summary.displayName;
  const description = snapshot.config.description ?? summary.description;
  const color = snapshot.config.color ?? summary.color;
  const taskCount = summary.projectHistoryContexts?.length
    ? summary.taskCount
    : snapshot.tasks.filter((task) => task.status !== 'deleted').length;
  if (
    displayName === summary.displayName &&
    description === summary.description &&
    color === summary.color &&
    taskCount === summary.taskCount
  )
    return summary;
  return {
    ...summary,
    displayName,
    description,
    ...(color === undefined ? {} : { color }),
    taskCount,
  };
}

/** Replaces one listed summary in every index that referenced it; unlisted Teams stay untouched. */
export function projectTeamSnapshotOntoSummaryIndexes(
  state: SummaryIndexes,
  teamName: string,
  snapshot: TeamViewSnapshot
): Partial<SummaryIndexes> {
  const previous = state.teams.find((team) => team.teamName === teamName);
  if (!previous) return {};
  const next = projectTeamSnapshotOntoTeamSummary(previous, snapshot);
  if (next === previous) return {};
  const replace = (team: TeamSummary): TeamSummary => (team === previous ? next : team);
  return {
    teams: state.teams.map(replace),
    teamByName: Object.fromEntries(
      Object.entries(state.teamByName).map(([name, team]) => [name, replace(team)])
    ),
    teamBySessionId: Object.fromEntries(
      Object.entries(state.teamBySessionId).map(([id, team]) => [id, replace(team)])
    ),
  };
}
