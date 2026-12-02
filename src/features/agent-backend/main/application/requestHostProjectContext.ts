import { HostClientError } from '../infrastructure/selectedHostProfile';

import type { BackendHandle } from './backendBinding';
import type { BackendOwnerRouter, BoundBackendCommand } from './BackendOwnerRouter';
import type { JsonValue } from '@agent-teams/legacy-agent-host/contracts';

/** Handshake capability of Hosts that own per-project Team histories. */
export const HOST_PROJECT_CONTEXT_CAPABILITY = 'team.project-context';

/**
 * A Host released before project contexts refuses this read as an unknown method.
 * It cannot hold per-project histories, so each of its teams keeps one shared
 * history. Only that refusal is answered locally; every other outcome, including
 * refusals from a Host that advertises the capability, stays the Host's own.
 */
export async function requestHostProjectContext(
  router: Pick<BackendOwnerRouter, 'request'> &
    Partial<Pick<BackendOwnerRouter, 'ownerCapabilities'>>,
  handle: BackendHandle,
  command: BoundBackendCommand
): Promise<JsonValue> {
  try {
    return await router.request(handle, command);
  } catch (error) {
    if (
      !router.ownerCapabilities ||
      !(error instanceof HostClientError) ||
      error.code !== 'remote-rejected'
    )
      throw error;
    let advertised: readonly string[];
    try {
      advertised = await router.ownerCapabilities(handle);
    } catch {
      throw error;
    }
    if (advertised.includes(HOST_PROJECT_CONTEXT_CAPABILITY)) throw error;
    return {
      ok: true,
      value: {
        kind: 'team-project-context',
        histories: [],
        view: { mode: 'shared', state: 'ready', executionHandleId: handle.handleId },
      },
    };
  }
}
