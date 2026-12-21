import { retainTestSyncSpan, noteTestSync, testFenceBegin, testFenceEnd } from '../../diagnostics/testSyncSpanRing.js';

/**
 * One synchronous, read-only verification pass.
 *
 * Nested "is the original still current" guards re-check the same physical originals (store root,
 * Host Header, source history, command receipts) many times inside one synchronous call. Inside a
 * pass each distinct observation runs once and later consumers share its result. Nothing else is
 * shared:
 * - a pass lives only for one synchronous guard invocation; an await, a return to the caller or a
 *   later operation always starts with fresh observations (no cache between operations);
 *   the one documented exception is Main's read-only Windows proof preparation pass (launcher
 *   source or source publication)
 *   (src/features/agent-backend/main/infrastructure/capturedOriginalRegionCheck.ts), which ends with
 *   its own physical closing check;
 * - an observation always runs in isolation: every read inside it, including its own before/after
 *   bracket (directory, file, directory), is fresh and never served from the pass;
 * - a file-lock fence, and a bracket around other work inside a guard (verificationInterval), is a
 *   boundary: a fenced body never sees outer observations and after the boundary every check
 *   observes again, so both sides of such a bracket always observe the originals themselves. The
 *   one exception is the record load of a retained launch inside an original check region: both
 *   sides of each load in one Team fence body share one successful capture verdict, keyed on
 *   verificationEpoch and bound to that fence body (composition/originalCheckRegion.ts);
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
/** Failures leaving a pass or a shared guard verdict. */
let failures = 0;

// TEST-only bounded outer synchronous verification spans; no path or guard identity.
const testVerificationRows = { verify: 0, observe: 0, guard: 0, fence: 0 };
function testVerificationTiming(start: bigint, kind: keyof typeof testVerificationRows = 'verify'): void {
  if (process.platform !== 'win32') return;
  try {
    const end = process.hrtime.bigint(), duration = Number((end - start) / 1_000_000n);
    noteTestSync(kind, start, end);
    if (duration < 100) return;
    retainTestSyncSpan(`probe-sync-${kind}-${Math.min(duration, 60000)}`, Number(end / 1_000_000n));
  } catch {}
}

/** Run a synchronous guard as (part of) one verification pass. */
export function withVerificationPass<T>(run: () => T): T {
  const testOuterStart = process.platform === 'win32' && depth === 0 ? process.hrtime.bigint() : undefined;
  try {
    return pass(run);
  } catch (error) {
    // Nothing verified before a failure is reused after it (see verificationEpoch).
    failures++;
    resetBracket();
    throw error;
  } finally { if (testOuterStart !== undefined) testVerificationTiming(testOuterStart); }
}

function pass<T>(run: () => T): T {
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
  const testStart = process.platform === 'win32' ? process.hrtime.bigint() : undefined;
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
    if (testStart !== undefined) testVerificationTiming(testStart, 'observe');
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
 * Never run foreign (caller-supplied) code between two such guards of one pass without a fence or
 * barrier: the pass cannot see what it did, so the completed guard would be reused after it. An
 * external change between them is likewise seen only by the next pass (or after a boundary).
 */
export function passGuard(owner: object, run: () => void): void {
  if (memo === undefined) return run();
  if (memo.get(owner)?.has(GUARD)) return;
  const writesBefore = writes;
  const testStart = process.platform === 'win32' ? process.hrtime.bigint() : undefined;
  try { run(); } finally { if (testStart !== undefined) testVerificationTiming(testStart, 'guard'); }
  const current = memo as Memo | undefined;
  if (writes !== writesBefore || current === undefined) return;
  let row = current.get(owner);
  if (!row) current.set(owner, (row = new Map()));
  row.set(GUARD, true);
}

/**
 * A composite guard entry: it opens (or joins) one pass and is shared there by passGuard. A refusal
 * ends the pass memo, so nothing observed before it, including another composite verdict, is reused
 * after it.
 */
export function passCheck(owner: object, check: () => void): void {
  withVerificationPass(() => {
    try {
      passGuard(owner, check);
    } catch (error) {
      noteVerificationFailure();
      throw error;
    }
  });
}

const notCurrent = Symbol('not-current');

/** The boolean form of passCheck: only `true` is shared; `false` or a throw is a refusal. */
export function passCurrent(owner: object, current: () => boolean): boolean {
  try {
    passCheck(owner, () => {
      if (current() !== true) throw notCurrent;
    });
    return true;
  } catch (error) {
    if (error === notCurrent) return false;
    throw error;
  }
}

/** In-process writes to authority originals (Runtime session journals excluded). */
let originalWrites = 0;

/**
 * A write or other effect on an observed original: later checks in this pass observe again.
 * Only `write` advances {@link originalWriteEpoch}: `runtime-session` is a Runtime session journal
 * write (never a member custody input) and `opaque-check` marks effect-free foreign verification
 * that a pass must not share; both still end the pass memo. An open check bracket (withCheckBracket)
 * assumes that contract: an opaque check does not reset it, so an injected port that does have
 * effects inside a synchronous bracket breaks it, and the closing check sees only a substitution
 * still in place when the bracket closes. Host-owned paths never mark opaque checks.
 */
export function verificationBarrier(
  kind: 'write' | 'runtime-session' | 'opaque-check' = 'write'
): void {
  writes++;
  // Opaque checks are effect-free by contract (above), so the bracket's closing check covers them.
  if (kind !== 'opaque-check') resetBracket();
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

/** Monotonic count of in-process effects: every verificationBarrier kind and authority write. */
export function verificationEffects(): number {
  return writes + originalWrites;
}

/**
 * Monotonic epoch for a verdict shared inside one synchronous region. Unlike originalWriteEpoch it
 * also moves on Runtime session writes and opaque checks, bracket intervals, failures and every
 * fence boundary, so a verdict never outlives the file lock hold it was computed under.
 */
export function verificationEpoch(): number {
  return writes + originalWrites + boundaries + failures;
}

/** A refused check: nothing verified before it is reused after it, in the epoch or in a pass. */
export function noteVerificationFailure(): void {
  failures++;
  resetBracket();
  if (memo !== undefined) memo = new Map();
}

/** Team fence bodies running on the current synchronous call, outermost first. */
const frames: object[] = [];

/**
 * Run one Team fence body (TeamOwnerStore.fenced). Leaving a fence nested in an already held lock
 * moves no epoch, but it always closes its frame, so a verdict bound to a frame ends with it.
 */
export function withVerificationFrame<T>(run: () => T): T {
  frames.push({});
  try {
    return run();
  } finally {
    frames.pop();
  }
}

/** Number of Team fence bodies currently running. */
export function verificationFrameDepth(): number {
  return frames.length;
}

/** The Team fence body running at `depth` (0 is the outermost), if there is one. */
export function verificationFrame(depth: number): object | undefined {
  return frames.at(depth);
}

/**
 * The two sides of a guard's bracket around other work: every later check observes again. Around
 * Host-owned, effect-free work only (`'host-read'`: an in-memory comparison or a Host proof read),
 * an open check bracket is not reset: its closing check observes every skipped repeat again.
 */
export function verificationInterval(around: 'other' | 'host-read' = 'other'): void {
  boundaries++;
  if (around === 'other') resetBracket();
  if (memo !== undefined) memo = new Map();
}

/** File-lock fences and foreign work: the body starts without a pass, the outer resumes empty. */
export function verificationFence<T>(run: () => T, testCategory: import('../../diagnostics/testSyncSpanRing.js').TestFenceCategory = 'z'): T {
  const testFrame = process.platform === 'win32' ? testFenceBegin(testCategory) : undefined;
  const testStart = process.platform === 'win32' ? process.hrtime.bigint() : undefined;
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
    if (testStart !== undefined) testVerificationTiming(testStart, 'fence');
    if (process.platform === 'win32') testFenceEnd(testFrame);
  }
}

/**
 * The verification boundary of a held file lock. Besides the fence, an open check bracket skips
 * nothing it observed before the lock: every check under the lock runs in full (its repeats under
 * the same lock may still be skipped), and the bracket's closing check repeats it after release.
 * Without an effect or failure under the lock the outer bracket then resumes as before it.
 * A Team write under the lock (TeamOwnerStore noteOriginalWrite) does not reset the bracket itself;
 * the bracket's closing check covers it.
 */
export function verificationLockFence<T>(run: () => T, testCategory: import('../../diagnostics/testSyncSpanRing.js').TestFenceCategory = 'z'): T {
  const open = bracket;
  if (open === undefined) return verificationFence(run, testCategory);
  const outerFresh = open.fresh;
  const outerResets = bracketResets;
  open.fresh = new Set();
  try {
    return verificationFence(run, testCategory);
  } finally {
    open.fresh = outerFresh;
    if (bracketResets !== outerResets) outerFresh.clear();
  }
}

/** Owners checked in the open check bracket, and those checked since its last effect or failure. */
let bracket: { all: Map<object, () => void>; fresh: Set<object> } | undefined;
/** Effects, failures and intervals that ended the skip of repeated bracketed checks. */
let bracketResets = 0;

/** Monotonic count of check bracket resets (tests pin which boundaries keep a bracket). */
export function checkBracketResets(): number {
  return bracketResets;
}

function resetBracket(): void {
  bracketResets++;
  bracket?.fresh.clear();
}

/**
 * One synchronous check bracket around a composite guard. Inside it the first bracketedCheck of an
 * owner, and the first after any effect or failure, runs in full; identical repeats are skipped.
 * When run returns, every owner seen runs once more in full (its closing check), so a change at
 * any point inside is still refused by this same call. A nested bracket joins the outer one.
 * Guard intervals reset it like effects; under a file lock see verificationLockFence.
 */
export function withCheckBracket<T>(run: () => T): T {
  if (bracket) return synchronous(run());
  const opened = { all: new Map<object, () => void>(), fresh: new Set<object>() };
  bracket = opened;
  let value: T;
  try {
    value = run();
  } finally {
    bracket = undefined;
  }
  synchronous(value);
  // Closing phase: each owner runs in full once; one nested in another's closing check runs then
  // (and is not repeated), so no owner closes on an observation from before the bracketed work.
  const closing = { all: new Map<object, () => void>(), fresh: new Set<object>() };
  bracket = closing;
  try {
    for (const [owner, check] of opened.all) bracketedCheck(owner, check);
  } finally {
    bracket = undefined;
  }
  return value;
}

/** After an await the skipped repeats would have no closing check, at any bracket level. */
function synchronous<T>(value: T): T {
  if (typeof (value as { then?: unknown } | null | undefined)?.then === 'function')
    throw new Error('A check bracket must run synchronously');
  return value;
}

/** A full check outside a bracket; inside one, see withCheckBracket. A refusal is never kept. */
export function bracketedCheck(owner: object, check: () => void): void {
  const open = bracket;
  if (open === undefined) return check();
  if (open.fresh.has(owner)) return;
  try {
    check();
  } catch (error) {
    // Nothing verified before a refusal is skipped after it, even if a caller catches it.
    resetBracket();
    throw error;
  }
  open.fresh.add(owner);
  open.all.set(owner, check);
}
