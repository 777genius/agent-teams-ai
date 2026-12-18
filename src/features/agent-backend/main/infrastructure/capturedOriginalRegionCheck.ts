/**
 * One original check with explicit verification regions, for the retained Windows launcher
 * preparation in Main.
 *
 * Its guards nest: every Host history read calls its writer guard several times, and that guard is
 * itself the whole Main material check, which reads the history again with the profile check as its
 * own writer guard. Checked call by call, one source preparation read the captured profile
 * thousands of times and blocked the Main event loop for seconds. Inside one region instead:
 * - the first call checks physically and only its success opens the region verdict;
 * - later calls inside the same region do no I/O; a lost check still refuses;
 * - leaving a synchronous region runs one more physical check (its closing check), and leaving the
 *   asynchronous preparation pass is followed by the caller's own physical closing check, so a
 *   change between the first and the closing check is refused before anything is published;
 * - the verdict lives in its region only: once it ends (return or throw) every call is physical;
 * - a failure is never shared as a verdict; with `lostIsFinal` every later call refuses too.
 * Nothing is cached between operations and no path is resolved from a cache.
 */
export interface OriginalRegionCheck {
  /** Physical outside a region, once per region inside one. */
  readonly current: () => void;
  /** One synchronous region with a physical closing check; a nested region just runs. */
  readonly region: <T>(run: () => T) => T;
  /** One asynchronous preparation pass; the caller checks physically after it settles. */
  readonly pass: <T>(work: () => Promise<T>) => Promise<T>;
}

export function createOriginalRegionCheck(
  check: () => void,
  refuse: () => never,
  lostIsFinal = false
): OriginalRegionCheck {
  let lost = false;
  let open: { verified: boolean } | undefined;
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
      const region = { verified: false };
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
      current();
      return result;
    },
    pass: async (work) => {
      if (open) refuse();
      const region = { verified: false };
      open = region;
      try {
        return await work();
      } finally {
        if (open === region) open = undefined;
      }
    },
  };
}
