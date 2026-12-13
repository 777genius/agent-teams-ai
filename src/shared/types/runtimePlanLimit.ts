/** Exhausted allowance window, named like GetTok's error contract and status API windows. */
export type RuntimePlanLimitWindow = 'paid_period' | 'weekly' | 'daily';

/**
 * Structured "plan allowance exhausted" facts attached to a runtime advisory.
 *
 * Every field comes from a provider error and is untrusted: `upgradeUrl` is only
 * a hint that main re-validates against the configured provider origin before
 * opening it, and text fields are bounded plain text without raw payloads.
 */
export interface RuntimePlanLimit {
  /** Funding source that owns the plan and its upgrade page. */
  source: 'gettok';
  window?: RuntimePlanLimitWindow;
  /** ISO timestamp when the exhausted window refills inside the current paid period. */
  resetsAt?: string;
  /**
   * ISO end of the current paid period. Without `resetsAt` the allowance comes
   * back only with a renewal, so this is when the block ends at the earliest.
   */
  periodEndsAt?: string;
  planName?: string;
  upgradeUrl?: string;
  /** Short provider explanation for "details"; never a raw response body. */
  detail?: string;
}
