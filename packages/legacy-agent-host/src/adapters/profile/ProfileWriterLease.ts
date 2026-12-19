import { lstatSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { isAbsolute, join, resolve } from 'node:path';

import { canonicalRootResolution } from '../fs/recentRealpath.js';
import { passObservation } from '../fs/verificationPass.js';

const require = createRequire(import.meta.url);
const locks = require('agent-teams-controller/src/internal/fileLock.js') as {
  acquireFileLockSync(path: string, options: { acquireTimeoutMs: number }): () => void;
};

export class ProfileWriterUnavailable extends Error {
  constructor() {
    super('Profile writer unavailable');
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
    } catch {
      this.#authorityLost = true;
      throw new ProfileWriterUnavailable();
    }
  };

  readonly release = (): void => {
    try {
      this.#release();
    } catch {
      this.#authorityLost = true;
      throw new ProfileWriterUnavailable();
    }
  };

  static assertAcquired(lease: ProfileWriterLease, root: string): void {
    if (typeof lease !== 'object' || lease === null || !(#root in lease))
      throw new ProfileWriterUnavailable();
    // A caller's wrong root is not loss of the actual acquired original.
    if (lease.#root !== root || lease.#authorityLost) throw new ProfileWriterUnavailable();
    try {
      lease.#current();
    } catch {
      lease.#authorityLost = true;
      throw new ProfileWriterUnavailable();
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
    if (!isAbsolute(root) || resolve(root) !== root || realpathSync(root) !== root)
      throw new ProfileWriterUnavailable();
    const identity = lstatSync(root);
    if (!identity.isDirectory() || identity.isSymbolicLink()) throw new ProfileWriterUnavailable();
    // The accepted root's own native resolution: every fence resolves the path natively again and
    // compares it with this one, never with a spelling another resolver produced.
    const resolved = canonicalRootResolution(root);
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
        canonicalRootResolution(root) !== resolved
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
      } catch {
        // Changed/unknown storage identity cannot authorize touching its lock.
        throw new ProfileWriterUnavailable();
      }
    });
  } catch {
    throw new ProfileWriterUnavailable();
  }
}
