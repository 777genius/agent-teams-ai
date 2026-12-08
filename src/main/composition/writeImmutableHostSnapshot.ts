import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync,
  fsyncSync,
  fstatSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readSync,
  realpathSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

const MAX_CAPTURED_SNAPSHOT_BYTES = 256 * 1024;

function syncDirectory(directory: string): void {
  if (process.platform === 'win32') return;
  const descriptor = openSync(directory, 'r');
  try {
    fsyncSync(descriptor);
  } finally {
    closeSync(descriptor);
  }
}

function existingSnapshotMatches(path: string, bytes: string): boolean {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return false;
  if (
    !stat.isFile() ||
    stat.isSymbolicLink() ||
    stat.size > MAX_CAPTURED_SNAPSHOT_BYTES ||
    (process.platform !== 'win32' && (stat.mode & 0o077) !== 0)
  )
    throw new Error('The original Host snapshot is unavailable');
  const descriptor = openSync(path, 'r');
  try {
    const opened = fstatSync(descriptor);
    if (
      !opened.isFile() ||
      opened.size > MAX_CAPTURED_SNAPSHOT_BYTES ||
      opened.dev !== stat.dev ||
      opened.ino !== stat.ino
    )
      throw new Error('The original Host snapshot is unavailable');
    const buffer = Buffer.allocUnsafe(MAX_CAPTURED_SNAPSHOT_BYTES + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const count = readSync(descriptor, buffer, offset, buffer.length - offset, offset);
      if (count === 0) break;
      offset += count;
    }
    if (
      offset > MAX_CAPTURED_SNAPSHOT_BYTES ||
      buffer.subarray(0, offset).toString('utf8') !== bytes
    )
      throw new Error('The original Host snapshot is unavailable');
    return true;
  } finally {
    closeSync(descriptor);
  }
}

/** Captured Host originals are immutable, including across app restarts and settings updates. */
export function writeImmutableHostSnapshot(
  root: string,
  kind: 'profile' | 'descriptor',
  bytes: string
): { path: string; sha256: string } {
  if (Buffer.byteLength(bytes, 'utf8') > MAX_CAPTURED_SNAPSHOT_BYTES)
    throw new Error('The original Host snapshot exceeds the captured profile limit');
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const directory = join(root, 'snapshots');
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const canonicalDirectory = realpathSync(directory);
  const path = join(canonicalDirectory, `${kind}-${sha256}.json`);
  if (existingSnapshotMatches(path, bytes)) return { path, sha256 };
  const temporary = join(canonicalDirectory, `.${kind}-${sha256}-${randomUUID()}.tmp`);
  let descriptor: number | undefined;
  let created = false;
  try {
    descriptor = openSync(temporary, 'wx', 0o600);
    writeFileSync(descriptor, bytes, 'utf8');
    fsyncSync(descriptor);
    closeSync(descriptor);
    descriptor = undefined;
    try {
      // A hard link publishes the fully synced file atomically and fails rather than replacing.
      linkSync(temporary, path);
      created = true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
    if (!existingSnapshotMatches(path, bytes))
      throw new Error('The original Host snapshot is unavailable');
    if (created) syncDirectory(canonicalDirectory);
    return { path, sha256 };
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
    try {
      unlinkSync(temporary);
      if (created) syncDirectory(canonicalDirectory);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
}
