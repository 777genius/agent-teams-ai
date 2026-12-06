import { join } from 'node:path';

import { createNativeClient } from '@get-tok/native-client';

import { GETTOK_CHANNELS } from '../../contracts';
import { GetTokConnectionController } from '../application/GetTokConnectionController';
import { GetTokRecipientCoordinator } from '../application/GetTokRecipientCoordinator';
import { getTokCredentialStore } from '../infrastructure/getTokCredentialStore';
import { JsonGetTokConnectionStore } from '../infrastructure/JsonGetTokConnectionStore';

import type { GetTokRecipientRequest, GetTokSnapshot } from '../../contracts';
import type { GatewayProviderRuntime } from './setupGatewayProviderRuntime';
import type { ApiKeyService } from '@main/services/extensions/apikeys/ApiKeyService';
import type { IpcMain, WebContents } from 'electron';

function recipientRequest(value: unknown): GetTokRecipientRequest {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid GetTok participant.');
  const v = value as Record<string, unknown>;
  for (const [key, limit] of [
    ['teamName', 160],
    ['memberName', 160],
    ['modelId', 256],
    ['groupId', 64],
    ['subscriptionId', 64],
  ] as const)
    if (
      typeof v[key] !== 'string' ||
      !(v[key] as string).trim() ||
      (v[key] as string).length > limit ||
      /[\x00-\x1f]/.test(v[key] as string)
    )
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
  directory: string;
  secureVault: ApiKeyService;
  gateway: GatewayProviderRuntime;
  origin?: string;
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
  const publish = (snapshot: GetTokSnapshot) => {
    if (snapshot.phase !== 'authorizing') releaseAuthOwner?.();
    options.publishSnapshot(snapshot);
  };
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
        openExternal: options.openExternal,
        publish,
        onRefresh: () => recipients?.retireUnused() ?? Promise.resolve(),
      });
      recipients = new GetTokRecipientCoordinator({
        resource,
        client,
        store,
        connection: controller,
        gateway: options.gateway.feature,
        canRetireSource: options.canRetireSource,
      });
      ready = controller.start().catch(() => {
        unavailable.message = 'Could not restore GetTok. Check secure storage and restart the app.';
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
  options.ipcMain.handle(GETTOK_CHANNELS.snapshot, async () => {
    await ready;
    return controller?.snapshot() ?? unavailable;
  });
  const ownAttempt = (sender: WebContents, connection: GetTokConnectionController) => {
    if (releaseAuthOwner) return;
    const release = () => {
      sender.removeListener('destroyed', close);
      sender.removeListener('render-process-gone', close);
      sender.removeListener('did-start-navigation', navigate);
      releaseAuthOwner = undefined;
    };
    const close = () => {
      release();
      connection.cancelSignIn();
    };
    const navigate = (details: { isMainFrame: boolean; isSameDocument: boolean }) => {
      if (details.isMainFrame && !details.isSameDocument) close();
    };
    releaseAuthOwner = release;
    sender.once('destroyed', close);
    sender.once('render-process-gone', close);
    sender.on('did-start-navigation', navigate);
  };
  options.ipcMain.handle(GETTOK_CHANNELS.signIn, async (event) => {
    const connection = await requireController();
    if (event.sender.isDestroyed()) return;
    ownAttempt(event.sender, connection);
    try {
      await connection.signIn();
    } finally {
      if (connection.snapshot().phase !== 'authorizing') releaseAuthOwner?.();
    }
  });
  options.ipcMain.handle(GETTOK_CHANNELS.cancel, async () =>
    (await requireController()).cancelSignIn()
  );
  options.ipcMain.handle(GETTOK_CHANNELS.disconnect, async () =>
    (await requireController()).disconnect()
  );
  options.ipcMain.handle(GETTOK_CHANNELS.refresh, async () =>
    (await requireController()).refresh()
  );
  options.ipcMain.handle(GETTOK_CHANNELS.portal, async () =>
    (await requireController()).openPortal()
  );
  options.ipcMain.handle(GETTOK_CHANNELS.recipient, async (event, value: unknown) => {
    await requireController();
    const request = recipientRequest(value);
    return options.gateway.withDraftOwner(event.sender, (owner) =>
      recipients!.ensure(request, owner)
    );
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
