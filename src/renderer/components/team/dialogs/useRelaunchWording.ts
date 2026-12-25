import { useStore } from '@renderer/store';

/**
 * Relaunch wording ("stops the current launch") only fits a team that is running. The mode itself
 * stays `relaunch` for a stopped team with retained history, so only the texts follow the team state.
 */
export function useRelaunchWording(props: {
  mode: string;
  teamName?: string;
  projectPermissionTeamName?: string | null;
}): boolean {
  // A project-scoped team opens the dialog by its logical name; the loaded data carries the scoped one.
  const { mode, teamName, projectPermissionTeamName } = props;
  const loadedName = projectPermissionTeamName ?? teamName;
  const stopped = useStore(
    (s) => s.selectedTeamData?.teamName === loadedName && s.selectedTeamData?.isAlive === false
  );
  return mode === 'relaunch' && !stopped;
}
