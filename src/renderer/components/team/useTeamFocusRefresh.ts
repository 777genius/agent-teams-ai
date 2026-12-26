import { useEffect, useRef } from 'react';

import { useStore } from '@renderer/store';

import type { AppState } from '@renderer/store/types';

type Options = Pick<
  AppState,
  'refreshTeamData' | 'refreshTeamMessagesHead' | 'refreshMemberActivityMeta'
> & {
  teamName: string;
  isInteractive: boolean;
  loading: boolean;
};

/** Reconcile changes skipped while a mounted team tab was hidden. */
export function useTeamFocusRefresh({
  teamName,
  isInteractive,
  loading,
  refreshTeamData,
  refreshTeamMessagesHead,
  refreshMemberActivityMeta,
}: Options): void {
  const interactiveTeamRef = useRef<string | null>(null);

  useEffect(() => {
    if (!isInteractive || !teamName) {
      interactiveTeamRef.current = null;
      return;
    }
    const selected = useStore.getState();
    if (selected.selectedTeamName === teamName && selected.selectedTeamLoading) {
      interactiveTeamRef.current = null;
      return;
    }
    if (interactiveTeamRef.current === teamName) return;
    interactiveTeamRef.current = teamName;

    // Hidden tabs intentionally skip structural file events. The cached team may
    // still be selected on return, so selectTeam alone does not reload its board.
    void refreshTeamData(teamName, { withDedup: true }).catch(() => undefined);
    void (async () => {
      try {
        const headResult = await refreshTeamMessagesHead(teamName);
        if (interactiveTeamRef.current !== teamName) return;
        if (headResult.feedChanged) {
          await refreshMemberActivityMeta(teamName);
        }
      } catch {
        // Best-effort refresh on tab focus.
      }
    })();
  }, [
    isInteractive,
    loading,
    refreshMemberActivityMeta,
    refreshTeamData,
    refreshTeamMessagesHead,
    teamName,
  ]);
}
