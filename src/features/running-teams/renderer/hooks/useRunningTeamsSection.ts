import { useCallback, useEffect, useMemo, useState } from 'react';

import { useAppTranslation } from '@features/localization/renderer';
import { api } from '@renderer/api';
import { useStore } from '@renderer/store';
import {
  getCurrentProvisioningProgressForTeam,
  isTeamProvisioningActive,
} from '@renderer/store/slices/teamSlice';
import { buildTaskCountsByTeam, normalizePathForMatching } from '@renderer/utils/pathNormalize';
import { resolveTeamStatus, resolveTeamStatusProjectPath } from '@renderer/utils/teamListStatus';
import { useShallow } from 'zustand/react/shallow';

import { buildRunningTeamsDashboard } from '../../core/domain/policies/buildRunningTeamsDashboard';
import { buildRunningTeamsSectionViewModel } from '../view-models/runningTeamsSectionViewModel';

import type {
  RunningTeamCandidate,
  RunningTeamsCandidateStatus,
} from '../../core/domain/policies/buildRunningTeamsDashboard';
import type { RunningTeamRowModel } from '../view-models/runningTeamsSectionViewModel';
import type { LeadActivityState, TeamProvisioningProgress, TeamSummary } from '@shared/types';

interface RunningTeamsSectionState {
  rows: RunningTeamRowModel[];
  hidden: boolean;
  openRunningTeam: (row: RunningTeamRowModel) => void;
}

function toCandidate(input: {
  team: TeamSummary;
  aliveTeams: string[];
  provisioningState: {
    currentProvisioningRunIdByTeam: Record<string, string | null>;
    provisioningRuns: Record<string, TeamProvisioningProgress>;
  };
  leadActivityByTeam: Record<string, LeadActivityState>;
  taskCountsByTeam: ReturnType<typeof buildTaskCountsByTeam>;
  nowMs: number;
}): RunningTeamCandidate {
  const progress = getCurrentProvisioningProgressForTeam(
    input.provisioningState,
    input.team.teamName
  );
  const status = resolveTeamStatus(
    input.team,
    input.team.teamName,
    input.aliveTeams,
    progress,
    input.leadActivityByTeam,
    input.nowMs
  ) as RunningTeamsCandidateStatus;
  const projectPath = resolveTeamStatusProjectPath(input.team, status, input.aliveTeams, progress);
  const context =
    projectPath &&
    input.team.projectHistoryContexts?.find(
      (history) =>
        normalizePathForMatching(history.projectPath) === normalizePathForMatching(projectPath)
    );
  const taskTeamName =
    input.team.projectContextMode === 'per_project'
      ? context
        ? context.executionTeamName
        : null
      : input.team.teamName;

  return {
    teamName: input.team.teamName,
    attentionTeamName: taskTeamName,
    displayName: input.team.displayName,
    color: input.team.color,
    projectPath,
    lastActivity: input.team.lastActivity,
    status,
    taskCounts: taskTeamName ? input.taskCountsByTeam.get(taskTeamName) : undefined,
  };
}

export function useRunningTeamsSection(searchQuery: string): RunningTeamsSectionState {
  const { t } = useAppTranslation('team');
  const {
    teams,
    globalTasks,
    openTeamTab,
    provisioningRuns,
    currentProvisioningRunIdByTeam,
    provisioningSnapshotByTeam,
    leadActivityByTeam,
  } = useStore(
    useShallow((state) => ({
      teams: state.teams,
      globalTasks: state.globalTasks,
      openTeamTab: state.openTeamTab,
      provisioningRuns: state.provisioningRuns,
      currentProvisioningRunIdByTeam: state.currentProvisioningRunIdByTeam,
      provisioningSnapshotByTeam: state.provisioningSnapshotByTeam,
      leadActivityByTeam: state.leadActivityByTeam,
    }))
  );
  const [aliveTeams, setAliveTeams] = useState<string[]>([]);
  const searchActive = searchQuery.trim().length > 0;
  const provisioningState = useMemo(
    () => ({ currentProvisioningRunIdByTeam, provisioningRuns }),
    [currentProvisioningRunIdByTeam, provisioningRuns]
  );
  const provisioningTeamNames = useMemo(
    () =>
      Object.keys(currentProvisioningRunIdByTeam).filter((teamName) =>
        isTeamProvisioningActive(provisioningState, teamName)
      ),
    [currentProvisioningRunIdByTeam, provisioningState]
  );
  const provisioningTeamNamesKey = useMemo(
    () =>
      [...provisioningTeamNames].sort((left, right) => left.localeCompare(right)).join('\u0000'),
    [provisioningTeamNames]
  );

  useEffect(() => {
    if (searchActive) {
      return;
    }

    let cancelled = false;
    void api.teams
      .aliveList()
      .then((teamNames) => {
        if (!cancelled) {
          setAliveTeams(teamNames);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setAliveTeams([]);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [provisioningTeamNamesKey, searchActive, teams]);

  const rows = useMemo(() => {
    if (searchActive) {
      return [];
    }

    const taskCountsByTeam = buildTaskCountsByTeam(globalTasks);
    const existingTeamNames = new Set(teams.map((team) => team.teamName));
    const syntheticProvisioningTeams = provisioningTeamNames
      .filter((teamName) => !existingTeamNames.has(teamName))
      .map((teamName) => provisioningSnapshotByTeam[teamName])
      .filter((team): team is TeamSummary => Boolean(team));
    const nowMs = Date.now();
    const candidateInput = {
      aliveTeams,
      provisioningState,
      leadActivityByTeam,
      taskCountsByTeam,
      nowMs,
    };
    const runningTeams = buildRunningTeamsDashboard({
      teams: teams.map((team) => toCandidate({ ...candidateInput, team })),
      provisioningTeams: syntheticProvisioningTeams.map((team) =>
        toCandidate({ ...candidateInput, team })
      ),
    });

    return buildRunningTeamsSectionViewModel(runningTeams, {
      status: {
        active: t('runningTeams.status.active'),
        provisioning: t('runningTeams.status.provisioning'),
        idle: t('runningTeams.status.idle'),
      },
      noProject: t('runningTeams.noProject'),
    });
  }, [
    aliveTeams,
    globalTasks,
    leadActivityByTeam,
    provisioningSnapshotByTeam,
    provisioningState,
    provisioningTeamNames,
    searchActive,
    teams,
    t,
  ]);

  const openRunningTeam = useCallback(
    (row: RunningTeamRowModel): void => {
      if (!row.canOpen) return;
      openTeamTab(row.teamName, row.projectPath);
    },
    [openTeamTab]
  );

  return {
    rows,
    hidden: searchActive || rows.length === 0,
    openRunningTeam,
  };
}
