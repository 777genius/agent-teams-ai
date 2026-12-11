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
