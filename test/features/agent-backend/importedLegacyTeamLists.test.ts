import { describe, expect, it, vi } from 'vitest';

import { projectDesktopRegistryHandle } from '../../../src/features/agent-backend/main/composition/DesktopBackendCompositionContext';
import { projectDesktopBindings } from '../../../src/features/agent-backend/main/composition/projectDesktopBindings';
import { legacyStoppedSourceOwnerId } from '../../../src/features/agent-backend/main/infrastructure/stopped-import/captureLegacyStoppedSource';
import {
  createHostTeamsApi,
  hostTeamSelectionKey,
} from '../../../src/features/agent-backend/renderer/createHostTeamsApi';

import type { BackendConnectionSnapshot } from '../../../src/features/agent-backend/contracts/connections';
import type { AgentBackendApi } from '../../../src/features/agent-backend/contracts/operations';
import type { TeamsAPI } from '../../../src/shared/types/api';
import type { TeamRegistryRecord } from '@agent-teams/legacy-agent-host/team-registry/contracts';

type BindingsInput = Parameters<typeof projectDesktopBindings>[0];

function bindings(
  records: { handleId: string; importedFrom?: TeamRegistryRecord['importedFrom'] }[],
  retired: string[] = []
): BackendConnectionSnapshot {
  return projectDesktopBindings({
    contextId: 'local',
    state: 'ready',
    sealed: false,
    unavailableReason: undefined,
    router: {
      ownerDisplayRef: () => 'TEST-owner',
      ownerAvailability: () => 'available',
    } as unknown as BindingsInput['router'],
    // The same projection Main applies to every record the Host lists.
    definitions: records.map(({ handleId, importedFrom }) =>
      projectDesktopRegistryHandle(
        {
          contextId: 'local',
          teamId: handleId,
          teamName: 'TEST-moved',
          ...(importedFrom ? { importedFrom } : {}),
          members: [],
          binding: {
            schemaVersion: 1,
            handleId,
            scope: {
              projectId: 'local',
              workspaceId: 'local',
              teamId: handleId,
              runId: 'TEST-run',
              memberId: 'user',
              generation: '1',
            },
          },
        },
        { ownerId: 'TEST-owner', revision: 'TEST-revision' },
        'local'
      )
    ),
    retired: new Set(retired),
  });
}

function teamsApi(connections: BackendConnectionSnapshot) {
  const rows = ['TEST-moved', 'TEST-legacy'].map((teamName) => ({ teamName, id: '1' }));
  const legacy = {
    list: vi.fn().mockResolvedValue(rows),
    getAllTasks: vi.fn().mockResolvedValue(rows),
  } as unknown as TeamsAPI;
  const backend = {
    getConnections: vi.fn().mockResolvedValue(connections),
    invoke: vi.fn().mockResolvedValue({
      ok: true,
      value: {
        teamName: 'TEST-moved',
        revision: 'a'.repeat(64),
        feed: {
          streamId: '33333333-3333-4333-8333-333333333333',
          sequence: 0,
          cursor: '11111111-1111-4111-8111-111111111111',
        },
        members: [{ name: 'team-lead', role: 'lead' }],
        processes: [],
        tasks: [{ id: '1', subject: 'TEST task', status: 'pending' }],
        messages: [],
        kanbanState: { teamName: 'TEST-moved', reviewers: [], tasks: {} },
      },
    }),
  } as unknown as AgentBackendApi;
  return createHostTeamsApi(legacy, backend);
}

const names = (result: unknown) => {
  const read = result as { teamName: string }[] | { items: { teamName: string }[] };
  return (Array.isArray(read) ? read : read.items).map((row) => row.teamName);
};

describe('legacy Teams copied to Host', () => {
  const origin = () => ({
    sourceOwnerId: legacyStoppedSourceOwnerId('local'),
    teamName: 'TEST-moved',
  });

  it('shows one card and one set of tasks before and after the copy', async () => {
    const before = teamsApi(bindings([]));
    expect(names(await before.list())).toEqual(['TEST-moved', 'TEST-legacy']);

    const after = teamsApi(bindings([{ handleId: 'TEST-host', importedFrom: origin() }]));
    const expected = ['TEST-legacy', hostTeamSelectionKey('TEST-host')];
    expect(names(await after.list())).toEqual(expected);
    expect(names(await after.getAllTasks())).toEqual(expected);
  });

  it('keeps the original hidden after its Host Team was deleted for good', async () => {
    const deleted = bindings([{ handleId: 'TEST-host', importedFrom: origin() }], ['TEST-host']);
    expect(deleted.bindings).toEqual([]);
    expect(names(await teamsApi(deleted).list())).toEqual(['TEST-legacy']);
  });

  it('never hides a legacy Team that only shares the name', () => {
    expect(
      bindings([
        { handleId: 'TEST-created' },
        {
          handleId: 'TEST-other-root',
          importedFrom: { sourceOwnerId: 'TEST-other-root', teamName: 'TEST-moved' },
        },
      ]).importedTeams
    ).toBeUndefined();
  });
});
