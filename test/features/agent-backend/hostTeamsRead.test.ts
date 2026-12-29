import { describe, expect, it, vi } from 'vitest';

import { pageProcessCatalog } from '../../../packages/legacy-agent-host/src/process/pageProcessCatalog';
import { BackendOperationsFacade } from '../../../src/features/agent-backend/main/adapters/input/BackendOperationsFacade';
import { parseBackendOperation } from '../../../src/features/agent-backend/main/adapters/input/validateBackendOperation';
import { projectBackendResult } from '../../../src/features/agent-backend/main/adapters/output/projectBackendResult';
import { projectDeletedTasks } from '../../../src/features/agent-backend/main/adapters/output/projectDeletedTasks';
import { projectTeamSnapshot } from '../../../src/features/agent-backend/main/adapters/output/projectTeamSnapshot';
import { createHostBackendRenderer } from '../../../src/features/agent-backend/renderer/createHostBackendRenderer';
import {
  createHostTeamsApi,
  hostTeamSelectionKey,
} from '../../../src/features/agent-backend/renderer/createHostTeamsApi';
import { TeamProductReadOrder } from '../../../src/features/agent-backend/renderer/TeamProductReadOrder';
import { translateHostTaskReferences } from '../../../src/features/agent-backend/renderer/translateHostTaskReferences';
import { selectResolvedMembersForTeamName } from '../../../src/renderer/store/team/teamResolvedMembers';
import {
  buildMemberLaunchPresentation,
  shouldDisplayMemberCurrentTask,
} from '../../../src/renderer/utils/memberHelpers';
import {
  buildTaskLinkHref,
  createEncodedTaskReference,
  extractTaskRefsFromText,
  parseTaskLinkHref,
} from '../../../src/renderer/utils/taskReferenceUtils';

import { mockOwnerMessagesPage } from './hostMessagesPageFixture';

import type { BackendConnectionSnapshot } from '../../../src/features/agent-backend/contracts/connections';
import type {
  BackendLaunchConfigurationView,
  BackendLaunchSnapshot,
} from '../../../src/features/agent-backend/contracts/launch';
import type { AgentBackendApi } from '../../../src/features/agent-backend/contracts/operations';
import type { BackendRuntimeSnapshot } from '../../../src/features/agent-backend/contracts/operations';
import type { BackendProcess } from '../../../src/features/agent-backend/contracts/processes';
import type { BackendRosterConfiguration } from '../../../src/features/agent-backend/contracts/roster';
import type { BackendTeamSnapshot } from '../../../src/features/agent-backend/contracts/teamSnapshot';
import type { TeamsAPI } from '../../../src/shared/types/api';

function fixture() {
  const key = hostTeamSelectionKey('TEST-original-A');
  const snapshot: BackendTeamSnapshot = {
    teamName: 'same-display-team',
    revision: 'a'.repeat(64),
    feed: {
      streamId: '33333333-3333-4333-8333-333333333333',
      sequence: 0,
      cursor: '11111111-1111-4111-8111-111111111111',
    },
    members: [{ name: 'alice', role: 'lead' }],
    processes: [
      {
        id: 'TEST-service',
        pid: 1001,
        label: 'TEST service',
        registeredAt: '2026-10-23',
        processRef: `p1:TEST-service:${'c'.repeat(64)}`,
        observation: 'unknown',
        canTerminate: false,
      },
    ],
    tasks: [
      {
        id: '1',
        subject: 'Actual task',
        owner: 'alice',
        status: 'in_progress',
        descriptionTaskRefs: [
          { taskId: '1', displayId: '1', teamName: 'same-display-team' },
          { taskId: '2', displayId: '2', teamName: 'other-team' },
        ],
      },
    ],
    messages: [
      {
        from: 'alice',
        text: 'actual reply',
        timestamp: '2026-01-01',
        read: false,
        messageId: 'm1',
      },
      { from: 'alice', text: 'new reply', timestamp: '2026-01-02', read: false, messageId: 'm2' },
    ],
    kanbanState: { teamName: 'same-display-team', reviewers: [], tasks: {} },
  };
  const legacy = {
    list: vi.fn().mockResolvedValue([
      {
        teamName: 'same-display-team',
        displayName: 'Legacy',
        description: '',
        memberCount: 0,
        taskCount: 0,
        lastActivity: null,
      },
    ]),
    getData: vi.fn().mockResolvedValue({ legacy: true }),
    getTask: vi.fn(),
    getMessagesPage: vi.fn(),
    stop: vi.fn(),
    processAlive: vi.fn(),
    getAllTasks: vi.fn().mockResolvedValue([]),
  } as unknown as TeamsAPI;
  // An absent launch of a launched Team stays unknown unless the Host proves it released.
  const releaseProof = { released: false };
  const backend: AgentBackendApi = {
    getConnections: vi.fn().mockResolvedValue({
      state: 'ready',
      bindings: [{ handle: { handleId: 'TEST-original-A' }, label: 'Host', members: [] }],
    }),
    invoke: vi.fn().mockImplementation(async (request) =>
      request.operation === 'team.messages.page'
        ? mockOwnerMessagesPage(snapshot, request.payload)
        : request.operation === 'team.launch.read' && request.payload.requireReleased
          ? releaseProof.released
            ? { ok: true, value: null }
            : { ok: false, code: 'hold', outcome: 'unknown' }
          : {
              ok: true,
              value:
                request.operation === 'team.launch.read'
                  ? null
                  : request.operation === 'process.list'
                    ? structuredClone(snapshot.processes ?? [])
                    : structuredClone(snapshot),
            }
    ),
  };
  return { key, snapshot, legacy, backend, releaseProof };
}

function savedDescription(f: ReturnType<typeof fixture>) {
  const configuration: BackendRosterConfiguration = {
    revision: 'd'.repeat(64),
    savedSettings: { cwd: '/TEST', description: 'TEST saved description\nwith original detail' },
    members: f.snapshot.members.map((member, index) => ({
      ...member,
      memberId: `TEST-member-${index}`,
      settings: {},
    })),
    removedMembers: [],
  };
  f.snapshot.configurationRevision = configuration.revision;
  const invoke = vi.mocked(f.backend.invoke).getMockImplementation()!;
  vi.mocked(f.backend.invoke).mockImplementation(async (request) =>
    request.operation === 'team.roster.read'
      ? { ok: true, value: structuredClone(configuration) }
      : invoke(request)
  );
  return configuration;
}

function attachmentRuntime(f: ReturnType<typeof fixture>) {
  f.snapshot.members.push({ name: 'TEST-live-member', role: 'member' });
  const configuration = savedDescription(f);
  const member = configuration.members[1];
  const launch: BackendLaunchSnapshot = {
    launchId: 'TEST-launch',
    rosterRevision: 'TEST-runtime-definition-digest',
    status: 'partial',
    ready: 1,
    expected: 2,
    retryCapability: 'same-binding-no-allocation-only',
    members: [
      {
        memberId: member.memberId,
        generation: 'TEST-current-generation',
        attemptId: 'TEST-attempt',
        status: 'ready',
        nativeReady: true,
        usable: true,
        controlAvailable: true,
        noAllocation: false,
        reason: 'context-applied',
      },
      {
        memberId: configuration.members[0].memberId,
        generation: null,
        attemptId: 'TEST-lead-attempt',
        status: 'not-started',
        nativeReady: false,
        usable: false,
        controlAvailable: false,
        noAllocation: true,
        reason: 'not-started',
      },
    ],
  };
  const runtime: BackendRuntimeSnapshot = {
    memberId: member.memberId,
    generation: 'TEST-current-generation',
    phase: 'allocated',
    sealed: false,
    custody: 'owned',
    nativeReady: true,
    attached: true,
    inputs: [],
    interactions: [],
    attachmentCapabilities: { images: true, documents: true, textFiles: true },
  };
  let unknown = false;
  const invoke = vi.mocked(f.backend.invoke).getMockImplementation()!;
  vi.mocked(f.backend.invoke).mockImplementation(async (request) =>
    request.operation === 'team.launch.read'
      ? { ok: true, value: structuredClone(launch) }
      : request.operation === 'team.launch.configuration.read'
        ? { ok: true, value: {
          launch: structuredClone(launch),
          members: configuration.members.map(
            (row): BackendLaunchConfigurationView['members'][number] => ({
              memberId: row.memberId,
              label: row.name,
              role: row.role,
              selected:
                row === member
                  ? {
                      provider: member.settings.providerId === 'codex' ? 'codex' : 'claude',
                      model: member.settings.model ?? 'TEST-inherited-model',
                      workspace: '/TEST',
                      capabilities: ['model'],
                    }
                  : null,
            })
          ),
        } }
      : request.operation === 'runtime.read'
        ? unknown
          ? { ok: false, code: 'unavailable', outcome: 'not-dispatched' }
          : { ok: true, value: structuredClone(runtime) }
        : invoke(request)
  );
  return {
    configuration,
    member,
    launch,
    runtime,
    setUnknown: () => {
      unknown = true;
    },
  };
}

describe('ordinary Host team read selection', () => {
  it.each([undefined, null, '2026-12-11T00:00:00.000Z'])(
    'preserves the global task team deletion marker for lifecycle %s',
    async (deletedAt) => {
      const f = fixture();
      if (deletedAt !== undefined) {
        f.snapshot.lifecycle = {
          kind: 'team_lifecycle',
          revision: 'e'.repeat(64),
          deletedAt,
          cleanupPending: false,
        };
      }
      const teams = createHostTeamsApi(f.legacy, f.backend);
      const tasks = await teams.getAllTasks();
      if (!Array.isArray(tasks)) throw new Error('Expected the original complete Task array');
      expect(tasks).toHaveLength(1);
      expect(tasks[0]).toMatchObject({ id: '1', teamName: f.key });
      expect(tasks[0].teamDeleted).toBe(deletedAt ? true : undefined);
    }
  );

  it('qualifies Host Codex presentation without borrowing legacy process evidence or changing configured choices', async () => {
    const f = fixture();
    const captured = attachmentRuntime(f);
    captured.member.settings = { providerId: 'codex', model: 'TEST-original-model' };
    f.snapshot.tasks[0].owner = captured.member.name;
    const teams = createHostTeamsApi(f.legacy, f.backend);
    const resolve = (data: Awaited<ReturnType<TeamsAPI['getData']>>) =>
      selectResolvedMembersForTeamName(
        {
          selectedTeamName: f.key,
          selectedTeamData: data,
          teamDataCacheByName: { [f.key]: data },
          memberActivityMetaByTeam: {},
        },
        f.key
      ).find((row) => row.name === captured.member.name)!;
    const data = await teams.getData(f.key);
    expect(data.isAlive).toBe(true);
    const member = resolve(data);
    expect(member).toMatchObject({
      runtimeOwner: 'captured-host',
      providerId: 'codex',
      model: 'TEST-original-model',
      currentTaskId: '1',
    });
    expect(member.providerBackendId).toBeUndefined();
    expect(member.configuredRuntimeSettings?.providerBackendId).toBeUndefined();
    const presentation = buildMemberLaunchPresentation({
      member,
      isTeamAlive: data.isAlive,
      isTeamProvisioning: false,
      spawnStatus: undefined,
      spawnLaunchState: undefined,
      spawnLivenessSource: undefined,
      spawnRuntimeAlive: undefined,
      runtimeAdvisory: undefined,
    });
    expect(presentation.launchVisualState).toBeNull();
    expect(shouldDisplayMemberCurrentTask({ member, isTeamAlive: data.isAlive })).toBe(true);
    expect((member as unknown as Record<string, unknown>).alive).toBeUndefined();
    expect((member as unknown as Record<string, unknown>).pid).toBeUndefined();
    captured.runtime.attached = false;
    captured.runtime.phase = 'closed';
    captured.runtime.custody = 'released';
    const stopped = await teams.getData(f.key);
    expect(stopped.isAlive).toBe(false);
    expect(
      shouldDisplayMemberCurrentTask({ member: resolve(stopped), isTeamAlive: stopped.isAlive })
    ).toBe(false);
    expect(f.legacy.getData).not.toHaveBeenCalled();
  });

  it('retains Host presentation provenance when optional saved settings cannot be read', async () => {
    const f = fixture();
    f.snapshot.members.push({ name: 'bob', role: 'member' });
    const original = vi.mocked(f.backend.invoke).getMockImplementation()!;
    vi.mocked(f.backend.invoke).mockImplementation(async (request) =>
      request.operation === 'team.roster.read'
        ? { ok: false, code: 'unavailable', outcome: 'not-dispatched' }
        : original(request)
    );
    const data = await createHostTeamsApi(f.legacy, f.backend).getData(f.key);
    expect(data.members.every((member) => member.runtimeOwner === 'captured-host')).toBe(true);
    expect(data.isAlive).toBeUndefined();
    expect(data.warnings).toContain('Saved launch settings are unavailable.');
  });

  it.each([
    ['anthropic', true],
    ['codex', false],
  ] as const)(
    'hydrates the existing %s member attachment controls only from its exact current native declaration',
    async (providerId, textFiles) => {
      const f = fixture();
      const captured = attachmentRuntime(f);
      captured.member.settings = { providerId, model: 'TEST-configured-model' };
      captured.runtime.attachmentCapabilities = { images: true, documents: textFiles, textFiles };
      // A runtime-definition digest is not a saved configuration revision.
      expect(captured.launch.rosterRevision).not.toBe(captured.configuration.revision);
      const teams = createHostTeamsApi(f.legacy, f.backend);
      const data = await teams.getData(f.key);
      const resolved = selectResolvedMembersForTeamName(
        {
          selectedTeamName: f.key,
          selectedTeamData: data,
          teamDataCacheByName: { [f.key]: data },
          memberActivityMetaByTeam: {},
        },
        f.key
      );
      expect(resolved.find((row) => row.name === 'TEST-live-member')).toMatchObject({
        nativeInboxAttachmentsSupported: true,
        nativeInboxTextAttachmentsSupported: textFiles,
      });
      expect(f.backend.invoke).toHaveBeenCalledWith(
        expect.objectContaining({
          handle: { handleId: 'TEST-original-A' },
          operation: 'runtime.read',
          payload: {
            memberId: captured.member.memberId,
            expectedGeneration: 'TEST-current-generation',
          },
        })
      );
      captured.runtime.attached = false;
      captured.runtime.custody = 'released';
      delete captured.runtime.attachmentCapabilities;
      const stopped = await teams.getData(f.key);
      expect(
        stopped.members.find((row) => row.name === 'TEST-live-member')
          ?.nativeInboxAttachmentsSupported
      ).toBeUndefined();
      expect(
        stopped.members.find((row) => row.name === 'TEST-live-member')
          ?.nativeInboxTextAttachmentsSupported
      ).toBeUndefined();
      expect(f.legacy.getData).not.toHaveBeenCalled();
    }
  );
  it.each([
    'no-declaration',
    'detached',
    'sealed',
    'unknown',
    'retired',
    'foreign-name',
    'unusable-capture',
  ] as const)(
    'keeps native attachment controls unavailable for %s runtime evidence',
    async (gap) => {
      const f = fixture();
      const captured = attachmentRuntime(f);
      captured.member.settings = { providerId: 'anthropic', model: 'TEST-configured-model' };
      if (gap === 'no-declaration') delete captured.runtime.attachmentCapabilities;
      if (gap === 'detached') captured.runtime.attached = false;
      if (gap === 'sealed') captured.runtime.sealed = true;
      if (gap === 'unknown') captured.setUnknown();
      if (gap === 'foreign-name') captured.member.name = 'TEST-foreign-name';
      if (gap === 'unusable-capture') captured.launch.members[0].usable = false;
      if (gap === 'retired') {
        captured.configuration.members = [captured.configuration.members[0]];
        captured.configuration.removedMembers = [
          {
            memberId: captured.member.memberId,
            name: captured.member.name,
            settings: captured.member.settings,
            removedAt: '2026-10-24T07:25:51.476Z',
          },
        ];
        f.snapshot.members = [f.snapshot.members[0]];
      }
      const data = await createHostTeamsApi(f.legacy, f.backend).getData(f.key);
      for (const member of data.members) {
        expect(member.nativeInboxAttachmentsSupported).toBeUndefined();
        expect(member.nativeInboxTextAttachmentsSupported).toBeUndefined();
      }
      expect(f.legacy.getData).not.toHaveBeenCalled();
    }
  );
  it.each(['memberId', 'generation'] as const)(
    'rejects a runtime %s mismatch without borrowing another native member capability',
    async (field) => {
      const f = fixture();
      const captured = attachmentRuntime(f);
      captured.runtime[field] = 'TEST-foreign';
      await expect(createHostTeamsApi(f.legacy, f.backend).getData(f.key)).rejects.toThrow(
        'invalid-result'
      );
      expect(f.legacy.getData).not.toHaveBeenCalled();
    }
  );

  it('projects coherent removed roster history into the existing member UI and clears it after restoration', async () => {
    const f = fixture();
    // This fixture edits a saved roster before any native capture exists.
    f.snapshot.runtimeNeverLaunched = true;
    const configuration = savedDescription(f);
    const removedAt = '2026-10-24T07:25:51.476Z';
    const settings = { role: 'Developer', providerId: 'codex' as const, model: 'gpt-5.5' };
    configuration.removedMembers = [
      { memberId: 'TEST-retired', name: 'TEST-retired', removedAt, settings },
    ];
    f.snapshot.tasks.push({
      id: 'retired-task',
      subject: 'Historical task',
      owner: 'TEST-retired',
      status: 'in_progress',
    });
    const teams = createHostTeamsApi(f.legacy, f.backend);
    const removed = await teams.getData(f.key);
    expect(removed.members.find((member) => member.name === 'TEST-retired')).toMatchObject({
      name: 'TEST-retired',
      runtimeOwner: 'captured-host',
      removedAt: Date.parse(removedAt),
      agentType: 'general-purpose',
      role: 'Developer',
      providerId: undefined,
      model: undefined,
      configuredRuntimeSettings: { providerId: 'codex', model: 'gpt-5.5' },
      currentTaskId: null,
      taskCount: 1,
    });
    expect(removed.config.members?.map((member) => member.name)).toEqual(['alice']);
    const removedTeams = await teams.list();
    if (!Array.isArray(removedTeams)) throw new Error('Expected the original complete Team array');
    expect(removedTeams.find((team) => team.teamName === f.key)?.memberCount).toBe(0);
    const resolved = selectResolvedMembersForTeamName(
      {
        selectedTeamName: f.key,
        selectedTeamData: removed,
        teamDataCacheByName: { [f.key]: removed },
        memberActivityMetaByTeam: {},
      },
      f.key
    );
    expect(resolved.filter((member) => member.removedAt).map((member) => member.name)).toEqual([
      'TEST-retired',
    ]);
    expect(
      resolved.find((member) => member.name === 'TEST-retired')?.configuredRuntimeSettings
    ).toMatchObject({ providerId: 'codex', model: 'gpt-5.5' });

    configuration.members.push({
      memberId: 'TEST-retired',
      name: 'TEST-retired',
      role: 'member',
      settings,
    });
    configuration.removedMembers = [];
    configuration.revision = 'e'.repeat(64);
    f.snapshot.configurationRevision = configuration.revision;
    f.snapshot.revision = 'f'.repeat(64);
    f.snapshot.feed.sequence++;
    f.snapshot.members.push({ name: 'TEST-retired', role: 'member' });
    const restored = await teams.getData(f.key);
    expect(restored.members.map((member) => member.name)).toEqual(['alice', 'TEST-retired']);
    expect(restored.members.find((member) => member.name === 'TEST-retired')).toMatchObject({
      providerId: 'codex',
      model: 'gpt-5.5',
    });
    expect(restored.members.some((member) => member.removedAt)).toBe(false);
    const restoredTeams = await teams.list();
    if (!Array.isArray(restoredTeams)) throw new Error('Expected the original complete Team array');
    expect(restoredTeams.find((team) => team.teamName === f.key)?.memberCount).toBe(1);
    expect(f.legacy.getData).not.toHaveBeenCalled();
  });

  it.each(['revision', 'roster', 'unavailable', 'active-name', 'removed-name'] as const)(
    'does not expose removed members from a %s configuration read',
    async (gap) => {
      const f = fixture();
      const configuration = savedDescription(f);
      configuration.removedMembers = [
        {
          memberId: 'TEST-retired',
          name: 'TEST-retired',
          removedAt: '2026-10-24T07:25:51.476Z',
          settings: {},
        },
      ];
      if (gap === 'active-name') configuration.removedMembers[0].name = 'ALICE';
      if (gap === 'removed-name')
        configuration.removedMembers.push({
          ...configuration.removedMembers[0],
          memberId: 'TEST-other-retired',
          name: 'test-RETIRED',
        });
      if (gap === 'revision') configuration.revision = 'e'.repeat(64);
      if (gap === 'roster') configuration.members[0].name = 'TEST-foreign-lead';
      if (gap === 'unavailable') {
        const invoke = vi.mocked(f.backend.invoke).getMockImplementation()!;
        vi.mocked(f.backend.invoke).mockImplementation(async (request) =>
          request.operation === 'team.roster.read'
            ? { ok: false, code: 'hold', outcome: 'not-dispatched' }
            : invoke(request)
        );
      }
      const data = await createHostTeamsApi(f.legacy, f.backend).getData(f.key);
      expect(data.members.map((member) => member.name)).toEqual(['alice']);
      expect(data.warnings).toContain('Saved launch settings are unavailable.');
      expect(f.legacy.getData).not.toHaveBeenCalled();
    }
  );

  it.each(['configured', 'unversioned'] as const)(
    'projects original saved description for %s product snapshots',
    async (version) => {
      const f = fixture();
      const configuration = savedDescription(f);
      if (version === 'unversioned') delete f.snapshot.configurationRevision;
      expect(f.snapshot.revision).not.toBe(configuration.revision);
      const teams = createHostTeamsApi(f.legacy, f.backend);
      const rows = await teams.list();
      if (!Array.isArray(rows)) throw new Error('Expected the original complete Team array');
      const summary = rows.find((team) => team.teamName === f.key);
      expect(summary?.description).toBe(configuration.savedSettings!.description);
      expect(f.backend.invoke).toHaveBeenCalledWith(
        expect.objectContaining({
          handle: { handleId: 'TEST-original-A' },
          operation: 'team.roster.read',
          payload: {},
        })
      );
    }
  );
  it('retains the original Host saved name for shared-history editing', async () => {
    const f = fixture();
    const configuration = savedDescription(f);
    configuration.savedSettings!.displayName = f.key;
    const teams = createHostTeamsApi(f.legacy, f.backend);
    const data = await teams.getData(f.key);
    expect(data.hostSavedDisplayName).toBe(f.key);
    expect(data.config.name).toBe(f.key);

    delete configuration.savedSettings!.displayName;
    expect((await teams.getData(f.key)).hostSavedDisplayName).toBeNull();
  });

  it('reopens edited Host presentation from saved owner settings in both list and Detail', async () => {
    const f = fixture();
    const configuration = savedDescription(f);
    Object.assign(configuration.savedSettings!, {
      displayName: 'TEST edited team',
      color: 'purple',
    });
    const teams = createHostTeamsApi(f.legacy, f.backend);
    const rows = await teams.list();
    if (!Array.isArray(rows)) throw new Error('Expected the original complete Team array');
    expect(rows.find((team) => team.teamName === f.key)).toMatchObject({
      displayName: 'TEST edited team',
      color: 'purple',
    });
    expect((await teams.getData(f.key)).config).toMatchObject({
      name: 'TEST edited team',
      color: 'purple',
      description: configuration.savedSettings!.description,
    });
    const tasks = await teams.getAllTasks();
    if (!Array.isArray(tasks)) throw new Error('Expected the original complete Task array');
    expect(
      tasks.find((task) => task.teamName === f.key)?.teamDisplayName
    ).toBe('TEST edited team');
    expect(f.legacy.getData).not.toHaveBeenCalled();
  });
  it.each(['revision', 'roster', 'unavailable'] as const)(
    'keeps product rows readable without stale description when settings are %s',
    async (gap) => {
      const f = fixture();
      const configuration = savedDescription(f);
      if (gap === 'revision') configuration.revision = 'e'.repeat(64);
      if (gap === 'roster') configuration.members[0].name = 'TEST-foreign-roster';
      if (gap === 'unavailable') {
        const invoke = vi.mocked(f.backend.invoke).getMockImplementation()!;
        vi.mocked(f.backend.invoke).mockImplementation(async (request) =>
          request.operation === 'team.roster.read'
            ? { ok: false, code: 'hold', outcome: 'not-dispatched' }
            : invoke(request)
        );
      }
      const teams = createHostTeamsApi(f.legacy, f.backend);
      const rows = await teams.list();
      if (!Array.isArray(rows)) throw new Error('Expected the original complete Team array');
      const summary = rows.find((team) => team.teamName === f.key);
      expect(summary).toMatchObject({ teamName: f.key, description: '', memberCount: 0 });
    }
  );
  it('rejects a description read after the original context changes', async () => {
    const f = fixture();
    savedDescription(f);
    let current = true;
    const invoke = vi.mocked(f.backend.invoke).getMockImplementation()!;
    vi.mocked(f.backend.invoke).mockImplementation(async (request) => {
      if (request.operation === 'team.roster.read') current = false;
      return invoke(request);
    });
    const teams = createHostTeamsApi(f.legacy, f.backend, () => () => current);
    await expect(teams.list()).rejects.toThrow('context changed');
  });

  it.each([0, 1, 2])(
    'counts %i teammates without dropping the lead roster identity',
    async (count) => {
      const f = fixture();
      f.snapshot.members.push(
        ...Array.from({ length: count }, (_, index) => ({
          name: `TEST-member-${index}`,
          role: 'member' as const,
        }))
      );
      const teams = createHostTeamsApi(f.legacy, f.backend);
      const rows = await teams.list();
      if (!Array.isArray(rows)) throw new Error('Expected the original complete Team array');
      const summary = rows.find((team) => team.teamName === f.key);
      expect(summary).toMatchObject({
        memberCount: count,
        leadName: 'alice',
        members: f.snapshot.members,
      });
    }
  );

  it('decorates frozen nonconfigurable contextBridge methods and preserves legacy receivers', async () => {
    const f = fixture();
    f.snapshot.runtimeNeverLaunched = true;
    const bridge = Object.freeze({
      ...f.legacy,
      aliveList: function (this: TeamsAPI) {
        expect(this).toBe(bridge);
        return Promise.resolve(['legacy-alive']);
      },
    });
    expect(Object.getOwnPropertyDescriptor(bridge, 'aliveList')).toMatchObject({
      writable: false,
      configurable: false,
    });
    const teams = createHostTeamsApi(bridge, f.backend);
    expect(await teams.aliveList()).toEqual(['legacy-alive']);
    const rows = await teams.list();
    if (!Array.isArray(rows)) throw new Error('Expected the original complete Team array');
    expect(rows.map((team) => team.teamName)).toEqual(['same-display-team', f.key]);
    expect((await teams.getData(f.key)).tasks[0].subject).toBe('Actual task');
    expect(await teams.getData('same-display-team')).toEqual({ legacy: true });
    await expect(teams.stop(f.key)).rejects.toThrow('unsupported');
    expect(f.legacy.stop).not.toHaveBeenCalled();
    expect(Object.isFrozen(bridge)).toBe(true);
  });

  it('qualifies encoded and markdown task refs without losing opaque handle escaping', () => {
    const selection = hostTeamSelectionKey('TEST/% owner');
    const encoded = createEncodedTaskReference('1', 'task-1', 'actual-team');
    const href = buildTaskLinkHref({ taskId: 'task-1', displayId: '1', teamName: 'actual-team' });
    const mapped = translateHostTaskReferences(`${encoded} [task](${href})`, () => selection);
    expect(extractTaskRefsFromText(mapped, [])[0].teamName).toBe(selection);
    const mappedHref = mapped.match(/task:\/\/[^)]+/)![0];
    expect(parseTaskLinkHref(mappedHref)?.teamName).toBe(selection);
    const restored = translateHostTaskReferences(mapped, (team) => {
      expect(team).toBe(selection);
      return 'actual-team';
    });
    expect(extractTaskRefsFromText(restored, [])[0].teamName).toBe('actual-team');
  });

  it('merges sidebar discovery and loads actual roster/task board without adopting equal legacy names', async () => {
    const f = fixture();
    const teams = createHostTeamsApi(f.legacy, f.backend);
    const rows = await teams.list();
    if (!Array.isArray(rows)) throw new Error('Expected the original complete Team array');
    expect(rows.map((team) => team.teamName)).toEqual(['same-display-team', f.key]);
    expect(rows.find((team) => team.teamName === f.key)).toMatchObject({
      teamName: f.key,
      budgetTeamName: f.snapshot.teamName,
      displayName: 'Host',
    });
    const data = await teams.getData(f.key);
    expect(data.config.name).toBe('Host');
    expect(data.tasks[0].subject).toBe('Actual task');
    expect(data.members[0]).toMatchObject({ name: 'alice', currentTaskId: '1', taskCount: 1 });
    expect(data.isAlive).toBeUndefined();
    expect(data.config.leadSessionId).toBeUndefined();
    expect(data.processes).toEqual(f.snapshot.processes);
    expect(f.backend.invoke).toHaveBeenCalledWith(
      expect.objectContaining({
        handle: { handleId: 'TEST-original-A' },
        operation: 'process.list',
        payload: {},
      })
    );
    expect(f.backend.invoke).toHaveBeenCalledWith(
      expect.objectContaining({
        handle: { handleId: 'TEST-original-A' },
        operation: 'team.snapshot',
        payload: {},
      })
    );
    expect(await teams.getData('same-display-team')).toEqual({ legacy: true });
  });
  it('assembles bounded owner pages before publishing teams and rejects torn revisions', async () => {
    const f = fixture();
    const invoke = vi.mocked(f.backend.invoke).getMockImplementation()!;
    const cursor = '1.' + 'a'.repeat(64);
    const secondTask = {
      ...f.snapshot.tasks[0],
      id: '2',
      subject: 'Task from continued page',
      status: 'in_progress' as const,
    };
    const first = {
      ...f.snapshot,
      tasks: f.snapshot.tasks,
      messages: f.snapshot.messages.slice(0, 1),
      nextCursor: cursor,
    };
    const second = {
      ...f.snapshot,
      tasks: [secondTask],
      messages: f.snapshot.messages.slice(1, 2),
      nextCursor: null,
    };
    vi.mocked(f.backend.invoke).mockImplementation(async (request) =>
      request.operation === 'team.snapshot'
        ? { ok: true, value: request.payload.cursor ? second : first }
        : invoke(request)
    );
    const teams = createHostTeamsApi(f.legacy, f.backend);
    const data = await teams.getData(f.key);
    expect(data.tasks.map((task) => task.subject)).toEqual([
      'Actual task', 'Task from continued page',
    ]);
    expect(data.members[0]?.taskCount).toBe(2);
    const tasks = await teams.getAllTasks();
    if (!Array.isArray(tasks)) throw new Error('Expected the original complete Task array');
    expect(tasks.map((task) => task.id)).toEqual(['1', '2']);
    expect(f.backend.invoke).toHaveBeenCalledWith(
      expect.objectContaining({ operation: 'team.snapshot', payload: { cursor } })
    );
    vi.mocked(f.backend.invoke).mockImplementation(async (request) =>
      request.operation === 'team.snapshot'
        ? { ok: true, value: request.payload.cursor ? { ...second, revision: 'b'.repeat(64) } : first }
        : invoke(request)
    );
    await expect(teams.getData(f.key)).rejects.toThrow('Host team changed during paged read');
    expect(f.legacy.getData).not.toHaveBeenCalled();
  });

  it('keeps original owner-qualified refs, global board identity and cursor pages', async () => {
    const f = fixture();
    const teams = createHostTeamsApi(f.legacy, f.backend);
    const task = await teams.getTask(f.key, '1');
    expect(task?.descriptionTaskRefs?.[0].teamName).toBe(f.key);
    const cross = task!.descriptionTaskRefs![1].teamName;
    await expect(teams.getData(cross)).rejects.toThrow('unavailable');
    expect(f.legacy.getData).not.toHaveBeenCalled();
    const tasks = await teams.getAllTasks();
    if (!Array.isArray(tasks)) throw new Error('Expected the original complete Task array');
    expect(tasks[0].teamName).toBe(f.key);
    const page = await teams.getMessagesPage(f.key, { limit: 1 });
    expect(page.messages[0].messageId).toBe('m2');
    const older = await teams.getMessagesPage(f.key, { limit: 1, cursor: page.nextCursor });
    expect(older.messages[0].messageId).toBe('m1');
    // Owner-page cursors depend on retained messages, not the unrelated Team snapshot revision.
    f.snapshot.messages.push({
      from: 'alice',
      text: 'third accepted message',
      timestamp: '2026-01-03',
      read: false,
      messageId: 'm3',
    });
    await expect(teams.getMessagesPage(f.key, { cursor: page.nextCursor })).rejects.toMatchObject({
      code: 'hold',
    });
  });
  it('treats owner message pages as reads without crossing their own captured fence', async () => {
    const f = fixture();
    const { teams } = createHostBackendRenderer(f.legacy, f.backend, () => () => true);
    const newest = await teams.getMessagesPage(f.key, { limit: 1 });
    expect(newest.messages.map((message) => message.messageId)).toEqual(['m2']);
    const older = await teams.getMessagesPage(f.key, { limit: 1, cursor: newest.nextCursor });
    expect(older.messages.map((message) => message.messageId)).toEqual(['m1']);
    expect(f.legacy.getMessagesPage).not.toHaveBeenCalled();
  });

  it('opens a retained deleted Host task via bounded same-owner Trash pages with full comment/detail identity', async () => {
    const f = fixture();
    const invoke = vi.mocked(f.backend.invoke).getMockImplementation()!;
    vi.mocked(f.backend.invoke).mockImplementation(async (request) =>
      request.operation === 'tasks.list'
        ? {
            ok: true,
            value: projectDeletedTasks({
              kind: 'deleted-tasks',
              teamName: f.snapshot.teamName,
              tasks: [{
                id: 'retained-1',
                subject: 'Retained detail',
                description: 'Original deleted task description',
                status: 'deleted',
                comments: [{
                  id: 'comment-1',
                  author: 'alice',
                  text: 'Retained comment',
                  createdAt: '2026-01-03',
                  type: 'regular',
                }],
                descriptionTaskRefs: [{
                  taskId: '1',
                  displayId: '1',
                  teamName: 'same-display-team',
                }],
                privateRoot: '/SECRET',
              }],
            }),
          }
        : invoke(request)
    );
    const task = await createHostTeamsApi(f.legacy, f.backend).getTask(f.key, 'retained-1');
    expect(task).toMatchObject({
      id: 'retained-1',
      subject: 'Retained detail',
      description: 'Original deleted task description',
      status: 'deleted',
      comments: [{ text: 'Retained comment', author: 'alice' }],
    });
    expect(task?.descriptionTaskRefs?.[0].teamName).toBe(f.key);
    expect(JSON.stringify(task)).not.toContain('/SECRET');
    expect(f.backend.invoke).toHaveBeenCalledWith(expect.objectContaining({
      operation: 'tasks.list',
      handle: { handleId: 'TEST-original-A' },
      payload: { deleted: true },
    }));
    expect(f.backend.invoke).not.toHaveBeenCalledWith(
      expect.objectContaining({ operation: 'task.get' })
    );
    expect(f.legacy.getTask).not.toHaveBeenCalled();
  });

  it.each(['identity', 'status', 'forbidden'] as const)(
    'refuses %s retained task read without falling back to a legacy owner',
    async (caseName) => {
      const f = fixture();
      const original = vi.mocked(f.backend.invoke).getMockImplementation()!;
      vi.mocked(f.backend.invoke).mockImplementation(async (request) => {
        if (request.operation !== 'tasks.list') return original(request);
        if (caseName === 'forbidden')
          return { ok: false, code: 'forbidden', outcome: 'not-dispatched' };
        return {
          ok: true,
          value: {
            kind: 'deleted-tasks',
            teamName: caseName === 'identity' ? 'foreign-team' : f.snapshot.teamName,
            tasks: [{
              id: 'retained-1',
              status: caseName === 'status' ? 'in_progress' : 'deleted',
              subject: 'Not a valid retained task',
            }],
          },
        };
      });
      await expect(createHostTeamsApi(f.legacy, f.backend).getTask(f.key, 'retained-1'))
        .rejects.toThrow();
      expect(f.legacy.getTask).not.toHaveBeenCalled();
    }
  );

  it('fails closed for unknown/unavailable handles and unsupported operations, zero legacy fallback', async () => {
    const f = fixture();
    const teams = createHostTeamsApi(f.legacy, f.backend);
    await expect(teams.stop(f.key)).rejects.toThrow('unsupported');
    expect(f.legacy.stop).not.toHaveBeenCalled();
    await expect(teams.getData(hostTeamSelectionKey('TEST-B'))).rejects.toThrow('unavailable');
    vi.mocked(f.backend.invoke).mockResolvedValue({
      ok: false,
      code: 'unavailable',
      outcome: 'not-dispatched',
    });
    await expect(teams.getData(f.key)).rejects.toThrow('unavailable');
    expect(f.legacy.getData).not.toHaveBeenCalled();
  });
  it('drops a reply after the context epoch changes before UI store can consume it', async () => {
    const f = fixture();
    let valid = true;
    vi.mocked(f.backend.invoke).mockImplementation(async () => {
      valid = false;
      return { ok: true, value: f.snapshot };
    });
    const teams = createHostTeamsApi(f.legacy, f.backend, () => () => valid);
    await expect(teams.getData(f.key)).rejects.toThrow('context changed');
  });
  it('projects finite team.snapshot through existing guarded facade and omits private fields', async () => {
    const f = fixture();
    const raw = {
      ...f.snapshot,
      principalId: 'SECRET',
      storageRoot: '/SECRET',
      nativeSessionId: 'SECRET',
      tasks: [{ ...f.snapshot.tasks[0], projectPath: '/SECRET' }],
    };
    raw.messages[0] = {
      ...raw.messages[0],
      summary: 'Read-only',
      actionMode: 'ask',
      attachments: [
        {
          id: 'TEST-image',
          filename: 'TEST-native-chat.png',
          mimeType: 'image/png',
          size: 90,
          filePath: '/SECRET/image',
        },
        {
          id: 'TEST-text',
          filename: 'TEST-native-chat.txt',
          mimeType: 'text/plain',
          size: 40,
          filePath: '/SECRET/text',
        },
      ],
    };
    const projected = projectTeamSnapshot(raw);
    const continuation = '1.' + 'a'.repeat(64);
    expect(projectTeamSnapshot({ ...raw, nextCursor: continuation }).nextCursor).toBe(continuation);
    expect(() => projectTeamSnapshot({ ...raw, nextCursor: 'invalid' })).toThrow('page cursor');
    expect(projected.messages[0]).toMatchObject({ summary: 'Read-only', actionMode: 'ask' });
    expect(projected.messages[0]!.attachments).toEqual([
      { id: 'TEST-image', filename: 'TEST-native-chat.png', mimeType: 'image/png', size: 90 },
      { id: 'TEST-text', filename: 'TEST-native-chat.txt', mimeType: 'text/plain', size: 40 },
    ]);
    expect(projected.messages[1]!.attachments).toBeUndefined();
    expect(JSON.stringify(projected)).not.toContain('SECRET');
    const request = vi.fn().mockResolvedValue({ ok: true, value: raw });
    const facade = new BackendOperationsFacade({ request, lookup: vi.fn() });
    const result = await facade.invoke({
      handle: { handleId: 'TEST-original-A' },
      commandId: 'TEST-read',
      operation: 'team.snapshot',
      payload: {},
    });
    expect(result).toEqual({ ok: true, value: projected });
    expect(request).toHaveBeenCalledWith(
      { handleId: 'TEST-original-A' },
      { method: 'team.snapshot', commandId: 'TEST-read', payload: {}, control: true }
    );
    expect(
      await facade.invoke({
        handle: { handleId: 'TEST-original-A' },
        commandId: 'TEST-read',
        operation: 'team.snapshot',
        payload: { root: '/SECRET' },
      })
    ).toMatchObject({ ok: false, code: 'invalid' });
  });
});

describe('authoritative never-launched Host teams', () => {
  it('shows saved-only mixed members offline without inventing stale Codex runtime', async () => {
    const f = fixture();
    f.snapshot.runtimeNeverLaunched = true;
    f.snapshot.members.push({ name: 'bob', role: 'member' });
    const configuration = savedDescription(f);
    configuration.members[1].settings = { providerId: 'codex', model: 'TEST-saved-model' };
    const teams = createHostTeamsApi(f.legacy, f.backend);
    const data = await teams.getData(f.key);
    expect(data.isAlive).toBe(false);
    expect(await teams.processAlive(f.key)).toBe(false);
    const members = selectResolvedMembersForTeamName(
      {
        selectedTeamName: f.key,
        selectedTeamData: data,
        teamDataCacheByName: { [f.key]: data },
        memberActivityMetaByTeam: {},
      },
      f.key
    );
    const bob = members.find((member) => member.name === 'bob')!;
    expect(
      buildMemberLaunchPresentation({
        member: bob,
        spawnStatus: undefined,
        spawnLaunchState: undefined,
        spawnLivenessSource: undefined,
        spawnRuntimeAlive: undefined,
        runtimeAdvisory: undefined,
        isTeamAlive: data.isAlive,
      }).launchVisualState
    ).toBeNull();
    expect(f.legacy.getData).not.toHaveBeenCalled();
  });

  it('retains UNKNOWN for absent current capture without exact no-history proof', async () => {
    const f = fixture();
    const teams = createHostTeamsApi(f.legacy, f.backend);
    expect((await teams.getData(f.key)).isAlive).toBeUndefined();
    await expect(teams.processAlive(f.key)).rejects.toThrow('runtime state unavailable');
  });

  it('shows a Team stopped before a saved roster change offline only with the Host released proof', async () => {
    const f = fixture();
    f.snapshot.members.push({ name: 'bob', role: 'member' });
    const configuration = savedDescription(f);
    configuration.members[1].settings = { providerId: 'codex', model: 'TEST-saved-model' };
    const unavailableSettings = 'Captured runtime settings are unavailable for some team members.';
    const teams = createHostTeamsApi(f.legacy, f.backend);
    const unproven = await teams.getData(f.key);
    expect(unproven.isAlive).toBeUndefined();
    expect(unproven.warnings).toContain(unavailableSettings);
    await expect(teams.processAlive(f.key)).rejects.toThrow('runtime state unavailable');
    f.releaseProof.released = true;
    const data = await teams.getData(f.key);
    expect(data.isAlive).toBe(false);
    expect(data.warnings ?? []).not.toContain(unavailableSettings);
    expect(await teams.processAlive(f.key)).toBe(false);
    const proofs = vi
      .mocked(f.backend.invoke)
      .mock.calls.filter(
        ([request]) => request.operation === 'team.launch.read' && request.payload.requireReleased
      );
    expect(proofs.length).toBeGreaterThan(0);
    for (const [request] of proofs) expect(request.payload).toEqual({ requireReleased: true });
    expect(f.legacy.getData).not.toHaveBeenCalled();
  });

  it('does not override attached or uncertain current capture, or pending cleanup', async () => {
    const f = fixture();
    f.snapshot.runtimeNeverLaunched = true;
    const captured = attachmentRuntime(f);
    const teams = createHostTeamsApi(f.legacy, f.backend);
    expect((await teams.getData(f.key)).isAlive).toBe(true);
    captured.setUnknown();
    expect((await teams.getData(f.key)).isAlive).toBeUndefined();
    await expect(teams.processAlive(f.key)).rejects.toThrow('runtime state unavailable');
    const fresh = fixture();
    fresh.snapshot.runtimeNeverLaunched = true;
    fresh.snapshot.lifecycle = {
      kind: 'team_lifecycle',
      revision: 'e'.repeat(64),
      deletedAt: null,
      cleanupPending: true,
    };
    const held = createHostTeamsApi(fresh.legacy, fresh.backend);
    expect((await held.getData(fresh.key)).isAlive).toBeUndefined();
    await expect(held.processAlive(fresh.key)).rejects.toThrow('runtime state unavailable');
  });

  it('strictly projects only the literal selected-owner no-history declaration', () => {
    const f = fixture();
    expect(
      projectTeamSnapshot({ ...f.snapshot, runtimeNeverLaunched: true }).runtimeNeverLaunched
    ).toBe(true);
    for (const runtimeNeverLaunched of [false, 'true', 0, {}])
      expect(() => projectTeamSnapshot({ ...f.snapshot, runtimeNeverLaunched })).toThrow(
        'runtime history'
      );
  });
});

describe('Host aggregate refusal publication fences', () => {
  it.each(['busy', 'unavailable', 'shutting-down'] as const)(
    'keeps the original selected-Team %s message instead of returning a partial view', async (code) => {
      const f = fixture(), teams = createHostTeamsApi(f.legacy, f.backend);
      vi.mocked(f.backend.invoke).mockResolvedValue({ ok: false, code, outcome: 'unknown' });
      await expect(teams.getData(f.key)).rejects.toThrow('Host team read ' + code);
      expect(f.backend.invoke).toHaveBeenCalledTimes(1);
      expect(f.legacy.getData).not.toHaveBeenCalled();
    }
  );

  it.each(['hold', 'invalid', 'conflict', 'forbidden'] as const)(
    'keeps the original %s result fatal for both aggregate reads', async (code) => {
      const f = fixture(), teams = createHostTeamsApi(f.legacy, f.backend);
      vi.mocked(f.backend.invoke).mockResolvedValue({ ok: false, code, outcome: 'unknown' });
      await expect(teams.list()).rejects.toThrow('Host team read ' + code);
      await expect(teams.getAllTasks()).rejects.toThrow('Host team read ' + code);
      expect(f.backend.invoke).toHaveBeenCalledTimes(2);
      expect(f.legacy.getData).not.toHaveBeenCalled();
    }
  );

  it.each(['missing', 'revision', 'feed', 'incomplete-task'] as const)(
    'does not downgrade %s snapshot failure to partial availability', async (failure) => {
      const f = fixture(), invoke = vi.mocked(f.backend.invoke).getMockImplementation()!;
      const cursor = '1.' + 'a'.repeat(64);
      vi.mocked(f.backend.invoke).mockImplementation(async (request) => {
        if (request.operation !== 'team.snapshot') return invoke(request);
        if (failure === 'missing') return { ok: true, value: null };
        const page = structuredClone(f.snapshot);
        if (failure === 'incomplete-task')
          return { ok: true, value: { ...page, taskTotal: 1, taskParts: [{ index: 0, part: 0, total: 2 }] } };
        if (!request.payload.cursor) return { ok: true, value: { ...page, nextCursor: cursor } };
        if (failure === 'revision') page.revision = 'b'.repeat(64);
        else page.feed.sequence++;
        return { ok: true, value: page };
      });
      const teams = createHostTeamsApi(f.legacy, f.backend);
      const error = failure === 'missing' ? 'Invalid Host team snapshot'
        : failure === 'incomplete-task' ? 'Incomplete Host task history' : 'Host team changed during paged read';
      await expect(teams.list()).rejects.toThrow(error);
      await expect(teams.getAllTasks()).rejects.toThrow(error);
      expect(f.legacy.getData).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['context', false], ['mutation', false], ['read-order', false], ['read-order', true],
  ] as const)('rejects %s crossing a negative snapshot with prior feed=%s', async (boundary, known) => {
    const f = fixture(), order = new TeamProductReadOrder();
    let current = true;
    const teams = createHostTeamsApi(f.legacy, f.backend, () => () => current, order);
    if (known) await teams.getData(f.key);
    const invoke = vi.mocked(f.backend.invoke).getMockImplementation()!;
    let release!: () => void, entered!: () => void;
    const blocked = new Promise<void>((resolve) => { release = resolve; });
    const started = new Promise<void>((resolve) => { entered = resolve; });
    let snapshots = 0;
    vi.mocked(f.backend.invoke).mockImplementation(async (request) => {
      if (request.operation === 'team.snapshot' && snapshots++ === 0) {
        entered(); await blocked;
        return { ok: false, code: 'unavailable', outcome: 'unknown' };
      }
      return invoke(request);
    });
    const pending = teams.list();
    const rejected = expect(pending).rejects.toThrow(boundary === 'context' ? 'Team context changed'
      : boundary === 'mutation' ? 'Host read crossed a mutation boundary' : 'Stale Host product snapshot');
    await started;
    try {
      if (boundary === 'context') current = false;
      else if (boundary === 'mutation') order.invalidateReads('TEST-original-A');
      else {
        if (known) { f.snapshot.feed.sequence++; f.snapshot.revision = 'b'.repeat(64); }
        expect((await teams.getData(f.key)).tasks[0]?.subject).toBe('Actual task');
      }
    } finally { release(); }
    await rejected;
    expect(snapshots).toBe(boundary === 'read-order' ? 2 : 1);
    expect(f.legacy.getData).not.toHaveBeenCalled();
  });

  it.each(['context', 'mutation', 'read-order'] as const)(
    'rechecks an already classified refusal at final publication after %s changes', async (boundary) => {
      const f = fixture(), order = new TeamProductReadOrder();
      let current = true;
      const teams = createHostTeamsApi(f.legacy, f.backend, () => () => current, order);
      vi.mocked(f.backend.getConnections).mockResolvedValue({ state: 'ready', bindings: [
        { handle: { handleId: 'TEST-original-A' }, label: 'Host A', ownerResourceRef: 'TEST-owner-A', members: [] },
        { handle: { handleId: 'TEST-original-B' }, label: 'Host B', ownerResourceRef: 'TEST-owner-B', members: [] },
      ] });
      const invoke = vi.mocked(f.backend.invoke).getMockImplementation()!;
      let release!: () => void, entered!: () => void;
      const blocked = new Promise<void>((resolve) => { release = resolve; });
      const started = new Promise<void>((resolve) => { entered = resolve; });
      let originalReads = 0, siblingReads = 0;
      vi.mocked(f.backend.invoke).mockImplementation(async (request) => {
        if (request.operation === 'team.snapshot') {
          if (request.handle.handleId === 'TEST-original-A' && originalReads++ === 0)
            return { ok: false, code: 'busy', outcome: 'not-dispatched' };
          if (request.handle.handleId === 'TEST-original-B') {
            siblingReads++; entered(); await blocked;
          }
        }
        return invoke(request);
      });
      const pending = teams.getAllTasks();
      const rejected = expect(pending).rejects.toThrow(boundary === 'context' ? 'Team context changed'
        : boundary === 'mutation' ? 'Host read crossed a mutation boundary' : 'Stale Host product snapshot');
      await started;
      try {
        if (boundary === 'context') current = false;
        else if (boundary === 'mutation') order.invalidateReads('TEST-original-A');
        else expect((await teams.getData(f.key)).tasks[0]?.subject).toBe('Actual task');
      } finally { release(); }
      await rejected;
      expect(originalReads).toBe(boundary === 'read-order' ? 2 : 1);
      expect(siblingReads).toBe(1);
      expect(f.legacy.getData).not.toHaveBeenCalled();
    }
  );
});

describe('legacy liveness with explicitly unconfigured Host discovery', () => {
  function unconfiguredFixture() {
    const f = fixture();
    const aliveList = vi.fn().mockResolvedValue(['TEST-legacy-live', f.key]);
    const legacy = Object.freeze({ ...f.legacy, aliveList });
    const empty: BackendConnectionSnapshot = { state: 'unconfigured', bindings: [] };
    vi.mocked(f.backend.getConnections).mockResolvedValue(empty);
    return { ...f, legacy, aliveList, empty };
  }

  it.each([{ unavailableOwners: undefined }, { unavailableOwners: [] }])(
    'preserves legacy liveness with empty Host owner declarations %j',
    async ({ unavailableOwners }) => {
      const f = unconfiguredFixture();
      vi.mocked(f.backend.getConnections).mockResolvedValue({ ...f.empty, unavailableOwners });
      const teams = createHostTeamsApi(f.legacy, f.backend);
      expect(await teams.list()).toEqual([
        expect.objectContaining({ teamName: 'same-display-team', displayName: 'Legacy' }),
      ]);
      vi.mocked(f.backend.getConnections).mockClear();
      await expect(teams.aliveList()).resolves.toEqual(['TEST-legacy-live']);
      expect(f.backend.getConnections).toHaveBeenCalledTimes(2);
      expect(f.aliveList).toHaveBeenCalledTimes(1);
      expect(f.aliveList.mock.contexts).toEqual([f.legacy]);
      expect(f.backend.invoke).not.toHaveBeenCalled();
    }
  );

  it.each(['hold', 'shutting-down', 'bindings', 'unavailable-owner'] as const)(
    'refuses %s at both opening and closing discovery without hiding Host uncertainty',
    async (kind) => {
      for (const closing of [false, true]) {
        const f = unconfiguredFixture();
        const refused: BackendConnectionSnapshot =
          kind === 'hold' || kind === 'shutting-down'
            ? { state: kind, bindings: [] }
            : kind === 'bindings'
              ? {
                  state: 'unconfigured',
                  bindings: [{ handle: { handleId: 'TEST-original-A' }, label: 'Host', members: [] }],
                }
              : {
                  state: 'unconfigured',
                  bindings: [],
                  unavailableOwners: [
                    {
                      kind: 'owner',
                      ownerResourceRef: 'TEST-unavailable-owner',
                      code: 'unavailable',
                      outcome: 'unknown',
                    },
                  ],
                };
        vi.mocked(f.backend.getConnections).mockResolvedValue(refused);
        if (closing) vi.mocked(f.backend.getConnections).mockResolvedValueOnce(f.empty);
        const teams = createHostTeamsApi(f.legacy, f.backend);
        await expect(teams.aliveList()).rejects.toMatchObject({
          code: 'unavailable',
          outcome: 'not-dispatched',
        });
        expect(f.backend.getConnections).toHaveBeenCalledTimes(closing ? 2 : 1);
        expect(f.aliveList).toHaveBeenCalledTimes(1);
        expect(f.backend.invoke).not.toHaveBeenCalled();
      }
    }
  );

  it.each(['unconfigured', 'ready'] as const)(
    'refuses a closing discovery state change from %s even when both catalogs are empty',
    async (state) => {
      const f = unconfiguredFixture();
      vi.mocked(f.backend.getConnections)
        .mockResolvedValueOnce({ state, bindings: [] })
        .mockResolvedValueOnce({ state: state === 'ready' ? 'unconfigured' : 'ready', bindings: [] });
      const teams = createHostTeamsApi(f.legacy, f.backend);
      await expect(teams.aliveList()).rejects.toMatchObject({
        code: 'unavailable',
        outcome: 'not-dispatched',
      });
      expect(f.backend.getConnections).toHaveBeenCalledTimes(2);
      expect(f.backend.invoke).not.toHaveBeenCalled();
    }
  );

  it.each([1, 2])('refuses context retirement during discovery read %i', async (retireAt) => {
    const f = unconfiguredFixture();
    let current = true;
    let reads = 0;
    vi.mocked(f.backend.getConnections).mockImplementation(async () => {
      if (++reads === retireAt) current = false;
      return f.empty;
    });
    const teams = createHostTeamsApi(f.legacy, f.backend, () => () => current);
    await expect(teams.aliveList()).rejects.toMatchObject({
      code: 'context-changed',
      outcome: 'not-dispatched',
    });
    expect(f.backend.getConnections).toHaveBeenCalledTimes(retireAt);
    expect(f.backend.invoke).not.toHaveBeenCalled();
  });

  it('keeps selected Host runtime operations unavailable with no legacy fallback', async () => {
    const f = unconfiguredFixture();
    const teams = createHostTeamsApi(f.legacy, f.backend);
    for (const pending of [
      () => teams.processAlive(f.key),
      () => teams.stop(f.key),
      () => teams.getTeamAgentRuntime(f.key),
    ]) {
      await expect(pending()).rejects.toMatchObject({
        code: 'unavailable',
        outcome: 'not-dispatched',
      });
    }
    expect(f.backend.getConnections).toHaveBeenCalledTimes(3);
    expect(f.backend.invoke).not.toHaveBeenCalled();
    expect(f.legacy.processAlive).not.toHaveBeenCalled();
    expect(f.legacy.stop).not.toHaveBeenCalled();
    expect(f.aliveList).not.toHaveBeenCalled();
  });

  it('does not turn ready Host runtime uncertainty into a legacy-only live list', async () => {
    const f = fixture();
    const aliveList = vi.fn().mockResolvedValue(['TEST-legacy-live']);
    const teams = createHostTeamsApi({ ...f.legacy, aliveList }, f.backend);
    await expect(teams.aliveList()).rejects.toThrow('Host runtime state unavailable');
    expect(aliveList).toHaveBeenCalledTimes(1);
    expect(f.backend.invoke).toHaveBeenCalledWith(
      expect.objectContaining({ operation: 'team.launch.read' })
    );
    expect(f.backend.invoke).toHaveBeenCalledWith(
      expect.objectContaining({ operation: 'team.snapshot' })
    );
    expect(f.legacy.getData).not.toHaveBeenCalled();
  });
});

it('Desktop process paging reconstructs fresh capabilities after an independently paginated product snapshot', async () => {
  const f = fixture();
  const originalInvoke = vi.mocked(f.backend.invoke).getMockImplementation()!;
  const rows: BackendProcess[] = Array.from({ length: 250 }, (_, index) => ({
    id: `TEST-process-${index}`, pid: 1001 + index, label: `TEST original process ${index}`,
    registeredAt: '2026-11-28T00:00:00.000Z', command: 'X'.repeat(4096),
    processRef: `p1:TEST-process-${index}:${'a'.repeat(64)}`,
    observation: 'same-live', canTerminate: true,
  }));
  const pending = rows[249];
  if (!pending) throw new Error('Missing TEST pending row');
  pending.canTerminate = false;
  pending.pendingStop = {
    commandId: 'TEST-original-stop', originalProcessRef: pending.processRef, native: 'unknown',
  };
  const snapshotRows = rows.map(row => {
    const snapshot = { ...row, observation: 'unknown' as const, canTerminate: false };
    delete snapshot.command;
    return snapshot;
  });
  expect(Buffer.byteLength(JSON.stringify(rows))).toBeGreaterThan(1024 * 1024);
  const cursor = '1.' + 'b'.repeat(64);
  const secondTask = { ...f.snapshot.tasks[0], id: '2', subject: 'TEST continued task', status: 'in_progress' as const };
  const first = { ...f.snapshot, processTotal: rows.length, processes: snapshotRows.slice(0, 125),
    messages: f.snapshot.messages.slice(0, 1), nextCursor: cursor };
  const second = { ...f.snapshot, processTotal: rows.length, processes: snapshotRows.slice(125),
    tasks: [secondTask], messages: f.snapshot.messages.slice(1), nextCursor: null };
  const processPages: unknown[] = [];
  vi.mocked(f.backend.invoke).mockImplementation(async request => {
    if (request.operation === 'team.snapshot')
      return { ok: true, value: projectTeamSnapshot(request.payload.cursor ? second : first) };
    if (request.operation !== 'process.list') return originalInvoke(request);
    const parsed = parseBackendOperation(request);
    if (parsed.operation !== 'process.list') throw new Error('Wrong TEST process request');
    const page = pageProcessCatalog({
      rows, key: 'TEST-original-process-catalog',
      ...(parsed.payload.cursor === undefined ? {} : { cursor: parsed.payload.cursor }),
    });
    processPages.push(page);
    return projectBackendResult(parsed, { ok: true, value: JSON.parse(JSON.stringify(page)) });
  });
  const data = await createHostTeamsApi(f.legacy, f.backend).getData(f.key);
  expect(data.tasks.map(task => task.id)).toEqual(['1', '2']);
  expect(data.processes).toEqual(rows);
  expect(data.processes?.[0]).toMatchObject({ observation: 'same-live', canTerminate: true });
  expect(data.processes?.[249]?.pendingStop).toEqual(pending.pendingStop);
  expect(processPages.length).toBeGreaterThan(1);
  expect(processPages.every(page => Buffer.byteLength(JSON.stringify(page)) <= 240 * 1024)).toBe(true);
  const processRequests = vi.mocked(f.backend.invoke).mock.calls
    .filter(([request]) => request.operation === 'process.list');
  expect(processRequests).toHaveLength(processPages.length);
  expect(processRequests.every(([request]) => request.handle.handleId === 'TEST-original-A')).toBe(true);
  expect(processRequests[0]?.[0].payload).toEqual({});
  expect(processRequests.slice(1).every(([request]) => 'cursor' in request.payload)).toBe(true);
  expect(f.legacy.getData).not.toHaveBeenCalled();
});

it.each(['scope', 'read-order', 'handle', 'handle-before-list'] as const)(
  'does not publish a partial fresh process catalog when the original %s changes',
  async mode => {
    const f = fixture(), order = new TeamProductReadOrder();
    const originalInvoke = vi.mocked(f.backend.invoke).getMockImplementation()!;
    const connections = await f.backend.getConnections(), binding = connections.bindings[0];
    if (!binding) throw new Error('Missing TEST original binding');
    vi.mocked(f.backend.getConnections).mockResolvedValue(connections);
    const original = f.snapshot.processes?.[0];
    if (!original) throw new Error('Missing TEST original process');
    const rows: BackendProcess[] = [
      { ...original, observation: 'same-live', canTerminate: true },
      { ...original, id: 'TEST-other-process', pid: 1002,
        processRef: 'p1:TEST-other-process:' + 'd'.repeat(64), observation: 'same-live', canTerminate: true },
    ];
    const cursor = '1.' + 'a'.repeat(64), dispatched: string[] = [];
    let current = true, reads = 0;
    vi.mocked(f.backend.invoke).mockImplementation(async request => {
      if (request.operation === 'team.launch.read' && mode === 'handle-before-list')
        binding.handle = { handleId: 'TEST-replacement-owner' };
      if (request.operation !== 'process.list') return originalInvoke(request);
      dispatched.push(request.handle.handleId);
      reads++;
      if (reads === 2) {
        if (mode === 'scope') current = false;
        if (mode === 'read-order') order.invalidateReads('TEST-original-A');
        if (mode === 'handle') binding.handle = { handleId: 'TEST-replacement-owner' };
      }
      const value = {
        kind: 'process-catalog-page', processes: [rows[reads - 1]],
        revision: 'c'.repeat(64), total: 2, nextCursor: reads === 1 ? cursor : null,
      };
      return projectBackendResult(parseBackendOperation(request), { ok: true, value });
    });
    const api = createHostTeamsApi(f.legacy, f.backend, () => () => current, order);
    await expect(api.getData(f.key)).rejects.toThrow();
    expect(reads).toBe(mode === 'handle-before-list' ? 0 : 2);
    expect(dispatched.every(handleId => handleId === 'TEST-original-A')).toBe(true);
    expect(f.legacy.getData).not.toHaveBeenCalled();
  }
);
