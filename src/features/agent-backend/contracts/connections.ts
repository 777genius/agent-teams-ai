import { HostTeamOperationError } from './taskSubmission';

import type { BackendHandle } from './index';
import type { TeamReadUnavailable } from '@shared/types/team';

export const AGENT_BACKEND_CONNECTIONS_CHANNEL = 'agentBackend:connections';
export const AGENT_BACKEND_CONNECTIONS_ROUTE = '/api/agent-backend/connections';

/** Safe startup diagnostics; no local paths or provider credentials cross the transport. */
export type HostUnavailableReason =
  | 'node-missing'
  | 'host-entry-missing'
  | 'providers-unavailable'
  | 'opencode-support-missing'
  | 'account-settings-changed'
  | 'selection-failed'
  | 'initialization-failed';

/** Safe diagnostics for one existing account; never replacement authority. */
export interface HostAccountSettingsChange {
  profileId: string;
  reason:
    | 'account-roots'
    | 'provider-route'
    | 'provider-set'
    | 'runtime-endpoint'
    | 'runtime-support'
    | 'runtime-unavailable';
  blocked: boolean;
}

export interface BackendConnectionSnapshot {
  /** Descriptor/handle availability only; never native session/member readiness. */
  state: 'unconfigured' | 'ready' | 'hold' | 'shutting-down';
  /** Host remains selected while unavailable; consumers must not select a legacy runtime. */
  unavailableReason?: HostUnavailableReason;
  /** Incomplete original owner enumeration; opaque display metadata, never dispatch authority. */
  unavailableOwners?: Extract<TeamReadUnavailable, { kind: 'owner' }>[];
  /**
   * Legacy Teams already copied to Host, including ones deleted there since. Their original files
   * stay in place, so lists show the Host Team instead of the legacy one with this name.
   */
  importedTeams?: { teamName: string; handleId: string }[];
  bindings: {
    handle: BackendHandle;
    label: string;
    /** Captured scope identities for navigation only, never send authority. */
    teamResourceRef?: string;
    ownerResourceRef?: string;
    projectContextMode?: 'shared' | 'per_project';
    projectContext?: { logicalHandleId: string; projectPath: string; workContextId: string };
    /**
     * The owner's Host process closed unexpectedly. Its runtime state is unknown until the user
     * explicitly restarts it; this is display state only and grants no dispatch authority.
     */
    hostState?: 'host-unavailable';
    members: { memberId: string; label: string }[];
  }[];
}

const HOST_UNAVAILABLE = 'host-unavailable';
/** Stable marker kept by every renderer error wrapper that preserves the original message. */
const HOST_UNAVAILABLE_MESSAGE = 'Host team operation host-unavailable (not-dispatched)';

export function isHostUnavailableBinding(binding: { hostState?: string }): boolean {
  return binding.hostState === HOST_UNAVAILABLE;
}

/** Pre-dispatch refusal: nothing was sent to the stopped Host. */
export function hostUnavailableError(): HostTeamOperationError {
  return new HostTeamOperationError(
    HOST_UNAVAILABLE,
    'not-dispatched',
    undefined,
    HOST_UNAVAILABLE_MESSAGE
  );
}

const HOST_LAUNCH_STARTING = 'launch-starting';

/** A user Stop could not prove release because a member is still starting; Stop again. */
export function isHostLaunchStartingError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === HOST_LAUNCH_STARTING
  );
}

export function isHostUnavailableError(error: unknown): boolean {
  const message =
    typeof error === 'string' ? error : error instanceof Error ? error.message : undefined;
  return message?.includes(HOST_UNAVAILABLE_MESSAGE) === true;
}

/**
 * A `ready` or `unconfigured` snapshot is a binding list; `hold` and `shutting-down` are refusals.
 * Coalesced reads share only conclusive snapshots, so no caller inherits another one's refusal.
 */
export function isConclusiveConnectionSnapshot(snapshot: BackendConnectionSnapshot): boolean {
  return snapshot.state === 'ready' || snapshot.state === 'unconfigured';
}

export interface AgentBackendConnectionsApi {
  /** Context is captured by the shell; clients cannot select another context. */
  getConnections(): Promise<BackendConnectionSnapshot>;
  /**
   * Read-only observation that may join a read already in flight from the same context. It is
   * never used to resolve an action target or to check bindings after a read.
   */
  observeConnections?(): Promise<BackendConnectionSnapshot>;
}
