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
 * Only requests that make the same V2 native read share it. Directory, include-models
 * and explicit provider reads prepare different native owners, so no mode is a proven
 * projection of another. The key covers every validated input field except
 * `runtimeOnly`: the V2 read ignores it (only V1 reads the runtime projection), so
 * `{ runtimeOnly: true }` and `{}` are one physical read here. Any new field still
 * separates requests by default. `undefined` equals an absent field; `false` stays
 * distinct from both on purpose.
 */
export function openCodeV2CatalogRequestKey(input: OpenCodeV2CatalogInput): string {
  const { runtimeOnly: _ignoredByV2Read, ...read } = input;
  return JSON.stringify(
    Object.entries(read)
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
    // Stage diagnostics follow the latest-deadline participant, the one that drives the read.
    (current, readDeadline, readObserve) =>
      ports.readV2Catalog(current, input, readDeadline, readObserve)
  );
  observe(read.joined ? 'joined' : 'queued');
  const result = await read.result;
  observe('returned');
  return result;
}
