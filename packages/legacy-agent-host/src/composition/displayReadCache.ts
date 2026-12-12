import { originalWriteEpoch } from '../adapters/fs/verificationPass.js';

/**
 * Display reads (UI polling of launch, snapshot, conversation and activity projections) ask the
 * same "is this member still current" custody questions as decisions do, several times per member
 * and per poll. Every answer re-runs realpath/lstat brackets, Team fences and canonical clones.
 *
 * Inside a display read scope a successful custody verdict is reused while all of these hold
 * (within one synchronous display read the TTL is not needed, like a verification pass):
 * - the same verdict owner object (a replaced entry/authority is a different key);
 * - no in-process write to an authority original happened since (Team store writes, profile,
 *   source, fingerprint and command stores; Runtime session journals are excluded because they are
 *   never a custody input);
 * - DISPLAY_READ_TTL_MS has not elapsed, which bounds how long an out-of-process change to an
 *   original can stay unobserved by a display (and never longer than the verdict's own deadline).
 *
 * Outside a display read scope nothing is cached: launch, start, open, dispatch, intake and every
 * mutation keep the full check on every call. Failures are never cached. Authorization (the
 * caller's Team read grant) is not a verdict here and keeps running on every read.
 */
export const DISPLAY_READ_TTL_MS = 2_000;

interface Verdict {
  value: unknown;
  epoch: number;
  until: number;
  /** The display read that computed it; the same synchronous read always reuses it. */
  scope: number;
}

let depth = 0,
  scope = 0;
const verdicts = new WeakMap<object, Map<string, Verdict>>();

/** Run one synchronous display-only read; work after an await is outside the scope. */
export function withDisplayRead<T>(run: () => T): T {
  if (depth === 0) scope++;
  depth++;
  try {
    return run();
  } finally {
    depth--;
  }
}

export function inDisplayRead(): boolean {
  return depth > 0;
}

/**
 * Reuse a successful display verdict, or compute it. Outside a display read this is exactly
 * `compute()`. `reuse` maps the retained value for each consumer (for example a fresh clone).
 */
export function displayVerdict<T>(
  owner: object,
  key: string,
  compute: () => T,
  options: { deadlineMs?: number | undefined; reuse?: (value: T) => T } = {}
): T {
  if (depth === 0) return compute();
  const reuse = options.reuse ?? ((value: T) => value);
  const epoch = originalWriteEpoch(),
    row = verdicts.get(owner),
    cached = row?.get(key);
  if (
    cached &&
    cached.epoch === epoch &&
    (cached.scope === scope || Date.now() < cached.until) &&
    Date.now() < (options.deadlineMs ?? Infinity)
  )
    return reuse(cached.value as T);
  row?.delete(key);
  const value = compute();
  // A write during the computation means the verdict may describe the previous original.
  if (originalWriteEpoch() === epoch) {
    // The verdict's own closing observation is the latest one, so its lifetime starts there.
    const now = Date.now(),
      until = Math.min(now + DISPLAY_READ_TTL_MS, options.deadlineMs ?? Infinity);
    if (until > now) {
      let target = row;
      if (!target) verdicts.set(owner, (target = new Map()));
      target.set(key, { value, epoch, until, scope });
    }
  }
  return reuse(value);
}

/** Boolean form of {@link displayVerdict} for `assert*` guards; a failure is never retained. */
export function displayCurrent(
  owner: object,
  key: string,
  assertCurrent: () => void,
  deadlineMs?: number
): boolean {
  try {
    return displayVerdict(
      owner,
      key,
      () => {
        assertCurrent();
        return true;
      },
      { deadlineMs }
    );
  } catch {
    return false;
  }
}
