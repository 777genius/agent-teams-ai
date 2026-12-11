import {
  buildOpenCodeGatewayModelRoute,
  toOpenCodeGatewayProviderId,
} from '../adapters/output/GatewayRuntimeMappings';

import type { GatewayProviderStorePort } from '../../core/application/ports';
import type { GatewayUsageSourceInfo } from '../../core/application/usage';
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
  // Recreated sources use fresh KDF salts, so old receipts must survive a new fingerprint.
  const priorTimes = [
    previousBoundAt,
    previousSourceBoundAt,
    source.lastIssuedBoundAt,
    ...Object.values(state.bindingWatermarks ?? {}),
  ]
    .map((value) => Date.parse(value ?? ''))
    .filter((time) => Number.isFinite(new Date(time + 1).getTime()));
  const boundAt = new Date(
    priorTimes.reduce((latest, time) => Math.max(latest, time + 1), now.getTime())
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

/** Release the editor only after its unused source is authorized for cleanup. */
export function retainGatewayCredentialCleanup(
  state: GatewayProviderState,
  source: GatewayUsageSource
): string {
  rememberGatewayBindingReceipt(state, source);
  if (source.hasActiveBinding) return source.secretStorageRef;
  delete source.draftOwner;
  delete source.legacyDraftObservation;
  return source.secretStorageRef;
}

/** A released retired source retains the credential cleanup obligation across restart. */
export function isGatewayCredentialCleanupPending(source: GatewayUsageSource): boolean {
  return Boolean(
    source.draftOnly &&
    source.draftOwner === undefined &&
    !source.hasActiveBinding &&
    !source.hasRuntimeArtifact &&
    source.lastUnboundAt
  );
}

/** Delete custody before dropping its last retired source, under the existing writer lock. */
export async function removeUnreferencedGatewayCredentials(
  store: GatewayProviderStorePort,
  credentials: Pick<GatewayCredentialStore, 'remove'> | undefined,
  storageRefs: readonly string[]
): Promise<void> {
  if (!credentials) return;
  for (const ref of new Set(storageRefs)) {
    await store.mutate(async (current) => {
      const sources = current.sources.filter((source) => source.secretStorageRef === ref);
      if (
        sources.some((source) => !isGatewayCredentialCleanupPending(source)) ||
        current.bindings.some(
          (binding) => binding.apiKeyRef === ref || binding.draftChange?.previous?.apiKeyRef === ref
        )
      )
        return;
      await credentials.remove(ref);
      for (const source of sources) rememberGatewayBindingReceipt(current, source);
      current.sources = current.sources.filter((source) => source.secretStorageRef !== ref);
    });
  }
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
    lastIssuedBoundAt: source.lastIssuedBoundAt,
    lastUnboundAt: source.lastUnboundAt,
    hasRuntimeArtifact: source.hasRuntimeArtifact,
    runtimeArtifactRetiredAt: source.runtimeArtifactRetiredAt,
  };
}
