import type { TeamMcpGroupPort } from './groupChatTools.js';
import type { TeamMcpNativeMemberCreationPort } from './nativeMemberCreationContracts.js';
import type { TeamMcpNativeMemberActionPort } from './nativeMemberActionContracts.js';
import type { TeamMcpWorkSyncPort } from './workSyncContracts.js';
import type { TeamMcpCrossTeamPort } from './nativeCrossTeamContracts.js';
import type { TeamOwner } from '../team/TeamOwner.js';
import type { DeliveryBinding } from '../team/contracts.js';

type ProcessCommands = Pick<ReturnType<TeamOwner['processCommands']>, 'register' | 'metadata' | 'list' | 'lookup'>;
/** Same catalog and projections; a retained native process operation may cross the private transport. */
export type TeamMcpProcessPort = { [K in keyof ProcessCommands]:
  (...args: Parameters<ProcessCommands[K]>) => ReturnType<ProcessCommands[K]> | Promise<ReturnType<ProcessCommands[K]>> };

/** Captured by trusted composition using TeamOwner.connect(principalId). */
export type TeamMcpConnection = Pick<
  ReturnType<TeamOwner['connect']>,
  'execute' | 'lookup' | 'getTask' | 'listTasks'
> & {
  readonly executePrepared?: NonNullable<ReturnType<TeamOwner['connect']>['executePrepared']>;
  readonly readQueries?: NonNullable<ReturnType<TeamOwner['connect']>['readQueries']>;
  readonly readTaskPage?: (taskId: string, cursor?: string) => unknown;
  readonly readKanbanPage?: (cursor?: string) => unknown;
  readonly groups?: TeamMcpGroupPort;
  readonly crossTeam?: TeamMcpCrossTeamPort;
  readonly workSync?: TeamMcpWorkSyncPort;
  readonly goals?: {
    status(): (import('../team/goalContracts.js').GoalStatus & { objective: string }) | null;
    propose(request: import('../team/goalContracts.js').GoalProposalRequest): Promise<import('../team/goalContracts.js').GoalStatus>;
  };
  readonly nativeMemberCreation?: TeamMcpNativeMemberCreationPort;
  readonly nativeMemberActions?: TeamMcpNativeMemberActionPort;
  readonly process?: TeamMcpProcessPort;
};

export interface TeamMcpEndpointOptions {
  connection: TeamMcpConnection;
  binding: DeliveryBinding;
  expiresAtMs: number;
  /** Current owner/run/member/generation registry check, independent of Team grants. */
  isCurrentBinding(binding: Readonly<DeliveryBinding>): boolean;
  port?: number;
  maxRequestBytes?: number;
  maxConcurrentRequests?: number;
  now?: () => number;
}

/** Private composition handle. Never put its URL/token into public app DTOs or logs. */
export interface TeamMcpEndpoint {
  readonly url: string;
  readonly bearerToken: string;
  readonly binding: Readonly<DeliveryBinding>;
  /** Authenticated tools/list response served by this endpoint generation; private, not app readiness. */
  getCatalogReceipt?(): TeamMcpCatalogReceipt | undefined;
  revoke(): void;
  close(): Promise<void>;
}

export interface TeamMcpCatalogReceipt {
  readonly binding: Readonly<DeliveryBinding>;
  readonly toolNames: readonly string[];
  readonly sequence: number;
  readonly servedAtMs: number;
}

export class McpToolFailure extends Error {
  constructor(readonly code: 'invalid' | 'forbidden' | 'unsupported' | 'output-limit') {
    super(`MCP operation ${code}`);
  }
}
