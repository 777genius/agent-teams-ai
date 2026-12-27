import { toOpenCodeGatewayProviderId } from '@features/gateway-provider/main';

import {
  buildEffectiveTeamMemberSpecs,
  getExplicitLaunchModelSelection,
  getInheritableGatewayModel,
  normalizeTeamMemberProviderId,
} from './TeamProvisioningMemberSpecs';
import { buildMissingCliError } from './TeamProvisioningRuntimeFailureLabels';

import type { MemberGatewayRuntimeSeams } from './TeamProvisioningMemberGatewayRuntime';
import type { TeamCreateRequest, TeamLaunchRequest, TeamProviderBackendId } from '@shared/types';

export interface OpenCodeRuntimeDefaultProvisioningEnv {
  warning?: string;
  env: Record<string, string | undefined>;
  providerArgs?: string[];
}

export interface OpenCodeRuntimeDefaultsPorts {
  listGatewayMemberBindings?: MemberGatewayRuntimeSeams['listMemberBindings'];
  resolveClaudePath(): Promise<string | null>;
  buildProvisioningEnv(
    providerId: 'opencode',
    providerBackendId: TeamProviderBackendId | undefined
  ): Promise<OpenCodeRuntimeDefaultProvisioningEnv>;
  resolveProviderDefaultModel(
    claudePath: string,
    cwd: string,
    providerId: 'opencode',
    env: Record<string, string | undefined>,
    providerArgs: string[],
    limitContext: boolean
  ): Promise<string | null | undefined>;
}

export async function materializeOpenCodeRuntimeAdapterDefaults<
  TRequest extends TeamCreateRequest | TeamLaunchRequest,
>(
  params: {
    request: TRequest;
    members: TeamCreateRequest['members'];
  },
  ports: OpenCodeRuntimeDefaultsPorts
): Promise<{
  request: TRequest;
  members: TeamCreateRequest['members'];
}> {
  const effectiveMembers = buildEffectiveTeamMemberSpecs(params.members, {
    providerId: params.request.providerId,
    model: params.request.model,
    effort: params.request.effort,
    syncModelsWithLead: params.request.syncModelsWithLead,
  });
  const syncModelsWithLead = params.request.syncModelsWithLead !== false;
  const explicitRootModel = getExplicitLaunchModelSelection(params.request.model);
  const effectiveOpenCodeMembers = effectiveMembers.filter((member) => {
    const providerId = normalizeTeamMemberProviderId(member.providerId) ?? 'opencode';
    return providerId === 'opencode';
  });
  const memberBindings =
    !explicitRootModel && syncModelsWithLead
      ? ((await ports.listGatewayMemberBindings?.(params.request.teamName)) ?? [])
      : [];
  const memberModels = [
    ...new Set(
      effectiveOpenCodeMembers
        .map((member) => {
          const model = member.model?.trim();
          if (!model) return undefined;
          const binding = memberBindings.find(
            (item) =>
              item.memberName === member.name &&
              (item.managed
                ? item.managedModelRoute === model
                : model.startsWith(`${toOpenCodeGatewayProviderId(item)}/`))
          );
          const ownedRoute = binding?.managed
            ? binding.managedModelRoute
            : binding && model.startsWith(`${toOpenCodeGatewayProviderId(binding)}/`)
              ? model
              : undefined;
          return getInheritableGatewayModel(model, ownedRoute);
        })
        .filter((model): model is string => Boolean(model))
    ),
  ];
  const inheritedRootModel = explicitRootModel || !syncModelsWithLead ? undefined : memberModels[0];
  const rootModel = explicitRootModel ?? inheritedRootModel;
  const needsMemberModel = effectiveOpenCodeMembers.some((member) => !member.model?.trim());
  if (rootModel && !needsMemberModel) {
    return {
      request: {
        ...params.request,
        model: rootModel,
      } as TRequest,
      members: effectiveMembers,
    };
  }
  if (rootModel && syncModelsWithLead) {
    return {
      request: {
        ...params.request,
        model: rootModel,
      } as TRequest,
      members: effectiveMembers.map((member) => {
        const providerId = normalizeTeamMemberProviderId(member.providerId) ?? 'opencode';
        if (providerId !== 'opencode' || member.model?.trim()) {
          return member;
        }
        return {
          ...member,
          model: rootModel,
        };
      }),
    };
  }

  const claudePath = await ports.resolveClaudePath();
  if (!claudePath) {
    throw buildMissingCliError();
  }
  const provisioningEnv = await ports.buildProvisioningEnv(
    'opencode',
    params.request.providerBackendId
  );
  if (provisioningEnv.warning) {
    throw new Error(provisioningEnv.warning);
  }
  const resolvedDefaultModel = await ports.resolveProviderDefaultModel(
    claudePath,
    params.request.cwd,
    'opencode',
    provisioningEnv.env,
    provisioningEnv.providerArgs ?? [],
    params.request.limitContext === true
  );
  const normalizedDefaultModel = resolvedDefaultModel?.trim();
  if (!normalizedDefaultModel) {
    throw new Error(
      'Could not resolve the runtime default model for OpenCode teammates. Select an explicit model and retry.'
    );
  }

  return {
    request: {
      ...params.request,
      model: explicitRootModel ?? normalizedDefaultModel,
    } as TRequest,
    members: effectiveMembers.map((member) => {
      const providerId = normalizeTeamMemberProviderId(member.providerId) ?? 'opencode';
      if (providerId !== 'opencode' || member.model?.trim()) {
        return member;
      }
      return {
        ...member,
        model: normalizedDefaultModel,
      };
    }),
  };
}
