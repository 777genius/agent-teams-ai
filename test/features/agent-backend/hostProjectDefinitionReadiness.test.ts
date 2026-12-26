// @vitest-environment node
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, expect, it, vi } from 'vitest';

import { captureReadinessPreparation } from '../../../packages/legacy-agent-host/dist/adapters/providers/OpenCodeReadinessOrigin.js';
import { digest } from '../../../packages/legacy-agent-host/dist/team/identity.js';
import { replaceRosterPayloadSchema } from '../../../packages/legacy-agent-host/dist/team/rosterSchema.js';
import { openProjectTeamFixture } from '../../../packages/legacy-agent-host/tests/projectTeamFixture';
import { captureBackendPayload } from '../../../src/features/agent-backend/main/application/backendBinding';
import { BackendOwnerRouter } from '../../../src/features/agent-backend/main/application/BackendOwnerRouter';
import { requestWithLocalModelReadiness } from '../../../src/features/agent-backend/main/infrastructure/CapturedLocalModelReadiness';
import * as readiness from '../../../src/features/agent-backend/main/infrastructure/CapturedReadinessOrigin';
import { FileHandleBindingStore } from '../../../src/features/agent-backend/main/infrastructure/FileHandleBindingStore';

import type { LiveRosterOperation } from '../../../packages/legacy-agent-host/dist/composition/executeLiveRosterMembership.js';
import type { JsonValue } from '../../../packages/legacy-agent-host/dist/contracts.js';
import type { LiveRosterCaptureView } from '../../../packages/legacy-agent-host/dist/team/liveRosterMembership.js';

const cleanup: (() => void)[] = [];
afterEach(() => {
  vi.restoreAllMocks();
  for (const close of cleanup.splice(0)) close();
});

function reordered(value: JsonValue): JsonValue {
  if (Array.isArray(value)) return value.map(reordered);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .reverse()
        .map(([key, item]) => [key, reordered(item)])
    );
  return value;
}

function fixture(
  change?: 'logical-payload' | 'logical-command' | 'child-payload' | 'child-command',
  projectCount = 1,
  onCapture?: (count: number) => void
) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-project-definition-readiness-')));
  let first: LiveRosterOperation | undefined;
  let view: LiveRosterCaptureView | undefined;
  let admissions = 0;
  const captures = new Map<
    string,
    { first: LiveRosterOperation; view: LiveRosterCaptureView; rejected?: boolean }
  >();
  const childCalls: LiveRosterOperation[] = [],
    observed: LiveRosterCaptureView[] = [];
  const f = openProjectTeamFixture(root, {
    // Actual Host fanout and readiness identity consumers; native allocation is controlled.
    async executeLive(input) {
      childCalls.push(structuredClone(input));
      const originalPayload =
        input.method === 'team.roster.lookup'
          ? (input.payload as { expected: unknown }).expected
          : input.payload;
      const payload = replaceRosterPayloadSchema.parse(originalPayload);
      if (input.conversation.phase === 'capture') {
        first = structuredClone(input);
        const workspace = f.teams.get(input.teamId)!.connection.readRoster().savedSettings!.cwd!;
        view = {
          schemaVersion: 1,
          commandId: input.commandId,
          teamId: input.teamId,
          requestDigest: digest({ commandId: input.commandId, payload }),
          expectedRevision: payload.expectedRevision,
          launchId: 'TEST-existing-launch',
          sourceCaptureDigest: 'a'.repeat(64),
          captureDigest: digest({ teamId: input.teamId, commandId: input.commandId }),
          runtimeBinding: {
            backendId: f.profile.owner.ownerId,
            teamId: input.teamId,
            runId: 'TEST-existing-launch',
            memberId: 'TEST-carol',
            generation: 'TEST-original-capture',
          },
          target: {
            memberId: 'TEST-carol',
            name: 'carol',
            provider: 'opencode',
            modelProviderId: 'test-local',
            modelId: 'TEST-model',
            workspace,
            optionsDigest: 'c'.repeat(64),
            configurationDigest: 'd'.repeat(64),
          },
        };
        captures.set(input.commandId, { first, view });
        return { ok: true, liveRosterCapture: view };
      }
      const retained = captures.get(input.commandId);
      if (!retained) throw new Error('TEST missing original child capture');
      first = retained.first;
      view = retained.view;
      if (input.conversation.phase === 'read' || input.conversation.phase === 'settle') {
        if (input.conversation.phase === 'settle') {
          expect(input.conversation.captureDigest).toBe(view.captureDigest);
          retained.rejected = true;
        }
        return retained.rejected
          ? { ok: false, code: 'hold', outcome: 'rejected', uncontinuedCapture: view }
          : { ok: true, liveRosterCapture: view };
      }
      if (input.conversation.phase !== 'continue' || !input.localModelReadinessOrigin)
        throw new Error('TEST unexpected child continuation');
      expect(input.commandId).toBe(first.commandId);
      expect(input.payload).toEqual(first.payload);
      expect(input.binding).toEqual(first.binding);
      expect(input.conversation.captureDigest).toBe(view.captureDigest);
      captureReadinessPreparation(input.localModelReadinessOrigin, {
        kind: 'team',
        owner: first.binding.owner,
        contextId: f.contextId,
        commandId: change === 'child-command' ? 'TEST-other-child' : first.commandId,
        selection: {
          handleId: first.binding.handleId,
          scope: first.binding.scope,
          payload: change === 'child-payload' ? { ...payload, members: [] } : first.payload,
          liveRosterCapture: view,
        },
        workspaces: [view.target.workspace],
        targets: [{ workspace: view.target.workspace, providerId: 'test-local' }],
        anchorCommandId: 'TEST-original-probe',
        original: { present: false },
        admittedAt: Date.now(),
      });
      admissions++;
      return {
        ok: true,
        value: f.teams.get(input.teamId)!.connection.replaceRoster({
          commandId: input.commandId,
          ...payload,
        }),
      };
    },
  });
  cleanup.push(() => {
    f.close();
    rmSync(root, { recursive: true, force: true });
  });
  const projects = [f.project];
  if (projectCount > 1) {
    projects.push(join(root, 'TEST-second-project'));
    mkdirSync(projects[1], { recursive: true });
  }
  for (const project of projects)
    writeFileSync(
      join(project, 'opencode.json'),
      JSON.stringify({
        provider: {
          'test-local': {
            npm: '@ai-sdk/openai-compatible',
            options: { baseURL: 'http://127.0.0.1:9999/v1' },
          },
        },
      })
    );
  const inputs = vi.spyOn(readiness, 'captureReadinessInputs').mockReturnValue({
    home: root,
    environment: {},
    readApprovals: async () => {
      throw new Error('TEST local project provider must not consult private-network approval');
    },
  });
  const logical = f.create().record;
  for (const [index, project] of projects.entries())
    f.prepare(logical, `TEST-original-launch-${index}`, project);
  const children = projects.map((project) => f.child(logical, project)),
    child = children[0],
    target = f.target(logical);
  const payload = captureBackendPayload({
    expectedRevision: target.team.connection.readRoster().revision,
    members: [
      { name: 'alice', role: 'Researcher' },
      { name: 'carol', providerId: 'opencode', model: 'test-local/TEST-model' },
    ],
  });
  const router = new BackendOwnerRouter(new FileHandleBindingStore(join(root, 'TEST-bindings')));
  vi.spyOn(router, 'ownerBinding').mockReturnValue(f.profile.owner);
  const request = vi.spyOn(router, 'request').mockImplementation(async (handle, command) => {
    expect(handle.handleId).toBe(logical.binding.handleId);
    if (
      !command.liveRoster ||
      !['team.roster.replace', 'team.roster.lookup'].includes(command.method)
    )
      throw new Error('TEST missing live phase');
    const response = await f.definitions.execute(target, {
      teamId: logical.teamId,
      method: command.method as 'team.roster.replace' | 'team.roster.lookup',
      commandId: command.commandId,
      payload: command.payload,
      binding: { ...logical.binding, owner: f.profile.owner },
      conversation: command.liveRoster,
      ...(command.localModelReadinessOrigin && command.liveRoster.phase === 'continue'
        ? {
            localModelReadinessOrigin: {
              origin: command.localModelReadinessOrigin.origin,
              remainingMs: command.liveRoster.remainingMs,
            },
          }
        : {}),
    });
    if (response?.ok && 'liveRosterCapture' in response && response.projectDefinition) {
      expect(first).toBeDefined();
      const childSelection = {
        handleId: first!.binding.handleId,
        scope: first!.binding.scope,
        payload: first!.payload,
        liveRosterCapture: response.liveRosterCapture,
      };
      expect(response.projectDefinition.selectionDigest).toBe(
        readiness.readinessOriginDigest(childSelection)
      );
      if (change === 'logical-command')
        response.projectDefinition.logicalCommandId = 'TEST-other-logical';
      if (change === 'logical-payload')
        response.projectDefinition.logicalRequestDigest = readiness.readinessOriginDigest({
          commandId: command.commandId,
          payload: { ...replaceRosterPayloadSchema.parse(command.payload), members: [] },
        });
    }
    if (!response) throw new Error('TEST logical definition was not routed');
    return captureBackendPayload(response);
  });
  const routing = {
    requestTimeoutMs: 10000,
    rosterCommands: {
      readOriginalIntent: async () => {
        throw new Error('TEST live original must not be read as a new saved intent');
      },
    },
    observeLiveRosterCapture: async (response: { liveRosterCapture: LiveRosterCaptureView }) => {
      observed.push(structuredClone(response.liveRosterCapture));
      onCapture?.(observed.length);
    },
  };
  const run = (input = payload) =>
    requestWithLocalModelReadiness(
      async () => router,
      { handleId: logical.binding.handleId },
      { commandId: 'TEST-add-carol', method: 'team.roster.replace', payload: input },
      { owner: f.profile.owner, contextId: f.contextId, scope: logical.binding.scope },
      routing
    );
  const lookup = () =>
    requestWithLocalModelReadiness(
      async () => router,
      { handleId: logical.binding.handleId },
      { commandId: 'TEST-add-carol', method: 'team.roster.lookup', payload: { expected: payload } },
      { owner: f.profile.owner, contextId: f.contextId, scope: logical.binding.scope },
      routing
    );
  return {
    f,
    logical,
    child,
    children,
    payload,
    run,
    lookup,
    inputs,
    request,
    childCalls,
    observed,
    admissions: () => admissions,
  };
}

it.each([false, true])(
  'keeps the original project Add through both canonical boundaries (reordered=%s)',
  async (reverse) => {
    const t = fixture();
    const input = reverse ? reordered(t.payload) : t.payload;
    const result = await t.run(input);
    expect(result).toMatchObject({ ok: true, value: { commandId: 'TEST-add-carol' } });
    expect(t.inputs).toHaveBeenCalledTimes(1);
    expect(t.admissions()).toBe(1);
    expect(t.childCalls.map((row) => row.conversation.phase)).toEqual(['capture', 'continue']);
    expect(t.childCalls[0].commandId).not.toBe('TEST-add-carol');
    for (const id of [t.logical.teamId, t.child.teamId])
      expect(
        t.f.teams
          .get(id)!
          .connection.readRoster()
          .members.map((row) => row.name)
      ).toEqual(['team-lead', 'alice', 'carol']);
    expect(await t.run(input)).toEqual(result);
    expect(t.inputs).toHaveBeenCalledTimes(1);
    expect(t.childCalls).toHaveLength(2);
    expect(t.admissions()).toBe(1);
  }
);

it.each(['logical-payload', 'logical-command'] as const)(
  'refuses %s mismatch before readiness or child continuation',
  async (change) => {
    const t = fixture(change);
    await expect(t.run()).rejects.toMatchObject({ code: 'hold', outcome: 'unknown' });
    expect(t.inputs).not.toHaveBeenCalled();
    expect(t.request).toHaveBeenCalledTimes(1);
    expect(t.childCalls).toHaveLength(1);
    expect(t.admissions()).toBe(0);
    expect(
      t.f.teams
        .get(t.child.teamId)!
        .connection.readRoster()
        .members.some((row) => row.name === 'carol')
    ).toBe(false);
  }
);

it.each(['child-payload', 'child-command'] as const)(
  'refuses %s mismatch at the original Host preparation boundary',
  async (change) => {
    const t = fixture(change);
    await expect(t.run()).rejects.toMatchObject({ code: 'held' });
    expect(t.inputs).toHaveBeenCalledTimes(1);
    expect(t.childCalls).toHaveLength(2);
    expect(t.admissions()).toBe(0);
    expect(
      t.f.teams
        .get(t.child.teamId)!
        .connection.readRoster()
        .members.some((row) => row.name === 'carol')
    ).toBe(false);
  }
);

it('continues every exact project capture with one observer association per execution', async () => {
  const f = fixture(undefined, 2);
  const result = await f.run();
  expect(result).toMatchObject({ ok: true, value: { commandId: 'TEST-add-carol' } });
  expect(f.childCalls.map((row) => row.conversation.phase)).toEqual([
    'capture',
    'continue',
    'capture',
    'continue',
  ]);
  expect(new Set(f.observed.map((row) => row.commandId)).size).toBe(2);
  expect(new Set(f.observed.map((row) => row.teamId)).size).toBe(2);
  expect(new Set(f.observed.map((row) => row.target.workspace)).size).toBe(2);
  expect(f.admissions()).toBe(2);
  for (const child of f.children)
    expect(
      f.f.teams
        .get(child.teamId)!
        .connection.readRoster()
        .members.some((row) => row.name === 'carol')
    ).toBe(true);
  expect(await f.run()).toEqual(result);
  expect(f.childCalls).toHaveLength(4);
  expect(f.observed).toHaveLength(2);
});

it('keeps one original deadline when the second project observer consumes its remaining time', async () => {
  let now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const f = fixture(undefined, 2, (count) => {
    if (count === 2) now = 10_000;
  });
  await expect(f.run()).rejects.toMatchObject({ code: 'hold', outcome: 'unknown' });
  expect(f.childCalls.map((row) => row.conversation.phase)).toEqual([
    'capture',
    'continue',
    'capture',
  ]);
  expect(f.admissions()).toBe(1);
  expect(f.observed).toHaveLength(2);
});

it('settles only the second uncontinued project and retains the first completed sibling', async () => {
  const f = fixture(undefined, 2, (count) => {
    if (count === 2) throw new Error('TEST second observer failed');
  });
  const result = await f.run();
  expect(result).toMatchObject({
    ok: false,
    code: 'hold',
    outcome: 'rejected',
    uncontinuedCapture: f.observed[1],
    projectDefinition: { logicalCommandId: 'TEST-add-carol' },
  });
  expect(f.childCalls.map((row) => row.conversation.phase)).toEqual([
    'capture',
    'continue',
    'capture',
    'settle',
  ]);
  expect(f.admissions()).toBe(1);
  expect(
    f.f.teams
      .get(f.observed[0].teamId)!
      .connection.readRoster()
      .members.some((row) => row.name === 'carol')
  ).toBe(true);
  expect(
    f.f.teams
      .get(f.observed[1].teamId)!
      .connection.readRoster()
      .members.some((row) => row.name === 'carol')
  ).toBe(false);
  expect(await f.lookup()).toEqual(result);
  expect(f.childCalls).toHaveLength(4);
  expect(f.observed).toHaveLength(2);
});
