import {
  buildOpenCodeGatewayModelRoute,
  toOpenCodeGatewayProviderId,
} from '../adapters/output/GatewayRuntimeMappings';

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
