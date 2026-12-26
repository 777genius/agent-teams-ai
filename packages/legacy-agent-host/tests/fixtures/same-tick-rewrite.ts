import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';

/**
 * Model rewrites that land inside one filesystem timestamp tick: until the returned restore runs,
 * every bigint lstat/fstat of the file's current inode reports the timestamps it has now. Real
 * bytes, sizes and identities stay in use, so an in-place rewrite of equal length keeps the same
 * stat, exactly what a timestamp-only signature cannot tell apart.
 */
export function freezeFileTimes(path: string): () => void {
  const frozen = fs.lstatSync(path, { bigint: true });
  const saved = { lstatSync: fs.lstatSync, fstatSync: fs.fstatSync };
  const pin = <T>(stat: T): T => {
    const value = stat as unknown as fs.BigIntStats;
    if (typeof value?.ino !== 'bigint' || value.ino !== frozen.ino || value.dev !== frozen.dev)
      return stat;
    return Object.assign(Object.create(Object.getPrototypeOf(value) as object) as object, value, {
      mtimeMs: frozen.mtimeMs,
      ctimeMs: frozen.ctimeMs,
      mtimeNs: frozen.mtimeNs,
      ctimeNs: frozen.ctimeNs,
    }) as T;
  };
  Object.assign(fs, {
    lstatSync: ((...args: Parameters<typeof fs.lstatSync>) =>
      pin(saved.lstatSync(...args))) as typeof fs.lstatSync,
    fstatSync: ((...args: Parameters<typeof fs.fstatSync>) =>
      pin(saved.fstatSync(...args))) as typeof fs.fstatSync,
  });
  syncBuiltinESMExports();
  return () => {
    Object.assign(fs, saved);
    syncBuiltinESMExports();
  };
}

/** Replace a file's bytes in place (same inode) with content of exactly the same length. */
export function rewriteInPlace(path: string, bytes: string): void {
  if (Buffer.byteLength(bytes) !== fs.lstatSync(path).size)
    throw new Error('TEST rewrite must keep the original length');
  fs.writeFileSync(path, bytes);
}
