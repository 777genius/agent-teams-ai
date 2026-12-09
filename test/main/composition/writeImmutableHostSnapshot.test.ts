import { existsSync, linkSync, mkdtempSync, openSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { captureProfileOriginal } from '@agent-teams/legacy-agent-host/owned-process/captured-profile';
import { writeImmutableHostSnapshot } from '@main/composition/writeImmutableHostSnapshot';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  return { ...actual, openSync: vi.fn(actual.openSync) };
});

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

it('reuses an existing validated snapshot without opening another temporary file', () => {
  const bytes = '{"config":"original"}';
  const original = writeImmutableHostSnapshot(root, 'profile', bytes);
  vi.mocked(openSync).mockClear();

  expect(writeImmutableHostSnapshot(root, 'profile', bytes)).toEqual(original);
  expect(openSync).not.toHaveBeenCalledWith(expect.any(String), 'wx', 0o600);
});

it('holds a replaced original instead of overwriting it with expected bytes', () => {
  const original = writeImmutableHostSnapshot(root, 'profile', '{"config":"original"}');
  writeFileSync(original.path, 'TEST-replaced');
  expect(() => writeImmutableHostSnapshot(root, 'profile', '{"config":"original"}'))
    .toThrow('original Host snapshot');
  expect(readFileSync(original.path, 'utf8')).toBe('TEST-replaced');
});

it('recovers a fully published snapshot left with its temporary hard link after a crash', () => {
  const original = writeImmutableHostSnapshot(root, 'profile', '{"config":"original"}');
  const temporary = join(root, 'snapshots', `.profile-${original.sha256}-abandoned.tmp`);
  linkSync(original.path, temporary);

  expect(statSync(original.path).nlink).toBe(2);
  expect(writeImmutableHostSnapshot(root, 'profile', '{"config":"original"}')).toEqual(original);
  expect(existsSync(temporary)).toBe(false);
  expect(statSync(original.path).nlink).toBe(1);
});

it('compares snapshot bytes exactly instead of accepting different invalid UTF-8 bytes', () => {
  const expected = '\uFFFD';
  const original = writeImmutableHostSnapshot(root, 'profile', expected);
  writeFileSync(original.path, Buffer.from([0x80]));

  expect(() => writeImmutableHostSnapshot(root, 'profile', expected))
    .toThrow('original Host snapshot');
});
it('allows the captured-profile reader to reopen a valid profile above 256 KiB', () => {
  const payload = { configuration: 'x'.repeat(300 * 1024) };
  const bytes = JSON.stringify(payload);
  const snapshot = writeImmutableHostSnapshot(root, 'profile', bytes);
  const original = captureProfileOriginal({
    path: snapshot.path,
    sha256: snapshot.sha256,
    role: 'host-profile',
  });
  expect(original.value).toEqual(payload);
});

it('accepts multi-account captured profiles above 256 KiB', () => {
  const bytes = 'x'.repeat(1024 * 1024);
  const snapshot = writeImmutableHostSnapshot(root, 'profile', bytes);
  expect(readFileSync(snapshot.path, 'utf8')).toBe(bytes);
});

it('rejects snapshots over the captured profile limit before publishing a file', () => {
  const oversized = 'x'.repeat(64 * 1024 * 1024 + 1);
  expect(() => writeImmutableHostSnapshot(root, 'profile', oversized)).toThrow(
    'captured profile limit'
  );
  expect(existsSync(join(root, 'snapshots'))).toBe(false);
});

