import { areTeamAgentRuntimeSnapshotsEqual } from './teamAgentRuntimeSnapshotEquality';
import { stabilizeTeamAgentRuntimeSnapshot } from './teamAgentRuntimeSnapshotStabilizer';
import { projectProvisioningRuntimeAdoption } from './teamProvisioningRunIdentity';
import {
  nextRuntimeRunIdByTeamAfterAdoption,
  resolveIncomingRuntimeRunAdoption,
} from './teamRuntimeRunAdoption';

import type { AppState } from '../types';
import type { ScopedReadRequests, TeamReadScope } from '@features/team-read-recovery/renderer';
import type { TeamAgentRuntimeSnapshot } from '@shared/types/team';

type RuntimeReadState = Parameters<typeof projectProvisioningRuntimeAdoption>[0] &
  Pick<
    AppState,
    | 'ignoredRuntimeRunIds'
    | 'leadActivityByTeam'
    | 'memberSpawnStatusesByTeam'
    | 'teamAgentRuntimeByTeam'
  >;

/** Keep ordinary runtime refreshes bounded; each overlapping caller awaits a fresh successor. */
export function createTeamAgentRuntimeReadAction<TScope extends TeamReadScope>(options: {
  get(): RuntimeReadState;
  set(update: (state: RuntimeReadState) => Partial<RuntimeReadState>): void;
  requests: ScopedReadRequests<void>;
  available(): boolean;
  captureScope(teamName: string): TScope;
  isScopeCurrent(teamName: string, scope: TScope): boolean;
  readSnapshot(teamName: string): Promise<TeamAgentRuntimeSnapshot>;
  previousFreshness(
    teamName: string,
    visibleSnapshot: TeamAgentRuntimeSnapshot | undefined,
    incomingSnapshot: TeamAgentRuntimeSnapshot
  ): TeamAgentRuntimeSnapshot | undefined;
  rememberFreshness(teamName: string, snapshot: TeamAgentRuntimeSnapshot): void;
  refreshAdoptedRun(runId: string): void;
}): (teamName: string) => Promise<void> {
  const { get, set } = options;
  const refresh = async (teamName: string): Promise<void> => {
    if (!options.available()) return;
    const requestScope = options.captureScope(teamName);
    const read = async (): Promise<void> => {
      try {
        const snapshot = await options.readSnapshot(teamName);
        if (!options.isScopeCurrent(teamName, requestScope)) {
          return;
        }
        const previousRuntimeRunId = get().currentRuntimeRunIdByTeam[teamName];
        set((prev) => {
          const adoption = resolveIncomingRuntimeRunAdoption({
            teamName,
            snapshotRunId: snapshot.runId,
            currentRuntimeRunId: prev.currentRuntimeRunIdByTeam[teamName],
            ignoredRuntimeRunIds: prev.ignoredRuntimeRunIds,
            leadActivity: prev.leadActivityByTeam[teamName],
            pinnedSpawnStatuses: prev.memberSpawnStatusesByTeam[teamName],
          });
          if (adoption === 'reject') {
            return {};
          }
          const nextCurrentRuntimeRunIdByTeam = nextRuntimeRunIdByTeamAfterAdoption(
            prev.currentRuntimeRunIdByTeam,
            teamName,
            snapshot.runId,
            adoption,
            false
          );
          const progressProjection = projectProvisioningRuntimeAdoption(
            prev,
            teamName,
            nextCurrentRuntimeRunIdByTeam[teamName]
          );
          const visibleSnapshot = prev.teamAgentRuntimeByTeam[teamName];
          const previousSnapshot = options.previousFreshness(teamName, visibleSnapshot, snapshot);
          const stabilizedSnapshot = stabilizeTeamAgentRuntimeSnapshot(previousSnapshot, snapshot);
          options.rememberFreshness(teamName, stabilizedSnapshot);
          if (areTeamAgentRuntimeSnapshotsEqual(visibleSnapshot, stabilizedSnapshot)) {
            if (nextCurrentRuntimeRunIdByTeam === prev.currentRuntimeRunIdByTeam) {
              return {};
            }
            return {
              ...progressProjection,
              currentRuntimeRunIdByTeam: nextCurrentRuntimeRunIdByTeam,
            };
          }
          return {
            ...progressProjection,
            ...(nextCurrentRuntimeRunIdByTeam === prev.currentRuntimeRunIdByTeam
              ? {}
              : { currentRuntimeRunIdByTeam: nextCurrentRuntimeRunIdByTeam }),
            teamAgentRuntimeByTeam: {
              ...prev.teamAgentRuntimeByTeam,
              [teamName]: stabilizedSnapshot,
            },
          };
        });
        if (
          snapshot.runId &&
          previousRuntimeRunId &&
          previousRuntimeRunId !== snapshot.runId &&
          get().currentRuntimeRunIdByTeam[teamName] === snapshot.runId
        ) {
          options.refreshAdoptedRun(snapshot.runId);
        }
      } catch {
        // ignore — runtime snapshots are best-effort
      }
    };
    return options.requests.join(
      teamName,
      requestScope,
      read,
      () => refresh(teamName),
      () => options.isScopeCurrent(teamName, requestScope)
    );
  };
  return refresh;
}
