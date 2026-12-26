import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  createGatewayProviderFeature,
  toOpenCodeGatewayProviderId,
} from '@features/gateway-provider/main';
import {
  TeamProjectContextDraftMaterializer,
  TeamProjectContextRegistry,
  TeamProjectContextRuntimeResolver,
} from '@features/team-project-context/main';
import {
  resolveMemberGatewayRuntimeArgs,
  resolveOpenCodeGatewayLeadModel,
  resolveOpenCodeGatewayMemberModels,
} from '@main/services/team/provisioning/TeamProvisioningMemberGatewayRuntime';
import { claimTeamForThisProfile } from '@main/services/team/provisioning/TeamProvisioningProfileOwnership';
import { TeamDataService } from '@main/services/team/TeamDataService';
import { TeamMetaStore } from '@main/services/team/TeamMetaStore';
import * as pathDecoder from '@main/utils/pathDecoder';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createGatewayLaunchRuntime } from './createGatewayLaunchRuntime';
import { GatewayRunMetadataStore } from './GatewayRunMetadataStore';

import type { TeamLaunchRuntimeAdapter } from '@main/services/team/runtime';
import type { TeamCreateRequest } from '@shared/types';
import type { ApiKeyEntry, ApiKeySaveRequest } from '@shared/types/extensions/apikey';

let directory: string | undefined;
afterEach(async () => {
  vi.restoreAllMocks();
  if (directory) await rm(directory, { recursive: true, force: true });
});
async function setup() {
  directory = await mkdtemp(path.join(os.tmpdir(), 'gateway-launch-test-'));
  const source = {
    gatewayUsageRef: 'usage-worker',
    canonicalEndpoint: 'https://gateway.test',
    allowPrivateNetwork: false,
    teamName: 'sandbox',
    memberName: 'worker',
    firstUsageDay: '2026-10-20',
    lastBoundAt: '2026-10-20T00:00:00Z',
    hasActiveBinding: false,
    hasRuntimeArtifact: true,
  };
  const feature = {
    resolveMemberConnection: vi.fn(async () => null),
    markRuntimeArtifactActive: vi.fn(async () => {
      source.hasRuntimeArtifact = true;
    }),
    markRuntimeArtifactRetired: vi.fn(async () => {
      source.hasRuntimeArtifact = false;
    }),
    listGatewayUsageSources: vi.fn(async () => [source]),
    retireTeamGatewayBindings: vi.fn(async () => undefined),
    retireMemberGatewayBindings: vi.fn(async () => undefined),
    listGatewayBindings: vi.fn(async () => []),
    prepareTeamPurgeRetirement: vi.fn(async () => undefined),
    completeTeamPurgeRetirement: vi.fn(async () => undefined),
    cancelTeamPurgeRetirement: vi.fn(async () => undefined),
    listPendingTeamPurgeRetirements: vi.fn(async () => []),
    readGatewayRetirementSnapshot: vi.fn(async () => ({ sources: [], bindings: [] })),
    retainHostTeamCreation: vi.fn(async () => []),
    forgetHostTeamCreation: vi.fn(async () => undefined),
  } satisfies Parameters<typeof createGatewayLaunchRuntime>[0]['feature'];
  const connector = {
    configureGatewayProvider: vi.fn(),
    retireGatewayProvider: vi.fn(async () => ({ retired: true })),
  };
  const runsPath = path.join(directory, 'runs.json');
  const configurationOperation = vi.fn(async (_name: string, action: () => Promise<void>) =>
    action()
  );
  const runConfigurationOperation = async <T>(
    name: string,
    action: () => Promise<T>
  ): Promise<T> => {
    let result!: T;
    await configurationOperation(name, async () => {
      result = await action();
    });
    return result;
  };
  const runtime = createGatewayLaunchRuntime({
    feature,
    connector,
    runsPath,
    configurationOperation: runConfigurationOperation,
  });
  const input = {
    teamName: 'sandbox',
    expectedMembers: [
      { name: 'worker', model: toOpenCodeGatewayProviderId(source) + '/gateway-model' },
    ],
  } as Parameters<TeamLaunchRuntimeAdapter['launch']>[0];
  const store = new GatewayRunMetadataStore(runsPath);
  return {
    source,
    feature,
    connector,
    runtime,
    input,
    store,
    runsPath,
    configurationOperation,
    runConfigurationOperation,
  };
}

async function setupLead(
  managed: boolean,
  options: {
    memberName?: string;
    drafts?: Parameters<typeof createGatewayProviderFeature>[0]['drafts'];
  } = {}
) {
  directory = await mkdtemp(path.join(os.tmpdir(), 'TEST-gateway-lead-resolution-'));
  const values = new Map<string, string>();
  const keys = {
    save: async (input: ApiKeySaveRequest): Promise<ApiKeyEntry> => {
      const id = `synthetic-key-${values.size + 1}`;
      values.set(id, input.value);
      return {
        id,
        name: input.name,
        envVarName: input.envVarName,
        maskedValue: '***',
        scope: input.scope,
        createdAt: new Date().toISOString(),
      };
    },
    readValueById: vi.fn(async (id: string) => values.get(id) ?? null),
  };
  const feature = createGatewayProviderFeature({
    storePath: path.join(directory, 'gateway.json'),
    apiKeys: keys,
    managedKeys: keys,
    validateManagedBinding: async () => undefined,
    drafts: options.drafts,
  });
  const profile = await feature.saveGatewayProfile({
    displayName: 'Synthetic lead',
    baseUrl: 'https://gateway.test',
  });
  const request = {
    teamName: 'sandbox',
    memberName: options.memberName ?? 'team-lead',
    profileId: profile.id,
    apiKey: 'synthetic-lead-secret',
  };
  const binding = managed
    ? await feature.bindManagedGetTokMember(
        request,
        {
          kind: 'gettok',
          accountId: '1',
          grantId: 'synthetic-grant',
          bindingId: 'synthetic-binding',
          keyId: '1',
          revision: 1,
          runtimeId: 'opencode',
          modelId: 'gpt-5',
        },
        undefined,
        null,
        undefined,
        profile.baseUrl
      )
    : await feature.bindGatewayMember(request);
  const connector = {
    configureGatewayProvider: vi.fn(),
    retireGatewayProvider: vi.fn(async () => ({ retired: true })),
  };
  const runtime = createGatewayLaunchRuntime({
    feature,
    connector,
    runsPath: path.join(directory, 'runs.json'),
    configurationOperation: async <T>(team: string, action: () => Promise<T>) => {
      if (!options.drafts) return action();
      let result!: T;
      await options.drafts.configurationOperation(team, async () => {
        result = await action();
      });
      return result;
    },
  });
  keys.readValueById.mockClear();
  return { feature, runtime, connector, binding, keys, values, request };
}

async function setupProjectLead() {
  const fixture = await setupLead(true);
  const root = directory!;
  const teamsBasePath = path.join(root, 'teams');
  const projectPath = path.join(root, 'project');
  vi.spyOn(pathDecoder, 'getTeamsBasePath').mockReturnValue(teamsBasePath);
  vi.spyOn(pathDecoder, 'getTasksBasePath').mockReturnValue(path.join(root, 'tasks'));
  vi.spyOn(pathDecoder, 'getClaudeBasePath').mockReturnValue(root);
  vi.spyOn(pathDecoder, 'getAppDataBasePath').mockReturnValue(path.join(root, 'app'));
  await mkdir(projectPath);
  const data = new TeamDataService();
  const request: TeamCreateRequest = {
    teamName: 'sandbox',
    projectContextMode: 'per_project',
    runtimeSelectionVersion: 1,
    cwd: projectPath,
    providerId: 'opencode',
    model: 'gpt-5',
    syncModelsWithLead: false,
    members: [{ name: 'metered', providerId: 'opencode', model: 'gpt-5' }],
  };
  await data.createTeamConfig(request);
  const memberBinding = await fixture.feature.bindManagedGetTokMember(
    {
      teamName: request.teamName,
      memberName: 'metered',
      profileId: fixture.binding.profileId,
      apiKey: 'synthetic-metered-secret',
    },
    { ...fixture.binding.managed!, bindingId: 'synthetic-metered-binding', keyId: '2' },
    undefined,
    null,
    undefined,
    'https://gateway.test'
  );
  const registry = TeamProjectContextRegistry.fromCurrentApp();
  const materializer = new TeamProjectContextDraftMaterializer(
    new TeamProjectContextRuntimeResolver(new TeamMetaStore(), registry),
    {
      getSavedRequest: (team) => data.getSavedRequest(team),
      createTeamConfig: (draft, options) => data.createTeamConfig(draft, options),
      assertOwnedAlias: async () => {
        throw new Error('This fixture creates its first physical draft');
      },
      replaceMembers: async () => {
        throw new Error('This fixture creates its first physical draft');
      },
      assertStoppedForRosterSync: async () => undefined,
      updateDisplayMetadata: async () => undefined,
      launchSettings: { save: async () => undefined },
      projectReviewFlow: async () => undefined,
    }
  );
  const context = await materializer.ensureProjectDraft({
    logicalTeamName: request.teamName,
    projectPath,
  });
  const saved = await data.getSavedRequest(context.executionTeamName);
  expect(saved).toMatchObject({
    teamName: context.executionTeamName,
    projectContextMode: 'shared',
    model: request.model,
    members: request.members,
  });
  fixture.connector.configureGatewayProvider.mockImplementation(
    async (input: { providerId: string; defaultModelId: string }) => ({
      providerId: input.providerId,
      modelRoute: `${input.providerId}/${input.defaultModelId}`,
    })
  );
  fixture.keys.readValueById.mockClear();
  return {
    ...fixture,
    memberBinding,
    context,
    saved: saved!,
    registry,
    teamsBasePath,
    data,
    materializer,
  };
}

describe('owned per-project gateway launches', () => {
  it.each(['team-lead', 'metered'] as const)(
    'retains the exact logical %s funding after real physical draft materialization',
    async (memberName) => {
      const f = await setupProjectLead();
      const binding = memberName === 'team-lead' ? f.binding : f.memberBinding;
      const model =
        memberName === 'team-lead'
          ? await resolveOpenCodeGatewayLeadModel(f.saved, f.runtime.seams)
          : (
              await resolveOpenCodeGatewayMemberModels({
                seams: f.runtime.seams,
                teamName: f.saved.teamName,
                leadProviderId: f.saved.providerId,
                members: f.saved.members,
              })
            )[0]?.model;
      expect(model).toBe(binding.managedModelRoute);
      expect(f.connector.configureGatewayProvider).toHaveBeenCalledWith(
        expect.objectContaining({
          providerId: toOpenCodeGatewayProviderId(binding),
          apiKey: memberName === 'team-lead' ? 'synthetic-lead-secret' : 'synthetic-metered-secret',
          setAsDefault: false,
        }),
        { teamName: 'sandbox', memberName, gatewayUsageRef: binding.gatewayUsageRef }
      );
      expect(await f.feature.listGatewayBindings(f.saved.teamName)).toEqual([]);
      expect(
        (await f.feature.listGatewayBindings('sandbox')).map((item) => item.gatewayUsageRef)
      ).toEqual([f.binding.gatewayUsageRef, f.memberBinding.gatewayUsageRef]);
    }
  );

  it('reuses the same source-derived route after readiness and rejects its later replacement', async () => {
    const f = await setupProjectLead();
    await writeFile(
      path.join(f.teamsBasePath, f.saved.teamName, 'config.json'),
      JSON.stringify({ name: f.saved.teamName })
    );
    await f.registry.confirmReady('sandbox', f.saved.cwd, f.saved.teamName);
    const request = { ...f.saved, model: f.binding.managedModelRoute };
    expect(await resolveOpenCodeGatewayLeadModel(request, f.runtime.seams)).toBe(
      f.binding.managedModelRoute
    );
    const replacement = await f.feature.bindManagedGetTokMember(
      {
        teamName: 'sandbox',
        memberName: 'team-lead',
        profileId: f.binding.profileId,
        apiKey: 'synthetic-new-logical-key',
      },
      { ...f.binding.managed!, bindingId: 'synthetic-new-logical-binding', keyId: '3' },
      undefined,
      { gatewayUsageRef: f.binding.gatewayUsageRef, boundAt: f.binding.boundAt },
      undefined,
      'https://gateway.test'
    );
    f.connector.configureGatewayProvider.mockClear();
    await expect(resolveOpenCodeGatewayLeadModel(request, f.runtime.seams)).rejects.toThrow(
      'no longer owns'
    );
    expect(f.connector.configureGatewayProvider).not.toHaveBeenCalled();
    expect(await resolveOpenCodeGatewayLeadModel(f.saved, f.runtime.seams)).toBe(
      replacement.managedModelRoute
    );
  });

  it.each(['missing-copy', 'foreign-copy', 'deleted-logical'] as const)(
    'refuses %s authority before reading any credential or publishing an artifact',
    async (state) => {
      const f = await setupProjectLead();
      if (state === 'missing-copy') {
        await rm(path.join(f.teamsBasePath, f.saved.teamName), { recursive: true });
      } else if (state === 'foreign-copy') {
        await claimTeamForThisProfile({
          teamsBasePath: f.teamsBasePath,
          teamName: f.saved.teamName,
          reason: 'create',
          profileScope: 'different-synthetic-profile',
        });
      } else {
        await f.registry.beginSoftDelete('sandbox');
      }
      await expect(resolveOpenCodeGatewayLeadModel(f.saved, f.runtime.seams)).rejects.toThrow();
      expect(f.keys.readValueById).not.toHaveBeenCalled();
      expect(f.connector.configureGatewayProvider).not.toHaveBeenCalled();
    }
  );

  it('does not borrow a key from another logical team or from an alias-shaped name', async () => {
    const f = await setupProjectLead();
    await f.data.createTeamConfig({
      ...f.saved,
      teamName: 'unrelated-team',
      projectContextMode: 'per_project',
    });
    const unrelated = await f.materializer.ensureProjectDraft({
      logicalTeamName: 'unrelated-team',
      projectPath: f.saved.cwd,
    });
    for (const teamName of [unrelated.executionTeamName, 'ptc-sandbox']) {
      expect(
        await resolveOpenCodeGatewayLeadModel({ ...f.saved, teamName }, f.runtime.seams)
      ).toBeUndefined();
    }
    expect(f.keys.readValueById).not.toHaveBeenCalled();
    expect(f.connector.configureGatewayProvider).not.toHaveBeenCalled();
  });

  it('does not reuse a context proof after the active team storage root changes', async () => {
    const f = await setupProjectLead();
    expect(await resolveOpenCodeGatewayLeadModel(f.saved, f.runtime.seams)).toBe(
      f.binding.managedModelRoute
    );
    f.keys.readValueById.mockClear();
    f.connector.configureGatewayProvider.mockClear();
    const otherRoot = path.join(directory!, 'other-root');
    vi.mocked(pathDecoder.getTeamsBasePath).mockReturnValue(path.join(otherRoot, 'teams'));
    vi.mocked(pathDecoder.getTasksBasePath).mockReturnValue(path.join(otherRoot, 'tasks'));
    vi.mocked(pathDecoder.getClaudeBasePath).mockReturnValue(otherRoot);
    expect(await resolveOpenCodeGatewayLeadModel(f.saved, f.runtime.seams)).toBeUndefined();
    expect(f.keys.readValueById).not.toHaveBeenCalled();
    expect(f.connector.configureGatewayProvider).not.toHaveBeenCalled();
  });

  it('records the physical runtime session against the same logical funding source', async () => {
    const f = await setupProjectLead();
    await f.feature.markRuntimeArtifactActive(f.binding.gatewayUsageRef);
    const launch = vi.fn(async () => ({
      members: {
        'team-lead': {
          memberName: 'team-lead',
          sessionId: 'synthetic-session',
          runtimeAlive: true,
        },
      },
    }));
    const adapter = f.runtime.wrapOpenCodeAdapter({
      launch,
    } as unknown as TeamLaunchRuntimeAdapter);
    await adapter.launch({
      teamName: f.saved.teamName,
      expectedMembers: [{ name: 'team-lead', model: f.binding.managedModelRoute }],
    } as Parameters<TeamLaunchRuntimeAdapter['launch']>[0]);
    expect(launch).toHaveBeenCalledOnce();
    const runs = await f.runtime.reconcileRuns([]);
    expect(runs).toEqual([
      expect.objectContaining({
        teamName: f.saved.teamName,
        agentName: 'team-lead',
        gatewayUsageRef: f.binding.gatewayUsageRef,
        fundingSource: 'gettok',
        sources: [expect.objectContaining({ nativeSessionId: 'synthetic-session' })],
      }),
    ]);
  });
});

describe('ordinary and managed OpenCode lead resolution', () => {
  it.each(['team-lead', 'worker'] as const)(
    'launches saved A and submitted B for %s without losing the live draft, then rejects A after B is saved',
    async (memberName) => {
      let savedModel = 'ordinary/model';
      const f = await setupLead(true, {
        memberName,
        drafts: {
          isMemberSaved: async () => true,
          getMemberModel: async () => ({ saved: true, model: savedModel, providerId: 'opencode' }),
          hasSourceHistory: async () => false,
          configurationOperation: async (_team, operation) => operation(),
        },
      });
      savedModel = f.binding.managedModelRoute!;
      const candidate = await f.feature.bindManagedGetTokMember(
        {
          teamName: 'sandbox',
          memberName,
          profileId: f.binding.profileId,
          apiKey: 'synthetic-candidate-secret',
        },
        { ...f.binding.managed!, bindingId: 'synthetic-candidate-binding', keyId: '2' },
        `${process.pid}-TEST-launch-editor`,
        f.binding,
        undefined,
        'https://gateway.test'
      );
      expect(candidate.managedDraftChange).toBe('replacement');
      f.connector.configureGatewayProvider.mockImplementation(
        async (input: { providerId: string; defaultModelId: string }) => ({
          providerId: input.providerId,
          modelRoute: `${input.providerId}/${input.defaultModelId}`,
        })
      );
      const resolve = async (model: string) => {
        if (memberName === 'team-lead')
          return resolveOpenCodeGatewayLeadModel(
            { teamName: 'sandbox', providerId: 'opencode', model },
            f.runtime.seams
          );
        const members = await resolveOpenCodeGatewayMemberModels({
          seams: f.runtime.seams,
          teamName: 'sandbox',
          leadProviderId: 'opencode',
          members: [{ name: memberName, providerId: 'opencode', model }],
        });
        return members[0].model;
      };
      const savedRoute = f.binding.managedModelRoute!;
      const candidateRoute = candidate.managedModelRoute!;
      f.keys.readValueById.mockClear();
      await expect(resolve(savedRoute)).resolves.toBe(savedRoute);
      expect(f.keys.readValueById).toHaveBeenCalledOnce();
      expect(f.connector.configureGatewayProvider).toHaveBeenLastCalledWith(
        expect.objectContaining({ apiKey: 'synthetic-lead-secret' }),
        expect.objectContaining({ gatewayUsageRef: f.binding.gatewayUsageRef })
      );
      expect((await f.feature.readGatewayRetirementSnapshot()).bindings[0]).toMatchObject({
        gatewayUsageRef: candidate.gatewayUsageRef,
        draftChange: {
          kind: 'replacement',
          previous: { gatewayUsageRef: f.binding.gatewayUsageRef },
        },
      });

      f.keys.readValueById.mockClear();
      await expect(resolve(candidateRoute)).resolves.toBe(candidateRoute);
      expect(f.keys.readValueById).toHaveBeenCalledOnce();
      expect(f.connector.configureGatewayProvider).toHaveBeenLastCalledWith(
        expect.objectContaining({ apiKey: 'synthetic-candidate-secret' }),
        expect.objectContaining({ gatewayUsageRef: candidate.gatewayUsageRef })
      );
      expect(
        (await f.feature.readGatewayRetirementSnapshot()).bindings[0].draftChange
      ).toBeDefined();

      savedModel = candidateRoute;
      f.keys.readValueById.mockClear();
      f.connector.configureGatewayProvider.mockClear();
      await expect(resolve(savedRoute)).rejects.toThrow('route changed');
      expect(f.keys.readValueById).not.toHaveBeenCalled();
      expect(f.connector.configureGatewayProvider).not.toHaveBeenCalled();
      const committed = (await f.feature.readGatewayRetirementSnapshot()).bindings[0];
      expect(committed.gatewayUsageRef).toBe(candidate.gatewayUsageRef);
      expect(committed.draftChange).toBeUndefined();
    }
  );

  it('preserves an ordinary lookalike route for both lead and unbound teammate', async () => {
    const { runtime, connector, keys } = await setupLead(true);
    const model = 'gateway-alpha-team-lead-0123456789ab/gpt-5';
    const members: TeamCreateRequest['members'] = [
      { name: 'worker', providerId: 'opencode', model },
    ];
    await expect(
      resolveOpenCodeGatewayLeadModel(
        { teamName: 'sandbox', providerId: 'opencode', model },
        runtime.seams
      )
    ).resolves.toBeUndefined();
    await expect(
      resolveOpenCodeGatewayMemberModels({
        seams: runtime.seams,
        teamName: 'sandbox',
        leadProviderId: 'opencode',
        members,
      })
    ).resolves.toEqual(members);
    expect(keys.readValueById).not.toHaveBeenCalled();
    expect(connector.configureGatewayProvider).not.toHaveBeenCalled();
  });

  it('rejects a proven managed route belonging to a different participant before credential reads', async () => {
    const { binding, runtime, connector, keys } = await setupLead(true);
    await expect(
      resolveOpenCodeGatewayMemberModels({
        seams: runtime.seams,
        teamName: 'sandbox',
        leadProviderId: 'opencode',
        members: [{ name: 'worker', providerId: 'opencode', model: binding.managedModelRoute }],
      })
    ).rejects.toThrow('no longer owns');
    expect(keys.readValueById).not.toHaveBeenCalled();
    expect(connector.configureGatewayProvider).not.toHaveBeenCalled();
  });

  it('refuses a saved lead route after the binding changes to another source with the same model', async () => {
    const { feature, runtime, connector, binding } = await setupLead(true);
    const originalRoute = `${toOpenCodeGatewayProviderId(binding)}/gpt-5`;
    expect(binding).toMatchObject({ managedModelRoute: originalRoute });
    expect(await feature.listGatewayBindings('sandbox')).toEqual([binding]);
    const replacement = await feature.bindManagedGetTokMember(
      {
        teamName: 'sandbox',
        memberName: 'team-lead',
        profileId: binding.profileId,
        apiKey: 'synthetic-replacement-secret',
      },
      {
        kind: 'gettok',
        accountId: '1',
        grantId: 'synthetic-grant',
        bindingId: 'synthetic-replacement-binding',
        keyId: '2',
        revision: 1,
        runtimeId: 'opencode',
        modelId: 'gpt-5',
      },
      undefined,
      { gatewayUsageRef: binding.gatewayUsageRef, boundAt: binding.boundAt },
      undefined,
      'https://gateway.test'
    );
    const currentRoute = `${toOpenCodeGatewayProviderId(replacement)}/gpt-5`;
    expect(currentRoute).not.toBe(originalRoute);
    expect(replacement).toMatchObject({ managedModelRoute: currentRoute });
    expect(await feature.listGatewayBindings('sandbox')).toEqual([replacement]);
    connector.configureGatewayProvider.mockResolvedValue({
      providerId: toOpenCodeGatewayProviderId(replacement),
      modelRoute: currentRoute,
    });

    await expect(
      resolveOpenCodeGatewayLeadModel(
        { teamName: 'sandbox', providerId: 'opencode', model: originalRoute },
        runtime.seams
      )
    ).rejects.toThrow('no longer owns');
    expect(connector.configureGatewayProvider).not.toHaveBeenCalled();
    expect(
      (await feature.listGatewayUsageSources()).find(
        (source) => source.gatewayUsageRef === replacement.gatewayUsageRef
      )?.hasRuntimeArtifact
    ).toBe(false);

    await expect(
      resolveOpenCodeGatewayLeadModel(
        { teamName: 'sandbox', providerId: 'opencode', model: ` \t${currentRoute}\n ` },
        runtime.seams
      )
    ).resolves.toBe(currentRoute);
    expect(connector.configureGatewayProvider).toHaveBeenCalledOnce();
    expect(connector.configureGatewayProvider.mock.calls[0][0]).toMatchObject({
      apiKey: 'synthetic-replacement-secret',
      providerId: toOpenCodeGatewayProviderId(replacement),
      defaultModelId: 'gpt-5',
    });
  });

  it('ignores an ordinary deleted key for plain lead preparation while preserving member and stale-route failures', async () => {
    const { feature, runtime, connector, binding, keys, values } = await setupLead(false);
    expect(binding.managedModelRoute).toBeUndefined();
    values.clear();
    await expect(
      resolveOpenCodeGatewayLeadModel(
        { teamName: 'sandbox', providerId: 'opencode', model: 'gpt-5' },
        runtime.seams
      )
    ).resolves.toBeUndefined();
    expect(keys.readValueById).not.toHaveBeenCalled();
    await expect(
      feature.resolveMemberConnection('sandbox', 'team-lead', 'gpt-5')
    ).rejects.toMatchObject({ reason: 'credential_missing' });
    await expect(
      resolveOpenCodeGatewayLeadModel(
        {
          teamName: 'sandbox',
          providerId: 'opencode',
          model: `${toOpenCodeGatewayProviderId(binding)}/gpt-5`,
        },
        runtime.seams
      )
    ).rejects.toThrow('no longer owns');
    expect(keys.readValueById).toHaveBeenCalledOnce();
    expect(connector.configureGatewayProvider).not.toHaveBeenCalled();
  });

  it('still rejects a missing managed lead credential before publishing any runtime artifact', async () => {
    const { runtime, connector, keys, values } = await setupLead(true);
    values.clear();
    await expect(
      resolveOpenCodeGatewayLeadModel(
        { teamName: 'sandbox', providerId: 'opencode', model: 'gpt-5' },
        runtime.seams
      )
    ).rejects.toMatchObject({ reason: 'credential_missing' });
    expect(keys.readValueById).toHaveBeenCalledOnce();
    expect(connector.configureGatewayProvider).not.toHaveBeenCalled();
  });
});

describe('OpenCode gateway launch attempts', () => {
  it('refuses a resolved source detached before artifact publication without calling the writer', async () => {
    const f = await setupLead(false, { memberName: 'worker' });
    const original = f.feature.resolveMemberConnection;
    let enter!: () => void;
    const entered = new Promise<void>((resolve) => {
      enter = resolve;
    });
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    vi.spyOn(f.feature, 'resolveMemberConnection').mockImplementationOnce(async (...args) => {
      const connection = await original(...args);
      enter();
      await pending;
      return connection;
    });
    const prepared = resolveMemberGatewayRuntimeArgs({
      seams: f.runtime.seams,
      teamName: 'sandbox',
      memberName: 'worker',
      providerId: 'opencode',
      model: `${toOpenCodeGatewayProviderId(f.binding)}/gpt-5`,
    });
    const refused = expect(prepared).rejects.toThrow('changed before publishing');
    try {
      await entered;
      await f.feature.retireMemberGatewayBindings('sandbox', [f.binding], () => undefined);
    } finally {
      release();
    }
    await refused;
    expect(f.connector.configureGatewayProvider).not.toHaveBeenCalled();
    expect(await f.feature.listGatewayUsageSources()).toContainEqual(
      expect.objectContaining({
        gatewayUsageRef: f.binding.gatewayUsageRef,
        hasActiveBinding: false,
        hasRuntimeArtifact: false,
      })
    );
  });

  it('checks retirement eligibility after the existing configuration fence admits the observation', async () => {
    const f = await setup();
    f.source.hasRuntimeArtifact = false;
    f.configurationOperation.mockImplementationOnce(async (_name, action) => {
      f.source.hasActiveBinding = true;
      f.source.hasRuntimeArtifact = true;
      return action();
    });
    await expect(f.runtime.canRetireSource(f.source.gatewayUsageRef)).resolves.toBe(false);
    expect(f.configurationOperation).toHaveBeenCalledExactlyOnceWith(
      'sandbox',
      expect.any(Function)
    );
  });

  it('allows remote cleanup of an absent source only after its original pending launch is closed', async () => {
    const f = await setup();
    f.feature.listGatewayUsageSources.mockResolvedValue([]);
    const id = await f.store.snapshotLaunch({
      teamName: f.source.teamName,
      memberName: f.source.memberName,
      providerId: 'opencode',
      gatewayUsageRef: f.source.gatewayUsageRef,
      fundingSource: 'gettok',
    });
    await expect(f.runtime.canRetireSource(f.source.gatewayUsageRef)).resolves.toBe(false);
    await f.store.abortUnspawnedLaunch(id);
    await expect(f.runtime.canRetireSource(f.source.gatewayUsageRef)).resolves.toBe(true);
  });

  it('acknowledges Stop before independent retirement can acquire configuration ownership', async () => {
    const context = new AsyncLocalStorage<string>();
    const f = await setup();
    let enter!: () => void;
    const entered = new Promise<void>((resolve) => {
      enter = resolve;
    });
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    f.configurationOperation.mockImplementationOnce(async (_name, action) => {
      expect(context.getStore()).toBeUndefined();
      enter();
      await blocked;
      return action();
    });
    const result = { members: {} } as Awaited<ReturnType<TeamLaunchRuntimeAdapter['stop']>>;
    const adapter = f.runtime.wrapOpenCodeAdapter({
      stop: vi.fn(async () => result),
    } as unknown as TeamLaunchRuntimeAdapter);
    const stopped = context.run('original-team-lock', () =>
      adapter.stop({ teamName: 'sandbox' } as Parameters<TeamLaunchRuntimeAdapter['stop']>[0])
    );
    await entered;
    try {
      await expect(stopped).resolves.toBe(result);
      expect(f.connector.retireGatewayProvider).not.toHaveBeenCalled();
    } finally {
      release();
      await f.runtime.retireStoppedArtifacts();
    }
  });

  it('rechecks binding ownership after acquiring the original configuration fence', async () => {
    const f = await setup();
    f.configurationOperation.mockImplementationOnce(async (_name, action) => {
      // The earlier retirement scan raced a completed bind on this same source.
      f.source.hasActiveBinding = true;
      return action();
    });
    await f.runtime.retireStoppedArtifacts();
    expect(f.configurationOperation).toHaveBeenCalledExactlyOnceWith(
      'sandbox',
      expect.any(Function)
    );
    expect(f.connector.retireGatewayProvider).not.toHaveBeenCalled();
    expect(f.feature.markRuntimeArtifactRetired).not.toHaveBeenCalled();
  });

  it('keeps a real same-source rebind behind artifact retirement and its persisted receipt', async () => {
    let tail = Promise.resolve();
    let queued: (() => void) | undefined;
    const configurationOperation = <T>(_team: string, action: () => Promise<T>): Promise<T> => {
      const run = tail.then(action);
      tail = run.then(
        () => undefined,
        () => undefined
      );
      queued?.();
      return run;
    };
    const f = await setupLead(false, {
      drafts: {
        isMemberSaved: async () => false,
        hasSourceHistory: async () => false,
        configurationOperation,
      },
    });
    await f.feature.markRuntimeArtifactActive(f.binding.gatewayUsageRef);
    await f.feature.unbindGatewayMember({ teamName: 'sandbox', memberName: 'team-lead' });
    let enter!: () => void;
    const entered = new Promise<void>((resolve) => {
      enter = resolve;
    });
    let release!: () => void;
    const blocked = new Promise<void>((resolve) => {
      release = resolve;
    });
    f.connector.retireGatewayProvider.mockImplementationOnce(async () => {
      enter();
      await blocked;
      return { retired: true };
    });
    const retirement = f.runtime.retireStoppedArtifacts();
    await entered;
    const bindQueued = new Promise<void>((resolve) => {
      queued = resolve;
    });
    const rebound = f.feature.bindGatewayMember(f.request);
    await bindQueued;
    try {
      expect(await f.feature.listGatewayBindings('sandbox')).toEqual([]);
      expect(await f.feature.listGatewayUsageSources()).toEqual([
        expect.objectContaining({ hasActiveBinding: false, hasRuntimeArtifact: true }),
      ]);
    } finally {
      release();
      await retirement;
    }
    await expect(rebound).resolves.toMatchObject({ gatewayUsageRef: f.binding.gatewayUsageRef });
    expect(await f.feature.listGatewayUsageSources()).toEqual([
      expect.objectContaining({ hasActiveBinding: true, hasRuntimeArtifact: false }),
    ]);
    // A later preparation belongs to the rebound source and must stay active.
    await f.feature.markRuntimeArtifactActive(f.binding.gatewayUsageRef);
    await f.runtime.retireStoppedArtifacts();
    expect(f.connector.retireGatewayProvider).toHaveBeenCalledOnce();
    expect(await f.feature.listGatewayUsageSources()).toEqual([
      expect.objectContaining({ hasActiveBinding: true, hasRuntimeArtifact: true }),
    ]);
  });

  it('retires a stopped source only after both canonical and Host artifacts are released', async () => {
    const f = await setup();
    const captured = {
      configureGatewayProvider: vi.fn(),
      retireGatewayProvider: vi.fn(async () => ({ retired: false })),
    };
    const runtime = createGatewayLaunchRuntime({
      feature: f.feature,
      connector: f.connector,
      runsPath: f.runsPath,
      configurationOperation: f.runConfigurationOperation,
      host: {
        captureHost: async () => undefined,
        readOperation: async () => undefined,
        connector: captured,
      },
    });
    f.connector.retireGatewayProvider.mockRejectedValueOnce(
      new Error('TEST global OpenCode config is invalid')
    );
    await runtime.retireStoppedArtifacts();
    expect(f.connector.retireGatewayProvider).toHaveBeenCalledOnce();
    expect(captured.retireGatewayProvider).toHaveBeenCalledOnce();
    expect(f.feature.markRuntimeArtifactRetired).not.toHaveBeenCalled();
    f.connector.retireGatewayProvider.mockResolvedValue({ retired: true });
    captured.retireGatewayProvider.mockResolvedValue({ retired: true });
    await runtime.retireStoppedArtifacts();
    expect(f.feature.markRuntimeArtifactRetired).toHaveBeenCalledExactlyOnceWith(
      f.source.gatewayUsageRef
    );
  });

  it('preserves ordinary Usage discovery while Host recovery is unavailable', async () => {
    const f = await setup();
    const onRecoveryFailure = vi.fn();
    f.feature.listPendingTeamPurgeRetirements.mockRejectedValueOnce(new Error('TEST unavailable'));
    const runtime = createGatewayLaunchRuntime({
      feature: f.feature,
      connector: f.connector,
      runsPath: f.runsPath,
      configurationOperation: f.runConfigurationOperation,
      onRecoveryFailure,
      host: {
        captureHost: async () => undefined,
        readOperation: async () => undefined,
        connector: f.connector,
      },
    });
    await f.store.snapshotLaunch({
      teamName: f.source.teamName,
      memberName: f.source.memberName,
      providerId: 'opencode',
      gatewayUsageRef: f.source.gatewayUsageRef,
    });
    const ordinary: Parameters<typeof runtime.reconcileRuns>[0][number] = {
      appRunId: 'native:TEST-ordinary',
      teamName: 'ordinary-team',
      agentName: 'alice',
      providerId: 'anthropic',
      runtimeKind: 'anthropic',
      source: 'team_launch_state',
      startedAt: '2026-10-20T12:00:00Z',
      status: 'running',
      sources: [],
    };
    const runs = await runtime.reconcileRuns([ordinary]);
    expect(runs).toContainEqual(expect.objectContaining({ appRunId: ordinary.appRunId }));
    expect(runs.find((run) => run.appRunId === ordinary.appRunId)?.gatewayUsageRef).toBeUndefined();
    expect(onRecoveryFailure).toHaveBeenCalledOnce();
    expect(await f.store.hasUnfinishedRuns(f.source.gatewayUsageRef)).toBe(true);
    expect(f.connector.retireGatewayProvider).not.toHaveBeenCalled();
  });

  it('retires stopped artifacts without usage refresh while retaining unfinished launches', async () => {
    const { source, feature, connector, runtime, store } = await setup();
    const id = await store.snapshotLaunch({
      teamName: source.teamName,
      memberName: source.memberName,
      providerId: 'opencode',
      gatewayUsageRef: source.gatewayUsageRef,
    });
    await runtime.retireStoppedArtifacts();
    expect(connector.retireGatewayProvider).not.toHaveBeenCalled();
    await runtime.seams.confirmLaunchStopped?.(id);
    await runtime.retireStoppedArtifacts();
    expect(connector.retireGatewayProvider).toHaveBeenCalledOnce();
    expect(feature.markRuntimeArtifactRetired).toHaveBeenCalledWith(source.gatewayUsageRef);
  });

  it('closes a rejected attempt so it does not block artifact retirement', async () => {
    const { source, feature, connector, runtime, input, store } = await setup();
    const failure = new Error('transient shared runtime unavailable');
    const adapter = runtime.wrapOpenCodeAdapter({
      launch: vi.fn(async () => {
        throw failure;
      }),
    } as unknown as TeamLaunchRuntimeAdapter);
    await expect(adapter.launch(input)).rejects.toBe(failure);
    expect(await store.hasUnfinishedRuns(source.gatewayUsageRef)).toBe(false);
    await runtime.reconcileRuns([]);
    expect(connector.retireGatewayProvider).toHaveBeenCalledOnce();
    expect(feature.markRuntimeArtifactRetired).toHaveBeenCalledWith(source.gatewayUsageRef);
  });
  it('also closes already-created snapshots if the final source lookup rejects', async () => {
    const { source, feature, runtime, input, store } = await setup();
    const failure = new Error('source lookup failed');
    feature.listGatewayUsageSources.mockResolvedValueOnce([source]).mockRejectedValueOnce(failure);
    const launch = vi.fn();
    const adapter = runtime.wrapOpenCodeAdapter({ launch } as unknown as TeamLaunchRuntimeAdapter);
    await expect(adapter.launch(input)).rejects.toBe(failure);
    expect(launch).not.toHaveBeenCalled();
    expect(await store.hasUnfinishedRuns(source.gatewayUsageRef)).toBe(false);
  });
  it('retains the primary launch error if closing the metadata also fails', async () => {
    const { runtime, input } = await setup();
    const failure = new Error('launch unavailable');
    const abort = vi
      .spyOn(GatewayRunMetadataStore.prototype, 'abortUnspawnedLaunch')
      .mockRejectedValue(new Error('storage unavailable'));
    try {
      const adapter = runtime.wrapOpenCodeAdapter({
        launch: vi.fn(async () => {
          throw failure;
        }),
      } as unknown as TeamLaunchRuntimeAdapter);
      await expect(adapter.launch(input)).rejects.toBe(failure);
      expect(console.warn).toHaveBeenCalledWith(
        '[GatewayLaunchRuntime]',
        'Could not close all rejected gateway launch snapshots.'
      );
      vi.mocked(console.warn).mockClear();
    } finally {
      abort.mockRestore();
    }
  });
});
