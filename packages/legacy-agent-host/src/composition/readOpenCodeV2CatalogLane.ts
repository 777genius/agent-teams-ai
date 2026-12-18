import { OpenCodeManagementError } from '../adapters/providers/OpenCodeManagementHost.js';
import { assertOpenCodeV2CatalogResultCurrent } from '../adapters/providers/openCodeV2CatalogResultGuards.js';
import { createOpenCodeCatalogDiagnostic } from '../adapters/providers/createClaudeCloseDiagnostic.js';
import { assertManagementTarget } from '../management/commandRecords.js';
import type { ProviderManagementCatalog } from '../management/contracts.js';
import type { OpenCodeManagementProfile } from '../management/profile.js';
import type { ProviderManagementOperationPorts } from './createHostProviderManagementComposition.js';

export interface OpenCodeV2CatalogInput {
  readonly profileId: string;
  readonly configRevision: string;
  readonly providerId?: string | undefined;
  readonly includeModels?: boolean | undefined;
  readonly runtimeOnly?: true | undefined;
}

/**
 * Only byte-identical requests share a read. Directory, include-models, explicit
 * provider and runtime reads prepare different native owners, so no mode is a proven
 * projection of another. The key covers every field of the validated input, so a new
 * request field can never merge two different requests. `undefined` equals an absent
 * field; `false` stays distinct from both on purpose.
 */
export function openCodeV2CatalogRequestKey(input: OpenCodeV2CatalogInput): string {
  return JSON.stringify(
    Object.entries(input)
      .filter(([, value]) => value !== undefined)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
  );
}

/** Admitted V2 catalog request; the lane serializes and may join identical waiting reads. */
export async function readOpenCodeV2CatalogLane(
  ports: ProviderManagementOperationPorts,
  input: OpenCodeV2CatalogInput,
  profile: OpenCodeManagementProfile,
  deadline: number,
  requestId?: string | number
): Promise<ProviderManagementCatalog> {
  const target = ports.credentialTarget(profile);
  const observe = createOpenCodeCatalogDiagnostic(requestId, input);
  const currentTarget = () => {
    const current = ports.select(input.profileId, input.configRevision);
    assertManagementTarget(target, ports.credentialTarget(current));
    return current;
  };
  // Status, directory and provider reads share this original metadata owner; the lane
  // completes the whole previous read before another mode can close its child.
  const read = ports.v2CatalogReads.read(
    profile.profileId,
    openCodeV2CatalogRequestKey(input),
    {
      start: () => {
        observe('started');
        const current = currentTarget();
        if (Date.now() >= deadline) throw new OpenCodeManagementError('held');
        return { profile: current, deadline, observe };
      },
      // Each participant re-proves its own currency before it receives the result.
      finish: (result) => {
        ports.assertCurrent();
        currentTarget();
        assertOpenCodeV2CatalogResultCurrent(result);
      },
      expired: () => new OpenCodeManagementError('held'),
    },
    // Stage diagnostics follow the first admitted participant, the one that drives the read.
    (current, readDeadline, readObserve) =>
      ports.readV2Catalog(current, input, readDeadline, readObserve)
  );
  observe(read.joined ? 'joined' : 'queued');
  const result = await read.result;
  observe('returned');
  return result;
}
