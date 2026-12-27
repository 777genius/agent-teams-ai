import {
  MemberWorkSyncDiagnosticsReader,
  MemberWorkSyncReconciler,
  type MemberWorkSyncUseCaseDeps,
} from '../../core/application';
import { peekMemberWorkSyncLastSettlement } from '../infrastructure/memberWorkSyncLastSettlementStore';

import { getStatusStalenessDiagnostics } from './memberWorkSyncFeatureStatusRefresh';

import type { MemberWorkSyncStatus, MemberWorkSyncStatusRequest } from '../../contracts';
import type { MemberWorkSyncReconcileContext } from '../../core/application/MemberWorkSyncReconciler';

export async function resolveMemberWorkSyncRefreshSettlement(input: {
  request: MemberWorkSyncStatusRequest;
  teamsBasePath: string;
  nowIso: string;
}): Promise<MemberWorkSyncReconcileContext['settlement']> {
  return peekMemberWorkSyncLastSettlement(input.request);
}

export async function refreshMemberWorkSyncStatus<TAdmission>(input: {
  request: MemberWorkSyncStatusRequest;
  teamsBasePath: string;
  nowIso: string;
  run: (
    teamName: string,
    work: (admission: TAdmission) => Promise<MemberWorkSyncStatus>
  ) => Promise<MemberWorkSyncStatus>;
  bindDeps: (teamName: string, admission: TAdmission) => MemberWorkSyncUseCaseDeps;
}): Promise<MemberWorkSyncStatus> {
  const settlement = await resolveMemberWorkSyncRefreshSettlement(input);
  return input.run(input.request.teamName, (admission) =>
    new MemberWorkSyncReconciler(input.bindDeps(input.request.teamName, admission)).execute(
      input.request,
      {
        reconciledBy: 'request',
        triggerReasons: ['manual_refresh'],
        ...(settlement ? { settlement } : {}),
      }
    )
  );
}

/** Passive status reads refresh only under automatic source authority; explicit commands remain separate. */
export async function readMemberWorkSyncStatusWithRefresh(input: {
  request: MemberWorkSyncStatusRequest;
  deps: MemberWorkSyncUseCaseDeps;
  automaticAllowed: boolean;
  enqueue(request: MemberWorkSyncStatusRequest): void;
}): Promise<MemberWorkSyncStatus> {
  const { request, deps: bound, automaticAllowed } = input;
  // Passive history reads cannot mint report credentials or reconcile an unowned
  // legacy source. Explicit refresh/report commands retain their existing admission.
  const readDeps = { ...bound };
  if (!automaticAllowed) delete readDeps.reportToken;
  const { status, stored } = await new MemberWorkSyncDiagnosticsReader(readDeps).read(request);
  if (!automaticAllowed) return status;
  const stalenessDiagnostics = getStatusStalenessDiagnostics(status, bound.clock.now().getTime());
  if ((!stored && status.state === 'inactive') || stalenessDiagnostics.length === 0) {
    return status;
  }
  if (
    stalenessDiagnostics.some((diagnostic) => diagnostic !== 'caught_up_stale_refresh_enqueued')
  ) {
    try {
      return await new MemberWorkSyncReconciler(bound).execute(request, {
        reconciledBy: 'request',
        triggerReasons: ['manual_refresh'],
      });
    } catch (error) {
      bound.logger?.warn('member work sync synchronous status refresh failed', {
        teamName: status.teamName,
        memberName: status.memberName,
        diagnostics: stalenessDiagnostics,
        error: String(error),
      });
    }
  }
  input.enqueue({ teamName: status.teamName, memberName: status.memberName });
  return {
    ...status,
    diagnostics: [...new Set([...status.diagnostics, ...stalenessDiagnostics])],
  };
}
