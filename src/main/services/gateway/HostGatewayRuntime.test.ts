// @vitest-environment node
import { AsyncLocalStorage } from 'node:async_hooks';
import { promises as fs } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  createTeamLaunchCaptureResultSchema,
  createTeamLaunchPreparationInputSchema,
  createTeamLaunchSubmitResultSchema,
} from '@agent-teams/legacy-agent-host/team-registry/create-launch-contracts';
import { BackendRoutingError } from '@features/agent-backend/main';
import {
  buildOpenCodeGatewayModelRoute,
  createGatewayProviderFeature,
} from '@features/gateway-provider/main';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { capturedHostTeamReadsFixture } from '../../../../test/features/agent-backend/fixtures/capturedHostTeamReadsFixture';
import { BackendOwnerRouter } from '../../../features/agent-backend/main/application/BackendOwnerRouter';
import { withTeamCreationOperations } from '../../../features/agent-backend/main/application/HostTeamOperations';
import { captureCreatedTeamConversation } from '../../../features/agent-backend/main/infrastructure/CapturedLocalModelReadiness';

import { createGatewaySavedModelReader } from './GatewayDraftOwnershipReaders';
import { GatewayRunMetadataStore } from './GatewayRunMetadataStore';
import { createHostGatewayRuntime } from './HostGatewayRuntime';
import {
  createGatewayDraftMembershipReader,
  createHostGatewayTeamOwnership,
} from './HostGatewayTeamOwnership';

import type {
  HostRosterCaptureObserver,
  HostTeamOperation,
  HostTeamOperationIntegration,
} from '@features/agent-backend/main';
import type { OpenCodeLocalProviderConnector } from '@features/runtime-provider-management/main';
import type { ApiKeyEntry, ApiKeySaveRequest } from '@shared/types/extensions/apikey';

const cleanup: (() => void)[] = [];
afterEach(() => {
  for (const dispose of cleanup.splice(0)) dispose();
});

async function fixture(options: { savedDrafts?: boolean } = {}) {
  const host = capturedHostTeamReadsFixture();
  cleanup.push(host.dispose);
  const values = new Map<string, string>();
  const keys = {
    async save(input: ApiKeySaveRequest): Promise<ApiKeyEntry> {
      const id = `TEST-key-${values.size}`;
      values.set(id, input.value);
      return {
        id,
        name: input.name,
        envVarName: input.envVarName,
        scope: input.scope,
        maskedValue: '***',
        createdAt: new Date().toISOString(),
      };
    },
    readValueById: vi.fn(async (id: string) => values.get(id) ?? null),
  };
  let available = true;
  const validate = vi.fn(async () => {
    if (!available) throw new Error('TEST subscription unavailable');
  });
  const ownership = createHostGatewayTeamOwnership(host.capture, async () => false);
  const feature = createGatewayProviderFeature({
    storePath: join(host.root, 'gateway.json'),
    apiKeys: keys,
    managedKeys: keys,
    validateManagedBinding: validate,
    ...(options.savedDrafts
      ? {
          drafts: {
            isMemberSaved: createGatewayDraftMembershipReader(ownership, async () => false),
            getMemberModel: createGatewaySavedModelReader(ownership, async () => {
              throw new Error('Explicit Host preparation must not read the legacy roster.');
            }),
            hasSourceHistory: async () => false,
            configurationOperation: async (_team: string, work: () => Promise<void>) => work(),
          },
        }
      : {}),
  });
  const profile = await feature.saveGatewayProfile({
    displayName: 'TEST GetTok',
    baseUrl: 'https://gateway.test',
  });
  const bind = (name: string) =>
    feature.bindManagedGetTokMember(
      {
        teamName: 'sandbox',
        memberName: name,
        profileId: profile.id,
        apiKey: `TEST-secret-${name}`,
      },
      {
        kind: 'gettok',
        accountId: '1',
        grantId: 'TEST-grant',
        bindingId: `TEST-binding-${name}`,
        keyId: name === 'team-lead' ? '1' : '2',
        revision: 1,
        runtimeId: 'opencode',
        modelId: 'gpt-5',
      },
      undefined,
      undefined,
      undefined,
      profile.baseUrl
    );
  const lead = await bind('team-lead'),
    alice = await bind('alice');
  const models = {
    'team-lead': lead.managedModelRoute!,
    alice: alice.managedModelRoute!,
    ordinary: 'claude-sonnet',
  };
  const team = host.addTeam({
    name: 'sandbox',
    savedSettings: { cwd: host.root, providerId: 'opencode', model: models['team-lead'] },
    members: [
      { memberId: 'lead', name: 'team-lead', role: 'lead' },
      {
        memberId: 'alice',
        name: 'alice',
        role: 'member',
        settings: { providerId: 'opencode', model: models.alice },
      },
      {
        memberId: 'ordinary',
        name: 'ordinary',
        role: 'member',
        settings: { providerId: 'anthropic', model: models.ordinary },
      },
    ],
  });
  const draft = {
    contextId: host.scope.contextId,
    teamName: 'sandbox',
    savedSettings: { cwd: host.root, providerId: 'opencode' as const, model: models['team-lead'] },
    members: [
      { name: 'alice', memberSettings: { providerId: 'opencode' as const, model: models.alice } },
      {
        name: 'ordinary',
        memberSettings: { providerId: 'anthropic' as const, model: models.ordinary },
      },
    ],
  };
  const operation = (method = 'team.creation.submit'): HostTeamOperation => ({
    ownerResourceRef: 'TEST-owner',
    contextId: host.scope.contextId,
    commandId: method === 'team.creation.prepare' ? 'TEST-preparation' : 'TEST-command',
    method,
    payload: { preparationId: 'TEST-preparation', draft },
  });
  const binding = (memberId: string, generation = '1') => ({
    backendId: 'TEST-backend',
    teamId: team.binding.teamId,
    runId: 'TEST-launch',
    memberId,
    generation,
  });
  const launch = (retryAttemptId?: string) => ({
    launchId: 'TEST-launch',
    rosterRevision: team.human.readRoster().revision,
    startedAtMs: 1_791_000_000_000,
    observedAtMs: 1_791_000_000_100,
    status: 'ready' as const,
    admission: {
      commandId: 'TEST-command',
      sourceRosterRevision: String(team.human.readRoster().revision),
      members: team.human.readRoster().members.map((member) => ({
        memberId: member.memberId,
        configuration: {
          name: member.name,
          role: member.role,
          settings: member.settings ?? {},
        },
      })),
    },
    ready: 3,
    expected: 3,
    retryCapability: 'same-binding-no-allocation-only' as const,
    members: ['lead', 'alice', 'ordinary'].map((memberId) => ({
      memberId,
      binding: binding(memberId),
      attempt: {
        attemptId:
          memberId === 'alice' && retryAttemptId ? retryAttemptId : 'TEST-attempt-' + memberId,
        hostIncarnation: 'TEST-host',
        startedAtMs: 1_791_000_000_000,
        deadlineMs: 1_791_000_100_000,
        claimed: true,
        status: 'ready' as const,
        reason: 'context-applied',
        nativeReady: true,
        contextApplied: true,
        everReady: true,
        usable: true,
        controlAvailable: true,
        noAllocation: false,
      },
    })),
  });
  const creation = () => ({
    creation: {
      commandId: 'TEST-command',
      phase: 'published' as const,
      record: {
        contextId: host.scope.contextId,
        teamId: team.binding.teamId,
        teamName: 'sandbox',
        members: [
          { memberId: 'lead', label: 'team-lead' },
          { memberId: 'alice', label: 'alice' },
          { memberId: 'ordinary', label: 'ordinary' },
        ],
        binding: {
          schemaVersion: 1 as const,
          handleId: team.connection.handle.handleId,
          scope: {
            projectId: 'TEST-project',
            workspaceId: 'TEST-workspace',
            teamId: team.binding.teamId,
            runId: 'TEST-definition',
            memberId: 'user',
            generation: '1',
          },
        },
      },
    },
    launch: launch(),
  });
  const stopped = new Set<string>();
  const readOperation = vi.fn(async (request: HostTeamOperation): Promise<unknown> => {
    if (request.method === 'team.creation.submit') return creation();
    if (request.method === 'runtime.read') {
      const input = request.payload as { memberId: string; expectedGeneration: string };
      return {
        ok: true,
        value: {
          memberId: input.memberId,
          generation: input.expectedGeneration,
          phase: stopped.has(input.memberId) ? 'closed' : 'allocated',
          custody: stopped.has(input.memberId) ? 'released' : 'owned',
          attached: !stopped.has(input.memberId),
          sealed: stopped.has(input.memberId),
        },
      };
    }
    if (request.method === 'team.launch.configuration.read')
      return {
        ok: true,
        value: {
          launch: launch(),
          members: [
            {
              memberId: 'lead',
              label: 'team-lead',
              role: 'lead',
              selected: {
                provider: 'opencode',
                workspace: host.root,
                model: models['team-lead'],
                capabilities: ['model'],
              },
            },
            {
              memberId: 'alice',
              label: 'alice',
              role: 'member',
              selected: {
                provider: 'opencode',
                workspace: host.root,
                model: models.alice,
                capabilities: ['model'],
              },
            },
            {
              memberId: 'ordinary',
              label: 'ordinary',
              role: 'member',
              selected: {
                provider: 'claude',
                workspace: host.root,
                model: models.ordinary,
                capabilities: ['model'],
              },
            },
          ],
        },
      };
    return { ok: true, value: launch() };
  });
  const metadata = new GatewayRunMetadataStore(join(host.root, 'runs.json'));
  const recoveryFailure = vi.fn();
  const connector = {
    configureGatewayProvider: vi.fn<OpenCodeLocalProviderConnector['configureGatewayProvider']>(
      async (input) => {
        const providerId = input.providerId;
        if (!providerId) throw new Error('The gateway fixture requires its managed provider.');
        return {
          providerId,
          modelRoute: buildOpenCodeGatewayModelRoute({ ...input, providerId }),
        };
      }
    ),
  };
  const create = (
    configurationOperation: Parameters<
      typeof createHostGatewayRuntime
    >[0]['configurationOperation'] = async (_team, action) => action()
  ) =>
    createHostGatewayRuntime({
      feature,
      connector,
      metadata,
      captureHost: host.capture,
      readOperation,
      onRecoveryFailure: recoveryFailure,
      configurationOperation,
      assertArtifactOwner: (op) => {
        expect(op.ownerResourceRef).toBe('TEST-owner');
      },
    });
  return {
    host,
    team,
    lead,
    alice,
    models,
    draft,
    operation,
    creation,
    launch,
    binding,
    keys,
    feature,
    validate,
    metadata,
    recoveryFailure,
    connector,
    readOperation,
    stopped,
    create,
    runtime: create(),
    bind,
    activate: () => {
      available = true;
    },
    expire: () => {
      available = false;
    },
  };
}

describe('Host GetTok source lifecycle in the existing owners', () => {
  it.each(['ordinary', 'managed', 'stale-managed'] as const)(
    'applies partial-catalog refusal only after source provenance (%s)',
    async (kind) => {
      const f = await fixture();
      const originalRead = f.feature.readGatewayRetirementSnapshot.bind(f.feature);
      if (kind === 'stale-managed')
        vi.spyOn(f.feature, 'readGatewayRetirementSnapshot').mockImplementation(async () => ({
          ...(await originalRead()),
          bindings: [],
        }));
      const complete = f.host.snapshot();
      f.host.setSnapshot({
        ...complete,
        unavailableOwners: [
          {
            kind: 'owner',
            ownerResourceRef: 'TEST-unrelated-unavailable',
            code: 'unavailable',
            outcome: 'unknown',
          },
        ],
      });
      const request: HostTeamOperation = {
        ...f.operation('team.launch.probe.start'),
        handle: f.team.connection.handle,
        payload: {
          memberId: 'alice',
          launchId: 'TEST-launch',
          rosterRevision: f.team.human.readRoster().revision,
          model: kind === 'ordinary' ? 'gateway-acme-tools-0123456789ab/gpt-5' : f.models.alice,
        },
      };
      const dispatch = vi.fn(async () => ({ ok: true, value: {} }));
      if (kind === 'ordinary') {
        await expect(f.runtime.operations(request, dispatch)).resolves.toEqual({
          ok: true,
          value: {},
        });
        expect(dispatch).toHaveBeenCalledOnce();
      } else {
        await expect(f.runtime.operations(request, dispatch)).rejects.toThrow(
          'ownership is unavailable'
        );
        expect(dispatch).not.toHaveBeenCalled();
      }
      expect(f.connector.configureGatewayProvider).not.toHaveBeenCalled();
    }
  );

  it.each([false, true])(
    'carries an ordinary source classification through durable Create without a second Gateway read (tracking unavailable=%s)',
    async (trackingUnavailable) => {
      const f = await fixture();
      const request = f.operation();
      request.payload = {
        preparationId: 'TEST-preparation',
        draft: {
          ...f.draft,
          savedSettings: {
            cwd: f.host.root,
            providerId: 'opencode',
            model: 'gateway-acme-tools-0123456789ab/gpt-5',
          },
          members: [f.draft.members[1]],
        },
      };
      if (trackingUnavailable)
        vi.spyOn(f.metadata, 'readHostOperation').mockRejectedValue(
          new Error('TEST metadata unavailable')
        );
      const originalRead = f.feature.readGatewayRetirementSnapshot.bind(f.feature);
      let unavailable = false;
      const read = vi
        .spyOn(f.feature, 'readGatewayRetirementSnapshot')
        .mockImplementation(async () => {
          if (unavailable) throw new Error('TEST Gateway read unavailable after capture');
          return originalRead();
        });
      const dispatch = vi.fn(async () => {
        unavailable = true;
        const capture = f.creation();
        const { admission: _admission, ...launch } = capture.launch;
        await f.runtime.operations({ ...request, method: 'team.creation.capture' }, async () => ({
          ...capture,
          partialCreated: true,
          launch: {
            ...launch,
            startedAtMs: null,
            ready: 0,
            status: 'pending',
            members: launch.members.map((member) => ({
              ...member,
              attempt: {
                ...member.attempt,
                claimed: false,
                status: 'not-started',
                nativeReady: false,
                contextApplied: false,
                everReady: false,
                usable: false,
                controlAvailable: false,
                noAllocation: true,
              },
            })),
          },
        }));
        return f.creation();
      });
      await expect(f.runtime.operations(request, dispatch)).resolves.toEqual(f.creation());
      expect(dispatch).toHaveBeenCalledOnce();
      expect(read).toHaveBeenCalledTimes(1);
      expect(f.connector.configureGatewayProvider).not.toHaveBeenCalled();
      // Without an original classification, an unreadable store is still unknown.
      const unknown = vi.fn(async () => f.creation());
      await expect(
        f.runtime.operations({ ...request, commandId: 'TEST-unknown' }, unknown)
      ).rejects.toThrow('Gateway read unavailable');
      expect(unknown).not.toHaveBeenCalled();
    }
  );

  it.each(['throw', 'result'] as const)(
    'reuses the exact complete ordinary Create source after no dispatch without rereading Gateway (%s)',
    async (mode) => {
      const f = await fixture();
      const request = f.operation();
      request.payload = {
        preparationId: 'TEST-preparation',
        draft: {
          ...f.draft,
          savedSettings: {
            cwd: f.host.root,
            providerId: 'opencode',
            model: 'gateway-acme-tools-0123456789ab/gpt-5',
          },
          members: [f.draft.members[1]],
        },
      };
      const first = f.runtime.operations(request, async () => {
        if (mode === 'throw') throw new BackendRoutingError('forbidden', 'not-dispatched');
        return { ok: false, code: 'forbidden', outcome: 'not-dispatched' };
      });
      if (mode === 'throw') await expect(first).rejects.toThrow();
      else await expect(first).resolves.toMatchObject({ outcome: 'not-dispatched' });
      const before = await f.metadata.readHostOperation(
        request.ownerResourceRef,
        request.contextId,
        'launch',
        request.commandId
      );
      expect(before).toHaveLength(2);
      expect(
        before.every(
          (row) => row.fundingSource === 'other' && !row.gatewayUsageRef && !row.hostDispatched
        )
      ).toBe(true);
      const read = vi
        .spyOn(f.feature, 'readGatewayRetirementSnapshot')
        .mockRejectedValue(new Error('TEST Gateway read unavailable'));
      f.keys.readValueById.mockClear();
      const dispatch = vi.fn(async () => f.creation());
      await expect(f.create().operations(request, dispatch)).resolves.toEqual(f.creation());
      expect(dispatch).toHaveBeenCalledOnce();
      expect(read).not.toHaveBeenCalled();
      expect(f.keys.readValueById).not.toHaveBeenCalled();
      expect(f.connector.configureGatewayProvider).not.toHaveBeenCalled();
      const after = await f.metadata.readHostOperation(
        request.ownerResourceRef,
        request.contextId,
        'launch',
        request.commandId
      );
      expect(after.map((row) => row.id)).toEqual(before.map((row) => row.id));
      expect(after.every((row) => row.hostDispatched && row.fundingSource === 'other')).toBe(true);
    }
  );

  it.each([
    'partial',
    'unspecified-funding',
    'mixed',
    'new-command',
    'changed-selection',
    'changed-owner',
    'changed-context',
    'stale-owner',
  ] as const)(
    'does not reuse an ordinary Create classification beyond its exact retained evidence (%s)',
    async (mode) => {
      const f = await fixture();
      const request = f.operation();
      if (mode !== 'mixed')
        request.payload = {
          preparationId: 'TEST-preparation',
          draft: {
            ...f.draft,
            savedSettings: {
              cwd: f.host.root,
              providerId: 'opencode',
              model: 'gateway-acme-tools-0123456789ab/gpt-5',
            },
            members: [f.draft.members[1]],
          },
        };
      const snapshot = f.metadata.snapshotHostLaunch.bind(f.metadata);
      if (mode === 'partial')
        vi.spyOn(f.metadata, 'snapshotHostLaunch')
          .mockImplementationOnce(snapshot)
          .mockRejectedValueOnce(new Error('TEST second participant receipt unavailable'));
      if (mode === 'unspecified-funding')
        vi.spyOn(f.metadata, 'snapshotHostLaunch').mockImplementation((input) => {
          const { fundingSource: _fundingSource, ...legacy } = input;
          return snapshot(legacy);
        });
      const firstDispatch = vi.fn(async () => {
        throw new BackendRoutingError('forbidden', 'not-dispatched');
      });
      await expect(f.runtime.operations(request, firstDispatch)).rejects.toThrow();
      expect(firstDispatch).toHaveBeenCalledOnce();
      const read = vi
        .spyOn(f.feature, 'readGatewayRetirementSnapshot')
        .mockRejectedValue(new Error('TEST Gateway read unavailable'));
      const retry = structuredClone(request);
      if (mode === 'new-command') retry.commandId = 'TEST-unclassified-command';
      if (mode === 'changed-owner') retry.ownerResourceRef = 'TEST-other-owner';
      if (mode === 'changed-selection' || mode === 'changed-context') {
        const input = createTeamLaunchPreparationInputSchema.parse(retry.payload);
        if (mode === 'changed-selection')
          input.draft.savedSettings.model = 'gateway-acme-tools-0123456789ab/gpt-4';
        else input.draft.contextId = retry.contextId = 'TEST-other-context';
        retry.payload = input;
      }
      const runtime =
        mode === 'stale-owner'
          ? f.create(async (_team, work) => {
              f.host.revokeContext();
              return work();
            })
          : f.create();
      f.keys.readValueById.mockClear();
      const dispatch = vi.fn(async () => f.creation());
      await expect(runtime.operations(retry, dispatch)).rejects.toThrow();
      expect(dispatch).not.toHaveBeenCalled();
      expect(f.keys.readValueById).not.toHaveBeenCalled();
      if (['changed-selection', 'changed-context', 'stale-owner'].includes(mode))
        expect(read).not.toHaveBeenCalled();
      else expect(read).toHaveBeenCalledOnce();
    }
  );

  it.each(['team-lead', 'alice'] as const)(
    'launches saved funding A while %s has a live provisional choice B',
    async (memberName) => {
      const f = await fixture({ savedDrafts: true });
      const saved = memberName === 'team-lead' ? f.lead : f.alice;
      const pending = await f.feature.bindManagedGetTokMember(
        {
          teamName: 'sandbox',
          memberName,
          profileId: saved.profileId,
          apiKey: 'TEST-uncommitted-B',
        },
        {
          ...saved.managed!,
          bindingId: 'TEST-draft-B',
          keyId: '3',
          revision: 2,
        },
        'TEST-live-editor',
        {
          gatewayUsageRef: saved.gatewayUsageRef,
          boundAt: saved.boundAt,
        },
        undefined,
        'https://gateway.test',
        f.team.key
      );
      expect(pending.managedSaved).toBeUndefined();
      const start: HostTeamOperation = {
        ...f.operation(),
        method: 'team.launch.start',
        handle: f.team.connection.handle,
        payload: { launchId: 'TEST-launch', rosterRevision: f.team.human.readRoster().revision },
      };
      const dispatch = vi.fn(async () => ({ ok: true, value: f.launch() }));
      await f.runtime.operations(start, dispatch);
      expect(dispatch).toHaveBeenCalledOnce();
      const keys = f.connector.configureGatewayProvider.mock.calls.map(([input]) => input.apiKey);
      expect(keys).toContain(`TEST-secret-${memberName}`);
      expect(keys).not.toContain('TEST-uncommitted-B');
      const row = (await f.feature.readGatewayRetirementSnapshot()).bindings.find(
        (binding) => binding.memberName === memberName
      )!;
      expect(row.gatewayUsageRef).toBe(pending.gatewayUsageRef);
      expect(row.draftChange?.previous?.gatewayUsageRef).toBe(saved.gatewayUsageRef);
      const runs = await f.metadata.reconcileRuns([]);
      expect(runs.find((run) => run.agentName === memberName)?.gatewayUsageRef).toBe(
        saved.gatewayUsageRef
      );
    }
  );

  it('checks the captured managed provider when V1 launch overrides only the bare model', async () => {
    const f = await fixture();
    f.expire();
    const resolve = vi.spyOn(f.feature, 'resolveMemberConnection');
    const request: HostTeamOperation = {
      ...f.operation(),
      handle: f.team.connection.handle,
      method: 'team.launch.start',
      payload: {
        launchId: 'TEST-launch',
        rosterRevision: f.team.human.readRoster().revision,
        configuration: { members: [{ memberId: 'lead', model: 'gpt-5' }] },
      },
    };
    const dispatch = vi.fn(async () => ({ ok: true, value: f.launch() }));
    await expect(f.runtime.operations(request, dispatch)).rejects.toThrow(
      'subscription unavailable'
    );
    expect(resolve).toHaveBeenCalledWith(
      'sandbox',
      'team-lead',
      'gpt-5',
      expect.objectContaining({ submittedManagedRoute: f.models['team-lead'] })
    );
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('funds a saved project probe through its execution participant and logical binding owner', async () => {
    const f = await fixture();
    f.team.connection.projectContextMode = 'per_project';
    const child = f.host.addTeam({
      name: 'sandbox-project-probe',
      projectContext: {
        logicalHandleId: f.team.connection.handle.handleId,
        projectPath: f.host.root,
        workContextId: 'TEST-probe-project',
      },
      savedSettings: f.team.human.readRoster().savedSettings,
      members: f.team.human
        .readRoster()
        .members.map((member) => ({ ...member, memberId: `child-${member.memberId}` })),
    });
    const resolve = vi.spyOn(f.feature, 'resolveMemberConnection');
    const payload = {
      memberId: 'child-alice',
      model: f.models.alice,
      launchId: 'TEST-child-launch',
      rosterRevision: child.human.readRoster().revision,
    };
    const request: HostTeamOperation = {
      ...f.operation('team.launch.probe.start'),
      handle: child.connection.handle,
      payload,
    };
    await f.runtime.operations(request, async () => ({
      ok: true,
      value: { ...payload, commandId: request.commandId, phase: 'completed' },
    }));
    expect(resolve).toHaveBeenCalledExactlyOnceWith(
      'sandbox',
      'alice',
      'gpt-5',
      expect.objectContaining({ ownershipSelection: f.team.key })
    );
    expect(f.connector.configureGatewayProvider).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ apiKey: 'TEST-secret-alice' }),
      expect.anything(),
      expect.any(Function)
    );
    const [row] = await f.metadata.readHostOperation(
      request.ownerResourceRef,
      request.contextId,
      'member-probe',
      request.commandId
    );
    expect(row).toMatchObject({
      teamName: 'sandbox',
      memberName: 'alice',
      gatewayUsageRef: f.alice.gatewayUsageRef,
      host: { memberId: 'child-alice' },
      endedAt: expect.any(String),
    });
  });

  it('prepares every route of a serialized check up front without funding or Host dispatch', async () => {
    const f = await fixture();
    const probe = (memberId: string, model: string): HostTeamOperation => ({
      ...f.operation('team.launch.probe.start'),
      commandId: `TEST-check-${memberId}`,
      handle: f.team.connection.handle,
      payload: {
        memberId,
        model,
        launchId: 'TEST-launch',
        rosterRevision: f.team.human.readRoster().revision,
      },
    });
    const prepare = f.runtime.operations.prepareProbeSources;
    // A refused participant does not leave the remaining routes to be written between checks.
    await expect(
      prepare(
        [probe('alice', f.models['team-lead']), probe('lead', f.models['team-lead'])],
        () => undefined
      )
    ).rejects.toThrow('saved gateway route');
    await prepare(
      [probe('lead', f.models['team-lead']), probe('alice', f.models.alice)],
      () => undefined
    );
    expect(
      f.connector.configureGatewayProvider.mock.calls.map(([input, target]) => [
        input.apiKey,
        target.memberName,
      ])
    ).toEqual([
      ['TEST-secret-team-lead', 'team-lead'],
      ['TEST-secret-team-lead', 'team-lead'],
      ['TEST-secret-alice', 'alice'],
    ]);
    const sources = await f.feature.listGatewayUsageSources();
    for (const ref of [f.lead.gatewayUsageRef, f.alice.gatewayUsageRef])
      expect(sources.find((source) => source.gatewayUsageRef === ref)?.hasRuntimeArtifact).toBe(
        true
      );
    expect(await f.metadata.readPendingHostLaunches()).toEqual([]);
    for (const memberId of ['lead', 'alice'])
      expect(
        await f.metadata.readHostOperation(
          'TEST-owner',
          f.host.scope.contextId,
          'member-probe',
          `TEST-check-${memberId}`
        )
      ).toEqual([]);
  });

  it('stops serialized route preparation when its foreground request changes before configuration', async () => {
    const f = await fixture();
    const stored = await readFile(join(f.host.root, 'gateway.json'), 'utf8');
    const roster = f.team.human.readRoster();
    const requests = [
      ['lead', f.models['team-lead']],
      ['alice', f.models.alice],
    ].map(
      ([memberId, model]): HostTeamOperation => ({
        ...f.operation('team.launch.probe.start'),
        commandId: `TEST-foreground-${memberId}`,
        handle: f.team.connection.handle,
        payload: { memberId, model, launchId: 'TEST-launch', rosterRevision: roster.revision },
      })
    );
    let current = true;
    let configurationEntries = 0;
    const superseded = new BackendRoutingError('forbidden', 'not-dispatched');
    const assertCurrent = () => {
      if (!current) throw superseded;
    };
    let enter!: () => void;
    let release!: () => void;
    const entered = new Promise<void>((resolve) => {
      enter = resolve;
    });
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    const runtime = f.create(async (_team, action) => {
      configurationEntries++;
      enter();
      await blocked;
      return action();
    });
    const resolveConnection = vi.spyOn(f.feature, 'resolveMemberConnection');
    const markArtifact = vi.spyOn(f.feature, 'markRuntimeArtifactActive');
    const funding = vi.spyOn(f.metadata, 'snapshotHostLaunch');
    const completed = runtime.operations.prepareProbeSources(requests, assertCurrent).then(
      () => undefined,
      (error: unknown) => error
    );
    try {
      await entered;
      expect(f.host.scope.isCurrent()).toBe(true);
      current = false;
    } finally {
      release();
    }
    const failure = await completed;
    expect(await readFile(join(f.host.root, 'gateway.json'), 'utf8')).toBe(stored);
    expect(f.connector.configureGatewayProvider).not.toHaveBeenCalled();
    expect(resolveConnection).not.toHaveBeenCalled();
    expect(markArtifact).not.toHaveBeenCalled();
    expect(configurationEntries).toBe(1);
    expect(failure).toBe(superseded);
    expect(f.host.scope.isCurrent()).toBe(true);
    expect(f.team.human.readRoster()).toEqual(roster);
    expect(funding).not.toHaveBeenCalled();
    expect(f.readOperation).not.toHaveBeenCalled();
    expect(await f.metadata.readPendingHostLaunches()).toEqual([]);
  });

  it('leaves same-provider Default probes to the Host V1 private default', async () => {
    const f = await fixture();
    const checks = f.validate.mock.calls.length;
    const request: HostTeamOperation = {
      ...f.operation('team.launch.probe.start'),
      handle: f.team.connection.handle,
      payload: {
        memberId: 'lead',
        model: '__provider_default__',
        launchId: 'TEST-launch',
        rosterRevision: f.team.human.readRoster().revision,
      },
    };
    await f.runtime.operations(request, async () => ({ ok: true, value: {} }));
    expect(f.validate).toHaveBeenCalledTimes(checks);
    expect(f.connector.configureGatewayProvider).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    'dispatches an ordinary saved lead probe under its canonical gateway alias (project=%s)',
    async (project) => {
      const f = await fixture();
      const team = f.host.addTeam({
        name: 'ordinary-claude-lead',
        savedSettings: { cwd: f.host.root, providerId: 'anthropic', model: 'TEST-claude-sonnet' },
        members: [{ memberId: 'alice-id', name: 'alice', role: 'lead' }],
      });
      team.connection.projectContextMode = project ? 'per_project' : 'shared';
      const execution = project
        ? f.host.addTeam({
            name: 'ordinary-claude-project',
            projectContext: {
              logicalHandleId: team.connection.handle.handleId,
              projectPath: f.host.root,
              workContextId: 'TEST-ordinary-project',
            },
            savedSettings: team.human.readRoster().savedSettings,
            members: [{ memberId: 'project-alice-id', name: 'alice', role: 'lead' }],
          })
        : team;
      const request: HostTeamOperation = {
        ...f.operation('team.launch.probe.start'),
        handle: execution.connection.handle,
        payload: {
          memberId: project ? 'project-alice-id' : 'alice-id',
          model: 'TEST-claude-sonnet',
          launchId: 'saved-model-TEST',
          rosterRevision: execution.human.readRoster().revision,
          effort: 'low',
          context: 'one-million',
        },
      };
      const result = { ok: true, value: { phase: 'running' } };
      const dispatch = vi.fn(async () => result);
      const resolve = vi.spyOn(f.feature, 'resolveMemberConnection');
      await expect(f.runtime.operations(request, dispatch)).resolves.toEqual(result);
      expect(dispatch).toHaveBeenCalledExactlyOnceWith();
      expect(resolve).not.toHaveBeenCalled();
      expect(f.keys.readValueById).not.toHaveBeenCalled();
      expect(f.connector.configureGatewayProvider).not.toHaveBeenCalled();
      expect(
        await f.metadata.readHostOperation(
          request.ownerResourceRef,
          request.contextId,
          'member-probe',
          request.commandId
        )
      ).toEqual([]);
    }
  );

  it.each(['foreign-id', 'duplicate-lead', 'reserved-member', 'reserved-lead'] as const)(
    'refuses an ambiguous or foreign saved lead probe before funding (%s)',
    async (kind) => {
      const f = await fixture();
      const team = f.host.addTeam({
        name: 'ordinary-claude-invalid-' + kind,
        savedSettings: { cwd: f.host.root, providerId: 'anthropic', model: 'TEST-claude-sonnet' },
        members: [
          { memberId: 'alice-id', name: 'alice', role: 'lead' },
          ...(kind.startsWith('reserved-')
            ? [
                {
                  memberId: 'other-id',
                  name: 'team-lead',
                  role: 'member' as const,
                },
              ]
            : []),
        ],
      });
      team.connection.projectContextMode = kind === 'duplicate-lead' ? 'per_project' : 'shared';
      const execution =
        kind === 'duplicate-lead'
          ? f.host.addTeam({
              name: 'ordinary-claude-ambiguous-project',
              projectContext: {
                logicalHandleId: team.connection.handle.handleId,
                projectPath: f.host.root,
                workContextId: 'TEST-ambiguous-project',
              },
              savedSettings: team.human.readRoster().savedSettings,
              members: [
                { memberId: 'alice-id', name: 'alice', role: 'lead' },
                { memberId: 'other-id', name: 'other', role: 'lead' },
              ],
            })
          : team;
      const request: HostTeamOperation = {
        ...f.operation('team.launch.probe.start'),
        handle: execution.connection.handle,
        payload: {
          memberId:
            kind === 'foreign-id'
              ? 'foreign-lead-id'
              : kind === 'reserved-member'
                ? 'other-id'
                : 'alice-id',
          model: f.models['team-lead'],
          launchId: 'saved-model-TEST',
          rosterRevision: execution.human.readRoster().revision,
        },
      };
      const dispatch = vi.fn(async () => ({ ok: true, value: {} }));
      const resolve = vi.spyOn(f.feature, 'resolveMemberConnection');
      await expect(f.runtime.operations(request, dispatch)).rejects.toThrow(
        'The original Host participant is unavailable.'
      );
      expect(dispatch).not.toHaveBeenCalled();
      expect(resolve).not.toHaveBeenCalled();
      expect(f.keys.readValueById).not.toHaveBeenCalled();
      expect(f.connector.configureGatewayProvider).not.toHaveBeenCalled();
    }
  );

  it.each([undefined, '__provider_default__'])(
    'keeps Default probe independent but refuses captured lead funding for a sync-on teammate (%s)',
    async (model) => {
      const f = await fixture();
      const saved = f.team.human.readRoster();
      f.team.human.replaceRoster({
        commandId: 'TEST-sync-default',
        expectedRevision: saved.revision,
        savedSettings: { ...saved.savedSettings!, syncModelsWithLead: true },
        members: [{ name: 'alice', providerId: 'opencode', ...(model ? { model } : {}) }],
      });
      f.expire();
      const probe: HostTeamOperation = {
        ...f.operation('team.launch.probe.start'),
        handle: f.team.connection.handle,
        payload: {
          memberId: 'alice',
          model: '__provider_default__',
          launchId: 'TEST-launch',
          rosterRevision: f.team.human.readRoster().revision,
        },
      };
      const checks = f.validate.mock.calls.length;
      await f.runtime.operations(probe, async () => ({ ok: true, value: {} }));
      expect(f.validate).toHaveBeenCalledTimes(checks);
      expect(f.connector.configureGatewayProvider).not.toHaveBeenCalled();
      f.activate();
      const dispatch = vi.fn(async () => ({ ok: true, value: {} }));
      await expect(
        f.runtime.operations(
          {
            ...probe,
            method: 'team.launch.capture',
            commandId: 'TEST-sync-capture',
            payload: { initial: true },
          },
          dispatch
        )
      ).rejects.toThrow('no longer owns its saved gateway route');
      expect(dispatch).not.toHaveBeenCalled();
    }
  );

  it.each(['ordinary', 'another-managed'] as const)(
    'classifies an explicit Host probe by its selected source, not the existing member binding (%s)',
    async (kind) => {
      const f = await fixture();
      f.expire();
      f.validate.mockClear();
      f.keys.readValueById.mockClear();
      const request: HostTeamOperation = {
        ...f.operation('team.launch.probe.start'),
        handle: f.team.connection.handle,
        payload: {
          memberId: 'alice',
          launchId: 'TEST-launch',
          rosterRevision: f.team.human.readRoster().revision,
          model:
            kind === 'ordinary' ? 'gateway-acme-tools-0123456789ab/gpt-5' : f.models['team-lead'],
        },
      };
      const dispatch = vi.fn(async () => ({ ok: true, value: {} }));
      if (kind === 'ordinary') {
        await expect(f.runtime.operations(request, dispatch)).resolves.toEqual({
          ok: true,
          value: {},
        });
        expect(dispatch).toHaveBeenCalledOnce();
      } else {
        await expect(f.runtime.operations(request, dispatch)).rejects.toThrow(
          'saved gateway route'
        );
        expect(dispatch).not.toHaveBeenCalled();
      }
      expect(f.validate).not.toHaveBeenCalled();
      expect(f.keys.readValueById).not.toHaveBeenCalled();
      expect(f.connector.configureGatewayProvider).not.toHaveBeenCalled();
      expect(await f.metadata.readPendingHostLaunches()).toEqual([]);
    }
  );

  it('keeps team.roster.lookup observational and does not prepare a replacement', async () => {
    const f = await fixture();
    const current = f.team.human.readRoster();
    const expected = {
      expectedRevision: current.revision,
      members: current.members
        .filter((member) => member.role !== 'lead')
        .map(({ name, settings }) => ({ name, ...settings })),
    };
    const receipt = f.team.human.replaceRoster({
      ...expected,
      commandId: 'TEST-read-only-roster-lookup',
    });
    const request: HostTeamOperation = {
      ...f.operation(),
      handle: f.team.connection.handle,
      method: 'team.roster.lookup',
      commandId: 'TEST-read-only-roster-lookup',
      payload: { expected },
    };
    const dispatch = vi.fn(async () => ({ ok: true, value: receipt }));
    await expect(f.runtime.operations(request, dispatch)).resolves.toEqual({
      ok: true,
      value: receipt,
    });
    expect(dispatch).toHaveBeenCalledOnce();
    expect(f.connector.configureGatewayProvider).not.toHaveBeenCalled();
    expect(f.readOperation).not.toHaveBeenCalledWith(
      expect.objectContaining({ method: 'team.launch.configuration.read' })
    );
  });

  it.each(
    (
      [
        'readHostOperation',
        'snapshotHostLaunch',
        'markHostDispatched',
        'withHostPreparation',
      ] as const
    ).flatMap((stage) => [false, true].map((lookalike) => ({ stage, lookalike })))
  )(
    'preserves ordinary dispatch through $stage failure while refusing mixed paid dispatch (lookalike=$lookalike)',
    async ({ stage, lookalike }) => {
      const f = await fixture(),
        ordinary = f.operation();
      ordinary.payload = {
        preparationId: 'TEST-preparation',
        draft: {
          ...f.draft,
          savedSettings: {
            cwd: f.host.root,
            providerId: lookalike ? 'opencode' : 'anthropic',
            model: lookalike ? 'gateway-acme-tools-0123456789ab/gpt-5' : f.models.ordinary,
          },
          members: [f.draft.members[1]],
        },
      };
      vi.spyOn(f.metadata, stage).mockRejectedValue(new Error('TEST metadata unavailable'));
      const dispatch = vi.fn(async () => {
        const capture = f.creation();
        const { admission: _admission, ...unadmittedLaunch } = capture.launch;
        await f.runtime.operations({ ...ordinary, method: 'team.creation.capture' }, async () => ({
          ...capture,
          partialCreated: true,
          launch: {
            ...unadmittedLaunch,
            startedAtMs: null,
            ready: 0,
            status: 'pending',
            members: capture.launch.members.map((member) => ({
              ...member,
              attempt: {
                ...member.attempt,
                claimed: false,
                status: 'not-started',
                nativeReady: false,
                contextApplied: false,
                everReady: false,
                usable: false,
                controlAvailable: false,
                noAllocation: true,
              },
            })),
          },
        }));
        return f.creation();
      });
      f.expire();
      await expect(f.runtime.operations(ordinary, dispatch)).resolves.toEqual(f.creation());
      expect(dispatch).toHaveBeenCalledOnce();
      expect(f.recoveryFailure).toHaveBeenCalled();
      expect(f.connector.configureGatewayProvider).not.toHaveBeenCalled();
      f.activate();
      const paid = vi.fn(async () => f.creation());
      await expect(
        f.runtime.operations({ ...f.operation(), commandId: 'TEST-paid' }, paid)
      ).rejects.toThrow('metadata unavailable');
      expect(paid).not.toHaveBeenCalled();
    }
  );

  it('preserves a successful ordinary replay result when runtime tracking fails', async () => {
    const f = await fixture(),
      request = f.operation();
    request.payload = {
      preparationId: 'TEST-preparation',
      draft: {
        ...f.draft,
        savedSettings: { cwd: f.host.root, providerId: 'anthropic', model: f.models.ordinary },
        members: [],
      },
    };
    const dispatch = vi.fn(async () => f.creation());
    await expect(f.runtime.operations(request, dispatch)).resolves.toEqual(f.creation());
    expect(dispatch).toHaveBeenCalledOnce();
    vi.spyOn(f.metadata, 'recordHostRuns').mockRejectedValue(
      new Error('TEST tracking unavailable')
    );
    await expect(f.runtime.operations(request, dispatch)).resolves.toEqual(f.creation());
    expect(dispatch).toHaveBeenCalledTimes(2);
    expect(f.recoveryFailure).toHaveBeenCalled();
  });

  it('releases an unallocated member after the original creation lookup recovers a lost ACK', async () => {
    const f = await fixture();
    await expect(
      f.runtime.operations(f.operation(), async () => {
        throw new Error('TEST lost creation ACK');
      })
    ).rejects.toThrow('lost creation ACK');
    const original = f.readOperation.getMockImplementation()!;
    const created = f.creation();
    const recovered = createTeamLaunchSubmitResultSchema.parse({
      ...created,
      launch: {
        ...created.launch,
        members: created.launch.members.map((member) =>
          member.memberId === 'alice'
            ? {
                ...member,
                binding: null,
                attempt: {
                  ...member.attempt,
                  claimed: false,
                  status: 'skipped',
                  nativeReady: false,
                  contextApplied: false,
                  everReady: false,
                  usable: false,
                  controlAvailable: false,
                  noAllocation: true,
                },
              }
            : member
        ),
      },
    });
    f.readOperation.mockImplementation((operation) =>
      operation.method === 'team.creation.submit' ? Promise.resolve(recovered) : original(operation)
    );
    f.expire();
    await f.create().reconcile();
    expect(await f.metadata.hasUnfinishedRuns(f.alice.gatewayUsageRef)).toBe(false);
    expect(await f.metadata.hasUnfinishedRuns(f.lead.gatewayUsageRef)).toBe(true);
  });

  it('releases an original unallocated null-binding member while retaining a live neighbor', async () => {
    const f = await fixture(),
      result = f.creation();
    const { admission: _admission, ...unadmittedLaunch } = result.launch;
    const partial = {
      ...result,
      launch: {
        ...unadmittedLaunch,
        status: 'partial',
        ready: 2,
        members: result.launch.members.map((member) =>
          member.memberId !== 'alice'
            ? member
            : {
                ...member,
                binding: null,
                attempt: {
                  ...member.attempt,
                  claimed: false,
                  status: 'skipped',
                  nativeReady: false,
                  contextApplied: false,
                  everReady: false,
                  usable: false,
                  controlAvailable: false,
                  noAllocation: true,
                },
              }
        ),
      },
    };
    await f.runtime.operations(f.operation(), async () => partial);
    expect(await f.metadata.hasUnfinishedRuns(f.alice.gatewayUsageRef)).toBe(false);
    expect(await f.metadata.hasUnfinishedRuns(f.lead.gatewayUsageRef)).toBe(true);
  });

  it('refuses a detached GetTok route even while its runtime artifact is retained', async () => {
    const f = await fixture();
    await f.feature.markRuntimeArtifactActive(f.lead.gatewayUsageRef);
    await f.feature.unbindGatewayMember({
      teamName: 'sandbox',
      memberName: 'team-lead',
      expectedBinding: {
        gatewayUsageRef: f.lead.gatewayUsageRef,
        boundAt: f.lead.boundAt,
      },
    });
    expect(await f.feature.listGatewayUsageSources()).toContainEqual(
      expect.objectContaining({
        gatewayUsageRef: f.lead.gatewayUsageRef,
        hasActiveBinding: false,
        hasRuntimeArtifact: true,
      })
    );
    f.validate.mockClear();
    f.keys.readValueById.mockClear();
    const dispatch = vi.fn(async () => f.creation());
    await expect(f.runtime.operations(f.operation(), dispatch)).rejects.toThrow(
      'This participant no longer owns its saved gateway route.'
    );
    expect(dispatch).not.toHaveBeenCalled();
    expect(f.validate).not.toHaveBeenCalled();
    expect(f.keys.readValueById).not.toHaveBeenCalled();
    expect(f.connector.configureGatewayProvider).not.toHaveBeenCalled();
    expect(await f.metadata.reconcileRuns([])).toEqual([]);
  });

  it('records ordinary Host bindings without gateway credentials or subscription validation', async () => {
    const f = await fixture(),
      request = f.operation();
    f.expire();
    f.validate.mockClear();
    f.keys.readValueById.mockClear();
    const customRoute = 'gateway-acme-tools-0123456789ab/gpt-5';
    const originalRead = f.readOperation.getMockImplementation()!;
    f.readOperation.mockImplementation(async (operation) => {
      const result = await originalRead(operation);
      if (operation.method !== 'team.launch.configuration.read') return result;
      const response = result as {
        ok: true;
        value: {
          members: Array<{
            memberId: string;
            selected: { provider: string; model: string };
          }>;
        };
      };
      return {
        ...response,
        value: {
          ...response.value,
          members: response.value.members.map((member) =>
            member.memberId === 'ordinary'
              ? {
                  ...member,
                  selected: { ...member.selected, provider: 'opencode', model: customRoute },
                }
              : member
          ),
        },
      };
    });
    request.payload = {
      preparationId: 'TEST-preparation',
      draft: {
        ...f.draft,
        savedSettings: { cwd: f.host.root, providerId: 'opencode', model: customRoute },
        members: [
          {
            name: 'ordinary',
            memberSettings: { providerId: 'opencode', model: customRoute },
          },
        ],
      },
    };
    await f.runtime.operations(request, async () => f.creation());
    expect(f.validate).not.toHaveBeenCalled();
    expect(f.keys.readValueById).not.toHaveBeenCalled();
    expect(f.connector.configureGatewayProvider).not.toHaveBeenCalled();
    const runs = await f.metadata.reconcileRuns([]);
    expect(runs).toHaveLength(2);
    expect(
      runs.every(
        (run) => run.fundingSource === 'other' && !run.gatewayUsageRef && run.sources.length === 1
      )
    ).toBe(true);
    expect(new Set(runs.map((run) => run.appRunId)).size).toBe(2);
  });

  it('retires only a confirmed logical-team purge and retains unknown runtime consumers', async () => {
    const f = await fixture();
    await f.runtime.operations(f.operation(), async () => f.creation());
    const execution = f.host.addTeam({
      name: 'sandbox-project',
      projectContext: {
        logicalHandleId: f.team.connection.handle.handleId,
        projectPath: f.host.root,
        workContextId: 'TEST-work',
      },
    });
    const request: HostTeamOperation = {
      ...f.operation(),
      method: 'team.lifecycle.purge',
      commandId: 'TEST-purge',
      handle: execution.connection.handle,
      payload: { expectedRevision: 'a'.repeat(64) },
    };
    const result = (phase: 'deleting' | 'deleted') => ({
      ok: true,
      value: {
        kind: 'team_purge',
        commandId: request.commandId,
        transactionId: 'da862e09-4641-4acc-a7f1-01938370b142',
        phase,
      },
    });
    f.expire();
    await f.runtime.operations(request, async () => result('deleted'));
    expect(await f.feature.listGatewayBindings('sandbox')).toHaveLength(2);
    request.handle = f.team.connection.handle;
    await f.runtime.operations(request, async () => result('deleting'));
    expect(await f.feature.listGatewayBindings('sandbox')).toHaveLength(2);
    await f.runtime.operations(request, async () => result('deleted'));
    expect(await f.feature.listGatewayBindings('sandbox')).toHaveLength(0);
    expect(await f.metadata.hasUnfinishedRuns(f.lead.gatewayUsageRef)).toBe(true);
    expect(await f.metadata.hasUnfinishedRuns(f.alice.gatewayUsageRef)).toBe(true);
  });

  it('keeps in-lock recovery on its captured team and leaves other teams to cold reconciliation', async () => {
    const f = await fixture();
    const otherTeam = f.host.addTeam({ name: 'other-team' });
    const original: HostTeamOperation = {
      ...f.operation(),
      method: 'team.launch.start',
      commandId: 'TEST-other-start',
      handle: otherTeam.connection.handle,
      payload: { launchId: 'TEST-other-launch' },
    };
    const id = await f.metadata.snapshotHostLaunch({
      teamName: 'other-team',
      memberName: 'team-lead',
      providerId: 'opencode',
      fundingSource: 'other',
      host: {
        ownerResourceRef: original.ownerResourceRef,
        contextId: original.contextId,
        commandId: original.commandId,
        operation: 'launch',
        selectionFingerprint: 'TEST-other-original',
        original,
      },
    });
    await f.metadata.markHostDispatched([id]);
    await f.feature.prepareTeamPurgeRetirement({
      teamName: 'other-team',
      commandId: 'TEST-other-purge',
      expectedRevision: 'b'.repeat(64),
      ownerResourceRef: original.ownerResourceRef,
      contextId: original.contextId,
      handleId: otherTeam.connection.handle.handleId,
    });
    const context = new AsyncLocalStorage<string>();
    const crossTeamAcquisitions: string[] = [];
    const foreignReadScopes: (string | undefined)[] = [];
    const read = f.readOperation.getMockImplementation()!;
    f.readOperation.mockImplementation(async (operation) => {
      if (operation.commandId.startsWith('TEST-other-')) foreignReadScopes.push(context.getStore());
      return read(operation);
    });
    const runtime = f.create(async (teamName, action) => {
      const active = context.getStore();
      if (active && active !== teamName) {
        crossTeamAcquisitions.push(`${active}->${teamName}`);
        throw new Error('TEST cross-team lock cycle');
      }
      return context.run(teamName, action);
    });
    await runtime.operations(
      {
        ...f.operation(),
        method: 'team.lifecycle.purge',
        commandId: 'TEST-local-purge',
        handle: f.team.connection.handle,
        payload: { expectedRevision: 'a'.repeat(64) },
      },
      async () => ({ ok: false, code: 'hold', outcome: 'not-dispatched' })
    );
    expect(crossTeamAcquisitions).toEqual([]);
    expect(foreignReadScopes).toEqual([]);
    await runtime.reconcile();
    expect(crossTeamAcquisitions).toEqual([]);
    expect(foreignReadScopes).toContain(undefined);
    expect(foreignReadScopes).toContain('other-team');
  });

  it('cancels only a newly prepared purge on a returned no-dispatch refusal', async () => {
    const f = await fixture();
    const request: HostTeamOperation = {
      ...f.operation(),
      method: 'team.lifecycle.purge',
      commandId: 'TEST-refused-purge',
      handle: f.team.connection.handle,
      payload: { expectedRevision: 'a'.repeat(64) },
    };
    const refusal = { ok: false, code: 'hold', outcome: 'not-dispatched' };
    await expect(f.runtime.operations(request, async () => refusal)).resolves.toEqual(refusal);
    expect(await f.feature.listPendingTeamPurgeRetirements()).toEqual([]);
    expect(await f.feature.listGatewayBindings('sandbox')).toHaveLength(2);

    await expect(
      f.runtime.operations(request, async () => {
        throw new BackendRoutingError('unavailable', 'unknown');
      })
    ).rejects.toThrow();
    const pending = await f.feature.listPendingTeamPurgeRetirements();
    expect(pending).toHaveLength(1);
    await expect(f.runtime.operations(request, async () => refusal)).resolves.toEqual(refusal);
    expect(await f.feature.listPendingTeamPurgeRetirements()).toEqual(pending);
    expect(await f.feature.listGatewayBindings('sandbox')).toHaveLength(2);
  });

  it('recovers a lost runtime.open acknowledgement with its persisted exact generation', async () => {
    const f = await fixture();
    const request: HostTeamOperation = {
      ...f.operation('runtime.open'),
      handle: f.team.connection.handle,
      payload: { launchId: 'TEST-launch', memberId: 'alice' },
    };
    await expect(
      f.runtime.operations(request, async () => {
        throw new Error('TEST lost runtime.open acknowledgement');
      })
    ).rejects.toThrow('lost runtime.open acknowledgement');

    await f.runtime.reconcile();
    const recovery = f.readOperation.mock.calls.find(
      ([operation]) => operation.method === 'runtime.open'
    )?.[0];
    expect(recovery?.payload).toMatchObject({
      launchId: 'TEST-launch',
      memberId: 'alice',
      expectedGeneration: '1',
    });
    expect(await f.metadata.hasUnfinishedRuns(f.alice.gatewayUsageRef)).toBe(true);
    const runs = await f.metadata.reconcileRuns([]);
    expect(runs).toEqual([
      expect.objectContaining({ agentId: 'alice', commandId: request.commandId }),
    ]);
    f.stopped.add('alice');
    await f.runtime.reconcile();
    expect(await f.metadata.hasUnfinishedRuns(f.alice.gatewayUsageRef)).toBe(false);
  });

  it('retains bindings when the Host context changes while a purge response is pending', async () => {
    const f = await fixture(),
      request: HostTeamOperation = {
        ...f.operation(),
        method: 'team.lifecycle.purge',
        commandId: 'TEST-purge',
        handle: f.team.connection.handle,
        payload: { expectedRevision: 'a'.repeat(64) },
      };
    await expect(
      f.runtime.operations(request, async () => {
        f.host.revokeContext();
        return {
          ok: true,
          value: {
            kind: 'team_purge',
            commandId: request.commandId,
            transactionId: 'da862e09-4641-4acc-a7f1-01938370b142',
            phase: 'deleted',
          },
        };
      })
    ).resolves.toMatchObject({
      ok: true,
      value: { kind: 'team_purge', commandId: request.commandId, phase: 'deleted' },
    });
    expect(await f.feature.listGatewayBindings('sandbox')).toHaveLength(2);
  });

  it('prepares distinct managed keys before one unchanged Host dispatch and associates exact bindings', async () => {
    const f = await fixture(),
      request = f.operation(),
      original = structuredClone(request);
    const dispatch = vi.fn(async () => {
      const pending = await f.metadata.readPendingHostLaunches();
      expect(pending).toHaveLength(3);
      expect(pending.every((row) => row.hostDispatched)).toBe(true);
      expect(pending.filter((row) => row.host.original)).toHaveLength(1);
      return f.creation();
    });
    await expect(f.runtime.operations(request, dispatch)).resolves.toEqual(f.creation());
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(request).toEqual(original);
    expect(f.connector.configureGatewayProvider.mock.calls.map(([input]) => input.apiKey)).toEqual([
      'TEST-secret-team-lead',
      'TEST-secret-alice',
    ]);
    const runs = await f.metadata.reconcileRuns([]);
    expect(runs.map((run) => [run.agentName, run.agentId, run.fundingSource])).toEqual([
      ['team-lead', 'lead', 'gettok'],
      ['alice', 'alice', 'gettok'],
      ['ordinary', 'ordinary', 'other'],
    ]);
    expect(new Set(runs.map((run) => run.gatewayUsageRef).filter(Boolean)).size).toBe(2);
    const ordinary = runs.find((run) => run.agentId === 'ordinary')!;
    expect(ordinary.gatewayUsageRef).toBeUndefined();
    expect(ordinary.sources).toEqual([expect.objectContaining({ sourceType: 'runtime_trace' })]);
    expect(await readFile(join(f.host.root, 'runs.json'), 'utf8')).not.toContain('TEST-secret');
  });

  it('keeps paid preparation held during recovery by a second runtime', async () => {
    const f = await fixture();
    const other = f.create();
    f.connector.configureGatewayProvider.mockImplementationOnce(async (input) => {
      await other.reconcile();
      expect((await f.metadata.readPendingHostLaunches()).map((row) => row.memberName)).toEqual([
        'team-lead',
      ]);
      expect(input.providerId).toBeTruthy();
      const providerId = input.providerId!;
      return { providerId, modelRoute: buildOpenCodeGatewayModelRoute({ ...input, providerId }) };
    });
    const dispatch = vi.fn(async () => f.creation());
    await f.runtime.operations(f.operation(), dispatch);
    expect(dispatch).toHaveBeenCalledOnce();
    const pending = await f.metadata.readPendingHostLaunches();
    expect(pending).toHaveLength(3);
    expect(pending.every((row) => row.hostDispatched)).toBe(true);
  });

  it('keeps ordinary preparation held during recovery by a second runtime', async () => {
    const f = await fixture();
    const other = f.create();
    const request = f.operation();
    request.payload = {
      preparationId: 'TEST-preparation',
      draft: {
        ...f.draft,
        savedSettings: { cwd: f.host.root, providerId: 'anthropic', model: f.models.ordinary },
        members: [],
      },
    };
    const snapshot = f.metadata.snapshotHostLaunch.bind(f.metadata);
    vi.spyOn(f.metadata, 'snapshotHostLaunch').mockImplementationOnce(async (input) => {
      const id = await snapshot(input);
      await other.reconcile();
      expect((await f.metadata.readPendingHostLaunches()).map((row) => row.id)).toEqual([id]);
      return id;
    });
    const dispatch = vi.fn(async () => f.creation());
    await f.runtime.operations(request, dispatch);
    expect(dispatch).toHaveBeenCalledOnce();
    expect(await f.metadata.reconcileRuns([])).toEqual([
      expect.objectContaining({ agentName: 'team-lead', fundingSource: 'other' }),
    ]);
  });

  it('replays a completed command after stop without reopening funding or runtime receipts', async () => {
    const f = await fixture();
    const request = f.operation();
    await f.runtime.operations(request, async () => f.creation());
    for (const memberId of ['lead', 'alice', 'ordinary']) f.stopped.add(memberId);
    await f.runtime.reconcile();
    expect(await f.metadata.readPendingHostLaunches()).toHaveLength(0);
    const before = await f.metadata.readHostOperation(
      'TEST-owner',
      request.contextId,
      'launch',
      request.commandId
    );
    expect(before.every((row) => row.endedAt)).toBe(true);
    const checks = f.validate.mock.calls.length;
    const writes = f.connector.configureGatewayProvider.mock.calls.length;
    f.expire();
    const read = vi
      .spyOn(f.feature, 'readGatewayRetirementSnapshot')
      .mockRejectedValue(new Error('TEST Gateway read unavailable after completed dispatch'));
    const dispatch = vi.fn(async () => f.creation());
    await expect(f.runtime.operations(request, dispatch)).resolves.toEqual(f.creation());
    expect(dispatch).toHaveBeenCalledOnce();
    expect(read).not.toHaveBeenCalled();
    expect(f.validate).toHaveBeenCalledTimes(checks);
    expect(f.connector.configureGatewayProvider).toHaveBeenCalledTimes(writes);
    expect(
      await f.metadata.readHostOperation(
        'TEST-owner',
        request.contextId,
        'launch',
        request.commandId
      )
    ).toEqual(before);
    expect(await f.metadata.readPendingHostLaunches()).toHaveLength(0);
  });

  it.each(['runtime.open', 'team.launch.retry'] as const)(
    'retains and associates the original source when fresh %s retries proven no-allocation',
    async (method) => {
      const f = await fixture();
      const start: HostTeamOperation = {
        ...f.operation(),
        method: 'team.launch.start',
        handle: f.team.connection.handle,
        payload: { launchId: 'TEST-launch', rosterRevision: f.team.human.readRoster().revision },
      };
      const failed = {
        ...f.launch(),
        status: 'failed',
        ready: 2,
        members: f.launch().members.map((member) =>
          member.memberId !== 'alice'
            ? member
            : {
                ...member,
                attempt: {
                  ...member.attempt,
                  status: 'failed',
                  claimed: false,
                  nativeReady: false,
                  contextApplied: false,
                  everReady: false,
                  usable: false,
                  controlAvailable: false,
                  noAllocation: true,
                },
              }
        ),
      };
      await f.runtime.operations(start, async () => ({ ok: true, value: failed }));
      const before = (
        await f.metadata.readHostOperation('TEST-owner', start.contextId, 'launch', start.commandId)
      ).find((row) => row.memberName === 'alice')!;
      expect(before).toMatchObject({
        gatewayUsageRef: f.alice.gatewayUsageRef,
        hostNoAllocation: true,
        runs: [],
      });
      expect(before.endedAt).toBeTruthy();
      const checks = f.validate.mock.calls.length;
      const writes = f.connector.configureGatewayProvider.mock.calls.length;
      f.expire();
      const retry: HostTeamOperation = {
        ...start,
        method,
        commandId: 'TEST-fresh-retry',
        payload:
          method === 'runtime.open'
            ? { memberId: 'alice', expectedGeneration: '1' }
            : {
                launchId: 'TEST-launch',
                rosterRevision: f.team.human.readRoster().revision,
                attemptId: 'TEST-retry',
                memberIds: ['alice'],
              },
      };
      const other = f.create();
      const originalRead = f.readOperation.getMockImplementation()!;
      f.readOperation.mockImplementation(async (operation) =>
        operation.method === 'team.launch.start'
          ? { ok: true, value: failed }
          : originalRead(operation)
      );
      const dispatch = vi.fn(async () => {
        // Before the retry enters Host, its original start still reports the
        // proven no-allocation attempt. Recovery must not close the new hold.
        await other.reconcile();
        return {
          ok: true,
          value: f.launch(method === 'team.launch.retry' ? 'TEST-retry' : undefined),
        };
      });
      await f.runtime.operations(retry, dispatch);
      expect(dispatch).toHaveBeenCalledOnce();
      expect(f.validate).toHaveBeenCalledTimes(checks);
      expect(f.connector.configureGatewayProvider).toHaveBeenCalledTimes(writes);
      const after = (
        await f.metadata.readHostOperation('TEST-owner', start.contextId, 'launch', start.commandId)
      ).find((row) => row.id === before.id)!;
      expect(after.endedAt).toBeUndefined();
      expect(after.hostNoAllocation).toBeUndefined();
      expect(after.hostDispatchId).not.toBe(before.hostDispatchId);
      expect(after.runs).toHaveLength(1);
      expect(after.runs[0]).toMatchObject({
        agentId: 'alice',
        gatewayUsageRef: f.alice.gatewayUsageRef,
        commandId: start.commandId,
      });
      expect(
        await f.metadata.readHostOperation('TEST-owner', start.contextId, 'launch', retry.commandId)
      ).toHaveLength(0);
    }
  );

  it('does not replay a managed command until its original receipt is durable', async () => {
    const f = await fixture();
    const request = f.operation();
    await f.runtime.operations(request, async () => f.creation());
    const failure = new Error('receipt synchronization failed');
    vi.spyOn(f.metadata, 'markHostDispatched').mockRejectedValueOnce(failure);
    const dispatch = vi.fn(async () => f.creation());

    await expect(f.runtime.operations(request, dispatch)).rejects.toBe(failure);
    expect(dispatch).not.toHaveBeenCalled();

    await f.runtime.operations(request, dispatch);
    expect(dispatch).toHaveBeenCalledOnce();
  });

  it('keeps replay and exact stop readable after the subscription becomes invalid', async () => {
    const f = await fixture(),
      request = f.operation();
    await f.runtime.operations(request, async () => f.creation());
    const checks = f.validate.mock.calls.length,
      writes = f.connector.configureGatewayProvider.mock.calls.length;
    f.expire();
    await f.runtime.operations(request, async () => f.creation());
    f.stopped.add('alice');
    const stop: HostTeamOperation = {
      ...request,
      handle: f.team.connection.handle,
      method: 'runtime.stop',
      commandId: 'TEST-stop-alice',
      payload: { memberId: 'alice', expectedGeneration: '1' },
    };
    await f.runtime.operations(stop, async () => ({ ok: true, value: {} }));
    expect(f.validate).toHaveBeenCalledTimes(checks);
    expect(f.connector.configureGatewayProvider).toHaveBeenCalledTimes(writes);
    expect(await f.metadata.hasUnfinishedRuns(f.alice.gatewayUsageRef)).toBe(false);
    expect(await f.metadata.hasUnfinishedRuns(f.lead.gatewayUsageRef)).toBe(true);
    const dispatch = vi.fn(async () => f.creation());
    await expect(
      f.runtime.operations({ ...request, commandId: 'TEST-new-launch' }, dispatch)
    ).rejects.toThrow('subscription unavailable');
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('cancels only the original paid preparation without checking new funding or ending a launched member', async () => {
    const f = await fixture(),
      preparation = f.operation('team.creation.prepare');
    const snapshot = (phase: 'running' | 'cancelled' | 'not-started') => ({
      preparationId: 'TEST-preparation',
      draftDigest: 'a'.repeat(64),
      ready: false,
      probes: [
        {
          memberName: 'team-lead',
          commandId: 'TEST-lead-probe',
          model: f.models['team-lead'],
          phase,
          ok: false,
          expiresAt: Date.now() + 1000,
        },
        {
          memberName: 'alice',
          commandId: 'TEST-alice-probe',
          model: f.models.alice,
          phase,
          ok: false,
          expiresAt: Date.now() + 1000,
        },
      ],
    });
    const preparing = {
      ...snapshot('running'),
      probes: [snapshot('running').probes[0], snapshot('not-started').probes[1]],
    };
    await f.runtime.operations(preparation, async () => preparing);
    await f.runtime.operations(
      { ...preparation, method: 'team.creation.probe.read' },
      async () => preparing
    );
    expect(
      (await f.metadata.readPendingHostLaunches()).filter(
        (row) => row.host.operation === 'creation-probe'
      )
    ).toHaveLength(2);
    await f.runtime.operations(f.operation(), async () => f.creation());
    f.expire();
    const checks = f.validate.mock.calls.length,
      writes = f.connector.configureGatewayProvider.mock.calls.length;
    await f.runtime.operations(
      { ...preparation, method: 'team.creation.probe.cancel' },
      async () => ({
        ...snapshot('cancelled'),
        probes: snapshot('cancelled').probes,
      })
    );
    const rows = await f.metadata.readPendingHostLaunches();
    expect(rows).toHaveLength(3);
    expect(rows.every((row) => row.host.operation === 'launch')).toBe(true);
    expect(f.validate).toHaveBeenCalledTimes(checks);
    expect(f.connector.configureGatewayProvider).toHaveBeenCalledTimes(writes);
  });

  it('retains plain absence after a lost cancellation reply and releases only original durable terminal probes on cold recovery', async () => {
    const f = await fixture(),
      preparation = f.operation('team.creation.prepare');
    const snapshot = (phase: 'not-started' | 'cancelled') => ({
      preparationId: 'TEST-preparation',
      draftDigest: 'a'.repeat(64),
      ready: false,
      probes: ['team-lead', 'alice'].map((memberName) => ({
        memberName,
        commandId: `TEST-${memberName}-probe`,
        model: f.models[memberName as 'team-lead' | 'alice'],
        phase,
        ok: false,
        expiresAt: 0,
      })),
    });
    await f.runtime.operations(preparation, async () => snapshot('not-started'));
    const checks = f.validate.mock.calls.length,
      writes = f.connector.configureGatewayProvider.mock.calls.length;
    f.expire();
    const cancel = { ...preparation, method: 'team.creation.probe.cancel' };
    await expect(
      f.runtime.operations(cancel, async () => {
        throw new Error('TEST lost reply');
      })
    ).rejects.toThrow('TEST lost reply');
    await f.runtime.operations(cancel, async () => snapshot('not-started'));
    expect(
      (await f.metadata.readPendingHostLaunches()).filter(
        (row) => row.host.operation === 'creation-probe'
      )
    ).toHaveLength(2);
    const read = f.readOperation.getMockImplementation()!;
    f.readOperation.mockImplementation((operation) =>
      operation.method === 'team.creation.prepare'
        ? Promise.resolve(snapshot('cancelled'))
        : read(operation)
    );
    await f.create().reconcile();
    expect(
      (await f.metadata.readPendingHostLaunches()).filter(
        (row) => row.host.operation === 'creation-probe'
      )
    ).toHaveLength(0);
    expect(f.validate).toHaveBeenCalledTimes(checks);
    expect(f.connector.configureGatewayProvider).toHaveBeenCalledTimes(writes);
  });

  it.each(['never-launched', 'stopped', 'unopened'] as const)(
    'saves a new participant without a paid check and prepares the same route on capture (%s)',
    async (mode) => {
      const f = await fixture(),
        bob = await f.bind('bob');
      f.expire();
      if (mode === 'never-launched')
        f.readOperation.mockResolvedValueOnce({ ok: true, value: null });
      else if (mode === 'stopped') f.stopped.add('lead');
      else {
        const original = f.readOperation.getMockImplementation()!;
        f.readOperation.mockImplementation((operation) =>
          operation.method === 'runtime.read'
            ? Promise.resolve({
                ok: true,
                value: {
                  memberId: 'lead',
                  generation: '1',
                  phase: 'unopened',
                  custody: 'released',
                  attached: false,
                  sealed: false,
                },
              })
            : original(operation)
        );
      }
      const replacement = {
        expectedRevision: f.team.human.readRoster().revision,
        members: [
          { name: 'alice', providerId: 'opencode' as const, model: f.models.alice },
          { name: 'ordinary', providerId: 'anthropic' as const, model: f.models.ordinary },
          { name: 'bob', providerId: 'opencode' as const, model: bob.managedModelRoute! },
        ],
      };
      const request: HostTeamOperation = {
        ...f.operation(),
        handle: f.team.connection.handle,
        method: 'team.roster.replace',
        commandId: 'TEST-save-bob',
        payload: replacement,
      };
      await f.runtime.operations(request, async () => ({
        ok: true,
        value: f.team.human.replaceRoster({ ...replacement, commandId: request.commandId }),
      }));
      expect(
        f.team.human.readRoster().members.find((member) => member.name === 'bob')?.settings.model
      ).toBe(bob.managedModelRoute);
      expect(f.connector.configureGatewayProvider).not.toHaveBeenCalled();
      expect(await f.metadata.readPendingHostLaunches()).toHaveLength(0);
      f.activate();
      await f.runtime.operations(
        {
          ...request,
          method: 'team.launch.capture',
          commandId: 'TEST-capture-saved',
          payload: { initial: true },
        },
        async () => ({ ok: true, value: {} })
      );
      expect(
        f.connector.configureGatewayProvider.mock.calls.map(([input]) => input.apiKey)
      ).toEqual(['TEST-secret-team-lead', 'TEST-secret-alice', 'TEST-secret-bob']);
      expect(
        (await f.feature.listGatewayBindings('sandbox')).find(
          (binding) => binding.memberName === 'bob'
        )?.gatewayUsageRef
      ).toBe(bob.gatewayUsageRef);
    }
  );

  it.each(['before-removal', 'after-removal'] as const)(
    'retires only a replacement candidate captured before the confirmed removal (%s)',
    async (timing) => {
      const f = await fixture({ savedDrafts: true });
      const payload = {
        expectedRevision: f.team.human.readRoster().revision,
        members: [{ name: 'ordinary', providerId: 'anthropic' as const, model: f.models.ordinary }],
      };
      const commandId = 'TEST-remove-with-replacement';
      vi.useFakeTimers({ toFake: ['Date'] });
      try {
        vi.setSystemTime(new Date('2030-01-01T00:00:01.000Z'));
        const removed =
          timing === 'after-removal'
            ? f.team.human.replaceRoster({ commandId, ...payload })
            : undefined;
        vi.setSystemTime(
          new Date(
            timing === 'before-removal' ? '2030-01-01T00:00:00.000Z' : '2030-01-01T00:00:02.000Z'
          )
        );
        const replacement = await f.feature.bindManagedGetTokMember(
          {
            teamName: 'sandbox',
            memberName: 'alice',
            profileId: f.alice.profileId,
            apiKey: 'TEST-pending-B',
          },
          { ...f.alice.managed!, bindingId: 'TEST-pending-B', keyId: '3', revision: 2 },
          'TEST-live-editor',
          { gatewayUsageRef: f.alice.gatewayUsageRef, boundAt: f.alice.boundAt },
          undefined,
          'https://gateway.test',
          f.team.key
        );
        const before = await f.feature.readGatewayRetirementSnapshot();
        expect(
          before.bindings.find((row) => row.memberName === 'alice')?.draftChange?.previous
            ?.gatewayUsageRef
        ).toBe(f.alice.gatewayUsageRef);
        // The exact retained saved source remains eligible while its draft owns it.
        await f.feature.markRuntimeArtifactActive(f.alice.gatewayUsageRef);
        const request: HostTeamOperation = {
          ...f.operation(),
          handle: f.team.connection.handle,
          commandId,
          method: removed ? 'team.roster.lookup' : 'team.roster.replace',
          payload: removed ? { expected: payload } : payload,
        };
        vi.setSystemTime(new Date('2030-01-01T00:00:03.000Z'));
        await f.runtime.operations(request, async () => ({
          ok: true,
          value: removed ?? f.team.human.replaceRoster({ commandId, ...payload }),
        }));
        const after = await f.feature.readGatewayRetirementSnapshot();
        const retained = timing === 'after-removal';
        expect(after.bindings.some((row) => row.memberName === 'alice')).toBe(retained);
        for (const ref of [f.alice.gatewayUsageRef, replacement.gatewayUsageRef])
          expect(after.sources.find((row) => row.gatewayUsageRef === ref)?.hasActiveBinding).toBe(
            retained
          );
        expect(
          after.sources.find((row) => row.gatewayUsageRef === f.alice.gatewayUsageRef)
            ?.hasRuntimeArtifact
        ).toBe(true);
      } finally {
        vi.useRealTimers();
      }
    }
  );

  it('does not retire a rebound member on an older remove lookup after remove, restore and remove', async () => {
    const f = await fixture();
    const initial = f.team.human.readRoster();
    const withoutAlice = [
      { name: 'ordinary', providerId: 'anthropic' as const, model: f.models.ordinary },
    ];
    const firstPayload = { expectedRevision: initial.revision, members: withoutAlice };
    const first = f.team.human.replaceRoster({ commandId: 'TEST-remove-one', ...firstPayload });
    const restored = f.team.human.replaceRoster({
      commandId: 'TEST-restore-alice',
      expectedRevision: first.revision,
      members: initial.members
        .filter((member) => member.role !== 'lead')
        .map(({ name, settings }) => ({ name, ...settings })),
    });
    const aliceId = f.team.human
      .readRoster()
      .members.find((member) => member.name === 'alice')!.memberId;
    expect(aliceId).toBe(initial.members.find((member) => member.name === 'alice')!.memberId);
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2030-01-01T00:00:00.000Z'));
      const rebound = await f.feature.bindManagedGetTokMember(
        {
          teamName: 'sandbox',
          memberName: 'alice',
          profileId: f.alice.profileId,
          apiKey: 'TEST-rebound-secret',
        },
        { ...f.alice.managed!, bindingId: 'TEST-rebound-alice', keyId: '3', revision: 2 },
        undefined,
        { gatewayUsageRef: f.alice.gatewayUsageRef, boundAt: f.alice.boundAt },
        undefined,
        'https://gateway.test'
      );
      vi.setSystemTime(new Date('2030-01-01T00:00:01.000Z'));
      const saved = f.team.human.replaceRoster({
        commandId: 'TEST-save-rebound-model',
        expectedRevision: restored.revision,
        members: [
          ...withoutAlice,
          { name: 'alice', providerId: 'opencode', model: rebound.managedModelRoute! },
        ],
      });
      const secondPayload = { expectedRevision: saved.revision, members: withoutAlice };
      const second = f.team.human.replaceRoster({ commandId: 'TEST-remove-two', ...secondPayload });
      const lookup = (commandId: string, expected: typeof firstPayload) => ({
        ...f.operation(),
        handle: f.team.connection.handle,
        method: 'team.roster.lookup',
        commandId,
        payload: { expected },
      });
      await f.runtime.operations(lookup('TEST-remove-one', firstPayload), async () => ({
        ok: true,
        value: first,
      }));
      expect(await f.feature.listGatewayBindings('sandbox')).toContainEqual(
        expect.objectContaining({ memberName: 'alice', gatewayUsageRef: rebound.gatewayUsageRef })
      );
      await f.runtime.operations(lookup('TEST-remove-two', secondPayload), async () => ({
        ok: true,
        value: second,
      }));
      expect((await f.feature.listGatewayBindings('sandbox')).map((row) => row.memberName)).toEqual(
        ['team-lead']
      );
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(['ack', 'lost-ack', 'lost-ack-rebound', 'lost-ack-later-edit'] as const)(
    'retires only a confirmed removed member without ending unproven runtime custody (%s)',
    async (mode) => {
      const f = await fixture();
      await f.runtime.operations(f.operation(), async () => f.creation());
      f.expire();
      const replacement = {
        expectedRevision: f.team.human.readRoster().revision,
        members: [{ name: 'ordinary', providerId: 'anthropic' as const, model: f.models.ordinary }],
      };
      const request: HostTeamOperation = {
        ...f.operation(),
        handle: f.team.connection.handle,
        method: 'team.roster.replace',
        commandId: 'TEST-direct-remove',
        payload: replacement,
      };
      f.readOperation.mockResolvedValueOnce({ ok: true, value: null });
      const checks = f.validate.mock.calls.length;
      const dispatch = vi.fn(async () => {
        const value = f.team.human.replaceRoster({ ...replacement, commandId: request.commandId });
        return mode === 'ack'
          ? { ok: true, value }
          : { ok: false, code: 'hold', outcome: 'unknown' };
      });
      await f.runtime.operations(request, dispatch);
      if (mode !== 'ack') {
        expect(await f.feature.listGatewayBindings('sandbox')).toHaveLength(2);
        if (mode === 'lost-ack-rebound') {
          f.activate();
          await f.feature.bindManagedGetTokMember(
            {
              teamName: 'sandbox',
              memberName: 'alice',
              profileId: f.alice.profileId,
              apiKey: 'TEST-replacement-after-removal',
            },
            {
              ...f.alice.managed!,
              bindingId: 'TEST-replacement-after-removal',
              keyId: '3',
              revision: 2,
            },
            undefined,
            { gatewayUsageRef: f.alice.gatewayUsageRef, boundAt: f.alice.boundAt },
            undefined,
            'https://gateway.test'
          );
          f.expire();
        }
        if (mode === 'lost-ack-later-edit') {
          const current = f.team.human.readRoster();
          f.team.human.replaceRoster({
            commandId: 'TEST-unrelated-later-edit',
            expectedRevision: current.revision,
            members: [
              ...current.members
                .filter((member) => member.role !== 'lead')
                .map(({ name, settings }) => ({ name, ...settings })),
              { name: 'bob', providerId: 'anthropic', model: f.models.ordinary },
            ],
          });
        }
        const value = f.team.human.lookupRoster(request.commandId, replacement);
        expect(value).not.toBeNull();
        await f.runtime.operations(
          { ...request, method: 'team.roster.lookup', payload: { expected: replacement } },
          async () => ({ ok: true, value })
        );
      }
      expect(dispatch).toHaveBeenCalledOnce();
      const remaining = await f.feature.listGatewayBindings('sandbox');
      expect(remaining.map((row) => row.memberName).sort()).toEqual(
        mode === 'lost-ack-rebound' ? ['alice', 'team-lead'] : ['team-lead']
      );
      if (mode === 'lost-ack-rebound')
        expect(remaining.find((row) => row.memberName === 'alice')?.managed?.bindingId).toBe(
          'TEST-replacement-after-removal'
        );
      expect(await f.metadata.hasUnfinishedRuns(f.alice.gatewayUsageRef)).toBe(true);
      expect(await f.feature.listGatewayUsageSources()).toContainEqual(
        expect.objectContaining({
          gatewayUsageRef: f.alice.gatewayUsageRef,
          hasActiveBinding: false,
          hasRuntimeArtifact: true,
        })
      );
      expect(f.validate).toHaveBeenCalledTimes(checks + (mode === 'lost-ack-rebound' ? 1 : 0));
    }
  );

  it.each([
    'ack',
    'lost-ack',
    'different-generation',
    'stopped',
    'unopened',
    'recovery-failure',
  ] as const)(
    'prepares only the owned live project roster and retains its exact capture (%s)',
    async (mode) => {
      const f = await fixture();
      const bob = await f.bind('bob');
      const baseline = f.team.human.readRoster();
      const savedSettings = {
        ...baseline.savedSettings!,
        providerId: 'anthropic' as const,
        model: f.models.ordinary,
        projectContextMode: 'per_project' as const,
        syncModelsWithLead: false,
      };
      const authoredMembers = [
        { name: 'alice', providerId: 'opencode' as const, model: f.models.alice },
        { name: 'ordinary', providerId: 'anthropic' as const, model: f.models.ordinary },
      ];
      f.team.human.replaceRoster({
        commandId: 'TEST-mixed-project-definition',
        expectedRevision: baseline.revision,
        savedSettings,
        members: authoredMembers,
      });
      const child = f.host.addTeam({
        name: 'sandbox-project',
        projectContext: {
          logicalHandleId: f.team.connection.handle.handleId,
          projectPath: f.host.root,
          workContextId: 'TEST-project-execution',
        },
        savedSettings,
        members: f.team.human.readRoster().members.map(({ memberId, name, role, settings }) => ({
          memberId,
          name,
          role,
          ...(settings ? { settings } : {}),
        })),
      });
      const replacement = {
        expectedRevision: f.team.human.readRoster().revision,
        members: [
          ...authoredMembers,
          { name: 'bob', providerId: 'opencode' as const, model: bob.managedModelRoute! },
        ],
      };
      const request: HostTeamOperation = {
        ...f.operation(),
        method: 'team.roster.replace',
        commandId: 'TEST-project-live-add',
        handle: f.team.connection.handle,
        payload: replacement,
      };
      const initial = f.launch();
      const childLaunch = {
        ...initial,
        rosterRevision: child.human.readRoster().revision,
        members: initial.members.map((member) => ({
          ...member,
          binding: { ...member.binding, teamId: child.binding.teamId },
        })),
      };
      const viewMembers = [
        {
          memberId: 'lead',
          label: 'team-lead',
          role: 'lead' as const,
          selected: {
            provider: 'claude',
            workspace: f.host.root,
            model: f.models.ordinary,
            capabilities: ['model'],
          },
        },
        {
          memberId: 'alice',
          label: 'alice',
          role: 'member' as const,
          selected: {
            provider: 'opencode',
            workspace: f.host.root,
            model: f.models.alice,
            capabilities: ['model'],
          },
        },
        {
          memberId: 'ordinary',
          label: 'ordinary',
          role: 'member' as const,
          selected: {
            provider: 'claude',
            workspace: f.host.root,
            model: f.models.ordinary,
            capabilities: ['model'],
          },
        },
      ];
      let originalReceipt: ReturnType<typeof f.team.human.replaceRoster> | undefined;
      let capturedBinding: ReturnType<typeof f.binding> | undefined;
      let lookupAvailable = mode !== 'lost-ack';
      const inactive = mode === 'stopped' || mode === 'unopened';
      f.readOperation.mockImplementation(async (operation) => {
        if (operation.method === 'team.launch.configuration.read') {
          if (operation.handle?.handleId === request.handle?.handleId)
            return { ok: true, value: null };
          expect(operation.handle).toEqual(child.connection.handle);
          return { ok: true, value: { launch: childLaunch, members: viewMembers } };
        }
        if (operation.method === 'runtime.read') {
          expect(operation.handle).toEqual(child.connection.handle);
          const payload = operation.payload as { memberId: string; expectedGeneration: string };
          return {
            ok: true,
            value: {
              memberId: payload.memberId,
              generation: payload.expectedGeneration,
              phase: mode === 'stopped' ? 'closed' : mode === 'unopened' ? 'unopened' : 'allocated',
              custody: inactive ? 'released' : 'owned',
              attached: !inactive,
              sealed: mode === 'stopped',
            },
          };
        }
        return lookupAvailable && originalReceipt
          ? { ok: true, value: originalReceipt }
          : { ok: false, code: 'hold', outcome: 'unknown' };
      });
      if (inactive) f.expire();
      const dispatch = vi.fn(async (observe?: HostRosterCaptureObserver) => {
        originalReceipt = f.team.human.replaceRoster({
          ...replacement,
          commandId: request.commandId,
        });
        const childReceipt = child.human.replaceRoster({
          ...replacement,
          expectedRevision: childLaunch.rosterRevision,
          commandId: 'TEST-child-live-add',
        });
        childLaunch.rosterRevision = childReceipt.revision;
        if (inactive) return { ok: true, value: originalReceipt };
        expect(f.connector.configureGatewayProvider).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ apiKey: 'TEST-secret-bob' }),
          expect.anything(),
          expect.any(Function)
        );
        const memberId = child.human
          .readRoster()
          .members.find((member) => member.name === 'bob')!.memberId;
        const modelProviderId = bob.managedModelRoute!.split('/')[0];
        capturedBinding = {
          ...f.binding(memberId, 'TEST-live-original-generation'),
          teamId: child.binding.teamId,
        };
        expect(observe).toBeDefined();
        await observe!(
          {
            schemaVersion: 1,
            commandId: 'TEST-child-live-add',
            teamId: child.binding.teamId,
            requestDigest: 'a'.repeat(64),
            expectedRevision: 'b'.repeat(64),
            launchId: childLaunch.launchId,
            sourceCaptureDigest: 'c'.repeat(64),
            captureDigest: 'd'.repeat(64),
            runtimeBinding: capturedBinding,
            target: {
              memberId,
              name: 'bob',
              provider: 'opencode',
              modelProviderId,
              modelId: bob.managed!.modelId,
              workspace: f.host.root,
              optionsDigest: 'e'.repeat(64),
              configurationDigest: 'f'.repeat(64),
            },
          },
          child.connection.handle
        );
        const beforeContinuation = await f.metadata.readPendingHostLaunches();
        expect(beforeContinuation).toHaveLength(1);
        expect(beforeContinuation[0]).toMatchObject({
          gatewayUsageRef: bob.gatewayUsageRef,
          hostCapturedBinding: capturedBinding,
          hostHandleId: child.connection.handle.handleId,
          runs: [],
        });
        childLaunch.members.push({
          ...initial.members[0],
          memberId,
          binding: {
            ...capturedBinding,
            generation:
              mode === 'different-generation'
                ? 'TEST-later-generation'
                : capturedBinding.generation,
          },
        });
        childLaunch.ready++;
        childLaunch.expected++;
        viewMembers.push({
          memberId,
          label: 'bob',
          role: 'member',
          selected: {
            provider: 'opencode',
            workspace: f.host.root,
            model: bob.managedModelRoute!,
            capabilities: ['model'],
          },
        });
        if (mode === 'recovery-failure')
          vi.spyOn(f.metadata, 'readPendingHostLaunches').mockRejectedValueOnce(
            new Error('TEST follow-up recovery unavailable')
          );
        return mode === 'lost-ack'
          ? { ok: false, code: 'hold', outcome: 'unknown' }
          : { ok: true, value: originalReceipt };
      });
      const result = await f.runtime.operations(request, dispatch);
      if (mode === 'recovery-failure') {
        expect(result).toEqual({ ok: true, value: originalReceipt });
        expect(f.recoveryFailure).toHaveBeenCalled();
      }
      expect(dispatch).toHaveBeenCalledOnce();
      if (inactive) {
        expect(f.connector.configureGatewayProvider).not.toHaveBeenCalled();
        expect(await f.metadata.readPendingHostLaunches()).toEqual([]);
        return;
      }
      if (mode === 'lost-ack') {
        expect((await f.metadata.readPendingHostLaunches())[0].runs).toEqual([]);
        lookupAvailable = true;
        await f.create().reconcile();
      }
      const rows = await f.metadata.readPendingHostLaunches();
      expect(rows).toHaveLength(1);
      expect(rows[0].hostCapturedBinding).toEqual(capturedBinding);
      if (mode === 'different-generation') expect(rows[0].runs).toEqual([]);
      else expect(rows[0].hostBindings).toEqual([capturedBinding]);
    }
  );

  it('refuses a stale member route before paid dispatch without borrowing the lead key', async () => {
    const f = await fixture(),
      request = f.operation();
    const draft = structuredClone(f.draft);
    draft.members[0].memberSettings.model = f.models['team-lead'];
    request.payload = { preparationId: 'TEST-preparation', draft };
    const dispatch = vi.fn(async () => f.creation());
    await expect(f.runtime.operations(request, dispatch)).rejects.toThrow('saved gateway route');
    expect(dispatch).not.toHaveBeenCalled();
    expect(await f.metadata.readPendingHostLaunches()).toHaveLength(0);
    expect(
      f.connector.configureGatewayProvider.mock.calls.every(
        ([input]) => input.apiKey !== 'TEST-secret-alice'
      )
    ).toBe(true);
  });

  it.each(['unknown', 'wrong-command', 'wrong-revision'] as const)(
    'never attaches an unrelated runtime to an unconfirmed roster mutation (%s)',
    async (outcome) => {
      const f = await fixture();
      const replacement = await f.feature.bindManagedGetTokMember(
        {
          teamName: 'sandbox',
          memberName: 'alice',
          profileId: f.alice.profileId,
          apiKey: 'TEST-new-alice-source',
        },
        { ...f.alice.managed!, bindingId: 'TEST-new-alice-binding', keyId: '3', revision: 2 },
        undefined,
        { gatewayUsageRef: f.alice.gatewayUsageRef, boundAt: f.alice.boundAt },
        undefined,
        'https://gateway.test'
      );
      const revision = f.team.human.readRoster().revision;
      const request: HostTeamOperation = {
        ...f.operation(),
        handle: f.team.connection.handle,
        method: 'team.roster.replace',
        commandId: 'TEST-uncertain-roster',
        payload: {
          expectedRevision: revision,
          members: [
            { name: 'alice', providerId: 'opencode', model: replacement.managedModelRoute! },
            { name: 'ordinary', providerId: 'anthropic', model: f.models.ordinary },
          ],
        },
      };
      // The original Host still exposes the preceding Alice generation. This
      // observation cannot prove the outcome or allocation of the new command.
      const result =
        outcome === 'unknown'
          ? { ok: false, code: 'hold', outcome: 'unknown' }
          : {
              ok: true,
              value: {
                commandId: outcome === 'wrong-command' ? 'TEST-other-command' : request.commandId,
                revision: outcome === 'wrong-revision' ? 'f'.repeat(64) : revision,
              },
            };
      const dispatch = vi.fn(async () => result);
      expect(await f.runtime.operations(request, dispatch)).toEqual(result);
      expect(dispatch).toHaveBeenCalledOnce();
      const rows = await f.metadata.readPendingHostLaunches();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        memberName: 'alice',
        gatewayUsageRef: replacement.gatewayUsageRef,
        hostDispatched: true,
        runs: [],
      });
    }
  );

  it('recovers Host launch receipts even when pending purge enumeration fails', async () => {
    const f = await fixture();
    const request: HostTeamOperation = {
      ...f.operation(),
      handle: f.team.connection.handle,
      method: 'team.launch.start',
      payload: { launchId: 'TEST-launch', rosterRevision: f.team.human.readRoster().revision },
    };
    await expect(
      f.runtime.operations(request, async () => {
        throw new Error('TEST lost ACK');
      })
    ).rejects.toThrow('lost ACK');
    expect(await f.metadata.readPendingHostLaunches()).toHaveLength(3);
    const purge = vi
      .spyOn(f.feature, 'listPendingTeamPurgeRetirements')
      .mockRejectedValueOnce(new Error('TEST purge enumeration unavailable'));
    const failures = f.recoveryFailure.mock.calls.length;
    await f.create().reconcile();
    expect(purge).toHaveBeenCalledOnce();
    expect(f.recoveryFailure).toHaveBeenCalledTimes(failures + 1);
    const rows = await f.metadata.readPendingHostLaunches();
    expect(rows).toHaveLength(3);
    expect(rows.every((row) => row.runs.length === 1)).toBe(true);
  });

  it('holds lost acknowledgements and never attaches a later generation during recovery', async () => {
    const f = await fixture(),
      request: HostTeamOperation = {
        ...f.operation(),
        handle: f.team.connection.handle,
        method: 'team.launch.start',
        payload: { launchId: 'TEST-launch', rosterRevision: f.team.human.readRoster().revision },
      };
    await expect(
      f.runtime.operations(request, async () => {
        throw new Error('TEST lost ACK');
      })
    ).rejects.toThrow('lost ACK');
    expect(await f.metadata.readPendingHostLaunches()).toHaveLength(3);
    const later = f.launch();
    later.admission = { ...later.admission, commandId: 'TEST-another-start-command' };
    f.readOperation.mockImplementation(async () => ({ ok: true, value: later }));
    await f.create().reconcile();
    expect((await f.metadata.readPendingHostLaunches()).every((row) => row.runs.length === 0)).toBe(
      true
    );
    later.admission = { ...later.admission, commandId: 'TEST-command' };
    for (const member of later.members) member.binding.generation = 'later-generation';
    f.readOperation.mockImplementation(async () => ({ ok: true, value: later }));
    await f.create().reconcile();
    expect((await f.metadata.readPendingHostLaunches()).every((row) => row.runs.length === 0)).toBe(
      true
    );
    const unallocated = {
      ...later,
      members: later.members.map((member) => ({
        ...member,
        binding: null,
        attempt: {
          ...member.attempt,
          claimed: false,
          status: 'skipped',
          nativeReady: false,
          contextApplied: false,
          everReady: false,
          usable: false,
          controlAvailable: false,
          noAllocation: true,
        },
      })),
    };
    f.readOperation.mockImplementation(async (operation) =>
      operation.method === 'runtime.read'
        ? { ok: false, code: 'hold', outcome: 'unknown' }
        : { ok: true, value: unallocated }
    );
    await f.create().reconcile();
    const held = await f.metadata.readPendingHostLaunches();
    expect(held).toHaveLength(3);
    expect(held.every((row) => row.runs.length === 0)).toBe(true);
    f.readOperation.mockImplementation(async (operation) =>
      operation.method === 'runtime.read'
        ? { ok: false, code: 'hold', outcome: 'unknown' }
        : { ok: true, value: f.launch() }
    );
    await f.create().reconcile();
    expect((await f.metadata.readPendingHostLaunches()).every((row) => row.runs.length === 1)).toBe(
      true
    );
    expect(await f.metadata.hasUnfinishedRuns(f.alice.gatewayUsageRef)).toBe(true);
  });

  it('releases a newly published dispatch marker after directory-sync failure before any Host call', async () => {
    const f = await fixture();
    const mark = f.metadata.markHostDispatched.bind(f.metadata);
    vi.spyOn(f.metadata, 'markHostDispatched').mockImplementationOnce(async (ids, dispatchId) => {
      const originalOpen = fs.open.bind(fs);
      const open = vi.spyOn(fs, 'open').mockImplementation(async (file, flags, mode) => {
        if (String(file) === f.host.root)
          throw Object.assign(new Error('TEST marker directory EIO'), { code: 'EIO' });
        return originalOpen(file, flags, mode);
      });
      try {
        return await mark(ids, dispatchId);
      } finally {
        open.mockRestore();
      }
    });
    const dispatch = vi.fn(async () => f.creation());
    await expect(f.runtime.operations(f.operation(), dispatch)).rejects.toThrow(
      'marker directory EIO'
    );
    expect(dispatch).not.toHaveBeenCalled();
    expect(await f.metadata.readPendingHostLaunches()).toEqual([]);
    await f.create().reconcile();
    expect(await f.metadata.hasUnfinishedRuns(f.alice.gatewayUsageRef)).toBe(false);
    f.expire();
    await expect(f.runtime.operations(f.operation(), dispatch)).rejects.toThrow(
      'subscription unavailable'
    );
    expect(dispatch).not.toHaveBeenCalled();
  });

  it.each(['throw', 'result'] as const)(
    'retries exact cleanup after a no-dispatch storage failure (%s)',
    async (mode) => {
      const f = await fixture();
      const cleanup = vi
        .spyOn(f.metadata, 'abortUnspawnedLaunch')
        .mockRejectedValueOnce(new Error('TEST cleanup write unavailable'));
      const dispatch = async () => {
        if (mode === 'throw') throw new BackendRoutingError('forbidden', 'not-dispatched');
        return { ok: false, code: 'forbidden', outcome: 'not-dispatched' };
      };
      const result = f.runtime.operations(f.operation(), dispatch);
      if (mode === 'throw') await expect(result).rejects.toThrow();
      else await expect(result).resolves.toMatchObject({ outcome: 'not-dispatched' });
      expect(cleanup).toHaveBeenCalledTimes(4);
      expect(
        cleanup.mock.calls.every(
          ([, outcome, dispatchId]) =>
            outcome === 'not-dispatched' && typeof dispatchId === 'string'
        )
      ).toBe(true);
      expect(await f.metadata.readPendingHostLaunches()).toEqual([]);
      f.expire();
      const retry = vi.fn(async () => f.creation());
      await expect(f.runtime.operations(f.operation(), retry)).rejects.toThrow(
        'subscription unavailable'
      );
      expect(retry).not.toHaveBeenCalled();
    }
  );

  it('reports persistent no-dispatch cleanup failure and retains unknown prior attempts', async () => {
    const f = await fixture();
    const cleanup = vi
      .spyOn(f.metadata, 'abortUnspawnedLaunch')
      .mockRejectedValue(new Error('TEST persistent write failure'));
    await expect(
      f.runtime.operations(f.operation(), async () => ({ ok: false, outcome: 'not-dispatched' }))
    ).rejects.toThrow('preparation cleanup failed');
    expect(cleanup).toHaveBeenCalledTimes(6);
    expect(f.recoveryFailure).toHaveBeenCalled();
    expect(await f.metadata.readPendingHostLaunches()).toHaveLength(3);
  });

  it('releases a definitive first no-dispatch but retains earlier unknown work through a failed retry', async () => {
    const absent = await fixture(),
      original = absent.operation();
    await expect(
      absent.runtime.operations(original, async () => {
        throw new BackendRoutingError('forbidden', 'not-dispatched');
      })
    ).rejects.toThrow();
    expect(await absent.metadata.readPendingHostLaunches()).toHaveLength(0);
    absent.expire();
    const retry = vi.fn(async () => absent.creation());
    await expect(absent.runtime.operations(original, retry)).rejects.toThrow(
      'subscription unavailable'
    );
    expect(retry).not.toHaveBeenCalled();
    const unknown = await fixture(),
      request = unknown.operation();
    await expect(
      unknown.runtime.operations(request, async () => {
        throw new BackendRoutingError('unavailable', 'unknown');
      })
    ).rejects.toThrow();
    await expect(
      unknown.runtime.operations(request, async () => {
        throw new BackendRoutingError('forbidden', 'not-dispatched');
      })
    ).rejects.toThrow();
    expect(await unknown.metadata.readPendingHostLaunches()).toHaveLength(3);
  });

  it.each(['throw', 'result'] as const)(
    'keeps a prior unknown dispatch when an overlapping retry returns no-dispatch (%s)',
    async (mode) => {
      const f = await fixture();
      let tail = Promise.resolve();
      let entered = 0;
      let releaseFirst!: () => void;
      let releaseBoth!: () => void;
      const firstEntered = new Promise<void>((resolve) => {
        releaseFirst = resolve;
      });
      const both = new Promise<void>((resolve) => {
        releaseBoth = resolve;
      });
      const runtime = f.create(async (_team, action) => {
        const previous = tail;
        let release!: () => void;
        tail = new Promise<void>((resolve) => {
          release = resolve;
        });
        if (++entered === 1) releaseFirst();
        else releaseBoth();
        await both;
        await previous;
        try {
          return await action();
        } finally {
          release();
        }
      });
      const request = f.operation();
      const first = runtime.operations(request, async () => {
        throw new BackendRoutingError('unavailable', 'unknown');
      });
      const firstOutcome = Promise.allSettled([first]);
      await firstEntered;
      const second = runtime.operations(request, async () => {
        if (mode === 'throw') throw new BackendRoutingError('forbidden', 'not-dispatched');
        return { ok: false, code: 'hold', outcome: 'not-dispatched' };
      });
      const [[initial], [retry]] = await Promise.all([firstOutcome, Promise.allSettled([second])]);
      expect(initial.status).toBe('rejected');
      expect(retry.status).toBe(mode === 'throw' ? 'rejected' : 'fulfilled');
      const pending = await f.metadata.readPendingHostLaunches();
      expect(pending).toHaveLength(3);
      expect(pending.every((row) => row.hostDispatched && !row.endedAt)).toBe(true);
      expect(f.connector.configureGatewayProvider).toHaveBeenCalledTimes(2);
    }
  );

  it('rejects a queued replay when the original dispatch marker is cleared', async () => {
    const f = await fixture();
    let tail = Promise.resolve();
    let entered = 0;
    let signalFirstDispatch!: () => void;
    let signalSecondQueued!: () => void;
    const firstDispatch = new Promise<void>((resolve) => {
      signalFirstDispatch = resolve;
    });
    const secondQueued = new Promise<void>((resolve) => {
      signalSecondQueued = resolve;
    });
    const runtime = f.create(async (_team, action) => {
      const previous = tail;
      let release!: () => void;
      tail = new Promise<void>((resolve) => {
        release = resolve;
      });
      if (++entered === 2) signalSecondQueued();
      await previous;
      try {
        return await action();
      } finally {
        release();
      }
    });
    const request = f.operation();
    const first = runtime.operations(request, async () => {
      signalFirstDispatch();
      await secondQueued;
      throw new BackendRoutingError('forbidden', 'not-dispatched');
    });
    const firstOutcome = Promise.allSettled([first]);
    await firstDispatch;
    const dispatch = vi.fn(async () => f.creation());
    const second = runtime.operations(request, dispatch);
    const [[initial], [replay]] = await Promise.all([firstOutcome, Promise.allSettled([second])]);
    expect(initial.status).toBe('rejected');
    expect(replay).toMatchObject({
      status: 'rejected',
      reason: expect.objectContaining({
        message: 'The original Host dispatch is no longer retained.',
      }),
    });
    expect(dispatch).not.toHaveBeenCalled();
    expect(await f.metadata.readPendingHostLaunches()).toHaveLength(0);
  });

  it.each(['runtime.open', 'team.launch.retry'] as const)(
    'keeps the original generation and source under a fresh %s command',
    async (method) => {
      const f = await fixture();
      await f.runtime.operations(f.operation(), async () => f.creation());
      await f.feature.bindManagedGetTokMember(
        {
          teamName: 'sandbox',
          memberName: 'alice',
          profileId: f.alice.profileId,
          apiKey: 'TEST-rebound-secret',
        },
        { ...f.alice.managed!, bindingId: 'TEST-rebound', keyId: '3', revision: 2 },
        undefined,
        { gatewayUsageRef: f.alice.gatewayUsageRef, boundAt: f.alice.boundAt },
        undefined,
        'https://gateway.test'
      );
      f.expire();
      const before = await f.metadata.readPendingHostLaunches(),
        checks = f.validate.mock.calls.length,
        writes = f.connector.configureGatewayProvider.mock.calls.length;
      const request: HostTeamOperation = {
        ...f.operation(),
        handle: f.team.connection.handle,
        method,
        commandId: 'TEST-another-open',
        payload:
          method === 'runtime.open'
            ? { memberId: 'alice', expectedGeneration: '1' }
            : {
                launchId: 'TEST-launch',
                rosterRevision: f.team.human.readRoster().revision,
                attemptId: 'TEST-retry',
                memberIds: ['alice'],
              },
      };
      const dispatch = vi.fn(async () => ({ ok: true, value: f.launch() }));
      await f.runtime.operations(request, dispatch);
      expect(dispatch).toHaveBeenCalledOnce();
      expect(f.validate).toHaveBeenCalledTimes(checks);
      expect(f.connector.configureGatewayProvider).toHaveBeenCalledTimes(writes);
      expect(await f.metadata.readPendingHostLaunches()).toEqual(before);
      const alice = (await f.metadata.reconcileRuns([])).filter((run) => run.agentId === 'alice');
      expect(alice).toHaveLength(1);
      expect(alice[0]).toMatchObject({
        gatewayUsageRef: f.alice.gatewayUsageRef,
        commandId: 'TEST-command',
      });
      expect(await f.metadata.hasUnfinishedRuns(f.alice.gatewayUsageRef)).toBe(true);
    }
  );

  it.each(['restart', 'restore'] as const)(
    'attributes only the exact selected %s generation to its member source',
    async (mode) => {
      const f = await fixture();
      await f.runtime.operations(f.operation(), async () => f.creation());
      const request: HostTeamOperation = {
        ...f.operation(),
        handle: f.team.connection.handle,
        commandId: 'TEST-' + mode,
        method: mode === 'restart' ? 'team.member.action.execute' : 'runtime.restore',
        payload:
          mode === 'restart'
            ? {
                launchId: 'TEST-launch',
                rosterRevision: f.team.human.readRoster().revision,
                memberId: 'alice',
                expectedGeneration: '1',
                action: 'restart',
              }
            : {
                memberId: 'alice',
                expectedGeneration: '1',
                reference: 'cp1-' + 'b'.repeat(64),
                resumeId: 'TEST-resume',
              },
      };
      const originalRead = f.readOperation.getMockImplementation()!;
      const selected = f.launch();
      selected.members[1].binding.generation = 'selected-' + mode;
      selected.members[1].attempt.startedAtMs += 1000;
      const action = {
        commandId: request.commandId,
        launchId: 'TEST-launch',
        rosterRevision: f.team.human.readRoster().revision,
        memberId: 'alice',
        action: 'restart',
        allocation: 'runtime',
        sourceGeneration: '1',
        selectedGeneration: 'selected-' + mode,
        stage: 'selected',
        current: true,
        source: {
          availability: 'observed',
          generation: '1',
          phase: 'closed',
          custody: 'released',
          attached: false,
        },
        selected: {
          availability: 'observed',
          generation: 'selected-' + mode,
          phase: 'allocated',
          custody: 'owned',
          attached: true,
        },
      };
      await f.runtime.operations(request, async () => {
        f.readOperation.mockImplementation(async (operation) => {
          if (operation.method === 'team.member.action.execute') return { ok: true, value: action };
          if (operation.method === 'team.launch.restorations.read')
            return {
              ok: true,
              value: {
                launchId: 'TEST-launch',
                rosterRevision: selected.rosterRevision,
                preparations: [],
                restorations: [
                  {
                    commandId: request.commandId,
                    memberId: 'alice',
                    reference: 'cp1-' + 'b'.repeat(64),
                    sourceGeneration: '1',
                    selectedGeneration: 'selected-' + mode,
                    current: true,
                    phase: 'allocated',
                    custody: 'owned',
                    attached: true,
                  },
                ],
              },
            };
          const raw = await originalRead(operation);
          if (
            operation.method === 'team.launch.configuration.read' &&
            raw &&
            typeof raw === 'object' &&
            'value' in raw &&
            raw.value &&
            typeof raw.value === 'object'
          ) {
            // A newer current launch must not hide the restored original generation.
            if (
              mode === 'restore' &&
              (!operation.payload ||
                typeof operation.payload !== 'object' ||
                !('launchId' in operation.payload) ||
                operation.payload.launchId !== 'TEST-launch')
            )
              return {
                ok: true,
                value: { ...raw.value, launch: { ...f.launch(), launchId: 'TEST-newer-launch' } },
              };
            return { ok: true, value: { ...raw.value, launch: selected } };
          }
          if (
            operation.method === 'runtime.read' &&
            operation.payload &&
            typeof operation.payload === 'object' &&
            'memberId' in operation.payload &&
            operation.payload.memberId === 'alice'
          ) {
            const generation = operation.payload.expectedGeneration;
            return {
              ok: true,
              value: {
                memberId: 'alice',
                generation,
                phase: generation === '1' ? 'closed' : 'allocated',
                custody: generation === '1' ? 'released' : 'owned',
                attached: generation !== '1',
              },
            };
          }
          return raw;
        });
        return {
          ok: true,
          value:
            mode === 'restart' ? action : { memberId: 'alice', generation: 'selected-' + mode },
        };
      });
      f.expire();
      const checks = f.validate.mock.calls.length;
      await f.create().reconcile();
      expect(f.validate).toHaveBeenCalledTimes(checks);
      expect(
        f.connector.configureGatewayProvider.mock.calls.map(([input]) => input.apiKey)
      ).toEqual(['TEST-secret-team-lead', 'TEST-secret-alice', 'TEST-secret-alice']);
      const alice = (await f.metadata.reconcileRuns([])).filter((run) => run.agentId === 'alice');
      expect(alice).toHaveLength(2);
      expect(alice.find((run) => run.commandId === request.commandId)).toMatchObject({
        gatewayUsageRef: f.alice.gatewayUsageRef,
        fundingSource: 'gettok',
        status: 'running',
      });
      expect(alice.find((run) => run.commandId === 'TEST-command')?.terminationConfirmed).toBe(
        true
      );
    }
  );

  it.each(['managed', 'ordinary'] as const)(
    'reinstalls the original Host roster capture observer when replaying a lost dispatch acknowledgement (%s)',
    async (mode) => {
      const f = await fixture();
      const bob = mode === 'managed' ? await f.bind('bob') : undefined;
      const route = bob?.managedModelRoute ?? 'gateway-acme-tools-0123456789ab/gpt-5';
      const replacement = {
        expectedRevision: f.team.human.readRoster().revision,
        members: [
          { name: 'alice', providerId: 'opencode' as const, model: f.models.alice },
          { name: 'ordinary', providerId: 'anthropic' as const, model: f.models.ordinary },
          { name: 'bob', providerId: 'opencode' as const, model: route },
        ],
      };
      const request: HostTeamOperation = {
        ...f.operation(),
        handle: f.team.connection.handle,
        method: 'team.roster.replace',
        commandId: 'TEST-roster-replay-capture',
        payload: replacement,
      };
      let attempts = 0;
      const dispatch = vi.fn(async (observer?: HostRosterCaptureObserver) => {
        attempts++;
        if (attempts === 1) throw new BackendRoutingError('unavailable', 'unknown');
        expect(observer).toBeDefined();
        const [modelProviderId, modelId] = route.split('/');
        await observer!(
          {
            target: {
              name: 'bob',
              provider: 'opencode',
              modelProviderId,
              modelId,
              memberId: 'bob',
            },
            teamId: f.team.binding.teamId,
            launchId: 'TEST-launch',
            runtimeBinding: f.binding('bob'),
          } as Parameters<HostRosterCaptureObserver>[0],
          {
            handleId: f.team.connection.handle.handleId,
          } as Parameters<HostRosterCaptureObserver>[1]
        );
        return {
          ok: true,
          value: f.team.human.replaceRoster({ ...replacement, commandId: request.commandId }),
        };
      });
      await expect(f.runtime.operations(request, dispatch)).rejects.toThrow(
        'Backend routing: unavailable'
      );
      await f.runtime.operations(request, dispatch);
      const rows = await f.metadata.readHostOperation(
        request.ownerResourceRef,
        request.contextId,
        'launch',
        request.commandId
      );
      const captured = rows.find((row) => row.memberName === 'bob');
      expect(captured).toMatchObject({
        fundingSource: mode === 'managed' ? 'gettok' : 'other',
      });
      expect(captured?.gatewayUsageRef).toBe(bob?.gatewayUsageRef);
      expect(captured?.hostCapturedBinding).toEqual(f.binding('bob'));
      expect(captured?.hostHandleId).toBe(f.team.connection.handle.handleId);
      expect(dispatch).toHaveBeenCalledTimes(2);
    }
  );

  it.each(['closed', 'wrong-generation', 'unknown-custody', 'unopened', 'attached'] as const)(
    'settles a captured roster generation without guessing an unobserved native run (%s)',
    async (mode) => {
      const f = await fixture();
      const request: HostTeamOperation = {
        ...f.operation(),
        handle: f.team.connection.handle,
        method: 'team.roster.replace',
        commandId: 'TEST-lost-capture-ack',
        payload: {
          expectedRevision: f.team.human.readRoster().revision,
          members: [{ name: 'alice', providerId: 'opencode', model: f.models.alice }],
        },
      };
      const binding = f.binding('alice', 'TEST-captured-generation');
      const id = await f.metadata.snapshotHostLaunch({
        teamName: 'sandbox',
        memberName: 'alice',
        providerId: 'opencode',
        gatewayUsageRef: f.alice.gatewayUsageRef,
        fundingSource: 'gettok',
        host: {
          ownerResourceRef: request.ownerResourceRef,
          contextId: request.contextId,
          operation: 'launch',
          commandId: request.commandId,
          selectionFingerprint: 'TEST-original-selection',
          original: request,
        },
      });
      await f.metadata.recordHostCapture(id, binding, request.handle!.handleId);
      await f.metadata.markHostDispatched([id]);
      f.readOperation.mockImplementation(async (operation) => {
        if (operation.method !== 'runtime.read')
          return { ok: false, code: 'hold', outcome: 'unknown' };
        expect(operation.handle).toEqual(request.handle);
        expect(operation.payload).toEqual({
          memberId: binding.memberId,
          expectedGeneration: binding.generation,
        });
        return {
          ok: true,
          value: {
            memberId: binding.memberId,
            generation: mode === 'wrong-generation' ? 'TEST-other-generation' : binding.generation,
            phase: mode === 'unopened' ? 'unopened' : 'closed',
            custody: mode === 'unknown-custody' ? 'unknown' : 'released',
            attached: mode === 'attached',
          },
        };
      });
      f.expire();
      const checks = f.validate.mock.calls.length;
      await f.create().reconcile();
      expect(await f.metadata.hasUnfinishedRuns(f.alice.gatewayUsageRef)).toBe(mode !== 'closed');
      const [row] = await f.metadata.readHostOperation(
        request.ownerResourceRef,
        request.contextId,
        'launch',
        request.commandId
      );
      expect(row.hostCapturedBinding).toEqual(binding);
      expect(row.runs).toEqual([]);
      expect(Boolean(row.endedAt)).toBe(mode === 'closed');
      expect(f.validate).toHaveBeenCalledTimes(checks);
    }
  );

  it.each(['capture', 'submit'] as const)(
    'retains the original creation capture after a lost %s reply',
    async (lost) => {
      const f = await fixture(),
        request = f.operation(),
        capture = f.creation();
      const { admission: _admission, ...unadmittedLaunch } = capture.launch;
      const captured = {
        ...capture,
        partialCreated: true,
        launch: {
          ...unadmittedLaunch,
          startedAtMs: null,
          ready: 0,
          status: 'pending',
          members: capture.launch.members.map((member) => ({
            ...member,
            attempt: {
              ...member.attempt,
              claimed: false,
              status: 'not-started',
              reason: 'not-started',
              nativeReady: false,
              usable: false,
              controlAvailable: false,
              noAllocation: true,
              everReady: false,
            },
          })),
        },
      };
      if (lost === 'capture') {
        const original = createTeamLaunchPreparationInputSchema.parse(request.payload);
        const recovered = createTeamLaunchCaptureResultSchema.parse(captured);
        const client = {
          prepareCreation: vi.fn(),
          captureCreation: vi.fn().mockRejectedValue(new Error('TEST lost capture ACK')),
          lookupCreation: vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(recovered),
          creationProbeStatus: vi.fn(),
          submitCreation: vi.fn(),
        };
        const register = vi.fn(async () => undefined);
        const guard = { isCurrent: () => true };
        const router = new BackendOwnerRouter({
          read: async () => null,
          create: async () => false,
        });
        const port = withTeamCreationOperations(
          (creationCapture) =>
            captureCreatedTeamConversation({
              client,
              router,
              owner: { ownerId: 'TEST-owner', revision: 'TEST-revision' },
              contextId: request.contextId,
              guard,
              requestTimeoutMs: 10_000,
              refreshSources: async () => undefined,
              register,
              creationCapture,
            }),
          { ownerResourceRef: request.ownerResourceRef, contextId: request.contextId },
          () => f.runtime.operations
        );
        const result = await port.submit(request.commandId, original);
        expect(result).toEqual(recovered);
        expect(client.captureCreation).toHaveBeenCalledOnce();
        expect(client.lookupCreation).toHaveBeenCalledTimes(2);
        expect(client.lookupCreation).toHaveBeenNthCalledWith(
          1,
          request.commandId,
          original,
          guard,
          expect.objectContaining({ remainingMs: expect.any(Function) })
        );
        expect(client.lookupCreation).toHaveBeenNthCalledWith(
          2,
          request.commandId,
          original,
          guard,
          expect.objectContaining({ remainingMs: expect.any(Function) })
        );
        expect(client.submitCreation).not.toHaveBeenCalled();
        expect(register).toHaveBeenCalledExactlyOnceWith(recovered.creation.record);
        const rows = await f.metadata.readPendingHostLaunches();
        expect(rows).toHaveLength(3);
        expect(rows.every((row) => row.hostCapturedBinding && row.runs.length === 0)).toBe(true);
        return;
      }
      await expect(
        f.runtime.operations(request, async () => {
          await f.runtime.operations(
            { ...request, method: 'team.creation.capture' },
            async () => captured
          );
          const rows = await f.metadata.readPendingHostLaunches();
          expect(rows.every((row) => row.hostCapturedBinding && row.runs.length === 0)).toBe(true);
          throw new Error('TEST lost submit ACK');
        })
      ).rejects.toThrow('lost submit ACK');
      f.expire();
      const checks = f.validate.mock.calls.length;
      await f.create().reconcile();
      expect(f.validate).toHaveBeenCalledTimes(checks);
      expect((await f.metadata.reconcileRuns([])).map((run) => run.agentId)).toEqual([
        'lead',
        'alice',
        'ordinary',
      ]);
    }
  );
  it('keeps the captured workspace deadline through Create submission', async () => {
    const f = await fixture();
    const request = f.operation();
    const original = createTeamLaunchPreparationInputSchema.parse(request.payload);
    const full = createTeamLaunchSubmitResultSchema.parse(f.creation());
    const { admission: _admission, ...unadmittedLaunch } = full.launch;
    const captured = createTeamLaunchCaptureResultSchema.parse({
      ...full,
      partialCreated: true,
      launch: {
        ...unadmittedLaunch,
        startedAtMs: null,
        ready: 0,
        status: 'pending',
        members: full.launch.members.map((member) => ({
          ...member,
          attempt: { ...member.attempt, claimed: false },
        })),
      },
    });
    const owner = {
      ownerId: 'TEST-owner',
      revision: 'TEST-revision',
      profileId: 'TEST-profile',
      protocolVersion: 1 as const,
      buildId: 'TEST-build',
      storageRoot: f.host.root,
      nodeSha256: 'a'.repeat(64),
      hostEntrySha256: 'b'.repeat(64),
    };
    const router = new BackendOwnerRouter({ read: async () => null, create: async () => false });
    vi.spyOn(router, 'ownerBinding').mockReturnValue(owner);
    vi.spyOn(router, 'request').mockImplementation(async () => {
      const value = await f.readOperation({ ...request, method: 'team.launch.configuration.read' });
      return JSON.parse(
        JSON.stringify({
          ...(value as object),
          localModelReadinessCapture: {
            preparationId: original.preparationId,
            captureCommandId: request.commandId,
            launchId: captured.launch.launchId,
            rosterRevision: captured.launch.rosterRevision,
            captureDigest: 'c'.repeat(64),
            remainingMs: 5_000,
            targets: [],
          },
        })
      );
    });
    let now = 100;
    const clock = vi.spyOn(performance, 'now').mockImplementation(() => now);
    try {
      const submitCreation = vi.fn<
        Parameters<typeof captureCreatedTeamConversation>[0]['client']['submitCreation']
      >(async (_id, _input, _guard, _capture, budget) => {
        expect(budget?.remainingMs()).toBe(5_000);
        now += 4_000;
        expect(budget?.remainingMs()).toBe(1_000);
        now += 1_000;
        expect(() => budget?.remainingMs()).toThrowError(
          expect.objectContaining({ outcome: 'unknown' })
        );
        return full;
      });
      const port = captureCreatedTeamConversation({
        client: {
          prepareCreation: vi.fn(),
          captureCreation: vi.fn().mockResolvedValue(captured),
          lookupCreation: vi.fn().mockResolvedValue(null),
          creationProbeStatus: vi.fn(),
          submitCreation,
        },
        router,
        owner,
        contextId: request.contextId,
        guard: { isCurrent: () => true },
        requestTimeoutMs: 50_000,
        refreshSources: async () => undefined,
        register: async () => undefined,
      });
      await expect(port.submit(request.commandId, original)).resolves.toEqual(full);
      expect(submitCreation).toHaveBeenCalledOnce();
    } finally {
      clock.mockRestore();
    }
  });

  it('retries a failed original creation-capture observer from the retained receipt without recapturing', async () => {
    const f = await fixture();
    const request = f.operation();
    const original = createTeamLaunchPreparationInputSchema.parse(request.payload);
    const full = f.creation();
    const { admission: _admission, ...unadmittedLaunch } = full.launch;
    const recovered = createTeamLaunchCaptureResultSchema.parse({
      ...full,
      partialCreated: true,
      launch: {
        ...unadmittedLaunch,
        startedAtMs: null,
        ready: 0,
        status: 'pending',
        members: full.launch.members.map((member) => ({
          ...member,
          attempt: {
            ...member.attempt,
            claimed: false,
            status: 'not-started',
            reason: 'not-started',
            nativeReady: false,
            contextApplied: false,
            everReady: false,
            usable: false,
            controlAvailable: false,
            noAllocation: true,
          },
        })),
      },
    });
    const client = {
      prepareCreation: vi.fn(),
      captureCreation: vi.fn().mockResolvedValue(recovered),
      lookupCreation: vi.fn().mockResolvedValueOnce(null).mockResolvedValue(recovered),
      creationProbeStatus: vi.fn(),
      submitCreation: vi.fn(),
    };
    const register = vi.fn(async () => undefined);
    let failObserver = true;
    const integration: HostTeamOperationIntegration = async (operation, dispatch) => {
      if (operation.method === 'team.creation.capture' && failObserver) {
        failObserver = false;
        throw new Error('TEST capture observer unavailable');
      }
      return f.runtime.operations(operation, dispatch);
    };
    const router = new BackendOwnerRouter({
      read: async () => null,
      create: async () => false,
    });
    const guard = { isCurrent: () => true };
    const port = withTeamCreationOperations(
      (creationCapture) =>
        captureCreatedTeamConversation({
          client,
          router,
          owner: { ownerId: 'TEST-owner', revision: 'TEST-revision' },
          contextId: request.contextId,
          guard,
          requestTimeoutMs: 10_000,
          refreshSources: async () => undefined,
          register,
          creationCapture,
        }),
      { ownerResourceRef: request.ownerResourceRef, contextId: request.contextId },
      () => integration
    );
    await expect(port.submit(request.commandId, original)).rejects.toThrow(
      'TEST capture observer unavailable'
    );
    const result = await port.submit(request.commandId, original);
    expect(result).toEqual(recovered);
    expect(client.captureCreation).toHaveBeenCalledOnce();
    expect(client.lookupCreation).toHaveBeenCalledTimes(2);
    expect(client.submitCreation).not.toHaveBeenCalled();
    expect(register).toHaveBeenCalledExactlyOnceWith(recovered.creation.record);
    const rows = await f.metadata.readPendingHostLaunches();
    expect(rows).toHaveLength(3);
    expect(rows.every((row) => row.hostCapturedBinding && row.runs.length === 0)).toBe(true);
  });
});
