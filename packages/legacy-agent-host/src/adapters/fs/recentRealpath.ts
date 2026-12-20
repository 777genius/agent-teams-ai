import { realpathSync } from 'node:fs';

/**
 * Resolve every store-root fence against the current filesystem. A prior canonical path cannot
 * establish current authority, even when the caller's directory device/inode is unchanged.
 * Windows retains the canonical path accepted by the existing acquisition and store constructors.
 * Other platforms use the native resolver to avoid the per-component JavaScript walk.
 */
export function recentRealpathSync(path: string): string {
  return process.platform === 'win32' ? realpathSync(path) : realpathSync.native(path);
}

const nativeCode = /^E[A-Z0-9_]{1,31}$/u;

/** A refused native root resolution. Only its errno code leaves it: never a path or message. */
export class NativeRootResolutionError extends Error {
  readonly nativeCode: string;

  constructor(code: unknown) {
    const exact = typeof code === 'string' && nativeCode.test(code) ? code : 'unknown';
    super(`native realpath refused: ${exact}`);
    this.nativeCode = exact;
  }
}

/** The native errno code a root refusal carries, for the message of the store's own refusal. */
export function nativeResolutionCode(error: unknown): string | undefined {
  const code = (error as { nativeCode?: unknown } | null | undefined)?.nativeCode;
  return typeof code === 'string' && (code === 'unknown' || nativeCode.test(code)) ? code : undefined;
}

function nativeResolution(root: string): string {
  try {
    return realpathSync.native(root);
  } catch (error) {
    // Fail closed on every native refusal (RAM disks and network filesystems may answer
    // EISDIR/EINVAL); no other resolver replaces it.
    throw new NativeRootResolutionError((error as NodeJS.ErrnoException | null)?.code);
  }
}

/**
 * Accept a store root whose JavaScript proof (`realpathSync(root) === root`, lstat) runs in
 * `prove`. On Windows the native resolution may spell that same root differently (short names,
 * case, extended prefix), so it becomes the root's reference: it is taken before the proof and
 * taken again after it, and any difference refuses, so an ancestor replaced between the checks is
 * never adopted. Other platforms keep the absolute rule (`native(root) === root`) and no reference.
 */
export function acceptRootResolution<T>(
  root: string,
  prove: () => T
): { reference: string | undefined; proof: T } {
  if (process.platform !== 'win32') return { reference: undefined, proof: prove() };
  const reference = nativeResolution(root);
  const proof = prove();
  if (nativeResolution(root) !== reference) throw new Error('root resolution changed');
  return { reference, proof };
}

/**
 * A fresh native resolution of an accepted root, never cached: equal to its Windows reference, or
 * on other platforms (no reference) equal to the root itself. Any ancestor alias moves it.
 */
export function rootResolutionCurrent(
  root: string,
  reference: string | undefined,
  same: (left: string, right: string) => boolean = (left, right) => left === right
): boolean {
  return rootResolutionMatches(nativeResolution(root), root, reference, same);
}

/** A fresh native resolution of an accepted root (never cached), for rootResolutionMatches. */
export function currentRootResolution(root: string): string {
  return nativeResolution(root);
}

/** The rootResolutionCurrent comparison of one fresh resolution `current` of `root`. */
export function rootResolutionMatches(
  current: string,
  root: string,
  reference: string | undefined,
  same: (left: string, right: string) => boolean = (left, right) => left === right
): boolean {
  return reference === undefined ? same(current, root) : current === reference;
}
