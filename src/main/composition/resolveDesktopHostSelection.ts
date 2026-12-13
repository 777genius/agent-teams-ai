import { readCodexAccountDefaultModel } from '@features/codex-model-catalog/main';
import { selectNativeNextPromptProviders } from '@features/native-prompt-suggestions/main';
import { probeOpenCodeBinaryVersion } from '@features/runtime-provider-management/main';
import { createLogger } from '@shared/utils/logger';
import { app } from 'electron';

import {
  ClaudeBinaryResolver,
  configManager,
  resolveVerifiedOpenCodeRuntimeBinaryPath,
} from '../services';
import { CodexBinaryResolver } from '../services/infrastructure/codexAppServer';
import { resolveRendererIndexPath } from '../utils/rendererLocation';

import { captureHostRuntimeTransport } from './captureHostRuntimeTransport';
import { resolveDefaultHostSelection } from './resolveDefaultHostSelection';

import type {
  DefaultHostSelection,
  DefaultHostSelectionInput,
} from './resolveDefaultHostSelection';

/** Desktop resolves supported provider binaries from app-owned and external installations. */
export function resolveDesktopHostSelection(
  input: Pick<
    DefaultHostSelectionInput,
    'userDataPath' | 'appRoot' | 'packaged' | 'platform' | 'arch' | 'env' | 'assertCurrent'
  >
) {
  return resolveDefaultHostSelection({
    ...input,
    captureRuntimeTransport: captureHostRuntimeTransport,
    resolveClaude: () => ClaudeBinaryResolver.resolveNative(),
    resolveCodex: () => CodexBinaryResolver.resolve(),
    codexVersion: (binary) => CodexBinaryResolver.resolveVersion(binary),
    readCodexDefaultModel: ({ binaryPath, env }) =>
      readCodexAccountDefaultModel({ binaryPath, env, logger: createLogger('HostStartup') }),
    resolveOpenCode: async () => {
      const binary = await resolveVerifiedOpenCodeRuntimeBinaryPath();
      if (!binary) return null;
      const probe = await probeOpenCodeBinaryVersion(binary);
      return probe.ok && probe.version ? { path: binary, version: probe.version } : null;
    },
  });
}

/**
 * Capture Host selection before the window opens. Missing inputs keep launch admission closed while
 * settings remain accessible; connection registration consumes this same startup result.
 */
export function createDesktopHostStartup() {
  let selection: DefaultHostSelection = { selected: null, reason: 'selection-failed' };
  const resolveSelection = (assertCurrent?: () => void) =>
    resolveDesktopHostSelection({
      userDataPath: app.getPath('userData'),
      appRoot: app.isPackaged ? process.resourcesPath : app.getAppPath(),
      packaged: app.isPackaged,
      platform: process.platform,
      arch: process.arch,
      env: process.env,
      assertCurrent,
    });
  return {
    async select(): Promise<void> {
      selection = await resolveSelection();
      if (!selection.selected && selection.reason !== 'disabled')
        createLogger('HostStartup').warn('Host unavailable; team launch remains disabled', {
          reason: selection.reason,
        });
    },
    connectionSelection(mainBundleDirectory: string) {
      return {
        hostSelection: selection.selected,
        rendererIndexPath: resolveRendererIndexPath(mainBundleDirectory),
        nativeNextPromptProviders: selectNativeNextPromptProviders(
          configManager.getConfig().providerConnections
        ),
        ...(!selection.selected && selection.reason !== 'disabled'
          ? { hostUnavailableReason: selection.reason }
          : {}),
        ...(!selection.selected && selection.reason === 'providers-unavailable'
          ? {
              resolveFirstSelection: async (assertCurrent: () => void) =>
                (await resolveSelection(assertCurrent)).selected,
            }
          : {}),
      };
    },
  };
}
