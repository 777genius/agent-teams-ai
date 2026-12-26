import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import type { BigIntStats } from 'node:fs';

/**
 * Every stat field a full read checks or that a write changes: the file, its mode and link count
 * (a same-tick chmod or link may leave the timestamps unchanged), its size and its timestamps.
 */
export function fileIdentity(stat: BigIntStats): string {
  return `${stat.dev}:${stat.ino}:${stat.mode}:${stat.nlink}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
}

function sameFile(expected: BigIntStats, actual: BigIntStats): boolean {
  return actual.isFile() && fileIdentity(actual) === fileIdentity(expected);
}

// A path swapped for a FIFO must not block the open before fstat can reject it (POSIX only).
const readFlags =
  constants.O_RDONLY |
  (constants.O_NOFOLLOW ?? 0) |
  (process.platform === 'win32' ? 0 : constants.O_NONBLOCK);

/**
 * The exact bytes of the regular file that `before` (a bigint lstat of `path`) describes, or
 * undefined when the opened file is not that file, it changed while being read, it exceeds
 * `maximumBytes` or anything fails. Read-only, follows no symlink, never blocks on a FIFO and
 * never throws.
 */
export function readUnchangedFileBytes(
  path: string,
  before: BigIntStats,
  maximumBytes: number
): Buffer | undefined {
  if (!before.isFile() || before.isSymbolicLink() || before.size > BigInt(maximumBytes))
    return undefined;
  let fd: number | undefined;
  let bytes: Buffer | undefined;
  try {
    fd = openSync(path, readFlags);
    if (sameFile(before, fstatSync(fd, { bigint: true }))) {
      const buffer = Buffer.alloc(Number(before.size) + 1);
      let length = 0,
        count = 0;
      do {
        count = readSync(fd, buffer, length, buffer.length - length, null);
        length += count;
      } while (count && length < buffer.length);
      if (BigInt(length) === before.size && sameFile(before, fstatSync(fd, { bigint: true })))
        bytes = buffer.subarray(0, length);
    }
  } catch {
    bytes = undefined;
  }
  if (fd !== undefined)
    try {
      closeSync(fd);
    } catch {
      return undefined;
    }
  return bytes;
}
