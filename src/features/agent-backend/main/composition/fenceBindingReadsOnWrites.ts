import { BACKEND_READ_OPERATIONS } from '../../contracts/readOperations';

import type { BackendOperation } from '../../contracts/operations';
import type { BackendOperationsFacade } from '../adapters/input/BackendOperationsFacade';
import type { CoalescedBindingDiscovery } from '../application/CoalescedBindingDiscovery';

/**
 * A write and every read after it never join a coalesced discovery that started before it.
 *
 * Most Main Host writes outside this facade need no fence of their own, because only two things
 * change the discovered binding list. One is registering a binding: Team creation, configured
 * creation and the stopped import all go through `registerDynamic`, which invalidates. The other is
 * retiring one on the Host. Main's original-outcome reads can do that, since a purge lookup may
 * finish a deletion, so `createOriginalHostTeamOperations` invalidates around each of them.
 * Schedule runs act inside an existing binding. A new Main path that registers or retires bindings
 * must invalidate.
 */
export function fenceBindingReadsOnWrites(
  facade: BackendOperationsFacade,
  reads: Pick<CoalescedBindingDiscovery, 'invalidate'>
): BackendOperationsFacade {
  const invoke = facade.invoke.bind(facade);
  facade.invoke = async (...args: Parameters<BackendOperationsFacade['invoke']>) => {
    const value: unknown = args[0];
    const operation =
      typeof value === 'object' && value !== null
        ? (value as { operation?: unknown }).operation
        : undefined;
    const writes = !(
      typeof operation === 'string' && BACKEND_READ_OPERATIONS.has(operation as BackendOperation)
    );
    if (writes) reads.invalidate();
    try {
      return await invoke(...args);
    } finally {
      if (writes) reads.invalidate();
    }
  };
  return facade;
}
