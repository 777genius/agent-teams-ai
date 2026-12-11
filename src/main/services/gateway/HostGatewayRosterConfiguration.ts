import { hostTeamSelectionKey } from '@features/agent-backend/contracts';

import { createHostGatewayTeamOwnership } from './HostGatewayTeamOwnership';

import type { CaptureHostTeamReads, HostTeamOperation } from '@features/agent-backend/main';

/** Use the existing reentrant configuration fence before any roster ledger lock. */
export function createHostGatewayRosterConfiguration(deps: {
  captureHost: CaptureHostTeamReads;
  configurationOperation<T>(teamName: string, work: () => Promise<T>): Promise<T>;
}) {
  return async <T>(operation: HostTeamOperation, work: () => Promise<T>): Promise<T> => {
    if (
      !operation.handle ||
      (operation.method !== 'team.roster.read' && operation.method !== 'team.roster.replace')
    )
      throw new Error('The original Host roster operation is unavailable.');
    const reads = await deps.captureHost();
    if (!reads || reads.contextId !== operation.contextId || reads.unavailableOwners.length)
      throw new Error('Host roster ownership is unavailable.');
    const selection = hostTeamSelectionKey(operation.handle.handleId);
    if (reads.connection(selection).ownerResourceRef !== operation.ownerResourceRef)
      throw new Error('The original Host roster owner changed.');
    const owner = await createHostGatewayTeamOwnership(async () => reads).resolveTeamName(
      selection
    );
    return deps.configurationOperation(owner.teamName, async () => {
      owner.assertCurrent();
      return work();
    });
  };
}
