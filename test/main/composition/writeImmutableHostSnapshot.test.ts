import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { writeImmutableHostSnapshot } from '@main/composition/writeImmutableHostSnapshot';
import { afterEach, beforeEach, expect, it } from 'vitest';

let root: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'TEST-host-snapshots-')); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

it('preserves the same original on restart and retains old profile/descriptor bytes after an update', () => {
  const oldProfile = writeImmutableHostSnapshot(root, 'profile', '{"config":"original"}');
  const oldDescriptor = writeImmutableHostSnapshot(root, 'descriptor', JSON.stringify(oldProfile));
  const original = statSync(oldProfile.path, { bigint: true });
  expect(writeImmutableHostSnapshot(root, 'profile', '{"config":"original"}')).toEqual(oldProfile);
  expect(statSync(oldProfile.path, { bigint: true })).toMatchObject({
    ino: original.ino, mtimeNs: original.mtimeNs,
  });
  const updated = writeImmutableHostSnapshot(root, 'profile', '{"config":"updated"}');
  const descriptor = writeImmutableHostSnapshot(root, 'descriptor', JSON.stringify(updated));
  expect(updated.path).not.toBe(oldProfile.path);
  expect(descriptor.path).not.toBe(oldDescriptor.path);
  expect(readFileSync(oldProfile.path, 'utf8')).toBe('{"config":"original"}');
  expect(JSON.parse(readFileSync(oldDescriptor.path, 'utf8'))).toEqual(oldProfile);
});

it('holds a replaced original instead of overwriting it with expected bytes', () => {
  const original = writeImmutableHostSnapshot(root, 'profile', '{"config":"original"}');
  writeFileSync(original.path, 'TEST-replaced');
  expect(() => writeImmutableHostSnapshot(root, 'profile', '{"config":"original"}'))
    .toThrow('original Host snapshot');
  expect(readFileSync(original.path, 'utf8')).toBe('TEST-replaced');
});
it('rejects snapshots over the captured profile limit before publishing a file', () => {
  const oversized = 'x'.repeat(256 * 1024 + 1);
  expect(() => writeImmutableHostSnapshot(root, 'profile', oversized)).toThrow(
    'captured profile limit'
  );
  expect(existsSync(join(root, 'snapshots'))).toBe(false);
});

