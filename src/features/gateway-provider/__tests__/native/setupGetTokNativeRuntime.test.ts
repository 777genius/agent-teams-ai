import { EventEmitter } from 'node:events';

import { createNativeClient } from '@get-tok/native-client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { GETTOK_CHANNELS } from '../../contracts';
import { registerGatewayProviderIpc } from '../../main/adapters/input/registerGatewayProviderIpc';
import { GetTokConnectionController } from '../../main/application/GetTokConnectionController';
import { GetTokRecipientCoordinator } from '../../main/application/GetTokRecipientCoordinator';
import { setupGetTokNativeRuntime } from '../../main/composition/setupGetTokNativeRuntime';
import { getTokCredentialStore } from '../../main/infrastructure/getTokCredentialStore';
import { getTokLoopbackCallback } from '../../main/infrastructure/getTokLoopbackCallback';

import { deferred, fixture, status } from './fixtures';

import type { GatewayProviderFeatureFacade } from '../../main/composition/createGatewayProviderFeature';
import type { GatewayProviderRuntime } from '../../main/composition/setupGatewayProviderRuntime';
import type { ApiKeyService } from '@main/services/extensions/apikeys/ApiKeyService';
import type { IpcMain, IpcMainInvokeEvent, WebContents } from 'electron';

vi.mock('@get-tok/native-client', async (original) => ({
  ...(await original<typeof import('@get-tok/native-client')>()),
  createNativeClient: vi.fn(),
}));
vi.mock('../../main/infrastructure/getTokCredentialStore', () => ({
  getTokCredentialStore: vi.fn(),
}));
vi.mock('../../main/infrastructure/getTokLoopbackCallback', () => ({
  getTokLoopbackCallback: vi.fn(),
}));

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

async function setup(options: { restore?: Promise<void>; failRefresh?: boolean } = {}) {
  const f = await fixture();
  f.secrets.set('grant-1', f.token());
  await f.store.mutate((local) => {
    local.currentGrantId = 'grant-1';
    local.connections['grant-1'] = { accountId: '1', revision: 1 };
  });
  vi.mocked(createNativeClient).mockReturnValue(f.client);
  vi.mocked(getTokCredentialStore).mockReturnValue(f.credentials);
  vi.mocked(getTokLoopbackCallback).mockImplementation(f.callback);
  if (options.restore) {
    const start = GetTokConnectionController.prototype.start;
    vi.spyOn(GetTokConnectionController.prototype, 'start').mockImplementationOnce(async function (
      this: GetTokConnectionController
    ) {
      await options.restore;
      await start.call(this);
    });
  }
  if (options.failRefresh)
    vi.spyOn(GetTokConnectionController.prototype, 'refresh').mockRejectedValueOnce(
      new Error('synthetic restore read failure')
    );
  const handlers = new Map<string, (event: IpcMainInvokeEvent, value?: unknown) => unknown>();
  const ipcMain = {
    handle: vi.fn(
      (channel: string, handler: (event: IpcMainInvokeEvent, value?: unknown) => unknown) => {
        handlers.set(channel, handler);
      }
    ),
  } as unknown as IpcMain;
  const sender = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
  }) as unknown as WebContents;
  const openExternal = vi.fn(async () => undefined);
  const recoverDrafts = vi.fn(async () => undefined);
  const feature = {
    listGatewayBindings: vi.fn(async () => []),
    listGatewayUsageSources: vi.fn(async () => []),
    recoverGatewayDraftBindings: recoverDrafts,
  } as unknown as GatewayProviderFeatureFacade;
  const withDraftOwner = registerGatewayProviderIpc(ipcMain, feature);
  const runtime = setupGetTokNativeRuntime({
    ipcMain,
    directory: f.directory,
    secureVault: {} as ApiKeyService,
    gateway: { feature, withDraftOwner } as GatewayProviderRuntime,
    origin: 'https://gettok.example',
    canRetireSource: async () => true,
    openExternal,
    publishSnapshot: f.publish,
    onShutdown: () => undefined,
  });
  const invoke = (channel: string, value?: unknown) =>
    handlers.get(channel)!({ sender } as IpcMainInvokeEvent, value);
  if (!options.restore) await invoke(GETTOK_CHANNELS.snapshot);
  cleanups.push(async () => {
    runtime.stop();
    for (const callback of f.callbacks) callback.reject(new Error('fixture shutdown'));
    await invoke(GETTOK_CHANNELS.snapshot);
    await f.close();
  });
  return { ...f, invoke, sender, openExternal, recoverDrafts, withDraftOwner };
}

describe('GetTok initiating renderer ownership', () => {
  it('cancels the initiating document when it reloads while restore is pending', async () => {
    const restored = deferred<void>();
    const f = await setup({ restore: restored.promise });
    const signIn = f.invoke(GETTOK_CHANNELS.signIn);
    f.sender.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
    restored.resolve();
    await signIn;
    expect(f.client.begin).not.toHaveBeenCalled();
    expect(f.openExternal).not.toHaveBeenCalled();
    expect(f.sender.listenerCount('did-start-navigation')).toBe(0);
    expect(await f.invoke(GETTOK_CHANNELS.snapshot)).toMatchObject({
      phase: 'connected',
      accountId: '1',
    });
  });

  it('rejects a recipient from the old document after restore without disturbing its successor', async () => {
    const restored = deferred<void>();
    const f = await setup({ restore: restored.promise });
    const ensure = vi.spyOn(GetTokRecipientCoordinator.prototype, 'ensure');
    const initiatingOwner = await f.withDraftOwner(f.sender, async (owner) => owner);
    const recipient = Promise.resolve(
      f.invoke(GETTOK_CHANNELS.recipient, {
        teamName: 'alpha',
        memberName: 'alice',
        modelId: 'native-only',
        groupId: '1',
        subscriptionId: '10',
        runtimeId: 'opencode',
      })
    );
    const rejected = expect(recipient).rejects.toThrow('participant document closed');
    f.sender.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
    const successorOwner = await f.withDraftOwner(f.sender, async (owner) => owner);
    restored.resolve();
    await rejected;
    expect(ensure).not.toHaveBeenCalled();
    expect(f.client.ensureRecipient).not.toHaveBeenCalled();
    expect(initiatingOwner).not.toBe(successorOwner);
    await vi.waitFor(() => expect(f.recoverDrafts).toHaveBeenCalledWith(initiatingOwner));
    expect(f.recoverDrafts).not.toHaveBeenCalledWith(successorOwner);
    f.sender.emit('destroyed');
  });

  it('accepts the shared 128-character member name contract at the recipient IPC boundary', async () => {
    const f = await setup();
    const ensure = vi
      .spyOn(GetTokRecipientCoordinator.prototype, 'ensure')
      .mockRejectedValueOnce(new Error('fixture reached recipient owner'));
    const request = {
      teamName: 'alpha',
      memberName: 'a'.repeat(128),
      modelId: 'native-only',
      groupId: '1',
      subscriptionId: '10',
      runtimeId: 'opencode',
    };
    await expect(Promise.resolve(f.invoke(GETTOK_CHANNELS.recipient, request))).rejects.toThrow(
      'fixture reached recipient owner'
    );
    expect(ensure).toHaveBeenCalledWith(
      expect.objectContaining({ memberName: request.memberName }),
      expect.any(String),
      expect.any(Function)
    );
    for (const memberName of ['a'.repeat(129), 'invalid/name', 'con', '']) {
      await expect(
        Promise.resolve().then(() =>
          f.invoke(GETTOK_CHANNELS.recipient, { ...request, memberName })
        )
      ).rejects.toThrow('Invalid GetTok participant');
    }
    expect(ensure).toHaveBeenCalledOnce();
  });

  it('fences real recipient setup if the document reloads during an authority read', async () => {
    const f = await setup();
    const entered = deferred<void>();
    const release = deferred<void>();
    const current = GetTokConnectionController.prototype.current;
    vi.spyOn(GetTokConnectionController.prototype, 'current').mockImplementationOnce(
      async function (this: GetTokConnectionController) {
        const value = await current.call(this);
        entered.resolve();
        await release.promise;
        return value;
      }
    );
    const recipient = Promise.resolve(
      f.invoke(GETTOK_CHANNELS.recipient, {
        teamName: 'alpha',
        memberName: 'alice',
        modelId: 'native-only',
        groupId: '1',
        subscriptionId: '10',
        runtimeId: 'opencode',
      })
    );
    const rejected = expect(recipient).rejects.toThrow('participant document closed');
    await entered.promise;
    f.sender.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
    release.resolve();
    await rejected;
    expect(f.client.ensureRecipient).not.toHaveBeenCalled();
    expect(Object.values((await f.store.read()).recipients)).toEqual([]);
  });

  it('publishes restore failure after the last connected snapshot in the same sequence', async () => {
    const f = await setup({ failRefresh: true });
    const published = f.publish.mock.calls.map(([snapshot]) => snapshot);
    expect(published[0]).toMatchObject({ phase: 'connected' });
    expect(published.at(-1)).toMatchObject({ phase: 'unavailable', stale: true });
    expect(published.at(-1).sequence).toBeGreaterThan(published[0].sequence);
    expect(await f.invoke(GETTOK_CHANNELS.snapshot)).toEqual(published.at(-1));
  });

  it('retains ownership across a status refresh during keychain preflight and cancels on reload', async () => {
    const f = await setup();
    const keychain = deferred<boolean>();
    vi.mocked(f.credentials.available).mockReturnValueOnce(keychain.promise);
    const signIn = f.invoke(GETTOK_CHANNELS.signIn);
    await vi.waitFor(() => expect(f.credentials.available).toHaveBeenCalledTimes(1));
    await f.invoke(GETTOK_CHANNELS.refresh);
    expect(f.sender.listenerCount('did-start-navigation')).toBe(1);
    keychain.resolve(true);
    await signIn;
    expect(f.openExternal).toHaveBeenCalledTimes(1);
    expect(f.sender.listenerCount('did-start-navigation')).toBe(1);
    f.sender.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
    expect(vi.mocked(getTokLoopbackCallback).mock.calls[0][0].signal.aborted).toBe(true);
    f.callbacks[0].resolve('synthetic-late-approval');
    await vi.waitFor(async () => {
      expect(await f.invoke(GETTOK_CHANNELS.snapshot)).toMatchObject({
        phase: 'connected',
        accountId: '1',
      });
    });
    expect(f.sender.listenerCount('did-start-navigation')).toBe(0);
    expect(f.client.exchange).not.toHaveBeenCalled();
    expect((await f.store.read()).currentGrantId).toBe('grant-1');
  });

  it('releases the renderer only when the approved account switch reaches its terminal state', async () => {
    const f = await setup();
    f.client.exchange.mockResolvedValueOnce(f.token('2', 'grant-2'));
    f.client.status.mockResolvedValue(status('2', 'grant-2'));
    await f.invoke(GETTOK_CHANNELS.signIn);
    expect(f.sender.listenerCount('destroyed')).toBe(1);
    f.callbacks[0].resolve('synthetic-approval');
    await vi.waitFor(async () => {
      expect(await f.invoke(GETTOK_CHANNELS.snapshot)).toMatchObject({
        phase: 'connected',
        accountId: '2',
      });
      expect(f.sender.listenerCount('destroyed')).toBe(0);
    });
    expect(f.sender.listenerCount('render-process-gone')).toBe(0);
    expect(f.sender.listenerCount('did-start-navigation')).toBe(0);
    expect((await f.store.read()).currentGrantId).toBe('grant-2');
  });
  it('requires the renderer-selected account id and forwards it through disconnect IPC', async () => {
    const f = await setup();
    await expect(f.invoke(GETTOK_CHANNELS.disconnect)).rejects.toThrow(
      'Select the GetTok account to disconnect.'
    );
    await expect(f.invoke(GETTOK_CHANNELS.disconnect, '2')).rejects.toThrow(
      'account changed before disconnect'
    );
    expect(f.client.revoke).not.toHaveBeenCalled();

    await f.invoke(GETTOK_CHANNELS.disconnect, '1');

    expect(f.client.revoke).toHaveBeenCalledExactlyOnceWith('fixture-access-grant-1');
    expect((await f.store.read()).connections['grant-1']).toMatchObject({
      accountId: '1',
      revoked: true,
      revocationPending: false,
    });
  });
});

describe('GetTok upgrade portal', () => {
  it('opens a provider upgrade link only on the configured GetTok origin', async () => {
    const f = await setup();
    await f.invoke(GETTOK_CHANNELS.portal, {
      upgradeUrl: 'https://gettok.example/subscriptions?intent=upgrade',
    });
    await f.invoke(GETTOK_CHANNELS.portal, {
      upgradeUrl: 'https://gettok.example.attacker.test/subscriptions',
    });
    await f.invoke(GETTOK_CHANNELS.portal, { upgradeUrl: 42 });
    await f.invoke(GETTOK_CHANNELS.portal);
    expect(f.openExternal).toHaveBeenCalledTimes(4);
    expect(f.openExternal).toHaveBeenNthCalledWith(
      1,
      'https://gettok.example/subscriptions?intent=upgrade'
    );
    for (const call of [2, 3, 4])
      expect(f.openExternal).toHaveBeenNthCalledWith(call, 'https://gettok.example/subscriptions');
  });
});
