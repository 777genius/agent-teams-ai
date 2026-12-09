import {
  buildOpenCodeGatewayModelRoute,
  toOpenCodeGatewayProviderId,
} from '../adapters/output/GatewayRuntimeMappings';

import type { GatewayProviderStorePort } from '../../core/application/ports';
import type { GatewayProviderState, GatewayUsageSource } from '../../core/domain';
import type { GatewayCredentialStore } from '../adapters/output/GatewayCredentialStore';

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
  if (
    state.bindings.some(
      (binding) =>
        binding.gatewayUsageRef === gatewayUsageRef ||
        binding.draftChange?.previous?.gatewayUsageRef === gatewayUsageRef
    )
  )
    return;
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

/** A rollback is a new binding publication; old UI receipts must never match it. */
export function issueGatewayBindingReceipt(
  state: GatewayProviderState,
  source: GatewayUsageSource,
  now: Date,
  previousBoundAt?: string,
  previousSourceBoundAt: string | null = source.lastBoundAt
): string {
  const priorTimes = [
    previousBoundAt,
    previousSourceBoundAt,
    source.lastIssuedBoundAt,
    state.bindingWatermarks?.[source.keyFingerprint],
  ]
    .map((value) => Date.parse(value ?? ''))
    .filter((time) => Number.isFinite(new Date(time + 1).getTime()));
  const boundAt = new Date(
    Math.max(now.getTime(), ...priorTimes.map((time) => time + 1))
  ).toISOString();
  source.lastIssuedBoundAt = boundAt;
  state.bindingWatermarks ??= {};
  state.bindingWatermarks[source.keyFingerprint] = boundAt;
  return boundAt;
}

export function rememberGatewayBindingReceipt(
  state: GatewayProviderState,
  source: GatewayUsageSource
): void {
  state.bindingWatermarks ??= {};
  const receipt = source.lastIssuedBoundAt ?? source.lastBoundAt;
  if (Date.parse(state.bindingWatermarks[source.keyFingerprint] ?? '') >= Date.parse(receipt))
    return;
  state.bindingWatermarks[source.keyFingerprint] = receipt;
}

/** Remove only a vault record whose durable binding/source publication is absent. */
export async function removeUnreferencedGatewayCredentials(
  store: GatewayProviderStorePort,
  credentials: Pick<GatewayCredentialStore, 'remove'> | undefined,
  storageRefs: readonly string[]
): Promise<void> {
  if (!credentials) return;
  for (const ref of new Set(storageRefs)) {
    const current = await store.read();
    if (
      !current.sources.some((source) => source.secretStorageRef === ref) &&
      !current.bindings.some(
        (binding) => binding.apiKeyRef === ref || binding.draftChange?.previous?.apiKeyRef === ref
      )
    )
      await credentials.remove(ref);
  }
}
