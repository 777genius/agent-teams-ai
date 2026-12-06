import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Captured Host originals are immutable, including across app restarts and settings updates. */
export function writeImmutableHostSnapshot(
  root: string,
  kind: 'profile' | 'descriptor',
  bytes: string
): { path: string; sha256: string } {
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const directory = join(root, 'snapshots');
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const path = join(realpathSync(directory), `${kind}-${sha256}.json`);
  try {
    writeFileSync(path, bytes, { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink() || readFileSync(path, 'utf8') !== bytes)
    throw new Error('The original Host snapshot is unavailable');
  return { path, sha256 };
}
