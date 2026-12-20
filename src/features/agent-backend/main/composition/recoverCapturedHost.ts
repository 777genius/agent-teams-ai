import {
  assertBackendRequestGuard,
  BackendRoutingError,
  ownerKey,
} from '../application/backendBinding';
import {
  CapturedHostClient,
  type CapturedHostClientOptions,
} from '../infrastructure/CapturedHostClient';
import { readMainWindowsCustodySource } from '../infrastructure/CapturedWindowsCustody';
import {
  assertRetainedDesktopBackendDescriptor,
  loadDesktopBackendDescriptor,
  readRetainedDesktopOwnerOriginal,
} from '../infrastructure/loadDesktopBackendDescriptor';

import type {
  BackendHostRecoveryRequest,
  BackendHostRecoveryResult,
} from '../../contracts/operations';
import type { BackendOwnerRef, BackendRequestGuard } from '../application/backendBinding';
import type { BackendOwnerRouter, CapturedBackendOwner } from '../application/BackendOwnerRouter';
import type {
  DesktopBackendDescriptor,
  DesktopBackendDescriptorSelection,
  RetainedDesktopBackendDescriptor,
} from '../infrastructure/loadDesktopBackendDescriptor';

interface CapturedHostRecoveryComposition {
  selection: DesktopBackendDescriptorSelection | null;
  descriptor(): DesktopBackendDescriptor | undefined;
  retainedDescriptor(): RetainedDesktopBackendDescriptor | undefined;
  router(): BackendOwnerRouter | undefined;
  definitions(): readonly DesktopBackendDescriptor['handles'][number][];
  clients: Map<string, CapturedBackendOwner>;
  isCurrent(): boolean;
  clientOptions(owner: BackendOwnerRef): CapturedHostClientOptions;
}

/**
 * No initialization or automatic start: only the original explicit recovery conversation.
 * One rule on every platform: a `host-unavailable` owner gets a new client for the same profile,
 * exactly as an app start would create it. Windows additionally keeps its original Main custody.
 */
export async function recoverCapturedHost(
  request: BackendHostRecoveryRequest,
  guard: BackendRequestGuard | undefined,
  options: CapturedHostRecoveryComposition
): Promise<BackendHostRecoveryResult> {
  assertBackendRequestGuard(guard);
  const selection = options.selection,
    descriptor = options.descriptor(),
    retainedDescriptor = options.retainedDescriptor(),
    router = options.router();
  if (!guard || !selection || !descriptor || !router || !options.isCurrent())
    throw new BackendRoutingError('unavailable');
  const matches = options.definitions().filter((row) => row.handleId === request.handle.handleId);
  if (matches.length !== 1) throw new BackendRoutingError('hold');
  const definition = matches[0];
  const key = ownerKey(definition.owner),
    original = options.clients.get(key);
  if (!original) throw new BackendRoutingError('hold');
  const nativeCustody = original.nativeCustody,
    profile = original.client.profile;
  const capturedDefinition = JSON.stringify(definition);
  const capturedDescriptor = JSON.stringify(descriptor);
  const owner = descriptor.owners.find((row) => ownerKey(row) === key);
  if (
    !owner ||
    JSON.stringify(owner.profile) !== JSON.stringify(profile) ||
    owner.storageRoot !== original.storageRoot
  )
    throw new BackendRoutingError('hold');
  if (!retainedDescriptor || retainedDescriptor.descriptor !== descriptor)
    throw new BackendRoutingError('hold');
  const originalInput = readRetainedDesktopOwnerOriginal(retainedDescriptor, owner);
  if (!originalInput) throw new BackendRoutingError('hold');
  const promptOptions = options.clientOptions(definition.owner);
  let selected = original;
  const isCurrent = (client: CapturedHostClient) => {
    const definitions = options
      .definitions()
      .filter((row) => row.handleId === request.handle.handleId);
    return (
      options.isCurrent() &&
      options.descriptor() === descriptor &&
      options.retainedDescriptor() === retainedDescriptor &&
      options.router() === router &&
      options.clients.get(key) === selected &&
      selected.client === client &&
      selected.nativeCustody === nativeCustody &&
      definitions.length === 1 &&
      JSON.stringify(definitions[0]) === capturedDefinition
    );
  };
  return router.recover(
    request,
    {
      owner: definition.owner,
      scope: definition.scope,
      ...(nativeCustody ? { nativeCustody } : {}),
      isCurrent,
      async verify(assertCurrent) {
        assertCurrent();
        assertRetainedDesktopBackendDescriptor(retainedDescriptor);
        if (readRetainedDesktopOwnerOriginal(retainedDescriptor, owner) !== originalInput)
          throw new BackendRoutingError('hold');
        const fresh = await loadDesktopBackendDescriptor(selection);
        assertCurrent();
        if (
          JSON.stringify(fresh) !== capturedDescriptor ||
          (nativeCustody && !readMainWindowsCustodySource(profile))
        )
          throw new BackendRoutingError('hold');
        assertRetainedDesktopBackendDescriptor(retainedDescriptor);
        if (readRetainedDesktopOwnerOriginal(retainedDescriptor, owner) !== originalInput)
          throw new BackendRoutingError('hold');
        assertCurrent();
      },
      create: (remaining) =>
        new CapturedHostClient(profile, nativeCustody, remaining, promptOptions),
      install(previous, candidate) {
        assertBackendRequestGuard(guard);
        if (!isCurrent(previous)) throw new BackendRoutingError('hold');
        const next = { ...selected, client: candidate };
        options.clients.set(key, next);
        selected = next;
      },
    },
    guard
  );
}
