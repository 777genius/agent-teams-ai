/**
 * Source-proof preparation is CPU-only but calls its "original is still current" check tens of
 * thousands of times (7 publications: ~43k calls, quadratic in the publication count). The
 * renderer-ownership check spawns lsof, so wiring it in directly blocked the whole process for
 * tens of minutes without a single log line. This adapter keeps the same ownership guarantee
 * (checked at both ends and at most once per interval in between) and fails with closed facts
 * when the proof exceeds its budget.
 */
export interface DesktopProofCurrencyFacts {
  label: string;
  elapsedMs: number;
  currencyChecks: number;
  ownershipChecks: number;
}

export function createDesktopProofCurrencyBudget(
  assertOwned: () => void,
  options: { label: string; budgetMs: number; intervalMs?: number; now?: () => number }
) {
  const now = options.now ?? Date.now, intervalMs = options.intervalMs ?? 1000;
  const started = now();
  let lastOwned = started, currencyChecks = 0, ownershipChecks = 0;
  const owned = (): void => { assertOwned(); ownershipChecks++; lastOwned = now(); };
  const facts = (): DesktopProofCurrencyFacts => ({ label: options.label, elapsedMs: now() - started, currencyChecks, ownershipChecks });
  owned();
  return {
    /** The cheap, high-frequency check handed to the proof. */
    check(): void {
      currencyChecks++;
      const current = now();
      if (current - started > options.budgetMs)
        throw new Error(`${options.label} exceeded its ${options.budgetMs}ms budget: ${JSON.stringify(facts())}`);
      if (current - lastOwned >= intervalMs) owned();
    },
    /** Final ownership check; returns the closed facts to report. */
    finish(): DesktopProofCurrencyFacts {
      owned();
      return facts();
    },
  };
}
