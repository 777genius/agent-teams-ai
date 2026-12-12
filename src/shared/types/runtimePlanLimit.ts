/** Allowance window that a subscription plan reported as exhausted. */
export type RuntimePlanLimitWindow = 'monthly' | 'weekly' | 'daily';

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
  /** Stable machine code reported by the source. */
  code: string;
  window?: RuntimePlanLimitWindow;
  /** ISO timestamp when the exhausted window refills. */
  resetsAt?: string;
  planName?: string;
  upgradeUrl?: string;
  /** Short provider explanation for "details"; never a raw response body. */
  detail?: string;
}
