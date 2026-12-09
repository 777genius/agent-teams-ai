import {
  buildOpenCodeGatewayModelRoute,
  toOpenCodeGatewayProviderId,
} from '../adapters/output/GatewayRuntimeMappings';

import type { GatewayUsageSourceInfo } from '../../core/application/usage';
import type { GatewayProviderState, GatewayUsageSource } from '../../core/domain';

/** Project the runtime's source-owned team/member/usageRef/model identity without its secret. */
export function getManagedModelRoute(source: GatewayUsageSource | undefined): string | undefined {
  if (!source?.managed) return undefined;
  return buildOpenCodeGatewayModelRoute({
    providerId: toOpenCodeGatewayProviderId(source),
    defaultModelId: source.managed.modelId,
  });
}

/** Retire a usage source only after its last binding has been removed. */
export function retireGatewayUsageSource(
  state: GatewayProviderState,
  gatewayUsageRef: string,
  nowIso: string
): void {
  if (state.bindings.some((binding) => binding.gatewayUsageRef === gatewayUsageRef)) return;
  const source = state.sources.find((candidate) => candidate.gatewayUsageRef === gatewayUsageRef);
  if (!source) return;
  source.hasActiveBinding = false;
  source.lastUnboundAt = nowIso;
}

/** Keep a provisional replacement's rollback source out of the retirement queue. */
export function retireOrRetainPreviousGatewaySource(
  state: GatewayProviderState,
  previous: GatewayProviderState['bindings'][number],
  replacement: GatewayProviderState['bindings'][number],
  managedDraft: boolean,
  nowIso: string
): void {
  if (
    managedDraft &&
    replacement.draftChange?.previous?.gatewayUsageRef === previous.gatewayUsageRef
  ) {
    const retained = state.sources.find(
      (candidate) => candidate.gatewayUsageRef === previous.gatewayUsageRef
    );
    if (retained) {
      retained.hasActiveBinding = true;
      delete retained.lastUnboundAt;
    }
    return;
  }
  retireGatewayUsageSource(state, previous.gatewayUsageRef, nowIso);
}

export function sourceToUsageInfo(source: GatewayUsageSource): GatewayUsageSourceInfo {
  return {
    managed: source.managed,
    fundingSource: source.fundingSource,
    gatewayUsageRef: source.gatewayUsageRef,
    canonicalEndpoint: source.canonicalEndpoint,
    allowPrivateNetwork: source.allowPrivateNetwork,
    teamName: source.teamName,
    memberName: source.memberName,
    agentId: source.agentId ?? `${source.teamName}:${source.memberName}`,
    firstUsageDay: source.firstUsageDay,
    hasActiveBinding: source.hasActiveBinding,
    lastBoundAt: source.lastBoundAt,
    lastUnboundAt: source.lastUnboundAt,
    hasRuntimeArtifact: source.hasRuntimeArtifact,
    runtimeArtifactRetiredAt: source.runtimeArtifactRetiredAt,
  };
}
