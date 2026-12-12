import { isDeepStrictEqual } from 'node:util';

import { GatewayStorePublicationError } from '../../core/application/ports';
import { readGatewayHostCreationReceipt } from '../../core/domain';

import type { GatewayProviderStorePort } from '../../core/application/ports';
import type { GatewayHostCreationReceipt, GatewayUsageSource } from '../../core/domain';

/** Source ownership is durable before the original Host create is allowed to execute. */
export function retainHostTeamCreation(
  store: GatewayProviderStorePort,
  receipts: readonly GatewayHostCreationReceipt[]
): Promise<GatewayHostCreationReceipt[]> {
  const captured = receipts.map(readGatewayHostCreationReceipt);
  return store
    .mutate((state) => {
      const installed: GatewayHostCreationReceipt[] = [];
      for (const receipt of captured) {
        const source = state.sources.find(
          (entry) => entry.gatewayUsageRef === receipt.gatewayUsageRef
        );
        if (source?.hostCreation && isDeepStrictEqual(source.hostCreation, receipt)) continue;
        const binding = state.bindings.find(
          (entry) =>
            entry.teamName === receipt.teamName &&
            entry.memberName === receipt.memberName &&
            entry.gatewayUsageRef === receipt.gatewayUsageRef &&
            entry.boundAt === receipt.boundAt
        );
        if (
          !source?.managed ||
          !binding?.draftOwner ||
          source.teamName !== receipt.teamName ||
          source.memberName !== receipt.memberName ||
          (binding.ownershipSelection !== undefined &&
            binding.ownershipSelection !== receipt.teamName)
        )
          throw new Error('The original Host creation funding changed. Refresh and retry.');
        if (source.hostCreation) {
          if (!isDeepStrictEqual(source.hostCreation, receipt))
            throw new Error('The funding receipt already belongs to another Host creation.');
        } else {
          source.hostCreation = structuredClone(receipt);
          installed.push(receipt);
        }
      }
      return installed;
    })
    .catch(async (error: unknown) => {
      // This call has not dispatched. Retain prior intents, but release only markers
      // this failed publication installed if the existing store can confirm cleanup.
      if (error instanceof GatewayStorePublicationError && Array.isArray(error.publishedResult)) {
        try {
          await forgetHostTeamCreation(
            store,
            error.publishedResult.map(readGatewayHostCreationReceipt)
          );
        } catch {
          /* Recovery retains custody. */
        }
      }
      throw error;
    });
}

/** Only proven no-dispatch may release markers installed by that exact attempt. */
export function forgetHostTeamCreation(
  store: GatewayProviderStorePort,
  receipts: readonly GatewayHostCreationReceipt[]
): Promise<void> {
  return store.mutate((state) => {
    for (const receipt of receipts) {
      const source = state.sources.find(
        (entry) => entry.gatewayUsageRef === receipt.gatewayUsageRef
      );
      if (source && isDeepStrictEqual(source.hostCreation, receipt)) delete source.hostCreation;
    }
  });
}

/** A replacement keeps its original source's pending owner until that exact create settles. */
export function gatewayHostCreationForSources(
  ...sources: (GatewayUsageSource | undefined)[]
): GatewayHostCreationReceipt | undefined {
  const receipts = sources.flatMap((source) => (source?.hostCreation ? [source.hostCreation] : []));
  const original = receipts[0];
  if (
    receipts.some(
      (receipt) =>
        receipt.ownerResourceRef !== original.ownerResourceRef ||
        receipt.contextId !== original.contextId ||
        receipt.commandId !== original.commandId ||
        receipt.payloadJson !== original.payloadJson
    )
  )
    throw new Error('The original Host creation ownership is ambiguous.');
  return original;
}
