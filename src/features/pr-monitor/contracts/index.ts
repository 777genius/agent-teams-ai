import type { ObservedBoardSnapshot, ProjectionObservation } from './observedAccuracy';
import type { ProductionTargetConfig, ProductionTargetSummary } from './productionTarget';
export type {
  BoardProjection,
  ObservedBoardSnapshot,
  ProjectionObservation,
} from './observedAccuracy';
export { isProjectionObservation } from './observedAccuracy';
export type { ProductionTargetConfig, ProductionTargetSummary } from './productionTarget';
export { parseProductionTarget, summarizeProductionTarget } from './productionTarget';
import type {
  InflightAccuracy,
  PullRequestPage,
  PullRequestSnapshot,
  ReaderError,
  RepositoryBoardSnapshot,
  RepositoryKey,
} from '@pr-monitor/core';

export const PR_MONITOR_CHANNEL = 'pr-monitor:read';
export const PR_MONITOR_CONSENT_CHANNEL = 'pr-monitor:consent';
export const PR_MONITOR_LOGIN_CHANNEL = 'pr-monitor:login';
export const PR_MONITOR_CANCEL_BOARD_CHANNEL = 'pr-monitor:cancel-board';
export const PR_MONITOR_PRODUCTION_CHANNEL = 'pr-monitor:production-target';
export const PR_MONITOR_OBSERVE_PROJECTION_CHANNEL = 'pr-monitor:observe-projection';
export const PR_MONITOR_ROUTE = '/api/pr-monitor/read';

export interface ProjectRequest {
  readonly contextId: string;
  readonly projectId: string;
}
export interface BoardReadIdentity extends ProjectRequest {
  readonly requestId: string;
}
export interface BoardReadRequest extends ProjectRequest {
  readonly windowStart: string;
  readonly requestId?: string;
  readonly includeDeployments?: boolean;
  readonly includeLocalSessions?: boolean;
}
export interface RepositoryStatus {
  readonly repository: RepositoryKey;
  readonly connected: boolean;
  readonly productionTarget?: ProductionTargetSummary;
  readonly accountKind?: 'cli' | 'device';
  readonly login?: {
    readonly available: boolean;
    readonly permissionNotice: string;
    readonly installationUrl?: string;
  };
}
export type MonitorError = Omit<ReaderError, 'kind'> & {
  readonly kind:
    | ReaderError['kind']
    | 'consent_required'
    | 'unsupported'
    | 'cli_unavailable'
    | 'sign_in_required'
    | 'not_configured';
};
export type MonitorResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: MonitorError };
export type MonitorRequest = ProjectRequest &
  (
    | { readonly operation: 'describe' }
    | { readonly operation: 'list'; readonly page?: number }
    | { readonly operation: 'get'; readonly number: number }
    | ({ readonly operation: 'board' } & BoardReadRequest)
  );
export type MonitorResponse = MonitorResult<
  RepositoryStatus | PullRequestPage | PullRequestSnapshot | RepositoryBoardSnapshot
>;
export interface DeviceLogin {
  readonly attemptId: string;
  readonly userCode: string;
  readonly verificationUri: string;
  readonly expiresAt: string;
  readonly intervalMs: number;
}
export type LoginProgress =
  | { readonly status: 'pending'; readonly retryAt: string }
  | { readonly status: 'connected' };
export type LoginRequest = ProjectRequest &
  (
    | { readonly operation: 'begin' }
    | { readonly operation: 'sign-out' }
    | { readonly operation: 'poll'; readonly attemptId: string }
    | { readonly operation: 'cancel'; readonly attemptId: string }
  );
export type LoginResponse = MonitorResult<DeviceLogin | LoginProgress | null>;
export interface PrMonitorApi {
  beginLogin(request: ProjectRequest): Promise<MonitorResult<DeviceLogin>>;
  pollLogin(
    request: ProjectRequest & { readonly attemptId: string }
  ): Promise<MonitorResult<LoginProgress>>;
  cancelLogin(
    request: ProjectRequest & { readonly attemptId: string }
  ): Promise<MonitorResult<null>>;
  signOut(request: ProjectRequest): Promise<MonitorResult<null>>;
  describe(request: ProjectRequest): Promise<MonitorResult<RepositoryStatus>>;
  configureProduction(
    request: ProjectRequest & { readonly configuration: ProductionTargetConfig | null }
  ): Promise<MonitorResult<RepositoryStatus>>;
  connect(request: ProjectRequest): Promise<MonitorResult<RepositoryStatus>>;
  disconnect(request: ProjectRequest): Promise<MonitorResult<RepositoryStatus>>;
  list(
    request: ProjectRequest & { readonly page?: number }
  ): Promise<MonitorResult<PullRequestPage>>;
  get(
    request: ProjectRequest & { readonly number: number }
  ): Promise<MonitorResult<PullRequestSnapshot>>;
  board(request: BoardReadRequest): Promise<MonitorResult<ObservedBoardSnapshot>>;
  observeProjection?(
    request: ProjectionObservation
  ): Promise<MonitorResult<InflightAccuracy | null>>;
  cancelBoardRead(request: BoardReadIdentity): Promise<MonitorResult<null>>;
}

export function monitorFailure(
  kind: MonitorError['kind'],
  message: string
): { readonly ok: false; readonly error: MonitorError } {
  return { ok: false, error: { kind, message, retryAt: null } };
}

export function isProjectRequest(value: unknown): value is ProjectRequest {
  if (!value || typeof value !== 'object') return false;
  const request = value as Record<string, unknown>;
  return ['contextId', 'projectId'].every(
    (key) =>
      typeof request[key] === 'string' &&
      request[key].length > 0 &&
      request[key].length <= 512 &&
      !/[\u0000\r\n]/.test(request[key])
  );
}

function validBoardRequestId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(value);
}

export function isBoardReadIdentity(value: unknown): value is BoardReadIdentity {
  return (
    isProjectRequest(value) &&
    validBoardRequestId((value as ProjectRequest & Record<string, unknown>).requestId)
  );
}

export function isMonitorRequest(value: unknown): value is MonitorRequest {
  if (!isProjectRequest(value)) return false;
  const request = value as ProjectRequest & Record<string, unknown>;
  if (request.operation === 'describe') return true;
  if (request.operation === 'list')
    return (
      request.page === undefined ||
      (Number.isSafeInteger(request.page) &&
        Number(request.page) >= 1 &&
        Number(request.page) <= 1000)
    );
  if (request.operation === 'board')
    return (
      typeof request.windowStart === 'string' &&
      request.windowStart.length <= 64 &&
      Number.isFinite(Date.parse(request.windowStart)) &&
      (request.requestId === undefined || validBoardRequestId(request.requestId)) &&
      (request.includeDeployments === undefined ||
        typeof request.includeDeployments === 'boolean') &&
      (request.includeLocalSessions === undefined ||
        typeof request.includeLocalSessions === 'boolean')
    );
  return (
    request.operation === 'get' &&
    Number.isSafeInteger(request.number) &&
    Number(request.number) >= 1
  );
}

export function isLoginRequest(value: unknown): value is LoginRequest {
  if (!isProjectRequest(value)) return false;
  const request = value as ProjectRequest & Record<string, unknown>;
  if (request.operation === 'begin' || request.operation === 'sign-out') return true;
  return (
    (request.operation === 'poll' || request.operation === 'cancel') &&
    typeof request.attemptId === 'string' &&
    /^[a-z\d-]{1,64}$/i.test(request.attemptId)
  );
}
