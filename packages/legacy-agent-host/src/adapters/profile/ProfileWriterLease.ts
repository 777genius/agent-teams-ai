import { lstatSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { isAbsolute, join, resolve } from 'node:path';

import {
  acceptRootResolution,
  nativeResolutionCode,
  rootResolutionCurrent,
} from '../fs/recentRealpath.js';
import { passObservation } from '../fs/verificationPass.js';

const require = createRequire(import.meta.url);
const locks = require('agent-teams-controller/src/internal/fileLock.js') as {
  acquireFileLockSync(path: string, options: { acquireTimeoutMs: number }): () => void;
};

export class ProfileWriterUnavailable extends Error {
  /** The errno code of a refused native root resolution, when that is the cause. */
  readonly nativeCode: string | undefined;

  constructor(cause?: unknown) {
    const code = nativeResolutionCode(cause);
    super(code ? `Profile writer unavailable: native realpath ${code}` : 'Profile writer unavailable');
    this.nativeCode = code;
  }
}

export interface ProfileWriterLease {
  /**
   * Recheck before admitting work if the trusted store's identity may have changed. Bound to its
   * lease: the exact function may be handed out as the writer check.
   */
  assertCurrent: () => void;
  release(): void;
}

const acquiredLeaseToken = Symbol('acquired-profile-writer-lease');
/** The exact `assertCurrent` functions of actually acquired leases. */
const acquiredChecks = new WeakSet<object>();

/**
 * True only for the `assertCurrent` function of an actually acquired lease: it runs nothing but this
 * module's code over that lease's private state, so a caller may treat it as a Host-owned check.
 */
export function isAcquiredProfileWriterCheck(value: unknown): boolean {
  return typeof value === 'function' && acquiredChecks.has(value);
}

/** The same acquired lock, with runtime provenance for new source installation. */
class AcquiredProfileWriterLease implements ProfileWriterLease {
  readonly #root: string;
  readonly #current: () => void;
  readonly #release: () => void;
  #authorityLost = false;

  constructor(token: symbol, root: string, current: () => void, release: () => void) {
    if (token !== acquiredLeaseToken) throw new ProfileWriterUnavailable();
    this.#root = root;
    this.#current = current;
    this.#release = release;
    acquiredChecks.add(this.assertCurrent);
  }

  readonly assertCurrent = (): void => {
    try {
      this.#current();
    } catch (error) {
      this.#authorityLost = true;
      throw new ProfileWriterUnavailable(error);
    }
  };

  readonly release = (): void => {
    try {
      this.#release();
    } catch (error) {
      this.#authorityLost = true;
      throw new ProfileWriterUnavailable(error);
    }
  };

  static assertAcquired(lease: ProfileWriterLease, root: string): void {
    if (typeof lease !== 'object' || lease === null || !(#root in lease))
      throw new ProfileWriterUnavailable();
    // A caller's wrong root is not loss of the actual acquired original.
    if (lease.#root !== root || lease.#authorityLost) throw new ProfileWriterUnavailable();
    try {
      lease.#current();
    } catch (error) {
      lease.#authorityLost = true;
      throw new ProfileWriterUnavailable(error);
    }
  }
}

const assertActualAcquiredLease = AcquiredProfileWriterLease.assertAcquired;

/** Structural callbacks and copied objects cannot establish acquired writer authority. */
export function assertAcquiredProfileWriterLease(lease: ProfileWriterLease, root: string): void {
  assertActualAcquiredLease(lease, root);
}

/**
 * One writer per canonical store root. Uses the controller's existing PID/token
 * publication/recovery protocol; age alone never permits taking a live lock.
 * This establishes store ownership, not custody of any native provider process.
 */
export function acquireProfileWriterLease(root: string): ProfileWriterLease {
  try {
    if (!isAbsolute(root) || resolve(root) !== root) throw new ProfileWriterUnavailable();
    // Windows: the native reference brackets the JS proof and the lstat (recentRealpath.ts).
    const { reference, proof: identity } = acceptRootResolution(root, () => {
      if (realpathSync(root) !== root) throw new ProfileWriterUnavailable();
      const stat = lstatSync(root);
      if (!stat.isDirectory() || stat.isSymbolicLink()) throw new ProfileWriterUnavailable();
      return stat;
    });
    const unlock = locks.acquireFileLockSync(join(root, '.legacy-agent-host-writer'), {
      acquireTimeoutMs: 0,
    });
    let released = false;
    const observation = {};
    const observe = (): true => {
      const current = lstatSync(root);
      if (
        !current.isDirectory() ||
        current.isSymbolicLink() ||
        current.dev !== identity.dev ||
        current.ino !== identity.ino ||
        !rootResolutionCurrent(root, reference)
      )
        throw new ProfileWriterUnavailable();
      return true;
    };
    const assertCurrent = (): void => {
      if (released) throw new ProfileWriterUnavailable();
      // One store-root identity observation per verification pass; fresh in every other context.
      passObservation(observation, 'root', observe);
    };
    return new AcquiredProfileWriterLease(acquiredLeaseToken, root, assertCurrent, () => {
      if (released) return;
      try {
        // Releasing the lock is an effect: always observe the root freshly first.
        observe();
        unlock();
        released = true;
      } catch (error) {
        // Changed/unknown storage identity cannot authorize touching its lock.
        throw new ProfileWriterUnavailable(error);
      }
    });
  } catch (error) {
    throw new ProfileWriterUnavailable(error);
  }
}
