import { createHash } from 'crypto';
import { promises as fs } from 'fs';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'fs/promises';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { gzipSync } from 'zlib';

const execCliMock = vi.hoisted(() => vi.fn());
const managedProbeWarningMock = vi.hoisted(() => vi.fn());
const buildMergedCliPathMock = vi.hoisted(() => vi.fn(() => process.env.PATH ?? ''));
const getCachedShellEnvMock = vi.hoisted(() => vi.fn<() => NodeJS.ProcessEnv | null>(() => null));
const resolveInteractiveShellEnvBestEffortMock = vi.hoisted(() =>
  vi.fn<(...args: unknown[]) => Promise<NodeJS.ProcessEnv>>(() => Promise.resolve({}))
);

vi.mock('@main/utils/childProcess', () => ({
  execCli: execCliMock,
}));
vi.mock('@shared/utils/logger', () => ({
  createLogger: () => ({
    debug: vi.fn(),
    info: vi.fn(),
    warn: managedProbeWarningMock,
    error: vi.fn(),
  }),
}));
vi.mock('@main/utils/cliPathMerge', () => ({
  buildMergedCliPath: buildMergedCliPathMock,
}));
vi.mock('@main/utils/shellEnv', () => ({
  getCachedShellEnv: getCachedShellEnvMock,
  getShellPreferredHome: () =>
    getCachedShellEnvMock()?.HOME?.trim() || tempRoot || '/TEST-codex-shell-home',
  resolveInteractiveShellEnvBestEffort: resolveInteractiveShellEnvBestEffortMock,
}));

import {
  getPreferredQualifiedCodexVersion,
  isQualifiedCodexVersion,
  runtimeSourceNativeExecutableDigest,
} from '@agent-teams/legacy-agent-host/runtime-sources';
import {
  createCodexRuntimeInstallerFeature,
  extractCodexRuntimePackageFilesFromTarball,
  getCodexRuntimePlatformCandidates,
  resolveAppManagedCodexRuntimeBinaryPath,
  resolveVerifiedAppManagedCodexRuntimeBinaryPath,
  verifyCodexRuntimePackageIntegrity,
} from '@features/codex-runtime-installer/main';
import { setAppDataBasePath } from '@main/utils/pathDecoder';

import { CapturedCodexRuntimeInstaller } from '../../../../src/features/codex-runtime-installer/main/application/CapturedCodexRuntimeInstaller';
import { PackageOnlyCodexRuntimeInstaller } from '../../../../src/features/codex-runtime-installer/main/application/PackageOnlyCodexRuntimeInstaller';
import { captureCodexNativeSelection } from '../../../../src/features/codex-runtime-installer/main/infrastructure/captureCodexNativeSelection';
import {
  captureAppManagedCodexRuntime,
  CodexRuntimeInstallerService,
} from '../../../../src/features/codex-runtime-installer/main/infrastructure/CodexRuntimeInstallerService';

import type {
  RuntimeSourcePublication,
  RuntimeSourceSummary,
} from '@agent-teams/legacy-agent-host/runtime-sources';
import type { CapturedRuntimeSources } from '@features/agent-backend/main';
import type { CodexRuntimeStatus } from '@features/codex-runtime-installer/contracts';
import type { CapturedCodexResolver } from '@main/services/infrastructure/codexAppServer/CodexBinaryResolver';

function deferred<T>() {
  let resolve: (value: T) => void = () => {
    throw new Error('TEST deferred not initialized');
  };
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

let tempRoot: string | null = null;
const originalPath = process.env.PATH;

function writeOctal(header: Buffer, offset: number, length: number, value: number): void {
  const encoded = value
    .toString(8)
    .padStart(length - 1, '0')
    .slice(-(length - 1));
  header.write(`${encoded}\0`, offset, length, 'ascii');
}

function createTarEntry(name: string, data: Buffer): Buffer {
  const header = Buffer.alloc(512);
  header.write(name, 0, Math.min(Buffer.byteLength(name), 100), 'utf8');
  writeOctal(header, 100, 8, 0o755);
  writeOctal(header, 108, 8, 0);
  writeOctal(header, 116, 8, 0);
  writeOctal(header, 124, 12, data.length);
  writeOctal(header, 136, 12, 0);
  header.fill(' ', 148, 156);
  header.write('0', 156, 1, 'ascii');
  header.write('ustar\0', 257, 6, 'ascii');
  header.write('00', 263, 2, 'ascii');
  const checksum = header.reduce((sum, byte) => sum + byte, 0);
  const checksumText = checksum.toString(8).padStart(6, '0');
  header.write(`${checksumText}\0 `, 148, 8, 'ascii');

  const padding = Buffer.alloc((512 - (data.length % 512)) % 512);
  return Buffer.concat([header, data, padding]);
}

function createTarball(entries: { name: string; data: string }[]): Buffer {
  return gzipSync(
    Buffer.concat([
      ...entries.map((entry) => createTarEntry(entry.name, Buffer.from(entry.data))),
      Buffer.alloc(1024),
    ])
  );
}

function createRuntimePackage(marker: 'A' | 'B' | 'C') {
  const selected = getCodexRuntimePlatformCandidates()[0];
  const suffix = process.platform === 'win32' ? '.exe' : '';
  const files = [
    { relativePath: `codex/codex${suffix}`, data: `TEST ${marker} codex` },
    { relativePath: `path/rg${suffix}`, data: `TEST ${marker} rg` },
    { relativePath: `codex/TEST-sandbox-helper${suffix}`, data: `TEST ${marker} helper` },
  ];
  return {
    files,
    tarball: createTarball(
      files.map(({ relativePath, data }) => ({
        name: `package/vendor/${selected.vendorTarget}/${relativePath}`,
        data,
      }))
    ),
  };
}

async function snapshotRuntimePackage(binaryPath: string, files: { relativePath: string }[]) {
  const root = path.dirname(path.dirname(binaryPath));
  const directory = await fs.stat(root);
  return {
    directory: { dev: directory.dev, ino: directory.ino, mode: directory.mode },
    files: await Promise.all(
      files.map(async ({ relativePath }) => {
        const filePath = path.join(root, relativePath);
        const identity = await fs.stat(filePath);
        return {
          relativePath,
          bytes: await fs.readFile(filePath, 'utf8'),
          dev: identity.dev,
          ino: identity.ino,
          mode: identity.mode,
        };
      })
    ),
  };
}

describe('CodexRuntimeInstallerService resolver', () => {
  beforeEach(async () => {
    // Historical synthetic 1.x package fixtures exercise the explicit Legacy installer.
    vi.stubEnv('AGENT_TEAMS_BACKEND', 'legacy');
    tempRoot = await mkdtemp(path.join(os.tmpdir(), 'codex-runtime-resolver-'));
    setAppDataBasePath(tempRoot);
    execCliMock.mockReset();
    managedProbeWarningMock.mockReset();
    execCliMock.mockResolvedValue({ stdout: 'codex-cli 1.0.0\n', stderr: '' });
    buildMergedCliPathMock.mockReset();
    buildMergedCliPathMock.mockImplementation(() => process.env.PATH ?? '');
    getCachedShellEnvMock.mockReset();
    getCachedShellEnvMock.mockReturnValue(null);
    resolveInteractiveShellEnvBestEffortMock.mockReset();
    resolveInteractiveShellEnvBestEffortMock.mockResolvedValue({});
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    setAppDataBasePath(null);
    process.env.PATH = originalPath;
    if (tempRoot) {
      await rm(tempRoot, { recursive: true, force: true });
      tempRoot = null;
    }
  });

  function stubPackageDownload(
    response: unknown,
    tarball: Buffer = Buffer.from('unused'),
    version = '1.0.0'
  ) {
    const selected = getCodexRuntimePlatformCandidates()[0];
    const metadata = {
      version,
      optionalDependencies: { [selected.optionalDependencyName]: `npm:@openai/codex@${version}` },
      dist: {
        tarball: 'https://registry.npmjs.org/TEST-codex.tgz',
        integrity: `sha512-${createHash('sha512').update(tarball).digest('base64')}`,
      },
    };
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify(metadata)))
      .mockResolvedValueOnce(new Response(JSON.stringify(metadata)))
      .mockResolvedValueOnce(response);
    vi.stubGlobal('fetch', fetch);
    return fetch;
  }

  it('shares the platform-qualified Codex policy with native source admission', () => {
    expect(getPreferredQualifiedCodexVersion('linux', 'x64')).toBe('0.162.0');
    expect(isQualifiedCodexVersion('0.169.0', 'linux', 'x64')).toBe(false);
    expect(getPreferredQualifiedCodexVersion('darwin', 'arm64')).toBe('0.169.0');
    expect(isQualifiedCodexVersion('0.169.0', 'darwin', 'arm64')).toBe(true);
    expect(isQualifiedCodexVersion('0.162.0', 'darwin', 'arm64')).toBe(true);
    expect(isQualifiedCodexVersion('0.174.0', 'darwin', 'arm64')).toBe(false);
  });

  it('installs the qualified Host release into app storage without changing an existing CLI', async () => {
    vi.stubEnv('AGENT_TEAMS_BACKEND', '');
    const version = getPreferredQualifiedCodexVersion();
    const fixture = createRuntimePackage('A');
    const globalCli = path.join(tempRoot!, 'TEST-existing-codex');
    await writeFile(globalCli, 'TEST original 0.159.2 CLI');
    const fetch = stubPackageDownload(
      new Response(new Uint8Array(fixture.tarball)),
      fixture.tarball,
      version
    );
    execCliMock.mockResolvedValue({ stdout: `codex-cli ${version}\n`, stderr: '' });
    const result = await createCodexRuntimeInstallerFeature().install();
    expect(result).toMatchObject({
      installed: true,
      state: 'ready',
      source: 'app-managed',
      latestVersion: version,
    });
    expect(
      result.binaryPath?.startsWith(path.join(tempRoot!, 'data', 'runtimes', 'codex', 'versions'))
    ).toBe(true);
    expect(await fs.readFile(globalCli, 'utf8')).toBe('TEST original 0.159.2 CLI');
    expect(fetch.mock.calls[0][0]).toBe(`https://registry.npmjs.org/%40openai%2Fcodex/${version}`);
    expect(fetch.mock.calls.some(([url]) => String(url).endsWith('/latest'))).toBe(false);
  });

  function packageOnlyRequest(current: () => boolean = () => true) {
    let manifest = captureAppManagedCodexRuntime();
    const resolver: CapturedCodexResolver = {
      fingerprint: manifest.fingerprint,
      assertAuthority: () => {
        if (!current()) throw new Error('TEST original context changed');
      },
      assertCurrent: () => {
        if (!current()) throw new Error('TEST original context changed');
        manifest.assertCurrent();
      },
      acceptAcquired: (value) => {
        manifest = value;
      },
      resolve: vi.fn(async () => null),
    };
    return { kind: 'package-only' as const, resolver };
  }

  it('rejects prerelease CODEX_CLI_PATH overrides before package-only installation', async () => {
    vi.stubEnv('AGENT_TEAMS_BACKEND', '');
    vi.stubEnv('CODEX_CLI_PATH', '/TEST-codex');
    execCliMock.mockResolvedValue({ stdout: 'codex-cli 0.162.0-beta.1\n', stderr: '' });
    const native = {
      getStatus: vi.fn(async () => ({
        installed: true,
        version: '0.162.0',
        latestVersion: '0.162.0',
        updateAvailable: false,
        source: 'app-managed' as const,
        state: 'ready' as const,
      })),
      installCaptured: vi.fn(),
      publishCapturedStatus: vi.fn(),
      invalidateStatusCache: vi.fn(),
    };
    const installer = new PackageOnlyCodexRuntimeInstaller(native);
    const request = packageOnlyRequest();
    await expect(installer.getStatus(request)).resolves.toMatchObject({
      state: 'failed',
      needsRestart: false,
      error: expect.stringContaining('unsupported Codex version'),
    });
    await expect(installer.install(request)).rejects.toThrow('unsupported Codex version');
    expect(native.installCaptured).not.toHaveBeenCalled();
  });

  it('accepts a stable CODEX_CLI_PATH override for package-only readiness', async () => {
    vi.stubEnv('AGENT_TEAMS_BACKEND', '');
    vi.stubEnv('CODEX_CLI_PATH', '/TEST-codex');
    execCliMock.mockResolvedValue({ stdout: 'codex-cli 0.162.0\n', stderr: '' });
    const native = {
      getStatus: vi.fn(async () => ({
        installed: true,
        version: '0.162.0',
        latestVersion: '0.162.0',
        updateAvailable: false,
        source: 'app-managed' as const,
        state: 'ready' as const,
      })),
      installCaptured: vi.fn(),
      publishCapturedStatus: vi.fn(),
      invalidateStatusCache: vi.fn(),
    };
    const result = await new PackageOnlyCodexRuntimeInstaller(native).getStatus(packageOnlyRequest());
    expect(result).toMatchObject({ state: 'failed', needsRestart: true });
    expect(result.error).toContain('Restart the app');
    expect(native.installCaptured).not.toHaveBeenCalled();
  });

  it('refuses a managed prerelease report without claiming qualified restart readiness', async () => {
    vi.stubEnv('AGENT_TEAMS_BACKEND', '');
    vi.stubEnv('CODEX_CLI_PATH', '');
    const qualified = getPreferredQualifiedCodexVersion();
    const version = `codex-cli ${qualified}-beta.1`;
    const native = {
      getStatus: vi.fn(async () => ({
        installed: true,
        version,
        latestVersion: qualified,
        updateAvailable: false,
        source: 'app-managed' as const,
        state: 'ready' as const,
      })),
      installCaptured: vi.fn(),
      publishCapturedStatus: vi.fn(),
      invalidateStatusCache: vi.fn(),
    };
    const result = await new PackageOnlyCodexRuntimeInstaller(native).getStatus(packageOnlyRequest());
    expect(result).toMatchObject({
      installed: true,
      version,
      source: 'app-managed',
      state: 'failed',
      updateAvailable: true,
    });
    expect(result.needsRestart).toBeUndefined();
    expect(result.sourceRevision).toBeUndefined();
    expect(result.error).toContain('Install the supported version');
    expect(native.installCaptured).not.toHaveBeenCalled();
    expect(execCliMock).not.toHaveBeenCalled();
  });

  it('stages a qualified package without publishing a source and keeps restart required on status refresh', async () => {
    vi.stubEnv('AGENT_TEAMS_BACKEND', '');
    const version = getPreferredQualifiedCodexVersion();
    const fixture = createRuntimePackage('A');
    stubPackageDownload(new Response(new Uint8Array(fixture.tarball)), fixture.tarball, version);
    execCliMock.mockResolvedValue({ stdout: `codex-cli ${version}\n`, stderr: '' });
    const request = packageOnlyRequest();
    const feature = createCodexRuntimeInstallerFeature({
      resolveLatestVersion: async () => version,
    });
    const result = await feature.install(request);
    expect(result).toMatchObject({
      installed: true,
      source: 'app-managed',
      state: 'failed',
      needsRestart: true,
      updateAvailable: false,
    });
    expect(result.sourceRevision).toBeUndefined();
    expect(result.error).toContain('Restart the app');
    expect(resolveAppManagedCodexRuntimeBinaryPath()).toBe(result.binaryPath);
    await feature.invalidateStatus(request);
    await expect(feature.getStatus(request)).resolves.toMatchObject({
      needsRestart: true,
      state: 'failed',
      binaryPath: result.binaryPath,
    });
    expect(request.resolver.resolve).not.toHaveBeenCalled();
  });

  it('offers the qualified package for an unsupported newer CLI without claiming restart readiness', async () => {
    vi.stubEnv('AGENT_TEAMS_BACKEND', '');
    const version = getPreferredQualifiedCodexVersion();
    const bin = path.join(tempRoot!, 'bin');
    await mkdir(bin);
    const executable = path.join(bin, process.platform === 'win32' ? 'codex.exe' : 'codex');
    await writeFile(executable, 'TEST unsupported CLI', { mode: 0o755 });
    process.env.PATH = bin;
    execCliMock.mockResolvedValue({ stdout: 'codex-cli 0.174.0\n', stderr: '' });
    const feature = createCodexRuntimeInstallerFeature({
      resolveLatestVersion: async () => version,
    });
    const result = await feature.getStatus(packageOnlyRequest());
    expect(result).toMatchObject({
      source: 'path',
      state: 'failed',
      latestVersion: version,
      updateAvailable: true,
    });
    expect(result.needsRestart).toBeUndefined();
    expect(result.error).toContain('Install the supported version');
  });

  it('refuses a package-only publication when its sender context changes during verification', async () => {
    vi.stubEnv('AGENT_TEAMS_BACKEND', '');
    const version = getPreferredQualifiedCodexVersion();
    const fixture = createRuntimePackage('A');
    stubPackageDownload(new Response(new Uint8Array(fixture.tarball)), fixture.tarball, version);
    let current = true;
    const request = packageOnlyRequest(() => current);
    execCliMock.mockImplementationOnce(async () => {
      current = false;
      return { stdout: `codex-cli ${version}\n`, stderr: '' };
    });
    await expect(createCodexRuntimeInstallerFeature().install(request)).rejects.toThrow(
      'could not be confirmed'
    );
    expect(resolveAppManagedCodexRuntimeBinaryPath()).toBeNull();
    expect(request.resolver.resolve).not.toHaveBeenCalled();
  });

  it('rejects registry substitution before downloading a qualified package', async () => {
    vi.stubEnv('AGENT_TEAMS_BACKEND', '');
    const fetch = stubPackageDownload(new Response('unused'));
    expect(await createCodexRuntimeInstallerFeature().install()).toMatchObject({
      installed: false,
      state: 'failed',
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(execCliMock).not.toHaveBeenCalled();
    expect(resolveAppManagedCodexRuntimeBinaryPath()).toBeNull();
  });

  it('rejects native version substitution before publishing the app-managed manifest', async () => {
    vi.stubEnv('AGENT_TEAMS_BACKEND', '');
    const fixture = createRuntimePackage('A');
    stubPackageDownload(
      new Response(new Uint8Array(fixture.tarball)),
      fixture.tarball,
      getPreferredQualifiedCodexVersion()
    );
    execCliMock.mockResolvedValue({ stdout: 'codex-cli 0.174.0\n', stderr: '' });
    expect(await createCodexRuntimeInstallerFeature().install()).toMatchObject({
      installed: false,
      state: 'failed',
      error: 'The installed Codex version does not match its qualified package.',
    });
    expect(resolveAppManagedCodexRuntimeBinaryPath()).toBeNull();
  });

  it.each(['current', 'older'] as const)(
    'offers only the qualified update for a %s existing CLI',
    async (age) => {
      vi.stubEnv('AGENT_TEAMS_BACKEND', '');
      const qualified = getPreferredQualifiedCodexVersion();
      const installed = age === 'current' ? qualified : '0.159.2';
      const bin = path.join(tempRoot!, 'bin');
      await mkdir(bin);
      const executable = path.join(bin, process.platform === 'win32' ? 'codex.exe' : 'codex');
      await writeFile(executable, 'TEST existing CLI');
      await chmod(executable, 0o755);
      process.env.PATH = bin;
      execCliMock.mockResolvedValue({ stdout: `codex-cli ${installed}\n`, stderr: '' });
      const fetch = stubPackageDownload(new Response('unused'), undefined, qualified);
      expect(await createCodexRuntimeInstallerFeature().getStatus()).toMatchObject({
        installed: true,
        source: 'path',
        latestVersion: qualified,
        updateAvailable: age === 'older',
      });
      expect(fetch.mock.calls[0][0]).toBe(
        `https://registry.npmjs.org/%40openai%2Fcodex/${qualified}`
      );
    }
  );

  it('retains the latest package route only for explicit Legacy', async () => {
    const fixture = createRuntimePackage('A');
    const fetch = stubPackageDownload(
      new Response(new Uint8Array(fixture.tarball)),
      fixture.tarball
    );
    expect(await createCodexRuntimeInstallerFeature().install()).toMatchObject({
      installed: true,
      state: 'ready',
    });
    expect(fetch.mock.calls[0][0]).toBe('https://registry.npmjs.org/%40openai%2Fcodex/latest');
  });

  it.each([172_854_349, 192 * 1024 * 1024])(
    'admits advertised package size %s and completes verified fixture installation',
    async (advertisedBytes) => {
      const firstPackage = createRuntimePackage('A');
      // Exercise the observed official header and exact policy boundary without
      // downloading or allocating a production-sized package. Integrity and
      // extraction still run against a complete small fixture payload.
      const fetch = stubPackageDownload(
        new Response(new Uint8Array(firstPackage.tarball), {
          headers: { 'content-length': String(advertisedBytes) },
        }),
        firstPackage.tarball
      );
      const feature = createCodexRuntimeInstallerFeature();
      const status = await feature.install();
      expect(status).toMatchObject({ installed: true, state: 'ready', source: 'app-managed' });
      expect(resolveAppManagedCodexRuntimeBinaryPath()).toBe(status.binaryPath);
      expect(fetch).toHaveBeenCalledTimes(3);
      expect(execCliMock).toHaveBeenCalledTimes(1);
      if (!status.binaryPath) throw new Error('TEST first package has no binary path');
      const firstSnapshot = await snapshotRuntimePackage(status.binaryPath, firstPackage.files);

      const secondPackage = createRuntimePackage('B');
      const secondFetch = stubPackageDownload(
        new Response(new Uint8Array(secondPackage.tarball)),
        secondPackage.tarball
      );
      const repaired = await feature.install();
      expect(repaired).toMatchObject({ installed: true, state: 'ready', source: 'app-managed' });
      if (!repaired.binaryPath) throw new Error('TEST repaired package has no binary path');
      expect(repaired.binaryPath).not.toBe(status.binaryPath);
      expect(resolveAppManagedCodexRuntimeBinaryPath()).toBe(repaired.binaryPath);
      expect(await snapshotRuntimePackage(status.binaryPath, firstPackage.files)).toEqual(
        firstSnapshot
      );
      const secondSnapshot = await snapshotRuntimePackage(repaired.binaryPath, secondPackage.files);
      expect(
        secondSnapshot.files.map(({ relativePath, bytes }) => ({ relativePath, bytes }))
      ).toEqual(
        secondPackage.files.map(({ relativePath, data }) => ({ relativePath, bytes: data }))
      );
      if (process.platform !== 'win32') {
        expect(firstSnapshot.files.map(({ mode }) => mode & 0o777)).toEqual([0o755, 0o755, 0o755]);
        expect(secondSnapshot.files.map(({ mode }) => mode & 0o777)).toEqual([0o755, 0o755, 0o755]);
      }
      expect(secondFetch).toHaveBeenCalledTimes(3);
      expect(execCliMock).toHaveBeenCalledTimes(2);

      const heldPublication = deferred<void>(),
        entered = deferred<void>();
      const native = new CodexRuntimeInstallerService({
        resolveLatestVersion: async () => '1.0.0',
      });
      const progress: CodexRuntimeStatus[] = [];
      vi.spyOn(native, 'publishCapturedStatus').mockImplementation((status) => {
        progress.push(status);
      });
      let selected: RuntimeSourceSummary = {
        sourceId: 'a'.repeat(64),
        revision: 'b'.repeat(64),
        sourceKind: 'app-managed',
        profileId: 'TEST-original',
        configRevision: 'TEST-original',
        cliVersion: '1.0.0',
        nativeExecutableDigest: runtimeSourceNativeExecutableDigest({
          path: repaired.binaryPath,
          sha256: createHash('sha256')
            .update(await fs.readFile(repaired.binaryPath))
            .digest('hex'),
        }),
      };
      let published: RuntimeSourcePublication | null = null;
      const sources: CapturedRuntimeSources = {
        current: async () => structuredClone(selected),
        managementOriginal: vi.fn<CapturedRuntimeSources['managementOriginal']>(async () => {
          throw new Error('TEST unexpected management original');
        }),
        retained: async () => [structuredClone(selected)],
        recover: async () => null,
        refreshConfiguration: async () => {
          throw new Error('TEST wrong operation');
        },
        lookup: vi.fn(async (commandId) => (published?.commandId === commandId ? published : null)),
        publish: vi.fn(async (input) => {
          entered.resolve();
          await heldPublication.promise;
          expect(input.expectedRevision).toBe('b'.repeat(64));
          const chosen = input.nativeSelection;
          if (!chosen) throw new Error('TEST requires the original native selection');
          selected = {
            ...selected,
            revision: 'c'.repeat(64),
            sourceKind: chosen.sourceKind,
            profileId: 'TEST-published',
            configRevision: 'TEST-published',
            nativeExecutableDigest: runtimeSourceNativeExecutableDigest(
              chosen.nativeCli.executable
            ),
          };
          return (published = {
            commandId: input.commandId,
            phase: 'published',
            selection: structuredClone(selected),
          });
        }),
      };
      const capture = () => {
        let manifest = captureAppManagedCodexRuntime();
        const resolver: CapturedCodexResolver = {
          fingerprint: manifest.fingerprint,
          assertAuthority: () => {},
          assertCurrent: () => manifest.assertCurrent(),
          acceptAcquired: (value) => {
            manifest = value;
          },
          resolve: async () => {
            if (!manifest.binaryPath)
              throw new Error('TEST expected the complete acquired package');
            const original = await captureCodexNativeSelection(manifest.binaryPath, () =>
              manifest.assertCurrent()
            );
            return {
              selection: {
                sourceKind: 'app-managed',
                nativeCli: {
                  executable: original.executable,
                  version: '1.0.0',
                },
              },
              assertCurrent: original.assertCurrent,
            };
          },
        };
        return { sources: Promise.resolve(sources), resolver };
      };
      const installer = new CapturedCodexRuntimeInstaller(native);
      const thirdFetch = stubPackageDownload(
        new Response(new Uint8Array(secondPackage.tarball)),
        secondPackage.tarball
      );
      const installing = installer.install(capture());
      await entered.promise;
      try {
        expect(
          progress.some((value) => value.state === 'ready' || value.progress?.phase === 'ready')
        ).toBe(false);
        expect(progress.at(-1)).toMatchObject({
          state: 'installing',
          sourceRevision: 'b'.repeat(64),
        });
        expect(progress.every((value) => value.binaryPath === undefined)).toBe(true);
        expect(sources.publish).toHaveBeenCalledTimes(1);
        expect(thirdFetch).toHaveBeenCalledTimes(3);
        expect(await snapshotRuntimePackage(status.binaryPath, firstPackage.files)).toEqual(
          firstSnapshot
        );
      } finally {
        heldPublication.resolve();
      }
      const final = await installing;
      expect(final).toMatchObject({
        state: 'ready',
        sourceRevision: 'c'.repeat(64),
        version: '1.0.0',
      });
      expect(progress.at(-1)).toEqual(final);
      expect(final.binaryPath).toBeUndefined();
      expect(await installer.selectInstalled(capture())).toEqual(final);
      const cold = new CapturedCodexRuntimeInstaller(native);
      expect(await cold.selectInstalled(capture())).toEqual(final);
      expect(await cold.getStatus(capture())).toMatchObject({
        sourceRevision: final.sourceRevision,
        version: '1.0.0',
      });
      expect(sources.publish).toHaveBeenCalledTimes(1);
      expect(thirdFetch).toHaveBeenCalledTimes(3);
      expect(execCliMock).toHaveBeenCalledTimes(3);

      const acceptedPath = resolveAppManagedCodexRuntimeBinaryPath();
      if (!acceptedPath) throw new Error('TEST accepted package has no binary path');
      const acceptedSnapshot = await snapshotRuntimePackage(acceptedPath, secondPackage.files);
      const acceptedSource = await sources.current();
      const progressBeforeFailure = progress.length;
      const thirdPackage = createRuntimePackage('C');
      const fourthFetch = stubPackageDownload(
        new Response(new Uint8Array(thirdPackage.tarball)),
        thirdPackage.tarball
      );
      vi.mocked(sources.publish).mockRejectedValueOnce(
        new Error('TEST original publication unknown')
      );
      await expect(installer.install(capture())).rejects.toThrow(
        'Codex selection could not be confirmed. The previous runtime is retained.'
      );
      expect(await sources.current()).toEqual(acceptedSource);
      expect(progress.at(-1)).toMatchObject({
        state: 'failed',
        progress: { phase: 'failed' },
        sourceRevision: final.sourceRevision,
      });
      expect(
        progress
          .slice(progressBeforeFailure)
          .some((value) => value.state === 'ready' || value.progress?.phase === 'ready')
      ).toBe(false);
      const unacceptedPath = resolveAppManagedCodexRuntimeBinaryPath();
      if (!unacceptedPath) throw new Error('TEST installed but unaccepted package was lost');
      expect(unacceptedPath).not.toBe(acceptedPath);
      expect(
        (await snapshotRuntimePackage(unacceptedPath, thirdPackage.files)).files.map(
          ({ bytes }) => bytes
        )
      ).toEqual(thirdPackage.files.map(({ data }) => data));
      expect(await snapshotRuntimePackage(acceptedPath, secondPackage.files)).toEqual(
        acceptedSnapshot
      );
      expect(await snapshotRuntimePackage(repaired.binaryPath, secondPackage.files)).toEqual(
        secondSnapshot
      );
      expect(await snapshotRuntimePackage(status.binaryPath, firstPackage.files)).toEqual(
        firstSnapshot
      );
      const refreshed = await installer.getStatus(capture());
      expect(refreshed).toEqual({
        installed: true,
        version: acceptedSource.cliVersion,
        latestVersion: '1.0.0',
        updateAvailable: false,
        source: acceptedSource.sourceKind,
        state: 'ready',
        sourceRevision: acceptedSource.revision,
      });
      expect(await new CapturedCodexRuntimeInstaller(native).getStatus(capture())).toEqual(
        refreshed
      );
      expect(await sources.current()).toEqual(acceptedSource);
      expect(sources.publish).toHaveBeenCalledTimes(2);
      expect(fourthFetch).toHaveBeenCalledTimes(3);
      expect(execCliMock).toHaveBeenCalledTimes(4);
    }
  );

  it('reports only a TEST status phase and preserves the original error', async () => {
    const key = 'LEGACY_DESKTOP_TEST_CODEX_STATUS_DIAGNOSTIC';
    const previous = process.env[key];
    process.env[key] = '1';
    const diagnostic = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const secret = new Error('TEST private source error');
      const resolver: CapturedCodexResolver = {
        fingerprint: 'TEST', assertAuthority: () => {}, assertCurrent: () => {},
        acceptAcquired: () => {}, resolve: async () => null,
      };
      const sources = { current: async () => { throw secret; } } as unknown as CapturedRuntimeSources;
      const installer = new CapturedCodexRuntimeInstaller({
        installCaptured: vi.fn(), readLatestVersion: vi.fn(async () => null),
        publishCapturedStatus: vi.fn(),
      });
      await expect(installer.getStatus({ sources: Promise.resolve(sources), resolver })).rejects.toBe(secret);
      expect(diagnostic).toHaveBeenCalledOnce();
      expect(JSON.parse(String(diagnostic.mock.calls[0]![0]))).toEqual({
        kind: 'TEST_CODEX_STATUS_PHASE', phase: 'initial-source',
      });
      expect(JSON.stringify(diagnostic.mock.calls)).not.toContain(secret.message);
      diagnostic.mockClear();
      delete process.env[key];
      await expect(installer.getStatus({ sources: Promise.resolve(sources), resolver })).rejects.toBe(secret);
      expect(diagnostic).not.toHaveBeenCalled();
    } finally {
      if (previous === undefined) delete process.env[key]; else process.env[key] = previous;
      diagnostic.mockRestore();
    }
  });

  it('distinguishes TEST resolver guards and call without disclosing errors', async () => {
    const key = 'LEGACY_DESKTOP_TEST_CODEX_STATUS_DIAGNOSTIC';
    const previous = process.env[key];
    process.env[key] = '1';
    const diagnostic = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const native = { installCaptured: vi.fn(), readLatestVersion: vi.fn(async () => null),
        publishCapturedStatus: vi.fn() };
      const source = { sourceId: 'TEST', revision: 'TEST', sourceKind: 'captured' };
      const sources = { current: async () => source } as unknown as CapturedRuntimeSources;
      for (const [site, expected] of [
        ['before', 'resolve-guard-before'], ['call', 'resolve-call'], ['after', 'resolve-guard-after'],
      ] as const) {
        const secret = new Error('TEST private resolver error');
        let guardCalls = 0;
        const resolver: CapturedCodexResolver = {
          fingerprint: 'TEST', assertAuthority: () => {}, acceptAcquired: () => {},
          assertCurrent: () => { if (++guardCalls === (site === 'before' ? 5 : site === 'after' ? 6 : -1)) throw secret; },
          resolve: async () => { if (site === 'call') throw secret; return null; },
        };
        diagnostic.mockClear();
        await expect(new CapturedCodexRuntimeInstaller(native).getStatus({
          sources: Promise.resolve(sources), resolver,
        })).rejects.toBe(secret);
        expect(diagnostic).toHaveBeenCalledOnce();
        expect(JSON.parse(String(diagnostic.mock.calls[0]![0]))).toEqual({
          kind: 'TEST_CODEX_STATUS_PHASE', phase: expected,
        });
        expect(JSON.stringify(diagnostic.mock.calls)).not.toContain(secret.message);
      }
    } finally {
      if (previous === undefined) delete process.env[key]; else process.env[key] = previous;
      diagnostic.mockRestore();
    }
  });

  it('does not borrow an unaccepted candidate version on subsequent warm or cold status reads', async () => {
    const selected: RuntimeSourceSummary = {
      sourceId: 'a'.repeat(64),
      revision: 'b'.repeat(64),
      sourceKind: 'captured',
      profileId: 'TEST-original',
      configRevision: 'TEST-original',
      nativeExecutableDigest: runtimeSourceNativeExecutableDigest({
        path: path.join(tempRoot!, 'TEST-original-codex'),
        sha256: 'c'.repeat(64),
      }),
    };
    const sources: CapturedRuntimeSources = {
      current: vi.fn(async () => structuredClone(selected)),
      managementOriginal: vi.fn<CapturedRuntimeSources['managementOriginal']>(async () => {
        throw new Error('TEST unexpected management original');
      }),
      retained: async () => [structuredClone(selected)],
      recover: vi.fn(async () => null),
      refreshConfiguration: async () => {
        throw new Error('TEST wrong operation');
      },
      publish: vi.fn(async () => {
        throw new Error('TEST Host did not accept the installed candidate');
      }),
      lookup: vi.fn(async () => null),
    };
    const resolver: CapturedCodexResolver = {
      fingerprint: 'TEST-installed-candidate',
      assertAuthority: () => {},
      assertCurrent: () => {},
      acceptAcquired: () => {},
      resolve: async () => ({
        selection: {
          sourceKind: 'app-managed',
          nativeCli: {
            executable: {
              path: path.join(tempRoot!, 'TEST-unaccepted-codex'),
              sha256: 'd'.repeat(64),
            },
            version: '2.0.0',
          },
        },
        assertCurrent: async () => {},
      }),
    };
    const native = {
      installCaptured: vi.fn(),
      readLatestVersion: vi.fn(async () => '2.0.0'),
      publishCapturedStatus: vi.fn(),
    };
    const installer = new CapturedCodexRuntimeInstaller(native);
    const request = { sources: Promise.resolve(sources), resolver };
    await expect(installer.selectInstalled(request)).rejects.toThrow(
      'Codex selection could not be confirmed. The previous runtime is retained.'
    );
    const expected = {
      installed: false,
      latestVersion: '2.0.0',
      updateAvailable: false,
      source: 'captured-host',
      state: 'idle',
      sourceRevision: selected.revision,
    };
    expect(await installer.getStatus(request)).toEqual(expected);
    expect(await new CapturedCodexRuntimeInstaller(native).getStatus(request)).toEqual(expected);
    expect(await sources.current()).toEqual(selected);
    expect(sources.publish).toHaveBeenCalledTimes(1);
    expect(sources.lookup).toHaveBeenCalledTimes(1);
    expect(sources.recover).toHaveBeenCalledTimes(1);
    expect(native.installCaptured).not.toHaveBeenCalled();
    expect(execCliMock).not.toHaveBeenCalled();
  });

  it('retains a superseding manifest written while the captured publication is staging', async () => {
    const firstPackage = createRuntimePackage('A');
    stubPackageDownload(new Response(new Uint8Array(firstPackage.tarball)), firstPackage.tarball);
    const native = new CodexRuntimeInstallerService();
    const first = await native.install();
    expect(first.state).toBe('ready');
    if (!first.binaryPath) throw new Error('TEST original package has no binary path');
    const original = await snapshotRuntimePackage(first.binaryPath, firstPackage.files);
    const runtimeRoot = path.join(tempRoot!, 'data', 'runtimes', 'codex');
    const manifestPath = path.join(runtimeRoot, 'current.json');
    const superseding = `${JSON.stringify(
      {
        ...JSON.parse(await fs.readFile(manifestPath, 'utf8')),
        installedAt: 'TEST superseding manifest',
      },
      null,
      2
    )}\n`;
    let manifest = captureAppManagedCodexRuntime();
    const acceptAcquired = vi.fn((value: typeof manifest) => {
      manifest = value;
    });
    const onProgress = vi.fn<(status: CodexRuntimeStatus) => void>();
    const secondPackage = createRuntimePackage('B');
    const fetch = stubPackageDownload(
      new Response(new Uint8Array(secondPackage.tarball)),
      secondPackage.tarball
    );
    const originalWrite = fs.writeFile;
    let replaced = false;
    // Finish the real temporary write, then let another authority replace the
    // current pointer before the installer can publish its staged manifest.
    const write = vi.spyOn(fs, 'writeFile').mockImplementation(async (...args) => {
      await originalWrite(...args);
      if (
        !replaced &&
        typeof args[0] === 'string' &&
        path.dirname(args[0]) === runtimeRoot &&
        path.basename(args[0]).startsWith('.tmp.')
      ) {
        replaced = true;
        await originalWrite(manifestPath, superseding);
      }
    });
    try {
      await expect(
        native.installCaptured({
          assertCurrent: () => manifest.assertCurrent(),
          acceptAcquired,
          onProgress,
        })
      ).rejects.toThrow(
        'The original Codex executable or installation changed during verification.'
      );
    } finally {
      write.mockRestore();
    }
    expect(replaced).toBe(true);
    expect(await fs.readFile(manifestPath, 'utf8')).toBe(superseding);
    expect(resolveAppManagedCodexRuntimeBinaryPath()).toBe(first.binaryPath);
    expect(await snapshotRuntimePackage(first.binaryPath, firstPackage.files)).toEqual(original);
    expect(acceptAcquired).not.toHaveBeenCalled();
    expect(
      onProgress.mock.calls.some(
        ([status]) => status.state === 'ready' || status.progress?.phase === 'ready'
      )
    ).toBe(false);
    expect(
      (await fs.readdir(runtimeRoot)).filter((name) => /^(installing-|\.tmp\.)/.test(name))
    ).toEqual([]);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(execCliMock).toHaveBeenCalledTimes(2);
  });

  it.each(['verification', 'manifest-before-commit', 'manifest-after-commit'] as const)(
    'retains the original full package after %s failure without rolling back publication',
    async (stage) => {
      const firstPackage = createRuntimePackage('A');
      stubPackageDownload(new Response(new Uint8Array(firstPackage.tarball)), firstPackage.tarball);
      const feature = createCodexRuntimeInstallerFeature();
      const first = await feature.install();
      expect(first.state).toBe('ready');
      if (!first.binaryPath) throw new Error('TEST original package has no binary path');
      const original = await snapshotRuntimePackage(first.binaryPath, firstPackage.files);
      const runtimeRoot = path.join(tempRoot!, 'data', 'runtimes', 'codex');
      const manifestPath = path.join(runtimeRoot, 'current.json');
      const originalManifest = await fs.readFile(manifestPath, 'utf8');
      const secondPackage = createRuntimePackage('B');
      const fetch = stubPackageDownload(
        new Response(new Uint8Array(secondPackage.tarball)),
        secondPackage.tarball
      );
      const fault = Object.assign(new Error(`TEST ${stage}`), { code: 'EIO' });
      const originalRename = fs.rename;
      const originalOpen = fs.open;
      let manifestCommitted = false;
      let packageDirectory: string | null = null;
      // Only the selected filesystem boundary fails; extraction, rename and
      // atomic manifest publication otherwise use the real TEST filesystem.
      const rename = vi.spyOn(fs, 'rename').mockImplementation(async (source, target) => {
        if (target === manifestPath && stage === 'manifest-before-commit') throw fault;
        await originalRename(source, target);
        if (target === manifestPath) manifestCommitted = true;
        else if (typeof target === 'string') packageDirectory = target;
      });
      const open = vi.spyOn(fs, 'open').mockImplementation(async (...args) => {
        if (manifestCommitted && args[0] === runtimeRoot && stage === 'manifest-after-commit') {
          throw fault;
        }
        return originalOpen(...args);
      });
      try {
        if (stage === 'verification') execCliMock.mockRejectedValueOnce(fault);
        await expect(feature.install()).resolves.toMatchObject({
          installed: true,
          binaryPath: first.binaryPath,
          state: 'failed',
          error: fault.message,
        });
      } finally {
        rename.mockRestore();
        open.mockRestore();
      }
      expect(await snapshotRuntimePackage(first.binaryPath, firstPackage.files)).toEqual(original);
      expect(manifestCommitted).toBe(stage === 'manifest-after-commit');
      if (stage === 'manifest-after-commit') {
        expect(packageDirectory).not.toBeNull();
        const secondPath = path.join(packageDirectory!, secondPackage.files[0].relativePath);
        expect(resolveAppManagedCodexRuntimeBinaryPath()).toBe(secondPath);
        expect(JSON.parse(await fs.readFile(manifestPath, 'utf8'))).toMatchObject({
          schemaVersion: 1,
          binaryPath: secondPath,
        });
      } else {
        expect(await fs.readFile(manifestPath, 'utf8')).toBe(originalManifest);
        expect(resolveAppManagedCodexRuntimeBinaryPath()).toBe(first.binaryPath);
      }
      if (packageDirectory) {
        const retained = await snapshotRuntimePackage(
          path.join(packageDirectory, secondPackage.files[0].relativePath),
          secondPackage.files
        );
        expect(retained.files.map(({ bytes }) => bytes)).toEqual(
          secondPackage.files.map((file) => file.data)
        );
      } else {
        expect(stage).toBe('verification');
      }
      expect(
        (await fs.readdir(runtimeRoot)).filter((name) => /^(installing-|\.tmp\.)/.test(name))
      ).toEqual([]);
      expect(fetch).toHaveBeenCalledTimes(3);
      expect(execCliMock).toHaveBeenCalledTimes(2);
    }
  );

  it('rejects an advertised package above 192 MiB before reading its body', async () => {
    const getReader = vi.fn();
    stubPackageDownload({
      ok: true,
      headers: new Headers({
        'content-length': String(192 * 1024 * 1024 + 1),
      }),
      body: { getReader },
    });
    await expect(createCodexRuntimeInstallerFeature().install()).resolves.toMatchObject({
      installed: false,
      state: 'failed',
      error: 'Codex package is unexpectedly large',
    });
    expect(getReader).not.toHaveBeenCalled();
    expect(execCliMock).not.toHaveBeenCalled();
    expect(resolveAppManagedCodexRuntimeBinaryPath()).toBeNull();
  });

  it.each([undefined, '1'])(
    'rejects streamed bytes above 192 MiB despite missing/understated header %s',
    async (contentLength) => {
      // Reuse a single synthetic chunk; no network, full tarball or binary execution.
      const chunk = new Uint8Array(1024 * 1024);
      const read = vi.fn(async () => ({ done: false, value: chunk }));
      stubPackageDownload({
        ok: true,
        headers: new Headers(contentLength ? { 'content-length': contentLength } : {}),
        body: { getReader: () => ({ read }) },
      });
      await expect(createCodexRuntimeInstallerFeature().install()).resolves.toMatchObject({
        installed: false,
        state: 'failed',
        error: 'Codex package exceeded the maximum allowed download size',
      });
      expect(read).toHaveBeenCalledTimes(193);
      expect(execCliMock).not.toHaveBeenCalled();
      expect(resolveAppManagedCodexRuntimeBinaryPath()).toBeNull();
    }
  );

  it('returns the current app-managed Codex binary path only when manifest and binary exist', async () => {
    const binaryPath = path.join(
      tempRoot!,
      'data',
      'runtimes',
      'codex',
      'versions',
      '1.0.0-darwin-arm64',
      'aarch64-apple-darwin',
      'codex',
      'codex'
    );
    const manifestPath = path.join(tempRoot!, 'data', 'runtimes', 'codex', 'current.json');
    await mkdir(path.dirname(binaryPath), { recursive: true });
    await mkdir(path.dirname(manifestPath), { recursive: true });
    await writeFile(binaryPath, 'binary', { mode: 0o755 });
    await writeFile(
      manifestPath,
      `${JSON.stringify({
        schemaVersion: 1,
        rootVersion: '1.0.0',
        platformVersion: '1.0.0-darwin-arm64',
        platformTarget: 'aarch64-apple-darwin',
        binaryPath,
        integrity: 'sha512-test',
        installedAt: '2026-05-13T00:00:00.000Z',
      })}\n`,
      'utf8'
    );

    expect(resolveAppManagedCodexRuntimeBinaryPath()).toBe(binaryPath);
  });

  it('ignores a manifest whose binary path is missing', async () => {
    const manifestPath = path.join(tempRoot!, 'data', 'runtimes', 'codex', 'current.json');
    await mkdir(path.dirname(manifestPath), { recursive: true });
    await writeFile(
      manifestPath,
      `${JSON.stringify({
        schemaVersion: 1,
        rootVersion: '1.0.0',
        platformVersion: '1.0.0-darwin-arm64',
        platformTarget: 'aarch64-apple-darwin',
        binaryPath: path.join(tempRoot!, 'missing-codex'),
        integrity: 'sha512-test',
        installedAt: '2026-05-13T00:00:00.000Z',
      })}\n`,
      'utf8'
    );

    expect(resolveAppManagedCodexRuntimeBinaryPath()).toBeNull();
  });

  it('returns the verified app-managed binary path only when --version succeeds', async () => {
    const binaryPath = path.join(
      tempRoot!,
      'data',
      'runtimes',
      'codex',
      'versions',
      '1.0.0-darwin-arm64',
      'aarch64-apple-darwin',
      'codex',
      'codex'
    );
    const manifestPath = path.join(tempRoot!, 'data', 'runtimes', 'codex', 'current.json');
    await mkdir(path.dirname(binaryPath), { recursive: true });
    await mkdir(path.dirname(manifestPath), { recursive: true });
    await writeFile(binaryPath, 'binary', { mode: 0o755 });
    await writeFile(
      manifestPath,
      `${JSON.stringify({
        schemaVersion: 1,
        rootVersion: '1.0.0',
        platformVersion: '1.0.0-darwin-arm64',
        platformTarget: 'aarch64-apple-darwin',
        binaryPath,
        integrity: 'sha512-test',
        installedAt: '2026-05-13T00:00:00.000Z',
      })}\n`,
      'utf8'
    );

    await expect(resolveVerifiedAppManagedCodexRuntimeBinaryPath()).resolves.toBe(binaryPath);
    expect(execCliMock).toHaveBeenCalledWith(binaryPath, ['--version'], {
      timeout: 10_000,
      windowsHide: true,
    });

    execCliMock.mockRejectedValueOnce(new Error('broken binary'));

    await expect(resolveVerifiedAppManagedCodexRuntimeBinaryPath()).resolves.toBeNull();
  });

  describe.each(['status', 'resolver'] as const)('managed probe recovery via %s', (consumer) => {
    let binaryPath: string;
    let pathBinary: string;

    beforeEach(async () => {
      const runtimeRoot = path.join(tempRoot!, 'data', 'runtimes', 'codex');
      const pathBinDir = path.join(tempRoot!, 'path-bin');
      const executableName = process.platform === 'win32' ? 'codex.exe' : 'codex';
      binaryPath = path.join(runtimeRoot, executableName);
      pathBinary = path.join(pathBinDir, executableName);
      await mkdir(runtimeRoot, { recursive: true });
      await mkdir(pathBinDir, { recursive: true });
      await writeFile(binaryPath, 'managed fixture', { mode: 0o755 });
      await writeFile(pathBinary, 'PATH fixture', { mode: 0o755 });
      await writeFile(
        path.join(runtimeRoot, 'current.json'),
        JSON.stringify({
          schemaVersion: 1,
          rootVersion: '1.0.0',
          platformVersion: '1.0.0-darwin-arm64',
          platformTarget: 'aarch64-apple-darwin',
          binaryPath,
          integrity: 'sha512-test',
          installedAt: '2026-05-13T00:00:00.000Z',
        })
      );
      process.env.PATH = pathBinDir;
      buildMergedCliPathMock.mockReturnValue(pathBinDir);
    });

    const runProbe = () =>
      consumer === 'status'
        ? createCodexRuntimeInstallerFeature({
            resolveLatestVersion: async () => '1.0.0',
          }).getStatus()
        : resolveVerifiedAppManagedCodexRuntimeBinaryPath();

    const expectFinalFailureFallback = async () => {
      const result = await runProbe();
      if (consumer === 'status') {
        expect(result).toMatchObject({ installed: true, source: 'path', binaryPath: pathBinary });
      } else {
        expect(result).toBeNull();
      }
    };

    const timeoutError = () =>
      Object.assign(new Error(`Command timed out after 10000ms: ${binaryPath} --version`), {
        killed: true,
        signal: 'SIGTERM',
        stdout: 'secret stdout',
        stderr: 'secret stderr',
      });

    it.each(['execCli', 'ETIMEDOUT'])(
      'retries one %s timeout and retains managed Codex',
      async (kind) => {
        const error =
          kind === 'execCli'
            ? timeoutError()
            : Object.assign(new Error('secret error output'), { code: 'ETIMEDOUT' });
        execCliMock.mockRejectedValueOnce(error);

        const result = await runProbe();

        if (consumer === 'status') {
          expect(result).toMatchObject({
            installed: true,
            source: 'app-managed',
            binaryPath,
            state: 'ready',
          });
        } else {
          expect(result).toBe(binaryPath);
        }
        expect(execCliMock).toHaveBeenCalledTimes(2);
        expect(execCliMock).toHaveBeenNthCalledWith(2, binaryPath, ['--version'], {
          timeout: 10_000,
          windowsHide: true,
        });
        expect(managedProbeWarningMock).toHaveBeenCalledWith(
          'Managed Codex version probe failed',
          expect.objectContaining({ binaryPath, attempt: 1, timedOut: true, retrying: true })
        );
        expect(JSON.stringify(managedProbeWarningMock.mock.calls)).not.toContain('secret');
      }
    );

    it('stops after two timeouts and preserves the existing final-failure fallback', async () => {
      execCliMock.mockRejectedValueOnce(timeoutError()).mockRejectedValueOnce(timeoutError());

      await expectFinalFailureFallback();

      expect(execCliMock.mock.calls.filter(([candidate]) => candidate === binaryPath)).toHaveLength(
        2
      );
      expect(managedProbeWarningMock).toHaveBeenCalledTimes(2);
      expect(managedProbeWarningMock).toHaveBeenLastCalledWith(
        'Managed Codex version probe failed',
        expect.objectContaining({ attempt: 2, timedOut: true, retrying: false })
      );
    });

    it.each(['ENOENT', 'ENOEXEC', 1, 'ABORT_ERR'])(
      'does not retry a hard failure with code %s',
      async (code) => {
        execCliMock.mockRejectedValueOnce(
          Object.assign(new Error('secret error output'), { code, killed: true, signal: 'SIGTERM' })
        );

        await expectFinalFailureFallback();

        expect(
          execCliMock.mock.calls.filter(([candidate]) => candidate === binaryPath)
        ).toHaveLength(1);
        expect(managedProbeWarningMock).toHaveBeenCalledWith(
          'Managed Codex version probe failed',
          expect.objectContaining({ code, attempt: 1, timedOut: false, retrying: false })
        );
        expect(JSON.stringify(managedProbeWarningMock.mock.calls)).not.toContain('secret');
      }
    );
  });

  it('detects a PATH Codex binary from best-effort shell env when process PATH is cold', async () => {
    const binDir = path.join(tempRoot!, 'shell-bin');
    const coldPath = path.join(tempRoot!, 'cold-path');
    const executableName = process.platform === 'win32' ? 'codex.exe' : 'codex';
    const binaryPath = path.join(binDir, executableName);
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- test uses isolated temp dir
    await mkdir(binDir, { recursive: true });
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- test uses isolated temp dir
    await writeFile(binaryPath, 'binary');
    if (process.platform !== 'win32') {
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- test uses isolated temp dir
      await chmod(binaryPath, 0o755);
    }
    await mkdir(coldPath, { recursive: true });
    process.env.PATH = coldPath;
    buildMergedCliPathMock.mockReturnValue(coldPath);
    resolveInteractiveShellEnvBestEffortMock.mockResolvedValue({ PATH: binDir });

    const status = await createCodexRuntimeInstallerFeature({
      resolveLatestVersion: async () => '1.1.0',
    }).getStatus();

    expect(status).toMatchObject({
      installed: true,
      binaryPath,
      latestVersion: '1.1.0',
      updateAvailable: true,
      source: 'path',
      state: 'ready',
    });
    expect(resolveInteractiveShellEnvBestEffortMock).toHaveBeenCalledWith(
      expect.objectContaining({
        fallbackEnv: process.env,
        timeoutMs: 1_500,
      })
    );
  });

  it('keeps an installed PATH runtime usable when an update attempt fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const binDir = path.join(tempRoot!, 'path-bin');
    const executableName = process.platform === 'win32' ? 'codex.exe' : 'codex';
    const binaryPath = path.join(binDir, executableName);
    await mkdir(binDir, { recursive: true });
    await writeFile(binaryPath, 'binary');
    if (process.platform !== 'win32') {
      await chmod(binaryPath, 0o755);
    }
    process.env.PATH = binDir;
    buildMergedCliPathMock.mockReturnValue(binDir);
    const feature = createCodexRuntimeInstallerFeature({
      resolveLatestVersion: async () => '1.1.0',
    });

    await expect(feature.getStatus()).resolves.toMatchObject({
      installed: true,
      binaryPath,
      version: 'codex-cli 1.0.0',
      latestVersion: '1.1.0',
      updateAvailable: true,
    });

    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('registry offline')));

    await expect(feature.install()).resolves.toMatchObject({
      installed: true,
      binaryPath,
      version: 'codex-cli 1.0.0',
      latestVersion: '1.1.0',
      updateAvailable: true,
      source: 'path',
      state: 'failed',
      error: 'registry offline',
    });
  });
});

describe('CodexRuntimeInstallerService package safety helpers', () => {
  it('selects expected platform packages', () => {
    expect(
      getCodexRuntimePlatformCandidates('darwin', 'arm64').map(
        (item) => item.optionalDependencyName
      )
    ).toEqual(['@openai/codex-darwin-arm64']);
    expect(
      getCodexRuntimePlatformCandidates('darwin', 'x64').map((item) => item.vendorTarget)
    ).toEqual(['x86_64-apple-darwin']);
    expect(
      getCodexRuntimePlatformCandidates('linux', 'x64').map((item) => item.vendorTarget)
    ).toEqual(['x86_64-unknown-linux-musl']);
    expect(
      getCodexRuntimePlatformCandidates('linux', 'arm64').map((item) => item.vendorTarget)
    ).toEqual(['aarch64-unknown-linux-musl']);
    expect(
      getCodexRuntimePlatformCandidates('win32', 'x64').map((item) => item.vendorTarget)
    ).toEqual(['x86_64-pc-windows-msvc']);
    expect(
      getCodexRuntimePlatformCandidates('win32', 'arm64').map((item) => item.vendorTarget)
    ).toEqual(['aarch64-pc-windows-msvc']);
  });

  it('fails npm integrity mismatches', () => {
    const payload = Buffer.from('actual package');
    const wrongHash = createHash('sha512').update('different package').digest('base64');

    expect(() => verifyCodexRuntimePackageIntegrity(payload, `sha512-${wrongHash}`)).toThrow(
      'integrity check failed'
    );
  });

  it('extracts the full selected Codex vendor payload from the package tarball', () => {
    const tarball = createTarball([
      { name: 'package/vendor/other-target/codex/codex', data: 'wrong' },
      { name: 'package/vendor/aarch64-apple-darwin/codex/codex', data: 'codex-binary' },
      { name: 'package/vendor/aarch64-apple-darwin/path/rg', data: 'rg-binary' },
    ]);

    const files = extractCodexRuntimePackageFilesFromTarball(
      tarball,
      'aarch64-apple-darwin',
      'codex'
    );

    expect(files.map((file) => file.relativePath).sort((a, b) => a.localeCompare(b))).toEqual([
      'codex/codex',
      'path/rg',
    ]);
    expect(files.find((file) => file.relativePath === 'codex/codex')?.data.toString()).toBe(
      'codex-binary'
    );
  });

  it('extracts the current Codex platform package layout', () => {
    const tarball = createTarball([
      { name: 'package/vendor/x86_64-unknown-linux-musl/bin/codex', data: 'codex-binary' },
      { name: 'package/vendor/x86_64-unknown-linux-musl/codex-path/rg', data: 'rg-binary' },
      { name: 'package/vendor/x86_64-unknown-linux-musl/codex-resources/bwrap', data: 'bwrap' },
    ]);

    const files = extractCodexRuntimePackageFilesFromTarball(
      tarball,
      'x86_64-unknown-linux-musl',
      'codex'
    );

    expect(files.map((file) => file.relativePath).sort((a, b) => a.localeCompare(b))).toEqual([
      'bin/codex',
      'codex-path/rg',
      'codex-resources/bwrap',
    ]);
    expect(files.find((file) => file.relativePath === 'bin/codex')?.data.toString()).toBe(
      'codex-binary'
    );
  });

  it('rejects tar path traversal before extraction', () => {
    const tarball = createTarball([
      { name: '../codex', data: 'unsafe' },
      { name: 'package/vendor/aarch64-apple-darwin/codex/codex', data: 'right' },
    ]);

    expect(() =>
      extractCodexRuntimePackageFilesFromTarball(tarball, 'aarch64-apple-darwin', 'codex')
    ).toThrow('Unsafe Codex package tar entry');
  });
});
