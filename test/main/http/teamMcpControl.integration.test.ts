// @vitest-environment node

import { BoundControlContext } from '@features/external-agent-connection/main';
import {
  isProjectCopyLaunching,
  TeamProjectContextRegistry,
  trackProjectCopyLaunch,
} from '@features/team-project-context/main';
import { TeamPromptManagement } from '@features/team-prompt-management/main';
import { registerTeamRoutes } from '@main/http/teams';
import { claimTeamForThisProfile } from '@main/services/team/provisioning/TeamProvisioningProfileOwnership';
import { TeamBackupService } from '@main/services/team/TeamBackupService';
import { TeamConfigReader } from '@main/services/team/TeamConfigReader';
import { TeamDataService } from '@main/services/team/TeamDataService';
import { TeamMembersMetaStore } from '@main/services/team/TeamMembersMetaStore';
import { TeamMetaStore } from '@main/services/team/TeamMetaStore';
import { TeamProvisioningService } from '@main/services/team/TeamProvisioningService';
import { composeTeamPromptManagement } from '@main/startTeamPromptManagement';
import { createProjectTeamLaunch } from '@main/teamProjectContextLaunchPort';
import { createTeamProjectDefinitionPort } from '@main/teamProjectDefinitionPort';
import { setAppDataBasePath, setClaudeBasePathOverride } from '@main/utils/pathDecoder';
import Fastify, { type FastifyInstance } from 'fastify';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import path from 'path';
import { vi } from 'vitest';

import { registerTools } from '../../../mcp-server/src/tools';

import type { HttpServices } from '@main/http';
import type {
  OpenCodeRuntimeControlAck,
  TeamHttpHandlerApis,
  TeamHttpMemberDiagnosticsApi,
  TeamHttpRuntimeApi,
  TeamProvisioningStartApi,
  TeamProvisioningStatusApi,
  TeamRuntimeControlCompatibilityApi,
  TeamTaskActivityRepairApi,
} from '@main/services/team/contracts/TeamProvisioningApis';
import type {
  TeamChangeEvent,
  TeamCreateRequest,
  TeamLaunchRequest,
  TeamLaunchResponse,
  TeamMember,
  TeamProvisioningProgress,
  TeamRuntimeState,
} from '@shared/types/team';

interface RegisteredTool {
  name: string;
  execute: (args: Record<string, unknown>) => unknown;
}

type InjectHttpMethod = 'DELETE' | 'GET' | 'HEAD' | 'PATCH' | 'POST' | 'PUT' | 'OPTIONS';

function collectTools(): Map<string, RegisteredTool> {
  const tools = new Map<string, RegisteredTool>();

  registerTools({
    addTool(config: RegisteredTool) {
      tools.set(config.name, config);
    },
  } as never);

  return tools;
}

function parseJsonToolResult(result: unknown): unknown {
  const text = (result as { content?: { text?: string }[] }).content?.[0]?.text;
  return JSON.parse(text ?? 'null');
}

async function fetchJson(
  baseUrl: string,
  pathname: string
): Promise<{
  body: unknown;
  status: number;
}> {
  const response = await fetch(`${baseUrl}${pathname}`);
  return {
    status: response.status,
    body: await response.json(),
  };
}

function toInjectHttpMethod(method: string | undefined): InjectHttpMethod {
  switch ((method ?? 'GET').toUpperCase()) {
    case 'DELETE':
      return 'DELETE';
    case 'HEAD':
      return 'HEAD';
    case 'PATCH':
      return 'PATCH';
    case 'POST':
      return 'POST';
    case 'PUT':
      return 'PUT';
    case 'OPTIONS':
      return 'OPTIONS';
    default:
      return 'GET';
  }
}

async function readInjectedFetchBody(
  body: BodyInit | null | undefined
): Promise<string | Buffer | undefined> {
  if (body == null) {
    return undefined;
  }
  if (typeof body === 'string') {
    return body;
  }
  if (body instanceof URLSearchParams) {
    return body.toString();
  }
  if (body instanceof ArrayBuffer) {
    return Buffer.from(body);
  }
  if (ArrayBuffer.isView(body)) {
    return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  }
  if (body instanceof Blob) {
    return Buffer.from(await body.arrayBuffer());
  }
  return typeof body === 'string' ? body : JSON.stringify(body);
}

function responseHeadersFromInject(
  headers: Record<string, string | string[] | number | undefined>
): Headers {
  const responseHeaders = new Headers();
  for (const [key, value] of Object.entries(headers)) {
    if (Array.isArray(value)) {
      for (const entry of value) {
        responseHeaders.append(key, entry);
      }
    } else if (value != null) {
      responseHeaders.set(key, String(value));
    }
  }
  return responseHeaders;
}

function installControlApiFetchMock(app: FastifyInstance, baseUrl: string): () => void {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const request = input instanceof Request ? input : null;
    let requestUrl: string;
    if (typeof input === 'string') requestUrl = input;
    else if (input instanceof URL) requestUrl = input.href;
    else if (input instanceof Request) requestUrl = input.url;
    else return originalFetch(input, init);
    const url = new URL(requestUrl);
    if (url.origin !== baseUrl) {
      return originalFetch(input, init);
    }

    const headers = new Headers(request?.headers);
    if (init?.headers) {
      new Headers(init.headers).forEach((value, key) => headers.set(key, value));
    }
    const injected = await app.inject({
      method: toInjectHttpMethod(init?.method ?? request?.method),
      url: `${url.pathname}${url.search}`,
      headers: Object.fromEntries(headers),
      payload: await readInjectedFetchBody(
        init?.body ?? (request ? await request.clone().text() : undefined)
      ),
    });

    return new Response(injected.body, {
      status: injected.statusCode,
      headers: responseHeadersFromInject(injected.headers),
    });
  };
  return () => {
    globalThis.fetch = originalFetch;
  };
}

function createServices(claudeRoot: string): {
  createTeamCalls: TeamCreateRequest[];
  /** Teams whose provisioning run is in flight, as the launch gate sees them. */
  launching: Set<string>;
  teamDataService: TeamDataService;
  services: HttpServices;
} {
  const teamDataService = new TeamDataService();
  const createTeamCalls: TeamCreateRequest[] = [];
  const launching = new Set<string>();
  const aliveTeams = new Set<string>();
  const progressByRunId = new Map<string, TeamProvisioningProgress>();
  const runIdByTeam = new Map<string, string>();

  async function persistLaunchedConfig(request: TeamCreateRequest): Promise<void> {
    const teamDir = path.join(claudeRoot, 'teams', request.teamName);
    await mkdir(teamDir, { recursive: true });
    await writeFile(
      path.join(teamDir, 'config.json'),
      JSON.stringify(
        {
          name: request.displayName ?? request.teamName,
          projectPath: request.cwd,
          members: [
            {
              name: 'team-lead',
              role: 'team-lead',
              agentType: 'team-lead',
            },
            ...request.members.map((member) => ({
              name: member.name,
              role: member.role,
              workflow: member.workflow,
              agentType: 'teammate',
              providerId: member.providerId,
              providerBackendId: member.providerBackendId,
              model: member.model,
              effort: member.effort,
              fastMode: member.fastMode,
            })),
          ],
        },
        null,
        2
      ),
      'utf8'
    );
  }

  async function createTeam(
    request: TeamCreateRequest,
    onProgress: (progress: TeamProvisioningProgress) => void
  ): Promise<TeamLaunchResponse> {
    createTeamCalls.push(request);
    await persistLaunchedConfig(request);

    const runId = `run-${request.teamName}`;
    const progress: TeamProvisioningProgress = {
      runId,
      teamName: request.teamName,
      state: 'ready',
      message: 'Ready',
      startedAt: '2026-04-29T00:00:00.000Z',
      updatedAt: '2026-04-29T00:00:01.000Z',
    };
    aliveTeams.add(request.teamName);
    runIdByTeam.set(request.teamName, runId);
    progressByRunId.set(runId, progress);
    onProgress(progress);
    return { runId };
  }

  function runtimeAck(state: OpenCodeRuntimeControlAck['state']): OpenCodeRuntimeControlAck {
    return {
      ok: true,
      providerId: 'opencode',
      teamName: 'mcp-e2e-team',
      runId: 'run-mcp-e2e-team',
      state,
      diagnostics: [],
      observedAt: '2026-04-29T00:00:02.000Z',
    };
  }

  const teamProvisioningStartApi = {
    createTeam,
    launchTeam: async (
      request: TeamLaunchRequest,
      onProgress: (progress: TeamProvisioningProgress) => void
    ): Promise<TeamLaunchResponse> => {
      return createTeam(
        {
          teamName: request.teamName,
          cwd: request.cwd,
          prompt: request.prompt,
          providerId: request.providerId,
          providerBackendId: request.providerBackendId,
          model: request.model,
          effort: request.effort,
          fastMode: request.fastMode,
          skipPermissions: request.skipPermissions,
          worktree: request.worktree,
          extraCliArgs: request.extraCliArgs,
          members: [],
        },
        onProgress
      );
    },
  } satisfies TeamProvisioningStartApi;
  const teamProvisioningStatusApi = {
    getProvisioningStatus: (runId: string): Promise<TeamProvisioningProgress> => {
      const progress = progressByRunId.get(runId);
      if (!progress) {
        throw new Error('Unknown runId');
      }
      return Promise.resolve(progress);
    },
  } satisfies TeamProvisioningStatusApi;
  const teamTaskActivityRepairApi = {
    repairStaleTaskActivityIntervalsBeforeSnapshot: (): Promise<void> => Promise.resolve(),
  } satisfies TeamTaskActivityRepairApi;
  const teamRuntimeApi = {
    getRuntimeState: (teamName: string): Promise<TeamRuntimeState> => {
      const runId = runIdByTeam.get(teamName) ?? null;
      return Promise.resolve({
        teamName,
        isAlive: aliveTeams.has(teamName),
        runId,
        progress: runId ? (progressByRunId.get(runId) ?? null) : null,
      });
    },
    stopTeam: (teamName: string): Promise<void> => {
      aliveTeams.delete(teamName);
      return Promise.resolve();
    },
    getAliveTeams: (): string[] => [...aliveTeams],
  } satisfies TeamHttpRuntimeApi;
  const teamRuntimeControlApi = {
    recordOpenCodeRuntimeBootstrapCheckin: (): Promise<OpenCodeRuntimeControlAck> =>
      Promise.resolve(runtimeAck('accepted')),
    deliverOpenCodeRuntimeMessage: (): Promise<OpenCodeRuntimeControlAck> =>
      Promise.resolve(runtimeAck('delivered')),
    recordOpenCodeRuntimeTaskEvent: (): Promise<OpenCodeRuntimeControlAck> =>
      Promise.resolve(runtimeAck('recorded')),
    recordOpenCodeRuntimeHeartbeat: (): Promise<OpenCodeRuntimeControlAck> =>
      Promise.resolve(runtimeAck('recorded')),
    answerOpenCodeRuntimePermission: (): Promise<OpenCodeRuntimeControlAck> =>
      Promise.resolve(runtimeAck('accepted')),
  } satisfies TeamRuntimeControlCompatibilityApi;

  const teamMemberDiagnosticsApi = {
    getMemberSpawnStatusesReadOnly: () =>
      Promise.reject(new Error('Unexpected member diagnostics call in the MCP control fixture')),
    getTeamAgentRuntimeSnapshotReadOnly: () =>
      Promise.reject(new Error('Unexpected member diagnostics call in the MCP control fixture')),
  } satisfies TeamHttpMemberDiagnosticsApi;

  return {
    createTeamCalls,
    launching,
    teamDataService,
    services: {
      projectScanner: {} as HttpServices['projectScanner'],
      sessionParser: {} as HttpServices['sessionParser'],
      subagentResolver: {} as HttpServices['subagentResolver'],
      chunkBuilder: {} as HttpServices['chunkBuilder'],
      dataCache: {} as HttpServices['dataCache'],
      updaterService: {} as HttpServices['updaterService'],
      sshConnectionManager: {} as HttpServices['sshConnectionManager'],
      teamDataApi: teamDataService,
      teamApis: {
        provisioningStart: teamProvisioningStartApi,
        provisioningStatus: teamProvisioningStatusApi,
        taskActivity: teamTaskActivityRepairApi,
        runtime: teamRuntimeApi,
        runtimeControl: teamRuntimeControlApi,
        memberDiagnostics: teamMemberDiagnosticsApi,
      } satisfies TeamHttpHandlerApis,
      projectTeamLaunch: () =>
        createProjectTeamLaunch({
          data: teamDataService,
          runtime: teamRuntimeApi,
          run: { hasProvisioningRun: (teamName) => launching.has(teamName) },
        }),
    },
  };
}

function enableManagement(services: HttpServices, teamDataService: TeamDataService, root: string) {
  setAppDataBasePath(path.join(root, 'app-state'));
  const backup = new TeamBackupService(teamDataService);
  const lifecycle = new TeamProvisioningService();
  teamDataService.setConfigurationGate((name, operation) =>
    lifecycle.runLiveRosterMutation(name, operation)
  );
  const context = new BoundControlContext('management-test-app', root);
  const events: TeamChangeEvent[] = [];
  services.teamPromptManagement = new TeamPromptManagement({
    run: (name, operation) => teamDataService.runConfigurationOperation(name, operation),
    async withExpectedContext(expected, operation) {
      const release = context.admit(expected);
      try {
        return await operation();
      } finally {
        release();
      }
    },
    getContext: () => Promise.resolve(context.snapshot()),
    getRuntimeState: (name) => services.teamApis!.runtime.getRuntimeState(name),
    projectDefinition: createTeamProjectDefinitionPort({
      data: () => teamDataService,
      runtime: () => ({
        getRuntimeState: (name) => services.teamApis!.runtime.getRuntimeState(name),
      }),
      run: () => lifecycle,
    }),
    getSavedRequest: (name) => teamDataService.getSavedRequest(name),
    getTeamData: (name) => teamDataService.getTeamData(name),
    createTeamConfig: (request) => teamDataService.createTeamConfig(request),
    updateConfig: (name, updates) => teamDataService.updateConfig(name, updates),
    replaceMembers: (name, request) => teamDataService.replaceMembers(name, request),
    deleteTeam: (name) => teamDataService.deleteTeam(name),
    emit: (event) => {
      events.push(event);
    },
  });
  return { context, events, lifecycle, backup };
}

/** Real storage, gates, HTTP and MCP adapters; only the native agent boundary is finite. */
function enableLiveManagement(services: HttpServices, data: TeamDataService, root: string) {
  const { context, lifecycle, events } = enableManagement(services, data, root);
  const states = new Map<string, TeamRuntimeState>();
  const stopped = (teamName: string): TeamRuntimeState => ({
    teamName,
    isAlive: false,
    runId: null,
    progress: null,
  });
  const native = {
    runLiveRosterMutation: (name: string, operation: () => Promise<void>) =>
      lifecycle.runLiveRosterMutation(name, operation),
    getRuntimeState: vi.fn(async (name: string) => states.get(name) ?? stopped(name)),
    hasProvisioningRun: vi.fn(() => false),
    isTeamAlive: (name: string) => states.get(name)?.isAlive === true,
    attachLiveRosterMember: vi.fn(async () => undefined),
    detachLiveRosterMember: vi.fn(async () => undefined),
    sendMessageToTeam: vi.fn(async () => undefined),
  };
  services.teamApis!.runtime.getRuntimeState = native.getRuntimeState;
  services.teamPromptManagement = composeTeamPromptManagement(
    data,
    native,
    {
      async withExpectedContext(
        expected: Parameters<typeof context.admit>[0],
        operation: () => Promise<unknown>
      ) {
        const release = context.admit(expected);
        try {
          return await operation();
        } finally {
          release();
        }
      },
      getConnectionInfo: async () => ({ context: context.snapshot() }),
    } as never,
    (event) => events.push(event)
  );
  const ready = (teamName: string, runId = `run-${teamName}`) => {
    states.set(teamName, {
      teamName,
      isAlive: true,
      runId,
      progress: {
        teamName,
        runId,
        state: 'ready',
        message: 'Ready',
        startedAt: '2026-11-22T10:00:00Z',
        updatedAt: '2026-11-22T10:00:01Z',
      },
    });
  };
  return { context, states, native, ready };
}

describe('MCP team tools over the local REST control API', () => {
  const tools = collectTools();

  function getTool(name: string): RegisteredTool {
    const tool = tools.get(name);
    expect(tool).toBeDefined();
    return tool!;
  }

  it.each(['shared', 'per_project'] as const)(
    'edits a ready %s team through MCP and real HTTP without duplicate native effects',
    async (mode) => {
      const root = await mkdtemp(path.join(tmpdir(), 'TEST-live-team-edit-'));
      setClaudeBasePathOverride(root);
      const app = Fastify();
      const { services, teamDataService: data } = createServices(root);
      const { context, states, native, ready } = enableLiveManagement(services, data, root);
      const logical = 'live-builders';
      const aliasA = mode === 'per_project' ? 'ptc-aaaaaaaaaaaaaaaaaaaaaaaa' : logical;
      const aliasB = 'ptc-bbbbbbbbbbbbbbbbbbbbbbbb';
      const teams = path.join(root, 'teams');
      const roster = [{ name: 'alice', role: 'Engineer', providerId: 'anthropic' as const }];
      const read = async (name: string, file: string) =>
        readFile(path.join(teams, name, file), 'utf8');
      const seed = async (name: string, projectMode: typeof mode) => {
        await data.createTeamConfig(
          {
            teamName: name,
            projectContextMode: projectMode,
            cwd: root,
            members: roster,
            prompt: 'Original lead instructions',
          },
          { claimOwnerOnCreate: true }
        );
        if (projectMode === 'shared')
          await writeFile(
            path.join(teams, name, 'config.json'),
            JSON.stringify({
              name,
              projectPath: root,
              members: [
                {
                  name: 'team-lead',
                  agentType: 'team-lead',
                  role: 'team-lead',
                  providerId: 'anthropic',
                },
                { ...roster[0], agentId: 'original-alice', joinedAt: 1, cwd: root },
              ],
            })
          );
      };
      try {
        await seed(logical, mode);
        if (mode === 'per_project') {
          await seed(aliasA, 'shared');
          await seed(aliasB, 'shared');
          await writeFile(
            path.join(teams, logical, 'project-contexts.json'),
            JSON.stringify({
              version: 1,
              logicalTeamName: logical,
              contexts: [aliasA, aliasB].map((executionTeamName, index) => ({
                id: `00000000-0000-4000-8000-00000000000${index + 1}`,
                projectKey: `${root}/project-${index}`,
                projectPath: `${root}/project-${index}`,
                executionTeamName,
                state: 'ready',
              })),
            })
          );
          for (const [alias, marker] of [
            [aliasA, 'history-A'],
            [aliasB, 'history-B'],
          ]) {
            await mkdir(path.join(teams, alias, 'inboxes'), { recursive: true });
            await writeFile(
              path.join(teams, alias, 'inboxes', 'user.json'),
              JSON.stringify([{ text: marker }])
            );
          }
        }
        ready(aliasA);
        registerTeamRoutes(app, services);
        const controlUrl = await app.listen({ host: '127.0.0.1', port: 0 });
        const target = {
          teamName: logical,
          claudeDir: root,
          controlUrl,
          expectedContext: context.snapshot(),
        };
        const snapshot = async () =>
          parseJsonToolResult(
            await getTool('team_get').execute({ ...target, configuration: true })
          ) as { configurationRevision: string };
        let revision = (await snapshot()).configurationRevision;
        const edit = {
          ...target,
          expectedRevision: revision,
          members: [{ name: 'alice', role: 'Reviewer' }],
        };
        const changed = parseJsonToolResult(await getTool('team_update').execute(edit)) as {
          application: string;
          configurationRevision: string;
        };
        expect(changed.application).toBe('live');
        expect(native.attachLiveRosterMember).toHaveBeenCalledTimes(1);
        expect(native.attachLiveRosterMember).toHaveBeenCalledWith(aliasA, 'alice', {
          reason: 'member_updated',
        });
        expect((await new TeamMembersMetaStore().getMembers(logical))[0].role).toBe('Reviewer');
        expect(
          (await data.getTeamData(aliasA)).members.find((member) => member.name === 'alice')
        ).toMatchObject({
          role: 'Reviewer',
          agentId: 'original-alice',
          joinedAt: 1,
          cwd: root,
        });
        await expect(getTool('team_update').execute(edit)).rejects.toMatchObject({
          code: 'TEAM_REVISION_MISMATCH',
        });
        expect(native.attachLiveRosterMember).toHaveBeenCalledTimes(1);
        await expect(read(logical, 'project-live-edit.pending')).rejects.toMatchObject({
          code: 'ENOENT',
        });

        revision = changed.configurationRevision;
        // The runtime can change independently while preflight awaits a native read.
        const originalPreflight = data.assertRosterMutationAllowed.bind(data);
        const preflight = vi.spyOn(data, 'assertRosterMutationAllowed');
        preflight.mockImplementationOnce(async (...args) => {
          await originalPreflight(...args);
          ready(aliasA, 'replacement-run');
        });
        await expect(
          getTool('team_update').execute({
            ...target,
            expectedRevision: revision,
            members: [{ name: 'alice', role: 'Raced role' }],
          })
        ).rejects.toMatchObject({ code: 'TEAM_RUNTIME_CHANGED' });
        expect((await new TeamMembersMetaStore().getMembers(logical))[0].role).toBe('Reviewer');
        await expect(read(logical, 'project-live-edit.pending')).rejects.toMatchObject({
          code: 'ENOENT',
        });
        expect(native.attachLiveRosterMember).toHaveBeenCalledTimes(1);
        preflight.mockImplementationOnce(async (...args) => {
          await originalPreflight(...args);
          await new TeamMetaStore().updateMeta(logical, (meta) => ({
            ...meta!,
            description: 'Concurrent saved edit',
          }));
        });
        await expect(
          getTool('team_update').execute({
            ...target,
            expectedRevision: revision,
            members: [{ name: 'alice', role: 'Stale after preflight' }],
          })
        ).rejects.toMatchObject({ code: 'TEAM_REVISION_MISMATCH' });
        expect((await new TeamMembersMetaStore().getMembers(logical))[0].role).toBe('Reviewer');
        await expect(read(logical, 'project-live-edit.pending')).rejects.toMatchObject({
          code: 'ENOENT',
        });
        preflight.mockRestore();
        revision = (await snapshot()).configurationRevision;
        await expect(
          getTool('team_update').execute({
            ...target,
            expectedRevision: revision,
            expectedContext: { ...target.expectedContext, connectionGeneration: 999 },
            members: [{ name: 'alice', role: 'Wrong context' }],
          })
        ).rejects.toMatchObject({ code: 'APP_CONTEXT_MISMATCH' });
        const renamed = parseJsonToolResult(
          await getTool('team_update').execute({
            ...target,
            expectedRevision: revision,
            metadata: { displayName: 'Renamed builders' },
          })
        ) as { application: string; configurationRevision: string };
        expect(renamed.application).toBe('live');
        expect(native.sendMessageToTeam).toHaveBeenCalledWith(
          aliasA,
          expect.stringContaining('Renamed builders')
        );
        revision = renamed.configurationRevision;
        const deferred = parseJsonToolResult(
          await getTool('team_update').execute({
            ...target,
            expectedRevision: revision,
            leadInstructions: 'Use at the next launch',
          })
        ) as { application: string; configurationRevision: string };
        expect(deferred.application).toBe('next_launch');
        expect(native.attachLiveRosterMember).toHaveBeenCalledTimes(1);
        expect((await new TeamMetaStore().getMeta(aliasA))?.prompt).toBe('Use at the next launch');

        if (mode === 'per_project') {
          expect((await new TeamMembersMetaStore().getMembers(aliasB))[0].role).toBe('Reviewer');
          expect(await read(aliasA, 'inboxes/user.json')).toContain('history-A');
          expect(await read(aliasA, 'inboxes/user.json')).not.toContain('history-B');
          expect(await read(aliasB, 'inboxes/user.json')).toContain('history-B');
          expect(await read(aliasB, 'inboxes/user.json')).not.toContain('history-A');
          await expect(
            getTool('team_update').execute({
              ...target,
              teamName: aliasA,
              expectedRevision: deferred.configurationRevision,
              metadata: { description: 'Direct alias edit' },
            })
          ).rejects.toMatchObject({ code: 'PROJECT_COPY_NOT_EDITABLE' });
        }

        // A predictable OpenCode refusal must leave all configuration files byte-identical.
        const activeConfig = JSON.parse(await read(aliasA, 'config.json'));
        activeConfig.members[0].providerId = 'opencode';
        await writeFile(path.join(teams, aliasA, 'config.json'), JSON.stringify(activeConfig));
        TeamConfigReader.invalidateTeam(aliasA);
        const before = await Promise.all([
          read(logical, 'members.meta.json'),
          read(aliasA, 'config.json'),
          read(aliasA, 'members.meta.json'),
        ]);
        revision = (await snapshot()).configurationRevision;
        await expect(
          getTool('team_update').execute({
            ...target,
            expectedRevision: revision,
            members: [{ name: 'alice', role: 'Unsupported live role' }],
          })
        ).rejects.toMatchObject({
          code: 'RESTART_REQUIRED',
          message: expect.stringContaining('[RESTART_REQUIRED]'),
        });
        expect(
          await Promise.all([
            read(logical, 'members.meta.json'),
            read(aliasA, 'config.json'),
            read(aliasA, 'members.meta.json'),
          ])
        ).toEqual(before);
        await expect(read(logical, 'project-live-edit.pending')).rejects.toMatchObject({
          code: 'ENOENT',
        });
        expect(native.attachLiveRosterMember).toHaveBeenCalledTimes(1);
        states.clear();
      } finally {
        await app.close();
        setAppDataBasePath(null);
        setClaudeBasePathOverride(null);
        TeamConfigReader.clearCacheForTests();
        await rm(root, { recursive: true, force: true });
      }
    }
  );

  it('keeps a failed live project edit partial through HTTP/MCP and refuses a blind retry', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'TEST-partial-team-edit-'));
    setClaudeBasePathOverride(root);
    const app = Fastify();
    const { services, teamDataService: data } = createServices(root);
    const { context, native, ready } = enableLiveManagement(services, data, root);
    const logical = 'partial-builders';
    const alias = 'ptc-cccccccccccccccccccccccc';
    const teams = path.join(root, 'teams');
    try {
      for (const name of [logical, alias])
        await data.createTeamConfig(
          {
            teamName: name,
            projectContextMode: name === logical ? 'per_project' : 'shared',
            cwd: root,
            members: [{ name: 'alice', role: 'Engineer' }],
            prompt: 'Test',
          },
          { claimOwnerOnCreate: true }
        );
      await writeFile(
        path.join(teams, alias, 'config.json'),
        JSON.stringify({
          name: alias,
          projectPath: root,
          members: [
            { name: 'team-lead', role: 'team-lead', agentType: 'team-lead' },
            { name: 'alice', role: 'Engineer' },
          ],
        })
      );
      await writeFile(
        path.join(teams, logical, 'project-contexts.json'),
        JSON.stringify({
          version: 1,
          logicalTeamName: logical,
          contexts: [
            {
              id: '00000000-0000-4000-8000-000000000003',
              projectKey: root,
              projectPath: root,
              executionTeamName: alias,
              state: 'ready',
            },
          ],
        })
      );
      ready(alias);
      native.attachLiveRosterMember.mockRejectedValueOnce(
        new Error('Synthetic native attach failed')
      );
      registerTeamRoutes(app, services);
      const controlUrl = await app.listen({ host: '127.0.0.1', port: 0 });
      const target = {
        teamName: logical,
        claudeDir: root,
        controlUrl,
        expectedContext: context.snapshot(),
      };
      const snapshot = parseJsonToolResult(
        await getTool('team_get').execute({ ...target, configuration: true })
      ) as { configurationRevision: string };
      const edit = {
        ...target,
        expectedRevision: snapshot.configurationRevision,
        members: [{ name: 'alice', role: 'New role' }],
      };
      await expect(getTool('team_update').execute(edit)).rejects.toMatchObject({
        code: 'TEAM_MUTATION_UNCERTAIN',
        outcome: { state: 'partial', configurationRevision: expect.any(String) },
      });
      expect((await new TeamMembersMetaStore().getMembers(logical))[0].role).toBe('New role');
      expect(await readFile(path.join(teams, logical, 'project-live-edit.pending'), 'utf8')).toBe(
        ''
      );
      const effects = native.attachLiveRosterMember.mock.calls.length;
      const current = parseJsonToolResult(
        await getTool('team_get').execute({ ...target, configuration: true })
      ) as { configurationRevision: string };
      await expect(
        getTool('team_update').execute({ ...edit, expectedRevision: current.configurationRevision })
      ).rejects.toMatchObject({ code: 'TEAM_ACTIVE' });
      expect(native.attachLiveRosterMember).toHaveBeenCalledTimes(effects);
    } finally {
      await app.close();
      setAppDataBasePath(null);
      setClaudeBasePathOverride(null);
      TeamConfigReader.clearCacheForTests();
      await rm(root, { recursive: true, force: true });
    }
  });

  // Catches management writes bypassing immutable context/revision, runtime flags being lost,
  // roster removal resurrecting old identities, or draft trash accidentally deleting artifacts.
  it('manages providerless drafts through MCP, preserving saved runtime fields and reversible trash', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'TEST-team-management-'));
    setClaudeBasePathOverride(root);
    const app = Fastify();
    const { services, teamDataService, createTeamCalls } = createServices(root);
    const { context, events } = enableManagement(services, teamDataService, root);
    const expectedContext = context.snapshot();
    registerTeamRoutes(app, services);
    const controlUrl = 'http://team-management.test';
    const restoreFetch = installControlApiFetchMock(app, controlUrl);
    const teamName = 'managed-draft';
    const base = { claudeDir: root, controlUrl, teamName, expectedContext };
    const get = async () =>
      parseJsonToolResult(await getTool('team_get').execute({ ...base, configuration: true })) as {
        configurationRevision: string;
        deletedAt?: string;
        savedRequest: TeamCreateRequest;
      };
    try {
      const created = parseJsonToolResult(
        await getTool('team_create').execute({
          ...base,
          // Trash over MCP is for shared teams; a per-project team is trashed in the app.
          projectContextMode: 'shared',
          runtimeSelectionVersion: 1,
          description: 'Initial',
          prompt: 'Saved lead instructions',
          members: [
            {
              name: 'builder',
              role: 'Developer',
              workflow: 'Implement',
              providerId: 'codex',
              model: 'test-model',
              isolation: 'worktree',
              mcpPolicy: { mode: 'appOnly' },
            },
          ],
        })
      ) as { change: { kind: string; context: unknown } };
      expect(created.change).toMatchObject({ kind: 'created', context: expectedContext });
      const metaPath = path.join(root, 'teams', teamName, 'team.meta.json');
      const rawMeta = JSON.parse(await readFile(metaPath, 'utf8')) as Record<string, unknown>;
      await writeFile(
        metaPath,
        JSON.stringify({
          ...rawMeta,
          launchIdentity: {
            providerId: 'codex',
            providerBackendId: ' api ',
            selectedModelKind: 'explicit',
            selectedModel: ' test-model ',
            catalogSource: 'app-server',
            billingMode: null,
          },
        })
      );
      const initial = await get();
      expect(initial.savedRequest).toMatchObject({
        runtimeSelectionVersion: 1,
        prompt: 'Saved lead instructions',
      });
      const edited = parseJsonToolResult(
        await getTool('team_update').execute({
          ...base,
          expectedRevision: initial.configurationRevision,
          metadata: { displayName: 'Readable name', description: '' },
        })
      ) as { configurationRevision: string; change: { changedFields: string[] } };
      expect(edited.change.changedFields).toEqual(['displayName', 'description']);
      expect(edited.configurationRevision).not.toBe(initial.configurationRevision);
      expect((await new TeamMetaStore().getMeta(teamName))?.launchIdentity).toMatchObject({
        providerId: 'codex',
        providerBackendId: 'codex-native',
        selectedModel: 'test-model',
        catalogSource: 'app-server',
      });
      const stale = await app.inject({
        method: 'POST',
        url: `/api/teams/${teamName}/update`,
        payload: {
          expectedContext,
          expectedRevision: initial.configurationRevision,
          leadInstructions: 'Stale overwrite',
        },
      });
      expect(stale.statusCode).toBe(409);
      expect(stale.json().code).toBe('TEAM_REVISION_MISMATCH');
      const current = await get();
      const noOp = parseJsonToolResult(
        await getTool('team_update').execute({
          ...base,
          expectedRevision: current.configurationRevision,
          metadata: { displayName: 'Readable name' },
        })
      ) as { changed: boolean };
      expect(noOp.changed).toBe(false);
      expect(events).toHaveLength(2);
      const savedMember = (await new TeamMembersMetaStore().getMembers(teamName))[0];
      await new TeamMembersMetaStore().writeMembers(
        teamName,
        [{ ...savedMember, agentId: 'old-builder-id', cwd: '/sandbox/worktree' }],
        { providerBackendId: 'api' }
      );
      let snapshot = await get();
      await getTool('team_update').execute({
        ...base,
        expectedRevision: snapshot.configurationRevision,
        members: [{ name: 'builder', role: 'Reviewer', workflow: 'Review' }],
      });
      expect((await new TeamMembersMetaStore().getMembers(teamName))[0]).toMatchObject({
        agentId: 'old-builder-id',
        cwd: '/sandbox/worktree',
        providerId: 'codex',
        model: 'test-model',
        isolation: 'worktree',
        mcpPolicy: { mode: 'appOnly' },
        role: 'Reviewer',
      });
      // File-level backend is a saved launch fallback, independent of per-member backend migration.
      expect((await new TeamMembersMetaStore().getMeta(teamName))?.providerBackendId).toBe('api');
      snapshot = await get();
      await getTool('team_update').execute({
        ...base,
        expectedRevision: snapshot.configurationRevision,
        members: [
          { name: 'zeta', role: 'Developer' },
          { name: 'alpha', role: 'Reviewer' },
        ],
      });
      const renamed = await new TeamMembersMetaStore().getMembers(teamName);
      expect(renamed.find((member) => member.name === 'builder')).toMatchObject({
        removedAt: expect.any(Number),
        agentId: 'old-builder-id',
      });
      expect(renamed.find((member) => member.name === 'zeta')?.agentId).toBeUndefined();
      // Canonical storage order must not turn an unsorted successful edit into uncertainty,
      // or make an equivalent reordered roster write again and publish another Edited fact.
      expect(renamed.filter((member) => !member.removedAt).map((member) => member.name)).toEqual([
        'alpha',
        'zeta',
      ]);
      snapshot = await get();
      const beforeReorderEvents = events.length;
      const reordered = parseJsonToolResult(
        await getTool('team_update').execute({
          ...base,
          expectedRevision: snapshot.configurationRevision,
          members: [
            { name: 'alpha', role: 'Reviewer' },
            { name: 'zeta', role: 'Developer' },
          ],
        })
      ) as { changed: boolean; configurationRevision: string };
      expect(reordered).toMatchObject({
        changed: false,
        configurationRevision: snapshot.configurationRevision,
      });
      expect(events).toHaveLength(beforeReorderEvents);
      const invalid = await app.inject({
        method: 'POST',
        url: `/api/teams/${teamName}/update`,
        payload: {
          expectedContext,
          expectedRevision: snapshot.configurationRevision,
          metadata: { providerId: 'anthropic' },
        },
      });
      expect(invalid.statusCode).toBe(400);
      const foreign = await app.inject({
        method: 'POST',
        url: `/api/teams/${teamName}/trash`,
        payload: {
          expectedContext: { ...expectedContext, appInstanceId: 'foreign-app' },
          expectedRevision: snapshot.configurationRevision,
        },
      });
      expect(foreign.statusCode).toBe(409);
      expect(foreign.json().code).toBe('APP_CONTEXT_MISMATCH');
      await getTool('team_update').execute({
        ...base,
        expectedRevision: snapshot.configurationRevision,
        leadInstructions: '',
      });
      snapshot = await get();
      expect(snapshot.savedRequest.prompt).toBeUndefined();
      await getTool('team_trash').execute({
        ...base,
        expectedRevision: snapshot.configurationRevision,
      });
      const trashed = await get();
      expect(trashed.deletedAt).toEqual(expect.any(String));
      expect(
        (await teamDataService.listTeams()).find((team) => team.teamName === teamName)?.deletedAt
      ).toBe(trashed.deletedAt);
      const repeated = parseJsonToolResult(
        await getTool('team_trash').execute({
          ...base,
          expectedRevision: trashed.configurationRevision,
        })
      ) as { changed: boolean };
      expect(repeated.changed).toBe(false);
      const rejectedUpdate = await app.inject({
        method: 'POST',
        url: `/api/teams/${teamName}/update`,
        payload: { expectedContext, expectedRevision: trashed.configurationRevision, members: [] },
      });
      expect(rejectedUpdate.json().code).toBe('TEAM_TRASHED');
      const launch = await app.inject({
        method: 'POST',
        url: `/api/teams/${teamName}/launch`,
        payload: { cwd: root, providerId: 'codex' },
      });
      expect(launch.statusCode).toBe(409);
      expect(createTeamCalls).toHaveLength(0);
      expect(
        JSON.parse(await readFile(path.join(root, 'teams', teamName, 'members.meta.json'), 'utf8'))
          .members
      ).toHaveLength(3);
      await expect(
        readFile(path.join(root, 'teams', teamName, 'config.json'), 'utf8')
      ).rejects.toMatchObject({ code: 'ENOENT' });
      await teamDataService.restoreTeam(teamName);
      expect((await get()).deletedAt).toBeUndefined();
      expect(await new TeamMetaStore().getMeta(teamName)).toMatchObject({
        runtimeSelectionVersion: 1,
        displayName: 'Readable name',
      });
      expect(events.filter((event) => event.management?.kind === 'trashed')).toHaveLength(1);
    } finally {
      restoreFetch();
      await app.close();
      setAppDataBasePath(null);
      setClaudeBasePathOverride(null);
      TeamConfigReader.clearCacheForTests();
      await rm(root, { recursive: true, force: true });
    }
  });

  // Catches unreadable persisted roster being treated as empty, allowing edits to erase tombstones.
  it.each<[string, string]>([
    ['malformed', '{"members":[{"name":"removed-builder","removedAt":1}'],
    [
      'oversized',
      JSON.stringify({
        members: [{ name: 'removed-builder', removedAt: 1, workflow: 'x'.repeat(256 * 1024) }],
      }),
    ],
    ...(
      [
        ['partial-entry', { name: 17, agentId: 'unreadable-identity', removedAt: 1 }],
        ['invalid-tombstone', { name: 'removed-builder', agentId: 'historical', removedAt: '1' }],
        ['duplicate-identity', { name: 'Builder', agentId: 'historical', removedAt: 1 }],
        ['suppressed-alias', { name: 'builder-2', agentId: 'historical-alias', removedAt: 1 }],
        ['invalid-role', { name: 'other', role: 123 }],
        ['invalid-provider', { name: 'other', providerId: 'future' }],
        ['invalid-mode', { name: 'other', fastMode: 'turbo' }],
        [
          'invalid-mcp-scope',
          { name: 'other', mcpPolicy: { mode: 'strictAllowlist', scopes: { project: 'false' } } },
        ],
        [
          'invalid-mcp-server',
          { name: 'other', mcpPolicy: { mode: 'strictAllowlist', serverNames: ['valid', 123] } },
        ],
      ] as const
    ).map(([label, damaged]): [string, string] => [
      label,
      JSON.stringify({
        version: 1,
        members: [
          {
            name: 'builder',
            agentId: 'original-builder',
            providerId: 'codex',
            providerBackendId: 'auto',
            role: ' Engineer ',
          },
          damaged,
        ],
      }),
    ]),
    [
      'invalid-wrapper-backend',
      JSON.stringify({ version: 1, providerBackendId: 123, members: [] }),
    ],
    ['invalid-wrapper-version', JSON.stringify({ version: 2, members: [] })],
  ])('rejects %s member metadata without rewriting saved files', async (_label, unreadable) => {
    const root = await mkdtemp(path.join(tmpdir(), 'TEST-team-management-unreadable-'));
    setClaudeBasePathOverride(root);
    const app = Fastify();
    const { services, teamDataService } = createServices(root);
    const { context, events } = enableManagement(services, teamDataService, root);
    registerTeamRoutes(app, services);
    const teamName = 'unreadable-roster';
    const directory = path.join(root, 'teams', teamName);
    const membersPath = path.join(directory, 'members.meta.json');
    const metaPath = path.join(directory, 'team.meta.json');
    try {
      await teamDataService.createTeamConfig({
        projectContextMode: 'shared',
        teamName,
        cwd: root,
        members: [],
      });
      const initial = await services.teamPromptManagement!.get(teamName);
      const savedMetadata = await readFile(metaPath);
      await writeFile(membersPath, unreadable);
      const ordinary = await app.inject({ method: 'GET', url: `/api/teams/${teamName}` });
      expect(ordinary.statusCode).toBe(200);
      expect(ordinary.json()).not.toHaveProperty('configurationRevision');
      if (!_label.startsWith('invalid-wrapper') && _label !== 'malformed' && _label !== 'oversized')
        expect(ordinary.json().savedRequest.members).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              name: 'builder',
              role: 'Engineer',
              providerBackendId: 'codex-native',
            }),
          ])
        );
      const get = await app.inject({
        method: 'GET',
        url: `/api/teams/${teamName}?configuration=1`,
      });
      expect(get.statusCode).toBe(409);
      expect(get.json().error).toContain('TEAM_MEMBERS_METADATA_UNREADABLE');
      const update = await app.inject({
        method: 'POST',
        url: `/api/teams/${teamName}/update`,
        payload: {
          expectedContext: context.snapshot(),
          expectedRevision: initial.configurationRevision,
          members: [{ name: 'replacement' }],
        },
      });
      expect(update.statusCode).toBe(409);
      expect(update.json().code).toBe('TEAM_MEMBERS_METADATA_UNREADABLE');
      expect(await readFile(membersPath)).toEqual(Buffer.from(unreadable));
      expect(await readFile(metaPath)).toEqual(savedMetadata);
      expect(events).toHaveLength(0);
      // A genuinely missing roster is supported for a new saved draft without runtime config.
      await rm(membersPath);
      const missing = await services.teamPromptManagement!.get(teamName);
      expect(missing.savedRequest?.members).toEqual([]);
      const replaceMissing = await app.inject({
        method: 'POST',
        url: `/api/teams/${teamName}/update`,
        payload: {
          expectedContext: context.snapshot(),
          expectedRevision: missing.configurationRevision,
          members: [{ name: 'replacement' }],
        },
      });
      expect(replaceMissing.statusCode).toBe(200);
      expect(await new TeamMembersMetaStore().getMembers(teamName)).toMatchObject([
        { name: 'replacement' },
      ]);
    } finally {
      await app.close();
      setAppDataBasePath(null);
      setClaudeBasePathOverride(null);
      TeamConfigReader.clearCacheForTests();
      await rm(root, { recursive: true, force: true });
    }
  });

  // Catches unreadable config becoming a generic 500 or falling back to draft trash metadata,
  // leaving a present config unmarked and resurrectable after repair.
  it.each([
    '{',
    '',
    'null',
    '[]',
    '{}',
    '{"name":" "}',
    '{"name":17}',
    '{"name":"Valid","deletedAt":true}',
    '{"name":"Valid","deletedAt":1}',
    '{"name":"Valid","deletedAt":null}',
    '{"name":"Valid","members":{}}',
    '{"name":"Valid","members":[null]}',
    '{"name":"Valid","members":[{"name":17}]}',
    '{"name":"Valid","members":[{"name":"builder","agentId":17}]}',
    '{"name":"Valid","projectPath":"/sandbox","members":[{"name":"builder","role":17}]}',
  ])(
    'rejects unreadable config %j with a typed management error and no writes',
    async (unreadable) => {
      const root = await mkdtemp(path.join(tmpdir(), 'TEST-team-management-config-json-'));
      setClaudeBasePathOverride(root);
      const app = Fastify();
      const { services, teamDataService } = createServices(root);
      const { context, events } = enableManagement(services, teamDataService, root);
      registerTeamRoutes(app, services);
      const teamName = 'unreadable-config';
      const directory = path.join(root, 'teams', teamName);
      const configPath = path.join(directory, 'config.json');
      try {
        await teamDataService.createTeamConfig({
          projectContextMode: 'shared',
          teamName,
          cwd: root,
          members: [],
        });
        const initial = await services.teamPromptManagement!.get(teamName);
        const metaBytes = await readFile(path.join(directory, 'team.meta.json'));
        await writeFile(configPath, unreadable);
        const get = await app.inject({
          method: 'GET',
          url: `/api/teams/${teamName}?configuration=1`,
        });
        expect(get.statusCode).toBe(409);
        expect(get.json().error).toContain('TEAM_CONFIGURATION_UNREADABLE');
        const edit = await app.inject({
          method: 'POST',
          url: `/api/teams/${teamName}/update`,
          payload: {
            expectedContext: context.snapshot(),
            expectedRevision: initial.configurationRevision,
            metadata: { description: 'Must not write' },
          },
        });
        expect(edit.statusCode).toBe(409);
        expect(edit.json().code).toBe('TEAM_CONFIGURATION_UNREADABLE');
        const trash = await app.inject({
          method: 'POST',
          url: `/api/teams/${teamName}/trash`,
          payload: {
            expectedContext: context.snapshot(),
            expectedRevision: initial.configurationRevision,
          },
        });
        expect(trash.statusCode).toBe(409);
        expect(trash.json().code).toBe('TEAM_CONFIGURATION_UNREADABLE');
        expect(await readFile(configPath, 'utf8')).toBe(unreadable);
        expect(await readFile(path.join(directory, 'team.meta.json'))).toEqual(metaBytes);
        expect(events).toHaveLength(0);
      } finally {
        await app.close();
        setAppDataBasePath(null);
        setClaudeBasePathOverride(null);
        TeamConfigReader.clearCacheForTests();
        await rm(root, { recursive: true, force: true });
      }
    }
  );

  // Catches default live reads waiting on the configuration writer gate or requiring readable
  // management metadata. Also preserves the existing runtime-overlay failure fallback.
  it('keeps ordinary snapshots available while a configuration operation holds the team gate', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'TEST-team-management-ordinary-read-'));
    setClaudeBasePathOverride(root);
    const app = Fastify();
    const { services, teamDataService } = createServices(root);
    enableManagement(services, teamDataService, root);
    registerTeamRoutes(app, services);
    const teamName = 'ordinary-live-read';
    const directory = path.join(root, 'teams', teamName);
    let release!: () => void;
    let operation: Promise<void> | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      await teamDataService.createTeamConfig({
        projectContextMode: 'shared',
        teamName,
        cwd: root,
        members: [],
      });
      await writeFile(
        path.join(directory, 'config.json'),
        JSON.stringify({
          name: 'Existing live team',
          projectPath: root,
          members: [{ name: 'builder', agentId: 'existing-builder' }],
        })
      );
      await writeFile(path.join(directory, 'members.meta.json'), '{');
      services.teamApis!.runtime.getRuntimeState = () =>
        Promise.reject(new Error('Runtime status temporarily unavailable'));
      let entered!: () => void;
      const admission = new Promise<void>((resolve) => {
        entered = resolve;
      });
      operation = teamDataService.runConfigurationOperation(teamName, async () => {
        entered();
        await new Promise<void>((resolve) => {
          release = resolve;
        });
      });
      await admission;
      const response = await Promise.race([
        app.inject({ method: 'GET', url: `/api/teams/${teamName}` }),
        new Promise<never>((_, reject) => {
          timeout = setTimeout(
            () => reject(new Error('Ordinary snapshot waited for the configuration gate')),
            2000
          );
        }),
      ]);
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({
        teamName,
        members: expect.arrayContaining([
          expect.objectContaining({ name: 'builder', agentId: 'existing-builder' }),
        ]),
      });
      expect(response.json()).not.toHaveProperty('configurationRevision');
      const disabled = await app.inject({
        method: 'GET',
        url: `/api/teams/${teamName}?configuration=0&legacy=ignored`,
      });
      expect(disabled.statusCode).toBe(200);
      expect(disabled.json()).not.toHaveProperty('configurationRevision');
      for (const query of ['configuration=true', 'configuration=1&configuration=0']) {
        const invalid = await app.inject({ method: 'GET', url: `/api/teams/${teamName}?${query}` });
        expect(invalid.statusCode).toBe(400);
      }
      release();
      await operation;
      const explicit = await app.inject({
        method: 'GET',
        url: `/api/teams/${teamName}?configuration=1`,
      });
      expect(explicit.statusCode).toBe(409);
      expect(explicit.json().error).toContain('TEAM_MEMBERS_METADATA_UNREADABLE');
      expect(await readFile(path.join(directory, 'members.meta.json'), 'utf8')).toBe('{');
    } finally {
      if (timeout) clearTimeout(timeout);
      release?.();
      await operation;
      await app.close();
      setAppDataBasePath(null);
      setClaudeBasePathOverride(null);
      TeamConfigReader.clearCacheForTests();
      await rm(root, { recursive: true, force: true });
    }
  });

  // Catches canonical normalization silently discarding known launch fields before a narrow edit
  // rewrites team metadata; includes nested identity defaults and typed normalization failures.
  it.each([
    { createdAt: 'yesterday' },
    { createdAt: null },
    { skipPermissions: 'false' },
    { providerId: 'future-provider' },
    { runtimeSelectionVersion: 2 },
    {
      launchIdentity: {
        providerId: 'codex',
        selectedModelKind: 'explicit',
        resolvedFastMode: 'false',
      },
    },
    {
      launchIdentity: {
        providerId: 'codex',
        selectedModelKind: 'explicit',
        catalogSource: 'future-source',
      },
    },
  ])('rejects malformed known team metadata %j without narrow edits or trash', async (damaged) => {
    const root = await mkdtemp(path.join(tmpdir(), 'TEST-team-management-meta-fidelity-'));
    setClaudeBasePathOverride(root);
    const app = Fastify();
    const { services, teamDataService } = createServices(root);
    const { context, events } = enableManagement(services, teamDataService, root);
    registerTeamRoutes(app, services);
    const teamName = 'malformed-team-metadata';
    const directory = path.join(root, 'teams', teamName);
    const metaPath = path.join(directory, 'team.meta.json');
    const membersPath = path.join(directory, 'members.meta.json');
    try {
      await teamDataService.createTeamConfig({
        projectContextMode: 'shared',
        teamName,
        cwd: root,
        members: [{ name: 'builder', role: 'Engineer' }],
        runtimeSelectionVersion: 1,
        providerId: 'codex',
        prompt: 'Saved lead instructions',
      });
      const initial = await services.teamPromptManagement!.get(teamName);
      const meta = JSON.parse(await readFile(metaPath, 'utf8')) as Record<string, unknown>;
      const persisted = JSON.stringify({ ...meta, ...damaged });
      const membersBytes = await readFile(membersPath);
      await writeFile(metaPath, persisted);
      const get = await app.inject({
        method: 'GET',
        url: `/api/teams/${teamName}?configuration=1`,
      });
      expect(get.statusCode).toBe(409);
      expect(get.json<{ error: string }>().error).toContain('TEAM_CONFIGURATION_UNREADABLE');
      const target = {
        expectedContext: context.snapshot(),
        expectedRevision: initial.configurationRevision,
      };
      for (const edit of [
        { metadata: { description: 'Must not write' } },
        { leadInstructions: 'Must not write' },
      ]) {
        const response = await app.inject({
          method: 'POST',
          url: `/api/teams/${teamName}/update`,
          payload: { ...target, ...edit },
        });
        expect(response.statusCode).toBe(409);
        expect(response.json<{ code: string }>().code).toBe('TEAM_CONFIGURATION_UNREADABLE');
      }
      const trash = await app.inject({
        method: 'POST',
        url: `/api/teams/${teamName}/trash`,
        payload: target,
      });
      expect(trash.statusCode).toBe(409);
      expect(trash.json<{ code: string }>().code).toBe('TEAM_CONFIGURATION_UNREADABLE');
      expect(await readFile(metaPath, 'utf8')).toBe(persisted);
      expect(await readFile(membersPath)).toEqual(membersBytes);
      await expect(readFile(path.join(directory, 'config.json'))).rejects.toMatchObject({
        code: 'ENOENT',
      });
      expect(events).toHaveLength(0);
    } finally {
      await app.close();
      setAppDataBasePath(null);
      setClaudeBasePathOverride(null);
      TeamConfigReader.clearCacheForTests();
      await rm(root, { recursive: true, force: true });
    }
  });

  // A team with separate history per project is edited through its definition (no config.json),
  // with the same revision/context contract as any team; trashing stays in the app.
  it('edits the definition of a per-project team over HTTP and keeps trashing in the app', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'TEST-team-management-per-project-'));
    setClaudeBasePathOverride(root);
    const app = Fastify();
    const { services, teamDataService } = createServices(root);
    const { context, events } = enableManagement(services, teamDataService, root);
    registerTeamRoutes(app, services);
    const teamName = 'per-project-team';
    const directory = path.join(root, 'teams', teamName);
    try {
      await teamDataService.createTeamConfig({
        projectContextMode: 'per_project',
        teamName,
        cwd: root,
        members: [{ name: 'builder', role: 'Engineer' }],
        prompt: 'Saved lead instructions',
      });
      const readMeta = async () =>
        JSON.parse(await readFile(path.join(directory, 'team.meta.json'), 'utf8')) as Record<
          string,
          unknown
        >;
      const get = async () => {
        const response = await app.inject({
          method: 'GET',
          url: `/api/teams/${teamName}?configuration=1`,
        });
        expect(response.statusCode).toBe(200);
        return response.json<{ configurationRevision: string }>();
      };
      const update = (expectedRevision: string, edit: Record<string, unknown>) =>
        app.inject({
          method: 'POST',
          url: `/api/teams/${teamName}/update`,
          payload: { expectedContext: context.snapshot(), expectedRevision, ...edit },
        });

      let revision = (await get()).configurationRevision;
      const metadata = await update(revision, { metadata: { description: 'Edited over HTTP' } });
      expect(metadata.statusCode).toBe(200);
      expect(await readMeta()).toMatchObject({
        projectContextMode: 'per_project',
        description: 'Edited over HTTP',
      });

      revision = metadata.json<{ configurationRevision: string }>().configurationRevision;
      const instructions = await update(revision, { leadInstructions: 'New lead instructions' });
      expect(instructions.statusCode).toBe(200);
      expect(await readMeta()).toMatchObject({ prompt: 'New lead instructions' });

      revision = instructions.json<{ configurationRevision: string }>().configurationRevision;
      const roster = await update(revision, {
        members: [{ name: 'builder', role: 'Senior engineer' }, { name: 'tester' }],
      });
      expect(roster.statusCode).toBe(200);
      expect(await new TeamMembersMetaStore().getMembers(teamName)).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ name: 'builder', role: 'Senior engineer' }),
          expect.objectContaining({ name: 'tester' }),
        ])
      );
      // One definition: editing never creates a runtime config for the logical team.
      await expect(readFile(path.join(directory, 'config.json'))).rejects.toMatchObject({
        code: 'ENOENT',
      });
      expect(events.length).toBeGreaterThan(0);

      revision = roster.json<{ configurationRevision: string }>().configurationRevision;
      const trash = await app.inject({
        method: 'POST',
        url: `/api/teams/${teamName}/trash`,
        payload: { expectedContext: context.snapshot(), expectedRevision: revision },
      });
      expect(trash.statusCode).toBe(409);
      expect(trash.json<{ code: string }>().code).toBe('PROJECT_TEAM_DESKTOP_ONLY');
      expect((await readMeta()).deletedAt).toBeUndefined();
    } finally {
      await app.close();
      setAppDataBasePath(null);
      setClaudeBasePathOverride(null);
      TeamConfigReader.clearCacheForTests();
      await rm(root, { recursive: true, force: true });
    }
  });

  // The real HTTP path with project copies: projection onto stopped copies, a copy is never
  // edited, and a running / launching / unreconciled project blocks the edit with its own code.
  it('projects HTTP edits of a per-project team onto its copies and refuses unsafe states', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'TEST-team-management-project-copies-'));
    setClaudeBasePathOverride(root);
    const app = Fastify();
    const { services, teamDataService } = createServices(root);
    const { context, lifecycle } = enableManagement(services, teamDataService, root);
    registerTeamRoutes(app, services);
    const teamName = 'copies-team';
    const teamsBase = path.join(root, 'teams');
    const aliases = ['ptc-aaaaaaaaaaaaaaaaaaaaaaaa', 'ptc-bbbbbbbbbbbbbbbbbbbbbbbb'];
    const indexPath = path.join(teamsBase, teamName, 'project-contexts.json');
    const readJson = async (...parts: string[]) =>
      JSON.parse(await readFile(path.join(teamsBase, ...parts), 'utf8')) as Record<string, unknown>;
    try {
      const members = [{ name: 'builder', role: 'Engineer' }];
      await teamDataService.createTeamConfig(
        {
          projectContextMode: 'per_project',
          teamName,
          cwd: root,
          members,
          prompt: 'Saved lead instructions',
        },
        { claimOwnerOnCreate: true }
      );
      for (const alias of aliases) {
        await teamDataService.createTeamConfig(
          {
            projectContextMode: 'shared',
            teamName: alias,
            cwd: root,
            members,
            prompt: 'Rules typed at an old launch',
          },
          { claimOwnerOnCreate: true }
        );
        // A launched copy has its own config.json, which never carries the lead instructions.
        await writeFile(
          path.join(teamsBase, alias, 'config.json'),
          JSON.stringify({
            name: alias,
            projectPath: root,
            members: [
              { name: 'team-lead', role: 'team-lead', agentType: 'team-lead' },
              { name: 'builder', role: 'Engineer', agentType: 'teammate' },
            ],
          }),
          'utf8'
        );
      }
      const contexts = (state: 'ready' | 'reserved') =>
        aliases.map((executionTeamName, index) => ({
          id: `00000000-0000-4000-8000-00000000000${index + 1}`,
          projectKey: `${root}/project-${index}`,
          projectPath: `${root}/project-${index}`,
          executionTeamName,
          state: index === 1 ? state : 'ready',
        }));
      const writeIndex = (state: 'ready' | 'reserved') =>
        writeFile(
          indexPath,
          JSON.stringify({ version: 1, logicalTeamName: teamName, contexts: contexts(state) }),
          'utf8'
        );
      await writeIndex('ready');

      const get = async (name: string) => {
        const response = await app.inject({
          method: 'GET',
          url: `/api/teams/${name}?configuration=1`,
        });
        expect(response.statusCode).toBe(200);
        return response.json<{ configurationRevision: string }>();
      };
      const update = (name: string, expectedRevision: string, edit: Record<string, unknown>) =>
        app.inject({
          method: 'POST',
          url: `/api/teams/${name}/update`,
          payload: { expectedContext: context.snapshot(), expectedRevision, ...edit },
        });
      const copiesPrompts = async () =>
        Promise.all(aliases.map(async (alias) => (await readJson(alias, 'team.meta.json')).prompt));
      const blocked = async (code: string) => {
        const revision = (await get(teamName)).configurationRevision;
        const response = await update(teamName, revision, { leadInstructions: 'Must not apply' });
        expect(response.statusCode).toBe(409);
        expect(response.json<{ code: string }>().code).toBe(code);
        // Nothing was written, neither to the definition nor to any copy.
        expect((await readJson(teamName, 'team.meta.json')).prompt).toBe('Projected instructions');
        expect(await copiesPrompts()).toEqual(['Projected instructions', 'Projected instructions']);
      };

      // Stopped everywhere: the definition is written and both copies receive the instructions.
      const revision = (await get(teamName)).configurationRevision;
      const edited = await update(teamName, revision, {
        leadInstructions: 'Projected instructions',
      });
      expect(edited.statusCode).toBe(200);
      expect((await readJson(teamName, 'team.meta.json')).prompt).toBe('Projected instructions');
      expect(await copiesPrompts()).toEqual(['Projected instructions', 'Projected instructions']);
      for (const alias of aliases) {
        expect((await readJson(alias, 'config.json')).prompt).toBeUndefined();
      }
      await expect(readFile(path.join(teamsBase, teamName, 'config.json'))).rejects.toMatchObject({
        code: 'ENOENT',
      });

      // A project copy is never edited, even with a stale revision and even while it runs.
      const refused = await update(aliases[0], 'unknown', { leadInstructions: 'Direct edit' });
      expect(refused.statusCode).toBe(409);
      expect(refused.json<{ code: string }>().code).toBe('PROJECT_COPY_NOT_EDITABLE');
      expect((await readJson(aliases[0], 'team.meta.json')).prompt).toBe('Projected instructions');

      // A running copy blocks the edit of the team.
      const idle = services.teamApis!.runtime.getRuntimeState;
      services.teamApis!.runtime.getRuntimeState = (name) =>
        Promise.resolve({
          teamName: name,
          isAlive: name === aliases[0],
          runId: name === aliases[0] ? 'test-alive' : null,
          progress: null,
        });
      await blocked('TEAM_ACTIVE');
      const runningCopy = await update(aliases[0], 'unknown', { leadInstructions: 'Direct edit' });
      expect(runningCopy.json<{ code: string }>().code).toBe('PROJECT_COPY_NOT_EDITABLE');
      services.teamApis!.runtime.getRuntimeState = idle;

      // A copy that is launching or stopping blocks it too.
      const provisioning = vi
        .spyOn(lifecycle, 'hasProvisioningRun')
        .mockImplementation((name: string) => name === aliases[1]);
      await blocked('TEAM_PROVISIONING');
      provisioning.mockRestore();

      // An interrupted start (a context that never became ready) blocks it as well.
      await writeIndex('reserved');
      await blocked('TEAM_PROJECT_CONTEXT_UNRECONCILED');
      await writeIndex('ready');

      // Once everything is stopped again the same edit works.
      const again = await update(teamName, (await get(teamName)).configurationRevision, {
        leadInstructions: '',
      });
      expect(again.statusCode).toBe(200);
      expect((await readJson(teamName, 'team.meta.json')).prompt).toBeUndefined();
      expect(await copiesPrompts()).toEqual([undefined, undefined]);
    } finally {
      await app.close();
      setAppDataBasePath(null);
      setClaudeBasePathOverride(null);
      TeamConfigReader.clearCacheForTests();
      await rm(root, { recursive: true, force: true });
    }
  });

  // Catches config-only roster policies/identities being silently replaced by narrow management fields.
  it.each(['missing', 'partial'])(
    'refuses stopped roster replacement with %s metadata while retaining get and trash',
    async (coverage) => {
      const root = await mkdtemp(path.join(tmpdir(), 'TEST-team-management-config-roster-'));
      setClaudeBasePathOverride(root);
      const app = Fastify();
      const { services, teamDataService } = createServices(root);
      const { context, events } = enableManagement(services, teamDataService, root);
      registerTeamRoutes(app, services);
      const teamName = 'config-only-roster';
      const directory = path.join(root, 'teams', teamName);
      const configPath = path.join(directory, 'config.json');
      const membersPath = path.join(directory, 'members.meta.json');
      const metaPath = path.join(directory, 'team.meta.json');
      const members: TeamMember[] = [
        {
          name: 'builder',
          providerId: 'codex',
          model: 'saved-model',
          isolation: 'worktree',
          mcpPolicy: { mode: 'appOnly' },
          agentId: 'existing-agent',
          cwd: root,
          joinedAt: 1,
        },
        { name: 'removed-builder', removedAt: 1, agentId: 'historical-agent' },
      ];
      let expectedConfigMembers = members;
      try {
        await teamDataService.createTeamConfig({
          projectContextMode: 'shared',
          teamName,
          cwd: root,
          members: [],
        });
        await rm(membersPath);
        if (coverage === 'partial')
          await new TeamMembersMetaStore().writeMembers(teamName, [
            { name: 'new-builder', providerId: 'gemini', model: 'new-model', agentId: 'new-agent' },
          ]);
        await writeFile(
          configPath,
          JSON.stringify({ name: 'Stored roster', projectPath: root, members })
        );
        const configBytes = await readFile(configPath);
        const metaBytes = await readFile(metaPath);
        const membersBytes = coverage === 'partial' ? await readFile(membersPath) : null;
        const get = await app.inject({
          method: 'GET',
          url: `/api/teams/${teamName}?configuration=1`,
        });
        expect(get.statusCode).toBe(200);
        expect(get.json().members).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              name: 'builder',
              providerId: 'codex',
              model: 'saved-model',
              agentId: 'existing-agent',
              isolation: 'worktree',
              mcpPolicy: { mode: 'appOnly' },
            }),
          ])
        );
        const expectedRevision = get.json<{ configurationRevision: string }>()
          .configurationRevision;
        const target = { expectedContext: context.snapshot(), expectedRevision };
        const update = await app.inject({
          method: 'POST',
          url: `/api/teams/${teamName}/update`,
          payload: {
            ...target,
            members: [
              { name: 'builder', role: 'New role' },
              ...(coverage === 'partial' ? [{ name: 'new-builder' }] : []),
            ],
          },
        });
        expect(update.statusCode).toBe(409);
        expect(update.json().code).toBe('TEAM_ROSTER_METADATA_MISSING');
        expect(await readFile(configPath)).toEqual(configBytes);
        expect(await readFile(metaPath)).toEqual(metaBytes);
        if (membersBytes) expect(await readFile(membersPath)).toEqual(membersBytes);
        else await expect(readFile(membersPath)).rejects.toMatchObject({ code: 'ENOENT' });
        expect(events).toHaveLength(0);
        // Roster coverage is a group-specific constraint; unrelated saved settings remain editable.
        let revision = expectedRevision;
        for (const edit of [
          { metadata: { description: 'Still editable' } },
          { leadInstructions: 'Still editable' },
        ]) {
          const response = await app.inject({
            method: 'POST',
            url: `/api/teams/${teamName}/update`,
            payload: { expectedContext: context.snapshot(), expectedRevision: revision, ...edit },
          });
          expect(response.statusCode).toBe(200);
          revision = response.json<{ configurationRevision: string }>().configurationRevision;
        }
        if (coverage === 'partial') {
          // Covered tombstones and legacy leads are safe; hidden runtime aliases need no metadata row.
          await new TeamMembersMetaStore().writeMembers(teamName, [
            { ...members[0], name: 'BUILDER', removedAt: 1 },
            { name: 'removed-builder', removedAt: 1, agentId: 'historical-agent' },
            { name: 'new-builder', providerId: 'gemini', model: 'new-model', agentId: 'new-agent' },
          ]);
          const config = JSON.parse(await readFile(configPath, 'utf8')) as Record<string, unknown>;
          expectedConfigMembers = [
            ...members,
            { name: 'legacy-captain', role: 'Team lead' },
            { name: 'user' },
            { name: 'new-builder-2' },
            { name: 'builder-provisioner' },
          ];
          await writeFile(
            configPath,
            JSON.stringify({ ...config, members: expectedConfigMembers })
          );
          const covered = await services.teamPromptManagement!.get(teamName);
          const edit = await app.inject({
            method: 'POST',
            url: `/api/teams/${teamName}/update`,
            payload: {
              expectedContext: context.snapshot(),
              expectedRevision: covered.configurationRevision,
              members: [{ name: 'new-builder', role: 'Updated' }],
            },
          });
          expect(edit.statusCode).toBe(200);
          expect(await new TeamMembersMetaStore().getMembers(teamName)).toEqual(
            expect.arrayContaining([
              expect.objectContaining({ name: 'BUILDER', agentId: 'existing-agent', removedAt: 1 }),
              expect.objectContaining({
                name: 'new-builder',
                agentId: 'new-agent',
                model: 'new-model',
                role: 'Updated',
              }),
            ])
          );
          revision = edit.json<{ configurationRevision: string }>().configurationRevision;
        }
        const trash = await app.inject({
          method: 'POST',
          url: `/api/teams/${teamName}/trash`,
          payload: { ...target, expectedRevision: revision },
        });
        expect(trash.statusCode).toBe(200);
        expect(JSON.parse(await readFile(configPath, 'utf8'))).toMatchObject({
          members: expectedConfigMembers,
          deletedAt: expect.any(String),
        });
      } finally {
        await app.close();
        setAppDataBasePath(null);
        setClaudeBasePathOverride(null);
        TeamConfigReader.clearCacheForTests();
        await rm(root, { recursive: true, force: true });
      }
    }
  );

  // Catches fingerprint accepting oversized valid JSON before canonical storage limits can reject it.
  it.each([
    ['config.json', 10 * 1024 * 1024],
    ['team.meta.json', 256 * 1024],
  ] as const)(
    'rejects oversized %s before configuration admission and preserves saved bytes',
    async (filename, limit) => {
      const root = await mkdtemp(path.join(tmpdir(), 'TEST-team-management-bounded-read-'));
      setClaudeBasePathOverride(root);
      const app = Fastify();
      const { services, teamDataService } = createServices(root);
      const { context, events } = enableManagement(services, teamDataService, root);
      registerTeamRoutes(app, services);
      const teamName = 'oversized-configuration';
      const directory = path.join(root, 'teams', teamName);
      const targetPath = path.join(directory, filename);
      try {
        await teamDataService.createTeamConfig({
          projectContextMode: 'shared',
          teamName,
          cwd: root,
          members: [],
        });
        const initial = await services.teamPromptManagement!.get(teamName);
        const original =
          filename === 'config.json'
            ? Buffer.from('{"name":"Oversized","members":[]}')
            : await readFile(targetPath);
        const oversized = Buffer.concat([original, Buffer.alloc(limit + 1, ' ')]);
        await writeFile(targetPath, oversized);
        const get = await app.inject({
          method: 'GET',
          url: `/api/teams/${teamName}?configuration=1`,
        });
        expect(get.statusCode).toBe(409);
        expect(get.json().error).toContain('TEAM_CONFIGURATION_UNREADABLE');
        const edit = await app.inject({
          method: 'POST',
          url: `/api/teams/${teamName}/update`,
          payload: {
            expectedContext: context.snapshot(),
            expectedRevision: initial.configurationRevision,
            metadata: { description: 'Must not write' },
          },
        });
        expect(edit.statusCode).toBe(409);
        expect(edit.json().code).toBe('TEAM_CONFIGURATION_UNREADABLE');
        expect((await readFile(targetPath)).equals(oversized)).toBe(true);
        expect(events).toHaveLength(0);
      } finally {
        await app.close();
        setAppDataBasePath(null);
        setClaudeBasePathOverride(null);
        TeamConfigReader.clearCacheForTests();
        await rm(root, { recursive: true, force: true });
      }
    }
  );

  // Catches managed GET returning stale open work/review intervals because crash repair is skipped
  // or occurs only after the snapshot. Uses real persisted sandbox tasks and the existing repair facade.
  it('repairs crash-stale task intervals before returning a managed team snapshot', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'TEST-team-management-task-repair-'));
    setClaudeBasePathOverride(root);
    const app = Fastify();
    const { services, teamDataService } = createServices(root);
    const { lifecycle } = enableManagement(services, teamDataService, root);
    services.teamApis!.taskActivity = {
      repairStaleTaskActivityIntervalsBeforeSnapshot:
        lifecycle.repairStaleTaskActivityIntervalsBeforeSnapshot.bind(lifecycle),
    };
    registerTeamRoutes(app, services);
    const teamName = 'managed-task-repair';
    const taskPath = path.join(root, 'tasks', teamName, '1.json');
    const work = { startedAt: '2026-05-08T10:00:00.000Z', completedAt: '2026-05-08T10:00:05.000Z' };
    const review = {
      reviewer: 'reviewer',
      startedAt: '2026-05-08T10:10:00.000Z',
      completedAt: '2026-05-08T10:10:05.000Z',
    };
    try {
      await teamDataService.createTeamConfig({
        projectContextMode: 'shared',
        teamName,
        cwd: root,
        members: [],
      });
      await writeFile(
        path.join(root, 'teams', teamName, 'config.json'),
        JSON.stringify({
          name: 'Stopped after crash',
          projectPath: root,
          members: [{ name: 'builder' }],
        })
      );
      // The team was launched by this app profile before the crash.
      await claimTeamForThisProfile({
        teamsBasePath: path.join(root, 'teams'),
        teamName,
        reason: 'launch',
      });
      await writeFile(
        taskPath,
        JSON.stringify({
          id: '1',
          subject: 'Sandbox interrupted task',
          owner: 'builder',
          status: 'in_progress',
          historyEvents: [],
          workIntervals: [{ startedAt: work.startedAt }],
          reviewIntervals: [{ reviewer: review.reviewer, startedAt: review.startedAt }],
        })
      );
      const before = await services.teamPromptManagement!.get(teamName);
      expect(before).toMatchObject({
        tasks: [
          expect.objectContaining({
            workIntervals: [{ startedAt: work.startedAt }],
            reviewIntervals: [{ reviewer: review.reviewer, startedAt: review.startedAt }],
          }),
        ],
      });
      const response = await app.inject({
        method: 'GET',
        url: `/api/teams/${teamName}?configuration=1`,
      });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({
        configurationRevision: before.configurationRevision,
        tasks: [
          expect.objectContaining({ id: '1', workIntervals: [work], reviewIntervals: [review] }),
        ],
      });
      expect(JSON.parse(await readFile(taskPath, 'utf8'))).toMatchObject({
        workIntervals: [work],
        reviewIntervals: [review],
      });
    } finally {
      await app.close();
      setAppDataBasePath(null);
      setClaudeBasePathOverride(null);
      TeamConfigReader.clearCacheForTests();
      await rm(root, { recursive: true, force: true });
    }
  });

  // Catches admission checked before a queued launch, stale overwrites, and claiming a failed
  // mutation after its canonical writer committed but an observer/read response failed.
  it('fences stopped edits against launch and returns confirmed commits despite post-write faults', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'TEST-team-management-race-'));
    setClaudeBasePathOverride(root);
    const app = Fastify();
    const { services, teamDataService } = createServices(root);
    const { context, events } = enableManagement(services, teamDataService, root);
    registerTeamRoutes(app, services);
    const teamName = 'stopped-team';
    const expectedContext = context.snapshot();
    const configPath = path.join(root, 'teams', teamName, 'config.json');
    const get = async () =>
      (await app.inject({ method: 'GET', url: `/api/teams/${teamName}?configuration=1` })).json<{
        configurationRevision: string;
        savedRequest: TeamCreateRequest | null;
      }>();
    const update = (expectedRevision: string, metadata: Record<string, string>) =>
      app.inject({
        method: 'POST',
        url: `/api/teams/${teamName}/update`,
        payload: { expectedContext, expectedRevision, metadata },
      });
    try {
      await teamDataService.createTeamConfig({
        projectContextMode: 'shared',
        teamName,
        runtimeSelectionVersion: 1,
        members: [],
        prompt: 'Preserve saved lead instructions',
        description: 'Initial',
        cwd: root,
      });
      await writeFile(
        configPath,
        JSON.stringify({
          name: 'Initial',
          description: 'Initial',
          projectPath: root,
          members: [{ name: 'team-lead', agentType: 'team-lead' }],
        })
      );
      let snapshot = await get();
      // Lost mutation responses must be recoverable from authoritative stopped-team readback.
      const leadEdit = await app.inject({
        method: 'POST',
        url: `/api/teams/${teamName}/update`,
        payload: {
          expectedContext,
          expectedRevision: snapshot.configurationRevision,
          leadInstructions: 'Edited stopped lead instructions',
        },
      });
      expect(leadEdit.statusCode).toBe(200);
      snapshot = await get();
      expect(snapshot.savedRequest?.prompt).toBe('Edited stopped lead instructions');
      const originalWriter = teamDataService.updateConfig.bind(teamDataService);
      const writer = vi
        .spyOn(teamDataService, 'updateConfig')
        .mockImplementation(async (name, metadata) => {
          await originalWriter(name, metadata);
          throw new Error('Simulated post-commit observer failure');
        });
      const confirmed = await update(snapshot.configurationRevision, {
        description: 'Saved after fault',
      });
      expect(confirmed.statusCode).toBe(200);
      expect(confirmed.json()).toMatchObject({
        changed: true,
        change: { kind: 'edited', changedFields: ['description'] },
      });
      expect(await new TeamMetaStore().getMeta(teamName)).toMatchObject({
        description: 'Saved after fault',
        prompt: 'Edited stopped lead instructions',
        runtimeSelectionVersion: 1,
      });
      writer.mockRestore();
      snapshot = await get();
      const observer = vi.spyOn(events, 'push').mockImplementation(() => {
        throw new Error('Simulated event delivery failure');
      });
      expect((await update(snapshot.configurationRevision, { color: 'blue' })).statusCode).toBe(
        200
      );
      observer.mockRestore();
      snapshot = await get();
      let release!: () => void;
      let entered!: () => void;
      const launchEntered = new Promise<void>((resolve) => {
        entered = resolve;
      });
      const launch = teamDataService.runConfigurationOperation(teamName, async () => {
        entered();
        await new Promise<void>((resolve) => {
          release = resolve;
        });
        await originalWriter(teamName, { name: 'Launch won' });
      });
      await launchEntered;
      const staleEdit = update(snapshot.configurationRevision, { description: 'Overwrite launch' });
      release();
      await launch;
      const staleResult = await staleEdit;
      expect(staleResult.statusCode).toBe(409);
      expect(staleResult.json().code).toBe('TEAM_REVISION_MISMATCH');
      expect(JSON.parse(await readFile(configPath, 'utf8'))).toMatchObject({
        name: 'Launch won',
        description: 'Saved after fault',
      });
      const idle = services.teamApis!.runtime.getRuntimeState;
      services.teamApis!.runtime.getRuntimeState = (name) =>
        Promise.resolve({
          teamName: name,
          isAlive: true,
          runId: 'test-alive',
          progress: null,
        });
      snapshot = await get();
      const active = await update(snapshot.configurationRevision, {
        description: 'Active overwrite',
      });
      expect(active.json().code).toBe('TEAM_ACTIVE');
      services.teamApis!.runtime.getRuntimeState = (name) =>
        Promise.resolve({
          teamName: name,
          isAlive: false,
          runId: 'test-provisioning',
          progress: {
            teamName: name,
            runId: 'test-provisioning',
            state: 'assembling',
            message: 'Test fixture',
            startedAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
        });
      const provisioning = await update(snapshot.configurationRevision, {
        description: 'Provisioning overwrite',
      });
      expect(provisioning.json().code).toBe('TEAM_PROVISIONING');
      services.teamApis!.runtime.getRuntimeState = idle;
      const failure = vi
        .spyOn(teamDataService, 'updateConfig')
        .mockRejectedValueOnce(new Error('Write failed before commit'));
      const unconfirmed = await update(snapshot.configurationRevision, {
        description: 'Not saved',
      });
      expect(unconfirmed.statusCode).toBe(409);
      expect(unconfirmed.json()).toMatchObject({
        code: 'TEAM_MUTATION_UNCERTAIN',
        outcome: { state: 'partial', configurationRevision: snapshot.configurationRevision },
      });
      failure.mockRestore();
      expect(JSON.parse(await readFile(configPath, 'utf8')).description).toBe('Saved after fault');
    } finally {
      vi.restoreAllMocks();
      await app.close();
      setAppDataBasePath(null);
      setClaudeBasePathOverride(null);
      TeamConfigReader.clearCacheForTests();
      await rm(root, { recursive: true, force: true });
    }
  });

  // Catches update recreating a detached directory or editing a replacement with an old revision.
  // Uses the same backup constructor wiring as desktop main, with real storage and HTTP admission.
  it('orders management against permanent deletion and a same-name replacement', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'TEST-team-management-identity-'));
    setClaudeBasePathOverride(root);
    const app = Fastify();
    const { services, teamDataService } = createServices(root);
    const { context, backup, events } = enableManagement(services, teamDataService, root);
    registerTeamRoutes(app, services);
    const teamName = 'identity-team';
    let release!: () => void;
    const barrier = new Promise<void>((resolve) => {
      release = resolve;
    });
    let entered!: () => void;
    const held = new Promise<void>((resolve) => {
      entered = resolve;
    });
    try {
      await teamDataService.createTeamConfig({
        projectContextMode: 'shared',
        teamName,
        cwd: root,
        members: [],
        prompt: 'Original',
      });
      const original = await services.teamPromptManagement!.get(teamName);
      const deletion = backup.withTeamIdentityFence(teamName, async () => {
        entered();
        await barrier;
        expect(await teamDataService.permanentlyDeleteTeam(teamName)).toBe(true);
        await teamDataService.createTeamConfig({
          projectContextMode: 'shared',
          teamName,
          cwd: root,
          members: [],
          prompt: 'Replacement',
        });
      });
      await held;
      let admitted!: () => void;
      const admission = new Promise<void>((resolve) => {
        admitted = resolve;
      });
      const originalAdmit = context.admit.bind(context);
      const observeAdmission = vi.spyOn(context, 'admit').mockImplementation((expected) => {
        const releaseContext = originalAdmit(expected);
        admitted();
        return releaseContext;
      });
      const pending = app
        .inject({
          method: 'POST',
          url: `/api/teams/${teamName}/update`,
          payload: {
            expectedContext: context.snapshot(),
            expectedRevision: original.configurationRevision,
            metadata: { description: 'Old request' },
          },
        })
        .then((response) => response);
      await admission;
      release();
      await deletion;
      const result = await pending;
      observeAdmission.mockRestore();
      expect(result.statusCode).toBe(409);
      expect(result.json().code).toBe('TEAM_REVISION_MISMATCH');
      const replacement = await services.teamPromptManagement!.get(teamName);
      expect(replacement.configurationRevision).not.toBe(original.configurationRevision);
      expect(replacement.savedRequest).toMatchObject({ prompt: 'Replacement' });
      expect(replacement.savedRequest?.description).toBeUndefined();
      expect(events).toHaveLength(0);
    } finally {
      release?.();
      vi.restoreAllMocks();
      await app.close();
      setAppDataBasePath(null);
      setClaudeBasePathOverride(null);
      TeamConfigReader.clearCacheForTests();
      await rm(root, { recursive: true, force: true });
    }
  });

  // Catches a destination edit committing after rename returns but before the assembled draft
  // request reaches provisioning. The real rename/gates and HTTP mutation run with fake provisioning.
  it('retains destination admission through renamed-draft provisioning', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'TEST-team-management-rename-launch-'));
    setClaudeBasePathOverride(root);
    const app = Fastify();
    const { services, teamDataService, createTeamCalls } = createServices(root);
    const { context, events, lifecycle } = enableManagement(services, teamDataService, root);
    registerTeamRoutes(app, services);
    const source = 'rename-source';
    const destination = 'rename-destination';
    const originalRename = teamDataService.renameDraftTeam;
    const originalCreate = services.teamApis!.provisioningStart.createTeam;
    services.teamApis!.provisioningStart.createTeam = async (request, onProgress) => {
      let result!: Awaited<ReturnType<typeof originalCreate>>;
      await lifecycle.runLiveRosterMutation(request.teamName, async () => {
        result = await originalCreate(request, onProgress);
      });
      return result;
    };
    let interleavedStatus: number | undefined;
    let interleavedCode: string | undefined;
    const rename = vi
      .spyOn(teamDataService, 'renameDraftTeam')
      .mockImplementation(async (oldName, newName, afterRename) => {
        await originalRename(oldName, newName, afterRename);
        // Deterministically consume the old gap before the launch caller resumes.
        const snapshot = await services.teamPromptManagement!.get(newName);
        const edit = await app.inject({
          method: 'POST',
          url: `/api/teams/${newName}/update`,
          payload: {
            expectedContext: context.snapshot(),
            expectedRevision: snapshot.configurationRevision,
            metadata: { description: 'Edit won the rename gap' },
          },
        });
        interleavedStatus = edit.statusCode;
        interleavedCode = edit.json().code;
      });
    try {
      await teamDataService.createTeamConfig({
        teamName: source,
        projectContextMode: 'shared',
        cwd: root,
        members: [],
        runtimeSelectionVersion: 1,
        providerId: 'anthropic',
        description: 'Saved before launch',
      });
      const launch = await app.inject({
        method: 'POST',
        url: `/api/teams/${source}/launch`,
        payload: {
          teamName: destination,
        },
      });
      expect(launch.statusCode).toBe(200);
      expect(interleavedStatus).toBe(409);
      expect(interleavedCode).toBe('TEAM_ACTIVE');
      expect(createTeamCalls).toHaveLength(1);
      expect(createTeamCalls[0]).toMatchObject({
        teamName: destination,
        description: 'Saved before launch',
      });
      expect(await new TeamMetaStore().getMeta(destination)).toMatchObject({
        description: 'Saved before launch',
      });
      expect(events).toHaveLength(0);
      await expect(
        readFile(path.join(root, 'teams', source, 'team.meta.json'))
      ).rejects.toMatchObject({ code: 'ENOENT' });
    } finally {
      rename.mockRestore();
      await app.close();
      setAppDataBasePath(null);
      setClaudeBasePathOverride(null);
      TeamConfigReader.clearCacheForTests();
      await rm(root, { recursive: true, force: true });
    }
  });

  // A team created over MCP with separate history per project (the mode is required) launches over
  // MCP/HTTP through the same project-context launch as the app. Catches: the copy's
  // readiness never confirmed (the team would read as "launching" forever), a refused request
  // leaving a reservation (it blocks the team in every other project), a second copy for the same
  // project, a draft rename reaching the copy, and a copy launched by its own name.
  it('creates a per-project team over MCP and launches it in a project like the app', async () => {
    const root = await realpath(await mkdtemp(path.join(tmpdir(), 'TEST-per-project-launch-')));
    setClaudeBasePathOverride(root);
    const projectA = path.join(root, 'project-a');
    const projectB = path.join(root, 'project-b');
    await mkdir(projectA);
    await mkdir(projectB);
    const projectKey = (value: string) =>
      process.platform === 'win32' ? path.normalize(value).toLowerCase() : value;
    const app = Fastify();
    const { services, teamDataService, createTeamCalls, launching } = createServices(root);
    const { context } = enableManagement(services, teamDataService, root);
    registerTeamRoutes(app, services);
    const controlUrl = 'http://per-project-launch.test';
    const restoreFetch = installControlApiFetchMock(app, controlUrl);
    const teamName = 'per-project-mcp';
    const base = { claudeDir: root, controlUrl, teamName };
    const registry = TeamProjectContextRegistry.fromCurrentApp();
    const launchOverHttp = (payload: Record<string, unknown>) =>
      app.inject({ method: 'POST', url: `/api/teams/${teamName}/launch`, payload });
    try {
      const created = parseJsonToolResult(
        await getTool('team_create').execute({
          ...base,
          projectContextMode: 'per_project',
          cwd: projectA,
          providerId: 'codex',
          members: [{ name: 'builder', role: 'Engineer' }],
        })
      );
      expect(created).toMatchObject({ teamName, draft: true, projectContextMode: 'per_project' });
      const logicalDir = path.join(root, 'teams', teamName);
      expect(
        JSON.parse(await readFile(path.join(logicalDir, 'team.meta.json'), 'utf8'))
      ).toMatchObject({
        projectContextMode: 'per_project',
      });

      const launched = parseJsonToolResult(
        await getTool('team_launch').execute({ ...base, cwd: projectA })
      );
      // The progress names the team, not its internal copy.
      expect(launched).toMatchObject({ isAlive: true, progress: { state: 'ready', teamName } });
      expect(createTeamCalls).toHaveLength(1);
      const copy = createTeamCalls[0];
      expect(copy.teamName).toMatch(/^ptc-[a-f0-9]{24}$/);
      // The contexts index keys a Windows project folder in lower case.
      expect(projectKey(copy.cwd)).toBe(projectKey(projectA));
      expect(copy).toMatchObject({
        projectContextMode: 'shared',
        providerId: 'codex',
        members: [expect.objectContaining({ name: 'builder', role: 'Engineer' })],
      });
      await vi.waitFor(async () =>
        expect(await registry.find(teamName, projectA)).toMatchObject({
          state: 'ready',
          executionTeamName: copy.teamName,
        })
      );
      await expect(readFile(path.join(logicalDir, 'config.json'))).rejects.toMatchObject({
        code: 'ENOENT',
      });

      // The team runs in project A: project B is refused, over HTTP and MCP alike.
      const elsewhere = await launchOverHttp({ cwd: projectB });
      expect(elsewhere.statusCode).toBe(409);
      expect(elsewhere.json()).toMatchObject({ code: 'TEAM_PROJECT_CONTEXT_RUNNING' });
      await expect(getTool('team_launch').execute({ ...base, cwd: projectB })).rejects.toThrow(
        /another project/
      );
      // An alive copy remains running even while its provisioning run is tracked.
      launching.add(copy.teamName);
      const aliveWhileTracked = await launchOverHttp({ cwd: projectB });
      expect(aliveWhileTracked.statusCode).toBe(409);
      expect(aliveWhileTracked.json()).toMatchObject({
        code: 'TEAM_PROJECT_CONTEXT_RUNNING',
        error: 'This team is already running in another project',
      });
      // A tracked copy without a live runtime still blocks the other projects.
      await services.teamApis!.runtime.stopTeam(copy.teamName);
      expect(await services.teamApis!.runtime.getRuntimeState(copy.teamName)).toMatchObject({
        isAlive: false,
      });
      const whileLaunching = await launchOverHttp({ cwd: projectB });
      launching.delete(copy.teamName);
      expect(whileLaunching.statusCode).toBe(409);
      expect(whileLaunching.json()).toMatchObject({
        code: 'TEAM_PROJECT_CONTEXT_RUNNING',
        error: expect.stringContaining('still launching'),
      });
      // Requests that can never succeed are refused before anything is reserved.
      for (const payload of [
        { cwd: projectB, teamName: 'renamed-team' },
        { cwd: projectB, prompt: 5 },
        { cwd: projectB, effort: 'not-an-effort' },
        // The first launch in a project creates its copy: a bootstrap-only start cannot.
        { cwd: projectB, bootstrapOnly: true },
        {},
        { cwd: path.join(root, 'no-such-project') },
      ]) {
        const refused = await launchOverHttp(payload);
        expect(refused.statusCode, JSON.stringify(payload)).toBe(400);
      }
      expect(await registry.find(teamName, projectB)).toBeNull();
      // A team without a chosen runtime is refused before its first copy is reserved.
      const unresolved = 'per-project-unresolved';
      const unresolvedCreate = await app.inject({
        method: 'POST',
        url: '/api/teams',
        payload: {
          teamName: unresolved,
          projectContextMode: 'per_project',
          runtimeSelectionVersion: 1,
          expectedContext: context.snapshot(),
          members: [{ name: 'builder' }],
        },
      });
      expect(unresolvedCreate.statusCode).toBe(201);
      const unresolvedLaunch = await app.inject({
        method: 'POST',
        url: `/api/teams/${unresolved}/launch`,
        payload: { cwd: projectB },
      });
      expect(unresolvedLaunch.statusCode).toBe(422);
      expect(unresolvedLaunch.json()).toMatchObject({ code: 'RUNTIME_SELECTION_REQUIRED' });
      expect(await registry.find(unresolved, projectB)).toBeNull();
      const direct = await app.inject({
        method: 'POST',
        url: `/api/teams/${copy.teamName}/launch`,
        payload: { cwd: projectA },
      });
      expect(direct.statusCode).toBe(409);
      expect(direct.json()).toMatchObject({ code: 'PROJECT_COPY_NOT_LAUNCHABLE' });

      // Launching in project A again reuses its copy (and with it the history of that project).
      const again = await launchOverHttp({ cwd: projectA });
      expect(again.statusCode).toBe(200);
      expect(createTeamCalls.map((call) => call.teamName)).toEqual([copy.teamName, copy.teamName]);
      expect(await registry.list(teamName)).toHaveLength(1);

      // A first launch that fails after its copy was reserved (the provider refuses) can be
      // retried in the same project, like in the app: the reserved copy is reused, not a new one.
      const retried = 'per-project-retry';
      const createOver = (name: string) =>
        app.inject({
          method: 'POST',
          url: '/api/teams',
          payload: {
            teamName: name,
            projectContextMode: 'per_project',
            providerId: 'codex',
            members: [],
          },
        });
      expect((await createOver(retried)).statusCode).toBe(201);
      const start = services.teamApis!.provisioningStart;
      const realCreate = start.createTeam;
      start.createTeam = () => {
        start.createTeam = realCreate;
        return Promise.reject(
          Object.assign(new Error('Provider is not authenticated'), {
            name: 'TeamLaunchValidationError',
          })
        );
      };
      const launchTeam = (name: string, payload: Record<string, unknown>) =>
        app.inject({ method: 'POST', url: `/api/teams/${name}/launch`, payload });
      expect((await launchTeam(retried, { cwd: projectB })).statusCode).toBe(422);
      const reserved = await registry.inspect(retried, projectB);
      expect(reserved?.state).toBe('reserved');
      expect((await launchTeam(retried, { cwd: projectB })).statusCode).toBe(200);
      await vi.waitFor(async () =>
        expect(await registry.find(retried, projectB)).toMatchObject({
          state: 'ready',
          executionTeamName: reserved?.executionTeamName,
        })
      );
      expect(await registry.list(retried)).toHaveLength(1);

      // Concurrent launches are serialized by the team lock: in two projects one wins and the
      // other is refused without a reservation; twice in one project both reuse one copy.
      const raced = 'per-project-race';
      expect((await createOver(raced)).statusCode).toBe(201);
      const twoProjects = await Promise.all([
        launchTeam(raced, { cwd: projectA }),
        launchTeam(raced, { cwd: projectB }),
      ]);
      expect(twoProjects.map((response) => response.statusCode).sort((a, b) => a - b)).toEqual([
        200, 409,
      ]);
      expect(await registry.list(raced)).toHaveLength(1);
      const twice = 'per-project-twice';
      expect((await createOver(twice)).statusCode).toBe(201);
      const sameProject = await Promise.all([
        launchTeam(twice, { cwd: projectA }),
        launchTeam(twice, { cwd: projectA }),
      ]);
      expect(sameProject.map((response) => response.statusCode)).toEqual([200, 200]);
      expect(await registry.list(twice)).toHaveLength(1);

      // What an HTTP launch states becomes the launch settings of the team and of its copy, like a
      // launch from the app; a launch that found the copy already running records nothing.
      const settled = 'per-project-settings';
      expect((await createOver(settled)).statusCode).toBe(201);
      const metaOf = async (name: string) =>
        JSON.parse(
          await readFile(path.join(root, 'teams', name, 'team.meta.json'), 'utf8')
        ) as Record<string, unknown>;
      const first = await launchTeam(settled, { cwd: projectA, model: 'gpt-5.4', effort: 'high' });
      expect(first.statusCode).toBe(200);
      const settledCopy = (await registry.inspect(settled, projectA))?.executionTeamName ?? '';
      expect(await metaOf(settled)).toMatchObject({ model: 'gpt-5.4', effort: 'high' });
      expect(await metaOf(settledCopy)).toMatchObject({ model: 'gpt-5.4', effort: 'high' });
      const realLaunch = start.launchTeam;
      start.launchTeam = () =>
        Promise.resolve({
          runId: 'run-running',
          launchStatus: 'already_running',
          alreadyRunning: true,
        });
      try {
        const running = await launchTeam(settled, { cwd: projectA, model: 'gpt-9' });
        expect(running.statusCode).toBe(200);
      } finally {
        start.launchTeam = realLaunch;
      }
      expect(await metaOf(settled)).toMatchObject({ model: 'gpt-5.4' });
      expect(await metaOf(settledCopy)).toMatchObject({ model: 'gpt-5.4' });

      // An effort only Codex knows is checked against the provider of the team on every launch in
      // a project: the first one (its copy is a draft) and the next (the copy is configured).
      const xhigh = 'per-project-xhigh';
      expect((await createOver(xhigh)).statusCode).toBe(201);
      const firstXhigh = await launchTeam(xhigh, { cwd: projectA, effort: 'xhigh' });
      expect(firstXhigh.statusCode, firstXhigh.body).toBe(200);
      const againXhigh = await launchTeam(xhigh, { cwd: projectA, effort: 'xhigh' });
      expect(againXhigh.statusCode, againXhigh.body).toBe(200);
      expect(createTeamCalls.at(-1)).toMatchObject({ effort: 'xhigh' });
      // A provider stated by the request is still the one its effort is checked against.
      const anthropicXhigh = await launchTeam(xhigh, {
        cwd: projectA,
        providerId: 'anthropic',
        effort: 'xhigh',
      });
      expect(anthropicXhigh.statusCode).toBe(400);
    } finally {
      restoreFetch();
      await app.close();
      setAppDataBasePath(null);
      setClaudeBasePathOverride(null);
      await rm(root, { recursive: true, force: true });
    }
  });

  // The board tools of an external MCP client on a per-project team: the app picks the copy of
  // the project the caller names, never the copy of another project, and refuses to guess.
  it('works on the board of a per-project team in the project the MCP caller names', async () => {
    const root = await realpath(await mkdtemp(path.join(tmpdir(), 'TEST-per-project-board-')));
    setClaudeBasePathOverride(root);
    setAppDataBasePath(path.join(root, 'app-state'));
    const app = Fastify();
    const { services, teamDataService } = createServices(root);
    registerTeamRoutes(app, services);
    const controlUrl = 'http://per-project-board.test';
    const restoreFetch = installControlApiFetchMock(app, controlUrl);
    // Board tools take no controlUrl: the controller finds the app as an agent's controller does.
    const teamName = 'per-project-board';
    const teamsBase = path.join(root, 'teams');
    const project = (id: string) => path.join(root, `project-${id}`);
    const registry = TeamProjectContextRegistry.fromCurrentApp();
    try {
      await writeFile(
        path.join(root, 'team-control-api.json'),
        JSON.stringify({ baseUrl: controlUrl })
      );
      await teamDataService.createTeamConfig(
        {
          projectContextMode: 'per_project',
          teamName,
          cwd: root,
          providerId: 'codex',
          members: [{ name: 'builder', role: 'Engineer' }],
        },
        { claimOwnerOnCreate: true }
      );
      // A real launch in project E: its copy counts as being launched from the reservation, before
      // its provisioning run starts, until the run was ready and the copy confirmed.
      await mkdir(project('e'));
      const start = services.teamApis!.provisioningStart;
      const createCopy = start.createTeam;
      const launchedAtStart: [string, boolean][] = [];
      start.createTeam = (request, onProgress) => {
        launchedAtStart.push([request.teamName, isProjectCopyLaunching(request.teamName)]);
        return createCopy(request, onProgress);
      };
      const launchE = await app.inject({
        method: 'POST',
        url: `/api/teams/${teamName}/launch`,
        payload: { cwd: project('e') },
      });
      expect(launchE.statusCode, launchE.body).toBe(200);
      expect(launchedAtStart).toEqual([[expect.stringMatching(/^ptc-/), true]]);
      const copyE = launchedAtStart[0][0];
      await vi.waitFor(async () => {
        expect(await registry.find(teamName, project('e'))).toMatchObject({ state: 'ready' });
        expect(isProjectCopyLaunching(copyE)).toBe(false);
      });
      start.createTeam = createCopy;
      const copyIn = async (id: string) => {
        await mkdir(project(id));
        const { executionTeamName } = await registry.reserve(teamName, project(id));
        await mkdir(path.join(teamsBase, executionTeamName), { recursive: true });
        await mkdir(path.join(root, 'tasks', executionTeamName), { recursive: true });
        await writeFile(
          path.join(teamsBase, executionTeamName, 'config.json'),
          JSON.stringify({
            name: executionTeamName,
            projectPath: project(id),
            members: [
              { name: 'team-lead', role: 'team-lead', agentType: 'team-lead' },
              { name: 'builder', role: 'Engineer', agentType: 'teammate' },
            ],
          }),
          'utf8'
        );
        await claimTeamForThisProfile({
          teamsBasePath: teamsBase,
          teamName: executionTeamName,
          reason: 'create',
        });
        await registry.confirmReady(teamName, project(id), executionTeamName);
        return executionTeamName;
      };
      const copyA = await copyIn('a');
      const copyB = await copyIn('b');
      // Project C: a copy whose launch has not finished; project D: no history at all.
      await mkdir(project('c'));
      const pendingCopy = (await registry.reserve(teamName, project('c'))).executionTeamName;
      await mkdir(project('d'));
      const indexPath = path.join(teamsBase, teamName, 'project-contexts.json');
      const index = await readFile(indexPath, 'utf8');
      const call = async (tool: string, args: Record<string, unknown>) =>
        parseJsonToolResult(await getTool(tool).execute({ claudeDir: root, teamName, ...args }));
      const subjects = async (args: Record<string, unknown>) =>
        JSON.stringify(await call('task_list', args));

      await call('task_create', {
        projectPath: project('a'),
        subject: 'ONLY_IN_PROJECT_A',
        createdBy: 'user',
      });
      await call('task_create', {
        projectPath: project('b'),
        subject: 'ONLY_IN_PROJECT_B',
        createdBy: 'user',
      });
      const inA = await subjects({ projectPath: project('a') });
      const inB = await subjects({ projectPath: project('b') });
      expect(inA).toContain('ONLY_IN_PROJECT_A');
      expect(inA).not.toContain('ONLY_IN_PROJECT_B');
      expect(inB).toContain('ONLY_IN_PROJECT_B');
      expect(inB).not.toContain('ONLY_IN_PROJECT_A');
      // The exact name of a copy keeps working without a project.
      expect(await subjects({ teamName: copyA })).toContain('ONLY_IN_PROJECT_A');

      await call('message_send', {
        projectPath: project('b'),
        from: 'team-lead',
        to: 'builder',
        text: 'MESSAGE_ONLY_IN_PROJECT_B',
      });
      const inbox = (copy: string) =>
        readFile(path.join(teamsBase, copy, 'inboxes', 'builder.json'), 'utf8').catch(() => '');
      expect(await inbox(copyB)).toContain('MESSAGE_ONLY_IN_PROJECT_B');
      expect(await inbox(copyA)).not.toContain('MESSAGE_ONLY_IN_PROJECT_B');

      // A copy named with a project must be the copy of that project.
      expect(await subjects({ teamName: copyA, projectPath: project('a') })).toContain(
        'ONLY_IN_PROJECT_A'
      );
      const mismatch = call('task_list', { teamName: copyB, projectPath: project('a') });
      await expect(mismatch).rejects.toMatchObject({ code: 'PROJECT_MISMATCH', name: 'UserError' });
      await expect(mismatch).rejects.toThrow(/^\[PROJECT_MISMATCH\] /);

      // No project, a project without history, a relative path: refused, never guessed. The code
      // leads the text: an MCP client only sees the message.
      const required = getTool('task_list').execute({ claudeDir: root, teamName });
      await expect(required).rejects.toMatchObject({ code: 'PROJECT_REQUIRED' });
      await expect(required).rejects.toThrow(/^\[PROJECT_REQUIRED\] /);
      const persistedA = await registry.inspect(teamName, project('a'));
      expect(persistedA).not.toBeNull();
      await expect(required).rejects.toThrow(persistedA!.projectPath);
      await expect(
        call('task_create', { projectPath: project('d'), subject: 'NO_HISTORY', createdBy: 'user' })
      ).rejects.toMatchObject({ code: 'NO_PROJECT_HISTORY' });
      await expect(call('task_list', { projectPath: 'project-a' })).rejects.toThrow(/absolute/);

      // A pending copy: waiting helps only while a launch of it runs in the app.
      await expect(call('task_list', { projectPath: project('c') })).rejects.toMatchObject({
        code: 'PROJECT_LAUNCH_INCOMPLETE',
      });
      const pendingLaunch = trackProjectCopyLaunch(pendingCopy);
      await expect(call('task_list', { projectPath: project('c') })).rejects.toMatchObject({
        code: 'PROJECT_LAUNCH_PENDING',
      });
      pendingLaunch.end();

      // Unreadable metadata of a team without config.json reaches the app, which refuses it.
      await mkdir(path.join(teamsBase, 'broken-board'));
      await writeFile(path.join(teamsBase, 'broken-board', 'team.meta.json'), '{ not json');
      await expect(
        getTool('task_list').execute({ claudeDir: root, teamName: 'broken-board' })
      ).rejects.toThrow(/^\[TEAM_METADATA_UNREADABLE\] /);
      await writeFile(
        path.join(teamsBase, 'broken-board', 'team.meta.json'),
        JSON.stringify({
          version: 2,
          projectContextMode: 'per_project',
          cwd: root,
          createdAt: 1,
        })
      );
      await expect(
        getTool('task_list').execute({ claudeDir: root, teamName: 'broken-board' })
      ).rejects.toThrow(/^\[TEAM_METADATA_UNREADABLE\] /);

      // Resolving never creates a copy, and the team itself never gets a board.
      expect(await readFile(indexPath, 'utf8')).toBe(index);
      await expect(readFile(path.join(teamsBase, teamName, 'config.json'))).rejects.toMatchObject({
        code: 'ENOENT',
      });
    } finally {
      try {
        restoreFetch();
        await app.close();
      } finally {
        setAppDataBasePath(null);
        setClaudeBasePathOverride(null);
        TeamConfigReader.clearCacheForTests();
        await rm(root, { recursive: true, force: true });
      }
    }
  });

  it('creates, gets, launches, and lists a team through MCP and REST end to end', async () => {
    const claudeRoot = await mkdtemp(path.join(tmpdir(), 'agent-teams-control-e2e-'));
    const projectDir = await mkdtemp(path.join(tmpdir(), 'agent-teams-project-e2e-'));
    setClaudeBasePathOverride(claudeRoot);

    const app = Fastify();
    const { createTeamCalls, services } = createServices(claudeRoot);
    registerTeamRoutes(app, services);

    const controlUrl = 'http://agent-teams-control.test';
    const restoreFetch = installControlApiFetchMock(app, controlUrl);
    try {
      const created = parseJsonToolResult(
        await getTool('team_create').execute({
          claudeDir: claudeRoot,
          controlUrl,
          teamName: 'mcp-e2e-team',
          // The history mode is required over MCP; this flow is the one of a shared team.
          projectContextMode: 'shared',
          displayName: 'MCP E2E Team',
          description: 'Created by MCP integration test',
          color: '#3366ff',
          cwd: projectDir,
          prompt: 'Coordinate the test task',
          providerId: 'codex',
          providerBackendId: 'codex-native',
          model: 'gpt-5.2',
          effort: 'high',
          fastMode: 'on',
          limitContext: true,
          skipPermissions: false,
          worktree: 'feature-e2e',
          extraCliArgs: '--max-turns 5',
          members: [
            {
              name: 'builder',
              role: 'Engineer',
              workflow: 'Ship a focused patch',
              providerId: 'codex',
              providerBackendId: 'codex-native',
              model: 'gpt-5.2',
              effort: 'high',
              fastMode: 'on',
            },
          ],
        })
      ) as {
        teamName: string;
        draft: true;
        runtimeSelection: 'selected' | 'unresolved';
        runtimeSelectionVersion?: 1;
      };
      expect(created).toEqual({
        teamName: 'mcp-e2e-team',
        draft: true,
        projectContextMode: 'shared',
        runtimeSelection: 'selected',
      });

      const restDraft = await fetchJson(controlUrl, '/api/teams/mcp-e2e-team');
      expect(restDraft.status).toBe(200);
      const unavailable = await fetchJson(controlUrl, '/api/teams/mcp-e2e-team?configuration=1');
      expect(unavailable.status).toBe(501);
      expect(unavailable.body).toMatchObject({ error: expect.stringContaining('not available') });

      expect(restDraft.body).toMatchObject({
        teamName: 'mcp-e2e-team',
        pendingCreate: true,
        savedRequest: {
          teamName: 'mcp-e2e-team',
          displayName: 'MCP E2E Team',
          providerId: 'codex',
          providerBackendId: 'codex-native',
          model: 'gpt-5.2',
          effort: 'high',
          fastMode: 'on',
          limitContext: true,
          skipPermissions: false,
          members: [
            {
              name: 'builder',
              providerId: 'codex',
              providerBackendId: 'codex-native',
              model: 'gpt-5.2',
              effort: 'high',
              fastMode: 'on',
            },
          ],
        },
      });

      const mcpDraft = parseJsonToolResult(
        await getTool('team_get').execute({
          claudeDir: claudeRoot,
          controlUrl,
          teamName: 'mcp-e2e-team',
        })
      );
      expect(mcpDraft).toMatchObject({
        teamName: 'mcp-e2e-team',
        pendingCreate: true,
        savedRequest: {
          prompt: 'Coordinate the test task',
          worktree: 'feature-e2e',
          extraCliArgs: '--max-turns 5',
        },
      });

      const restListBeforeLaunch = await fetchJson(controlUrl, '/api/teams');
      expect(restListBeforeLaunch.status).toBe(200);
      expect(restListBeforeLaunch.body).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            teamName: 'mcp-e2e-team',
            displayName: 'MCP E2E Team',
            pendingCreate: true,
          }),
        ])
      );

      const launched = parseJsonToolResult(
        await getTool('team_launch').execute({
          claudeDir: claudeRoot,
          controlUrl,
          teamName: 'mcp-e2e-team',
          cwd: projectDir,
        })
      ) as { isAlive: boolean; progress: TeamProvisioningProgress; runId: string };
      expect(launched).toMatchObject({
        isAlive: true,
        runId: 'run-mcp-e2e-team',
        progress: {
          state: 'ready',
          teamName: 'mcp-e2e-team',
        },
      });
      expect(createTeamCalls).toHaveLength(1);
      expect(createTeamCalls[0]).toMatchObject({
        teamName: 'mcp-e2e-team',
        displayName: 'MCP E2E Team',
        cwd: projectDir,
        prompt: 'Coordinate the test task',
        providerId: 'codex',
        providerBackendId: 'codex-native',
        model: 'gpt-5.2',
        effort: 'high',
        fastMode: 'on',
        limitContext: true,
        skipPermissions: false,
        worktree: 'feature-e2e',
        extraCliArgs: '--max-turns 5',
        members: [
          {
            name: 'builder',
            role: 'Engineer',
            workflow: 'Ship a focused patch',
            providerId: 'codex',
            providerBackendId: 'codex-native',
            model: 'gpt-5.2',
            effort: 'high',
            fastMode: 'on',
          },
        ],
      });

      const restRuntime = await fetchJson(controlUrl, '/api/teams/mcp-e2e-team/runtime');
      expect(restRuntime.status).toBe(200);
      expect(restRuntime.body).toMatchObject({
        teamName: 'mcp-e2e-team',
        isAlive: true,
        runId: 'run-mcp-e2e-team',
      });

      const restListAfterLaunch = await fetchJson(controlUrl, '/api/teams');
      expect(restListAfterLaunch.status).toBe(200);
      const launchedListItem = (restListAfterLaunch.body as Record<string, unknown>[]).find(
        (team) => team.teamName === 'mcp-e2e-team'
      );
      expect(launchedListItem).toMatchObject({
        teamName: 'mcp-e2e-team',
        displayName: 'MCP E2E Team',
      });
      expect(launchedListItem).not.toHaveProperty('pendingCreate');

      const mcpLaunchedTeam = parseJsonToolResult(
        await getTool('team_get').execute({
          claudeDir: claudeRoot,
          controlUrl,
          teamName: 'mcp-e2e-team',
        })
      );
      expect(mcpLaunchedTeam).toMatchObject({
        teamName: 'mcp-e2e-team',
        config: {
          name: 'MCP E2E Team',
          projectPath: projectDir,
        },
        members: expect.arrayContaining([
          expect.objectContaining({
            name: 'builder',
            role: 'Engineer',
          }),
        ]),
      });
    } finally {
      restoreFetch();
      await app.close();
      setClaudeBasePathOverride(null);
      await rm(claudeRoot, { recursive: true, force: true });
      await rm(projectDir, { recursive: true, force: true });
    }
  });

  it('returns active launch status without waiting when MCP team_launch re-enters provisioning', async () => {
    const claudeRoot = await mkdtemp(path.join(tmpdir(), 'agent-teams-control-active-'));
    const projectDir = await mkdtemp(path.join(tmpdir(), 'agent-teams-project-active-'));
    const teamName = 'mcp-active-launch';
    setClaudeBasePathOverride(claudeRoot);

    const app = Fastify();
    const { services } = createServices(claudeRoot);
    let launchRequest: TeamLaunchRequest | null = null;
    services.teamApis!.provisioningStart.launchTeam = (
      request: TeamLaunchRequest
    ): Promise<TeamLaunchResponse> => {
      launchRequest = request;
      return Promise.resolve({
        runId: 'active-run-1',
        launchStatus: 'already_launching',
        alreadyLaunching: true,
      });
    };
    services.teamApis!.provisioningStatus.getProvisioningStatus = () =>
      Promise.reject(
        new Error('team_launch should not wait for provisioning status after already_launching')
      );
    registerTeamRoutes(app, services);

    const controlUrl = 'http://agent-teams-control-active.test';
    const restoreFetch = installControlApiFetchMock(app, controlUrl);
    try {
      const teamDir = path.join(claudeRoot, 'teams', teamName);
      await mkdir(teamDir, { recursive: true });
      await writeFile(
        path.join(teamDir, 'config.json'),
        JSON.stringify({
          name: teamName,
          projectPath: projectDir,
          members: [{ name: 'team-lead', agentType: 'team-lead' }],
        }),
        'utf8'
      );

      const launched = parseJsonToolResult(
        await getTool('team_launch').execute({
          claudeDir: claudeRoot,
          controlUrl,
          teamName,
          cwd: projectDir,
          effort: 'minimal',
        })
      );

      expect(launched).toMatchObject({
        teamName,
        runId: 'active-run-1',
        waitForReady: false,
        launchStatus: 'already_launching',
        alreadyLaunching: true,
      });
      expect(launchRequest).toMatchObject({
        teamName,
        cwd: projectDir,
        effort: 'low',
      });
    } finally {
      restoreFetch();
      await app.close().catch(() => undefined);
      await rm(claudeRoot, { recursive: true, force: true });
      await rm(projectDir, { recursive: true, force: true });
      setClaudeBasePathOverride(null);
    }
  });
});
