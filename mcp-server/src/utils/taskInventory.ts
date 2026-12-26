/** Existing external inventory limit; native owner applies the same 200-row ceiling. */
export function normalizeTaskListLimit(limit: number | undefined): number {
  return limit == null ? 50 : Math.min(Math.max(1, Math.floor(limit)), 200);
}
