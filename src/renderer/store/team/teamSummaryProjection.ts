import type { TeamSummary, TeamViewSnapshot } from '@shared/types';

interface SummaryIndexes {
  teams: TeamSummary[];
  teamByName: Record<string, TeamSummary>;
  teamBySessionId: Record<string, TeamSummary>;
}

/**
 * Applies only the summary fields one Team's own detail read states unambiguously. A row that
 * folds verified project histories keeps its aggregate counts until the next list reconciliation.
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
