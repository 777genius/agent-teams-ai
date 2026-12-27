import { originalWriteEpoch } from './verificationPass.js';

/**
 * Owner checks at boundaries (docs/plans/provider-migration/simple-owner-checks-plan.md).
 *
 * An operation checks its originals physically at its entry and in a closing check right before an
 * irreversible effect (spawn or claim, publication, delete, credential write, the Host answer).
 * Nested preparation ports between those boundaries compare only in-process state.
 *
 * - `withPhysicalChecks` marks an entry or closing check: every boundary check inside it runs its
 *   physical check, whatever an earlier call verified.
 * - A boundary check runs physically on its first call, inside `withPhysicalChecks`, after an
 *   in-process authority write (`originalWriteEpoch`, also one made during the check) and after a
 *   refusal. Every other call runs only its in-memory part. Its physical run is itself a physical
 *   scope, so nothing it calls reuses an earlier verdict.
 * - A refusal is never remembered: the next call checks physically again.
 * - One instance belongs to one operation closure. When the operation ends (`end`), every later
 *   call, for example from the Runtime that keeps a prepared member's guards, checks physically.
 */
let forced = 0;
let physicalRuns = 0;
const refusal = new Error('owner-boundary-refused');

/** Run an entry or closing check: every boundary check inside checks physically. */
export function withPhysicalChecks<T>(run: () => T): T {
  forced++;
  try {
    return run();
  } finally {
    forced--;
  }
}

/** Number of physical boundary-check runs in this process (diagnostics and tests only). */
export function physicalCheckCount(): number {
  return physicalRuns;
}

export interface BoundaryCheck {
  (): void;
  /** The operation is over: from now on every call checks physically. */
  end(): void;
}

export function boundaryCheck(physical: () => void, inMemory?: () => void): BoundaryCheck {
  let verified: number | undefined,
    ended = false;
  const check = () => {
    if (!ended && forced === 0 && verified !== undefined && verified === originalWriteEpoch()) {
      try {
        inMemory?.();
      } catch (error) {
        verified = undefined;
        throw error;
      }
      return;
    }
    verified = undefined;
    physicalRuns++;
    const epoch = originalWriteEpoch();
    withPhysicalChecks(physical);
    // A verdict during which this process wrote an original is not kept.
    if (originalWriteEpoch() === epoch) verified = epoch;
  };
  return Object.assign(check, {
    end() {
      ended = true;
    },
  });
}

/** The boolean form: `false` and a throw both refuse and leave the next call physical. */
export interface BoundaryCurrent {
  (): boolean;
  end(): void;
}

export function boundaryCurrent(
  physical: () => boolean,
  inMemory?: () => boolean
): BoundaryCurrent {
  const refused = (): never => {
    throw refusal;
  };
  const check = boundaryCheck(
    () => {
      if (physical() !== true) refused();
    },
    inMemory &&
      (() => {
        if (inMemory() !== true) refused();
      })
  );
  const current = () => {
    try {
      check();
      return true;
    } catch {
      return false;
    }
  };
  return Object.assign(current, { end: () => check.end() });
}
