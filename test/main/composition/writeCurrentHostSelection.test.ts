import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { writeCurrentHostSelection } from '@main/composition/loadPreviousHostSelection';
import { afterEach, beforeEach, expect, it } from 'vitest';

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'TEST-host-selection-'));
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const selection = (revision: string) => ({
  path: join(root, `TEST-descriptor-${revision}.json`),
  sha256: revision.repeat(64),
});

it('publishes and rotates the exact selection through a flushed file', () => {
  const pointer = join(root, 'current-selection.json');
  for (const descriptor of [selection('a'), selection('b')]) {
    writeCurrentHostSelection(root, descriptor);
    expect(JSON.parse(readFileSync(pointer, 'utf8'))).toEqual({ version: 1, descriptor });
    expect(readdirSync(root)).toEqual(['current-selection.json']);
    if (process.platform !== 'win32') expect(statSync(pointer).mode & 0o777).toBe(0o600);
  }
});

it('preserves an existing nonempty destination and removes its temporary after rename fails', () => {
  const pointer = join(root, 'current-selection.json');
  mkdirSync(pointer);
  const sentinel = join(pointer, 'TEST-existing.txt');
  writeFileSync(sentinel, 'TEST-preserve-original');
  const original = statSync(pointer, { bigint: true });

  expect(() => writeCurrentHostSelection(root, selection('a'))).toThrow();
  expect(readFileSync(sentinel, 'utf8')).toBe('TEST-preserve-original');
  expect(statSync(pointer, { bigint: true })).toMatchObject({
    dev: original.dev,
    ino: original.ino,
  });
  expect(readdirSync(root)).toEqual(['current-selection.json']);
  expect(readdirSync(pointer)).toEqual(['TEST-existing.txt']);
});
