import { isDeepStrictEqual } from 'node:util';

import { BackendRoutingError, ownerKey } from '../application/backendBinding';
import { CapturedHostClient } from '../infrastructure/CapturedHostClient';
import {
  capturedLegacyRuntimeSourceGrant,
  capturedRuntimeSourceGrant,
} from '../infrastructure/capturedRuntimeSourceGrant';
import { captureMainWindowsCustody } from '../infrastructure/CapturedWindowsCustody';
import {
  assertRetainedDesktopBackendDescriptor,
  readRetainedDesktopOwnerOriginal,
} from '../infrastructure/loadDesktopBackendDescriptor';

import type { BackendOwnerRouter, CapturedBackendOwner } from '../application/BackendOwnerRouter';
import type {
  DesktopBackendDescriptor,
  RetainedDesktopBackendDescriptor,
} from '../infrastructure/loadDesktopBackendDescriptor';
import type { captureHostPromptSuggestions } from './captureHostPromptSuggestions';
import type { DesktopBackendFeatureOptions } from './DesktopBackendOptions';

/** Register the original descriptor owners in the feature's existing router and client map. */
export function registerDesktopBackendOwners(
  descriptor: DesktopBackendDescriptor,
  retainedDescriptor: RetainedDesktopBackendDescriptor,
  router: BackendOwnerRouter,
  clients: Map<string, CapturedBackendOwner>,
  hostClientOptions: ReturnType<typeof captureHostPromptSuggestions>,
  captureClaudeConnection?: DesktopBackendFeatureOptions['captureClaudeConnection'],
  captureRuntimeTransport?: DesktopBackendFeatureOptions['captureRuntimeTransport']
): void {
  for (const owner of descriptor.owners) {
    const nativeCustody = captureMainWindowsCustody(
      owner.profile,
      (actualOriginal) => {
        assertRetainedDesktopBackendDescriptor(retainedDescriptor);
        const original = readRetainedDesktopOwnerOriginal(retainedDescriptor, owner);
        if (!original) throw new BackendRoutingError('hold');
        original.profile.assertCurrent();
        original.descriptor.assertCurrent();
        const selected = (descriptor.management ?? []).filter(
          (entry) => ownerKey(entry.owner) === ownerKey(owner)
        );
        const grants =
          actualOriginal === undefined
            ? selected.map((entry) =>
                capturedRuntimeSourceGrant(descriptor, entry, retainedDescriptor)
              )
            : selected
                .map((entry) => capturedLegacyRuntimeSourceGrant(descriptor, entry))
                .filter((grant) => isDeepStrictEqual(grant, actualOriginal));
        if (actualOriginal !== undefined && grants.length !== 1)
          throw new BackendRoutingError('hold');
        original.profile.assertCurrent();
        original.descriptor.assertCurrent();
        assertRetainedDesktopBackendDescriptor(retainedDescriptor);
        return grants;
      },
      readRetainedDesktopOwnerOriginal(retainedDescriptor, owner),
      captureClaudeConnection,
      hostClientOptions(owner),
      captureRuntimeTransport
    );
    const captured = {
      ownerId: owner.ownerId,
      revision: owner.revision,
      storageRoot: owner.storageRoot,
      client: new CapturedHostClient(
        owner.profile,
        nativeCustody,
        undefined,
        hostClientOptions(owner)
      ),
      ...(nativeCustody ? { nativeCustody } : {}),
    };
    router.registerOwner(captured);
    clients.set(ownerKey(owner), captured);
  }
}
