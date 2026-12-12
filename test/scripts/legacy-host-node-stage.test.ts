// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it, vi } from 'vitest';

import lock from '../../legacy-host.lock.json';
import { stageNode } from '../../scripts/legacy-agent-host/stage-node';

const mocks = vi.hoisted(() => ({
  lock: undefined as string | undefined,
  publish: undefined as ((source: string, destination: string) => Promise<void>) | undefined,
}));
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return {
    ...actual,
    readFile: async (...args: Parameters<typeof actual.readFile>) => {
      if (String(args[0]).endsWith('legacy-host.lock.json') && mocks.lock) return mocks.lock;
      return actual.readFile(...args);
    },
    rename: async (source: string, destination: string) => {
      if (source.split(/[\\/]/u).at(-1)?.startsWith('.stage-') && mocks.publish)
        return mocks.publish(source, destination);
      return actual.rename(source, destination);
    },
  };
});

const roots: string[] = [];
const platform = 'darwin-arm64';

async function sandbox(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'TEST-legacy-host-node-stage-'));
  roots.push(root);
  return root;
}

afterEach(async () => {
  vi.restoreAllMocks();
  mocks.lock = undefined;
  mocks.publish = undefined;
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('selected standalone Node artifact integrity', () => {
  it('refuses a corrupted cached archive without downloading or extracting it', async () => {
    const root = await sandbox();
    const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected download'));
    const cache = join(root, 'cache');
    await mkdir(cache);
    await writeFile(join(cache, lock.platforms[platform].archive), 'corrupt archive');

    await expect(stageNode(platform, join(root, 'resources'), cache)).rejects.toThrow(
      'Cached Node checksum mismatch'
    );
    expect(fetch).not.toHaveBeenCalled();
  });

  it('refuses changed staged executable bytes rather than trusting manifest metadata', async () => {
    const root = await sandbox();
    const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected download'));
    const resources = join(root, 'resources');
    const folder = join(resources, 'node', `v${lock.nodeVersion}`, platform);
    await mkdir(folder, { recursive: true });
    await writeFile(join(folder, 'node'), 'changed executable');
    await writeFile(
      join(folder, 'manifest.json'),
      JSON.stringify({
        schemaVersion: 1,
        platform,
        version: lock.nodeVersion,
        executable: 'node',
        archiveSha256: lock.platforms[platform].sha256,
        binarySha256: '0'.repeat(64),
      })
    );

    await expect(stageNode(platform, resources, join(root, 'cache'))).rejects.toThrow(
      'Existing staged Node differs from selected profile'
    );
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('concurrent standalone Node publication', () => {
  it.each(['EEXIST', 'ENOTEMPTY', 'corrupt-binary', 'wrong-profile', 'incomplete', 'EACCES'])(
    'accepts only a validated publication winner: %s',
    async (mode) => {
      const root = await sandbox();
      const cache = join(root, 'cache'),
        resources = join(root, 'resources');
      const selectedPlatform =
        process.platform === 'linux' && process.arch === 'arm64' ? 'darwin-arm64' : 'linux-arm64';
      const version = 'TEST-concurrent',
        prefix = `node-v${version}-${selectedPlatform}`;
      const payload = join(root, 'payload');
      await mkdir(join(payload, prefix, 'bin'), { recursive: true });
      await writeFile(join(payload, prefix, 'bin/node'), 'TEST selected binary, never executed');
      await mkdir(cache);
      const archive = `${prefix}.tar.gz`;
      execFileSync('tar', ['-czf', join(cache, archive), '-C', payload, prefix]);
      const sha256 = createHash('sha256')
        .update(await readFile(join(cache, archive)))
        .digest('hex');
      mocks.lock = JSON.stringify({
        schemaVersion: 1,
        nodeVersion: version,
        platforms: { [selectedPlatform]: { archive, sha256 } },
      });
      const fetch = vi
        .spyOn(globalThis, 'fetch')
        .mockRejectedValue(new Error('Unexpected download'));
      let publications = 0;
      mocks.publish = async (source, destination) => {
        publications++;
        if (mode === 'EACCES')
          throw Object.assign(new Error('TEST publication denied'), { code: mode });
        await cp(source, destination, { recursive: true });
        if (mode === 'corrupt-binary')
          await writeFile(join(destination, 'node'), 'TEST changed winner');
        if (mode === 'wrong-profile') {
          const manifest = JSON.parse(await readFile(join(destination, 'manifest.json'), 'utf8'));
          manifest.platform = 'foreign-platform';
          await writeFile(join(destination, 'manifest.json'), JSON.stringify(manifest));
        }
        if (mode === 'incomplete') await rm(join(destination, 'manifest.json'));
        throw Object.assign(new Error('TEST concurrent publication'), {
          code: mode === 'ENOTEMPTY' ? 'ENOTEMPTY' : 'EEXIST',
        });
      };
      const result = stageNode(selectedPlatform, resources, cache);
      if (mode === 'EEXIST' || mode === 'ENOTEMPTY') {
        await expect(result).resolves.toMatchObject({
          platform: selectedPlatform,
          version,
          archiveSha256: sha256,
        });
      } else if (mode === 'incomplete') {
        await expect(result).rejects.toMatchObject({ code: 'ENOENT' });
      } else if (mode === 'EACCES') {
        await expect(result).rejects.toMatchObject({ code: 'EACCES' });
      } else {
        await expect(result).rejects.toThrow('Existing staged Node differs from selected profile');
      }
      expect(publications).toBe(1);
      expect(fetch).not.toHaveBeenCalled();
      expect(
        (await readdir(join(resources, 'node', `v${version}`))).some((name) =>
          name.startsWith('.stage-')
        )
      ).toBe(false);
    }
  );
});
