import { chmod, mkdtemp, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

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
  it.skipIf(!supportsAmbientV2)('selects the same qualified Linux V2 engine for a current CLI and wrapper path', async () => {
    const engine = getOpenCodeV2EngineVersion('2.6.7');
    expect(engine).toBeTruthy();
    const linuxDelivery = { ...delivery, version: engine!, platform: 'linux' as const, arch: 'x64' as const };
    for (const path of ['/usr/lib/opencode/opencode', '/usr/bin/opencode']) {
      const captureInstalled = vi.fn(async () => linuxDelivery);
      const executor = vi.fn(async () => '/support/bun');
      const result = await captureDefaultHostOpenCode({ path, version: '2.6.7' }, 'linux', 'x64', {
        captureInstalled,
        captureExecutor: executor,
      });
      expect(result.opencodePath).toBe('/support/bun');
      expect(result.opencodeProtocolRevision).toBe(engine);
      expect(captureInstalled).toHaveBeenCalledExactlyOnceWith('2.6.7', engine);
      expect(executor).toHaveBeenCalledExactlyOnceWith('2.6.7');
    }
  });

  it.skipIf(process.platform !== 'linux' || !process.env.TEST_OPENCODE_267_EXECUTABLE)(
    'probes a real large 2.6.7 CLI directly and through a transparent wrapper before Host selection',
    async () => {
      const { probeOpenCodeBinaryVersion } = await import(
        '@features/runtime-provider-management/main/infrastructure/openCodeVersionDiagnostics'
      );
      const { captureOpenCodeNativeSelection } = await import(
        '@features/opencode-runtime-installer/main/infrastructure/captureOpenCodeNativeSelection'
      );
      const native = await realpath(process.env.TEST_OPENCODE_267_EXECUTABLE!);
      expect((await stat(native)).size).toBeGreaterThan(256 * 1024 * 1024);
      const root = await realpath(await mkdtemp(join(tmpdir(), 'TEST-host-opencode-wrapper-')));
      try {
        const wrapper = join(root, 'opencode');
        // Restrict the test fixture to the literal transparent exec form.
        expect(native).toMatch(/^\/[a-zA-Z0-9_./+@-]+$/);
        await writeFile(wrapper, `#!/bin/sh\nexec "${native}" "$@"\n`);
        await chmod(wrapper, 0o700);
        const engine = getOpenCodeV2EngineVersion('2.6.7');
        expect(engine).toBeTruthy();
        const linuxDelivery = { ...delivery, version: engine!, platform: 'linux' as const, arch: 'x64' as const };
        let nativeDigest: string | undefined;
        for (const path of [native, wrapper]) {
          const probe = await probeOpenCodeBinaryVersion(path);
          expect(probe.ok).toBe(true);
          if (!probe.ok || !probe.version) throw new Error('OpenCode version probe failed');
          const captureInstalled = vi.fn(async () => linuxDelivery);
          const captureExecutor = vi.fn(async () => '/support/bun');
          const result = await captureDefaultHostOpenCode({ path, version: probe.version }, 'linux', 'x64', {
            captureInstalled, captureExecutor,
          });
          expect(result.opencodePath).toBe('/support/bun');
          expect(result.opencodeProtocolRevision).toBe(engine);
          expect(captureInstalled).toHaveBeenCalledExactlyOnceWith('2.6.7', engine);
          const selection = await captureOpenCodeNativeSelection(
            { installed: true, state: 'ready', source: 'path', version: probe.version, binaryPath: path },
            { nativeGeneration: 'v2', engineVersion: engine } as Parameters<typeof captureOpenCodeNativeSelection>[1],
            { captureInstalled }
          );
          expect(selection.nativeCli.executable.path).toBe(native);
          expect(selection.nativeCli.executable.sha256).toMatch(/^[a-f0-9]{64}$/);
          if (nativeDigest) expect(selection.nativeCli.executable.sha256).toBe(nativeDigest);
          else nativeDigest = selection.nativeCli.executable.sha256;
        }
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    },
    90_000
  );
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
