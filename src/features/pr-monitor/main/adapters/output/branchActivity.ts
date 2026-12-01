import path from 'node:path';

export interface BranchActivityEvent {
  readonly id: string;
  readonly at: number;
  readonly branch?: string;
  readonly cwd?: string;
}

type ActivityInterval = readonly [string, string];

const WINDOW_MS = 30.5 * 60 * 60 * 1_000;
const GAP_MS = 10 * 60 * 1_000;
const MAX_INTERVALS = 300;

function belongsToWorktree(cwd: string, worktreeRoot: string): boolean {
  if (!path.isAbsolute(cwd)) return false;
  const relative = path.relative(worktreeRoot, path.resolve(cwd));
  return (
    relative === '' ||
    (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
  );
}

function collectIntervals(
  events: readonly BranchActivityEvent[],
  worktreePath: string,
  now: number,
  branch?: string
): ActivityInterval[] {
  const root = path.resolve(worktreePath);
  const lower = now - WINDOW_MS;
  const sorted = [...events].sort((a, b) => a.at - b.at);
  const intervals: Array<{ start: number; end: number }> = [];
  let current: { start: number; end: number } | undefined;

  for (const event of sorted) {
    if (
      !Number.isFinite(event.at) ||
      event.at < lower ||
      event.at > now + 5_000 ||
      !event.cwd ||
      !belongsToWorktree(event.cwd, root) ||
      (branch !== undefined && event.branch !== branch)
    ) {
      if (branch !== undefined) current = undefined;
      continue;
    }

    if (current && event.at - current.end <= GAP_MS) {
      current.end = event.at;
    } else {
      current = { start: event.at, end: event.at };
      intervals.push(current);
    }
  }

  return intervals
    .slice(-MAX_INTERVALS)
    .map(({ start, end }) => [new Date(start).toISOString(), new Date(end).toISOString()]);
}

export function collectBranchActivity(
  events: readonly BranchActivityEvent[],
  worktreePath: string,
  branch: string,
  now: number
): ActivityInterval[] {
  return collectIntervals(events, worktreePath, now, branch);
}

/** All worktree activity, including activity while the agent visited another branch. */
export function collectWorktreeActivity(
  events: readonly BranchActivityEvent[],
  worktreePath: string,
  now: number
): ActivityInterval[] {
  return collectIntervals(events, worktreePath, now);
}
