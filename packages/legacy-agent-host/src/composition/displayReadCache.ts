import { originalWriteEpoch } from '../adapters/fs/verificationPass.js';

/**
 * Display reads ask the same custody questions several times per member in one synchronous read.
 * A successful verdict may be shared only by that read, for the same owner and key, while no
 * in-process authority write occurred and the verdict's own deadline remains current.
 *
 * A later display read starts fresh. An original guard may have already refused another read or
 * action without an authority write, so a write epoch cannot make a previous display's answer
 * current again. Outside display scope, actions and other reads keep their complete original
 * checks. The caller's Team read grant still runs on every read.
 */

interface Verdict {
  value: unknown;
  epoch: number;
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
 * Reuse a successful verdict within the same display read, or compute it. Outside a display read this is exactly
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
    cached.scope === scope &&
    Date.now() < (options.deadlineMs ?? Infinity)
  )
    return reuse(cached.value as T);
  row?.delete(key);
  const value = compute();
  // A write during the computation means the verdict may describe the previous original.
  if (originalWriteEpoch() === epoch) {
    // The same read may reuse the closing observation only before its original deadline.
    if (Date.now() < (options.deadlineMs ?? Infinity)) {
      let target = row;
      if (!target) verdicts.set(owner, (target = new Map()));
      target.set(key, { value, epoch, scope });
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
