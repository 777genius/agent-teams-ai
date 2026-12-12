/**
 * One synchronous, read-only verification pass.
 *
 * Nested "is the original still current" guards re-check the same physical originals (store root,
 * Host Header, source history, command receipts) many times inside one synchronous call. Inside a
 * pass each distinct observation runs once and later consumers share its result. Nothing else is
 * shared:
 * - a pass lives only for one synchronous guard invocation; an await, a return to the caller or a
 *   later operation always starts with fresh observations (no cache between operations);
 * - an observation always runs in isolation: every read inside it, including its own before/after
 *   bracket (directory, file, directory), is fresh and never served from the pass;
 * - a file-lock fence, and a bracket around other work inside a guard (verificationInterval), is a
 *   boundary: a fenced body never sees outer observations and after the boundary every check
 *   observes again, so both sides of such a bracket always observe the originals themselves;
 * - every write to an observed original calls verificationBarrier(), so a check placed after a
 *   write always observes again;
 * - only successful observations are shared; a failure is never remembered;
 * - in-memory comparisons run for every consumer, except that a composite guard which already
 *   completed successfully in the same pass (passGuard) is not repeated before the next write or
 *   boundary.
 */
type Memo = Map<object, Map<string, unknown>>;

let memo: Memo | undefined;
let depth = 0;
/** Writes and other effects on originals. */
let writes = 0;
/** Fences and bracket boundaries. */
let boundaries = 0;

/** Run a synchronous guard as (part of) one verification pass. */
export function withVerificationPass<T>(run: () => T): T {
  if (depth > 0) {
    depth++;
    try {
      return run();
    } finally {
      depth--;
    }
  }
  depth = 1;
  memo = new Map();
  try {
    return run();
  } finally {
    depth = 0;
    memo = undefined;
  }
}

/** Run `observe` with no pass: nothing inside it may be served from (or published into) a pass. */
function isolated<T>(observe: () => T): { value: T; reusable: boolean } {
  const outerMemo = memo,
    outerDepth = depth,
    writesBefore = writes,
    boundariesBefore = boundaries;
  memo = undefined;
  depth = 0;
  try {
    const value = observe();
    return { value, reusable: writes === writesBefore && boundaries === boundariesBefore };
  } finally {
    depth = outerDepth;
    // A write or boundary inside the observation invalidates everything seen before it.
    const unchanged = writes === writesBefore && boundaries === boundariesBefore;
    memo = outerMemo === undefined ? undefined : unchanged ? outerMemo : new Map();
  }
}

/**
 * Return the result of an identical observation already completed in this pass, or observe now.
 * Outside a pass this is exactly `reuse(observe())`. `reuse` maps a shared result to the value
 * handed to each consumer (for example a fresh clone), so consumers never share a mutable object.
 */
export function passObservation<T, S = T>(
  owner: object,
  key: string,
  observe: () => S,
  reuse: (shared: S) => T = (shared) => shared as unknown as T
): T {
  if (memo === undefined) return reuse(observe());
  const observed = memo.get(owner);
  if (observed?.has(key)) return reuse(observed.get(key) as S);
  const result = isolated(observe);
  if (result.reusable && memo !== undefined) {
    let row = memo.get(owner);
    if (!row) memo.set(owner, (row = new Map()));
    row.set(key, result.value);
  }
  return reuse(result.value);
}

const GUARD = 'guard';

/**
 * A composite guard that completed successfully in this pass, including its own fresh brackets, is
 * not repeated while no write or boundary happened since: nothing but guard code runs inside one
 * synchronous pass. A guard that wrote or ran effectful foreign work is never shared. Outside a
 * pass, and after any failure, it runs.
 */
export function passGuard(owner: object, run: () => void): void {
  if (memo === undefined) return run();
  if (memo.get(owner)?.has(GUARD)) return;
  const writesBefore = writes;
  run();
  const current = memo as Memo | undefined;
  if (writes !== writesBefore || current === undefined) return;
  let row = current.get(owner);
  if (!row) current.set(owner, (row = new Map()));
  row.set(GUARD, true);
}

/** In-process writes to authority originals (Runtime session journals excluded). */
let originalWrites = 0;

/**
 * A write or other effect on an observed original: later checks in this pass observe again.
 * Only `write` advances {@link originalWriteEpoch}: `runtime-session` is a Runtime session journal
 * write (never a member custody input) and `opaque-check` marks effect-free foreign verification
 * that a pass must not share; both still end the pass memo.
 */
export function verificationBarrier(
  kind: 'write' | 'runtime-session' | 'opaque-check' = 'write'
): void {
  writes++;
  if (kind === 'write') originalWrites++;
  if (memo !== undefined) memo = new Map();
}

/** Record an in-process write to a Team/Host authority file outside a verification pass. */
export function noteOriginalWrite(): void {
  originalWrites++;
}

/** Monotonic count of in-process authority writes; display read caches key on it. */
export function originalWriteEpoch(): number {
  return originalWrites;
}

/** The two sides of a guard's bracket around other work: every later check observes again. */
export function verificationInterval(): void {
  boundaries++;
  if (memo !== undefined) memo = new Map();
}

/** File-lock fences and foreign work: the body starts without a pass, the outer resumes empty. */
export function verificationFence<T>(run: () => T): T {
  const outerDepth = depth;
  boundaries++;
  memo = undefined;
  depth = 0;
  try {
    return run();
  } finally {
    boundaries++;
    depth = outerDepth;
    memo = outerDepth > 0 ? new Map() : undefined;
  }
}
