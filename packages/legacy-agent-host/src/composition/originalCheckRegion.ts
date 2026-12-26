import {
  noteVerificationFailure,
  verificationEffects,
  verificationEpoch,
  verificationFrame,
  verificationFrameDepth,
} from '../adapters/fs/verificationPass.js';
import { TeamLaunchError } from '../team-launch/contracts.js';
import { withPhysicalChecks } from '../adapters/fs/ownerBoundaryCheck.js';
import { displayVerdict, inDisplayRead } from './displayReadCache.js';

/**
 * originalCheckRegion.ts scopes the original capture check of a retained launch inside one
 * reviewed synchronous check that loads that launch record several times (see the allow-list
 * test). There are three:
 * - each Team fence of a retained original launch (TeamLaunchComposition.ts): its body loads the
 *   record before, inside and after its callback; every check before or after that fence, the
 *   closing original guards included, stays physical. A callback there may write the launch
 *   record: that is safe only because every Team store write moves the epoch
 *   (TeamOwnerStore.write -> noteOriginalWrite), so the next load checks physically;
 * - the release proof: its custody-only read validates the actual launch record inside its own
 *   Team fence and runs a fresh closing original guard after that fence;
 * - one OpenCode preparation step (assertPreparationCurrent in prepareRuntimeOpenCodeMember.ts):
 *   its readiness, attempt and activity reads each open a Team fence whose body loads the record
 *   before, inside and after its read. The same check run for a non-OpenCode member, or by the
 *   retained Windows launcher preparation (prepareRetainedHostLauncher.ts), runs in a physical
 *   scope instead.
 * Inside a region opened around exactly such a check, the capture check (the verdict) runs
 * physically once per Team fence body and only its success is shared by the remaining guard calls
 * inside that same body. Nothing else is shared:
 * - the verdict lives in its region only: leaving the region (return or throw) drops it, so every
 *   later check, including each closing check before an irreversible capture step, checks the
 *   captures physically;
 * - it is bound to the outermost Team fence body opened inside the region that computed it
 *   (withVerificationFrame), so a call before, between or after such fences, including a closing
 *   original guard and later Runtime reads, checks physically even while the caller still holds
 *   the Team lock;
 * - it is keyed on verificationEpoch, which moves on every in-process effect (authority, Runtime
 *   session and opaque-check barriers), bracket interval, failure and lock boundary, so it never
 *   covers a write and never outlives the lock hold it was computed under;
 * - a verdict during whose computation an effect happened is not published; a refusal or failure
 *   is never published and moves the epoch;
 * - a guard call that reenters the computation of its own verdict checks physically and publishes
 *   nothing;
 * - the per-call part of a guard (the writer lease) runs on every call;
 * - no region starts inside a display read, and inside one nothing is shared or published;
 * - a nested region has its own storage; leaving it restores the outer region;
 * - inside a physical scope (withPhysicalOriginalChecks) no region opens or serves and every guard
 *   call checks physically. The synchronous claim declares one: the opening of a prepared member,
 *   its closing check before claim and the synchronous start of its allocation. A scope never
 *   outlives an await; once claimed, a later preparation step holds instead, because the Runtime
 *   check of a claimed pending refuses (RuntimeOpenPreparation.check).
 * As with passGuard, a change made by another process between two guard calls of one Team fence
 * body is seen by the next physical check.
 * Neither a region verdict nor a scope outlives an await here. The one documented exception that
 * keeps a verdict across awaits is Main's read-only Windows proof preparation pass (launcher source
 * or source publication), which has no effects and ends with its own physical closing check
 * (src/features/agent-backend/main/infrastructure/capturedOriginalRegionCheck.ts).
 */
interface Region {
  readonly outer: Region | undefined;
  /** Team fence bodies already running when the region opened; its verdicts live in the next. */
  readonly depth: number;
  /** Owner -> its successful physical verdict: the fence body and the epoch right after it. */
  readonly verdicts: Map<object, { readonly frame: object; readonly epoch: number }>;
}

let current: Region | undefined;
/** Physical scopes running on the current synchronous call. */
let physical = 0;
/** Owners whose verdict is still being computed: a reentrant call is never served or published. */
const computing = new Set<object>();

function synchronous(value: unknown): void {
  if (
    ((typeof value === 'object' && value !== null) || typeof value === 'function') &&
    typeof (value as { then?: unknown }).then === 'function'
  ) {
    void Promise.resolve(value).catch(() => undefined);
    throw new TeamLaunchError('hold', 'original-check-incomplete');
  }
}

/**
 * Open the region for one reviewed synchronous check of a retained launch. Only the checks in the
 * allow-list test declare it; inside a display read or a physical scope `run` executes without one.
 */
export function withOriginalCheckRegion<T>(run: () => T): T {
  const region: Region | undefined =
    physical > 0 || inDisplayRead()
      ? undefined
      : { outer: current, depth: verificationFrameDepth(), verdicts: new Map() };
  if (region) current = region;
  try {
    const result = run();
    synchronous(result);
    return result;
  } catch (error) {
    noteVerificationFailure();
    throw error;
  } finally {
    if (region) current = region.outer;
  }
}

/**
 * Run a closing check with every retained capture check physical, whatever it calls: an open region
 * is hidden, no region opens inside it and no display verdict serves it. Only the synchronous part
 * of `run` is covered; code after its first await runs unscoped.
 */
export function withPhysicalOriginalChecks<T>(run: () => T): T {
  const outer = current;
  current = undefined;
  physical++;
  try {
    return withPhysicalChecks(run);
  } finally {
    physical--;
    current = outer;
  }
}

/** Check this owner's originals without allowing a nested call to publish a partial result. */
function checkOriginals(owner: object, verdict: () => void): void {
  computing.add(owner);
  try {
    synchronous(verdict());
  } finally {
    computing.delete(owner);
  }
}

/**
 * A retained launch's original guard: `always` runs on every call, `verdict` runs physically unless
 * its owner's successful verdict is current in the open region and in the same Team fence body.
 */
export function originalCheckGuard(owner: object, always: () => void, verdict: () => void): void {
  const region = current;
  try {
    synchronous(always());
    if (computing.has(owner)) {
      synchronous(verdict());
      return;
    }
    if (physical === 0 && inDisplayRead()) {
      // Validate the physical result inside the cache computation. An unfinished capture must
      // refuse this read and leave the next caller free to check the originals again.
      displayVerdict(owner, 'launch-originals', () => checkOriginals(owner, verdict));
      return;
    }
    const frame = region && verificationFrame(region.depth);
    if (!region || !frame) {
      synchronous(verdict());
      return;
    }
    const shared = region.verdicts.get(owner);
    if (shared?.frame === frame && shared.epoch === verificationEpoch()) return;
    region.verdicts.delete(owner);
    const effects = verificationEffects();
    checkOriginals(owner, verdict);
    if (current === region && !inDisplayRead() && verificationEffects() === effects)
      region.verdicts.set(owner, { frame, epoch: verificationEpoch() });
  } catch (error) {
    region?.verdicts.delete(owner);
    noteVerificationFailure();
    throw error;
  }
}
