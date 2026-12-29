// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

import { hostTeamSelectionKey } from '../../../src/features/agent-backend/contracts';
import { TeamCreationRefusal } from '../../../src/features/agent-backend/contracts/creation';
import { hostTeamRunId } from '../../../src/features/agent-backend/contracts/teamRunSelection';
import { createLaunchedHostTeam } from '../../../src/features/agent-backend/main/application/createdHostTeam';
import { CapturedTeamRegistry } from '../../../src/features/agent-backend/main/infrastructure/CapturedTeamRegistry';
import { createHostTeamsApi } from '../../../src/features/agent-backend/renderer/createHostTeamsApi';
import {
  readTeamCreationConfigResult,
  readTeamCreationResult,
} from '../../../src/features/agent-backend/renderer/readTeamCreationResult';
import { createdTeamSelectionSignature } from '../../../src/shared/utils/createdTeamReadiness';

import type { AgentBackendApi } from '../../../src/features/agent-backend/contracts';
import type { BackendOwnerBinding } from '../../../src/features/agent-backend/main/application/backendBinding';
import type { TeamsAPI } from '../../../src/shared/types/api';
import type { JsonValue } from '@agent-teams/legacy-agent-host/contracts';

const draft = {
  contextId: 'TEST-local',
  teamName: 'TEST-create',
  savedSettings: { cwd: '/TEST/workspace' },
  members: [],
};
const owner: BackendOwnerBinding = {
  ownerId: 'TEST-owner',
  revision: '1',
  profileId: 'TEST-profile',
  protocolVersion: 1,
  buildId: 'TEST-build',
  storageRoot: '/TEST/store',
  nodeSha256: 'a'.repeat(64),
  hostEntrySha256: 'b'.repeat(64),
};
const published = {
  commandId: 'TEST-original',
  phase: 'published',
  record: {
    contextId: draft.contextId,
    teamId: 'TEST-team',
    teamName: draft.teamName,
    members: [],
    binding: {
      schemaVersion: 1,
      handleId: 'TEST-handle',
      scope: {
        projectId: 'TEST-project',
        workspaceId: 'TEST-workspace',
        teamId: 'TEST-team',
        runId: 'TEST-run',
        memberId: 'TEST-member',
        generation: 'TEST-generation',
      },
    },
  },
};

describe('original Create refusal transport', () => {
  it.each(['invalid', 'conflict', 'forbidden', 'unavailable'] as const)(
    'releases a %s refusal only after the same owner proves no original registry publication',
    async (code) => {
      const request = vi.fn(
        async (method: string, _params: unknown): Promise<JsonValue> =>
          method === 'team.creation.submit'
            ? { ok: false, code, outcome: 'rejected' }
            : { ok: true, value: null }
      );
      const registry = new CapturedTeamRegistry({
        owner,
        client: { request },
        start: async () => {},
        available: () => true,
      });
      await expect(
        registry.submitCreation('TEST-original', { preparationId: 'TEST-preparation', draft })
      ).rejects.toMatchObject({ code, outcome: 'rejected', name: 'TeamCreationRefusal' });
      expect(request.mock.calls.map(([method]) => method)).toEqual([
        'team.creation.submit',
        'team.creation.lookup',
      ]);
      expect(request.mock.calls[1]![1]).toMatchObject({
        owner,
        commandId: 'TEST-original',
        payload: { preparationId: 'TEST-preparation', draft },
      });
    }
  );

  it('keeps an original incomplete or in-flight capture UNKNOWN after a submit refusal', async () => {
    const request = vi.fn(
      async (method: string, _params: unknown): Promise<JsonValue> =>
        method === 'team.creation.submit'
          ? { ok: false, code: 'conflict', outcome: 'rejected' }
          : { ok: false, code: 'hold', outcome: 'unknown' }
    );
    const registry = new CapturedTeamRegistry({
      owner,
      client: { request },
      start: async () => {},
      available: () => true,
    });
    await expect(
      registry.submitCreation('TEST-original', { preparationId: 'TEST-preparation', draft })
    ).rejects.toMatchObject({ code: 'hold', outcome: 'unknown' });
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('recovers the original complete capture as a saved Team without claiming a launch', async () => {
    const original = {
      creation: published,
      partialCreated: true,
      launch: {
        launchId: 'TEST-capture-B',
        rosterRevision: 'TEST-roster-B',
        startedAtMs: null,
        observedAtMs: 1,
        status: 'pending',
        ready: 0,
        expected: 0,
        retryCapability: 'same-binding-no-allocation-only',
        members: [],
      },
    };
    const request = vi.fn(
      async (method: string, _params: unknown): Promise<JsonValue> =>
        method === 'team.creation.submit'
          ? { ok: false, code: 'conflict', outcome: 'rejected' }
          : { ok: true, value: original }
    );
    const registry = new CapturedTeamRegistry({
      owner,
      client: { request },
      start: async () => {},
      available: () => true,
    });
    const intent = { teamName: draft.teamName, cwd: draft.savedSettings.cwd, members: [] };
    const result = await createLaunchedHostTeam({
      target: {
        prepare: (action, input) => registry.prepareCreation(action, input),
        status: (probeCommandId, input) => registry.creationProbeStatus(probeCommandId, input),
        submit: registry.submitCreation.bind(registry),
      },
      contextId: draft.contextId,
      guard: { isCurrent: () => true },
      request: {
        ...intent,
        command: { commandId: 'TEST-original', idempotencyKey: 'TEST-original' },
        createdTeamReadiness: {
          preparationId: 'TEST-preparation',
          selectionSignature: createdTeamSelectionSignature(intent),
          draftDigest: 'a'.repeat(64),
          expiresAt: Date.now() + 60_000,
        },
      },
    });
    expect(result).toEqual({
      teamName: hostTeamSelectionKey('TEST-handle'),
      runId: hostTeamRunId('TEST-handle', 'TEST-capture-B', 'TEST-roster-B'),
      launchStatus: 'unconfirmed',
    });
    expect(request.mock.calls.map(([method]) => method)).toEqual([
      'team.creation.submit',
      'team.creation.lookup',
    ]);
    expect(request.mock.calls[1]![1]).toEqual(request.mock.calls[0]![1]);
    original.creation = { ...published, phase: 'pending' };
    await expect(
      registry.submitCreation('TEST-original', { preparationId: 'TEST-preparation', draft })
    ).rejects.toThrow('published Team');
  });

  it('keeps UNKNOWN when original context authority changes during the registry absence read', async () => {
    let current = true;
    const request = vi.fn(async (method: string, _params: unknown): Promise<JsonValue> => {
      if (method === 'team.creation.submit')
        return { ok: false, code: 'conflict', outcome: 'rejected' };
      current = false;
      return { ok: true, value: null };
    });
    const registry = new CapturedTeamRegistry({
      owner,
      client: { request },
      start: async () => {},
      available: () => true,
    });
    await expect(
      registry.submitCreation(
        'TEST-original',
        { preparationId: 'TEST-preparation', draft },
        { isCurrent: () => current }
      )
    ).rejects.toMatchObject({ code: 'forbidden', outcome: 'unknown' });
    expect(request.mock.calls.map(([method]) => method)).toEqual([
      'team.creation.submit',
      'team.creation.lookup',
    ]);
  });

  it('never promotes UNKNOWN or a missing/failed original lookup to a definitive refusal', async () => {
    for (const refusal of [
      { ok: false, code: 'conflict', outcome: 'unknown' },
      { ok: false, code: 'hold', outcome: 'unknown' },
      { ok: false, code: 'conflict', outcome: 'rejected' },
    ]) {
      const request = vi.fn(
        async (method: string, _params: unknown): Promise<JsonValue> =>
          method === 'team.creation.submit'
            ? refusal
            : method === 'team.creation.lookup'
              ? { ok: false, code: 'hold', outcome: 'unknown' }
              : { ok: true, value: null }
      );
      const registry = new CapturedTeamRegistry({
        owner,
        client: { request },
        start: async () => {},
        available: () => true,
      });
      await expect(
        registry.submitCreation('TEST-original', { preparationId: 'TEST-preparation', draft })
      ).rejects.not.toBeInstanceOf(TeamCreationRefusal);
      expect(
        request.mock.calls.filter(([method]) => method === 'team.creation.submit')
      ).toHaveLength(1);
    }
  });

  it('uses the raw existing Create bridge through the ordinary renderer adapter without losing refusal metadata', async () => {
    const failure = { kind: 'captured-team-create-refusal', code: 'conflict', outcome: 'rejected' };
    const createTeamResult = vi.fn(async () => ({ success: false, failure }));
    const legacyCreate = vi.fn();
    const teams = createHostTeamsApi(
      { createTeam: legacyCreate, createTeamResult } as unknown as TeamsAPI,
      {} as AgentBackendApi
    );
    const request = {
      teamName: 'TEST-create',
      cwd: '/TEST/workspace',
      members: [],
      command: {
        commandId: 'TEST-original',
        idempotencyKey: 'TEST-original',
      },
    };
    await expect(teams.createTeam(request)).rejects.toBeInstanceOf(TeamCreationRefusal);
    expect(createTeamResult).toHaveBeenCalledWith(request);
    expect(legacyCreate).not.toHaveBeenCalled();
  });

  it('retains save-only refusal metadata through the raw existing bridge and accepts its legacy void acknowledgement', async () => {
    const result = {
      success: false,
      error: 'teamName must be kebab-case [a-z0-9-], max 64 chars',
      failure: { kind: 'captured-team-create-refusal', code: 'invalid', outcome: 'not-dispatched' },
    };
    const createConfigResult = vi.fn(async () => result);
    const legacyCreate = vi.fn();
    const legacy = { createConfig: legacyCreate, createConfigResult } as unknown as TeamsAPI;
    const teams = createHostTeamsApi(legacy, {} as AgentBackendApi);
    const request = { teamName: 'invalid name', members: [] };
    await expect(teams.createConfig(request)).rejects.toBeInstanceOf(TeamCreationRefusal);
    await expect(teams.createConfig(request)).rejects.toThrow(result.error);
    expect(createConfigResult).toHaveBeenCalledWith(request);
    expect(legacyCreate).not.toHaveBeenCalled();
    expect(readTeamCreationConfigResult({ success: true, data: undefined })).toBeUndefined();
    expect(
      readTeamCreationConfigResult({ success: true, data: { teamName: 'host-team:TEST' } })
    ).toEqual({ teamName: 'host-team:TEST' });
    expect(() => readTeamCreationResult({ success: true, data: undefined })).toThrow(
      'Invalid Host Create'
    );
    for (const failure of [
      undefined,
      { ...result.failure, outcome: 'unknown' },
      { ...result.failure, nativePath: '/private' },
    ]) {
      expect(() =>
        readTeamCreationConfigResult({ success: false, error: 'UNKNOWN', failure })
      ).toThrow('UNKNOWN');
      try {
        readTeamCreationConfigResult({ success: false, error: 'UNKNOWN', failure });
      } catch (error) {
        expect(error).not.toBeInstanceOf(TeamCreationRefusal);
      }
    }
    expect(() => readTeamCreationConfigResult({ failure: result.failure } as never)).toThrow(
      'Invalid Create response.'
    );
    try {
      readTeamCreationConfigResult({ failure: result.failure } as never);
    } catch (error) {
      expect(error).not.toBeInstanceOf(TeamCreationRefusal);
    }
  });

  it('keeps the original receiver when either raw Create operation is unavailable', async () => {
    const legacy = {
      async createTeam() {
        expect(this).toBe(legacy);
        return { runId: 'TEST-run' };
      },
      async createConfig() {
        expect(this).toBe(legacy);
      },
    } as unknown as TeamsAPI;
    const teams = createHostTeamsApi(legacy, {} as AgentBackendApi);
    await expect(
      teams.createTeam({ teamName: 'TEST', cwd: '/TEST', members: [] })
    ).resolves.toEqual({ runId: 'TEST-run' });
    await expect(teams.createConfig({ teamName: 'TEST', members: [] })).resolves.toBeUndefined();
  });

  it('reconstructs only the finite structured refusal after the raw contextBridge result', () => {
    const failure = { kind: 'captured-team-create-refusal', code: 'conflict', outcome: 'rejected' };
    expect(() => readTeamCreationResult({ success: false, failure })).toThrow(TeamCreationRefusal);
    for (const value of [
      undefined,
      { ...failure, outcome: 'unknown' },
      { ...failure, nativePath: '/private' },
      { ...failure, code: 'raw private detail' },
    ]) {
      try {
        readTeamCreationResult({ success: false, failure: value });
      } catch (error) {
        expect(error).not.toBeInstanceOf(TeamCreationRefusal);
      }
    }
    const result = { runId: 'TEST-run', teamName: 'host-team:TEST-handle' };
    expect(readTeamCreationResult({ success: true, data: result })).toEqual(result);
  });

  it('reads a Create waiting status only for the polled command, from the exact strict wire', async () => {
    const answers: JsonValue[] = [
      { ok: true, value: { commandId: 'TEST-probe', running: true } },
      { ok: true, value: { commandId: 'TEST-probe', running: false } },
      { ok: true, value: { commandId: 'TEST-other-probe', running: true } },
      { ok: true, value: { commandId: 'TEST-probe', running: true, phase: 'completed' } },
      { ok: true, value: { commandId: 'TEST-probe', running: 'yes' } },
    ];
    const request = vi.fn(async (_method: string, _params: unknown) => answers.shift()!);
    const registry = new CapturedTeamRegistry({
      owner,
      client: { request },
      start: async () => {},
      available: () => true,
    });
    const input = { preparationId: 'TEST-preparation', draft };
    await expect(registry.creationProbeStatus('TEST-probe', input)).resolves.toBe(true);
    await expect(registry.creationProbeStatus('TEST-probe', input)).resolves.toBe(false);
    // Another command's answer, an extra outcome field or a loose value is never "running".
    await expect(registry.creationProbeStatus('TEST-probe', input)).rejects.toMatchObject({
      code: 'hold',
    });
    await expect(registry.creationProbeStatus('TEST-probe', input)).rejects.toThrow();
    await expect(registry.creationProbeStatus('TEST-probe', input)).rejects.toThrow();
    expect(request.mock.calls.map(([method]) => method)).toEqual(
      Array(5).fill('team.creation.probe.status')
    );
    expect(request.mock.calls[0]![1]).toMatchObject({
      owner,
      commandId: 'TEST-probe',
      payload: input,
    });
  });
});
