/**
 * Longest readiness epoch a preparation may carry. The first request of a Create or Launch preparation
 * fixes the epoch that every provider group's proof lives in (never renewed); the groups are checked one
 * after another, so the epoch has to outlast the slowest realistic sequence of groups (an OpenCode group
 * alone needs 75 s on a cold start). One constant, shared by the Host schemas and the Desktop budgets.
 */
export const READINESS_EPOCH_MAX_MS = 240_000;

/**
 * Longest allowance of a purpose-bound (coordination or local-readiness) model probe. A cold OpenCode
 * server needs 75-100 s for admission, start and the model call, so 90 s cut healthy groups off. The
 * allowance stays inside the readiness epoch above and never exceeds the 180 s ordinary-probe schema
 * maximum; an OpenCode V2 probe keeps its own 90 s allowance (it caps itself and the team identity pins it).
 */
export const PURPOSE_PROBE_MAX_MS = 180_000;

/**
 * Budget of one Launch model check and of one live roster / Launch capture: the most `remainingMs` the
 * Desktop hands the Host for a single check and the most the capture schemas accept. It stays below
 * PURPOSE_PROBE_MAX_MS, so a probe admitted inside it can still finish and clean up within its allowance.
 */
export const LAUNCH_CAPTURE_BUDGET_MS = 170_000;
