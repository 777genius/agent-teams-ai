/** TEST-only observations of original membership state. */
import assert from 'node:assert/strict';
import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';

type Row = Record<string, unknown>;
class RetiredMembershipObservation extends Error {}

/** Every successful read still requires one complete current regular-file observation. */
export async function readDesktopMembershipFile(path: string, maximum = 1024 * 1024): Promise<Row> {
  const before = await lstat(path);
  assert.ok(before.isFile() && !before.isSymbolicLink() && before.nlink === 1 && before.size <= maximum);
  assert.equal(await realpath(path), path);
  const same = (after: typeof before) => {
    assert.ok(after.isFile() && !after.isSymbolicLink());
    for (const key of ['dev', 'ino', 'size', 'mode', 'nlink', 'mtimeMs', 'ctimeMs'] as const)
      assert.equal(after[key], before[key], 'original file observation is current');
  };
  const file = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const descriptorCurrent = async () => {
      const after = await file.stat();
      if (after.isFile() && after.nlink === 0 && after.dev === before.dev && after.ino === before.ino &&
          after.size === before.size && after.mode === before.mode && after.mtimeMs === before.mtimeMs) {
        // An atomic publication retired this descriptor. Never use its bytes as current evidence.
        const next = await lstat(path);
        if (next.isFile() && !next.isSymbolicLink() && next.nlink === 1 && next.size <= maximum &&
            next.dev === before.dev && next.ino !== before.ino && await realpath(path) === path)
          throw new RetiredMembershipObservation('original file observation was retired during publication');
      }
      same(after);
    };
    await descriptorCurrent(); const bytes = Buffer.alloc(maximum + 1); let length = 0;
    while (length < bytes.length) {
      const result = await file.read(bytes, length, bytes.length - length, length);
      if (!result.bytesRead) break; length += result.bytesRead;
    }
    assert.equal(length, before.size); assert.ok(length <= maximum);
    await descriptorCurrent();
    const last = await lstat(path);
    if (last.dev !== before.dev || last.ino !== before.ino) await descriptorCurrent();
    same(last);
    const value: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, length)));
    assert.ok(value && typeof value === 'object' && !Array.isArray(value));
    return value as Row;
  } finally { await file.close(); }
}

/** Only a poll waiting on a publication may discard a retired observation. No mutation or retry here. */
export async function readDesktopMembershipPublication<T = Row>(read: () => Promise<T>): Promise<T | undefined> {
  try { return await read(); }
  catch (error) { if (error instanceof RetiredMembershipObservation) return undefined; throw error; }
}
