import { join } from 'node:path';

import { GETTOK_CHANNELS } from '@features/gateway-provider/contracts';
import {
  type GatewayProviderRuntime,
  setupGatewayProviderRuntime,
  setupGetTokNativeRuntime,
} from '@features/gateway-provider/main';
import { isTrustedRenderer } from '@features/pr-monitor/main';
import { OpenCodeLocalProviderConnector } from '@features/runtime-provider-management/main';
import { createHostOpenCodeGatewayConnector } from '@main/composition/createHostOpenCodeGatewayConnector';
import { ApiKeyService } from '@main/services/extensions/apikeys/ApiKeyService';
import { getTeamsBasePath } from '@main/utils/pathDecoder';
import { safeSendToRenderer } from '@main/utils/safeWebContentsSend';
import { createLogger } from '@shared/utils/logger';
import { app, shell } from 'electron';

import { createGatewayLaunchRuntime } from './createGatewayLaunchRuntime';
import {
  getGatewayMemberSavedModel,
  isGatewayManagedModelSaved,
  isGatewayMemberSaved,
} from './GatewayDraftRoster';
import { resolveGetTokOrigin } from './GetTokBuildOrigin';
import {
  createGatewayDraftMembershipReader,
  createGatewayManagedModelMembershipReader,
  createGatewaySavedModelReader,
  createHostGatewayTeamOwnership,
} from './HostGatewayTeamOwnership';

import type { CaptureHostTeamReads, HostTeamOperation } from '@features/agent-backend/main';
import type { TeamDataService } from '@main/services/team/TeamDataService';
import type { BrowserWindow, IpcMain, WebContents } from 'electron';

/** App-shell composition of gateway IPC, native launch metadata and OpenCode artifacts. */
export function composeGatewayProviderRuntime(deps: {
  ipcMain: IpcMain;
  apiKeys: Pick<ApiKeyService, 'save' | 'readValueById'>;
  appDataPath: string;
  getMainWindow(): BrowserWindow | null;
  getRendererUrl(): string | undefined;
  configuration: Pick<TeamDataService, 'runConfigurationOperation'>;
  captureHost?: CaptureHostTeamReads;
  readHostOperation?(operation: HostTeamOperation): Promise<unknown>;
  assertHostArtifactOwner?(
    operation: HostTeamOperation,
    configHome: string,
    providerId: string
  ): Promise<(() => void) | void> | (() => void) | void;
  onShutdown?(stop: () => void): void;
}) {
  const logger = createLogger('GatewayBindings');
  const isLegacyMemberSaved = (team: string, member: string) =>
    isGatewayMemberSaved(getTeamsBasePath(), team, member);
  const hostOwnership =
    deps.captureHost && createHostGatewayTeamOwnership(deps.captureHost, isLegacyMemberSaved);
  const secureVault = new ApiKeyService(
    join(deps.appDataPath, 'gateway-provider', 'gettok-secrets'),
    { requireSecureBackend: true, sharedDurableStore: true }
  );
  const nativeRuntimeRef: { current?: ReturnType<typeof setupGetTokNativeRuntime> } = {};
  const requireNativeRuntime = (): ReturnType<typeof setupGetTokNativeRuntime> => {
    const runtime = nativeRuntimeRef.current;
    if (!runtime) throw new Error('Agent Teams AI subscription native runtime is not initialized.');
    return runtime;
  };
  const gatewayProviderRuntime: GatewayProviderRuntime = setupGatewayProviderRuntime({
    ipcMain: deps.ipcMain,
    storePath: join(deps.appDataPath, 'gateway-provider', 'store.json'),
    apiKeys: deps.apiKeys,
    managedKeys: secureVault,
    resolveTeamName: hostOwnership?.resolveTeamName,
    validateManagedBinding: (binding) => requireNativeRuntime().validateBinding(binding),
    readManagedUsageDay: (binding, day) => requireNativeRuntime().readUsage(binding, day),
    drafts: {
      isMemberSaved: createGatewayDraftMembershipReader(hostOwnership, isLegacyMemberSaved),
      isManagedModelSaved: createGatewayManagedModelMembershipReader(
        hostOwnership,
        (team, member, route) => isGatewayManagedModelSaved(getTeamsBasePath(), team, member, route)
      ),
      getMemberModel: createGatewaySavedModelReader(
        hostOwnership,
        (team, member, options) =>
          getGatewayMemberSavedModel(getTeamsBasePath(), team, member, options),
        deps.readHostOperation
      ),
      hasSourceHistory: (ref) => gatewayLaunchRuntime.hasSourceHistory(ref),
      onRecoveryFailure: () =>
        logger.warn('Gateway draft recovery deferred: saved team evidence is unavailable.'),
      configurationOperation: (team, operation) =>
        deps.configuration.runConfigurationOperation(team, operation),
    },
    onBindingsChanged: () => {
      void gatewayLaunchRuntime.retireStoppedArtifacts().catch((error: unknown) => {
        logger.warn(`Could not reconcile retired gateway artifacts: ${String(error)}`);
      });
    },
  });
  const gatewayProviderConnector = new OpenCodeLocalProviderConnector();
  const hostArtifacts =
    deps.captureHost && deps.readHostOperation
      ? createHostOpenCodeGatewayConnector(app.getPath('userData'))
      : undefined;
  const gatewayLaunchRuntime = createGatewayLaunchRuntime({
    feature: gatewayProviderRuntime.feature,
    connector: gatewayProviderConnector,
    runsPath: join(deps.appDataPath, 'gateway-provider', 'runs.json'),
    configurationOperation: (team, operation) =>
      deps.configuration.runConfigurationOperation(team, operation),
    onRetirementFailure: () => logger.warn('Could not retire an owned gateway artifact.'),
    onRecoveryFailure: () => logger.warn('Host runtime usage metadata is unavailable.'),
    ...(deps.captureHost && deps.readHostOperation && hostArtifacts
      ? {
          host: {
            captureHost: deps.captureHost,
            readOperation: deps.readHostOperation,
            assertArtifactOwner: (operation, providerId) => {
              if (!deps.assertHostArtifactOwner)
                throw new Error('The selected Host gateway artifact owner is unavailable.');
              return deps.assertHostArtifactOwner(operation, hostArtifacts.configHome, providerId);
            },
            connector: hostArtifacts.connector,
          },
        }
      : {}),
  });
  const isAuthorizedRenderer = (sender: WebContents, url: string): boolean => {
    const window = deps.getMainWindow();
    if (!window || window.isDestroyed() || sender.isDestroyed()) return false;
    const expected = deps.getRendererUrl();
    return (
      window.webContents === sender &&
      isTrustedRenderer(sender.getURL(), expected) &&
      isTrustedRenderer(url, expected)
    );
  };
  const native = setupGetTokNativeRuntime({
    isAuthorizedRenderer,
    ipcMain: deps.ipcMain,
    directory: join(deps.appDataPath, 'gateway-provider'),
    secureVault,
    gateway: gatewayProviderRuntime,
    resolveTeamName: hostOwnership?.resolveTeamName,
    origin: resolveGetTokOrigin(),
    canRetireSource: (ref) => gatewayLaunchRuntime.canRetireSource(ref),
    openExternal: (url) => shell.openExternal(url),
    publishSnapshot: (snapshot) => {
      const window = deps.getMainWindow();
      if (!window || window.isDestroyed()) return;
      const contents = window.webContents;
      if (contents.isDestroyed() || !isAuthorizedRenderer(contents, contents.getURL())) return;
      safeSendToRenderer(window, GETTOK_CHANNELS.changed, snapshot);
    },
    onShutdown: (stop) => {
      if (deps.onShutdown) deps.onShutdown(stop);
      else app.once('before-quit', stop);
    },
  });
  nativeRuntimeRef.current = native;
  return {
    gatewayProviderRuntime,
    gatewayProviderConnector,
    gatewayLaunchRuntime,
    readHostUsageAliases: () =>
      hostOwnership?.readUsageAliases() ?? Promise.resolve(new Map<string, string>()),
  };
}
