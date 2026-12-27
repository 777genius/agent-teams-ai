import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

import { getOpenCodeV2EngineVersion } from '@features/opencode-compatibility';
import {
  captureDefaultHostOpenCode,
  DefaultHostOpenCodeSupportUnavailable,
} from '@main/composition/captureDefaultHostOpenCode';
import { describe, expect, it, vi } from 'vitest';

const delivery = {
  version: '2.1.4',
  directory: resolve(tmpdir(), 'TEST-v2-support'),
  manifestSha256: 'a'.repeat(64),
  platform: 'darwin',
  arch: 'arm64',
} as const;

describe('captureDefaultHostOpenCode', () => {
  const captureExecutor = vi.fn(async () => '/support/bun');
  const supportsAmbientV2 = Boolean(getOpenCodeV2EngineVersion('2.1.4'));
  it.skipIf(!supportsAmbientV2)(
    'captures the qualified engine through the full installed-delivery verification API',
    async () => {
      const captureInstalled = vi.fn(async () => delivery);
      expect(
        await captureDefaultHostOpenCode(
          { path: '/native/opencode', version: '2.1.4' },
          'darwin',
          'arm64',
          { captureInstalled, captureExecutor }
        )
      ).toEqual({
        opencodePath: '/support/bun',
        opencodeProtocolRevision: '2.1.4',
        opencodeV2: { ...delivery, externalDirectory: 'deny' },
      });
      expect(captureInstalled).toHaveBeenCalledExactlyOnceWith('2.1.4', '2.1.4');
    }
  );

  // The engine may already be installed while its executor is absent or corrupt.
  // This protects normal startup from silently substituting the selected CLI or PATH.
  it.skipIf(!supportsAmbientV2)('requires the qualified executor after graph capture', async () => {
    await expect(
      captureDefaultHostOpenCode(
        { path: '/native/opencode', version: '2.1.4' },
        'darwin',
        'arm64',
        {
          captureInstalled: async () => delivery,
          captureExecutor: async () => {
            throw new Error('missing executor');
          },
        }
      )
    ).rejects.toBeInstanceOf(DefaultHostOpenCodeSupportUnavailable);
  });

  it.skipIf(!supportsAmbientV2).each(['missing', 'corrupt'])(
    'refuses %s delivery without replacing the selected native generation',
    async (failure) => {
      const captureInstalled = vi.fn(async () => {
        throw new Error(failure);
      });
      await expect(
        captureDefaultHostOpenCode(
          { path: '/native/opencode', version: '2.1.4' },
          'darwin',
          'arm64',
          { captureInstalled, captureExecutor }
        )
      ).rejects.toBeInstanceOf(DefaultHostOpenCodeSupportUnavailable);
    }
  );

  it('skips an unqualified V2 binary on unsupported platforms without holding other providers', async () => {
    const captureInstalled = vi.fn(async () => delivery);
    await expect(
      captureDefaultHostOpenCode({ path: '/native/opencode', version: '2.1.4' }, 'linux', 'arm64', {
        captureInstalled,
        captureExecutor,
      })
    ).resolves.toEqual({});
    expect(captureInstalled).not.toHaveBeenCalled();
  });

  it.skipIf(!supportsAmbientV2)('rejects a support instance from another platform', async () => {
    await expect(
      captureDefaultHostOpenCode(
        { path: '/native/opencode', version: '2.1.4' },
        'darwin',
        'arm64',
        {
          captureInstalled: async () => ({ ...delivery, platform: 'linux' as const }),
          captureExecutor,
        }
      )
    ).rejects.toThrow('does not match');
  });

  it('preserves measured compatible V1 patches without reading V2 delivery', async () => {
    const captureInstalled = vi.fn(async () => delivery);
    for (const version of ['1.18.35', '1.19.4', '1.19.5', '1.19.6'])
      expect(
        await captureDefaultHostOpenCode({ path: '/native/opencode', version }, 'darwin', 'arm64', {
          captureInstalled,
          captureExecutor,
        })
      ).toEqual({ opencodePath: '/native/opencode', opencodeProtocolRevision: version });
    expect(captureInstalled).not.toHaveBeenCalled();
  });

  it('refuses noncanonical, prerelease, too-old and unknown versions before delivery lookup', async () => {
    const captureInstalled = vi.fn(async () => delivery);
    for (const version of ['v1.19.6', '1.19.6-beta.1', '1.19.6+build', '1.15.999', '3.0.0'])
      expect(
        await captureDefaultHostOpenCode({ path: '/native/opencode', version }, 'darwin', 'arm64', {
          captureInstalled,
          captureExecutor,
        })
      ).toEqual({});
    expect(captureInstalled).not.toHaveBeenCalled();
  });
});
