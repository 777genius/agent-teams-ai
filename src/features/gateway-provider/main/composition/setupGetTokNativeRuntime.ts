import { join } from 'node:path';

import { createNativeClient } from '@get-tok/native-client';
import { withFileLock } from '@main/services/team/fileLock';
import { validateTeamMemberNameFormat } from '@shared/utils/teamMemberName';

import { GETTOK_CHANNELS } from '../../contracts';
import { GetTokConnectionController } from '../application/GetTokConnectionController';
import { GetTokRecipientCoordinator } from '../application/GetTokRecipientCoordinator';
import { getTokCredentialStore } from '../infrastructure/getTokCredentialStore';
import { JsonGetTokConnectionStore } from '../infrastructure/JsonGetTokConnectionStore';

import type { GetTokRecipientRequest, GetTokSnapshot } from '../../contracts';
import type { GatewayTeamNameResolver } from '../adapters/input/registerGatewayProviderIpc';
import type { GatewayProviderRuntime } from './setupGatewayProviderRuntime';
import type { ApiKeyService } from '@main/services/extensions/apikeys/ApiKeyService';
import type { IpcMain, IpcMainInvokeEvent, WebContents } from 'electron';

function recipientRequest(value: unknown): GetTokRecipientRequest {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid GetTok participant.');
  const v = value as Record<string, unknown>;
  for (const [key, limit] of [
    ['teamName', 120],
    ['memberName', 128],
    ['modelId', 256],
    ['groupId', 64],
    ['subscriptionId', 64],
  ] as const)
    if (
      typeof v[key] !== 'string' ||
      !v[key].trim() ||
      v[key].length > limit ||
      /[\x00-\x1f]/.test(v[key])
    )
      throw new Error('Invalid GetTok participant.');
  if (validateTeamMemberNameFormat(v.memberName as string))
    throw new Error('Invalid GetTok participant.');
  if (
    v.runtimeId !== 'opencode' ||
    !/^[1-9][0-9]*$/.test(v.groupId as string) ||
    !/^[1-9][0-9]*$/.test(v.subscriptionId as string)
  )
    throw new Error('Unsupported GetTok model selection.');
  return {
    teamName: (v.teamName as string).trim(),
    memberName: (v.memberName as string).trim(),
    modelId: v.modelId as string,
    groupId: v.groupId as string,
    subscriptionId: v.subscriptionId as string,
    runtimeId: 'opencode',
  };
}

/** Host-owned deployment configuration is never supplied through renderer IPC. */
export function setupGetTokNativeRuntime(options: {
  ipcMain: IpcMain;
  isAuthorizedRenderer(sender: WebContents, url: string): boolean;
  directory: string;
  secureVault: ApiKeyService;
  gateway: GatewayProviderRuntime;
  origin?: string;
  resolveTeamName?: GatewayTeamNameResolver;
  canRetireSource(ref: string): Promise<boolean>;
  openExternal(url: string): Promise<void>;
  publishSnapshot(snapshot: GetTokSnapshot): void;
  onShutdown(stop: () => void): void;
}) {
  const unavailable: GetTokSnapshot = {
    sequence: 0,
    phase: 'unavailable',
    status: null,
    models: [],
    refreshing: false,
    stale: true,
    message: 'GetTok is not configured in this build.',
  };
  let releaseAuthOwner: (() => void) | undefined;
  const publish = options.publishSnapshot;
  let controller: GetTokConnectionController | undefined;
  let recipients: GetTokRecipientCoordinator | undefined;
  let ready: Promise<void> = Promise.resolve();
  if (options.origin) {
    try {
      const client = createNativeClient({ baseUrl: options.origin });
      const resource = new URL(options.origin).origin;
      const store = new JsonGetTokConnectionStore(join(options.directory, 'connection.json'));
      controller = new GetTokConnectionController({
        resource,
        client,
        store,
        credentials: getTokCredentialStore(options.secureVault),
        withEnrollmentLock: <T>(work: () => Promise<T>) =>
          withFileLock(join(options.directory, 'enrollment'), work, {
            acquireTimeoutMs: 120_000,
            retryIntervalMs: 25,
            preventLiveOwnerTakeover: true,
          }),
        withCredentialLock: <T>(work: () => Promise<T>) =>
          withFileLock(join(options.directory, 'credential-exchange'), work, {
            acquireTimeoutMs: 120_000,
            retryIntervalMs: 25,
            preventLiveOwnerTakeover: true,
          }),
        openExternal: options.openExternal,
        publish,
        // Status reads can complete while keychain preflight still owns sign-in.
        // Only the controller's terminal attempt event may release that renderer.
        onSignInSettled: () => releaseAuthOwner?.(),
        onRefresh: () => recipients?.retireUnused() ?? Promise.resolve(),
      });
      recipients = new GetTokRecipientCoordinator({
        resource,
        client,
        store,
        connection: controller,
        gateway: options.gateway.feature,
        canRetireSource: options.canRetireSource,
        // Serialize the whole remote allocation/bind and cleanup lifecycle, not just
        // individual JSON receipt writes, across multiple Desktop owners of userData.
        withLifecycleLock: <T>(work: () => Promise<T>) =>
          withFileLock(join(options.directory, 'recipient-lifecycle'), work, {
            acquireTimeoutMs: 120_000,
            retryIntervalMs: 25,
            preventLiveOwnerTakeover: true,
          }),
      });
      ready = controller.start().catch(() => {
        unavailable.message = 'Could not restore GetTok. Check secure storage and restart the app.';
        unavailable.sequence = controller!.snapshot().sequence + 1;
        controller?.stop();
        controller = undefined;
        recipients = undefined;
        publish(unavailable);
      });
    } catch {
      unavailable.message = 'The configured GetTok connection is unavailable.';
    }
  }
  const requireController = async () => {
    await ready;
    if (!controller) throw new Error(unavailable.message!);
    return controller;
  };
  const assertRenderer = (event: IpcMainInvokeEvent) => {
    if (
      event.sender.isDestroyed() ||
      !event.senderFrame ||
      event.senderFrame !== event.sender.mainFrame ||
      !options.isAuthorizedRenderer(event.sender, event.senderFrame.url)
    )
      throw new Error('GetTok requires the trusted Desktop document.');
  };
  const requireRendererController = async (event: IpcMainInvokeEvent) => {
    assertRenderer(event);
    const connection = await requireController();
    assertRenderer(event);
    return connection;
  };
  options.ipcMain.handle(GETTOK_CHANNELS.snapshot, async (event) => {
    assertRenderer(event);
    await ready;
    assertRenderer(event);
    return controller?.snapshot() ?? unavailable;
  });
  const ownAttempt = (sender: WebContents) => {
    if (releaseAuthOwner) return releaseAuthOwner;
    const release = () => {
      sender.removeListener('destroyed', close);
      sender.removeListener('render-process-gone', close);
      sender.removeListener('did-start-navigation', navigate);
      if (releaseAuthOwner === release) releaseAuthOwner = undefined;
    };
    const close = () => {
      release();
      // A renderer disappearing after the commit decision cannot rewind that commit.
      void controller?.cancelSignIn().catch(() => undefined);
    };
    const navigate = (details: { isMainFrame: boolean; isSameDocument: boolean }) => {
      if (details.isMainFrame && !details.isSameDocument) close();
    };
    releaseAuthOwner = release;
    sender.once('destroyed', close);
    sender.once('render-process-gone', close);
    sender.on('did-start-navigation', navigate);
    return release;
  };
  options.ipcMain.handle(GETTOK_CHANNELS.signIn, async (event) => {
    assertRenderer(event);
    // Capture the requesting document before restore yields to navigation or reload.
    const owner = ownAttempt(event.sender);
    try {
      const connection = await requireController();
      if (releaseAuthOwner !== owner || event.sender.isDestroyed()) return;
      assertRenderer(event);
      await connection.signIn();
    } catch (error) {
      if (releaseAuthOwner === owner) owner();
      throw error;
    }
  });
  options.ipcMain.handle(GETTOK_CHANNELS.cancel, async (event) =>
    (await requireRendererController(event)).cancelSignIn()
  );
  options.ipcMain.handle(GETTOK_CHANNELS.disconnect, async (event, expectedAccountId: unknown) => {
    assertRenderer(event);
    if (typeof expectedAccountId !== 'string')
      throw new Error('Select the GetTok account to disconnect.');
    return (await requireRendererController(event)).disconnect(expectedAccountId);
  });
  options.ipcMain.handle(GETTOK_CHANNELS.refresh, async (event) =>
    (await requireRendererController(event)).refresh()
  );
  options.ipcMain.handle(GETTOK_CHANNELS.portal, async (event) =>
    (await requireRendererController(event)).openPortal()
  );
  options.ipcMain.handle(GETTOK_CHANNELS.recipient, async (event, value: unknown) => {
    assertRenderer(event);
    const request = recipientRequest(value);
    // Preserve both document and original Host selection authority across every
    // asynchronous boundary. Neither may outlive its initiating owner.
    return options.gateway.withDraftOwner(event.sender, async (owner, assertDocument) => {
      assertDocument();
      assertRenderer(event);
      const selected = await options.resolveTeamName?.(request.teamName);
      const assertCurrent = () => {
        assertDocument();
        assertRenderer(event);
        selected?.assertCurrent();
      };
      assertCurrent();
      const teamName = (selected?.teamName ?? request.teamName).trim();
      if (!teamName || teamName.length > 120) throw new Error('Invalid GetTok participant.');
      await requireController();
      assertCurrent();
      const binding = await recipients!.ensure(
        { ...request, teamName },
        owner,
        assertCurrent,
        selected?.ownershipSelection
      );
      assertCurrent();
      return { ...binding, teamName: request.teamName };
    });
  });
  options.onShutdown(() => {
    releaseAuthOwner?.();
    controller?.stop();
  });
  return {
    validateBinding: async (...args: Parameters<GetTokConnectionController['validateBinding']>) =>
      (await requireController()).validateBinding(...args),
    readUsage: async (...args: Parameters<GetTokConnectionController['readUsage']>) =>
      (await requireController()).readUsage(...args),
    stop: () => controller?.stop(),
  };
}
