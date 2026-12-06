/**
 * Longest readiness epoch a preparation may carry. The first request of a Create or Launch preparation
 * fixes the epoch that every provider group's proof lives in (never renewed); the groups are checked one
 * after another, so the epoch has to outlast the slowest realistic sequence of groups (an OpenCode group
 * alone needs 75 s on a cold start). One constant, shared by the Host schemas and the Desktop budgets.
 */
export const READINESS_EPOCH_MAX_MS = 240_000;
