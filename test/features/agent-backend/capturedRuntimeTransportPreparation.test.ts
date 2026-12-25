// @vitest-environment node
import { resolve } from 'node:path';

import { DEFAULT_HOST_LIMITS } from '@agent-teams/legacy-agent-host/contracts';
import { expect, it, vi } from 'vitest';

import { ownerKey } from '../../../src/features/agent-backend/main/application/backendBinding';
import { BackendOwnerRouter } from '../../../src/features/agent-backend/main/application/BackendOwnerRouter';
import { createDesktopScheduledRunCapture } from '../../../src/features/agent-backend/main/composition/createDesktopScheduledRunCapture';
import { prepareCapturedRuntimeTransport } from '../../../src/features/agent-backend/main/composition/prepareCapturedRuntimeTransport';
import { CapturedHostClient } from '../../../src/features/agent-backend/main/infrastructure/CapturedHostClient';
import { requestWithLocalModelReadiness } from '../../../src/features/agent-backend/main/infrastructure/CapturedLocalModelReadiness';

import type { BoundBackendCommand } from '../../../src/features/agent-backend/main/application/BackendOwnerRouter';
import type { DesktopBackendCompositionContext } from '../../../src/features/agent-backend/main/composition/DesktopBackendCompositionContext';
import type { JsonValue } from '@agent-teams/legacy-agent-host/contracts';

/** Routing controls only: no native allocation or readiness is simulated as an acceptance result. */
function fixture(withManagement = false) {
  const project = resolve('TEST-transport-project-not-opened');
  const owner = { ownerId: 'TEST-transport-owner', revision: 'TEST-original' };
  const client = new CapturedHostClient({ nodeExecutable: resolve('TEST-node-not-started'), nodeVersion: 'v24.21.0',
    nodeSha256: 'a'.repeat(64), hostEntry: resolve('TEST-host-not-started.mjs'), hostEntrySha256: 'b'.repeat(64),
    profileId: 'TEST-host-profile', expectedBuildId: 'TEST-build', cwd: project, env: { HOME: project },
    startupTimeoutMs: 1000, requestTimeoutMs: 1000, writeTimeoutMs: 1000, shutdownTimeoutMs: 1000 });
  const definition = { handleId: 'TEST-handle', owner, contextId: 'TEST-context', label: 'TEST-team',
    scope: { projectId: 'TEST-project', workspaceId: 'TEST-workspace', teamId: 'TEST-team',
      runId: 'TEST-original-run', memberId: 'TEST-human', generation: '1' }, members: [] };
  const router = new BackendOwnerRouter({ read: async () => null, create: async () => true });
  vi.spyOn(router, 'startOwner').mockResolvedValue({ protocolVersion: 1, buildId: 'TEST-build',
    hostIncarnation: 'TEST-incarnation', capabilities: [], limits: DEFAULT_HOST_LIMITS });
  const capture = vi.fn(() => ({ material: { version: 1 as const, platform: 'linux' as const, environment: {} }, assertCurrent() {} }));
  const management = withManagement ? (['claude', 'codex'] as const).map(runtimeId => ({
    owner, contextId: 'TEST-context', projectPath: project, runtimeId,
    profileId: 'TEST-' + runtimeId, configRevision: 'TEST-base',
  })) : [];
  const context: DesktopBackendCompositionContext = {
    sealed: false, state: 'ready', router, retainedDescriptor: undefined,
    descriptor: { schemaVersion: 1, defaultOwner: owner,
      owners: [{ ...owner, storageRoot: project, profile: client.profile }], handles: [definition], management },
    clients: new Map([[ownerKey(owner), { ...owner, storageRoot: project, client }]]),
    options: { descriptor: null, bindingDirectory: resolve('TEST-bindings-not-opened'), captureRuntimeTransport: capture },
    hostClientOptions: () => ({}), initialize: async () => {}, definitions: () => [definition], authorizeHandle: () => true,
  };
  const request = vi.spyOn(router, 'request').mockImplementation(async (): Promise<JsonValue> => { throw new Error('TEST unexpected request'); });
  const command: BoundBackendCommand = { commandId: 'TEST-open', method: 'runtime.open',
    payload: { memberId: 'TEST-member', expectedGeneration: 'TEST-original-generation' },
    guard: { isCurrent: () => true }, requestBudget: { remainingMs: () => 719 } };
  const view = { launchId: 'TEST-original-run', rosterRevision: 'TEST-roster', rows: [{ memberId: 'TEST-member',
    generation: 'TEST-original-generation', provider: 'codex', source: null, sourceProjectPath: project }] };
  const scheduled = { runId: 'TEST-scheduled-run', scheduleId: 'TEST-schedule', expectedRosterRevision: 'c'.repeat(64),
    config: { cwd: project, providerId: 'codex' as const, prompt: 'TEST original scheduled task' } };
  return { context, router, definition, handle: { handleId: definition.handleId }, command, view, project, capture, request, scheduled };
}

it.each(['open', 'restore'] as const)('cold %s preserves its exact original selector and budget without materializing owned absence', async operation => {
  const f = fixture();
  f.request.mockResolvedValue({ ok: true, value: null, runtimeSourceOriginals: f.view });
  const command = { ...f.command, method: 'runtime.' + operation, payload: {
    memberId: 'TEST-member', expectedGeneration: 'TEST-original-generation',
    ...(operation === 'restore' ? { reference: 'cp1-' + 'd'.repeat(64), resumeId: 'TEST-original-resume' } : {}) } };
  const result = await prepareCapturedRuntimeTransport(f.context, f.router, f.handle, command, f.definition);
  expect(f.request).toHaveBeenCalledTimes(2);
  for (const [, request] of f.request.mock.calls) {
    expect(request.method).toBe('runtime.read');
    expect(request.requestBudget).toBe(command.requestBudget);
    expect(request.runtimeSourceOriginals).toEqual({ kind: 'member', operation, ...command.payload });
  }
  expect(result.payload).toBe(command.payload);
  expect(result.runtimeSourceOriginals).toBeUndefined();
  expect(f.capture).not.toHaveBeenCalled();
});

it.each(['missing-original', 'changed-original', 'extra-authority'] as const)('cold preparation refuses %s before a native request', async mode => {
  const f = fixture(); let reads = 0;
  f.request.mockImplementation(async (): Promise<JsonValue> => {
    reads++;
    if (mode === 'missing-original') return { ok: true, value: null };
    if (mode === 'extra-authority') return { ok: true, value: null, runtimeSourceOriginals: f.view, localModelReadinessCapture: {} };
    const view = structuredClone(f.view);
    if (reads === 2) view.rows[0]!.generation = 'TEST-replacement';
    return { ok: true, value: null, runtimeSourceOriginals: view };
  });
  await expect(prepareCapturedRuntimeTransport(f.context, f.router, f.handle, f.command, f.definition)).rejects.toThrow();
  expect(f.request.mock.calls.every(row => row[1].method === 'runtime.read')).toBe(true);
});

it('terminal scheduled replay forwards its existing run without recapturing transport', async () => {
  const f = fixture();
  const snapshot = { runId: f.scheduled.runId, phase: 'completed', cleanup: 'confirmed' };
  f.request.mockImplementation(async (_handle, command): Promise<JsonValue> => command.runtimeTransportOriginal
    ? { ok: true, value: null, runtimeTransportOriginal: { kind: 'terminal', provider: 'codex', projectPath: f.project } }
    : { ok: true, value: snapshot });
  const runs = await createDesktopScheduledRunCapture(f.context)('TEST-context', f.handle, f.scheduled.scheduleId, { isCurrent: () => true });
  expect(await runs.start(f.scheduled)).toEqual(snapshot);
  expect(f.capture).not.toHaveBeenCalled();
  expect(f.request.mock.calls.map(row => row[1].method)).toEqual(['schedule.run.read', 'schedule.run.start']);
  expect(f.request.mock.calls[1]![1].requestBudget).toBe(f.request.mock.calls[0]![1].requestBudget);
  expect(f.request.mock.calls[1]![1].runtimeTransportOriginal).toBeUndefined();
});

it.each(['changed-fresh', 'missing-retained'] as const)('scheduled %s original cannot reach native start', async mode => {
  const f = fixture(); let reads = 0;
  f.request.mockImplementation(async (_handle, command): Promise<JsonValue> => {
    if (!command.runtimeTransportOriginal) return { ok: true, value: null };
    reads++;
    return { ok: true, value: null, runtimeTransportOriginal: mode === 'missing-retained'
      ? { kind: 'retained', provider: 'codex', projectPath: f.project, memberId: 'TEST-lead', source: { sourceId: 'a'.repeat(64), revision: 'b'.repeat(64) } }
      : { kind: 'fresh', provider: 'codex', projectPath: f.project, memberId: reads === 1 ? 'TEST-lead' : 'TEST-other' } };
  });
  const runs = await createDesktopScheduledRunCapture(f.context)('TEST-context', f.handle, f.scheduled.scheduleId, { isCurrent: () => true });
  await expect(runs.start(f.scheduled)).rejects.toMatchObject({ code: 'hold' });
  expect(f.request.mock.calls.some(row => row[1].method === 'schedule.run.start')).toBe(false);
});


it('an auth-only scheduled replay still reads its original metadata while terminal and cancel remain preparation-free', async () => {
  const f = fixture();
  delete f.context.options.captureRuntimeTransport;
  const connection = vi.fn(async () => undefined);
  f.context.options.captureClaudeConnection = connection;
  f.request.mockImplementation(async (_handle, command): Promise<JsonValue> => {
    if (command.runtimeTransportOriginal) return { ok: true, value: null, runtimeTransportOriginal: {
      kind: 'terminal', provider: 'claude', projectPath: f.project } };
    return { ok: true, value: { runId: f.scheduled.runId, phase: 'completed', cleanup: 'confirmed' } };
  });
  const runs = await createDesktopScheduledRunCapture(f.context)('TEST-context', f.handle, f.scheduled.scheduleId, { isCurrent: () => true });
  await runs.start(f.scheduled);
  await runs.cancel(f.scheduled.runId);
  expect(f.request.mock.calls.map(row => row[1].method)).toEqual(['schedule.run.read', 'schedule.run.start', 'schedule.run.cancel']);
  expect(connection).not.toHaveBeenCalled();
  expect(f.capture).not.toHaveBeenCalled();
});


it('a changed-provider draft refreshes only its new Codex source and retains the old metadata closing check', async () => {
  const f = fixture(true), owner = f.definition.owner;
  vi.mocked(f.router.startOwner).mockResolvedValue({ protocolVersion: 1, buildId: 'TEST-build',
    hostIncarnation: 'TEST-incarnation', capabilities: ['runtime.sources'], limits: DEFAULT_HOST_LIMITS });
  const client = f.context.clients.get(ownerKey(owner))!.client;
  const nativeSource = vi.spyOn(client, 'request').mockImplementation(async (method, params): Promise<JsonValue> => {
    if (!params || typeof params !== 'object' || Array.isArray(params) || !params.grant ||
        typeof params.grant !== 'object' || Array.isArray(params.grant) || typeof params.grant.targetId !== 'string')
      throw new Error('TEST missing actual descriptor grant');
    if (params.grant.runtimeId !== 'codex') throw new Error('TEST unrelated old Claude source touched');
    if (method === 'runtime.source.current') return { ok: true, value: { sourceId: params.grant.targetId,
      revision: 'd'.repeat(64), profileId: 'TEST-codex', configRevision: 'TEST-base', sourceKind: 'captured' } };
    if (method === 'runtime.source.captureTransport' || method === 'runtime.source.recover') return { ok: true, value: null };
    throw new Error('TEST unexpected source operation: ' + method);
  });
  const roster: { revision: string; members: JsonValue[]; removedMembers: JsonValue[]; savedSettings: JsonValue } = { revision: 'c'.repeat(64), members: [
    { memberId: 'TEST-lead', name: 'captain', role: 'lead', settings: {} },
    { memberId: 'TEST-member', name: 'worker', role: 'member', settings: { providerId: 'anthropic' } },
  ], removedMembers: [], savedSettings: { cwd: f.project, providerId: 'anthropic' } };
  const original = { ...f.view, rosterRevision: roster.revision, rows: [{ ...f.view.rows[0]!, provider: 'claude',
    source: { sourceId: 'a'.repeat(64), revision: 'b'.repeat(64) } }] };
  f.request.mockImplementation(async (_handle, command): Promise<JsonValue> => {
    if (command.method === 'team.roster.read') return { ok: true, value: roster };
    if (command.runtimeSourceOriginals) return { ok: true, value: null, runtimeSourceOriginals: original };
    throw new Error('TEST native dispatch must remain outside this preparation control');
  });
  const command = { ...f.command, method: 'team.launch.probe.start', payload: {
    launchId: original.launchId, rosterRevision: roster.revision, memberId: 'TEST-member', model: 'TEST-new-model',
    draft: { providerId: 'codex', target: { kind: 'member', name: 'worker' } } } };
  const result = await prepareCapturedRuntimeTransport(f.context, f.router, f.handle, command, f.definition);
  expect(result.payload).toBe(command.payload);
  expect(nativeSource.mock.calls.map(row => row[0])).toContain('runtime.source.captureTransport');
  expect(nativeSource.mock.calls.map(row => row[0])).not.toContain('runtime.source.retained');
  expect(f.request.mock.calls.filter(row => row[1].runtimeSourceOriginals)).toHaveLength(2);
  expect(f.request.mock.calls.filter(row => row[1].method === 'team.roster.read')).toHaveLength(2);
});

it.each(['live', 'stopped', 'foreign-change'] as const)(
  'a %s member settings update prepares only its new provider source for a live lead', async mode => {
  const f = fixture(true), owner = f.definition.owner;
  vi.mocked(f.router.startOwner).mockResolvedValue({ protocolVersion: 1, buildId: 'TEST-build',
    hostIncarnation: 'TEST-incarnation', capabilities: ['runtime.sources'], limits: DEFAULT_HOST_LIMITS });
  const client = f.context.clients.get(ownerKey(owner))!.client;
  const nativeSource = vi.spyOn(client, 'request').mockImplementation(async (method, params): Promise<JsonValue> => {
    const grant = (params as { grant: { runtimeId: string; targetId: string } }).grant;
    if (method === 'runtime.source.current') return { ok: true, value: { sourceId: grant.targetId,
      revision: 'd'.repeat(64), profileId: 'TEST-' + grant.runtimeId, configRevision: 'TEST-base', sourceKind: 'captured' } };
    return { ok: true, value: null };
  });
  const roster: { revision: string; members: JsonValue[]; removedMembers: JsonValue[]; savedSettings: JsonValue } = {
    revision: 'c'.repeat(64), members: [
    { memberId: 'TEST-lead', name: 'captain', role: 'lead', settings: {} },
    { memberId: 'TEST-member', name: 'worker', role: 'member', settings: { providerId: 'anthropic' } },
    { memberId: 'TEST-peer', name: 'peer', role: 'member', settings: {} },
  ], removedMembers: [], savedSettings: { cwd: f.project, providerId: 'anthropic' } };
  const live = mode !== 'stopped';
  const launch = { launchId: f.view.launchId, rosterRevision: roster.revision, status: 'partial', ready: 0, expected: 1,
    retryCapability: 'same-binding-no-allocation-only', members: [{ memberId: 'TEST-lead',
      binding: { memberId: 'TEST-lead', generation: '1' }, attempt: { attemptId: 'TEST-attempt',
        status: live ? 'pending-bootstrap' : 'failed', nativeReady: live, usable: false, controlAvailable: live,
        noAllocation: false, reason: live ? 'opening' : 'stopped' } }] };
  const original = { ...f.view, rosterRevision: roster.revision, rows: [{ ...f.view.rows[0]!, memberId: 'TEST-lead',
    provider: 'claude' }] };
  f.request.mockImplementation(async (_handle, command): Promise<JsonValue> => {
    if (command.method === 'team.roster.read') return { ok: true, value: structuredClone(roster) };
    if (command.runtimeSourceOriginals) return { ok: true, value: null, runtimeSourceOriginals: original };
    if (command.method === 'team.launch.read') return { ok: true, value: launch };
    throw new Error('TEST unexpected request ' + command.method);
  });
  const peer: JsonValue = mode === 'foreign-change' ? { name: 'peer', model: 'TEST-other' } : { name: 'peer' };
  const members: JsonValue[] = [{ name: 'worker', providerId: 'codex' }, peer];
  const command: BoundBackendCommand = { ...f.command, method: 'team.roster.replace', payload: {
    expectedRevision: roster.revision, members,
    memberSettingsRelaunch: { memberName: 'worker', targetKind: 'member', expectedFingerprint: 'e'.repeat(64),
      expectedTeamSettingsFingerprint: roster.revision, baseline: ['captain', 'worker', 'peer'].map(memberName =>
        ({ memberName, expectedFingerprint: 'e'.repeat(64) })), model: null, effort: null } } };
  const result = await prepareCapturedRuntimeTransport(f.context, f.router, f.handle, command, f.definition);
  expect(result.payload).toBe(command.payload);
  const captured = nativeSource.mock.calls.filter(row => row[0] === 'runtime.source.captureTransport')
    .map(row => (row[1] as { grant: { runtimeId: string } }).grant.runtimeId);
  expect(captured.includes('codex')).toBe(mode === 'live');
  expect(f.request.mock.calls.filter(row => row[1].method === 'team.roster.read')).toHaveLength(2);
});

it.each(['anthropic', 'codex'] as const)(
  'saved %s probe preserves transport budget without inventing OpenCode readiness',
  async (providerId) => {
    const f = fixture();
    const roster = {
      revision: 'c'.repeat(64),
      members: [
        { memberId: 'TEST-lead', name: 'captain', role: 'lead', settings: { providerId } },
      ],
      removedMembers: [],
      savedSettings: { cwd: f.project, providerId },
    };
    const outcome = { ok: true, value: null };
    f.request.mockImplementation(async (_handle, command): Promise<JsonValue> => {
      if (command.method === 'team.roster.read') return { ok: true, value: roster };
      if (command.method === 'team.launch.probe.start') return outcome;
      throw new Error('TEST unexpected readiness capture: ' + command.method);
    });
    const command = {
      ...f.command,
      method: 'team.launch.probe.start',
      payload: {
        launchId: 'saved-model-' + 'a'.repeat(64),
        rosterRevision: roster.revision,
        memberId: 'TEST-lead',
        model: 'TEST-selected-model',
        projectPath: f.project,
      },
    };
    const prepared = await prepareCapturedRuntimeTransport(
      f.context, f.router, f.handle, command, f.definition
    );
    expect(prepared.requestBudget).toBe(command.requestBudget);
    expect(prepared.localModelReadinessContext).toBeUndefined();
    expect(prepared.payload).toBe(command.payload);
    expect(await requestWithLocalModelReadiness(
      async () => f.router, f.handle, prepared, f.definition
    )).toEqual(outcome);
    expect(f.request.mock.calls.map(row => row[1].method)).toEqual([
      'team.roster.read', 'team.roster.read', 'team.launch.probe.start',
    ]);
    expect(f.request.mock.calls.at(-1)?.[1].requestBudget).toBe(command.requestBudget);
    expect(f.request.mock.calls.at(-1)?.[1].localModelReadinessOrigin).toBeUndefined();
  }
);
