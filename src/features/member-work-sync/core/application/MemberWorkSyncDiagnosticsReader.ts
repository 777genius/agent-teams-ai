import { decideMemberWorkSyncStatus } from '../domain';

import {
  attachMemberWorkSyncReportToken,
  finalizeMemberWorkSyncAgenda,
} from './MemberWorkSyncReconciler';
import { resolveMemberWorkSyncRuntimeActivity } from './MemberWorkSyncRuntimeActivity';

import type { MemberWorkSyncStatus, MemberWorkSyncStatusRequest } from '../../contracts';
import type { MemberWorkSyncUseCaseDeps } from './ports';

export class MemberWorkSyncDiagnosticsReader {
  constructor(private readonly deps: MemberWorkSyncUseCaseDeps) {}

  async execute(request: MemberWorkSyncStatusRequest): Promise<MemberWorkSyncStatus> {
    return (await this.read(request)).status;
  }

  /** The original read supplies provenance; persisted diagnostic text cannot replace it. */
  async read(request: MemberWorkSyncStatusRequest): Promise<{
    status: MemberWorkSyncStatus;
    stored: boolean;
  }> {
    const stored = await this.deps.statusStore.read(request);
    if (stored) {
      return { status: stored, stored: true };
    }

    const source = await this.deps.agendaSource.loadAgenda(request);
    const agenda = finalizeMemberWorkSyncAgenda(this.deps, source);
    const nowIso = this.deps.clock.now().toISOString();
    const runtimeActivity = await resolveMemberWorkSyncRuntimeActivity(this.deps, {
      teamName: agenda.teamName,
      memberName: agenda.memberName,
    });
    const decision = decideMemberWorkSyncStatus({
      agenda,
      nowIso,
      inactive: source.inactive || runtimeActivity.inactive,
    });

    const status: MemberWorkSyncStatus = {
      teamName: agenda.teamName,
      memberName: agenda.memberName,
      state: decision.state,
      agenda,
      shadow: {
        reconciledBy: 'request',
        wouldNudge: false,
        fingerprintChanged: false,
      },
      evaluatedAt: nowIso,
      diagnostics: [
        ...agenda.diagnostics,
        ...runtimeActivity.diagnostics,
        ...decision.diagnostics,
        'status_snapshot_not_persisted',
      ],
      ...(source.providerId ? { providerId: source.providerId } : {}),
    };
    return {
      status:
        decision.state === 'inactive'
          ? status
          : await attachMemberWorkSyncReportToken(this.deps, status),
      stored: false,
    };
  }
}
