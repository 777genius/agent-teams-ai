// @vitest-environment node
import { randomBytes } from 'node:crypto';
import { request as httpRequest } from 'node:http';

import { EXTERNAL_AGENT_CONNECTION_CHANNELS } from '@features/external-agent-connection/contracts';
import { createDesktopExternalAgentConnection } from '@features/external-agent-connection/main/composition/createDesktopExternalAgentConnection';
import {
  getDesktopMcpChildEnvironment,
  isDesktopMcpControlAvailable,
} from '@features/external-agent-connection/main/desktopMcpEnvironment';
import { registerExternalAgentConnectionIpc } from '@features/external-agent-connection/main/registerExternalAgentConnectionIpc';
import { createExternalAgentConnectionBridge } from '@features/external-agent-connection/preload';
import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';

import type { McpRegistrationStore } from '@features/external-agent-connection/main/mcpRegistrationStore';
import type { NativeRendererCdp } from '@features/external-agent-connection/main/NativeRendererCdp';
import type { IpcMain, IpcMainInvokeEvent, WebContents } from 'electron';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function credentials(): McpRegistrationStore {
  let token = randomBytes(32).toString('base64url');
  return {
    read: async () => token,
    rotate: async () => {
      token = randomBytes(32).toString('base64url');
      return token;
    },
  };
}

describe('desktop connection bound HTTP lifecycle', () => {
  // A root update before an admitted write settles would save this draft in the wrong root.
  it('drains the old root, replaces the child context and rejects stale writes and self-drains', async () => {
    let root = '/sandbox/connection-old';
    let local = true;
    let controlReady = false;
    let controlUrl = '';
    const request = (url: string, headers: Record<string, string> = {}, signal?: AbortSignal) =>
      fetch(`${controlUrl}${url}`, { method: 'POST', headers, signal });
    let handle: { url: string; generation: number } | null = null;
    let generation = 0;
    let liveConsumers = false;
    let startupFailure = true;
    let liveRuntimeConsumers = false;
    let reconfigureFails = false;
    const spawnedEnvironments: Record<string, string>[] = [];
    const order: string[] = [];
    let preparePrivateChild!: () => Promise<{
      environment: Record<string, string>;
      revoke(): void;
    }>;
    let revokePrivateChild: (() => void) | undefined;
    const mcp = {
      configurePrivateChild: (prepare: typeof preparePrivateChild) => {
        preparePrivateChild = prepare;
        return () => revokePrivateChild?.();
      },
      getCurrentHandle: () => handle,
      assertNoLiveConsumers: async () => {
        if (liveConsumers) throw new Error('Stop teams using MCP before switching.');
      },
      ensureStarted: async () => {
        if (startupFailure) throw new Error('Sandbox MCP startup failed');
        if (!handle) {
          const privateChild = await preparePrivateChild();
          revokePrivateChild = privateChild.revoke;
          const shared = getDesktopMcpChildEnvironment();
          expect(shared.AGENT_TEAMS_MCP_BRIDGE_TOKEN).toBeUndefined();
          expect(shared.AGENT_TEAMS_MCP_REGISTRATION_TOKEN).toBeUndefined();
          spawnedEnvironments.push(
            getDesktopMcpChildEnvironment({ AGENT_TEAMS_MCP_CLAUDE_DIR: '/foreign' })
          );
          handle = { url: 'http://127.0.0.1:41001/mcp', generation: ++generation };
          order.push(`start:${root}`);
        }
        return handle;
      },
      stop: async () => {
        revokePrivateChild?.();
        order.push(`stop:${root}`);
        handle = null;
      },
      appContext: { bind: () => () => undefined },
    };
    const connection = createDesktopExternalAgentConnection({
      mcpCredentials: credentials(),
      captureBackendOwner: () => ({ selected: true, isCurrent: () => true }),
      isTrustedRenderer: () => true,
      appInstanceId: 'sandbox-instance',
      userDataPath: '/sandbox/profile',
      getRoot: () => root,
      getMainContents: () => null,
      getCdpEnabled: () => false,
      getAppVersion: () => 'test',
      isLocalContext: () => local,
      getControlUrl: () => (controlReady ? controlUrl : null),
      startControl: async () => {
        controlReady = true;
      },
      reconfigureRoot: () => {
        if (reconfigureFails) throw new Error('Root services unavailable');
        order.push(`reconfigure:${root}`);
      },
      cdp: {
        read: async () => ({
          cdp: {
            status: 'disabled',
            httpOrigin: null,
            browserWsUrl: null,
            rendererTargetId: null,
            rendererWsUrl: null,
            targetGeneration: 0,
          },
          reason: null,
        }),
      } as unknown as NativeRendererCdp,
      mcp,
      httpEnabled: true,
      assertNoLiveRuntimeConsumers: () => {
        if (liveRuntimeConsumers) throw new Error('Stop teams using MCP before switching.');
      },
    });
    let app = Fastify();
    connection.registerHttp(app);
    const admitted = deferred();
    const finishWrite = deferred();
    const writtenRoots: string[] = [];
    const shutdownAdmitted = deferred(),
      finishShutdownWrite = deferred();
    const installDraftRoutes = (server: ReturnType<typeof Fastify>) => {
      server.post('/api/draft', async () => {
        admitted.resolve();
        await finishWrite.promise;
        writtenRoots.push(root);
        return { saved: true };
      });
      for (const url of ['/api/ssh/connect', '/api/ssh/disconnect']) {
        server.post(url, () => ({ ignored: true }));
      }
      server.post('/api/hung', async () => {
        shutdownAdmitted.resolve();
        await finishShutdownWrite.promise;
        return {};
      });
    };
    installDraftRoutes(app);
    controlUrl = await app.listen({ host: '127.0.0.1', port: 0 });
    try {
      expect((await fetch(`${controlUrl}/api/app/connection`)).status).toBe(200);
      const foreignHostStatus = await new Promise<number | undefined>((resolve, reject) => {
        const request = httpRequest(
          `${controlUrl}/api/app/connection`,
          { headers: { Host: 'foreign.example' } },
          (response) => {
            response.resume();
            resolve(response.statusCode);
          }
        );
        request.on('error', reject);
        request.end();
      });
      expect(foreignHostStatus).toBe(403);
      expect(
        (
          await fetch(`${controlUrl}/api/app/connection`, {
            headers: { Origin: 'https://foreign.example' },
          })
        ).status
      ).toBe(403);
      const failed = await connection.retryConnection();
      expect(failed.mcp.status).toBe('error');
      expect(failed.errorCode).toBe('MCP_START_FAILED');
      expect(failed.reason).toBe('Sandbox MCP startup failed');
      // Another owned supervisor consumer can recover without a facade retry.
      startupFailure = false;
      await mcp.ensureStarted();
      const before = await connection.getConnectionInfo();
      expect(before.mcp.status).toBe('ready');
      const registration = await connection.getMcpRegistration!(before.context);
      expect(JSON.stringify(before).includes(registration.token)).toBe(false);
      expect(before.mcp.authentication).toBe('bearer');
      expect(before.capabilities.draftCreation).toBe(true);
      expect(before.errorCode).toBeNull();
      expect(before.reason).toBeNull();
      expect(before.recovery).toBeNull();
      liveRuntimeConsumers = true;
      await expect(
        connection.updateRoot(() => {
          root = '/sandbox/wrong';
        })
      ).rejects.toThrow('Stop teams');
      await expect(
        connection.changeContext(() => {
          local = false;
        })
      ).rejects.toThrow('Stop teams');
      expect((await connection.getConnectionInfo()).context).toEqual(before.context);
      expect(local).toBe(true);
      expect(root).toBe('/sandbox/connection-old');
      expect(order).toEqual(['start:/sandbox/connection-old']);
      liveRuntimeConsumers = false;
      const oldApp = app;
      app = Fastify();
      connection.registerHttp(app);
      installDraftRoutes(app);
      controlUrl = await app.listen({ host: '127.0.0.1', port: 0 });
      await oldApp.close();
      const drift = await connection.getConnectionInfo();
      expect(drift.mcp.status).toBe('error');
      expect(drift.mcp.url).toBeNull();
      liveConsumers = true;
      const busy = await connection.retryConnection();
      expect(busy.mcp.status).toBe('error');
      expect(busy.reason).toContain('Stop teams');
      expect(busy.context).toEqual(before.context);
      expect(order).toEqual(['start:/sandbox/connection-old']);
      liveConsumers = false;
      const replacement = await connection.retryConnection();
      expect(replacement.mcp.status).toBe('ready');
      expect(spawnedEnvironments.at(-1)?.AGENT_TEAMS_BOUND_CONTROL_URL).toBe(controlUrl);
      expect(replacement.context.connectionGeneration).toBeGreaterThan(
        before.context.connectionGeneration
      );
      handle = null; // The supervisor's observable state after unexpected child exit.
      const crash = await connection.getConnectionInfo();
      expect(crash.mcp.status).toBe('error');
      expect(crash.recovery).toContain('Retry');
      const resumed = await connection.retryConnection();
      expect(resumed.mcp.status).toBe('ready');
      const firstChild = getDesktopMcpChildEnvironment();
      const secondChild = getDesktopMcpChildEnvironment();
      expect(JSON.parse(firstChild.AGENT_TEAMS_BOUND_CONTEXT_JSON)).toEqual(resumed.context);
      expect(secondChild.AGENT_TEAMS_BOUND_CONTEXT_JSON).toBe(
        firstChild.AGENT_TEAMS_BOUND_CONTEXT_JSON
      );
      expect((await connection.getConnectionInfo()).context).toEqual(resumed.context);
      expect(isDesktopMcpControlAvailable()).toBe(true);
      const rootOrderOffset = order.length;
      const headers = { 'x-agent-teams-app-context': JSON.stringify(resumed.context) };
      const socket = new AbortController();
      const write = request('/api/draft', headers, socket.signal);
      await admitted.promise;
      socket.abort();
      await expect(write).rejects.toMatchObject({ name: 'AbortError' });
      const update = connection.updateRoot(() => {
        root = '/sandbox/connection-new';
        order.push('update');
      });
      await vi.waitFor(async () => {
        expect((await connection.getConnectionInfo()).control.status).toBe('starting');
      });
      expect((await request('/api/draft', headers)).status).toBe(409);
      expect(isDesktopMcpControlAvailable()).toBe(false);
      expect(root).toBe('/sandbox/connection-old');
      expect(order).toHaveLength(rootOrderOffset);
      finishWrite.resolve();
      await update;
      expect(writtenRoots).toEqual(['/sandbox/connection-old']);
      expect(order.slice(rootOrderOffset)).toEqual([
        'stop:/sandbox/connection-old',
        'update',
        'reconfigure:/sandbox/connection-new',
        'start:/sandbox/connection-new',
      ]);
      expect(spawnedEnvironments.slice(-2).map((env) => env.AGENT_TEAMS_MCP_CLAUDE_DIR)).toEqual([
        '/sandbox/connection-old',
        '/sandbox/connection-new',
      ]);
      const after = await connection.getConnectionInfo();
      expect(after.context.connectionGeneration).toBeGreaterThan(
        before.context.connectionGeneration
      );
      expect(after.context.dataRootFingerprint).not.toBe(before.context.dataRootFingerprint);
      expect((await request('/api/draft', headers)).status).toBe(409);
      const newHeaders = { 'x-agent-teams-app-context': JSON.stringify(after.context) };
      for (const url of ['/api/app/connection/retry', '/api/ssh/connect', '/api/ssh/disconnect']) {
        expect((await request(url, newHeaders)).status).toBe(409);
      }
      // A failed local switch must resume native launches against the actual root.
      await expect(
        connection.changeContext(() => {
          throw new Error('SSH connect failed');
        })
      ).rejects.toThrow('SSH connect failed');
      expect(() => connection.assertLaunchAdmission()).not.toThrow();
      expect((await connection.getConnectionInfo()).mcp.status).toBe('ready');
      expect(spawnedEnvironments.at(-1)?.AGENT_TEAMS_MCP_CLAUDE_DIR).toBe(root);
      await expect(
        connection.updateRoot(() => {
          root = '/sandbox/connection-failed-update';
          throw new Error('Config write failed');
        })
      ).rejects.toThrow('Config write failed');
      expect(() => connection.assertLaunchAdmission()).not.toThrow();
      expect(spawnedEnvironments.at(-1)?.AGENT_TEAMS_MCP_CLAUDE_DIR).toBe(
        '/sandbox/connection-failed-update'
      );
      await connection.updateRoot(() => {
        root = '/sandbox/connection-new';
      });
      reconfigureFails = true;
      await expect(
        connection.changeContext(() => {
          throw new Error('SSH connect failed');
        })
      ).rejects.toThrow('SSH connect failed');
      expect(() => connection.assertLaunchAdmission()).toThrow('changing context');
      expect(handle).toBeNull();
      reconfigureFails = false;
      expect((await connection.retryConnection()).mcp.status).toBe('ready');
      // A partially completed remote switch cannot restore local authority.
      await expect(
        connection.changeContext(() => {
          local = false;
          throw new Error('Remote setup failed');
        })
      ).rejects.toThrow('Remote setup failed');
      expect(() => connection.assertLaunchAdmission()).toThrow('changing context');
      const remote = await connection.getConnectionInfo();
      expect(remote.mcp.url).toBeNull();
      expect(remote.cdp.httpOrigin).toBeNull();
      expect(remote.capabilities.rendererControl).toBe(false);
      expect(() => getDesktopMcpChildEnvironment()).toThrow('unavailable');
      await connection.changeContext(() => {
        local = true;
      });
      const finalInfo = await connection.getConnectionInfo();
      const hung = request('/api/hung', {
        'x-agent-teams-app-context': JSON.stringify(finalInfo.context),
      });
      await shutdownAdmitted.promise;
      const parked = connection.updateRoot(() => {
        root = '/sandbox/must-not-write';
      });
      const rejected = expect(parked).rejects.toThrow('shutting down');
      await vi.waitFor(async () =>
        expect((await connection.getConnectionInfo()).control.status).toBe('starting')
      );
      await connection.shutdown();
      expect(isDesktopMcpControlAvailable()).toBe(false);
      expect(handle).toBeNull();
      expect(root).toBe('/sandbox/connection-new');
      finishShutdownWrite.resolve();
      await hung;
      await rejected;
      expect(root).toBe('/sandbox/connection-new');
    } finally {
      finishWrite.resolve();
      finishShutdownWrite.resolve();
      await connection.shutdown();
      await app.close();
    }
  });
});

it('reports an intentionally disabled HTTP bridge with a distinct recovery code', async () => {
  const connection = createDesktopExternalAgentConnection({
    mcpCredentials: credentials(),
    captureBackendOwner: () => ({ selected: true, isCurrent: () => true }),
    isTrustedRenderer: () => true,
    appInstanceId: 'sandbox-disabled',
    userDataPath: '/sandbox/profile',
    getRoot: () => '/sandbox/root',
    getMainContents: () => null,
    getCdpEnabled: () => false,
    getAppVersion: () => 'test',
    isLocalContext: () => true,
    getControlUrl: () => null,
    startControl: vi.fn(),
    reconfigureRoot: vi.fn(),
    cdp: {
      read: async () => ({
        cdp: {
          status: 'disabled',
          httpOrigin: null,
          browserWsUrl: null,
          rendererTargetId: null,
          rendererWsUrl: null,
          targetGeneration: 0,
        },
        reason: null,
      }),
    } as unknown as NativeRendererCdp,
    mcp: {
      configurePrivateChild: () => () => undefined,
      getCurrentHandle: () => null,
      ensureStarted: vi.fn(),
      stop: vi.fn(async () => undefined),
      appContext: { bind: () => () => undefined },
    },
    httpEnabled: false,
  });
  try {
    const info = await connection.retryConnection();
    expect(info.mcp.status).toBe('error');
    expect(info.errorCode).toBe('MCP_HTTP_DISABLED');
    expect(info.mcp.url).toBeNull();
  } finally {
    await connection.shutdown();
  }
});

it('delivers a confirmation only for the current app context and keeps it until dismissed', async () => {
  const send = vi.fn();
  let windowReady = true;
  let cdpAccessReady = false;
  const connection = createDesktopExternalAgentConnection({
    mcpCredentials: credentials(),
    captureBackendOwner: () => ({ selected: true, isCurrent: () => true }),
    isTrustedRenderer: () => true,
    appInstanceId: 'confirmation-sandbox',
    userDataPath: '/sandbox/confirmation-profile',
    getRoot: () => '/sandbox/confirmation-root',
    getMainContents: () =>
      ({ isDestroyed: () => false, isLoadingMainFrame: () => !windowReady, send }) as never,
    getCdpEnabled: () => false,
    getAppVersion: () => 'test',
    isLocalContext: () => true,
    getControlUrl: () => null,
    startControl: vi.fn(),
    reconfigureRoot: vi.fn(),
    cdp: {
      read: async () => ({
        cdp: {
          status: cdpAccessReady ? 'ready' : 'disabled',
          httpOrigin: cdpAccessReady ? 'http://127.0.0.1:43002' : null,
          browserWsUrl: cdpAccessReady ? 'ws://127.0.0.1:43002/devtools/browser/sandbox' : null,
          rendererTargetId: cdpAccessReady ? 'sandbox-renderer' : null,
          rendererWsUrl: cdpAccessReady
            ? 'ws://127.0.0.1:43002/devtools/page/sandbox-renderer'
            : null,
          targetGeneration: 0,
        },
        reason: null,
      }),
    } as unknown as NativeRendererCdp,
    mcp: {
      configurePrivateChild: () => () => undefined,
      getCurrentHandle: () => null,
      ensureStarted: vi.fn(),
      stop: vi.fn(async () => undefined),
      appContext: { bind: () => () => undefined },
    },
    httpEnabled: true,
  });
  const app = Fastify();
  connection.registerHttp(app);
  const address = await app.listen({ host: '127.0.0.1', port: 0 });
  const post = (body: unknown) =>
    fetch(`${address}/api/app/connection/confirmation`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  try {
    const expectedContext = (await connection.getConnectionInfo()).context;
    expect(
      (
        await post({
          agentName: 'Codex',
          expectedContext: { ...expectedContext, appInstanceId: 'other' },
        })
      ).status
    ).toBe(409);
    expect((await post({ agentName: 'bad\nname', expectedContext })).status).toBe(400);
    expect((await post({ agentName: 'Codex', expectedContext, cdpVerified: true })).status).toBe(
      409
    );
    expect((await post({ agentName: 'Codex', expectedContext, cdpVerified: 'yes' })).status).toBe(
      400
    );
    windowReady = false;
    expect((await post({ agentName: 'Codex', expectedContext })).status).toBe(503);
    expect(send).not.toHaveBeenCalled();
    windowReady = true;
    cdpAccessReady = true;
    expect(
      await (await post({ agentName: 'Codex', expectedContext, cdpVerified: true })).json()
    ).toEqual({
      accepted: true,
    });
    const pending = await connection.getPendingConfirmation!();
    expect(pending).toEqual({ id: expect.any(String), agentName: 'Codex', cdpVerified: true });
    expect(send).toHaveBeenCalledWith('external-agent-connection:confirmation', pending);
    expect((await post({ agentName: 'Claude Code', expectedContext })).status).toBe(429);
    expect(send).toHaveBeenCalledTimes(1);
    await connection.dismissConfirmation!('other');
    expect(await connection.getPendingConfirmation!()).toEqual(pending);
    await connection.dismissConfirmation!(pending!.id);
    expect(await connection.getPendingConfirmation!()).toBeNull();
    expect(send).toHaveBeenLastCalledWith('external-agent-connection:confirmation', null);

    expect((await post({ agentName: 'Codex', expectedContext })).status).toBe(200);
    await connection.updateRoot(() => undefined);
    expect(await connection.getPendingConfirmation!()).toBeNull();
    expect(send).toHaveBeenLastCalledWith('external-agent-connection:confirmation', null);

    const rootContext = (await connection.getConnectionInfo()).context;
    expect((await post({ agentName: 'Codex', expectedContext: rootContext })).status).toBe(200);
    await connection.changeContext(() => undefined);
    expect(await connection.getPendingConfirmation!()).toBeNull();
    expect(send).toHaveBeenLastCalledWith('external-agent-connection:confirmation', null);

    const switchedContext = (await connection.getConnectionInfo()).context;
    expect((await post({ agentName: 'Codex', expectedContext: switchedContext })).status).toBe(200);
    await connection.closeAdmission();
    expect(await connection.getPendingConfirmation!()).toBeNull();
    expect(send).toHaveBeenLastCalledWith('external-agent-connection:confirmation', null);
  } finally {
    await connection.shutdown();
    await app.close();
  }
});

it('issues registration only through the original renderer IPC and rechecks its document after awaited secure reads', async () => {
  const frame = { url: 'app://original/index.html' };
  const contents = { mainFrame: frame, isDestroyed: () => false, isLoadingMainFrame: () => false };
  let prepare!: () => Promise<{ environment: Record<string, string>; revoke(): void }>;
  let active: { environment: Record<string, string>; revoke(): void } | undefined;
  let handle: { url: string; generation: number } | null = null;
  const store = credentials(),
    read = store.read;
  let pauseRead: ReturnType<typeof deferred> | undefined;
  store.read = vi.fn(async (root) => {
    await pauseRead?.promise;
    return read(root);
  });
  const connection = createDesktopExternalAgentConnection({
    appInstanceId: 'copy-original',
    userDataPath: '/sandbox/copy-profile',
    mcpCredentials: store,
    captureBackendOwner: () => ({ selected: true, isCurrent: () => true }),
    getRoot: () => '/sandbox/copy-root',
    getMainContents: () => contents as unknown as WebContents,
    isTrustedRenderer: (url) => url === 'app://original/index.html',
    getCdpEnabled: () => false,
    getAppVersion: () => 'test',
    isLocalContext: () => true,
    getControlUrl: () => 'http://127.0.0.1:41002',
    startControl: async () => {},
    reconfigureRoot: () => {},
    cdp: {
      read: async () => ({
        cdp: {
          status: 'disabled',
          httpOrigin: null,
          browserWsUrl: null,
          rendererTargetId: null,
          rendererWsUrl: null,
          targetGeneration: 0,
        },
        reason: null,
      }),
    } as unknown as NativeRendererCdp,
    mcp: {
      configurePrivateChild: (factory) => {
        prepare = factory;
        return () => active?.revoke();
      },
      appContext: { bind: () => () => undefined },
      getCurrentHandle: () => handle,
      ensureStarted: async () => {
        active = await prepare();
        getDesktopMcpChildEnvironment();
        handle = { url: 'http://127.0.0.1:41001/mcp', generation: 1 };
      },
      stop: async () => {
        active?.revoke();
        handle = null;
      },
    },
    httpEnabled: true,
  });
  const handlers = new Map<string, Parameters<IpcMain['handle']>[1]>();
  registerExternalAgentConnectionIpc(
    {
      handle: (name, listener) => {
        handlers.set(name, listener);
      },
    },
    connection
  );
  let event = { sender: contents, senderFrame: frame } as unknown as IpcMainInvokeEvent;
  const bridge = createExternalAgentConnectionBridge({
    invoke: async (name, ...args) => handlers.get(name)!(event, ...args),
    on: vi.fn(),
    removeListener: vi.fn(),
  });
  try {
    const info = await connection.retryConnection();
    const captured = await bridge.getMcpRegistration!(info.context);
    expect(captured.token === active!.environment.AGENT_TEAMS_MCP_REGISTRATION_TOKEN).toBe(true);
    expect(JSON.stringify(await bridge.getConnectionInfo()).includes(captured.token)).toBe(false);
    for (const foreign of [
      { sender: { ...contents }, senderFrame: frame },
      { sender: contents, senderFrame: { ...frame } },
      { sender: contents, senderFrame: null },
    ]) {
      event = foreign as unknown as IpcMainInvokeEvent;
      const before = vi.mocked(store.read).mock.calls.length;
      await expect(bridge.getMcpRegistration!(info.context)).rejects.toThrow('Original app window');
      expect(vi.mocked(store.read).mock.calls.length).toBe(before);
    }
    event = { sender: contents, senderFrame: frame } as unknown as IpcMainInvokeEvent;
    frame.url = 'https://foreign.example/';
    await expect(bridge.getMcpRegistration!(info.context)).rejects.toThrow('Original app window');
    frame.url = 'app://original/index.html';
    pauseRead = deferred();
    const pending = bridge.getMcpRegistration!(info.context);
    const rejected = expect(pending).rejects.toThrow('Original app window');
    frame.url = 'https://foreign.example/';
    pauseRead.resolve();
    await rejected;
    expect(handlers.has(EXTERNAL_AGENT_CONNECTION_CHANNELS.registration)).toBe(true);
  } finally {
    pauseRead?.resolve();
    await connection.shutdown();
  }
});
