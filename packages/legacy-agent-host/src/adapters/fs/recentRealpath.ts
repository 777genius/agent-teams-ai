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

/**
 * One native resolution of an accepted store root, on every platform. A fence compares a fresh
 * result only with the result this same resolver gave when the root was accepted (after the
 * JavaScript `realpathSync(root) === root` proof), never with the accepted spelling: on Windows
 * the native spelling may differ from it (short names, case, extended prefix) for the same root.
 * Any ancestor alias still moves the resolved path and is refused; nothing is cached.
 */
export function canonicalRootResolution(root: string): string {
  return realpathSync.native(root);
}
