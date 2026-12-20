import {
  buildOpenCodeGatewayArtifactConfigureInput,
  buildOpenCodeGatewayModelRoute,
  getManagedModelRoute,
} from '@features/gateway-provider/main';

import { gatewayModel, isManagedHostModel } from './HostGatewayModelSelection';

import type { HostGatewayMember } from './HostGatewayModelSelection';
import type { HostTeamOperation } from '@features/agent-backend/main';
import type {
  GatewayProviderFeatureFacade,
  ResolvedMemberGatewayConnection,
} from '@features/gateway-provider/main';
import type { OpenCodeLocalProviderConnector } from '@features/runtime-provider-management/main';

export interface HostGatewayArtifactDeps {
  feature: Pick<
    GatewayProviderFeatureFacade,
    'resolveMemberConnection' | 'markRuntimeArtifactActive'
  >;
  connector: Pick<OpenCodeLocalProviderConnector, 'configureGatewayProvider'>;
  assertArtifactOwner?(
    operation: HostTeamOperation,
    providerId: string
  ): Promise<(() => void) | void> | (() => void) | void;
}

export interface HostGatewayArtifactSelection {
  teamName: string;
  ownershipSelection?: string;
  current(): void;
}

export type HostGatewayRouteSnapshot = Awaited<
  ReturnType<GatewayProviderFeatureFacade['readGatewayRetirementSnapshot']>
>;

export interface PreparedHostGatewayArtifact {
  connection: ResolvedMemberGatewayConnection;
  /** Records the runtime artifact before the existing writer adds or reuses its provider entry. */
  materialize(): Promise<void>;
}

/**
 * Resolve one participant's exactly bound gateway route. Null keeps an unbound
 * ordinary route; a managed route without its saved receipt is refused.
 */
export async function resolveHostGatewayArtifact(
  deps: HostGatewayArtifactDeps,
  operation: HostTeamOperation,
  selected: HostGatewayArtifactSelection,
  member: HostGatewayMember,
  snapshot: HostGatewayRouteSnapshot
): Promise<PreparedHostGatewayArtifact | null> {
  const route = gatewayModel(member.model);
  if (!route) throw new Error('This participant has no gateway route.');
  // Provider IDs are user-controlled OpenCode configuration. The
  // reserved-looking ID shape alone is not proof of GetTok ownership:
  // require the exact saved member route receipt before treating it as paid.
  const { bindings, sources } = snapshot;
  selected.current();
  const exactManagedBinding = bindings.find(
    (binding) =>
      binding.teamName === selected.teamName &&
      binding.memberName === member.name &&
      [binding.gatewayUsageRef, binding.draftChange?.previous?.gatewayUsageRef].some(
        (ref) =>
          ref &&
          getManagedModelRoute(sources.find((source) => source.gatewayUsageRef === ref)) ===
            member.model
      )
  );
  if (!exactManagedBinding) {
    if (isManagedHostModel(member.model, sources))
      throw new Error('This participant no longer owns its saved gateway route.');
    return null;
  }
  if (member.provider !== 'opencode')
    throw new Error('This Agent Teams AI subscription model requires OpenCode.');
  const artifactOwner = await deps.assertArtifactOwner?.(operation, route.sourceId);
  const assertArtifactCurrent = typeof artifactOwner === 'function' ? artifactOwner : undefined;
  selected.current();
  const connection = await deps.feature.resolveMemberConnection(
    selected.teamName,
    member.name,
    route.modelId,
    {
      submittedManagedRoute: member.model,
      ownershipSelection: selected.ownershipSelection,
      ...(operation.method === 'team.roster.replace' ? { observeCommittedRoster: true } : {}),
    }
  );
  selected.current();
  if (!connection) throw new Error('This participant no longer owns its saved gateway route.');
  const artifact = buildOpenCodeGatewayArtifactConfigureInput(connection);
  if (!artifact || buildOpenCodeGatewayModelRoute(artifact.input) !== member.model)
    throw new Error('This participant no longer owns its saved gateway route.');
  return {
    connection,
    async materialize() {
      await deps.feature.markRuntimeArtifactActive(connection.gatewayUsageRef);
      await deps.connector.configureGatewayProvider(artifact.input, artifact.target, () => {
        selected.current();
        assertArtifactCurrent?.();
      });
      assertArtifactCurrent?.();
      selected.current();
    },
  };
}
