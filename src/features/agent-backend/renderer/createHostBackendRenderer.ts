import {
  BACKEND_READ_OPERATIONS,
  BACKEND_TEAM_READ_PRESERVING_EFFECTS,
} from '../contracts/readOperations';

import {
  createCoalescedConnectionReads,
  invalidateConnectionReadsOnTeamWrites,
} from './coalesceConnectionReads';
import { createHostTeamsApi } from './createHostTeamsApi';
import { TeamProductReadOrder } from './TeamProductReadOrder';

import type { AgentBackendApi } from '../contracts/operations';
import type { TeamsAPI } from '@shared/types/api';

/** Direct Host controls and compatibility Team reads share only read-order metadata. */
export function createHostBackendRenderer(
  legacy: TeamsAPI,
  source: AgentBackendApi,
  captureScope: () => () => boolean
): { teams: TeamsAPI; backend: AgentBackendApi } {
  const readOrder = new TeamProductReadOrder();
  const connections = createCoalescedConnectionReads(() => source.getConnections());
  /** Observers never join a connection read that predates a write. */
  const write = async <T>(run: () => Promise<T>): Promise<T> => {
    connections.invalidate();
    try {
      return await run();
    } finally {
      connections.invalidate();
    }
  };
  const retainedLegacyLaunch = source.retainedLegacyLaunch?.bind(source);
  const backend: AgentBackendApi = {
    ...(retainedLegacyLaunch
      ? {
          retainedLegacyLaunch: async (request) => {
            // Cleanup only targets the captured choice and its private work after context changes.
            if (
              request.action === 'close' ||
              request.action === 'closeIntent' ||
              request.action === 'cancelModels'
            )
              return retainedLegacyLaunch(request);
            const current = captureScope();
            if (!current())
              return {
                ok: false as const,
                reason: 'source-changed' as const,
                outcome: 'not-dispatched' as const,
              };
            const result = await retainedLegacyLaunch(request);
            if (current()) return result;
            if (result.ok && (result.action === 'open' || result.action === 'rebind')) {
              // A late choice must not lose its cleanup owner when the result is refused.
              try {
                await retainedLegacyLaunch({ action: 'close', scopeId: result.value.scopeId });
              } catch {
                /* Main retains the choice if cleanup cannot be confirmed. */
              }
            }
            return {
              ok: false as const,
              reason: 'source-changed' as const,
              outcome: 'unknown' as const,
            };
          },
        }
      : {}),
    ...(source.stoppedImport
      ? {
          stoppedImport: async (request) => {
            const current = captureScope();
            if (!current())
              return {
                ok: false as const,
                reason: 'source-changed' as const,
                outcome: 'not-dispatched' as const,
              };
            const result = await source.stoppedImport!(request);
            return current()
              ? result
              : {
                  ok: false as const,
                  reason: 'source-changed' as const,
                  outcome: 'unknown' as const,
                };
          },
        }
      : {}),
    ...(source.watchReviewFiles ? { watchReviewFiles: source.watchReviewFiles.bind(source) } : {}),
    ...(source.unwatchReviewFiles
      ? { unwatchReviewFiles: source.unwatchReviewFiles.bind(source) }
      : {}),
    ...(source.onReviewFileChange
      ? { onReviewFileChange: source.onReviewFileChange.bind(source) }
      : {}),
    async getConnections() {
      const current = captureScope();
      if (!current()) throw new Error('Team context changed');
      const result = await connections.read(current);
      if (!current()) throw new Error('Team context changed');
      return result;
    },
    async observeConnections() {
      const current = captureScope();
      if (!current()) throw new Error('Team context changed');
      const result = await connections.observe(current);
      if (!current()) throw new Error('Team context changed');
      return result;
    },
    async invoke(request) {
      const current = captureScope();
      if (!current()) return { ok: false, code: 'forbidden', outcome: 'not-dispatched' };
      const writes = !BACKEND_READ_OPERATIONS.has(request.operation);
      const invalidatesTeamReads =
        writes && !BACKEND_TEAM_READ_PRESERVING_EFFECTS.has(request.operation);
      const handleId = request.handle.handleId;
      const affected =
        request.operation === 'crossTeam.send'
          ? [handleId, request.payload.target.handleId]
          : [handleId];
      if (writes) connections.invalidate();
      if (invalidatesTeamReads) {
        readOrder.capture(current);
        affected.forEach((id) => readOrder.invalidateReads(id));
      }
      try {
        const result = await source.invoke(request);
        return current() ? result : { ok: false, code: 'forbidden', outcome: 'unknown' };
      } finally {
        if (writes) connections.invalidate();
        if (invalidatesTeamReads && current())
          affected.forEach((id) => readOrder.invalidateReads(id));
      }
    },
  };
  const launchChoice = backend.retainedLegacyLaunch?.bind(backend);
  if (launchChoice) backend.retainedLegacyLaunch = (request) => write(() => launchChoice(request));
  const importStopped = backend.stoppedImport?.bind(backend);
  if (importStopped) backend.stoppedImport = (request) => write(() => importStopped(request));
  const teams = createHostTeamsApi(legacy, backend, captureScope, readOrder);
  return {
    backend,
    teams: invalidateConnectionReadsOnTeamWrites(teams, () => connections.invalidate()),
  };
}
