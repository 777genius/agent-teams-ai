import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import type { BigIntStats } from 'node:fs';

function sameFile(expected: BigIntStats, actual: BigIntStats): boolean {
  return (
    actual.isFile() &&
    actual.dev === expected.dev &&
    actual.ino === expected.ino &&
    actual.size === expected.size &&
    actual.mtimeNs === expected.mtimeNs &&
    actual.ctimeNs === expected.ctimeNs
  );
}

/**
 * The exact bytes of the regular file that `before` (a bigint lstat of `path`) describes, or
 * undefined when the opened file is not that file, it changed while being read, it exceeds
 * `maximumBytes` or anything fails. Read-only, follows no symlink and never throws.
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
    fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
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
