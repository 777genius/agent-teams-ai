import { describe, expect, it, vi } from 'vitest';

import {
  type OpenCodeRuntimeAdapterPreparationPorts,
  prepareOpenCodeRuntimeAdapterLaunch,
} from '../TeamProvisioningOpenCodeRuntimeAdapterPreparation';

import type { TeamRuntimeLanePlan } from '@features/team-runtime-lanes';
import type { TeamCreateRequest, TeamLaunchRequest, TeamProviderId } from '@shared/types';

function createRequest(overrides: Partial<TeamCreateRequest> = {}): TeamCreateRequest {
  return {
    teamName: 'alpha',
    cwd: '/repo',
    members: [],
    leadPrompt: 'lead',
    tasks: [],
    providerId: 'opencode',
    providerBackendId: 'adapter',
    model: 'gpt-5',
    effort: 'high',
    ...overrides,
  } as TeamCreateRequest;
}

function launchRequest(overrides: Partial<TeamLaunchRequest> = {}): TeamLaunchRequest {
  return {
    teamName: 'alpha',
    cwd: '/repo',
    providerId: 'opencode',
    providerBackendId: 'adapter',
    model: 'gpt-5',
    effort: 'high',
    ...overrides,
  } as TeamLaunchRequest;
}

function lanePlan(members: TeamCreateRequest['members']): TeamRuntimeLanePlan {
  return {
    mode: 'pure_opencode',
    primaryMembers: members,
    allMembers: members,
    sideLanes: [],
  } as TeamRuntimeLanePlan;
}

function createPorts(
  overrides: Partial<OpenCodeRuntimeAdapterPreparationPorts> = {}
): OpenCodeRuntimeAdapterPreparationPorts {
  return {
    resolveClaudePath: vi.fn().mockResolvedValue('/usr/bin/claude'),
    buildProvisioningEnv: vi.fn().mockResolvedValue({ env: { A: 'B' }, providerArgs: ['--x'] }),
    resolveProviderDefaultModel: vi.fn().mockResolvedValue('opencode/default'),
    resolveOpenCodeMemberWorkspacesForRuntime: vi.fn(
      async (params: {
        teamName: string;
        baseCwd: string;
        leadProviderId?: TeamProviderId;
        members: TeamCreateRequest['members'];
      }) =>
        params.members.map((member) => ({
          ...member,
          cwd: member.cwd ?? `${params.baseCwd}/${member.name}`,
        }))
    ),
    planRuntimeLanesOrThrow: vi.fn((_leadProviderId, members) => lanePlan(members)),
    buildOpenCodeRuntimeAdapterLaunchMembers: vi.fn((request, members) => [
      {
        name: 'team-lead',
        role: 'Team Lead',
        providerId: request.providerId,
        providerBackendId: request.providerBackendId,
        model: request.model,
        effort: request.effort,
      },
      ...members,
    ]),
    ...overrides,
  };
}

describe('OpenCode runtime adapter preparation', () => {
  it('materializes defaults, resolves workspaces, plans lanes, and builds runtime members', async () => {
    const members: TeamCreateRequest['members'] = [
      { name: 'dev', role: 'Developer', providerId: 'opencode' },
    ];
    const ports = createPorts();

    const result = await prepareOpenCodeRuntimeAdapterLaunch(
      {
        request: createRequest(),
        members,
      },
      ports
    );

    expect(ports.resolveOpenCodeMemberWorkspacesForRuntime).toHaveBeenCalledWith({
      teamName: 'alpha',
      baseCwd: '/repo',
      leadProviderId: 'opencode',
      members: [expect.objectContaining({ name: 'dev', model: 'gpt-5' })],
    });
    expect(ports.planRuntimeLanesOrThrow).toHaveBeenCalledWith(
      'opencode',
      [expect.objectContaining({ name: 'dev', cwd: '/repo/dev', model: 'gpt-5' })],
      '/repo'
    );
    expect(ports.buildOpenCodeRuntimeAdapterLaunchMembers).toHaveBeenCalledWith(
      expect.objectContaining({
        providerBackendId: 'adapter',
        model: 'gpt-5',
        effort: 'high',
      }),
      [expect.objectContaining({ name: 'dev', cwd: '/repo/dev', model: 'gpt-5' })],
      result.lanePlan
    );
    expect(result.launchRequest).toEqual(expect.objectContaining({ model: 'gpt-5' }));
    expect(result.effectiveMembers).toEqual([
      expect.objectContaining({ name: 'dev', cwd: '/repo/dev', model: 'gpt-5' }),
    ]);
    expect(result.runtimeLaunchMembers).toEqual([
      expect.objectContaining({
        name: 'team-lead',
        providerBackendId: 'adapter',
        model: 'gpt-5',
        effort: 'high',
      }),
      expect.objectContaining({ name: 'dev' }),
    ]);
  });

  it('uses launch request fields when preparing an existing team launch', async () => {
    const members: TeamCreateRequest['members'] = [
      { name: 'reviewer', role: 'Reviewer', providerId: 'opencode', model: 'gpt-5' },
    ];
    const ports = createPorts();

    const result = await prepareOpenCodeRuntimeAdapterLaunch(
      {
        request: launchRequest({ cwd: '/new-repo', limitContext: true }),
        members,
      },
      ports
    );

    expect(ports.resolveOpenCodeMemberWorkspacesForRuntime).toHaveBeenCalledWith(
      expect.objectContaining({
        teamName: 'alpha',
        baseCwd: '/new-repo',
        leadProviderId: 'opencode',
      })
    );
    expect(ports.planRuntimeLanesOrThrow).toHaveBeenCalledWith(
      'opencode',
      [expect.objectContaining({ name: 'reviewer', cwd: '/new-repo/reviewer' })],
      '/new-repo'
    );
    expect(result.launchRequest.cwd).toBe('/new-repo');
    expect(result.launchRequest.limitContext).toBe(true);
  });
});

describe('managed GetTok lead credential isolation', () => {
  it.each([
    [false, undefined],
    [true, undefined],
    [false, '__provider_default__'],
    [true, '__provider_default__'],
    [true, '  '],
  ] as const)(
    'inherits only a raw model from a managed teammate (binding %s, lead %j)',
    async (managedLead, model) => {
      const memberRoute = 'gateway-alpha-metered-0123456789ab/gpt-5';
      const leadRoute = 'gateway-alpha-team-lead-abcdef012345/gpt-5';
      const request = launchRequest({ model });
      const members: TeamCreateRequest['members'] = [
        { name: 'metered', role: 'Developer', providerId: 'opencode', model: memberRoute },
        { name: 'ordinary', role: 'Reviewer', providerId: 'opencode' },
      ];
      const resolveLeadGatewayModel = vi.fn(async (leadRequest: TeamLaunchRequest) => {
        expect(leadRequest.model).toBe('gpt-5');
        return managedLead ? leadRoute : undefined;
      });
      const result = await prepareOpenCodeRuntimeAdapterLaunch(
        { request, members },
        createPorts({ resolveLeadGatewayModel })
      );
      expect(resolveLeadGatewayModel).toHaveBeenCalledOnce();
      expect(result.runtimeLaunchMembers[0]).toMatchObject({
        name: 'team-lead',
        model: managedLead ? leadRoute : 'gpt-5',
      });
      expect(result.effectiveMembers[0]).toMatchObject({ name: 'metered', model: memberRoute });
      expect(result.effectiveMembers[1]).toMatchObject({ name: 'ordinary', model: 'gpt-5' });
      expect(request.model).toBe(model);
      expect(members[0].model).toBe(memberRoute);
      expect(members[1].model).toBeUndefined();
    }
  );
  it('preserves a provider-shaped lead route when no managed source proves ownership', async () => {
    const route = 'gateway-alpha-team-lead-0123456789ab/gpt-5';
    const resolveLeadGatewayModel = vi.fn(async () => undefined);
    const result = await prepareOpenCodeRuntimeAdapterLaunch(
      {
        request: launchRequest({ model: route }),
        members: [{ name: 'ordinary', role: 'Developer', providerId: 'opencode' }],
      },
      createPorts({ resolveLeadGatewayModel })
    );
    expect(resolveLeadGatewayModel).toHaveBeenCalledOnce();
    expect(result.launchRequest.model).toBe(route);
    expect(result.runtimeLaunchMembers[0]).toMatchObject({ name: 'team-lead', model: route });
  });

  it.each(['', ' ', '\t\n'])(
    'rebuilds a persisted lead route without inheriting it into an ordinary teammate (padding %j)',
    async (padding) => {
      const leadRoute = 'gateway-alpha-team-lead-0123456789ab/gpt-5';
      const resolveLeadGatewayModel = vi.fn(async () => leadRoute);
      const result = await prepareOpenCodeRuntimeAdapterLaunch(
        {
          request: launchRequest({ model: `${padding}${leadRoute}${padding}` }),
          members: [
            { name: 'ordinary', role: 'Developer', providerId: 'opencode' },
            { name: 'external', role: 'Reviewer', providerId: 'codex', model: 'native-model' },
          ],
        },
        createPorts({ resolveLeadGatewayModel })
      );
      expect(resolveLeadGatewayModel).toHaveBeenCalledTimes(1);
      expect(result.runtimeLaunchMembers[0]).toMatchObject({ name: 'team-lead', model: leadRoute });
      expect(result.effectiveMembers[0]).toMatchObject({ name: 'ordinary', model: 'gpt-5' });
      expect(result.effectiveMembers[1]).toMatchObject({ name: 'external', model: 'native-model' });
    }
  );
});
