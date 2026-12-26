import { randomUUID } from 'node:crypto';

import type { GatewayLaunchSnapshot, GatewayRunMetadataStore } from './GatewayRunMetadataStore';
import type { HostTeamOperation } from '@features/agent-backend/main';

export function createHostMetadataOperation(onFailure?: () => void) {
  return async <T>(required: boolean, action: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await action();
    } catch (error) {
      if (required) throw error;
      onFailure?.();
      return undefined;
    }
  };
}

/** A failed durability acknowledgement cannot authorize a dispatch Main never made. */
export async function publishHostDispatch(
  metadata: Pick<GatewayRunMetadataStore, 'markHostDispatched' | 'abortUnspawnedLaunch'>,
  ids: readonly string[],
  preparedIds: readonly string[],
  prior: readonly GatewayLaunchSnapshot[],
  onFailure?: () => void,
  operation?: HostTeamOperation
) {
  const dispatchId = randomUUID();
  const fresh = preparedIds.filter(
    (id) => !prior.some((row) => row.id === id && row.hostDispatched)
  );
  try {
    let retryAttemptId: string | undefined;
    if (operation?.method === 'team.launch.retry') {
      const payload = operation.payload;
      if (
        !payload ||
        typeof payload !== 'object' ||
        Array.isArray(payload) ||
        typeof payload.attemptId !== 'string'
      )
        throw new Error('The original Host retry attempt is unavailable.');
      retryAttemptId = payload.attemptId;
    }
    return await metadata.markHostDispatched(ids, dispatchId, retryAttemptId);
  } catch (error) {
    await cleanupHostPreparations(
      metadata,
      fresh.map((id) => ({ id, dispatchId })),
      'not-dispatched',
      onFailure,
      error
    );
    await cleanupHostPreparations(
      metadata,
      fresh.map((id) => ({ id })),
      'undispatched-only',
      onFailure,
      error
    );
    throw error;
  }
}

/** Retry the same local receipt after a storage fault; never discard cleanup failures. */
export async function cleanupHostPreparations(
  metadata: Pick<GatewayRunMetadataStore, 'abortUnspawnedLaunch'>,
  receipts: readonly { id: string; dispatchId?: string }[],
  outcome: 'not-dispatched' | 'undispatched-only',
  onFailure?: () => void,
  cause?: unknown
): Promise<void> {
  const results = await Promise.allSettled(
    receipts.map(async ({ id, dispatchId }) => {
      try {
        await metadata.abortUnspawnedLaunch(id, outcome, dispatchId);
      } catch {
        await metadata.abortUnspawnedLaunch(id, outcome, dispatchId);
      }
    })
  );
  const failures = results.flatMap((result) =>
    result.status === 'rejected' ? [result.reason] : []
  );
  if (failures.length) {
    onFailure?.();
    throw new AggregateError(
      failures,
      'The original Host preparation cleanup failed. Retry after storage recovers.',
      { cause }
    );
  }
}
