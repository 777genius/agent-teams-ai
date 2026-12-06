import { captureHostTeamReads } from '@features/agent-backend/main';
import { createOpenCodeInputDeclarationResolver } from '@features/runtime-provider-management';
import {
  RUNTIME_PROVIDER_COMPANION_PROGRESS,
  RUNTIME_PROVIDER_MANAGEMENT_OAUTH_PROGRESS,
  type RuntimeProviderOAuthProgressDto,
} from '@features/runtime-provider-management/contracts';
import { createRuntimeProviderManagementFeature } from '@features/runtime-provider-management/main';
import { composeGatewayProviderRuntime } from '@main/services/gateway/composeGatewayProviderRuntime';
import { getOpenCodeRuntimeResolverCacheGeneration } from '@main/services/infrastructure/openCodeRuntimeResolverCache';
import { safeSendToRenderer } from '@main/utils/safeWebContentsSend';
import { type BrowserWindow, shell } from 'electron';

import {
  captureDesktopAgentBackendHttpScope,
  configureDesktopHostTeamOperations,
  getDesktopProviderManagementPort,
} from '../ipc/agentBackend';
import { readOriginalRuntimeScope } from '../services/runtime/OriginalRuntimeScope';

import { createHostTeamUsageAliases } from './createHostTeamUsageAliases';

function originalHostScope(contextId: string) {
  const scope = captureDesktopAgentBackendHttpScope();
  if (!scope || scope.contextId !== contextId || !scope.isCurrent())
    throw new Error('Original Host context is unavailable.');
  return scope;
}

/** Compose gateway and captured provider ports once before provisioning resolves model declarations. */
export function createDesktopProviderManagementFeatures(
  deps: Parameters<typeof composeGatewayProviderRuntime>[0] & {
    getMainWindow(): BrowserWindow | null;
    readOpenCodeDiagnosticStatus?: NonNullable<
      Parameters<typeof createRuntimeProviderManagementFeature>[0]
    >['readOpenCodeDiagnosticStatus'];
  }
) {
  const {
    gatewayProviderRuntime,
    gatewayProviderConnector,
    gatewayLaunchRuntime,
    readHostUsageAliases,
  } = composeGatewayProviderRuntime({
    ...deps,
    captureHost:
      deps.captureHost ?? (() => captureHostTeamReads(captureDesktopAgentBackendHttpScope())),
    readHostOperation: async (operation) => {
      const scope = originalHostScope(operation.contextId);
      return scope.feature.originalTeamOperations.read(operation, scope);
    },
    assertHostArtifactOwner: async (operation, configHome) => {
      const scope = originalHostScope(operation.contextId);
      return scope.feature.originalTeamOperations.assertOpenCodeArtifacts(
        operation,
        configHome,
        scope
      );
    },
  });
  if (!gatewayLaunchRuntime.hostOperations)
    throw new Error('Host gateway operation integration is unavailable.');
  configureDesktopHostTeamOperations(gatewayLaunchRuntime.hostOperations);
  const oauth = {
    openExternal: async (url: string) => {
      await shell.openExternal(url);
    },
    emitOAuthProgress: (event: RuntimeProviderOAuthProgressDto) => {
      safeSendToRenderer(deps.getMainWindow(), RUNTIME_PROVIDER_MANAGEMENT_OAUTH_PROGRESS, event);
    },
  };
  const runtimeProviderManagementFeature = createRuntimeProviderManagementFeature({
    ...oauth,
    readOpenCodeDiagnosticStatus: deps.readOpenCodeDiagnosticStatus,
    getOpenCodeRuntimeGeneration: getOpenCodeRuntimeResolverCacheGeneration,
    localProviderConnector: gatewayProviderConnector,
    port: getDesktopProviderManagementPort({
      openExternal: oauth.openExternal,
      emitProgress: oauth.emitOAuthProgress,
    }),
    emitProgress: (event) => {
      safeSendToRenderer(deps.getMainWindow(), RUNTIME_PROVIDER_COMPANION_PROGRESS, event);
    },
  });
  const resolveOriginalInput = createOpenCodeInputDeclarationResolver(
    runtimeProviderManagementFeature.loadModels
  );
  return {
    gatewayProviderRuntime,
    gatewayLaunchRuntime,
    runtimeProviderManagementFeature,
    usageAliases: (legacy: Parameters<typeof createHostTeamUsageAliases>[1]) =>
      createHostTeamUsageAliases(readHostUsageAliases, legacy),
    resolveOpenCodeInputDeclaration: (...args: Parameters<typeof resolveOriginalInput>) =>
      (readOriginalRuntimeScope()?.resolveOpenCodeInputDeclaration ?? resolveOriginalInput)(
        ...args
      ),
  };
}
