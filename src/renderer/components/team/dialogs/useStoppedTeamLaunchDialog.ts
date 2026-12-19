import { useCallback, useState } from 'react';

import { api } from '@renderer/api';
import { useStore } from '@renderer/store';

import { showStoppedTeamLaunchHold, stoppedTeamLaunchSelection } from './stoppedTeamLaunch';
import { useLaunchIntentOwner } from './useLaunchIntentOwner';

import type { TeamLaunchDialogState } from '../definitionEdit/changeRuntimeLaunch';
import type { TeamLaunchDialogMode } from './LaunchTeamDialog.types';
import type { ResolvedTeamMember } from '@shared/types';
type State = TeamLaunchDialogState;

export function useStoppedTeamLaunchDialog(
  teamName: string,
  project: { logicalTeamName?: string; retainedHistory?: boolean } = {}
) {
  const [launchDialogState, setLaunchDialogState] = useState<State>({
    open: false,
    mode: 'launch',
  });
  const [launchTarget, setLaunchTarget] = useState<{
    teamName: string;
    members: ResolvedTeamMember[];
    cwd?: string;
  }>();
  const owner = useLaunchIntentOwner(teamName);
  const openLaunchDialog = useCallback(
    (
      mode: TeamLaunchDialogMode,
      settings?: Pick<
        State,
        | 'memberSettingsDraft'
        | 'baselineMembers'
        | 'memberSettingsCommandId'
        | 'memberSettingsCommitted'
        | 'memberSettingsReplacement'
        | 'memberBindingsCommitted'
      >
    ) => {
      if (project.retainedHistory && project.logicalTeamName) {
        useStore.getState().openTeamTab(project.logicalTeamName);
        return;
      }
      const intent = owner.begin();
      void (async () => {
        try {
          const state = useStore.getState();
          const selected = state.selectedTeamData;
          const draft =
            state.selectedTeamName === teamName && state.selectedTeamError === 'TEAM_DRAFT';
          const requestedTeam = project.logicalTeamName ?? teamName;
          const target = await stoppedTeamLaunchSelection(
            requestedTeam,
            selected?.teamName === teamName ? selected.isAlive : draft ? false : undefined,
            intent.signal,
            { mode: project.logicalTeamName ? 'relaunch' : mode, ...settings }
          );
          if (!owner.current(intent)) return;
          if (target !== requestedTeam) {
            const data = await api.teams.getData(target, {
              includeMemberBranches: false,
            });
            if (!owner.current(intent)) return;
            setLaunchTarget({
              teamName: target,
              members: data.members.map((member) => ({
                ...member,
                status: member.currentTaskId ? 'active' : 'idle',
                messageCount: 0,
                lastActiveAt: null,
              })),
              cwd: data.config.projectPath,
            });
            void useStore.getState().fetchTeams();
            setLaunchDialogState({ open: true, mode: 'launch', ...settings });
          } else {
            setLaunchTarget(undefined);
            setLaunchDialogState({
              open: true,
              mode: project.logicalTeamName ? 'relaunch' : mode,
              ...settings,
            });
          }
        } catch (error) {
          if (owner.current(intent)) showStoppedTeamLaunchHold(error);
        }
      })();
    },
    [owner, teamName, project.logicalTeamName, project.retainedHistory]
  );
  const closeLaunchDialog = useCallback(() => {
    owner.close();
    setLaunchDialogState((prev) => ({ ...prev, open: false }));
    setLaunchTarget(undefined);
  }, [owner]);
  const handleRestartTeam = useCallback(() => openLaunchDialog('relaunch'), [openLaunchDialog]);
  return {
    launchDialogState,
    setLaunchDialogState,
    launchTarget,
    openLaunchDialog,
    closeLaunchDialog,
    handleRestartTeam,
  };
}
