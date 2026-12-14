import { isHostTeamSelectionKey } from '@features/agent-backend/contracts';

export interface TeamMessageFallbackPolicy {
  /** A change-driven message head refresh applied a page for this Team. */
  noteRefreshed(teamName: string): void;
  /**
   * Skip the fallback poll only when the Team's Host change feed is healthy AND a change-driven
   * refresh already read its messages within the poll interval. Any other Team polls as before.
   */
  shouldSkip(teamName: string): boolean;
}

export function createTeamMessageFallbackPolicy(options: {
  maxAgeMs: number;
  isFeedCurrent(teamName: string, maxAgeMs: number, now: number): boolean;
  now?: () => number;
}): TeamMessageFallbackPolicy {
  const now = options.now ?? Date.now;
  const refreshedAt = new Map<string, number>();
  return {
    noteRefreshed(teamName) {
      refreshedAt.set(teamName, now());
    },
    shouldSkip(teamName) {
      if (!isHostTeamSelectionKey(teamName)) return false;
      const at = refreshedAt.get(teamName);
      const time = now();
      return (
        at !== undefined &&
        time - at < options.maxAgeMs &&
        options.isFeedCurrent(teamName, options.maxAgeMs, time)
      );
    },
  };
}
