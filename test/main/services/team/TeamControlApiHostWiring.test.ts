// @vitest-environment node
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { runInNewContext } from 'node:vm';

import {
  buildTeamControlApiBaseUrl,
  clearTeamControlApiState,
  writeTeamControlApiState,
} from '@main/services/team/TeamControlApiState';
import { setClaudeBasePathOverride } from '@main/utils/pathDecoder';
import {
  assertStartupActive,
  createStartupStage,
  StartupCancelledError,
} from '@main/utils/startupCancellation';
import ts from 'typescript';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Exercise the existing private Host wiring with offline server doubles. Importing
// main/index would boot Electron and all app services, outside this test's scope.
const source = ts.createSourceFile(
  'index.ts',
  await readFile(path.resolve('src/main/index.ts'), 'utf8'),
  ts.ScriptTarget.Latest,
  true
);
function functionSource(name: string): string {
  const declaration = source.statements.find(
    (node) => ts.isFunctionDeclaration(node) && node.name?.text === name
  );
  if (!declaration) throw new Error(`Missing Host function ${name}`);
  return declaration.getText(source);
}

type ResolverKind = 'provisioning' | 'memberWorkSync';

function resolveControlUrlOption(call: ts.CallExpression): ts.Expression | undefined {
  const [options] = call.arguments;
  if (!options || !ts.isObjectLiteralExpression(options)) return undefined;
  const property = options.properties.find(
    (candidate): candidate is ts.PropertyAssignment =>
      ts.isPropertyAssignment(candidate) && candidate.name.getText(source) === 'resolveControlUrl'
  );
  return property?.initializer;
}

function matchResolver(kind: ResolverKind, call: ts.CallExpression): ts.Expression | undefined {
  const callee = call.expression.getText(source);
  if (kind === 'provisioning') {
    return callee === 'teamProvisioningService.setControlApiBaseUrlResolver'
      ? call.arguments[0]
      : undefined;
  }
  return callee === 'createMemberWorkSyncFeature' ? resolveControlUrlOption(call) : undefined;
}

function resolverSource(kind: ResolverKind): string {
  const matches: ts.Expression[] = [];
  function visit(node: ts.Node): void {
    const match = ts.isCallExpression(node) ? matchResolver(kind, node) : undefined;
    if (match) matches.push(match);
    ts.forEachChild(node, visit);
  }
  visit(source);
  if (matches.length !== 1) throw new Error(`Expected exactly one ${kind} Host resolver`);
  return matches[0].getText(source);
}

// Route groups the Host must hand to the HTTP server before it may listen.
type RequiredTeamRoutes = 'teamHttpHandlerApis' | 'crossTeamHttpApi';

interface HostOptions {
  publish?: typeof writeTeamControlApiState;
  missingRoutes?: RequiredTeamRoutes;
}

function createHost({ publish = writeTeamControlApiState, missingRoutes }: HostOptions = {}) {
  // Distinct shapes, so equality checks can tell which service reached which route.
  const routes: Record<RequiredTeamRoutes, object> = {
    teamHttpHandlerApis: { routes: 'team' },
    crossTeamHttpApi: { routes: 'cross-team' },
  };
  const customTeamTemplatesFeature = { routes: 'custom-team-templates' };
  const prMonitorFeature = { routes: 'pr-monitor' };
  const userAttentionFeature = { routes: 'user-attention' };
  const notificationChannelsFeature = { routes: 'notification-channels' };
  let running = false;
  let shuttingDown = false;
  const httpScope = Object.freeze({
    contextId: 'test-http-context',
    isCurrent: () => !shuttingDown,
  });
  const captureHttpScope = vi.fn(() => httpScope);
  const isShutdownStarted = () => shuttingDown;
  const server = {
    isRunning: () => running,
    getPort: () => 4591,
    start: vi.fn(() => {
      running = true;
      return Promise.resolve(4591);
    }),
    stop: vi.fn(() => {
      running = false;
      return Promise.resolve();
    }),
  };
  const code = ts.transpileModule(
    [
      ...['getTeamControlApiBaseUrl', 'syncTeamControlApiState', 'startHttpServer'].map(
        functionSource
      ),
      `const provisioning = ${resolverSource('provisioning')};`,
      `const memberWorkSync = ${resolverSource('memberWorkSync')};`,
    ].join('\n'),
    { compilerOptions: { target: ts.ScriptTarget.ES2022 } }
  ).outputText;
  // Only named functions from this repository are executed, with offline dependencies.
  // eslint-disable-next-line sonarjs/code-eval -- trusted local source, no user input
  const host = runInNewContext(`${code}\n({ startHttpServer, provisioning, memberWorkSync })`, {
    httpServer: server,
    captureDesktopAgentBackendHttpScope: captureHttpScope,
    externalAgentConnection: null,
    isShutdownStarted,
    assertStartupActive,
    startupStage: createStartupStage(isShutdownStarted),
    StartupCancelledError,
    buildTeamControlApiBaseUrl,
    clearTeamControlApiState,
    writeTeamControlApiState: publish,
    handleModeSwitch: () => Promise.resolve(),
    configManager: { getConfig: () => ({ httpServer: { port: 3456 } }) },
    contextRegistry: { getActive: () => ({}) },
    teamHttpHandlerApis:
      missingRoutes === 'teamHttpHandlerApis' ? null : routes.teamHttpHandlerApis,
    crossTeamHttpApi: missingRoutes === 'crossTeamHttpApi' ? null : routes.crossTeamHttpApi,
    teamGroupChatsFeature: {},
    customTeamTemplatesFeature,
    prMonitorFeature,
    userAttentionFeature,
    bindTeamHttpDataApi: () => ({}),
    projectTeamLaunchFactory: () => () => ({}),
    teamDataService: {},
    teamProvisioningService: {},
    recentProjectsFeature: {},
    notificationChannelsRuntime: { feature: notificationChannelsFeature },
    organizationsFeature: {},
    workspaceTrustStatus: {},
    tokenUsageFeature: null,
    memberWorkSyncFeature: null,
    updaterService: {},
    sshConnectionManager: {},
    logger: { info: vi.fn(), error: vi.fn() },
  }) as {
    startHttpServer: (handler: () => Promise<void>) => Promise<void>;
    provisioning: () => Promise<string | null>;
    memberWorkSync: () => Promise<string | null>;
  };
  return {
    server,
    httpScope,
    captureHttpScope,
    routes,
    customTeamTemplatesFeature,
    prMonitorFeature,
    userAttentionFeature,
    notificationChannelsFeature,
    start: () => host.startHttpServer(() => Promise.resolve()),
    resolve: (kind: ResolverKind) => host[kind](),
    shutdown: () => {
      shuttingDown = true;
    },
  };
}

describe('existing app Host endpoint wiring', () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'app-control-host-'));
    setClaudeBasePathOverride(root);
    vi.stubEnv('CLAUDE_TEAM_CONTROL_URL', 'http://127.0.0.1:9999');
  });
  afterEach(async () => {
    await clearTeamControlApiState();
    setClaudeBasePathOverride(null);
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  });

  it('clears inherited endpoint at the first await, after captured connection registration and before legacy runtime exposure', () => {
    const init = source.statements.find(
      (node): node is ts.FunctionDeclaration =>
        ts.isFunctionDeclaration(node) && node.name?.text === 'initializeServices'
    );
    const statements = init!.body!.statements;
    // The captured backend registers synchronously before legacy initialization
    // may await. An unrelated startup statement is not an authority boundary.
    const firstAwait = statements.findIndex((statement) => {
      let found = false;
      const visit = (node: ts.Node): void => {
        if (node !== statement && ts.isFunctionLike(node)) return;
        if (ts.isAwaitExpression(node)) found = true;
        ts.forEachChild(node, visit);
      };
      visit(statement);
      return found;
    });
    expect(firstAwait).toBeGreaterThanOrEqual(0);
    expect(statements[firstAwait].getText(source)).toBe(
      'await startupStage(clearTeamControlApiState);'
    );
    const registration = statements.findIndex((statement) =>
      statement.getText(source).startsWith('initializeAgentBackendConnection(')
    );
    expect(registration).toBeGreaterThanOrEqual(0);
    expect(registration).toBeLessThan(firstAwait);
    for (const boundary of [
      'localContext.startCacheOnly()',
      'createDefaultTeamProvisioningService(',
      'createMemberWorkSyncFeature(',
      'initializeIpcHandlers(',
    ]) {
      const index = statements.findIndex((statement) => statement.getText(source).includes(boundary));
      expect(index, boundary).toBeGreaterThan(firstAwait);
    }
  });

  it('publishes the listening fallback port on cold start and already-running start', async () => {
    const host = createHost();
    await host.start();
    expect(host.server.start).toHaveBeenCalledWith(
      expect.objectContaining({
        agentBackend: host.httpScope,
        teamApis: host.routes.teamHttpHandlerApis,
        crossTeam: host.routes.crossTeamHttpApi,
        customTeamTemplatesFeature: host.customTeamTemplatesFeature,
        prMonitorFeature: host.prMonitorFeature,
        userAttentionFeature: host.userAttentionFeature,
        notificationChannelsFeature: host.notificationChannelsFeature,
      }),
      expect.any(Function),
      3456
    );
    expect(host.captureHttpScope).toHaveBeenCalledOnce();
    expect(process.env.CLAUDE_TEAM_CONTROL_URL).toBe('http://127.0.0.1:4591');
    expect(
      JSON.parse(await readFile(path.join(root, 'team-control-api.json'), 'utf8')).baseUrl
    ).toBe('http://127.0.0.1:4591');
    await host.start();
    expect(host.server.start).toHaveBeenCalledOnce();
    // Already-running publication never recaptures authority.
    expect(host.captureHttpScope).toHaveBeenCalledOnce();
    expect(process.env.CLAUDE_TEAM_CONTROL_URL).toBe('http://127.0.0.1:4591');
  });

  it('clears both publications when server startup fails', async () => {
    await writeTeamControlApiState('http://127.0.0.1:4590');
    const host = createHost();
    host.server.start.mockRejectedValueOnce(new Error('all ports occupied'));
    await expect(host.start()).rejects.toThrow('all ports occupied');
    expect(process.env.CLAUDE_TEAM_CONTROL_URL).toBeUndefined();
    await expect(readFile(path.join(root, 'team-control-api.json'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });

  it.each(['teamHttpHandlerApis', 'crossTeamHttpApi'] as const)(
    'refuses to listen without %s and clears both publications',
    async (missingRoutes) => {
      await writeTeamControlApiState('http://127.0.0.1:4590');
      const host = createHost({ missingRoutes });
      await expect(host.start()).rejects.toThrow('Team HTTP APIs are not initialized');
      expect(host.server.start).not.toHaveBeenCalled();
      expect(process.env.CLAUDE_TEAM_CONTROL_URL).toBeUndefined();
      await expect(readFile(path.join(root, 'team-control-api.json'))).rejects.toMatchObject({
        code: 'ENOENT',
      });
    }
  );

  it.each(['provisioning', 'memberWorkSync'] as const)(
    '%s retries failed publication even when the server is already listening',
    async (kind) => {
      const publish = vi.fn(writeTeamControlApiState);
      publish.mockRejectedValueOnce(new Error('disk unavailable'));
      const host = createHost({ publish });
      await expect(host.start()).rejects.toThrow('disk unavailable');
      expect(host.server.isRunning()).toBe(true);
      expect(process.env.CLAUDE_TEAM_CONTROL_URL).toBeUndefined();

      publish.mockRejectedValueOnce(new Error('disk still unavailable'));
      await expect(host.resolve(kind)).rejects.toThrow('disk still unavailable');
      expect(process.env.CLAUDE_TEAM_CONTROL_URL).toBeUndefined();
      await expect(host.resolve(kind)).resolves.toBe('http://127.0.0.1:4591');
      expect(host.server.start).toHaveBeenCalledOnce();
      expect(process.env.CLAUDE_TEAM_CONTROL_URL).toBe('http://127.0.0.1:4591');
      expect(
        JSON.parse(await readFile(path.join(root, 'team-control-api.json'), 'utf8')).baseUrl
      ).toBe('http://127.0.0.1:4591');
    }
  );

  it.each(['provisioning', 'memberWorkSync'] as const)(
    '%s awaits publication when listening precedes disk completion',
    async (kind) => {
      await clearTeamControlApiState();
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const publish = vi.fn(async (baseUrl: string) => {
        await gate;
        await writeTeamControlApiState(baseUrl);
      });
      const host = createHost({ publish });
      const starting = host.start();
      await vi.waitFor(() => expect(publish).toHaveBeenCalledOnce());
      let resolved = false;
      const resolving = host.resolve(kind).then((url) => {
        resolved = true;
        return url;
      });
      try {
        // Drain promise continuations while the publication is explicitly blocked.
        await new Promise<void>((resolve) => setImmediate(resolve));
        expect(resolved).toBe(false);
        expect(process.env.CLAUDE_TEAM_CONTROL_URL).toBeUndefined();
      } finally {
        release();
        await Promise.all([starting, resolving]);
      }
      expect(process.env.CLAUDE_TEAM_CONTROL_URL).toBe('http://127.0.0.1:4591');
    }
  );

  it('clears both publications when shutdown interrupts server startup', async () => {
    await writeTeamControlApiState('http://127.0.0.1:4590');
    const host = createHost();
    host.server.start.mockImplementationOnce(() => {
      host.shutdown();
      return Promise.resolve(4591);
    });
    await expect(host.start()).rejects.toBeInstanceOf(StartupCancelledError);
    expect(host.server.stop).toHaveBeenCalledOnce();
    expect(process.env.CLAUDE_TEAM_CONTROL_URL).toBeUndefined();
    await expect(readFile(path.join(root, 'team-control-api.json'))).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });
});
