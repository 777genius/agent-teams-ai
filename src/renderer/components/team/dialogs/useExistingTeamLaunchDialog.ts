import { useCallback, useState } from 'react';

import { loadExistingTeamLaunchDialog } from './stoppedTeamLaunch';
import { useLaunchIntentOwner } from './useLaunchIntentOwner';

import type { TeamLaunchDialogMode } from './LaunchTeamDialog.types';
import type { ResolvedTeamMember } from '@shared/types';
import type { MouseEvent } from 'react';

export function useExistingTeamLaunchDialog(
  fetchTeams: () => Promise<void>,
  recreateTeam?: (teamName: string) => void
) {
  const owner = useLaunchIntentOwner();
  const [launchDialogOpen, setOpen] = useState(false);
  const [launchDialogMode, setMode] = useState<TeamLaunchDialogMode>('launch');
  const [launchDialogTeamName, setTeam] = useState('');
  // The team whose move to Host is being prepared; the button shows it as launching meanwhile.
  const [preparingTeamName, setPreparingTeamName] = useState<string | null>(null);
  const [launchDialogMembers, setMembers] = useState<ResolvedTeamMember[]>([]);
  const [launchDialogDefaultPath, setPath] = useState<string | undefined>();
  const [launchDialogProjectPermissionTeamName, setPermissionTeam] = useState<
    string | null | undefined
  >();
  const setLaunchDialogOpen = useCallback(
    (open: boolean) => {
      if (!open) owner.close();
      setOpen(open);
    },
    [owner]
  );
  const handleLaunchTeam = useCallback(
    async (
      teamName: string,
      projectPath: string | undefined,
      mode: TeamLaunchDialogMode,
      event: MouseEvent
    ) => {
      event.stopPropagation();
      if (!projectPath) return;
      const intent = owner.begin();
      setPreparingTeamName(teamName);
      const target = await loadExistingTeamLaunchDialog(
        teamName,
        projectPath,
        mode,
        intent.signal,
        recreateTeam && (() => recreateTeam(teamName))
      ).finally(() => setPreparingTeamName((current) => (current === teamName ? null : current)));
      if (!owner.current(intent) || !target) return;
      if (target.teamName !== teamName) void fetchTeams();
      setMode(target.mode);
      setTeam(target.teamName);
      setMembers(target.members);
      setPath(target.projectPath);
      setPermissionTeam(target.projectPermissionTeamName);
      setOpen(true);
    },
    [fetchTeams, owner, recreateTeam]
  );
  return {
    launchDialogOpen,
    setLaunchDialogOpen,
    launchDialogMode,
    launchDialogTeamName,
    launchDialogMembers,
    launchDialogDefaultPath,
    launchDialogProjectPermissionTeamName,
    handleLaunchTeam,
    preparingTeamName,
  };
}
