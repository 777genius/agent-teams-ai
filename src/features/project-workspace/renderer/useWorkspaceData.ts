import { useEffect, useMemo, useState } from 'react';

import { api } from '@renderer/api';
import { useStore } from '@renderer/store';
import { getCurrentProvisioningProgressForTeam } from '@renderer/store/slices/teamSlice';
import { useShallow } from 'zustand/react/shallow';

import { useWorkspaceTaskHistory } from './useWorkspaceTaskHistory';
import { indexProjectTasks } from './workspaceModel';

export function useWorkspaceData(isActive: boolean) {
  const { activeContextId, globalTasks, teams, ...state } = useStore(
    useShallow((store) => ({
      activeContextId: store.activeContextId,
      globalTasks: store.globalTasks,
      teams: store.teams,
      openDashboard: store.openDashboard,
      openTeam: store.openTeamTab,
      openTask: store.openGlobalTaskDetail,
      leadActivityByTeam: store.leadActivityByTeam,
      provisioningRuns: store.provisioningRuns,
      currentProvisioningRunIdByTeam: store.currentProvisioningRunIdByTeam,
    }))
  );
  const [runtime, setRuntime] = useState<{ contextId: string; names: string[] | null } | null>(
    null
  );
  useEffect(() => {
    if (!isActive) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async (): Promise<void> => {
      const names = await api.teams.aliveList().catch(() => null);
      if (!active) return;
      setRuntime({ contextId: activeContextId, names });
      timer = setTimeout(() => void poll(), 5000);
    };
    void poll();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [activeContextId, isActive]);

  const history = useWorkspaceTaskHistory(activeContextId, isActive, globalTasks);
  const usableTeams = useMemo(() => teams.filter((team) => !team.deletedAt), [teams]);
  const index = useMemo(() => indexProjectTasks(history.tasks, teams), [history.tasks, teams]);
  return {
    ...state,
    loading: history.loading,
    error: history.error,
    refreshTasks: history.refreshTasks,
    progressForTeam: (name: string) => getCurrentProvisioningProgressForTeam(state, name),
    teams: usableTeams,
    index,
    aliveNames: runtime?.contextId === activeContextId ? runtime.names : null,
  };
}

export function useProjectFolderMissing(path: string, isActive: boolean): boolean {
  const contextId = useStore((store) => store.activeContextId);
  const [missingPath, setMissingPath] = useState<string | null>(null);
  useEffect(() => {
    if (!isActive || contextId !== 'local') return;
    let active = true;
    void api
      .validatePath('.', path)
      .then((result) => {
        if (active) setMissingPath(!result.exists || result.isDirectory === false ? path : null);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [path, isActive, contextId]);
  return contextId === 'local' && missingPath === path;
}
