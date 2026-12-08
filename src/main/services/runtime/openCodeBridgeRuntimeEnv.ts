import { existsSync, statSync } from 'node:fs';
import path from 'node:path';

import { OPENCODE_V2_SUPPORT_ROOT_ENV } from '@features/opencode-runtime-installer';
import { getOpenCodeV2SupportRoot } from '@features/opencode-runtime-installer/main';
import { getErrorMessage } from '@shared/utils/errorHandling';

import {
  applyOpenCodeRuntimeBinaryEnv,
  OPENCODE_LEGACY_BINARY_PATH_ENV,
  OPENCODE_RUNTIME_BINARY_PATH_ENV,
} from './openCodeRuntimeBinaryEnv';

export interface EnsureOpenCodeBridgeRuntimeBinaryEnvOptions {
  targetEnv: NodeJS.ProcessEnv;
  bridgeEnv?: NodeJS.ProcessEnv;
  resolveVerifiedOpenCodeRuntimeBinaryPath: () => Promise<string | null>;
  isSupportedOpenCodeRuntimeBinaryPath?: (
    binaryPath: string,
    generation?: 'v1' | 'v2'
  ) => Promise<boolean>;
  /** Re-resolve a path that the app selected earlier, so an in-app update takes effect. */
  refreshAutoResolvedBinary?: boolean;
  onOverrideRejected?: () => void;
  onWarning?: (message: string) => void;
}

function resolveExistingFilePath(filePath: string): string | null {
  const resolvedPath = path.resolve(filePath.trim());
  if (!existsSync(resolvedPath)) {
    return null;
  }
  try {
    return statSync(resolvedPath).isFile() ? resolvedPath : null;
  } catch {
    return null;
  }
}

function getOpenCodeRuntimeBinaryEnvValues(env: NodeJS.ProcessEnv): string[] {
  return [
    env[OPENCODE_RUNTIME_BINARY_PATH_ENV]?.trim(),
    env[OPENCODE_LEGACY_BINARY_PATH_ENV]?.trim(),
  ].filter((value): value is string => Boolean(value));
}

/**
 * The override the bridge launches: the first override variable that names an existing
 * file. Runtime status reports the same selection.
 */
export function resolveExistingOpenCodeRuntimeBinaryEnvPath(
  env: NodeJS.ProcessEnv
): { binaryPath: string; envName: string } | null {
  for (const envName of [OPENCODE_RUNTIME_BINARY_PATH_ENV, OPENCODE_LEGACY_BINARY_PATH_ENV]) {
    const value = env[envName]?.trim();
    if (!value) continue;
    const resolvedPath = resolveExistingFilePath(value);
    if (resolvedPath) {
      return { binaryPath: resolvedPath, envName };
    }
  }
  return null;
}

function clearOpenCodeRuntimeBinaryEnvValues(
  env: NodeJS.ProcessEnv,
  invalidValues: Set<string>
): void {
  for (const key of [OPENCODE_RUNTIME_BINARY_PATH_ENV, OPENCODE_LEGACY_BINARY_PATH_ENV]) {
    const value = env[key]?.trim();
    if (value && invalidValues.has(value)) {
      delete env[key];
    }
  }
}

export async function ensureOpenCodeBridgeRuntimeBinaryEnv({
  targetEnv,
  bridgeEnv = targetEnv,
  resolveVerifiedOpenCodeRuntimeBinaryPath,
  isSupportedOpenCodeRuntimeBinaryPath,
  refreshAutoResolvedBinary = false,
  onOverrideRejected,
  onWarning,
}: EnsureOpenCodeBridgeRuntimeBinaryEnvOptions): Promise<void> {
  // OpenCode installs runtime dependencies inside its HTTP server process.
  // Arborist's optional advisory calculation can monopolize that process during
  // cold installs. Apply this only to bridge children, preserving package integrity checks.
  for (const env of [targetEnv, bridgeEnv]) {
    for (const key of Object.keys(env)) {
      if (key.toLowerCase() === 'npm_config_audit') env[key] = 'false';
    }
    env.NPM_CONFIG_AUDIT = 'false';
  }
  targetEnv[OPENCODE_V2_SUPPORT_ROOT_ENV] = getOpenCodeV2SupportRoot();
  bridgeEnv[OPENCODE_V2_SUPPORT_ROOT_ENV] = targetEnv[OPENCODE_V2_SUPPORT_ROOT_ENV];
  const applyBinary = async (env: NodeJS.ProcessEnv, binaryPath: string | null): Promise<void> => {
    const verifiedNativeV2BinaryPath =
      process.platform === 'win32' &&
      binaryPath &&
      (await isSupportedOpenCodeRuntimeBinaryPath?.(binaryPath, 'v2'))
        ? binaryPath
        : undefined;
    applyOpenCodeRuntimeBinaryEnv(env, binaryPath, { verifiedNativeV2BinaryPath });
  };
  if (refreshAutoResolvedBinary) {
    try {
      const resolvedPath = await resolveVerifiedOpenCodeRuntimeBinaryPath();
      if (resolvedPath) {
        delete targetEnv[OPENCODE_RUNTIME_BINARY_PATH_ENV];
        delete targetEnv[OPENCODE_LEGACY_BINARY_PATH_ENV];
        await applyBinary(targetEnv, resolvedPath);
        if (targetEnv !== bridgeEnv) {
          delete bridgeEnv[OPENCODE_RUNTIME_BINARY_PATH_ENV];
          delete bridgeEnv[OPENCODE_LEGACY_BINARY_PATH_ENV];
          await applyBinary(bridgeEnv, resolvedPath);
        }
        return;
      }
    } catch (error) {
      onWarning?.(
        `[OpenCode] Runtime adapter OpenCode binary unresolved: ${getErrorMessage(error)}`
      );
    }
  }
  if (
    targetEnv[OPENCODE_RUNTIME_BINARY_PATH_ENV]?.trim() ||
    targetEnv[OPENCODE_LEGACY_BINARY_PATH_ENV]?.trim()
  ) {
    const existingBinary = resolveExistingOpenCodeRuntimeBinaryEnvPath(targetEnv);
    if (!existingBinary) {
      const invalidValues = new Set(getOpenCodeRuntimeBinaryEnvValues(targetEnv));
      clearOpenCodeRuntimeBinaryEnvValues(targetEnv, invalidValues);
      if (targetEnv !== bridgeEnv) {
        clearOpenCodeRuntimeBinaryEnvValues(bridgeEnv, invalidValues);
      }
      onOverrideRejected?.();
      onWarning?.(
        `[OpenCode] Ignoring runtime binary override that does not name an existing file: ${[...invalidValues].join(', ')}`
      );
    } else if (
      !isSupportedOpenCodeRuntimeBinaryPath ||
      (await isSupportedOpenCodeRuntimeBinaryPath(existingBinary.binaryPath))
    ) {
      targetEnv[OPENCODE_RUNTIME_BINARY_PATH_ENV] = existingBinary.binaryPath;
      targetEnv[OPENCODE_LEGACY_BINARY_PATH_ENV] = existingBinary.binaryPath;
      await applyBinary(targetEnv, existingBinary.binaryPath);
      return;
    } else {
      const invalidValues = new Set(getOpenCodeRuntimeBinaryEnvValues(targetEnv));
      clearOpenCodeRuntimeBinaryEnvValues(targetEnv, invalidValues);
      if (targetEnv !== bridgeEnv) {
        clearOpenCodeRuntimeBinaryEnvValues(bridgeEnv, invalidValues);
      }
      onOverrideRejected?.();
      onWarning?.(
        `[OpenCode] Ignoring unsupported runtime binary override: ${existingBinary.binaryPath}`
      );
    }
  }

  if (
    targetEnv[OPENCODE_RUNTIME_BINARY_PATH_ENV]?.trim() ||
    targetEnv[OPENCODE_LEGACY_BINARY_PATH_ENV]?.trim()
  ) {
    await applyBinary(targetEnv, null);
    return;
  }

  try {
    const openCodeBinary = await resolveVerifiedOpenCodeRuntimeBinaryPath();
    await applyBinary(targetEnv, openCodeBinary);
    if (
      targetEnv !== bridgeEnv &&
      targetEnv[OPENCODE_RUNTIME_BINARY_PATH_ENV] &&
      !bridgeEnv[OPENCODE_RUNTIME_BINARY_PATH_ENV]
    ) {
      await applyBinary(bridgeEnv, targetEnv[OPENCODE_RUNTIME_BINARY_PATH_ENV]);
    }
  } catch (error) {
    onWarning?.(`[OpenCode] Runtime adapter OpenCode binary unresolved: ${getErrorMessage(error)}`);
  }
}
