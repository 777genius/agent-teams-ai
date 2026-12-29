// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  AGENT_BACKEND_CONNECTIONS_CHANNEL,
  AGENT_BACKEND_INVOKE_CHANNEL,
} from '../../../src/features/agent-backend/contracts';
import {
  BackendOperationsFacade,
  DesktopBackendFeature,
} from '../../../src/features/agent-backend/main';
import {
  captureBackendSenderContext,
  captureDesktopRuntimeInstallation,
  configureDesktopHostBackup,
  isDesktopAgentBackendSelected,
  registerDesktopAgentBackend,
  removeDesktopAgentBackendHandlers,
  shutdownDesktopAgentBackend,
} from '../../../src/main/ipc/agentBackend';
import { createBackendSenderContextCapture } from '../../../src/main/composition/captureBackendSenderContext';
import { createPrepareProvisioningHandler } from '../../../src/main/ipc/teams/createPrepareProvisioningHandler';
import { ServiceContextRegistry } from '../../../src/main/services/infrastructure/ServiceContextRegistry';
import { withLegacyLaunchAdmission } from '../../../src/main/services/runtime/LegacyLaunchAdmission';

import type { ServiceContext } from '../../../src/main/services/infrastructure/ServiceContext';
import type { BrowserWindow, IpcMain, IpcMainInvokeEvent } from 'electron';

const url = 'http://localhost:5173/';

function renderer() {
  let currentUrl = url;
  const frame = {
    processId: 101,
    routingId: 202,
    frameToken: 'TEST-original-frame',
    isDestroyed: () => false,
    get url() {
      return currentUrl;
    },
  };
  const contents = { mainFrame: frame, isDestroyed: () => false, getURL: () => currentUrl };
  const window = { webContents: contents, isDestroyed: () => false } as unknown as BrowserWindow;
  const event = { sender: contents, senderFrame: frame } as unknown as IpcMainInvokeEvent;
  return {
    window,
    event,
    navigate: (next: string) => {
      currentUrl = next;
    },
  };
}

afterEach(async () => {
  await shutdownDesktopAgentBackend();
  removeDesktopAgentBackendHandlers();
  vi.restoreAllMocks();
});

describe('Desktop backend shell authority', () => {
  it.each([
    { env: {}, expected: 1 },
    { env: { AGENT_TEAMS_BACKEND_DESCRIPTOR_PATH: '' }, expected: 0 },
    { env: { AGENT_TEAMS_BACKEND_DESCRIPTOR_SHA256: '' }, expected: 0 },
    { env: { AGENT_TEAMS_BACKEND: 'legacy' }, expected: 0 },
    { env: {}, hostSelection: { path: '', sha256: '' }, expected: 0 },
  ])(
    'keeps explicit invalid startup authority outside first selection ($expected)',
    async ({ env, hostSelection, expected }) => {
      const main = renderer();
      const resolveFirstSelection = vi.fn(async () => null);
      registerDesktopAgentBackend({
        ipc: { handle: vi.fn(), removeHandler: vi.fn() },
        getMainWindow: () => main.window,
        getActiveContextId: () => 'local',
        captureActiveSelection: () => ({ contextId: 'local', isCurrent: () => true }),
        rendererIndexPath: '/TEST/renderer/index.html',
        userDataPath: '/TEST/first-selection-no-writes',
        env: { NODE_ENV: 'development', ...env },
        hostSelection,
        hostUnavailableReason: 'providers-unavailable',
        resolveFirstSelection,
      });
      const installation = await captureDesktopRuntimeInstallation(main.event, 'opencode');
      if (installation.kind === 'package-only') {
        await expect(installation.initializeFirstSelection!()).resolves.toBe(false);
      } else {
        expect(installation.kind).toBe('legacy');
      }
      expect(resolveFirstSelection).toHaveBeenCalledTimes(expected);
    }
  );

  it('requires the captured window, exact main frame and selected renderer URL', () => {
    const main = renderer();
    expect(captureBackendSenderContext(main.event, main.window, url, () => 'local')).toBe('local');
    expect(
      captureBackendSenderContext(main.event, renderer().window, url, () => 'local')
    ).toBeNull();
    const iframe = { ...main.event, senderFrame: { url } } as unknown as IpcMainInvokeEvent;
    expect(captureBackendSenderContext(iframe, main.window, url, () => 'local')).toBeNull();
    main.navigate(`${url}#task`);
    expect(captureBackendSenderContext(main.event, main.window, url, () => 'local')).toBe('local');
    for (const invalid of [
      'http://localhost:5174/',
      `${url}?foreign=1`,
      `${url}foreign`,
      'about:blank',
    ]) {
      main.navigate(invalid);
      expect(captureBackendSenderContext(main.event, main.window, url, () => 'local')).toBeNull();
    }
  });

  // Electron 44 commits every reload into a new main RenderFrameHost (new routing ID and token,
  // same process and URL): the new document is admitted, the old in-flight one and frames are not.
  it('admits the reloaded main frame while refusing the previous document and subframes', () => {
    const frame = (routingId: number, frameToken: string) => ({
      processId: 101,
      routingId,
      frameToken,
      isDestroyed: () => false,
      url,
    });
    const contents = {
      mainFrame: frame(1, 'TEST-before'),
      isDestroyed: () => false,
      getURL: () => url,
    };
    const window = { webContents: contents, isDestroyed: () => false } as unknown as BrowserWindow;
    const event = (senderFrame: unknown) =>
      ({ sender: contents, senderFrame }) as unknown as IpcMainInvokeEvent;
    const capture = createBackendSenderContextCapture({
      getMainWindow: () => window,
      expectedRendererUrl: url,
      getActiveContextId: () => 'local',
    });
    const before = event(contents.mainFrame);
    expect(capture(before)).toBe('local');
    contents.mainFrame = frame(8, 'TEST-after');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(capture(before)).toBeNull();
    expect(capture(event(contents.mainFrame))).toBe('local');
    expect(capture(event(frame(9, 'TEST-subframe')))).toBeNull();
    expect(capture(event({ ...contents.mainFrame }))).toBeNull();
    expect(capture(event(null))).toBeNull();
    // The expected in-flight refusal cannot hide a later refusal of a new sender.
    expect(warn.mock.calls.map(([, , fields]) => fields)).toEqual([
      expect.objectContaining({ inFlight: true, mainFrame: false, frameIds: false }),
      expect.objectContaining({ inFlight: false, mainFrame: false, frameIds: false }),
      expect.objectContaining({ inFlight: false, mainFrame: false, frameIds: true }),
      expect.objectContaining({ inFlight: false, frameAvailable: false }),
    ]);
  });

  it.each(['return-to-same-id', 'replace-same-id'] as const)(
    'revokes pending IPC operation and discovery after %s',
    async (change) => {
      const registry = new ServiceContextRegistry();
      const context = (id: string) =>
        ({
          id,
          type: id === 'local' ? 'local' : 'ssh',
          startFileWatcher: vi.fn(),
          stopFileWatcher: vi.fn(),
          retireDetailReads: vi.fn(),
          dispose: vi.fn(),
        }) as unknown as ServiceContext;
      registry.registerContext(context('local'));
      registry.registerContext(context('ssh:TEST'));
      const main = renderer();
      const handlers = new Map<string, Parameters<IpcMain['handle']>[1]>();
      let release!: () => void;
      const waiting = new Promise<void>((resolve) => {
        release = resolve;
      });
      vi.spyOn(DesktopBackendFeature.prototype, 'initialize').mockImplementation(() => waiting);
      vi.spyOn(DesktopBackendFeature.prototype, 'authorizeHandle').mockReturnValue(true);
      const dispatch = vi.spyOn(BackendOperationsFacade.prototype, 'invoke');
      const discover = vi.spyOn(DesktopBackendFeature.prototype, 'discoverBindings');
      registerDesktopAgentBackend({
        ipc: {
          handle(channel, handler) {
            handlers.set(channel, handler);
          },
          removeHandler(channel) {
            handlers.delete(channel);
          },
        },
        getMainWindow: () => main.window,
        getActiveContextId: () => registry.getActiveContextId(),
        captureActiveSelection: () => registry.captureActiveSelection(),
        rendererIndexPath: '/TEST/renderer/index.html',
        userDataPath: '/TEST/epoch-ipc-no-writes',
        env: { NODE_ENV: 'development' },
      });
      const operation = handlers.get(AGENT_BACKEND_INVOKE_CHANNEL)!(main.event, {
        handle: { handleId: 'TEST-original' },
        commandId: 'TEST-original-command',
        operation: 'tasks.list',
        payload: {},
      });
      const discovery = handlers.get(AGENT_BACKEND_CONNECTIONS_CHANNEL)!(main.event);
      if (change === 'replace-same-id') registry.replaceContext('local', context('local'));
      else {
        registry.switch('ssh:TEST');
        registry.switch('local');
      }
      release();
      expect(await operation).toEqual({ ok: false, code: 'forbidden', outcome: 'not-dispatched' });
      expect(await discovery).toEqual({ state: 'hold', bindings: [] });
      expect(dispatch).not.toHaveBeenCalled();
      expect(discover).not.toHaveBeenCalled();
      registry.dispose();
    }
  );

  it('retains the original renderer and context through first-selection discovery', async () => {
    const main = renderer();
    let current = true;
    let beforePrepare: (() => void) | undefined;
    const resolveFirstSelection = vi.fn(async (assertCurrent: () => void) => {
      beforePrepare = assertCurrent;
      current = false;
      assertCurrent();
      return null;
    });
    registerDesktopAgentBackend({
      ipc: { handle: vi.fn(), removeHandler: vi.fn() },
      getMainWindow: () => main.window,
      getActiveContextId: () => 'local',
      captureActiveSelection: () => ({ contextId: 'local', isCurrent: () => current }),
      rendererIndexPath: '/TEST/renderer/index.html',
      userDataPath: '/TEST/first-selection-no-writes',
      env: { NODE_ENV: 'development' },
      hostUnavailableReason: 'providers-unavailable',
      resolveFirstSelection,
    });
    const installation = await captureDesktopRuntimeInstallation(main.event, 'opencode');
    if (installation.kind !== 'package-only') throw new Error('Expected package-only installation');
    expect(resolveFirstSelection).not.toHaveBeenCalled();
    await expect(installation.initializeFirstSelection!()).rejects.toMatchObject({
      code: 'forbidden',
    });
    expect(resolveFirstSelection).toHaveBeenCalledTimes(1);
    current = true;
    main.navigate('about:blank');
    expect(beforePrepare).toThrow();
    await expect(installation.initializeFirstSelection!()).rejects.toMatchObject({
      code: 'forbidden',
    });
    expect(resolveFirstSelection).toHaveBeenCalledTimes(1);
  });

  it.each([
    'node-missing',
    'host-entry-missing',
    'providers-unavailable',
    'opencode-support-missing',
    'selection-failed',
    'initialization-failed',
  ] as const)('keeps Host selected and blocks Legacy execution after %s', async (reason) => {
    const main = renderer();
    const handlers = new Map<string, Parameters<IpcMain['handle']>[1]>();
    registerDesktopAgentBackend({
      ipc: {
        handle(channel, handler) {
          handlers.set(channel, handler);
        },
        removeHandler(channel) {
          handlers.delete(channel);
        },
      },
      getMainWindow: () => main.window,
      getActiveContextId: () => 'local',
      captureActiveSelection: () => ({ contextId: 'local', isCurrent: () => true }),
      rendererIndexPath: '/TEST/renderer/index.html',
      userDataPath: '/TEST/held-backend-no-writes',
      env: { NODE_ENV: 'development' },
      ...(reason === 'initialization-failed'
        ? { hostSelection: { path: '/TEST/missing-host-descriptor', sha256: 'a'.repeat(64) } }
        : { hostUnavailableReason: reason }),
    });
    expect(isDesktopAgentBackendSelected()).toBe(true);
    if (reason === 'providers-unavailable') {
      await expect(
        captureDesktopRuntimeInstallation(main.event, 'opencode')
      ).resolves.toMatchObject({ kind: 'package-only' });
      await expect(
        captureDesktopRuntimeInstallation(
          { ...main.event, sender: {} } as IpcMainInvokeEvent,
          'opencode'
        )
      ).rejects.toThrow('sender');
    } else if (reason === 'opencode-support-missing') {
      await expect(
        captureDesktopRuntimeInstallation(main.event, 'opencode')
      ).resolves.toMatchObject({ kind: 'support-only' });
      await expect(captureDesktopRuntimeInstallation(main.event, 'codex')).rejects.toThrow();
    } else
      await expect(captureDesktopRuntimeInstallation(main.event, 'opencode')).rejects.toThrow();
    expect(await handlers.get(AGENT_BACKEND_CONNECTIONS_CHANNEL)!(main.event)).toEqual({
      state: 'hold',
      unavailableReason: reason,
      bindings: [],
    });
    const legacyPrepare = vi.fn();
    const prepare = createPrepareProvisioningHandler(legacyPrepare);
    expect(await prepare(main.event)).toMatchObject({ success: true, data: { ready: false } });
    expect(legacyPrepare).not.toHaveBeenCalled();
    // The same admission wraps direct legacy team launch and its terminal/process allocation.
    const legacyLaunch = vi.fn();
    await expect(
      withLegacyLaunchAdmission('TEST-never-launch', legacyLaunch)
    ).rejects.toMatchObject({ reason: 'not-eligible' });
    expect(legacyLaunch).not.toHaveBeenCalled();
    let backup!: Parameters<
      Parameters<typeof configureDesktopHostBackup>[0]['configureSelectedHostBackup']
    >[0];
    configureDesktopHostBackup({
      withTeamIdentityFence: async (_name, operation) => operation(),
      configureSelectedHostBackup: (value) => {
        backup = value;
      },
    });
    // Unavailable Host backup must not prevent opening Settings or recovering an installation.
    await expect(backup.startup()).resolves.toBeUndefined();
    await expect(backup.tick()).resolves.toBeUndefined();
    expect(backup.sourceWriteAdmission).toBeDefined();
  });

  it('exposes safe unconfigured state, rejects forged operations and seals on shutdown', async () => {
    const main = renderer();
    const handlers = new Map<string, (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown>();
    const ipc = {
      handle: (
        channel: string,
        handler: (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown
      ) => {
        handlers.set(channel, handler);
      },
      removeHandler: (channel: string) => handlers.delete(channel),
    } as unknown as Pick<IpcMain, 'handle' | 'removeHandler'>;
    let contextId = 'local';
    registerDesktopAgentBackend({
      ipc,
      getMainWindow: () => main.window,
      getActiveContextId: () => contextId,
      captureActiveSelection: () => {
        const captured = contextId;
        return { contextId: captured, isCurrent: () => contextId === captured };
      },
      rendererIndexPath: '/TEST/renderer/index.html',
      userDataPath: '/TEST/unconfigured-backend-no-writes',
      env: { NODE_ENV: 'development', AGENT_TEAMS_BACKEND: 'legacy' },
    });
    const connections = handlers.get(AGENT_BACKEND_CONNECTIONS_CHANNEL)!;
    expect(await connections({ ...main.event })).toEqual({ state: 'unconfigured', bindings: [] });
    expect(isDesktopAgentBackendSelected()).toBe(false);
    const pending = connections({ ...main.event });
    contextId = 'ssh:test';
    expect(await pending).toEqual({ state: 'hold', bindings: [] });
    expect(
      await handlers.get(AGENT_BACKEND_INVOKE_CHANNEL)!(
        { ...main.event },
        {
          handle: { handleId: 'forged' },
          commandId: 'test-command',
          operation: 'tasks.list',
          payload: {},
        }
      )
    ).toEqual({ ok: false, code: 'forbidden', outcome: 'not-dispatched' });
    const drain = shutdownDesktopAgentBackend();
    expect(await connections({ ...main.event })).toEqual({ state: 'shutting-down', bindings: [] });
    await drain;
    removeDesktopAgentBackendHandlers();
    expect(handlers.size).toBe(0);
  });
});
