import { realpathSync } from 'node:fs';

/**
 * Resolve every store-root fence against the current filesystem. A prior canonical path cannot
 * establish current authority, even when the caller's directory device/inode is unchanged.
 */
export function recentRealpathSync(path: string): string {
  return realpathSync(path);
}
