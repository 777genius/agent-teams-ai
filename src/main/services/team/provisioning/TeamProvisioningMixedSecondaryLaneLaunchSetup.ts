import { readAttributedCursorAgentProcesses } from '../opencode/bridge/CursorAgentAttributionRecords';
import { OpenCodeRuntimeManifestEvidenceReader } from '../opencode/store/OpenCodeRuntimeManifestEvidenceReader';

import { createOpenCodeSecondaryLaneLaunchAttempt } from './OpenCodeSecondaryLaneLaunchAttempt';
import { publishMixedSecondaryLaneStatusInBackground } from './TeamProvisioningMixedSecondaryLaneStatusPublish';
import { appendDiagnosticOnce } from './TeamProvisioningOpenCodeRuntimeEvidencePolicy';
import { stopLeftoverOpenCodeSecondaryLaneRuns } from './TeamProvisioningOpenCodeStoppedLaneStopTargets';

import type { TeamLaunchRuntimeAdapter } from '../runtime/TeamRuntimeAdapter';
import type { OpenCodeSecondaryLaneLaunchAttempt } from './OpenCodeSecondaryLaneLaunchAttempt';
import type { MixedSecondaryRuntimeLaneState } from './TeamProvisioningSecondaryRuntimeRuns';
import type { PersistedTeamLaunchSnapshot, TeamCreateRequest } from '@shared/types';

export interface MixedSecondaryLaneLaunchSetupRun {
  runId: string;
  teamName: string;
  cancelRequested: boolean;
  processKilled: boolean;
  request: Pick<TeamCreateRequest, 'cwd'>;
}

export interface MixedSecondaryLaneLaunchSetupMigration {
  degraded: boolean;
  diagnostics: string[];
}

export interface MixedSecondaryLaneLaunchSetupPorts<TRun extends MixedSecondaryLaneLaunchSetupRun> {
  nowMs(): number;
  randomUuid(): string;
  teamsBasePath(): string;
  isCurrentTrackedRun(run: TRun): boolean;
  isStoppingSecondaryRuntimeTeam(teamName: string): boolean;
  clearOpenCodeRuntimeLaneStorage(input: {
    teamsBasePath: string;
    teamName: string;
    laneId: string;
    expectedRunId: string;
  }): Promise<unknown>;
  deleteSecondaryRuntimeRun(teamName: string, laneId: string): void;
  deleteSecondaryRuntimeRunIfOwned(teamName: string, laneId: string, runId: string): boolean;
  getOpenCodeRuntimeAdapter(): TeamLaunchRuntimeAdapter | null;
  migrateLegacyOpenCodeRuntimeState(input: {
    teamsBasePath: string;
    teamName: string;
    laneId: string;
  }): Promise<MixedSecondaryLaneLaunchSetupMigration>;
  upsertOpenCodeRuntimeLaneIndexEntry(input: {
    teamsBasePath: string;
    teamName: string;
    laneId: string;
    state: 'active' | 'degraded';
    diagnostics: string[];
  }): Promise<unknown>;
  buildOpenCodeSecondaryLaneTimingDiagnostic(lane: MixedSecondaryRuntimeLaneState): string | null;
  publishMixedSecondaryLaneStatusChange(
    run: TRun,
    lane: MixedSecondaryRuntimeLaneState
  ): Promise<void>;
  readLaunchState(teamName: string): Promise<PersistedTeamLaunchSnapshot | null>;
  setSecondaryRuntimeRun(input: {
    teamName: string;
    runId: string;
    providerId: 'opencode';
    laneId: string;
    memberName: string;
    cwd: string;
    launchAttempt?: OpenCodeSecondaryLaneLaunchAttempt;
  }): void;
  logger: {
    warn(message: string): void;
  };
}

export interface MixedSecondaryLaneLaunchSetupBaseResult {
  launchAttempt: OpenCodeSecondaryLaneLaunchAttempt;
  requestedDiagnostics: string[];
  shouldAbortLaunch(): boolean;
  finishCancelledLane(): Promise<void>;
}

export type MixedSecondaryLaneLaunchSetupResult =
  | (MixedSecondaryLaneLaunchSetupBaseResult & { outcome: 'cancelled' })
  | (MixedSecondaryLaneLaunchSetupBaseResult & { outcome: 'handled' })
  | (MixedSecondaryLaneLaunchSetupBaseResult & {
      outcome: 'ready';
      adapter: TeamLaunchRuntimeAdapter;
      migration: MixedSecondaryLaneLaunchSetupMigration;
      laneRunId: string;
      laneCwd: string;
      previousLaunchState: PersistedTeamLaunchSnapshot | null;
    });

export async function setupMixedSecondaryLaneLaunch<TRun extends MixedSecondaryLaneLaunchSetupRun>(
  run: TRun,
  lane: MixedSecondaryRuntimeLaneState,
  ports: MixedSecondaryLaneLaunchSetupPorts<TRun>
): Promise<MixedSecondaryLaneLaunchSetupResult> {
  lane.launchStartedAtMs = ports.nowMs();
  lane.queuedAtMs = lane.queuedAtMs ?? lane.launchStartedAtMs;
  const requestedDiagnostics = [...lane.diagnostics];
  const retiredSnapshot = lane.runId === null ? lane.retiredSnapshot : undefined;
  delete lane.retiredSnapshot;
  const laneRunId = (lane.runId ??= ports.randomUuid());
  const shouldAbortLaunch = (): boolean =>
    launchAttempt.stopRequested ||
    lane.runId !== laneRunId ||
    run.cancelRequested ||
    run.processKilled ||
    !ports.isCurrentTrackedRun(run) ||
    ports.isStoppingSecondaryRuntimeTeam(run.teamName);
  const launchAttempt = createOpenCodeSecondaryLaneLaunchAttempt(
    laneRunId,
    () => !shouldAbortLaunch()
  );
  lane.launchAttempt = launchAttempt;
  delete lane.blockedBeforeLaunch;
  const finishCancelledLane = async (): Promise<void> => {
    if (lane.runId !== laneRunId) return;
    if (!launchAttempt.wasBlockedBeforeLaunch()) {
      if (lane.runId === laneRunId) lane.state = 'finished';
      return;
    }
    const cleared = await ports.clearOpenCodeRuntimeLaneStorage({
      teamsBasePath: ports.teamsBasePath(),
      teamName: run.teamName,
      laneId: lane.laneId,
      expectedRunId: laneRunId,
    });
    if (cleared === false) {
      if (lane.runId !== laneRunId) return;
      throw new Error(`OpenCode lane ${lane.laneId} reservation cleanup is still pending`);
    }
    ports.deleteSecondaryRuntimeRunIfOwned(run.teamName, lane.laneId, laneRunId);
    if (lane.runId === laneRunId) lane.state = 'finished';
  };
  const baseResult = {
    launchAttempt,
    requestedDiagnostics,
    shouldAbortLaunch,
    finishCancelledLane,
  };
  let handedToLaunch = false;
  try {
    if (shouldAbortLaunch()) {
      if (lane.runId === laneRunId) lane.state = 'finished';
      return { ...baseResult, outcome: 'cancelled' };
    }
    const adapter = ports.getOpenCodeRuntimeAdapter();
    if (!adapter) {
      const message = 'OpenCode runtime adapter is not registered for mixed team launch.';
      lane.runId = lane.runId ?? ports.randomUuid();
      lane.launchFinishedAtMs = ports.nowMs();
      const timingDiagnostic = ports.buildOpenCodeSecondaryLaneTimingDiagnostic(lane);
      lane.state = 'finished';
      lane.result = {
        runId: lane.runId,
        teamName: run.teamName,
        launchPhase: 'finished',
        teamLaunchState: 'partial_failure',
        members: {
          [lane.member.name]: {
            memberName: lane.member.name,
            providerId: 'opencode',
            launchState: 'failed_to_start',
            agentToolAccepted: false,
            runtimeAlive: false,
            bootstrapConfirmed: false,
            hardFailure: true,
            hardFailureReason: 'opencode_runtime_adapter_missing',
            diagnostics: appendDiagnosticOnce([message], timingDiagnostic),
          },
        },
        warnings: [],
        diagnostics: appendDiagnosticOnce([...requestedDiagnostics, message], timingDiagnostic),
      };
      lane.warnings = [];
      lane.diagnostics = appendDiagnosticOnce([...requestedDiagnostics, message], timingDiagnostic);
      publishMixedSecondaryLaneStatusInBackground(run, lane, ports, 'adapter-missing');
      lane.state = 'finished';
      return { ...baseResult, outcome: 'handled' };
    }

    const migration = await ports.migrateLegacyOpenCodeRuntimeState({
      teamsBasePath: ports.teamsBasePath(),
      teamName: run.teamName,
      laneId: lane.laneId,
    });
    if (shouldAbortLaunch()) {
      if (lane.runId === laneRunId) lane.state = 'finished';
      return { ...baseResult, outcome: 'cancelled' };
    }
    await ports.upsertOpenCodeRuntimeLaneIndexEntry({
      teamsBasePath: ports.teamsBasePath(),
      teamName: run.teamName,
      laneId: lane.laneId,
      state: migration.degraded ? 'degraded' : 'active',
      diagnostics: migration.diagnostics,
    });
    if (shouldAbortLaunch()) {
      // No manifest generation has been acquired yet. Keep provisional metadata
      // for the next prepare rather than risk clearing a replacement run.
      if (lane.runId === laneRunId) lane.state = 'finished';
      return { ...baseResult, outcome: 'cancelled' };
    }

    lane.state = 'launching';
    lane.warnings = [];
    lane.diagnostics = [...requestedDiagnostics, ...migration.diagnostics];
    const laneCwd = lane.member.cwd?.trim() || run.request.cwd;
    const previousLaunchState = await ports.readLaunchState(run.teamName);
    const attributed = await readAttributedCursorAgentProcesses().catch(() => []);
    const retiredSnapshotRunId =
      retiredSnapshot?.rootRunId === run.runId &&
      retiredSnapshot.teamName === run.teamName &&
      retiredSnapshot.laneId === lane.laneId
        ? retiredSnapshot.runId
        : undefined;
    // A retained transcript is not independent custody evidence. If fresh
    // manifest evidence is active or unreadable, preserve the original cleanup.
    const manifest = retiredSnapshotRunId
      ? await new OpenCodeRuntimeManifestEvidenceReader({ teamsBasePath: ports.teamsBasePath() })
          .read(run.teamName, lane.laneId)
          .catch(() => null)
      : null;
    await stopLeftoverOpenCodeSecondaryLaneRuns({
      adapter,
      teamName: run.teamName,
      laneId: lane.laneId,
      nextRunId: laneRunId,
      cwd: laneCwd,
      previousLaunchState,
      ...(retiredSnapshotRunId &&
      manifest?.activeRunId === null &&
      retiredSnapshot?.rootRunId === run.runId &&
      retiredSnapshot.teamName === run.teamName &&
      retiredSnapshot.laneId === lane.laneId &&
      !shouldAbortLaunch()
        ? { retiredSnapshotRunId }
        : {}),
      attributed,
    });
    if (shouldAbortLaunch()) {
      if (lane.runId === laneRunId) lane.state = 'finished';
      return { ...baseResult, outcome: 'cancelled' };
    }
    ports.setSecondaryRuntimeRun({
      teamName: run.teamName,
      runId: laneRunId,
      providerId: 'opencode',
      laneId: lane.laneId,
      memberName: lane.member.name,
      cwd: laneCwd,
      launchAttempt,
    });
    publishMixedSecondaryLaneStatusInBackground(run, lane, ports, 'setup');

    handedToLaunch = true;
    return {
      ...baseResult,
      outcome: 'ready',
      adapter,
      migration,
      laneRunId,
      laneCwd,
      previousLaunchState,
    };
  } finally {
    if (!handedToLaunch) launchAttempt.finish();
  }
}
