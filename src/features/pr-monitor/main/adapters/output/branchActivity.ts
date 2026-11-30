import path from 'node:path';

export interface BranchEvent {
  readonly id: string;
  readonly at: number;
  readonly cwd?: string;
  readonly branch?: string;
}

const MAX_INTERVALS = 300;
const BURST_GAP = 10 * 60_000;

/** Events have already passed the existing parser's conversation classification. */
export function collectBranchActivity(events: readonly BranchEvent[], worktreePath: string, branch: string, now: number): [string, string][] {
  const lower = now - 30 * 60 * 60_000;
  const intervals: [number, number][] = [];
  let current: [number, number] | undefined;
  const seen = new Set<string>();
  for (const event of events.toSorted((a, b) => a.at - b.at)) {
    if (!Number.isFinite(event.at) || event.at < lower || event.at > now) continue;
    const key = JSON.stringify([event.id, event.at]);
    if (seen.has(key)) continue;
    seen.add(key);
    // Do not carry earlier context forward on a different or unknown branch.
    if (!event.cwd || !path.isAbsolute(event.cwd) || path.relative(worktreePath, path.resolve(event.cwd)) !== '' || event.branch !== branch) {
      current = undefined;
      continue;
    }
    if (!current || event.at - current[1] > BURST_GAP) {
      current = [event.at, event.at];
      intervals.push(current);
    } else current[1] = event.at;
  }
  return intervals.slice(-MAX_INTERVALS).map(([a, b]) => [new Date(a).toISOString(), new Date(b).toISOString()]);
}
