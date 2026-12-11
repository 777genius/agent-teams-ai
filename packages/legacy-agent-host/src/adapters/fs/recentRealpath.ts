import { realpathSync } from 'node:fs';

/**
 * Resolve every store-root fence against the current filesystem. A prior canonical path cannot
 * establish current authority, even when the caller's directory device/inode is unchanged.
 * The native resolver is a single libc call instead of a per-component walk in JavaScript, so every
 * fence stays exact without the CPU cost that saturated the Host under live roster load.
 */
export function recentRealpathSync(path: string): string {
  return realpathSync.native(path);
}
