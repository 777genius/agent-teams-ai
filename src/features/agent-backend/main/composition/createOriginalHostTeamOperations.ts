import { assertHostOpenCodeArtifactOwner } from '../infrastructure/assertHostOpenCodeArtifactOwner';
import { readOriginalHostTeamOperation } from '../infrastructure/readOriginalHostTeamOperation';

import type { BackendOwnerRef, BackendRequestGuard } from '../application/backendBinding';
import type { HostTeamOperation } from '../application/HostTeamOperations';
import type { CapturedTeamRegistry } from '../infrastructure/CapturedTeamRegistry';
import type { DesktopBackendCompositionContext } from './DesktopBackendCompositionContext';

/** Read-only app-shell access to the already captured feature state and source proofs. */
export function createOriginalHostTeamOperations(
  context: DesktopBackendCompositionContext,
  registry: (
    contextId: string,
    guard?: BackendRequestGuard
  ) => Promise<{
    client: CapturedTeamRegistry;
    owner: BackendOwnerRef;
  }>
) {
  return {
    async read(operation: HostTeamOperation, guard?: BackendRequestGuard) {
      await context.initialize();
      return readOriginalHostTeamOperation(operation, guard, {
        router: context.router,
        definitions: context.definitions(),
        registry: () => registry(operation.contextId, guard),
        authorize: (handle) => context.authorizeHandle(operation.contextId, handle),
      });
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
