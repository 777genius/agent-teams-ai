import type { MonitorError, ObservedBoardSnapshot, RepositoryStatus } from '../../contracts';
import type {
  InflightRefreshState,
  PullRequestSnapshot,
  PullRequestSummary,
  RepositoryKey,
} from '@pr-monitor/core';

export interface ViewState {
  scope: string;
  repository: RepositoryStatus | null;
  items: readonly PullRequestSummary[];
  board: ObservedBoardSnapshot | null;
  nextPage: number | null;
  snapshot: PullRequestSnapshot | null;
  error: MonitorError | null;
  loading: boolean;
  loadingDetail: boolean;
  includeDeployments: boolean;
  includeLocalSessions: boolean;
  refreshProgress: InflightRefreshState | null;
}
export const initial = (scope: string): ViewState => ({
  scope,
  repository: null,
  items: [],
  board: null,
  nextPage: null,
  snapshot: null,
  error: null,
  loading: false,
  loadingDetail: false,
  includeDeployments: false,
  includeLocalSessions: false,
  refreshProgress: null,
});
export const safeError: MonitorError = {
  kind: 'offline',
  message: 'Could not load pull requests. Check your connection and try again.',
  retryAt: null,
};

let boardSequence = 0;
export const newBoardRequestId = () =>
  globalThis.crypto?.randomUUID?.() ?? `board-${Date.now()}-${++boardSequence}`;

export const repoKey = (repo: RepositoryKey) =>
  JSON.stringify([repo.owner.toLowerCase(), repo.repo.toLowerCase()]);

export function nextPollDelay(error: MonitorError | null, failures: number, now: number): number {
  const retryAt = error?.retryAt ? Date.parse(error.retryAt) : 0;
  // Successful reads poll more often; failures retain the established recovery backoff.
  const interval = error === null && failures === 0 ? 15_000 : 30_000 * 2 ** Math.min(failures, 4);
  return Math.min(2_147_483_647, Math.max(interval, Number.isFinite(retryAt) ? retryAt - now : 0));
}
