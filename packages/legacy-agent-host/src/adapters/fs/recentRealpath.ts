import { realpathSync } from 'node:fs';

/**
 * Canonical-path proof for store roots that are checked on every fence. `realpathSync` walks and
 * `lstat`s every path component, so a burst of fences inside one request repeats that walk
 * thousands of times. The resolved path is reused for a very short window; each caller still
 * performs its own `lstat` and device/inode comparison on every check, so replacing the directory
 * itself is still detected immediately and only an ancestor swap that keeps the same final inode
 * can go unnoticed for at most this window.
 */
const FRESH_MS = 250;
const MAX_ENTRIES = 1024;

const resolved = new Map<string, { value: string; at: number }>();

export function recentRealpathSync(path: string): string {
  const now = performance.now();
  const hit = resolved.get(path);
  if (hit !== undefined && now - hit.at >= 0 && now - hit.at < FRESH_MS) return hit.value;
  const value = realpathSync(path);
  if (resolved.size >= MAX_ENTRIES) resolved.clear();
  resolved.set(path, { value, at: now });
  return value;
}
