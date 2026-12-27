/**
 * Process-local counts of physical Team authority work: lock acquisitions and namespace scans
 * (a full census or an owner-tree rescan). Numbers only; no path, Team or owner enters here.
 */
let locks = 0;
let scans = 0;

export function noteTeamAuthorityLock(): void {
  locks++;
}

export function noteTeamNamespaceScan(): void {
  scans++;
}

/** Monotonic counts since this process started. */
export function teamAuthorityCounters(): Readonly<{ locks: number; scans: number }> {
  return { locks, scans };
}
