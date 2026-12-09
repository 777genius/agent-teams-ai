import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync,
  fsyncSync,
  fstatSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  realpathSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';

const MAX_CAPTURED_SNAPSHOT_BYTES = 64 * 1024 * 1024;

function syncDirectory(directory: string): void {
  if (process.platform === 'win32') return;
  const descriptor = openSync(directory, 'r');
  try {
    fsyncSync(descriptor);
  } finally {
    closeSync(descriptor);
  }
}

function removeAbandonedTemporaryLinks(path: string, stat: ReturnType<typeof lstatSync>): void {
  if (!stat) return;
  const prefix = `.${basename(path, '.json')}-`;
  for (const entry of readdirSync(dirname(path))) {
    if (!entry.startsWith(prefix) || !entry.endsWith('.tmp')) continue;
    const temporary = join(dirname(path), entry);
    const candidate = lstatSync(temporary, { throwIfNoEntry: false });
    if (!candidate?.isFile() || candidate.dev !== stat.dev || candidate.ino !== stat.ino) continue;
    try {
      unlinkSync(temporary);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
}

function existingSnapshotMatches(path: string, bytes: string): boolean {
  let stat = lstatSync(path, { throwIfNoEntry: false });
  // A crash after linkSync can leave the final file and its private temporary name
  // pointing at the same fully-synced inode. Remove only that matching temp link.
  if (stat && stat.nlink > 1) {
    removeAbandonedTemporaryLinks(path, stat);
    stat = lstatSync(path, { throwIfNoEntry: false });
  }
  if (!stat) return false;
  if (
    !stat.isFile() ||
    stat.isSymbolicLink() ||
    stat.nlink !== 1 ||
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
      opened.size !== stat.size ||
      opened.dev !== stat.dev ||
      opened.ino !== stat.ino ||
      opened.nlink !== 1
    )
      throw new Error('The original Host snapshot is unavailable');
    const expected = Buffer.from(bytes, 'utf8');
    const buffer = Buffer.allocUnsafe(opened.size + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const count = readSync(descriptor, buffer, offset, buffer.length - offset, offset);
      if (count === 0) break;
      offset += count;
    }
    if (
      offset !== expected.length ||
      !buffer.subarray(0, offset).equals(expected)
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
  let temporaryPresent = true;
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
    // Remove this publisher's second link before any reader captures the final inode.
    try {
      unlinkSync(temporary);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    temporaryPresent = false;
    if (created) syncDirectory(canonicalDirectory);
    if (!existingSnapshotMatches(path, bytes))
      throw new Error('The original Host snapshot is unavailable');
    return { path, sha256 };
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
    if (temporaryPresent) {
      try {
        unlinkSync(temporary);
        if (created) syncDirectory(canonicalDirectory);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    }
  }
}
