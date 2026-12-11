import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ensureOpenCodeBridgeRuntimeBinaryEnv } from '../../../../src/main/services/runtime/openCodeBridgeRuntimeEnv';
import { setAppDataBasePath } from '../../../../src/main/utils/pathDecoder';

describe('ensureOpenCodeBridgeRuntimeBinaryEnv', () => {
  let tempDir: string | null = null;

  beforeEach(async () => {
    tempDir = await mkdtemp(path.join(os.tmpdir(), 'opencode-bridge-runtime-env-'));
    setAppDataBasePath(tempDir);
  });

  afterEach(async () => {
    setAppDataBasePath(null);
    if (tempDir) {
      await rm(tempDir, { recursive: true, force: true });
      tempDir = null;
    }
  });

  async function writeExecutable(relativePath: string): Promise<string> {
    const binaryPath = path.join(tempDir!, relativePath);
    await mkdir(path.dirname(binaryPath), { recursive: true });
    await writeFile(binaryPath, 'binary', { mode: 0o755 });
    return binaryPath;
  }

  // Fresh bridge children must avoid the cold-install audit stall before either
  // binary-selection path returns. The parent process keeps its own npm policy.
  it.each([false, true])(
    'defaults both child audits off (refresh=%s)',
    async (refreshAutoResolvedBinary) => {
      const binaryPath = await writeExecutable('native-opencode');
      const targetEnv: NodeJS.ProcessEnv = { OPENCODE_BIN_PATH: binaryPath };
      const bridgeEnv: NodeJS.ProcessEnv = {};
      const inheritedAudit = Object.entries(process.env).filter(
        ([key]) => key.toUpperCase() === 'NPM_CONFIG_AUDIT'
      );

      await ensureOpenCodeBridgeRuntimeBinaryEnv({
        targetEnv,
        bridgeEnv,
        refreshAutoResolvedBinary,
        resolveVerifiedOpenCodeRuntimeBinaryPath: () => Promise.resolve(binaryPath),
      });

      expect(targetEnv.npm_config_audit).toBe('false');
      expect(bridgeEnv.npm_config_audit).toBe('false');
      expect(
        Object.entries(process.env).filter(([key]) => key.toUpperCase() === 'NPM_CONFIG_AUDIT')
      ).toEqual(inheritedAudit);
    }
  );

  // Each child retains its own explicit audit choice, including Windows casing.
  // An override in one child must not prevent the other child's default.
  it.each([
    [{ NPM_CONFIG_AUDIT: 'true' }, {}, { NPM_CONFIG_AUDIT: 'true' }, { npm_config_audit: 'false' }],
    [{}, { NPM_CONFIG_AUDIT: 'true' }, { npm_config_audit: 'false' }, { NPM_CONFIG_AUDIT: 'true' }],
    [
      { npm_config_audit: 'false' },
      {},
      { npm_config_audit: 'false' },
      { npm_config_audit: 'false' },
    ],
    [
      {},
      { npm_config_audit: 'false' },
      { npm_config_audit: 'false' },
      { npm_config_audit: 'false' },
    ],
    [
      { NpM_Config_AuDiT: 'true' },
      { NPM_CONFIG_AUDIT: 'false' },
      { NpM_Config_AuDiT: 'true' },
      { NPM_CONFIG_AUDIT: 'false' },
    ],
    [
      { npm_config_audit: 'false' },
      { NpM_Config_AuDiT: 'true' },
      { npm_config_audit: 'false' },
      { NpM_Config_AuDiT: 'true' },
    ],
  ])(
    'preserves independent explicit audit choices %#',
    async (targetAudit, bridgeAudit, expectedTarget, expectedBridge) => {
      const binaryPath = await writeExecutable('native-opencode');
      const targetEnv: NodeJS.ProcessEnv = { OPENCODE_BIN_PATH: binaryPath, ...targetAudit };
      const bridgeEnv: NodeJS.ProcessEnv = { ...bridgeAudit };
      const inheritedAudit = Object.entries(process.env).filter(
        ([key]) => key.toUpperCase() === 'NPM_CONFIG_AUDIT'
      );

      await ensureOpenCodeBridgeRuntimeBinaryEnv({
        targetEnv,
        bridgeEnv,
        resolveVerifiedOpenCodeRuntimeBinaryPath: () => Promise.resolve(binaryPath),
      });

      expect(
        Object.fromEntries(
          Object.entries(targetEnv).filter(([key]) => key.toUpperCase() === 'NPM_CONFIG_AUDIT')
        )
      ).toEqual(expectedTarget);
      expect(
        Object.fromEntries(
          Object.entries(bridgeEnv).filter(([key]) => key.toUpperCase() === 'NPM_CONFIG_AUDIT')
        )
      ).toEqual(expectedBridge);
      expect(
        Object.entries(process.env).filter(([key]) => key.toUpperCase() === 'NPM_CONFIG_AUDIT')
      ).toEqual(inheritedAudit);
    }
  );

  it('does not rewrap a verified standalone V2 while refreshing owned bridge environments', async () => {
    const native = await writeExecutable('standalone.exe');
    await writeExecutable('runtime/opencode-console/opencode.exe');
    const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform')!;
    const originalResources = Object.getOwnPropertyDescriptor(process, 'resourcesPath');
    Object.defineProperty(process, 'platform', { value: 'win32', configurable: true });
    Object.defineProperty(process, 'resourcesPath', { value: tempDir, configurable: true });
    const targetEnv: NodeJS.ProcessEnv = { OPENCODE_CONSOLE_WRAPPER_TARGET: '/TEST/stale' };
    const bridgeEnv: NodeJS.ProcessEnv = {};
    const verify = vi.fn((candidate: string, generation?: 'v1' | 'v2') =>
      Promise.resolve(candidate === native && generation === 'v2')
    );
    try {
      await ensureOpenCodeBridgeRuntimeBinaryEnv({
        targetEnv,
        bridgeEnv,
        refreshAutoResolvedBinary: true,
        resolveVerifiedOpenCodeRuntimeBinaryPath: () => Promise.resolve(native),
        isSupportedOpenCodeRuntimeBinaryPath: verify,
      });
      expect(targetEnv.CLAUDE_MULTIMODEL_OPENCODE_BIN_PATH).toBe(native);
      expect(bridgeEnv.CLAUDE_MULTIMODEL_OPENCODE_BIN_PATH).toBe(native);
      expect(targetEnv.OPENCODE_CONSOLE_WRAPPER_TARGET).toBeUndefined();
      expect(verify).toHaveBeenCalledWith(native, 'v2');
    } finally {
      Object.defineProperty(process, 'platform', originalPlatform);
      if (originalResources) Object.defineProperty(process, 'resourcesPath', originalResources);
      else Reflect.deleteProperty(process, 'resourcesPath');
    }
  });

  it('makes an app-managed OpenCode binary visible to PATH-based bridge inventory', async () => {
    const binaryPath = path.join(process.cwd(), 'managed opencode', 'bin', 'opencode');
    const env: NodeJS.ProcessEnv = {
      PATH: ['/usr/bin', '/bin'].join(path.delimiter),
    };

    await ensureOpenCodeBridgeRuntimeBinaryEnv({
      targetEnv: env,
      resolveVerifiedOpenCodeRuntimeBinaryPath: () => Promise.resolve(binaryPath),
    });

    expect(env.CLAUDE_MULTIMODEL_OPENCODE_BIN_PATH).toBe(binaryPath);
    expect(env.OPENCODE_BIN_PATH).toBe(binaryPath);
    expect(env.PATH?.split(path.delimiter)).toEqual([path.dirname(binaryPath), '/usr/bin', '/bin']);
  });

  it('recovers when managed OpenCode is installed after the bridge base env was created', async () => {
    const binaryPath = path.join(process.cwd(), 'late managed opencode', 'opencode');
    const bridgeEnv: NodeJS.ProcessEnv = {
      PATH: ['/usr/bin', '/bin'].join(path.delimiter),
    };
    const resolver = vi.fn<() => Promise<string | null>>().mockResolvedValueOnce(null);

    await ensureOpenCodeBridgeRuntimeBinaryEnv({
      targetEnv: bridgeEnv,
      bridgeEnv,
      resolveVerifiedOpenCodeRuntimeBinaryPath: resolver,
    });

    expect(bridgeEnv.CLAUDE_MULTIMODEL_OPENCODE_BIN_PATH).toBeUndefined();

    resolver.mockResolvedValueOnce(binaryPath);
    const commandEnv = { ...bridgeEnv };
    await ensureOpenCodeBridgeRuntimeBinaryEnv({
      targetEnv: commandEnv,
      bridgeEnv,
      resolveVerifiedOpenCodeRuntimeBinaryPath: resolver,
    });

    expect(commandEnv.CLAUDE_MULTIMODEL_OPENCODE_BIN_PATH).toBe(binaryPath);
    expect(commandEnv.OPENCODE_BIN_PATH).toBe(binaryPath);
    expect(commandEnv.PATH?.split(path.delimiter)[0]).toBe(path.dirname(binaryPath));
    expect(bridgeEnv.CLAUDE_MULTIMODEL_OPENCODE_BIN_PATH).toBe(binaryPath);
    expect(bridgeEnv.OPENCODE_BIN_PATH).toBe(binaryPath);
    expect(bridgeEnv.PATH?.split(path.delimiter)[0]).toBe(path.dirname(binaryPath));
  });

  it('uses the newly installed managed binary on the next command without keeping the old override', async () => {
    const oldBinary = await writeExecutable('versions/1.17.18/opencode');
    const newBinary = await writeExecutable('versions/1.18.32/opencode');
    const bridgeEnv: NodeJS.ProcessEnv = { PATH: '/usr/bin' };
    const resolver = vi
      .fn<() => Promise<string | null>>()
      .mockResolvedValueOnce(oldBinary)
      .mockResolvedValueOnce(newBinary);

    await ensureOpenCodeBridgeRuntimeBinaryEnv({
      targetEnv: bridgeEnv,
      bridgeEnv,
      resolveVerifiedOpenCodeRuntimeBinaryPath: resolver,
      refreshAutoResolvedBinary: true,
    });
    expect(bridgeEnv.CLAUDE_MULTIMODEL_OPENCODE_BIN_PATH).toBe(oldBinary);

    const commandEnv = { ...bridgeEnv };
    await ensureOpenCodeBridgeRuntimeBinaryEnv({
      targetEnv: commandEnv,
      bridgeEnv,
      resolveVerifiedOpenCodeRuntimeBinaryPath: resolver,
      refreshAutoResolvedBinary: true,
    });

    expect(resolver).toHaveBeenCalledTimes(2);
    expect(commandEnv.CLAUDE_MULTIMODEL_OPENCODE_BIN_PATH).toBe(newBinary);
    expect(commandEnv.OPENCODE_BIN_PATH).toBe(newBinary);
    expect(commandEnv.PATH?.split(path.delimiter)[0]).toBe(path.dirname(newBinary));
    expect(bridgeEnv.CLAUDE_MULTIMODEL_OPENCODE_BIN_PATH).toBe(newBinary);
  });

  it('honors a legacy OpenCode binary override already present in the command env', async () => {
    const binaryPath = await writeExecutable('legacy-opencode');
    const env: NodeJS.ProcessEnv = {
      OPENCODE_BIN_PATH: binaryPath,
      PATH: '/usr/bin',
    };
    const resolver = vi.fn<() => Promise<string | null>>();

    await ensureOpenCodeBridgeRuntimeBinaryEnv({
      targetEnv: env,
      resolveVerifiedOpenCodeRuntimeBinaryPath: resolver,
    });

    expect(resolver).not.toHaveBeenCalled();
    expect(env.CLAUDE_MULTIMODEL_OPENCODE_BIN_PATH).toBe(binaryPath);
    expect(env.OPENCODE_BIN_PATH).toBe(binaryPath);
    expect(env.PATH?.split(path.delimiter)[0]).toBe(path.dirname(binaryPath));
  });

  it('replaces an existing but unsupported OpenCode override with the verified runtime', async () => {
    const unsupportedBinaryPath = await writeExecutable('old-opencode');
    const verifiedBinaryPath = await writeExecutable('managed-opencode');
    const env: NodeJS.ProcessEnv = {
      OPENCODE_BIN_PATH: unsupportedBinaryPath,
      PATH: '/usr/bin',
    };
    const resolver = vi.fn<() => Promise<string | null>>().mockResolvedValue(verifiedBinaryPath);
    const validator = vi.fn<(binaryPath: string) => Promise<boolean>>().mockResolvedValue(false);
    const onWarning = vi.fn();

    await ensureOpenCodeBridgeRuntimeBinaryEnv({
      targetEnv: env,
      resolveVerifiedOpenCodeRuntimeBinaryPath: resolver,
      isSupportedOpenCodeRuntimeBinaryPath: validator,
      onWarning,
    });

    expect(validator).toHaveBeenCalledWith(unsupportedBinaryPath);
    expect(resolver).toHaveBeenCalledTimes(1);
    expect(env.CLAUDE_MULTIMODEL_OPENCODE_BIN_PATH).toBe(verifiedBinaryPath);
    expect(env.OPENCODE_BIN_PATH).toBe(verifiedBinaryPath);
    expect(onWarning).toHaveBeenCalledWith(
      `[OpenCode] Ignoring unsupported runtime binary override: ${unsupportedBinaryPath}`
    );
  });

  it('refreshes the managed binary after rejecting an unsupported explicit override', async () => {
    const unsupportedBinary = await writeExecutable('override/opencode');
    const oldManagedBinary = await writeExecutable('versions/1.17.18/opencode');
    const newManagedBinary = await writeExecutable('versions/1.18.32/opencode');
    const bridgeEnv: NodeJS.ProcessEnv = { OPENCODE_BIN_PATH: unsupportedBinary };
    const resolver = vi
      .fn<() => Promise<string | null>>()
      .mockResolvedValueOnce(oldManagedBinary)
      .mockResolvedValueOnce(newManagedBinary);
    let explicitOverrideActive = true;
    const onOverrideRejected = vi.fn(() => {
      explicitOverrideActive = false;
    });

    await ensureOpenCodeBridgeRuntimeBinaryEnv({
      targetEnv: bridgeEnv,
      resolveVerifiedOpenCodeRuntimeBinaryPath: resolver,
      isSupportedOpenCodeRuntimeBinaryPath: () => Promise.resolve(false),
      refreshAutoResolvedBinary: !explicitOverrideActive,
      onOverrideRejected,
    });

    expect(onOverrideRejected).toHaveBeenCalledOnce();
    expect(bridgeEnv.OPENCODE_BIN_PATH).toBe(oldManagedBinary);
    const commandEnv = { ...bridgeEnv };
    await ensureOpenCodeBridgeRuntimeBinaryEnv({
      targetEnv: commandEnv,
      bridgeEnv,
      resolveVerifiedOpenCodeRuntimeBinaryPath: resolver,
      refreshAutoResolvedBinary: !explicitOverrideActive,
    });

    expect(resolver).toHaveBeenCalledTimes(2);
    expect(commandEnv.OPENCODE_BIN_PATH).toBe(newManagedBinary);
    expect(bridgeEnv.OPENCODE_BIN_PATH).toBe(newManagedBinary);
  });

  it('normalizes a relative OpenCode binary override before exposing it to the bridge', async () => {
    const binaryPath = await writeExecutable('relative-opencode');
    const relativeBinaryPath = path.relative(process.cwd(), binaryPath);
    const env: NodeJS.ProcessEnv = {
      OPENCODE_BIN_PATH: relativeBinaryPath,
      PATH: '/usr/bin',
    };
    const resolver = vi.fn<() => Promise<string | null>>();

    await ensureOpenCodeBridgeRuntimeBinaryEnv({
      targetEnv: env,
      resolveVerifiedOpenCodeRuntimeBinaryPath: resolver,
    });

    expect(resolver).not.toHaveBeenCalled();
    expect(env.CLAUDE_MULTIMODEL_OPENCODE_BIN_PATH).toBe(binaryPath);
    expect(env.OPENCODE_BIN_PATH).toBe(binaryPath);
    expect(env.PATH?.split(path.delimiter)[0]).toBe(path.dirname(binaryPath));
  });

  it('replaces stale bridge-owned OpenCode binary env with a fresh verified resolver result', async () => {
    const staleBinaryPath = path.join(tempDir!, 'missing-opencode');
    const binaryPath = path.join(process.cwd(), 'fresh managed opencode', 'opencode');
    const bridgeEnv: NodeJS.ProcessEnv = {
      CLAUDE_MULTIMODEL_OPENCODE_BIN_PATH: staleBinaryPath,
      OPENCODE_BIN_PATH: staleBinaryPath,
      PATH: '/usr/bin',
    };
    const commandEnv = { ...bridgeEnv };
    const resolver = vi.fn<() => Promise<string | null>>().mockResolvedValue(binaryPath);

    await ensureOpenCodeBridgeRuntimeBinaryEnv({
      targetEnv: commandEnv,
      bridgeEnv,
      resolveVerifiedOpenCodeRuntimeBinaryPath: resolver,
    });

    expect(resolver).toHaveBeenCalledTimes(1);
    expect(commandEnv.CLAUDE_MULTIMODEL_OPENCODE_BIN_PATH).toBe(binaryPath);
    expect(commandEnv.OPENCODE_BIN_PATH).toBe(binaryPath);
    expect(bridgeEnv.CLAUDE_MULTIMODEL_OPENCODE_BIN_PATH).toBe(binaryPath);
    expect(bridgeEnv.OPENCODE_BIN_PATH).toBe(binaryPath);
    expect(commandEnv.PATH?.split(path.delimiter)[0]).toBe(path.dirname(binaryPath));
  });

  it('keeps bridge startup non-fatal when the runtime binary resolver fails', async () => {
    const onWarning = vi.fn();
    const env: NodeJS.ProcessEnv = {
      PATH: '/usr/bin',
    };

    await expect(
      ensureOpenCodeBridgeRuntimeBinaryEnv({
        targetEnv: env,
        resolveVerifiedOpenCodeRuntimeBinaryPath: () =>
          Promise.reject(new Error('manifest unreadable')),
        onWarning,
      })
    ).resolves.toBeUndefined();

    expect(onWarning).toHaveBeenCalledWith(
      '[OpenCode] Runtime adapter OpenCode binary unresolved: manifest unreadable'
    );
    expect(env.CLAUDE_MULTIMODEL_OPENCODE_BIN_PATH).toBeUndefined();
    expect(env.OPENCODE_BIN_PATH).toBeUndefined();
    expect(env.PATH).toBe('/usr/bin');
  });
});
