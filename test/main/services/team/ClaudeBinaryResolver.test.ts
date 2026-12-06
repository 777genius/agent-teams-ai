// @vitest-environment node
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PathLike } from 'fs';

const mockBuildMergedCliPath = vi.fn<(binaryPath: string | null) => string>();
const mockGetShellPreferredHome = vi.fn<() => string>();
const mockGetClaudeBasePath = vi.fn<() => string>();
const mockResolveInteractiveShellEnvBestEffort =
  vi.fn<(options?: unknown) => Promise<NodeJS.ProcessEnv>>();
const mockGetConfiguredCliFlavor = vi.fn<() => 'claude' | 'agent_teams_orchestrator'>();
const mockGetDoctorInvokedCandidates = vi.fn<(commandName: string) => Promise<string[]>>();
const mockResolveBuiltinClaudeBinary = vi.fn();

const accessMock = vi.fn<(filePath: PathLike, mode?: number) => Promise<void>>();
const statMock = vi.fn<(filePath: PathLike) => Promise<{ isFile: () => boolean }>>();

vi.mock('@main/utils/cliPathMerge', () => ({
  buildMergedCliPath: (binaryPath: string | null) => mockBuildMergedCliPath(binaryPath),
}));

vi.mock('@main/utils/shellEnv', () => ({
  getShellPreferredHome: () => mockGetShellPreferredHome(),
  resolveInteractiveShellEnvBestEffort: (options?: unknown) =>
    mockResolveInteractiveShellEnvBestEffort(options),
}));

vi.mock('@main/utils/pathDecoder', () => ({
  getClaudeBasePath: () => mockGetClaudeBasePath(),
}));

vi.mock('@main/services/team/cliFlavor', () => ({
  getConfiguredCliFlavor: () => mockGetConfiguredCliFlavor(),
}));

vi.mock('@main/services/team/ClaudeDoctorProbe', () => ({
  getDoctorInvokedCandidates: (commandName: string) => mockGetDoctorInvokedCandidates(commandName),
}));
vi.mock('@main/services/infrastructure/builtinClaudeBinary', () => ({
  resolveBuiltinClaudeBinary: () => mockResolveBuiltinClaudeBinary(),
}));

vi.mock('fs', () => ({
  default: {
    constants: { X_OK: 1 },
    promises: {
      access: (filePath: PathLike, mode?: number) => accessMock(filePath, mode),
      stat: (filePath: PathLike) => statMock(filePath),
    },
  },
  constants: { X_OK: 1 },
  promises: {
    access: (filePath: PathLike, mode?: number) => accessMock(filePath, mode),
    stat: (filePath: PathLike) => statMock(filePath),
  },
}));

describe('ClaudeBinaryResolver', () => {
  const originalPlatform = process.platform;
  const originalCwd = process.cwd;
  const originalResourcesPath = process.resourcesPath;
  const workspaceRoot = '/Users/belief/dev/projects/claude/claude_team_runtime';

  beforeEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    mockResolveBuiltinClaudeBinary.mockResolvedValue(null);
    mockBuildMergedCliPath.mockReturnValue(['/usr/local/bin', '/usr/bin'].join(path.delimiter));
    mockGetShellPreferredHome.mockReturnValue('/Users/tester');
    mockGetClaudeBasePath.mockReturnValue('/Users/tester/.claude');
    mockResolveInteractiveShellEnvBestEffort.mockResolvedValue({});
    mockGetConfiguredCliFlavor.mockReturnValue('agent_teams_orchestrator');
    mockGetDoctorInvokedCandidates.mockResolvedValue([]);
    Object.defineProperty(process, 'platform', {
      value: 'darwin',
      configurable: true,
      writable: true,
    });
    process.cwd = vi.fn(() => workspaceRoot);
    Object.defineProperty(process, 'resourcesPath', {
      value: '/Applications/Agent Teams AI.app/Contents/Resources',
      configurable: true,
      writable: true,
    });
    vi.stubEnv('CLAUDE_CLI_PATH', undefined);
    vi.stubEnv('CLAUDE_AGENT_TEAMS_ORCHESTRATOR_CLI_PATH', undefined);
  });

  afterEach(() => {
    Object.defineProperty(process, 'platform', {
      value: originalPlatform,
      configurable: true,
      writable: true,
    });
    process.cwd = originalCwd;
    Object.defineProperty(process, 'resourcesPath', {
      value: originalResourcesPath,
      configurable: true,
      writable: true,
    });
    vi.unstubAllEnvs();
  });

  it('uses the SDK executable for native Claude when no user CLI exists', async () => {
    accessMock.mockRejectedValue(new Error('ENOENT'));
    mockResolveBuiltinClaudeBinary.mockResolvedValue({
      path: '/app/sdk/claude',
      sdkVersion: '0.3.305',
    });
    const { ClaudeBinaryResolver } = await import('@main/services/team/ClaudeBinaryResolver');
    await expect(ClaudeBinaryResolver.resolveNative()).resolves.toBe('/app/sdk/claude');
    expect(mockResolveBuiltinClaudeBinary).toHaveBeenCalledTimes(1);
  });

  it('keeps the user native CLI ahead of the SDK executable', async () => {
    const userCli = path.join('/usr/local/bin', 'claude');
    accessMock.mockImplementation((file) =>
      file === userCli ? Promise.resolve() : Promise.reject(new Error('ENOENT'))
    );
    mockResolveBuiltinClaudeBinary.mockResolvedValue({
      path: '/app/sdk/claude',
      sdkVersion: '0.3.305',
    });
    const { ClaudeBinaryResolver } = await import('@main/services/team/ClaudeBinaryResolver');
    await expect(ClaudeBinaryResolver.resolveNative()).resolves.toBe(userCli);
    expect(mockResolveBuiltinClaudeBinary).not.toHaveBeenCalled();
  });

  it('ignores legacy CLAUDE_CLI_PATH when the bundled orchestrator is available', async () => {
    const legacyBinary = '/test/legacy-claude';
    const expectedBinary = path.join(process.resourcesPath, 'runtime', 'claude-multimodel');
    vi.stubEnv('CLAUDE_CLI_PATH', legacyBinary);

    accessMock.mockImplementation((filePath) => {
      if (filePath === legacyBinary || filePath === expectedBinary) return Promise.resolve();
      return Promise.reject(new Error('ENOENT'));
    });

    const { ClaudeBinaryResolver } = await import('@main/services/team/ClaudeBinaryResolver');
    ClaudeBinaryResolver.clearCache();

    await expect(ClaudeBinaryResolver.resolve()).resolves.toBe(expectedBinary);
    expect(accessMock).not.toHaveBeenCalledWith(legacyBinary, 1);
    expect(mockResolveInteractiveShellEnvBestEffort).not.toHaveBeenCalled();
  });

  it('fails closed when only a legacy Claude binary is available', async () => {
    const legacyBinary = '/test/legacy-claude';
    vi.stubEnv('CLAUDE_CLI_PATH', legacyBinary);
    const pathClaudeBinary = path.join('/usr/local/bin', 'claude');

    accessMock.mockImplementation((filePath) => {
      if (filePath === legacyBinary || filePath === pathClaudeBinary) return Promise.resolve();
      return Promise.reject(new Error('ENOENT'));
    });

    const { ClaudeBinaryResolver } = await import('@main/services/team/ClaudeBinaryResolver');
    ClaudeBinaryResolver.clearCache();

    await expect(ClaudeBinaryResolver.resolve()).resolves.toBeNull();
    expect(accessMock).not.toHaveBeenCalledWith(legacyBinary, 1);
    expect(accessMock).not.toHaveBeenCalledWith(pathClaudeBinary, 1);
    expect(mockGetDoctorInvokedCandidates).toHaveBeenCalledWith('claude-multimodel');
  });

  it.each(['/test/new-runtime', null])(
    'does not join or cache an obsolete lookup after invalidation to %s',
    async (nextBinary) => {
      let releaseOld!: () => void;
      const pending = new Promise<void>((resolve) => {
        releaseOld = resolve;
      });
      accessMock.mockImplementation(async (filePath) => {
        if (filePath === '/test/old-runtime') return pending;
        if (filePath === '/test/new-runtime') return;
        throw new Error('ENOENT');
      });
      const { ClaudeBinaryResolver } = await import('@main/services/team/ClaudeBinaryResolver');
      vi.stubEnv('CLAUDE_AGENT_TEAMS_ORCHESTRATOR_CLI_PATH', '/test/old-runtime');
      const old = ClaudeBinaryResolver.resolve();
      ClaudeBinaryResolver.clearCache();
      vi.stubEnv('CLAUDE_AGENT_TEAMS_ORCHESTRATOR_CLI_PATH', nextBinary ?? '/test/missing-runtime');
      await expect(ClaudeBinaryResolver.resolve()).resolves.toBe(nextBinary);
      releaseOld();
      await expect(old).resolves.toBe('/test/old-runtime');
      await expect(ClaudeBinaryResolver.resolve()).resolves.toBe(nextBinary);
    }
  );

  it('prefers the dedicated CLAUDE_AGENT_TEAMS_ORCHESTRATOR_CLI_PATH override', async () => {
    vi.stubEnv('CLAUDE_CLI_PATH', '/test/legacy-claude');
    const expectedBinary = '/Users/belief/dev/projects/claude/agent_teams_orchestrator/cli-dev';
    vi.stubEnv('CLAUDE_AGENT_TEAMS_ORCHESTRATOR_CLI_PATH', expectedBinary);

    accessMock.mockImplementation((filePath) => {
      if (filePath === expectedBinary) {
        return Promise.resolve();
      }
      return Promise.reject(Object.assign(new Error('ENOENT'), { code: 'ENOENT' }));
    });

    const { ClaudeBinaryResolver } = await import('@main/services/team/ClaudeBinaryResolver');
    ClaudeBinaryResolver.clearCache();

    await expect(ClaudeBinaryResolver.resolve()).resolves.toBe(expectedBinary);
    expect(accessMock).toHaveBeenCalledWith(expectedBinary, 1);
    expect(mockResolveInteractiveShellEnvBestEffort).not.toHaveBeenCalled();
  });

  it('does not wait for shell env before using an explicit absolute runtime override', async () => {
    const expectedBinary = '/Users/belief/dev/projects/claude/agent_teams_orchestrator/cli-dev';
    vi.stubEnv('CLAUDE_AGENT_TEAMS_ORCHESTRATOR_CLI_PATH', expectedBinary);
    mockResolveInteractiveShellEnvBestEffort.mockRejectedValue(
      new Error('shell env should not be needed')
    );

    accessMock.mockImplementation((filePath) => {
      if (filePath === expectedBinary) {
        return Promise.resolve();
      }
      return Promise.reject(Object.assign(new Error('ENOENT'), { code: 'ENOENT' }));
    });

    const { ClaudeBinaryResolver } = await import('@main/services/team/ClaudeBinaryResolver');
    ClaudeBinaryResolver.clearCache();

    await expect(ClaudeBinaryResolver.resolve()).resolves.toBe(expectedBinary);
    expect(mockResolveInteractiveShellEnvBestEffort).not.toHaveBeenCalled();
  });

  it('resolves extensionless Windows explicit overrides to a real executable file first', async () => {
    Object.defineProperty(process, 'platform', {
      value: 'win32',
      configurable: true,
      writable: true,
    });
    mockGetConfiguredCliFlavor.mockReturnValue('claude');
    vi.stubEnv('PATHEXT', '.EXE;.CMD');
    vi.stubEnv('CLAUDE_CLI_PATH', 'C:\\Tools\\claude');
    const expectedBinary = 'C:\\Tools\\claude.exe';

    statMock.mockImplementation((filePath) => {
      if (filePath === expectedBinary) {
        return Promise.resolve({ isFile: () => true });
      }
      return Promise.reject(Object.assign(new Error('ENOENT'), { code: 'ENOENT' }));
    });

    const { ClaudeBinaryResolver } = await import('@main/services/team/ClaudeBinaryResolver');
    ClaudeBinaryResolver.clearCache();

    await expect(ClaudeBinaryResolver.resolve()).resolves.toBe(expectedBinary);
    expect(statMock.mock.calls[0]?.[0]).toBe(expectedBinary);
  });

  it('ignores the dedicated orchestrator overrides when Claude flavor is selected', async () => {
    vi.stubEnv(
      'CLAUDE_AGENT_TEAMS_ORCHESTRATOR_CLI_PATH',
      '/Users/belief/dev/projects/claude/agent_teams_orchestrator/cli-dev'
    );
    mockGetConfiguredCliFlavor.mockReturnValue('claude');
    const expectedBinary = path.join('/usr/local/bin', 'claude');

    accessMock.mockImplementation((filePath) => {
      if (filePath === expectedBinary) {
        return Promise.resolve();
      }
      return Promise.reject(Object.assign(new Error('ENOENT'), { code: 'ENOENT' }));
    });

    const { ClaudeBinaryResolver } = await import('@main/services/team/ClaudeBinaryResolver');
    ClaudeBinaryResolver.clearCache();

    await expect(ClaudeBinaryResolver.resolve()).resolves.toBe(expectedBinary);
    expect(accessMock).toHaveBeenCalledWith(expectedBinary, 1);
  });

  it('falls back to claude-multimodel on PATH for agent_teams_orchestrator runtime', async () => {
    const expectedBinary = path.join('/usr/local/bin', 'claude-multimodel');

    accessMock.mockImplementation((filePath) => {
      if (filePath === expectedBinary) {
        return Promise.resolve();
      }
      return Promise.reject(Object.assign(new Error('ENOENT'), { code: 'ENOENT' }));
    });

    const { ClaudeBinaryResolver } = await import('@main/services/team/ClaudeBinaryResolver');
    ClaudeBinaryResolver.clearCache();

    await expect(ClaudeBinaryResolver.resolve()).resolves.toBe(expectedBinary);
    expect(mockResolveInteractiveShellEnvBestEffort).toHaveBeenCalledWith(
      expect.objectContaining({
        timeoutMs: 1_500,
        fallbackEnv: process.env,
        background: false,
      })
    );
    expect(accessMock).toHaveBeenCalledWith(expectedBinary, 1);
  });

  it('prefers the bundled runtime binary for packaged agent_teams_orchestrator builds', async () => {
    const expectedBinary = path.join(
      '/Applications/Agent Teams AI.app/Contents/Resources',
      'runtime',
      'claude-multimodel'
    );

    accessMock.mockImplementation((filePath) => {
      if (filePath === expectedBinary) {
        return Promise.resolve();
      }
      return Promise.reject(Object.assign(new Error('ENOENT'), { code: 'ENOENT' }));
    });

    const { ClaudeBinaryResolver } = await import('@main/services/team/ClaudeBinaryResolver');
    ClaudeBinaryResolver.clearCache();

    await expect(ClaudeBinaryResolver.resolve()).resolves.toBe(expectedBinary);
    expect(accessMock).toHaveBeenCalledWith(expectedBinary, 1);
    expect(mockResolveInteractiveShellEnvBestEffort).not.toHaveBeenCalled();
  });

  it('finds npm-local Claude install in the vendor bin directory', async () => {
    mockGetConfiguredCliFlavor.mockReturnValue('claude');
    const expectedBinary = path.join(
      '/Users/tester/.claude',
      'local',
      'node_modules',
      '.bin',
      'claude'
    );

    accessMock.mockImplementation((filePath) => {
      if (filePath === expectedBinary) {
        return Promise.resolve();
      }
      return Promise.reject(Object.assign(new Error('ENOENT'), { code: 'ENOENT' }));
    });

    const { ClaudeBinaryResolver } = await import('@main/services/team/ClaudeBinaryResolver');
    ClaudeBinaryResolver.clearCache();

    await expect(ClaudeBinaryResolver.resolve()).resolves.toBe(expectedBinary);
    expect(accessMock).toHaveBeenCalledWith(expectedBinary, 1);
  });

  it('falls back to the doctor Invoked path when normal resolution misses the CLI', async () => {
    mockGetConfiguredCliFlavor.mockReturnValue('claude');
    mockGetDoctorInvokedCandidates.mockResolvedValue([
      '/Users/tester/.local/share/claude/versions/2.1.101',
    ]);
    const expectedBinary = '/Users/tester/.local/share/claude/versions/2.1.101';

    accessMock.mockImplementation((filePath) => {
      if (filePath === expectedBinary) {
        return Promise.resolve();
      }
      return Promise.reject(Object.assign(new Error('ENOENT'), { code: 'ENOENT' }));
    });

    const { ClaudeBinaryResolver } = await import('@main/services/team/ClaudeBinaryResolver');
    ClaudeBinaryResolver.clearCache();

    await expect(ClaudeBinaryResolver.resolve()).resolves.toBe(expectedBinary);
    expect(mockGetDoctorInvokedCandidates).toHaveBeenCalledWith('claude');
    expect(accessMock).toHaveBeenCalledWith(expectedBinary, 1);
  });
});
