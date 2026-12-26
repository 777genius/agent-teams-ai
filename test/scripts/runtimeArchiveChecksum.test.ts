import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

interface RuntimeArchiveChecksumModule {
  computeFileSha256(filePath: string): Promise<string>;
  copyVerifiedRuntimeArchive(
    source: string,
    destination: string,
    asset: { file?: string; sha256?: string },
    platformKey: string
  ): Promise<string>;
  verifyRuntimeArchiveChecksum(
    archivePath: string,
    asset: { file?: string; sha256?: string },
    platformKey: string
  ): Promise<string>;
}

async function loadModule(): Promise<RuntimeArchiveChecksumModule> {
  const moduleUrl = pathToFileURL(
    path.join(process.cwd(), 'scripts/lib/runtime-archive-checksum.mjs')
  ).href;
  return (await import(moduleUrl)) as RuntimeArchiveChecksumModule;
}

describe('runtime-archive-checksum', () => {
  let dir: string;
  let archivePath: string;
  let sha256: string;
  const contents = Buffer.from('pretend-runtime-archive-bytes- ÿ', 'binary');

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rt-checksum-'));
    archivePath = path.join(dir, 'runtime.tar.gz');
    fs.writeFileSync(archivePath, contents);
    sha256 = createHash('sha256').update(contents).digest('hex');
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('computes a streaming sha256 matching node:crypto', async () => {
    const { computeFileSha256 } = await loadModule();
    await expect(computeFileSha256(archivePath)).resolves.toBe(sha256);
  });

  it('accepts an archive whose bytes match the pinned sha256', async () => {
    const { verifyRuntimeArchiveChecksum } = await loadModule();
    const asset = { file: 'runtime.tar.gz', sha256 };
    await expect(verifyRuntimeArchiveChecksum(archivePath, asset, 'linux-x64')).resolves.toBe(
      sha256
    );
  });

  it('accepts a pin regardless of case/whitespace', async () => {
    const { verifyRuntimeArchiveChecksum } = await loadModule();
    const asset = { file: 'runtime.tar.gz', sha256: `  ${sha256.toUpperCase()}  ` };
    await expect(verifyRuntimeArchiveChecksum(archivePath, asset, 'linux-x64')).resolves.toBe(
      sha256
    );
  });

  it('rejects an archive whose bytes were tampered after pinning', async () => {
    const { verifyRuntimeArchiveChecksum } = await loadModule();
    fs.appendFileSync(archivePath, 'x');
    const asset = { file: 'runtime.tar.gz', sha256 };
    await expect(verifyRuntimeArchiveChecksum(archivePath, asset, 'linux-x64')).rejects.toThrow(
      /checksum mismatch/i
    );
  });

  it('copies local input before verifying and rejects changed bytes', async () => {
    const { copyVerifiedRuntimeArchive } = await loadModule();
    const destination = path.join(dir, 'private-copy.tar.gz');
    const asset = { file: 'runtime.tar.gz', sha256 };
    await expect(
      copyVerifiedRuntimeArchive(archivePath, destination, asset, 'linux-x64')
    ).resolves.toBe(sha256);
    fs.appendFileSync(archivePath, 'changed');
    expect(fs.readFileSync(destination)).toEqual(contents);
    await expect(
      copyVerifiedRuntimeArchive(archivePath, path.join(dir, 'bad.tar.gz'), asset, 'linux-x64')
    ).rejects.toThrow(/checksum mismatch/i);
    await expect(
      copyVerifiedRuntimeArchive(archivePath, destination, asset, 'linux-x64')
    ).rejects.toMatchObject({ code: 'EEXIST' });
  });

  it('refuses to stage a local archive that does not match the runtime lock', () => {
    const result = spawnSync(
      process.execPath,
      ['scripts/stage-runtime.mjs', '--platform', 'win32-x64', '--archive', archivePath],
      { cwd: process.cwd(), encoding: 'utf8', timeout: 30_000 }
    );
    expect(result.status).not.toBe(0);
    expect(result.stderr).toMatch(/checksum mismatch/i);
    expect(result.stdout).not.toContain('Extracting');
  });

  it('refuses to run when no valid sha256 is pinned', async () => {
    const { verifyRuntimeArchiveChecksum } = await loadModule();
    await expect(
      verifyRuntimeArchiveChecksum(archivePath, { file: 'runtime.tar.gz' }, 'linux-x64')
    ).rejects.toThrow(/missing a valid sha256/i);
    await expect(
      verifyRuntimeArchiveChecksum(
        archivePath,
        { file: 'runtime.tar.gz', sha256: 'not-a-hash' },
        'linux-x64'
      )
    ).rejects.toThrow(/missing a valid sha256/i);
  });
});
