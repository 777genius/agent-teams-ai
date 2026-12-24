/** Longest pause between two read-only OpenCode readiness polls. */
export const OPENCODE_POLL_MAX_DELAY_MS = 250;

/**
 * Pauses for one read-only readiness poll loop: start at the loop's original interval and double
 * up to OPENCODE_POLL_MAX_DELAY_MS. A pause never runs past the loop's own deadline, so the
 * deadline and the final full check before it stay exactly as they were.
 */
export function createOpenCodePollDelay(firstMs: number): (deadline: number) => number {
  let next = Math.min(Math.max(1, firstMs), OPENCODE_POLL_MAX_DELAY_MS);
  return (deadline) => {
    const pause = Math.min(next, Math.max(1, deadline - Date.now()));
    next = Math.min(next * 2, OPENCODE_POLL_MAX_DELAY_MS);
    return pause;
  };
}
