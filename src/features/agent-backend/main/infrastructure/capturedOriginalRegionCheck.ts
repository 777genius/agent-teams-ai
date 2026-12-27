/**
 * One original check with explicit verification regions, for the retained Windows proof
 * preparations in Main: a launcher source selection and a runtime source publication.
 *
 * Their guards nest: every Host history read calls its writer guard several times, and that guard
 * is itself a whole Main original check, which reads the history again with the profile check as
 * its own writer guard. Checked call by call, one proof preparation read the captured profile
 * thousands of times and blocked the Main event loop for seconds. Inside one region instead:
 * - the first call checks physically and only its success opens the region verdict;
 * - later calls inside the same region skip the check entirely (no I/O and no in-memory
 *   comparison); only a loss already recorded by this check still refuses;
 * - every region ends with its own physical closing check, run by this module and not by its
 *   callers: a synchronous region checks again when `run` returns, and an asynchronous pass checks
 *   again when `work` settles, so a change between the first and the closing check refuses the
 *   region before its caller can use any of its results;
 * - the verdict lives in its region only: once it ends (return or throw) every call is physical;
 * - a failure is never shared as a verdict; with `lostIsFinal` every later call refuses too.
 * Nothing is cached between operations and no path is resolved from a cache.
 *
 * Exception to "a verdict never outlives an await" (adapters/fs/verificationPass.ts,
 * composition/originalCheckRegion.ts in @agent-teams/legacy-agent-host): the asynchronous pass keeps
 * its verdict across the awaits of exactly one read-only proof preparation: the source and BASE
 * proofs of one launcher selection, or the proofs of one runtime source publication. This is allowed
 * only because nothing inside it has an effect: it writes no file, claims nothing and starts no
 * process; the only in-memory results are proofs keyed to that one operation's own original guard
 * (PreparedRuntimeSourceSeeds keys each prepared seed by its lifetime check), so a proof prepared
 * after an unobserved change can only be reached through a guard that checks physically again. The
 * pass's closing check runs before its caller can use the prepared result, and every check after
 * the pass is physical.
 */
export interface OriginalRegionCheck {
  /** Physical outside a region, once per region inside one. */
  readonly current: () => void;
  /** One synchronous region with a physical closing check; a nested region just runs. */
  readonly region: <T>(run: () => T) => T;
  /** One asynchronous read-only pass; it checks physically again once `work` has settled. */
  readonly pass: <T>(work: () => Promise<T>) => Promise<T>;
  /**
   * A further keyed check of the same operation, shared like `current` inside a region: physical
   * outside one, once per key inside one, and run physically again by the region's closing check.
   */
  readonly guard: (key: string, check: () => void) => void;
}

export function createOriginalRegionCheck(
  check: () => void,
  refuse: () => never,
  lostIsFinal = false
): OriginalRegionCheck {
  let lost = false;
  interface Region {
    verified: boolean;
    /** Keyed checks that succeeded physically in this region; its closing check reruns them. */
    readonly keyed: Map<string, () => void>;
  }
  let open: Region | undefined;
  const opened = (): Region => ({ verified: false, keyed: new Map() });
  /** Closing check of an ended region: the original and every keyed check, all physical. */
  const close = (region: Region): void => {
    current();
    for (const keyed of region.keyed.values()) keyed();
  };
  const current = (): void => {
    if (lost) refuse();
    if (open?.verified) return;
    const region = open;
    try {
      check();
    } catch (error) {
      if (lostIsFinal) lost = true;
      throw error;
    }
    if (region && region === open) region.verified = true;
  };
  return {
    current,
    region: (run) => {
      if (open) return run();
      const region = opened();
      open = region;
      let result;
      try {
        result = run();
      } finally {
        if (open === region) open = undefined;
      }
      if (
        ((typeof result === 'object' && result !== null) || typeof result === 'function') &&
        typeof (result as { then?: unknown }).then === 'function'
      ) {
        void Promise.resolve(result).catch(() => {});
        refuse();
      }
      close(region);
      return result;
    },
    pass: async <T>(work: () => Promise<T>): Promise<T> => {
      if (open) refuse();
      const region = opened();
      open = region;
      let result: T;
      try {
        result = await work();
      } finally {
        if (open === region) open = undefined;
      }
      // The pass's own physical closing check, before its caller can use any result.
      close(region);
      return result;
    },
    guard: (key, keyed) => {
      if (lost) refuse();
      const region = open;
      if (region?.keyed.has(key)) return;
      keyed();
      if (region && region === open) region.keyed.set(key, keyed);
    },
  };
}
