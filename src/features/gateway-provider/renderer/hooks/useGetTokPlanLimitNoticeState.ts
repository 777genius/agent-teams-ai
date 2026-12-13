import { useCallback, useSyncExternalStore } from 'react';

/** What the user did with one plan-limit notice; outlives team view remounts. */
export interface PlanLimitNoticeState {
  dismissed: boolean;
  /** GetTok snapshot sequence when "Upgrade plan" opened the browser. */
  upgradeSequence: number | null;
}

const initial: PlanLimitNoticeState = { dismissed: false, upgradeSequence: null };
// Keyed by notice (window + reset): a plan limit belongs to the GetTok account, not to one team.
const states = new Map<string, PlanLimitNoticeState>();
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useGetTokPlanLimitNoticeState(
  key: string | null
): [PlanLimitNoticeState, (patch: Partial<PlanLimitNoticeState>) => void] {
  const state = useSyncExternalStore(
    subscribe,
    () => (key ? (states.get(key) ?? initial) : initial),
    () => initial
  );
  const update = useCallback(
    (patch: Partial<PlanLimitNoticeState>) => {
      if (!key) return;
      states.set(key, { ...(states.get(key) ?? initial), ...patch });
      for (const listener of listeners) listener();
    },
    [key]
  );
  return [state, update];
}
