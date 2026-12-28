import { getProjectWorkspacePathKey } from '@renderer/utils/pathNormalize';
import { resolveTeamStatus, resolveTeamStatusProjectPath } from '@renderer/utils/teamListStatus';

import type { TeamProvisioningProgress, TeamSummary } from '@shared/types';

interface BuildActiveTeamsByProjectInput {
  teams: TeamSummary[];
  aliveTeamNames: readonly string[];
  provisioningTeamNames: readonly string[];
  provisioningSnapshotByTeam: Record<string, TeamSummary>;
  provisioningProgressForTeam?: (teamName: string) => TeamProvisioningProgress | null;
}

export function buildActiveTeamsByProject({
  teams,
  aliveTeamNames,
  provisioningTeamNames,
  provisioningSnapshotByTeam,
  provisioningProgressForTeam,
}: BuildActiveTeamsByProjectInput): Map<string, TeamSummary[]> {
  const activeTeamNames = new Set<string>([...aliveTeamNames, ...provisioningTeamNames]);

  const existingTeamNames = new Set(teams.map((team) => team.teamName));
  const syntheticProvisioningTeams = provisioningTeamNames
    .filter((teamName) => !existingTeamNames.has(teamName))
    .map((teamName) => provisioningSnapshotByTeam[teamName])
    .filter((team): team is TeamSummary => Boolean(team));

  const teamsByProject = new Map<string, TeamSummary[]>();
  const visibleTeams =
    syntheticProvisioningTeams.length > 0 ? [...teams, ...syntheticProvisioningTeams] : teams;

  for (const team of visibleTeams) {
    const progress = provisioningProgressForTeam?.(team.teamName) ?? null;
    const status = resolveTeamStatus(team, team.teamName, aliveTeamNames, progress, {});
    const activeProject =
      team.projectContextMode === 'per_project'
        ? resolveTeamStatusProjectPath(team, status, aliveTeamNames, progress)
        : (progress?.projectPath ?? team.projectPath);
    if (
      !activeProject ||
      (status === 'offline' && (progress?.state === 'cancelled' || progress?.state === 'disconnected')) ||
      (!activeTeamNames.has(team.teamName) && status !== 'idle' && status !== 'active')
    ) {
      continue;
    }

    const key = getProjectWorkspacePathKey(activeProject);
    const existing = teamsByProject.get(key);
    if (existing) {
      existing.push(team);
    } else {
      teamsByProject.set(key, [team]);
    }
  }

  return teamsByProject;
}
