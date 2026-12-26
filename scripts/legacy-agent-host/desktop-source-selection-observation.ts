import assert from 'node:assert/strict';
import { constants } from 'node:fs';
import { lstat, open, realpath } from 'node:fs/promises';
import { createServer } from 'node:net';
import { record } from './desktop-source-selection-releases.ts';
import type { Row } from './desktop-source-selection-releases.ts';

/** A discarded observation may be reread only by the existing bounded poll. */
export class SnapshotChanged extends Error {}

/** Bounded original-file snapshots only; no Host store constructor or recovery is invoked. */
export async function readJson(path: string, maximum = 8 * 1024 * 1024): Promise<Row> {
  const before = await lstat(path, { bigint: true });
  assert.ok(before.isFile() && !before.isSymbolicLink() && before.nlink === 1n &&
    before.size <= BigInt(maximum));
  assert.equal(await realpath(path), path);
  const same = (value: typeof before) => {
    assert.ok(value.isFile() && !value.isSymbolicLink() && value.nlink <= 1n &&
      value.size <= BigInt(maximum), 'original JSON path remains a bounded regular file');
    for (const key of ['dev', 'ino', 'size', 'mode', 'nlink', 'uid', 'mtimeNs', 'ctimeNs'] as const)
      if (value[key] !== before[key]) throw new SnapshotChanged('Original JSON snapshot changed');
  };
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    same(await file.stat({ bigint: true }));
    const bytes = Buffer.alloc(Number(before.size) + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    assert.equal(BigInt(offset), before.size);
    same(await file.stat({ bigint: true })); same(await lstat(path, { bigint: true }));
    assert.equal(await realpath(path), path);
    return record(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, offset))));
  } finally { await file.close(); }
}

export async function originalCmdline(pid: number): Promise<string[]> {
  const file = await open('/proc/' + pid + '/cmdline', constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const bytes = Buffer.alloc(8193);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    assert.ok(offset <= 8192, 'bounded original native command line');
    const argv = bytes.subarray(0, offset).toString('utf8').split('\0');
    if (argv.at(-1) === '') argv.pop();
    return argv;
  } finally { await file.close(); }
}

export async function reservePort(port = 0) {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject); server.listen(port, '127.0.0.1', resolve);
  });
  const address = server.address(); assert.ok(address && typeof address !== 'string');
  await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return address.port;
}

