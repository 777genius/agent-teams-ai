// @vitest-environment node
import Fastify from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { hostTeamRunId, hostTeamSelectionKey } from '../../../src/features/agent-backend/contracts';
import { HostClientError, parseRosterReplacement } from '../../../src/features/agent-backend/main';
import { registerTeamRoutes } from '../../../src/main/http/teams';
import { createHostTeamHttp } from '../../../src/main/http/teams/createHostTeamHttp';
import { capturedHostTeamReadsFixture } from '../../features/agent-backend/fixtures/capturedHostTeamReadsFixture';

import type {
  BackendLaunchConfigurationView,
  BackendOperationRequest,
} from '../../../src/features/agent-backend/contracts';
import type { DesktopBackendFeature } from '../../../src/features/agent-backend/main';
import type { HttpServices } from '../../../src/main/http';
import type { HttpAgentBackendScope } from '../../../src/main/http/agentBackend';
import type { InjectOptions } from 'fastify';

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});
const identity = (commandId: string) => ({ commandId, idempotencyKey: commandId });
function expectedDiagnostic(route: string, message: string): void {
  expect(console.error).toHaveBeenCalledExactlyOnceWith(
    '[HTTP:teams]',
    `Error in ${route}:`,
    message
  );
  vi.mocked(console.error).mockClear();
}

function setup(selected = true) {
  const source = capturedHostTeamReadsFixture(),
    app = Fastify();
  const createConfiguredTeam = vi.fn<DesktopBackendFeature['createConfiguredTeam']>(async () => ({
    handleId: 'TEST-created',
  }));
  const feature = { ...source.feature, createConfiguredTeam } as unknown as DesktopBackendFeature;
  const scope: HttpAgentBackendScope = { ...source.scope, feature, selected };
  const legacy = {
    createTeamConfig: vi.fn(async () => undefined),
    listTeams: vi.fn(async () => []),
    getSavedRequest: vi.fn(async () => null),
    getTeamData: vi.fn(async () => ({ teamName: 'legacy-only' })),
    launchTeam: vi.fn(async () => ({ runId: 'legacy-run' })),
    getProvisioningStatus: vi.fn(async () => ({ runId: 'legacy-run' })),
  };
  registerTeamRoutes(app, {
    agentBackend: scope,
    teamDataApi: legacy,
    teamApis: {
      provisioningStart: { launchTeam: legacy.launchTeam },
      provisioningStatus: { getProvisioningStatus: legacy.getProvisioningStatus },
    },
  } as unknown as HttpServices);
  cleanups.push(async () => {
    await app.close();
    source.dispose();
  });
  const post = (url: string, payload: InjectOptions['payload']) =>
    app.inject({ method: 'POST', url, payload });
  return { source, app, feature, scope, legacy, post, createConfiguredTeam };
}

function launchProtocol(
  f: ReturnType<typeof setup>,
  shared = false,
  providerId: 'anthropic' | 'codex' = 'anthropic'
) {
  const logical = f.source.addTeam({
    name: 'logical',
    projectContextMode: shared ? 'shared' : 'per_project',
    savedSettings: {
      cwd: '/TEST/project',
      projectContextMode: shared ? 'shared' : 'per_project',
      providerId,
    },
  });
  const revision = logical.human.readRoster().revision;
  let child: ReturnType<typeof f.source.addTeam> | undefined;
  let unknownStart = false;
  let unknownRoster = false;
  let boardReady = false;
  const originalWire = f.source.router.request.getMockImplementation()!;
  if (shared)
    f.source.router.request.mockImplementation(async (handle, request) => {
      if (request.method === 'team.roster.replace') {
        const value = logical.human.replaceRoster({
          commandId: request.commandId,
          ...parseRosterReplacement(request.payload),
        });
        if (unknownRoster) {
          unknownRoster = false;
          throw new HostClientError('request-timeout', 'unknown');
        }
        return JSON.parse(JSON.stringify({ ok: true, value }));
      }
      if (request.method === 'team.roster.lookup') {
        const payload = request.payload;
        if (!payload || typeof payload !== 'object' || Array.isArray(payload))
          throw new Error('Invalid TEST roster lookup');
        const value = logical.human.lookupRoster(
          request.commandId,
          parseRosterReplacement(payload.expected)
        );
        return JSON.parse(JSON.stringify({ ok: true, value: value ?? null }));
      }
      return originalWire(handle, request);
    });
  const calls: BackendOperationRequest[] = [];
  const view: BackendLaunchConfigurationView = {
    launch: {
      launchId: 'TEST-launch',
      rosterRevision: 'TEST-roster',
      status: 'pending',
      startedAtMs: 1,
      observedAtMs: 2,
      ready: 0,
      expected: 1,
      retryCapability: 'same-binding-no-allocation-only',
      members: [
        {
          memberId: 'lead',
          generation: null,
          attemptId: 'TEST-attempt',
          status: 'not-started',
          nativeReady: false,
          usable: false,
          controlAvailable: false,
          noAllocation: true,
          reason: 'not-started',
        },
      ],
    },
    members: [{ memberId: 'lead', label: 'team-lead', role: 'lead', selected: null }],
  };
  const original = f.source.facade.invoke.bind(f.source.facade);
  vi.spyOn(f.source.facade, 'invoke').mockImplementation(async (value, guard) => {
    const request = f.source.facade.validate(value);
    calls.push(structuredClone(request));
    if (guard?.isCurrent() === false)
      return { ok: false, code: 'forbidden', outcome: 'not-dispatched' };
    switch (request.operation) {
      case 'team.project-context.read':
        if (shared)
          return {
            ok: true,
            value: {
              kind: 'team-project-context',
              histories: [],
              view: { mode: 'shared', state: 'ready', executionTeamName: logical.key },
            },
          };
        return {
          ok: true,
          value: {
            kind: 'team-project-context',
            ...(request.payload.board ? { boardReady } : {}),
            histories: child
              ? [
                  {
                    executionTeamName: child.key,
                    projectPath: '/TEST/project',
                    workContextId: 'TEST-work',
                  },
                ]
              : [],
            view: child
              ? {
                  mode: 'per_project',
                  state: 'ready',
                  executionTeamName: child.key,
                  projectPath: '/TEST/project',
                  workContextId: 'TEST-work',
                }
              : { mode: 'per_project', state: 'empty' },
          },
        };
      case 'team.project-context.prepare':
        child ??= f.source.addTeam({
          name: 'physical',
          projectContextMode: 'shared',
          projectContext: {
            logicalHandleId: logical.connection.handle.handleId,
            projectPath: '/TEST/project',
            workContextId: 'TEST-work',
          },
        });
        return {
          ok: true,
          value: {
            kind: 'team-project-context',
            histories: [],
            view: {
              mode: 'per_project',
              state: 'ready',
              executionTeamName: child.key,
              projectPath: '/TEST/project',
              workContextId: 'TEST-work',
            },
            prepared: {
              executionHandle: child.connection.handle,
              rosterCommandId: 'TEST-original-roster',
              sourceRevision: revision,
            },
          },
        };
      case 'team.launch.capture':
        return { ok: true, value: structuredClone(view) };
      case 'team.launch.start':
        if (unknownStart) {
          unknownStart = false;
          throw new Error('TEST lost ACK');
        }
        return {
          ok: true,
          value: {
            ...structuredClone(view.launch),
            // Like the Host, admit the captured launch roster, not the saved Team revision.
            admission: {
              commandId: request.commandId,
              sourceRosterRevision: view.launch.rosterRevision,
            },
          },
        };
      case 'team.launch.configuration.read':
        return { ok: true, value: structuredClone(view) };
      default:
        return original(request, guard);
    }
  });
  return {
    logical,
    revision,
    view,
    calls,
    child: () => child!,
    unknown: () => {
      unknownStart = true;
    },
    unknownRoster: () => {
      unknownRoster = true;
    },
    qualifyBoard: () => {
      boardReady = true;
    },
  };
}

describe('published Team HTTP routes on the captured Host', () => {
  it('preserves unknown Create outcome and original command after the original owner committed', async () => {
    const f = setup();
    let created: ReturnType<typeof f.source.addTeam> | undefined;
    f.createConfiguredTeam.mockImplementationOnce(async () => {
      created = f.source.addTeam({ name: 'TEST-committed-create' });
      f.source.revokeContext();
      return created.connection.handle;
    });
    const result = await f.post('/api/teams', {
      teamName: 'test-create',
      projectContextMode: 'shared',
      members: [],
      command: identity('TEST-create-unknown'),
    });
    expect(result.statusCode).toBe(503);
    expect(result.json()).toMatchObject({ outcome: 'unknown', commandId: 'TEST-create-unknown' });
    expect(created!.human.readRoster().members.length).toBeGreaterThan(0);
    expect(f.createConfiguredTeam).toHaveBeenCalledOnce();
    expect(f.legacy.createTeamConfig).not.toHaveBeenCalled();
  });

  it.each(['team.project-context.prepare', 'team.launch.start'] as const)(
    'preserves unknown and the original Launch intent after %s committed before context loss',
    async (operation) => {
      const f = setup(),
        protocol = launchProtocol(f);
      const original = vi.mocked(f.source.facade.invoke).getMockImplementation()!;
      vi.mocked(f.source.facade.invoke).mockImplementation(async (request, guard) => {
        const result = await original(request, guard);
        if (f.source.facade.validate(request).operation === operation) f.source.revokeContext();
        return result;
      });
      const result = await f.post(`/api/teams/${encodeURIComponent(protocol.logical.key)}/launch`, {
        cwd: '/TEST/project',
        savedSettingsFingerprint: protocol.revision,
        command: identity('TEST-late-context'),
      });
      expect(result.statusCode).toBe(503);
      expect(result.json()).toMatchObject({ outcome: 'unknown' });
      expect(result.json().commandId).toMatch(/^TEST-late-context(?::project)?$/);
      expect(protocol.child().human.readRoster().members.length).toBeGreaterThan(0);
      expect(protocol.calls.filter((call) => call.operation === operation)).toHaveLength(1);
      expect(f.legacy.launchTeam).not.toHaveBeenCalled();
    }
  );

  it('defers only captured project inherited effort to the original Host source without selecting a new provider', async () => {
    const f = setup(),
      protocol = launchProtocol(f, false, 'codex');
    const result = await f.post(`/api/teams/${encodeURIComponent(protocol.logical.key)}/launch`, {
      cwd: '/TEST/project',
      command: identity('TEST-project-effort'),
      savedSettingsFingerprint: protocol.revision,
      effort: 'xhigh',
    });
    expect(result.statusCode).toBe(200);
    const prepare = protocol.calls.find(
      (call) => call.operation === 'team.project-context.prepare'
    )!;
    expect(prepare.payload).toMatchObject({
      expectedRevision: protocol.revision,
      launchSettings: { effort: 'xhigh' },
    });
    expect((prepare.payload as { launchSettings: object }).launchSettings).not.toHaveProperty(
      'providerId'
    );
  });
  it('keeps a materialized project board incomplete until the original Host supplies its aggregate proof', async () => {
    const f = setup(),
      protocol = launchProtocol(f);
    expect(
      (
        await f.post(`/api/teams/${encodeURIComponent(protocol.logical.key)}/launch`, {
          cwd: '/TEST/project',
          savedSettingsFingerprint: protocol.revision,
          command: identity('TEST-board-launch'),
        })
      ).statusCode
    ).toBe(200);
    const url = `/api/teams/${encodeURIComponent(protocol.logical.key)}/board-target?projectPath=${encodeURIComponent('/TEST/project')}`;
    const incomplete = await f.app.inject(url);
    expect(incomplete.statusCode).toBe(409);
    expect(incomplete.json().code).toBe('PROJECT_LAUNCH_INCOMPLETE');
    const writes = protocol.calls.filter((call) => !call.operation.endsWith('.read')).length;
    protocol.qualifyBoard();
    expect((await f.app.inject(url)).json()).toEqual({
      teamName: protocol.child().key,
      logicalTeamName: protocol.logical.key,
      projectPath: '/TEST/project',
    });
    expect(protocol.calls.at(-1)).toMatchObject({
      operation: 'team.project-context.read',
      payload: { board: true },
    });
    expect(protocol.calls.filter((call) => !call.operation.endsWith('.read'))).toHaveLength(writes);
  });

  it('validates a shared effort override against the original caller roster provider', async () => {
    const f = setup(),
      protocol = launchProtocol(f, true, 'codex');
    const detail = (
      await f.app.inject(`/api/teams/${encodeURIComponent(protocol.logical.key)}?configuration=1`)
    ).json();
    const result = await f.post(`/api/teams/${encodeURIComponent(protocol.logical.key)}/launch`, {
      cwd: '/TEST/project',
      command: identity('TEST-codex-effort'),
      roster: detail.roster,
      effort: 'xhigh',
    });
    expect(result.statusCode).toBe(200);
    expect(protocol.logical.human.readRoster().savedSettings).toMatchObject({
      providerId: 'codex',
      effort: 'xhigh',
    });
  });
  it('creates through the original owner with the client intent and returns its exact opaque key', async () => {
    const f = setup();
    const payload = {
      teamName: 'test-created',
      projectContextMode: 'per_project',
      providerId: 'anthropic',
      members: [],
      command: identity('TEST-create'),
    };
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await f.post('/api/teams', payload);
      expect(response.statusCode).toBe(201);
      expect(response.json()).toMatchObject({
        teamName: hostTeamSelectionKey('TEST-created'),
        draft: true,
        projectContextMode: 'per_project',
      });
    }
    expect(f.createConfiguredTeam.mock.calls.map((call) => call[1])).toEqual([
      'TEST-create',
      'TEST-create',
    ]);
    expect(f.createConfiguredTeam.mock.calls[0][2]).toEqual(
      f.createConfiguredTeam.mock.calls[1][2]
    );
    expect(f.createConfiguredTeam.mock.calls[0][0]).toBe('TEST-original-context');
    expect(f.legacy.createTeamConfig).not.toHaveBeenCalled();
  });

  it.each([
    undefined,
    { commandId: 'a', idempotencyKey: 'b' },
    { commandId: 'a', idempotencyKey: 'a', owner: 'other' },
  ])('refuses invalid Host Create identity %j before any write', async (command) => {
    const f = setup();
    const response = await f.post('/api/teams', {
      teamName: 'test-created',
      projectContextMode: 'shared',
      members: [],
      command,
    });
    expect(response.statusCode).toBe(400);
    expect(f.createConfiguredTeam).not.toHaveBeenCalled();
    expect(f.legacy.createTeamConfig).not.toHaveBeenCalled();
  });

  it('keeps the existing missing history-mode refusal and explicit legacy composition', async () => {
    const f = setup();
    const rejected = await f.post('/api/teams', {
      teamName: 'test-created',
      members: [],
      command: identity('TEST-create'),
    });
    expect(rejected.statusCode).toBe(400);
    expect(rejected.json().code).toBe('PROJECT_CONTEXT_MODE_REQUIRED');
    const old = setup(false);
    expect(
      (
        await old.post('/api/teams', {
          teamName: 'legacy-created',
          projectContextMode: 'shared',
          members: [],
        })
      ).statusCode
    ).toBe(201);
    expect(old.legacy.createTeamConfig).toHaveBeenCalledOnce();
    expect(old.createConfiguredTeam).not.toHaveBeenCalled();
  });

  it('GET captures real owner configuration without a write and does not treat display labels as identity', async () => {
    const f = setup(),
      team = f.source.addTeam({ name: 'canonical' });
    f.source.snapshot().bindings[0].label = 'unrelated-label';
    const response = await f.app.inject(
      `/api/teams/${encodeURIComponent(team.key)}?configuration=1`
    );
    expect(response.statusCode).toBe(200);
    expect(response.json().savedRequest).toMatchObject({
      teamName: team.key,
      savedSettingsFingerprint: team.human.readRoster().revision,
      prompt: 'TEST saved prompt',
    });
    expect((await f.app.inject('/api/teams/canonical')).json().teamName).toBe(team.key);
    expect((await f.app.inject('/api/teams/unrelated-label')).json().teamName).toBe('legacy-only');
    expect(
      f.source.router.request.mock.calls.every(([, request]) =>
        ['team.snapshot', 'team.roster.read', 'team.lifecycle.read'].includes(request.method)
      )
    ).toBe(true);
    expect(f.createConfiguredTeam).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    'GET retains the captured project mode in its HTTP projection (shared=%s)',
    async (shared) => {
      const f = setup(),
        protocol = launchProtocol(f, shared),
        original = protocol.logical.human.readRoster();
      const response = await f.app.inject(
        `/api/teams/${encodeURIComponent(protocol.logical.key)}?configuration=1`
      );
      expect(response.statusCode).toBe(200);
      const projectContextMode = shared ? 'shared' : 'per_project';
      expect(response.json()).toMatchObject({
        config: { projectContextMode, projectPath: '/TEST/project' },
        savedRequest: { projectContextMode, savedSettingsFingerprint: original.revision },
        roster: { savedSettings: { projectContextMode } },
      });
      expect(protocol.logical.human.readRoster()).toEqual(original);
      expect(
        protocol.calls.every((call) =>
          ['team.snapshot', 'team.roster.read', 'team.lifecycle.read'].includes(call.operation)
        )
      ).toBe(true);
      expect(f.createConfiguredTeam).not.toHaveBeenCalled();
      expect(f.legacy.getTeamData).not.toHaveBeenCalled();
    }
  );

  it('keeps a revoked or unavailable Host closed instead of reading or writing a legacy target', async () => {
    const f = setup(),
      team = f.source.addTeam();
    f.source.revokeContext();
    expect((await f.app.inject(`/api/teams/${encodeURIComponent(team.key)}`)).statusCode).not.toBe(
      200
    );
    expect(
      (
        await f.post('/api/teams', {
          teamName: 'test-created',
          projectContextMode: 'shared',
          members: [],
          command: identity('TEST-create'),
        })
      ).statusCode
    ).not.toBe(201);
    expect(f.legacy.getTeamData).not.toHaveBeenCalled();
    expect(f.legacy.createTeamConfig).not.toHaveBeenCalled();
    expect(f.createConfiguredTeam).not.toHaveBeenCalled();
    const unavailable = setup();
    unavailable.source.setSnapshot({ state: 'unconfigured', bindings: [] });
    expect((await unavailable.app.inject('/api/teams/legacy-only')).statusCode).toBe(503);
    expect(unavailable.legacy.getTeamData).not.toHaveBeenCalled();
    expectedDiagnostic('GET /api/teams/legacy-only', 'The original Host catalog is incomplete.');
  });

  it('refuses owner drift during an awaited product read', async () => {
    const f = setup(),
      team = f.source.addTeam();
    f.source.afterRead(() => {
      f.source.snapshot().bindings[0].ownerResourceRef = 'TEST-replacement';
    });
    const response = await f.app.inject(`/api/teams/${encodeURIComponent(team.key)}`);
    expect(response.statusCode).not.toBe(200);
    expect(f.legacy.getTeamData).not.toHaveBeenCalled();
    expectedDiagnostic(`GET /api/teams/${team.key}`, 'Host source context changed');
  });

  it('folds only authenticated same-owner physical histories in the HTTP list', async () => {
    const f = setup(),
      parent = f.source.addTeam({ name: 'logical', projectContextMode: 'per_project' });
    const child = f.source.addTeam({
      name: 'child',
      projectContextMode: 'shared',
      projectContext: {
        logicalHandleId: parent.connection.handle.handleId,
        projectPath: '/TEST/project',
        workContextId: 'TEST-work',
      },
    });
    const response = await f.app.inject('/api/teams');
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject([
      {
        teamName: parent.key,
        projectHistoryContexts: [{ executionTeamName: child.key, projectPath: '/TEST/project' }],
      },
    ]);
    expect(response.json()).toHaveLength(1);
  });

  it('uses the same original project fingerprint and receipt through an explicit lost-ACK retry', async () => {
    const f = setup(),
      protocol = launchProtocol(f);
    const body = {
      cwd: '/TEST/project',
      savedSettingsFingerprint: protocol.revision,
      command: identity('TEST-launch'),
      prompt: 'TEST prompt',
    };
    const url = `/api/teams/${encodeURIComponent(protocol.logical.key)}/launch`;
    protocol.unknown();
    const uncertain = await f.post(url, body);
    expect(uncertain.statusCode).toBe(503);
    expect(uncertain.json()).toMatchObject({ outcome: 'unknown', commandId: 'TEST-launch' });
    const result = await f.post(url, body);
    expect(result.statusCode).toBe(200);
    expect(result.json().runId).toBe(
      hostTeamRunId(protocol.child().connection.handle.handleId, 'TEST-launch', 'TEST-roster')
    );
    const prepares = protocol.calls.filter(
      (call) => call.operation === 'team.project-context.prepare'
    );
    expect(prepares).toHaveLength(2);
    expect(prepares[0]).toEqual(prepares[1]);
    expect(prepares[0]).toMatchObject({
      commandId: 'TEST-launch:project',
      payload: { expectedRevision: protocol.revision },
    });
    expect(
      protocol.calls
        .filter((call) => call.operation === 'team.launch.capture')
        .map((call) => call.payload)
    ).toEqual([
      { rosterCommandId: 'TEST-original-roster' },
      { rosterCommandId: 'TEST-original-roster' },
    ]);
    expect(
      protocol.calls.some(
        (call) => call.operation === 'team.roster.read' || call.operation === 'team.roster.replace'
      )
    ).toBe(false);
    expect(f.legacy.launchTeam).not.toHaveBeenCalled();
  });

  it('refuses an absent original launch source, malformed reserved key and physical-copy launch', async () => {
    const f = setup(),
      protocol = launchProtocol(f),
      url = `/api/teams/${encodeURIComponent(protocol.logical.key)}/launch`;
    const incomplete = await f.post(url, {
      cwd: '/TEST/project',
      command: identity('TEST-launch'),
    });
    expect(incomplete.statusCode).toBe(409);
    expect(incomplete.json().code).toBe('launch-source-required');
    expect(protocol.calls.some((call) => call.operation === 'team.project-context.prepare')).toBe(
      false
    );
    expect(
      (
        await f.post('/api/teams/host-team%3A/launch', {
          cwd: '/TEST/project',
          command: identity('TEST-launch'),
        })
      ).statusCode
    ).toBe(400);
    await f.post(url, {
      cwd: '/TEST/project',
      command: identity('TEST-launch'),
      savedSettingsFingerprint: protocol.revision,
    });
    const copy = await f.post(`/api/teams/${encodeURIComponent(protocol.child().key)}/launch`, {
      cwd: '/TEST/project',
      command: identity('TEST-copy'),
    });
    expect(copy.statusCode).toBe(409);
    expect(copy.json().code).toBe('PROJECT_COPY_NOT_LAUNCHABLE');
    expect(f.legacy.launchTeam).not.toHaveBeenCalled();
  });

  it('projects status onto its original logical family while retaining exact physical run and revision', async () => {
    const f = setup(),
      protocol = launchProtocol(f);
    const result = await f.post(`/api/teams/${encodeURIComponent(protocol.logical.key)}/launch`, {
      cwd: '/TEST/project',
      command: identity('TEST-launch'),
      savedSettingsFingerprint: protocol.revision,
    });
    const runId = result.json().runId;
    const progress = await f.app.inject(`/api/teams/provisioning/${encodeURIComponent(runId)}`);
    expect(progress.statusCode).toBe(200);
    expect(progress.json()).toMatchObject({
      runId,
      teamName: protocol.logical.key,
      state: 'assembling',
    });
    const wrong = hostTeamRunId(
      protocol.child().connection.handle.handleId,
      'TEST-launch',
      'different-revision'
    );
    expect(
      (await f.app.inject(`/api/teams/provisioning/${encodeURIComponent(wrong)}`)).statusCode
    ).toBe(404);
    expect(f.legacy.getProvisioningStatus).not.toHaveBeenCalled();
  });

  it('first shared launch consumes the exact GET roster and resolves its lost ACK by original payload', async () => {
    const f = setup(),
      protocol = launchProtocol(f, true);
    const detail = (
      await f.app.inject(`/api/teams/${encodeURIComponent(protocol.logical.key)}?configuration=1`)
    ).json();
    expect(detail.roster).toMatchObject({
      expectedRevision: protocol.revision,
      savedSettings: { projectContextMode: 'shared' },
      members: [{ name: 'alice' }],
    });
    const body = {
      cwd: '/TEST/project',
      command: identity('TEST-shared-launch'),
      roster: detail.roster,
      model: 'TEST-selected-model',
    };
    protocol.unknownRoster();
    protocol.calls.length = 0;
    const response = await f.post(
      `/api/teams/${encodeURIComponent(protocol.logical.key)}/launch`,
      body
    );
    expect(response.statusCode).toBe(200);
    const replacement = protocol.calls.find((call) => call.operation === 'team.roster.replace')!;
    expect(replacement).toMatchObject({
      commandId: 'TEST-shared-launch:roster',
      payload: {
        expectedRevision: protocol.revision,
        savedSettings: { model: 'TEST-selected-model' },
      },
    });
    expect(protocol.calls.find((call) => call.operation === 'team.roster.lookup')).toMatchObject({
      commandId: 'TEST-shared-launch:roster',
      payload: { expected: replacement.payload },
    });
    expect(protocol.calls.find((call) => call.operation === 'team.launch.capture')).toMatchObject({
      payload: { rosterCommandId: 'TEST-shared-launch:roster' },
    });
    expect(
      protocol.calls.some(
        (call) =>
          call.operation === 'team.roster.read' || call.operation === 'team.project-context.prepare'
      )
    ).toBe(false);
    expect(protocol.logical.human.readRoster().savedSettings?.model).toBe('TEST-selected-model');
    expect(f.legacy.launchTeam).not.toHaveBeenCalled();
  });

  it('shared explicit retry reuses the same source and refuses a changed payload at the original owner', async () => {
    const f = setup(),
      protocol = launchProtocol(f, true);
    const detail = (
      await f.app.inject(`/api/teams/${encodeURIComponent(protocol.logical.key)}?configuration=1`)
    ).json();
    const body = {
      cwd: '/TEST/project',
      command: identity('TEST-shared-replay'),
      roster: detail.roster,
    };
    const url = `/api/teams/${encodeURIComponent(protocol.logical.key)}/launch`;
    protocol.unknown();
    const uncertain = await f.post(url, body);
    expect(uncertain.statusCode).toBe(503);
    expect(uncertain.json()).toMatchObject({ outcome: 'unknown', commandId: 'TEST-shared-replay' });
    expect((await f.post(url, body)).statusCode).toBe(200);
    const replacements = protocol.calls.filter((call) => call.operation === 'team.roster.replace');
    expect(replacements).toHaveLength(2);
    expect(replacements[0]).toEqual(replacements[1]);
    const starts = protocol.calls.filter((call) => call.operation === 'team.launch.start').length;
    const changed = await f.post(url, { ...body, model: 'TEST-another-model' });
    expect(changed.statusCode).not.toBe(200);
    expect(protocol.calls.filter((call) => call.operation === 'team.launch.start')).toHaveLength(
      starts
    );
    expect(protocol.logical.human.readRoster().savedSettings?.model).toBeUndefined();
  });

  it('refuses missing, mismatched, foreign-mode or conflicting shared source before roster mutation', async () => {
    const f = setup(),
      protocol = launchProtocol(f, true);
    const detail = (
      await f.app.inject(`/api/teams/${encodeURIComponent(protocol.logical.key)}?configuration=1`)
    ).json();
    const url = `/api/teams/${encodeURIComponent(protocol.logical.key)}/launch`;
    for (const extra of [
      {},
      { roster: { ...detail.roster, owner: 'other' } },
      { roster: detail.roster, savedSettingsFingerprint: 'a'.repeat(64) },
      {
        roster: {
          ...detail.roster,
          savedSettings: { ...detail.roster.savedSettings, projectContextMode: 'per_project' },
        },
      },
      { roster: detail.roster, savedRosterCommandId: 'another-receipt' },
    ]) {
      expect(
        (await f.post(url, { cwd: '/TEST/project', command: identity('TEST-no-write'), ...extra }))
          .statusCode
      ).toBe(400);
    }
    expect(
      protocol.calls.some(
        (call) => call.operation === 'team.roster.replace' || call.operation === 'team.launch.start'
      )
    ).toBe(false);
  });

  it('refuses a context revoked while the original shared roster ACK is returning', async () => {
    const f = setup(),
      protocol = launchProtocol(f, true);
    const detail = (
      await f.app.inject(`/api/teams/${encodeURIComponent(protocol.logical.key)}?configuration=1`)
    ).json();
    const original = f.source.router.request.getMockImplementation()!;
    f.source.router.request.mockImplementation(async (handle, request) => {
      const result = await original(handle, request);
      if (request.method === 'team.roster.replace') f.source.revokeContext();
      return result;
    });
    const result = await f.post(`/api/teams/${encodeURIComponent(protocol.logical.key)}/launch`, {
      cwd: '/TEST/project',
      command: identity('TEST-revoked'),
      roster: detail.roster,
    });
    expect(result.statusCode).not.toBe(200);
    expect(protocol.calls.some((call) => call.operation === 'team.launch.start')).toBe(false);
  });

  it.each([
    ['rejected', 400],
    ['unknown', 503],
  ] as const)('maps invalid project %s without dispatching a launch', async (outcome, status) => {
    const f = setup(),
      protocol = launchProtocol(f);
    const original = vi.mocked(f.source.facade.invoke).getMockImplementation()!;
    vi.mocked(f.source.facade.invoke).mockImplementation(async (value, guard) => {
      const request = f.source.facade.validate(value);
      if (request.operation === 'team.project-context.read')
        return { ok: false, code: 'invalid', outcome };
      return original(value, guard);
    });
    const result = await f.post(`/api/teams/${encodeURIComponent(protocol.logical.key)}/launch`, {
      cwd: '/TEST/missing-project',
      command: identity('TEST-invalid-project'),
      savedSettingsFingerprint: protocol.revision,
    });
    expect(result.statusCode).toBe(status);
    expect(result.json()).toMatchObject({ code: 'invalid', outcome });
    expect(protocol.calls.some((call) => call.operation === 'team.launch.start')).toBe(false);
    expect(f.legacy.launchTeam).not.toHaveBeenCalled();
  });

  it('invalidates the captured HTTP adapter on server closure', async () => {
    const source = capturedHostTeamReadsFixture(),
      app = Fastify();
    const adapter = createHostTeamHttp(app, {
      ...source.scope,
      selected: true,
      feature: source.feature as DesktopBackendFeature,
    })!;
    await app.ready();
    await app.close();
    await expect(adapter.list([])).rejects.toThrow('context changed');
    source.dispose();
  });
});
