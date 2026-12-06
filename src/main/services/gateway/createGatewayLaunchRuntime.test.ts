import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import {
  createGatewayProviderFeature,
  toOpenCodeGatewayProviderId,
} from '@features/gateway-provider/main';
import { resolveOpenCodeGatewayLeadModel } from '@main/services/team/provisioning/TeamProvisioningMemberGatewayRuntime';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createGatewayLaunchRuntime } from './createGatewayLaunchRuntime';
import { GatewayRunMetadataStore } from './GatewayRunMetadataStore';

import type { TeamLaunchRuntimeAdapter } from '@main/services/team/runtime';
import type { ApiKeyEntry, ApiKeySaveRequest } from '@shared/types/extensions/apikey';

let directory: string | undefined;
afterEach(async () => {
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
    markRuntimeArtifactActive: vi.fn(async () => undefined),
    markRuntimeArtifactRetired: vi.fn(async () => undefined),
    listGatewayUsageSources: vi.fn(async () => [source]),
  };
  const connector = {
    configureGatewayProvider: vi.fn(),
    retireGatewayProvider: vi.fn(async () => ({ retired: true })),
  };
  const runsPath = path.join(directory, 'runs.json');
  const runtime = createGatewayLaunchRuntime({ feature, connector, runsPath });
  const input = {
    teamName: 'sandbox',
    expectedMembers: [
      { name: 'worker', model: toOpenCodeGatewayProviderId(source) + '/gateway-model' },
    ],
  } as Parameters<TeamLaunchRuntimeAdapter['launch']>[0];
  const store = new GatewayRunMetadataStore(runsPath);
  return { source, feature, connector, runtime, input, store };
}

async function setupLead(managed: boolean) {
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
  });
  const profile = await feature.saveGatewayProfile({
    displayName: 'Synthetic lead',
    baseUrl: 'https://gateway.test',
  });
  const request = {
    teamName: 'sandbox',
    memberName: 'team-lead',
    profileId: profile.id,
    apiKey: 'synthetic-lead-secret',
  };
  const binding = managed
    ? await feature.bindManagedGetTokMember(request, {
        kind: 'gettok',
        accountId: '1',
        grantId: 'synthetic-grant',
        bindingId: 'synthetic-binding',
        keyId: '1',
        revision: 1,
        runtimeId: 'opencode',
        modelId: 'gpt-5',
      })
    : await feature.bindGatewayMember(request);
  const connector = {
    configureGatewayProvider: vi.fn(),
    retireGatewayProvider: vi.fn(async () => ({ retired: true })),
  };
  const runtime = createGatewayLaunchRuntime({
    feature,
    connector,
    runsPath: path.join(directory, 'runs.json'),
  });
  keys.readValueById.mockClear();
  return { feature, runtime, connector, binding, keys, values };
}

describe('ordinary and managed OpenCode lead resolution', () => {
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
      }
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
