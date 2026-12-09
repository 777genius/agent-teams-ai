import {
  getExplicitLaunchModelSelection,
  getInheritableGatewayModel,
} from './TeamProvisioningMemberSpecs';
import {
  materializeOpenCodeRuntimeAdapterDefaults,
  type OpenCodeRuntimeDefaultsPorts,
} from './TeamProvisioningOpenCodeRuntimeDefaults';

import type { TeamRuntimeLanePlan } from '@features/team-runtime-lanes';
import type { TeamCreateRequest, TeamLaunchRequest, TeamProviderId } from '@shared/types';

export interface OpenCodeRuntimeAdapterPreparationPorts extends OpenCodeRuntimeDefaultsPorts {
  resolveLeadGatewayModel?(
    request: TeamCreateRequest | TeamLaunchRequest
  ): Promise<string | undefined>;
  resolveOpenCodeMemberWorkspacesForRuntime(params: {
    teamName: string;
    baseCwd: string;
    leadProviderId?: TeamProviderId;
    members: TeamCreateRequest['members'];
  }): Promise<TeamCreateRequest['members']>;
  planRuntimeLanesOrThrow(
    leadProviderId: TeamProviderId | undefined,
    members: TeamCreateRequest['members'],
    baseCwd?: string
  ): TeamRuntimeLanePlan;
  buildOpenCodeRuntimeAdapterLaunchMembers(
    request: TeamCreateRequest | TeamLaunchRequest,
    members: TeamCreateRequest['members'],
    lanePlan?: TeamRuntimeLanePlan
  ): TeamCreateRequest['members'];
}

export interface PreparedOpenCodeRuntimeAdapterLaunch<
  TRequest extends TeamCreateRequest | TeamLaunchRequest,
> {
  launchRequest: TRequest;
  effectiveMembers: TeamCreateRequest['members'];
  lanePlan: TeamRuntimeLanePlan;
  runtimeLaunchMembers: TeamCreateRequest['members'];
}

export async function prepareOpenCodeRuntimeAdapterLaunch<
  TRequest extends TeamCreateRequest | TeamLaunchRequest,
>(
  params: {
    request: TRequest;
    members: TeamCreateRequest['members'];
  },
  ports: OpenCodeRuntimeAdapterPreparationPorts
): Promise<PreparedOpenCodeRuntimeAdapterLaunch<TRequest>> {
  const explicitModel = getExplicitLaunchModelSelection(params.request.model);
  const explicitLeadRoute = explicitModel
    ? await ports.resolveLeadGatewayModel?.(params.request)
    : undefined;
  // Persisted OpenCode routes carry a participant's credential identity. Only the raw
  // model may participate in ordinary model inheritance on a subsequent launch.
  const request =
    params.request.providerId === 'opencode' && explicitModel && explicitLeadRoute
      ? {
          ...params.request,
          model: getInheritableGatewayModel(explicitModel, explicitLeadRoute),
        }
      : params.request;
  const materialized = await materializeOpenCodeRuntimeAdapterDefaults(
    { ...params, request },
    ports
  );
  const launchRequest = materialized.request;
  const effectiveMembers = await ports.resolveOpenCodeMemberWorkspacesForRuntime({
    teamName: launchRequest.teamName,
    baseCwd: launchRequest.cwd,
    leadProviderId: launchRequest.providerId,
    members: materialized.members,
  });
  const lanePlan = ports.planRuntimeLanesOrThrow(
    launchRequest.providerId,
    effectiveMembers,
    launchRequest.cwd
  );
  // Resolve the lead after ordinary model inheritance: its credential-bearing route must not
  // be copied into another participant's independent connection.
  const leadGatewayModel = explicitModel
    ? explicitLeadRoute
    : await ports.resolveLeadGatewayModel?.(launchRequest);
  if (leadGatewayModel) launchRequest.model = leadGatewayModel;
  const runtimeLaunchMembers = ports.buildOpenCodeRuntimeAdapterLaunchMembers(
    launchRequest,
    effectiveMembers,
    lanePlan
  );

  return {
    launchRequest,
    effectiveMembers,
    lanePlan,
    runtimeLaunchMembers,
  };
}
