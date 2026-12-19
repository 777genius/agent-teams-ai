import { crossTeamTeamResourceRef } from '@agent-teams/legacy-agent-host/cross-team';

import { assertHostOpenCodeArtifactOwner } from '../infrastructure/assertHostOpenCodeArtifactOwner';
import { readOriginalHostTeamOperation } from '../infrastructure/readOriginalHostTeamOperation';

import type { BackendHandle } from '../../contracts';
import type { BackendOwnerRef, BackendRequestGuard } from '../application/backendBinding';
import type { BackendOwnerRouter } from '../application/BackendOwnerRouter';
import type { CoalescedBindingDiscovery } from '../application/CoalescedBindingDiscovery';
import type { HostTeamOperation } from '../application/HostTeamOperations';
import type { CapturedTeamRegistry } from '../infrastructure/CapturedTeamRegistry';
import type { DesktopBackendCompositionContext } from './DesktopBackendCompositionContext';

/** Match a native identity against current private scope without issuing a Host operation. */
export function matchesOriginalHostNativeTeam(
  context: Pick<
    DesktopBackendCompositionContext,
    'sealed' | 'state' | 'definitions' | 'authorizeHandle'
  > & { readonly router: Pick<BackendOwnerRouter, 'ownerDisplayRef'> | undefined },
  identity: {
    contextId: string;
    handle: BackendHandle;
    ownerResourceRef: string;
    teamResourceRef: string;
    nativeTeamId: string;
  }
): boolean {
  const router = context.router;
  if (context.sealed || context.state !== 'ready' || !router) return false;
  const matches = context
    .definitions()
    .filter(
      (row) => row.contextId === identity.contextId && row.handleId === identity.handle.handleId
    );
  if (matches.length !== 1) return false;
  const definition = matches[0];
  return (
    context.authorizeHandle(identity.contextId, identity.handle) &&
    router.ownerDisplayRef(definition.owner) === identity.ownerResourceRef &&
    definition.scope.teamId === identity.nativeTeamId &&
    crossTeamTeamResourceRef(identity.ownerResourceRef, definition.scope) ===
      identity.teamResourceRef &&
    context.router === router &&
    !context.sealed &&
    context.state === 'ready'
  );
}

/**
 * App-shell access to original Host outcomes over the already captured feature state.
 * Some outcome reads are effects, such as a probe read or a purge lookup that retires the Team,
 * so each read ends any coalesced binding discovery that predates it.
 */
export function createOriginalHostTeamOperations(
  context: DesktopBackendCompositionContext,
  registry: (
    contextId: string,
    guard?: BackendRequestGuard
  ) => Promise<{
    client: CapturedTeamRegistry;
    owner: BackendOwnerRef;
  }>,
  bindingReads: Pick<CoalescedBindingDiscovery, 'invalidate'>
) {
  return {
    matchesNativeTeam(identity: Parameters<typeof matchesOriginalHostNativeTeam>[1]) {
      return matchesOriginalHostNativeTeam(context, identity);
    },
    async read(operation: HostTeamOperation, guard?: BackendRequestGuard) {
      bindingReads.invalidate();
      try {
        await context.initialize();
        return await readOriginalHostTeamOperation(operation, guard, {
          router: context.router,
          definitions: context.definitions(),
          registry: () => registry(operation.contextId, guard),
          authorize: (handle) => context.authorizeHandle(operation.contextId, handle),
        });
      } finally {
        bindingReads.invalidate();
      }
    },
    async assertOpenCodeArtifacts(
      operation: HostTeamOperation,
      configHome: string,
      guard?: BackendRequestGuard
    ) {
      const original = structuredClone(operation);
      await context.initialize();
      const assertCurrent = () =>
        assertHostOpenCodeArtifactOwner(context, original, configHome, guard);
      return Object.freeze({ environments: assertCurrent(), assertCurrent });
    },
  };
}
