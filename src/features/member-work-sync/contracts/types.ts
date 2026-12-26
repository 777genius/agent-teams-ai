import type {
  MemberWorkSyncMetricsRequest,
  MemberWorkSyncReportRequest,
  MemberWorkSyncReportResult,
  MemberWorkSyncStatus,
  MemberWorkSyncStatusRequest,
  MemberWorkSyncTeamMetrics,
} from '@agent-teams/legacy-agent-host/work-sync/policy/contracts/types';

export type * from '@agent-teams/legacy-agent-host/work-sync/policy/contracts/types';

export interface MemberWorkSyncElectronApi {
  getStatus(request: MemberWorkSyncStatusRequest): Promise<MemberWorkSyncStatus>;
  refreshStatus(request: MemberWorkSyncStatusRequest): Promise<MemberWorkSyncStatus>;
  getMetrics(request: MemberWorkSyncMetricsRequest): Promise<MemberWorkSyncTeamMetrics>;
  report(request: MemberWorkSyncReportRequest): Promise<MemberWorkSyncReportResult>;
  stopAutoResume(
    request: MemberWorkSyncStatusRequest & { reason?: string }
  ): Promise<MemberWorkSyncStatus>;
  resumeAutoResume(request: MemberWorkSyncStatusRequest): Promise<MemberWorkSyncStatus>;
  continueManually(
    request: MemberWorkSyncStatusRequest & { idempotencyKey?: string }
  ): Promise<MemberWorkSyncStatus>;
}
