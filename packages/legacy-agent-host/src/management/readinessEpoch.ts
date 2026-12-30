/**
 * Longest readiness epoch a preparation may carry. The first request of a Create or Launch preparation
 * fixes the epoch that every provider group's proof lives in (never renewed); the groups are checked one
 * after another, so the epoch has to outlast the slowest realistic sequence of groups (an OpenCode group
 * alone needs 75 s on a cold start). One constant, shared by the Host schemas and the Desktop budgets.
 */
export const READINESS_EPOCH_MAX_MS = 360_000;

/**
 * Longest allowance of a purpose-bound (coordination or local-readiness) model probe. A cold OpenCode
 * server needs 75-100 s for admission, start and the model call, so 90 s cut healthy groups off. The
 * allowance stays inside the readiness epoch above and above the live roster / Launch capture budget, so a
 * probe admitted inside that budget can finish; each probe's own timeout stays bounded by its profile's
 * modelProbeTimeoutMs. An OpenCode V2 probe uses the same allowance: its embedded start, catalog and native
 * turn run past 90 s on a loaded host.
 */
export const PURPOSE_PROBE_MAX_MS = 290_000;

/**
 * Budget of one Launch model check and of one live roster / Launch capture: the most `remainingMs` the
 * Desktop hands the Host for a single check and the most the capture schemas accept. A live Add or
 * Restore probes readiness and opens the member inside it, which takes over three minutes on a loaded
 * machine. It stays below PURPOSE_PROBE_MAX_MS, so a probe admitted inside it can still finish and clean up
 * within its allowance, and below the Desktop's 300 s Host request ceiling.
 */
export const LAUNCH_CAPTURE_BUDGET_MS = 280_000;

/** Hard ceiling on the age of a Launch model check the Launch may still capture, whatever the roster size. */
export const LAUNCH_EVIDENCE_MAX_MS = 30 * 60_000;

/**
 * How long a completed Launch model check stays usable evidence, counted from its admission. The Host runs
 * the participants' checks one after another (one management command per auth namespace), each within
 * LAUNCH_CAPTURE_BUDGET_MS, and the Launch capture needs one more budget. So every check of one preflight
 * stays valid until the end of that capture epoch instead of expiring while later checks still run. Only
 * the evidence lifetime changes: a check's own run deadline, cleanup and fence keep its single budget.
 */
export function launchEvidenceWindowMs(participants: number): number {
  return Math.min((1 + counted(participants)) * LAUNCH_CAPTURE_BUDGET_MS, LAUNCH_EVIDENCE_MAX_MS);
}

/**
 * Time the Launch start has after the capture request that admitted it. The start prepares every captured
 * participant's readiness again (the capture hands no prepared account over to it), and each participant's
 * opening consumes that readiness before allocation, so the start gets one budget per participant of its
 * own instead of whatever the capture left of its single request budget.
 */
export function launchStartWindowMs(participants: number): number {
  return Math.min(counted(participants) * LAUNCH_CAPTURE_BUDGET_MS, LAUNCH_EVIDENCE_MAX_MS);
}

/**
 * Cutoff of one Launch readiness capture: its own request deadline plus the start window. The captured
 * evidence expiries and LAUNCH_EVIDENCE_MAX_MS after the capture admission stay hard bounds, so a longer
 * start never extends how old the evidence it opens with may be.
 */
export function launchCaptureCutoff(input: {
  admittedAt: number;
  requestCutoff: number;
  participants: number;
  evidenceExpiresAt: readonly number[];
}): number {
  return Math.min(
    input.requestCutoff + launchStartWindowMs(input.participants),
    input.admittedAt + LAUNCH_EVIDENCE_MAX_MS,
    ...input.evidenceExpiresAt
  );
}

function counted(participants: number): number {
  return Number.isSafeInteger(participants) && participants > 0 ? participants : 1;
}
