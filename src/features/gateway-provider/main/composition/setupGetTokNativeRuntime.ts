import { join } from 'node:path';

import { createNativeClient, NativeClientError } from '@get-tok/native-client';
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
    throw new Error('Invalid Agent Teams AI subscription participant.');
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
      throw new Error('Invalid Agent Teams AI subscription participant.');
  if (validateTeamMemberNameFormat(v.memberName as string))
    throw new Error('Invalid Agent Teams AI subscription participant.');
  if (
    v.runtimeId !== 'opencode' ||
    !/^[1-9][0-9]*$/.test(v.groupId as string) ||
    !/^[1-9][0-9]*$/.test(v.subscriptionId as string)
  )
    throw new Error('Unsupported Agent Teams AI subscription model selection.');
  return {
    teamName: (v.teamName as string).trim(),
    memberName: (v.memberName as string).trim(),
    modelId: v.modelId as string,
    groupId: v.groupId as string,
    subscriptionId: v.subscriptionId as string,
    runtimeId: 'opencode',
  };
}

/** Renderer input is only a hint; the controller re-checks it against the configured origin. */
function portalUpgradeUrl(value: unknown): string | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const upgradeUrl = (value as Record<string, unknown>).upgradeUrl;
  return typeof upgradeUrl === 'string' && upgradeUrl.length <= 2048 ? upgradeUrl : undefined;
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
    message: 'Agent Teams AI subscription is not configured in this build.',
  };
  let releaseAuthOwner: (() => void) | undefined;
  let restored = false;
  let stopped = false;
  let published = unavailable;
  const publish = (snapshot: GetTokSnapshot) => {
    if (stopped) return;
    published = { ...snapshot, sequence: published.sequence + 1 };
    options.publishSnapshot(structuredClone(published));
  };
  let controller: GetTokConnectionController | undefined;
  let recipients: GetTokRecipientCoordinator | undefined;
  let ready: Promise<void> | undefined;
  const restore = (): Promise<void> => {
    if (stopped || !controller) return Promise.reject(new Error(unavailable.message!));
    if (restored) return Promise.resolve();
    if (ready) return ready;
    const connection = controller;
    const work = connection
      .start()
      .then(() => {
        if (stopped) {
          connection.stop();
          throw new Error('Agent Teams AI subscription has stopped.');
        }
        restored = true;
        publish(connection.snapshot());
      })
      .catch(() => {
        restored = false;
        unavailable.message =
          'Could not restore Agent Teams AI subscription. Check secure storage and refresh to retry.';
        publish(unavailable);
        throw new Error(unavailable.message);
      })
      .finally(() => {
        if (ready === work) ready = undefined;
      });
    ready = work;
    return work;
  };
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
        publish: (snapshot) => {
          if (restored) publish(snapshot);
        },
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
      void restore().catch(() => undefined);
    } catch {
      unavailable.message = 'The configured Agent Teams AI subscription connection is unavailable.';
    }
  }
  const requireController = async () => {
    await restore();
    if (stopped || !restored || !controller) throw new Error(unavailable.message!);
    return controller;
  };
  const assertRenderer = (event: IpcMainInvokeEvent) => {
    if (
      event.sender.isDestroyed() ||
      !event.senderFrame ||
      event.senderFrame !== event.sender.mainFrame ||
      !options.isAuthorizedRenderer(event.sender, event.senderFrame.url)
    )
      throw new Error('Agent Teams AI subscription requires the trusted Desktop document.');
  };
  // Library errors name the upstream service; the renderer only shows our wording.
  const handle: IpcMain['handle'] = (channel, listener) =>
    options.ipcMain.handle(channel, async (event, ...args: unknown[]) => {
      try {
        return await listener(event, ...args);
      } catch (error) {
        if (!(error instanceof NativeClientError)) throw error;
        throw new Error(`Agent Teams AI subscription request failed: ${error.reason}`);
      }
    });
  const requireRendererController = async (event: IpcMainInvokeEvent) => {
    assertRenderer(event);
    const connection = await requireController();
    assertRenderer(event);
    return connection;
  };
  handle(GETTOK_CHANNELS.snapshot, async (event) => {
    assertRenderer(event);
    await ready?.catch(() => undefined);
    assertRenderer(event);
    return structuredClone(published);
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
  handle(GETTOK_CHANNELS.signIn, async (event) => {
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
  handle(GETTOK_CHANNELS.cancel, async (event) =>
    (await requireRendererController(event)).cancelSignIn()
  );
  handle(GETTOK_CHANNELS.disconnect, async (event, expectedAccountId: unknown) => {
    assertRenderer(event);
    if (typeof expectedAccountId !== 'string')
      throw new Error('Select the Agent Teams AI account to disconnect.');
    return (await requireRendererController(event)).disconnect(expectedAccountId);
  });
  handle(GETTOK_CHANNELS.refresh, async (event) =>
    (await requireRendererController(event)).refresh()
  );
  handle(GETTOK_CHANNELS.portal, async (event, value: unknown) =>
    (await requireRendererController(event)).openPortal(portalUpgradeUrl(value))
  );
  handle(GETTOK_CHANNELS.recipient, async (event, value: unknown) => {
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
      if (!teamName || teamName.length > 120)
        throw new Error('Invalid Agent Teams AI subscription participant.');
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
  const stop = () => {
    stopped = true;
    restored = false;
    releaseAuthOwner?.();
    controller?.stop();
  };
  options.onShutdown(stop);
  return {
    validateBinding: async (...args: Parameters<GetTokConnectionController['validateBinding']>) =>
      (await requireController()).validateBinding(...args),
    readUsage: async (...args: Parameters<GetTokConnectionController['readUsage']>) =>
      (await requireController()).readUsage(...args),
    stop,
  };
}
