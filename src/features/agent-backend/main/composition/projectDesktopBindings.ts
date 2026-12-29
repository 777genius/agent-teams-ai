import { crossTeamTeamResourceRef } from '@agent-teams/legacy-agent-host/cross-team';

import { legacyStoppedSourceOwnerId } from '../infrastructure/stopped-import/captureLegacyStoppedSource';

import type { BackendConnectionSnapshot } from '../../contracts/connections';
import type { BackendOwnerRouter } from '../application/BackendOwnerRouter';
import type { DesktopBackendDescriptor } from '../infrastructure/loadDesktopBackendDescriptor';

/** One context's routable bindings; a sealed, unrouted or not ready feature exposes none. */
export function projectDesktopBindings(input: {
  contextId: string;
  state: BackendConnectionSnapshot['state'];
  sealed: boolean;
  unavailableReason: BackendConnectionSnapshot['unavailableReason'];
  router: BackendOwnerRouter | undefined;
  definitions: readonly DesktopBackendDescriptor['handles'][number][];
  retired: ReadonlySet<string>;
}): BackendConnectionSnapshot {
  const { contextId, state, sealed, unavailableReason, router } = input;
  const imported =
    state !== 'ready' || sealed || !router
      ? []
      : input.definitions.flatMap((entry) =>
          entry.contextId === contextId && entry.importedFrom
            ? [{ ...entry.importedFrom, handleId: entry.handleId }]
            : []
        );
  const sourceOwnerId = imported.length ? legacyStoppedSourceOwnerId(contextId) : undefined;
  const importedTeams = imported
    .filter((source) => source.sourceOwnerId === sourceOwnerId)
    .map(({ teamName, handleId }) => ({ teamName, handleId }));
  return {
    state: sealed ? 'shutting-down' : state,
    ...(!sealed && state === 'hold' && unavailableReason ? { unavailableReason } : {}),
    ...(importedTeams.length ? { importedTeams } : {}),
    bindings:
      state !== 'ready' || sealed || !router
        ? []
        : input.definitions
            .filter((entry) => entry.contextId === contextId && !input.retired.has(entry.handleId))
            .map((entry) => ({
              handle: { handleId: entry.handleId },
              label: entry.label,
              ...(entry.projectContextMode ? { projectContextMode: entry.projectContextMode } : {}),
              ...(entry.projectContext
                ? { projectContext: structuredClone(entry.projectContext) }
                : {}),
              ownerResourceRef: router.ownerDisplayRef(entry.owner),
              teamResourceRef: crossTeamTeamResourceRef(
                router.ownerDisplayRef(entry.owner),
                entry.scope
              ),
              ...(router.ownerAvailability(entry.owner) === 'host-unavailable'
                ? { hostState: 'host-unavailable' as const }
                : {}),
              members: entry.members.map((member) => ({
                memberId: member.memberId,
                label: member.label,
              })),
            })),
  };
}
