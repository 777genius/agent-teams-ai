import { createHash, randomUUID } from 'node:crypto';

import { buildOpenCodeAppProfileScope } from '@main/services/team/opencode/bridge/OpenCodeMcpBridgeEnv';

import {
  BOUND_CONTROL_CONTEXT_ENV,
  BOUND_CONTROL_URL_ENV,
  EXTERNAL_AGENT_CONNECTION_CHANNELS,
  MCP_BACKEND_OWNER_ENV,
  MCP_BRIDGE_TOKEN_ENV,
  MCP_REGISTRATION_TOKEN_ENV,
} from '../../contracts';
import { hasReadyRendererAccess } from '../../core/domain/connectionSetupPrompt';
import { BoundControlContext } from '../BoundControlContext';
import { configureDesktopMcpEnvironment } from '../desktopMcpEnvironment';
import { ExternalAgentConnection } from '../ExternalAgentConnection';
import { registerBoundControlHttp } from '../registerBoundControlHttp';

import type {
  AppConnectionContext,
  ExternalAgentConfirmation,
  ExternalAgentConnectionApi,
} from '../../contracts';
import type { McpRegistrationStore } from '../mcpRegistrationStore';
import type { NativeRendererCdp } from '../NativeRendererCdp';
import type { IpcMainInvokeEvent, WebContents } from 'electron';
import type { FastifyInstance } from 'fastify';

interface Dependencies {
  appInstanceId: string;
  userDataPath: string;
  cdp: NativeRendererCdp;
  mcpCredentials: McpRegistrationStore;
  captureBackendOwner(): { readonly selected: boolean; isCurrent(): boolean } | undefined;
  getRoot(): string;
  getMainContents(): WebContents | null;
  isTrustedRenderer(url: string): boolean;
  getCdpEnabled(): boolean;
  getAppVersion(): string;
  isLocalContext(): boolean;
  getControlUrl(): string | null;
  startControl(): Promise<void>;
  reconfigureRoot(): Promise<void> | void;
  mcp: {
    getCurrentHandle(): { url: string; generation: number } | null;
    ensureStarted(): Promise<unknown>;
    assertNoLiveConsumers?(): Promise<void>;
    stop(options?: { preventRestart?: boolean }): Promise<void>;
    appContext: { bind(env: Record<string, string | undefined>, httpEnabled: boolean): () => void };
    configurePrivateChild(
      factory: () => Promise<{ environment: Record<string, string>; revoke(): void }>
    ): () => void;
  };
  httpEnabled: boolean;
  hasTeamManagement?(): boolean;
  assertNoLiveRuntimeConsumers?(): void;
}

export interface DesktopExternalAgentConnection extends ExternalAgentConnectionApi {
  registerHttp(app: FastifyInstance): void;
  withExpectedContext<T>(expected: AppConnectionContext, operation: () => Promise<T>): Promise<T>;
  withMcpBridge<T>(
    headers: Record<string, string | string[] | undefined>,
    operation: (isCurrent: () => boolean) => Promise<T>
  ): Promise<T>;
  assertMcpRegistrationSender(event: IpcMainInvokeEvent, expected?: AppConnectionContext): void;
  assertLaunchAdmission(): void;
  updateRoot(applyConfig: () => void): Promise<void>;
  changeContext(operation: () => Promise<void> | void): Promise<void>;
  closeAdmission(): Promise<void>;
  shutdown(): Promise<void>;
}

/** Owns desktop authority; provider adapters consume the same existing MCP supervisor. */
export function createDesktopExternalAgentConnection(
  deps: Dependencies
): DesktopExternalAgentConnection {
  const context = new BoundControlContext(deps.appInstanceId, deps.getRoot());
  const profileFingerprint = createHash('sha256').update(deps.userDataPath).digest('hex');
  let pendingConfirmation: ExternalAgentConfirmation | null = null;
  let tail = Promise.resolve();
  let stopping = false;
  let boundControlUrl: string | null = null;
  let shutdownStop: Promise<void> | null = null;
  let shutdownDrain: Promise<void> | null = null;
  let revokeAuthority: (() => void) | null = null;
  let registrationRotationRequired = false;
  let privateOwner: {
    selected: boolean;
    context: AppConnectionContext;
    isCurrent(): boolean;
  } | null = null;
  const serialize = <T>(operation: () => Promise<T>): Promise<T> => {
    const result = tail.then(operation);
    tail = result.then(
      () => undefined,
      () => undefined
    );
    return result;
  };
  const bindAuthority = (): void => {
    revokeAuthority?.();
    const root = deps.getRoot();
    const identity = {
      AGENT_TEAMS_MCP_CLAUDE_DIR: root,
      CLAUDE_TEAM_APP_INSTANCE_ID: deps.appInstanceId,
      CLAUDE_TEAM_APP_PROFILE_SCOPE: buildOpenCodeAppProfileScope(deps.userDataPath, root),
    };
    revokeAuthority = deps.mcp.appContext.bind(identity, deps.httpEnabled);
  };
  bindAuthority();
  const revokePrivateFactory = deps.mcp.configurePrivateChild(async () => {
    const original = context.snapshot(),
      root = deps.getRoot(),
      controlUrl = deps.getControlUrl(),
      owner = deps.captureBackendOwner();
    const selected = owner?.selected;
    const ownerCurrent = () => {
      try {
        return owner?.isCurrent() === true;
      } catch {
        return false;
      }
    };
    if (
      stopping ||
      !deps.httpEnabled ||
      !deps.isLocalContext() ||
      !controlUrl ||
      typeof selected !== 'boolean' ||
      !ownerCurrent()
    )
      throw new Error('App connection unavailable.');
    context.assertExpected(original);
    const rotateRegistration = selected && registrationRotationRequired;
    const registration = selected
      ? await (rotateRegistration
          ? deps.mcpCredentials.rotate(original.dataRootFingerprint)
          : deps.mcpCredentials.read(original.dataRootFingerprint))
      : undefined;
    context.assertExpected(original);
    if (
      stopping ||
      !deps.isLocalContext() ||
      !ownerCurrent() ||
      root !== deps.getRoot() ||
      controlUrl !== deps.getControlUrl()
    )
      throw new Error('App connection changed during preparation.');
    if (rotateRegistration) registrationRotationRequired = false;
    const bridge =
      registration === undefined ? undefined : context.captureMcpBridge(registration, ownerCurrent);
    const captured = { selected, context: original, isCurrent: ownerCurrent };
    privateOwner = captured;
    return {
      environment: {
        [MCP_BACKEND_OWNER_ENV]: selected ? 'host' : 'legacy',
        ...(bridge && registration !== undefined
          ? {
              [MCP_REGISTRATION_TOKEN_ENV]: registration,
              [MCP_BRIDGE_TOKEN_ENV]: bridge.token,
            }
          : {}),
      },
      revoke: () => {
        bridge?.revoke();
        if (privateOwner === captured) privateOwner = null;
      },
    };
  });
  const revokeEnvironment = configureDesktopMcpEnvironment(
    () => {
      const controlUrl = deps.getControlUrl();
      if (stopping || !context.isOpen || !deps.isLocalContext() || !controlUrl) {
        throw new Error('Desktop MCP control context is unavailable');
      }
      // Shared nonsecret context for existing provider consumers; private grants are separate.
      boundControlUrl = controlUrl;
      return Object.freeze({
        [BOUND_CONTROL_URL_ENV]: controlUrl,
        [BOUND_CONTROL_CONTEXT_ENV]: JSON.stringify(context.snapshot()),
        AGENT_TEAMS_MCP_CLAUDE_DIR: deps.getRoot(),
        CLAUDE_TEAM_APP_INSTANCE_ID: deps.appInstanceId,
        AGENT_TEAMS_MCP_HTTP_OWNER_PID: String(process.pid),
        CLAUDE_TEAM_APP_PROFILE_SCOPE: buildOpenCodeAppProfileScope(
          deps.userDataPath,
          deps.getRoot()
        ),
      });
    },
    () => !stopping && context.isOpen && deps.isLocalContext() && !!deps.getControlUrl()
  );
  const connection = new ExternalAgentConnection({
    ...deps,
    context,
    getMcpAuthentication: () => (privateOwner?.selected ? 'bearer' : undefined),
    isMcpAdmissionCurrent: () => {
      try {
        if (!privateOwner?.isCurrent()) return false;
        context.assertExpected(privateOwner.context);
        if (privateOwner.selected) context.readMcpRegistration(privateOwner.context);
        return true;
      } catch {
        return false;
      }
    },
    getProfileFingerprint: () => profileFingerprint,
    getBoundControlUrl: () => boundControlUrl,
    startControl: async () => {
      if (stopping || !deps.httpEnabled) throw new Error('Desktop MCP HTTP connection is disabled');
      await deps.startControl();
      if (deps.mcp.getCurrentHandle() && boundControlUrl !== deps.getControlUrl()) {
        await deps.mcp.assertNoLiveConsumers?.();
        deps.assertNoLiveRuntimeConsumers?.();
        await context.closeAdmission();
        await deps.mcp.stop();
        if (stopping) throw new Error('App connection is shutting down');
        context.rebind(deps.getRoot());
      }
    },
  });
  const restoreLocalContext = async () => {
    await deps.reconfigureRoot();
    if (stopping) throw new Error('App connection is shutting down');
    bindAuthority();
    if (registrationRotationRequired && deps.httpEnabled) {
      await deps.mcpCredentials.rotate(context.snapshot().dataRootFingerprint);
      registrationRotationRequired = false;
    }
    context.rebind(deps.getRoot());
    return connection.retryConnection();
  };
  const retryConnection = () =>
    serialize(async () => {
      if (!stopping && deps.isLocalContext() && !context.isOpen) return restoreLocalContext();
      return connection.retryConnection();
    });
  const clearConfirmation = (): void => {
    if (!pendingConfirmation) return;
    pendingConfirmation = null;
    const contents = deps.getMainContents();
    if (!contents || contents.isDestroyed()) return;
    try {
      contents.send(EXTERNAL_AGENT_CONNECTION_CHANNELS.confirmation, null);
    } catch {
      // The window may be closing while its connection admission is revoked.
    }
  };
  const change = (operation: () => Promise<void> | void, rootChanged: boolean) =>
    serialize(async () => {
      if (stopping) throw new Error('App connection is shutting down');
      await deps.mcp.assertNoLiveConsumers?.();
      deps.assertNoLiveRuntimeConsumers?.();
      await context.closeAdmission();
      registrationRotationRequired = true;
      clearConfirmation();
      if (stopping) throw new Error('App connection is shutting down');
      await deps.mcp.stop();
      if (stopping) throw new Error('App connection is shutting down');
      revokeAuthority?.();
      revokeAuthority = null;
      try {
        if (deps.httpEnabled) {
          await deps.mcpCredentials.rotate(context.snapshot().dataRootFingerprint);
          registrationRotationRequired = false;
        }
        await operation();
        if (rootChanged) await deps.reconfigureRoot();
        if (stopping) throw new Error('App connection is shutting down');
        bindAuthority();
        if (deps.isLocalContext()) {
          context.rebind(deps.getRoot());
          await connection.retryConnection();
        }
      } catch (error) {
        // Restore the actual local root only; a partial remote transition remains closed.
        if (!stopping && deps.isLocalContext()) await restoreLocalContext().catch(() => undefined);
        throw error;
      }
    });
  const closeAdmission = (): Promise<void> => {
    stopping = true;
    clearConfirmation();
    shutdownDrain ??= context.closeAdmission();
    return shutdownDrain;
  };
  return {
    withMcpBridge(headers, operation) {
      if (stopping || !deps.isLocalContext()) throw new Error('Local app connection required.');
      return context.withMcpBridge(headers, operation);
    },
    assertMcpRegistrationSender(event, expected) {
      const contents = deps.getMainContents();
      if (
        !contents ||
        contents.isDestroyed() ||
        contents.isLoadingMainFrame() ||
        event.sender !== contents ||
        !event.senderFrame ||
        event.senderFrame !== contents.mainFrame ||
        !deps.isTrustedRenderer(event.senderFrame.url)
      )
        throw new Error('Original app window required.');
      if (expected !== undefined) context.assertExpected(expected);
    },
    async getMcpRegistration(expected) {
      if (stopping || !deps.isLocalContext()) throw new Error('Local app connection required.');
      const captured = context.readMcpRegistration(expected);
      const current = await deps.mcpCredentials.read(expected.dataRootFingerprint);
      if (
        current !== captured ||
        context.readMcpRegistration(expected) !== captured ||
        !deps.mcp.getCurrentHandle()
      )
        throw new Error('App connection changed. Refresh it before copying.');
      return { token: captured, context: context.snapshot() };
    },
    async withExpectedContext(expected, operation) {
      if (!deps.isLocalContext()) throw new Error('APP_CONTEXT_MISMATCH: Local context required');
      const release = context.admit(expected);
      try {
        return await operation();
      } finally {
        release();
      }
    },
    assertLaunchAdmission() {
      if (stopping || !context.isOpen) {
        throw new Error('App connection is changing context. Retry the team launch.');
      }
    },
    closeAdmission,
    getConnectionInfo: () => connection.getConnectionInfo(),
    getPendingConfirmation: async () => pendingConfirmation,
    dismissConfirmation: async (id) => {
      if (pendingConfirmation?.id === id) clearConfirmation();
    },
    retryConnection,
    updateRoot: (applyConfig) => change(applyConfig, true),
    changeContext: (operation) => change(operation, false),
    registerHttp(app) {
      registerBoundControlHttp(app, context);
      app.get('/api/app/connection', () => connection.getConnectionInfo());
      app.post('/api/app/connection/retry', () => retryConnection());
      app.post('/api/app/connection/confirmation', async (request, reply) => {
        const body = request.body;
        if (!body || typeof body !== 'object' || Array.isArray(body))
          return reply.code(400).send({ error: 'Invalid confirmation request.' });
        const payload = body as Record<string, unknown>;
        if (
          Object.keys(payload).some(
            (key) => !['agentName', 'expectedContext', 'cdpVerified'].includes(key)
          ) ||
          (payload.cdpVerified !== undefined && typeof payload.cdpVerified !== 'boolean') ||
          typeof payload.agentName !== 'string' ||
          !payload.agentName.trim() ||
          payload.agentName.length > 80 ||
          // eslint-disable-next-line no-control-regex -- reject control characters in a displayed name
          /[\u0000-\u001f\u007f]/.test(payload.agentName)
        )
          return reply.code(400).send({ error: 'Invalid agent name.' });
        if (!deps.isLocalContext())
          return reply.code(409).send({ error: 'Local app context required.' });
        const release = context.admit(payload.expectedContext);
        try {
          if (payload.cdpVerified === true) {
            const live = await connection.getConnectionInfo();
            context.assertExpected(payload.expectedContext);
            if (!hasReadyRendererAccess(live)) {
              return reply
                .code(409)
                .send({ error: 'Interface access is not ready. Refresh the connection.' });
            }
          }
          const contents = deps.getMainContents();
          if (!contents || contents.isDestroyed() || contents.isLoadingMainFrame())
            return reply.code(503).send({ error: 'App window is not ready.' });
          if (pendingConfirmation) {
            return reply
              .code(429)
              .send({ error: 'Dismiss the current connection confirmation first.' });
          }
          const confirmation: ExternalAgentConfirmation = {
            id: randomUUID(),
            agentName: payload.agentName.trim(),
            ...(payload.cdpVerified === true ? { cdpVerified: true } : {}),
          };
          contents.send(EXTERNAL_AGENT_CONNECTION_CHANNELS.confirmation, confirmation);
          pendingConfirmation = confirmation;
          return { accepted: true };
        } finally {
          release();
        }
      });
    },
    shutdown() {
      void closeAdmission();
      revokeAuthority?.();
      revokeAuthority = null;
      // Teardown cannot wait behind a hung admitted request or lifecycle operation.
      shutdownStop ??= deps.mcp.stop({ preventRestart: true }).finally(() => {
        revokePrivateFactory();
        revokeEnvironment();
      });
      return shutdownStop;
    },
  };
}
