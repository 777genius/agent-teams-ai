import { useStore } from '@renderer/store';

/**
 * Relaunch wording ("stops the current launch") only fits a team that is running. The mode itself
 * stays `relaunch` for a stopped team with retained history, so only the texts follow the team state.
 */
export function useRelaunchWording(props: { mode: string; teamName?: string }): boolean {
  const { mode, teamName } = props;
  const stopped = useStore(
    (s) => s.selectedTeamData?.teamName === teamName && s.selectedTeamData?.isAlive === false
  );
  return mode === 'relaunch' && !stopped;
}
