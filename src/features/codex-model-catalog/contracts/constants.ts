/**
 * How long a Codex model catalog read stays fresh. Codex models change rarely, and every refresh
 * starts a `codex app-server` process, so readers keep one read for this long.
 */
export const CODEX_MODEL_CATALOG_TTL_MS = 10 * 60_000;
