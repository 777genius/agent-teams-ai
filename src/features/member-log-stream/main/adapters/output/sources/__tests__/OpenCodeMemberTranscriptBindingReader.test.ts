import { TeamProvisioningLaunchStateStoreBoundary } from '@main/services/team/provisioning/TeamProvisioningLaunchStateStoreBoundary';
import {
  TeamProvisioningPersistenceReconcileFacade,
  type TeamProvisioningPersistenceReconcileFacadePorts,
} from '@main/services/team/provisioning/TeamProvisioningPersistenceReconcileFacade';
import { createPersistedLaunchSnapshot } from '@main/services/team/TeamLaunchStateEvaluator';
import { describe, expect, it, vi } from 'vitest';

import { OpenCodeMemberTranscriptBindingReader } from '../OpenCodeMemberTranscriptBindingReader';

import type { OpenCodeCommittedBootstrapSessionEvidence } from '@main/services/team/opencode/store/OpenCodeRuntimeManifestEvidenceReader';
import type { TeamLaunchFreshness } from '@main/services/team/TeamLaunchFreshness';
import type { TeamLaunchStateReadResult } from '@main/services/team/TeamLaunchStateStore';
import type { PersistedTeamLaunchSnapshot } from '@shared/types';

function fixture() {
  const evidence: OpenCodeCommittedBootstrapSessionEvidence = {
    state: 'healthy',
    committed: true,
    activeRunId: 'sdk-original',
    diagnostics: [],
    sessions: ['team-lead', 'alice'].map((memberName) => ({
      id: `ses_${memberName.replace('-', '')}`,
      teamName: 'TEST-team',
      memberName,
      laneId: 'primary',
      runId: 'sdk-original',
      source: 'runtime_bootstrap_checkin',
      observedAt: null,
    })),
  };
  let freshness: TeamLaunchFreshness = {
    version: 1,
    teamName: 'TEST-team',
    kind: 'launch',
    runId: 'app-publication',
  };
  let publication: TeamLaunchStateReadResult = {
    status: 'snapshot',
    snapshot: {
      publicationRunId: 'app-publication',
      members: {},
    } as never,
  };
  const readEvidence = vi.fn(async () => evidence);
  const reader = new OpenCodeMemberTranscriptBindingReader({
    readEvidence,
    readFreshness: async () => freshness,
    stateStore: { readResult: async () => publication },
    teamsBasePath: () => '/TEST-only/teams',
  });
  const request = { teamName: 'TEST-team', memberName: 'alice', laneId: 'primary' };
  return {
    reader,
    request,
    evidence,
    readEvidence,
    setFreshness: (next: TeamLaunchFreshness) => {
      freshness = next;
    },
    setPublication: (next: TeamLaunchStateReadResult) => {
      publication = next;
    },
  };
}

describe('original OpenCode transcript identity', () => {
  // A completed native launch still owns the exact publication used by UI transcript admission.
  it.each(['primary', 'secondary:opencode:Builder'])(
    'keeps successful OpenCode %s publication available to the strict transcript reader',
    async (laneId) => {
      const name = laneId === 'primary' ? 'team-lead' : 'Builder';
      const at = '2026-12-06T00:00:00.000Z';
      const run = { teamName: 'demo', runId: 'run-1', isLaunch: true, provisioningComplete: true };
      const clean = createPersistedLaunchSnapshot({
        teamName: 'demo',
        expectedMembers: [name],
        includeLeadMembers: true,
        launchPhase: 'finished',
        members: {
          [name]: {
            name,
            hardFailure: false,
            lastEvaluatedAt: at,
            providerId: 'opencode',
            laneId,
            laneKind: laneId === 'primary' ? 'primary' : 'secondary',
            laneOwnerProviderId: 'opencode',
            runtimeRunId: 'run-1',
            runtimeSessionId: 'ses_original',
            launchState: 'confirmed_alive',
            agentToolAccepted: true,
            runtimeAlive: true,
            bootstrapConfirmed: true,
          },
        },
        updatedAt: at,
      });
      let disk: PersistedTeamLaunchSnapshot | null = { ...clean, publicationRunId: 'run-1' };
      let tracked: string | null = 'run-1';
      const clear = vi.fn(async () => {
        disk = null;
      });
      const write = vi.fn(async (_team: string, next: PersistedTeamLaunchSnapshot) => {
        disk = next;
        return true;
      });
      const boundary = new TeamProvisioningLaunchStateStoreBoundary({
        launchStateStore: { read: async () => disk, write, clear },
        membersMetaStore: { getMembers: async () => [] },
        getTrackedRunId: () => tracked,
        applyOpenCodeSecondaryEvidenceOverlay: async ({ snapshot: selected }) => selected,
        applyBootstrapStallOverlay: () => null,
        areSnapshotsSemanticallyEqual: () => false,
        clearBootstrapState: async () => undefined,
        invalidateRuntimeSnapshotCaches: () => undefined,
        logDebug: () => undefined,
        nowMs: () => Date.parse(at),
      });
      const facade = new TeamProvisioningPersistenceReconcileFacade({
        launchStateStoreBoundary: boundary,
        getRun: () => run,
        readLaunchState: async () => disk,
        readMembersMeta: async () => [],
        overlayPrimaryBootstrapTruthIntoRunStatusesFromBootstrapState: async () => undefined,
        buildLiveLaunchSnapshotForRun: () => clean,
        invalidateRuntimeSnapshotCaches: () => undefined,
        reconcile: {} as TeamProvisioningPersistenceReconcileFacadePorts<typeof run>['reconcile'],
      });
      await facade.persistLaunchStateSnapshot(run, 'finished');
      const reader = new OpenCodeMemberTranscriptBindingReader({
        readFreshness: async () => ({
          version: 1,
          teamName: 'demo',
          kind: 'launch',
          runId: 'run-1',
        }),
        stateStore: {
          readResult: async () =>
            disk ? { status: 'snapshot', snapshot: disk } : { status: 'absent' },
        },
        teamsBasePath: () => '/TEST-only/teams',
        readEvidence: async () => ({
          state: 'healthy',
          committed: true,
          activeRunId: 'run-1',
          diagnostics: [],
          sessions: [
            {
              id: 'ses_original',
              teamName: 'demo',
              memberName: name,
              laneId,
              runId: 'run-1',
              source: 'runtime_bootstrap_checkin',
              observedAt: null,
            },
          ],
        }),
      });
      expect(await reader.read({ teamName: 'demo', memberName: name, laneId })).toMatchObject({
        kind: 'bound',
        mode: 'active',
        runId: 'run-1',
        laneId,
        sessionId: 'ses_original',
      });
      expect(clear).not.toHaveBeenCalled();
      expect(write).toHaveBeenCalledOnce();
      expect(disk?.publicationRunId).toBe('run-1');

      // Replacement and Stop revoke the original run; retaining native history grants no new write.
      tracked = 'run-2';
      const successor = { ...clean, publicationRunId: tracked };
      disk = successor;
      await facade.persistLaunchStateSnapshot(run, 'finished');
      expect(disk).toBe(successor);
      tracked = null;
      disk = null;
      await facade.persistLaunchStateSnapshot(run, 'finished');
      expect(disk).toBeNull();
      expect(clear).not.toHaveBeenCalled();
      expect(write).toHaveBeenCalledOnce();
    }
  );

  it('selects exact lead/member SDK identities independently of the app publication ID', async () => {
    const f = fixture();
    for (const memberName of ['team-lead', 'alice']) {
      expect(await f.reader.read({ ...f.request, memberName })).toMatchObject({
        kind: 'bound',
        mode: 'active',
        runId: 'sdk-original',
        laneId: 'primary',
        sessionId: `ses_${memberName.replace('-', '')}`,
      });
    }
    expect(f.readEvidence).toHaveBeenCalledWith({
      teamsBasePath: '/TEST-only/teams',
      teamName: 'TEST-team',
      laneId: 'primary',
    });
    expect(await f.reader.read({ ...f.request, memberName: 'Alice' })).toMatchObject({
      kind: 'unavailable',
    });
  });

  it('refuses partial, conflicting, unreadable and duplicate active evidence', async () => {
    const f = fixture();
    f.evidence.sessions[1].runId = null;
    expect(await f.reader.read(f.request)).toMatchObject({
      kind: 'unavailable',
      reason: 'missing',
    });
    f.evidence.sessions[1].runId = 'sdk-original';
    f.setPublication({
      status: 'snapshot',
      snapshot: {
        publicationRunId: 'app-publication',
        members: { alice: { name: 'alice', providerId: 'codex' } },
      } as never,
    });
    expect(await f.reader.read(f.request)).toMatchObject({
      kind: 'unavailable',
      reason: 'conflicting',
    });
    f.setPublication({ status: 'unreadable', reason: 'fixture' });
    expect(await f.reader.read(f.request)).toMatchObject({
      kind: 'unavailable',
      reason: 'unreadable',
    });
    f.setPublication({
      status: 'snapshot',
      snapshot: { publicationRunId: 'app-publication', members: {} } as never,
    });
    f.evidence.sessions.push({ ...f.evidence.sessions[1] });
    expect(await f.reader.read(f.request)).toMatchObject({
      kind: 'unavailable',
      reason: 'ambiguous',
    });
    expect(await f.reader.read({ ...f.request, laneId: undefined })).toMatchObject({
      kind: 'unavailable',
      reason: 'missing',
    });
  });

  it('rejects mismatched app bootstrap candidates and unreadable committed stores', async () => {
    const f = fixture();
    f.evidence.sessions[1].appManagedBootstrapCandidate = {
      teamName: 'TEST-team',
      memberName: 'alice',
      laneId: 'primary',
      runId: 'wrong-run',
      runtimeSessionId: 'ses_alice',
    } as never;
    expect(await f.reader.read(f.request)).toMatchObject({
      kind: 'unavailable',
      reason: 'conflicting',
    });
    f.evidence.committed = false;
    expect(await f.reader.read(f.request)).toMatchObject({
      kind: 'unavailable',
      reason: 'unreadable',
    });
  });

  it('keeps only an exact retained stopped tuple eligible for runtime V1/V2 dispatch', async () => {
    const f = fixture();
    const active = await f.reader.read(f.request);
    f.setFreshness({
      version: 1,
      teamName: 'TEST-team',
      kind: 'stop',
      stopId: 'stop-1',
      stoppedRunId: 'app-publication',
      transcriptBindings: [
        { memberName: 'alice', laneId: 'primary', runId: 'sdk-original', sessionId: 'ses_alice' },
      ],
    });
    expect(await f.reader.isCurrent(f.request, active)).toBe(false);
    expect(await f.reader.read(f.request)).toMatchObject({
      kind: 'bound',
      mode: 'stopped',
      runId: 'sdk-original',
      sessionId: 'ses_alice',
    });
    f.setFreshness({ version: 1, teamName: 'TEST-team', kind: 'stop', stopId: 'prepatch' });
    expect(await f.reader.read(f.request)).toMatchObject({
      kind: 'unavailable',
      reason: 'inactive',
    });
  });

  it('invalidates the captured tuple on a successor publication or stop during a read', async () => {
    const f = fixture();
    const before = await f.reader.read(f.request);
    f.setFreshness({ version: 1, teamName: 'TEST-team', kind: 'launch', runId: 'successor-app' });
    expect(await f.reader.isCurrent(f.request, before)).toBe(false);
  });
});
