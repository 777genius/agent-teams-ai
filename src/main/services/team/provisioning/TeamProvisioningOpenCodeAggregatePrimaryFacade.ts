import { buildOpenCodeSecondaryLaneId } from '@features/team-runtime-lanes';
import { getErrorMessage } from '@shared/utils/errorHandling';
import { createLogger } from '@shared/utils/logger';

import { type TeamLaunchStateStore } from '../TeamLaunchStateStore';

import {
  advanceOpenCodePrimaryIncarnation,
  captureRetainedSecondaryDelivery,
  clearStoppedAggregatePrimaryPublication,
  createAggregatePrimaryRestoredRestartFailure,
  hasRetainablePrimaryLead,
  isAggregateRuntimeOwnerAlive,
  publishAggregatePrimaryRestartFailure,
} from './OpenCodeAggregatePrimaryIncarnation';
import {
  assertUnstartedOpenCodePrimaryAdmission,
  stopFailedOpenCodeAggregatePrimaryRelaunchCandidate as stopFailedOpenCodeAggregatePrimaryRelaunchCandidateHelper,
  stopUnretainableOpenCodePrimaryLane as stopUnretainableOpenCodePrimaryLaneHelper,
} from './OpenCodeAggregatePrimaryLaneStopHelpers';
import { OpenCodeAggregatePrimaryProgressPublisher } from './OpenCodeAggregatePrimaryProgressPublisher';
import {
  beginAggregatePrimaryRestart,
  clearCancelledAggregateRestartState,
  clearPersistedAggregateLaunchStateIfOwned,
  finalizeAggregatePrimaryRestart,
  getCancelledAggregateLaunchError,
  getCancelledAggregateRestartError,
  resolveAggregatePrimaryRestartCandidate,
  waitForAggregateMemberLifecycleOperations,
  waitForAggregatePrimaryRestart,
} from './OpenCodeAggregatePrimaryRestartPolicy';
import { type TeamProvisioningMemberLifecycleController } from './TeamProvisioningMemberLifecycle';
import {
  type LiveRosterAttachReason,
  type ProvisioningRun as MemberLifecycleProvisioningRun,
} from './TeamProvisioningMemberLifecycleTypes';
import {
  createOpenCodeAggregatePrimaryLaneStopPorts,
  createOpenCodePrimaryLaneRebootstrapPorts,
  type OpenCodeAggregatePrimaryLaneWiringHost,
  type OpenCodePrimaryLaneRebootstrapWiringHost,
} from './TeamProvisioningOpenCodeAggregatePrimaryLaneWiring';
import { hasDeliverableOpenCodeRuntimeBootstrapSessionEvidence } from './TeamProvisioningOpenCodeBootstrapEvidence';
import { rebootstrapOpenCodeAggregatePrimaryLane as rebootstrapOpenCodeAggregatePrimaryLaneHelper } from './TeamProvisioningOpenCodePrimaryLaneRebootstrap';
import { hasRetainableOpenCodeRuntimeMember } from './TeamProvisioningOpenCodeRuntimeEvidencePolicy';
import { type ProvisioningRun } from './TeamProvisioningRunModel';
import { type MixedSecondaryRuntimeLaneState } from './TeamProvisioningSecondaryRuntimeRuns';
import {
  type OpenCodeAggregatePrimaryRestartLease,
  TeamProvisioningServiceMemberLifecycleFacade,
} from './TeamProvisioningServiceMemberLifecycleFacade';

import type {
  OpenCodeTeamRuntimeMessageResult,
  TeamLaunchRuntimeAdapter,
  TeamRuntimeLaunchResult,
} from '../runtime';
import type { CaptureLegacyNativeStopSourceFence } from './LegacyNativeStopPublication';
import type { RetryFailedOpenCodeSecondaryLanesResult, TeamCreateRequest } from '@shared/types';

const logger = createLogger('Service:TeamProvisioning');

/** Owns serialized lifecycle and aggregate-primary restart orchestration. */
export abstract class TeamProvisioningOpenCodeAggregatePrimaryFacade extends TeamProvisioningServiceMemberLifecycleFacade {
  private readonly aggregatePrimaryLaneHost: OpenCodeAggregatePrimaryLaneWiringHost &
    OpenCodePrimaryLaneRebootstrapWiringHost = {
    usesRetainedProgressState: () =>
      Boolean(this.compatibilityDelegation?.retainedProvisioningProgressState),
    setRuntimeAdapterProgress: (progress, onProgress) =>
      this.runtimeAdapterProgressState.setRuntimeAdapterProgress(progress, onProgress),
    enrichRuntimeAdapterProgressTrace: (progress) =>
      this.runtimeAdapterProgressState.enrichRuntimeAdapterProgressTrace(progress),
    rememberProgress: (progress) =>
      this.runtimeAdapterProgressByRunId.set(progress.runId, progress),
    invalidateRuntimeSnapshotCaches: (teamName) => this.invalidateRuntimeSnapshotCaches(teamName),
    getRuntimeOwner: (teamName) => this.runtimeAdapterRunByTeam.get(teamName),
    setRuntimeOwner: (teamName, owner) => {
      this.runtimeAdapterRunByTeam.set(teamName, owner);
    },
    deleteRuntimeOwner: (teamName) => {
      this.runtimeAdapterRunByTeam.delete(teamName);
    },
    getOpenCodeRuntimeLaunchCwd: (baseCwd, members) =>
      this.prepareFacade.getOpenCodeRuntimeLaunchCwd(baseCwd, members),
    logWarn: (message) => logger.warn(message),
    getOpenCodeRuntimeAdapter: () => this.appShellBoundary.getOpenCodeRuntimeAdapter(),
    resolveActiveRun: (teamName) => {
      const aliveRunId = this.runTracking.getAliveRunId(teamName);
      return aliveRunId ? (this.runs.get(aliveRunId) ?? null) : null;
    },
    hasManualRestartInFlight: (teamName) =>
      this.openCodeAggregatePrimaryRestartByTeam.has(teamName.trim().toLowerCase()),
    hasPrimaryStopInFlight: (teamName) =>
      this.openCodeRuntimeAdapterStopInFlightByTeam.has(teamName.trim().toLowerCase()),
    isStopped: (teamName) => this.launchStateStore.isStopped(teamName),
    getStopAllTeamsGeneration: () => this.stopAllTeamsGeneration,
    getStopTeamGeneration: (teamName) => this.getStopTeamGeneration(teamName),
    canDeliverToOpenCodeRuntime: (teamName) =>
      this.runTracking.canDeliverToOpenCodeRuntimeForTeam(teamName),
    stopOpenCodeRuntimeAdapterTeam: (teamName, runId) =>
      this.stopOpenCodeRuntimeAdapterTeam(teamName, runId),
    setAliveRunId: (teamName, runId) => this.runTracking.setAliveRunId(teamName, runId),
    launchOpenCodeAggregatePrimaryLane: (input) =>
      this.launchOpenCodeAggregatePrimaryLane({ ...input, previousLaunchState: null }),
    hasCommittedLeadSessionEvidence: (input) =>
      hasDeliverableOpenCodeRuntimeBootstrapSessionEvidence(
        { ...input, laneId: 'primary' },
        this.bootstrapEvidenceFacade.createOpenCodeRuntimeBootstrapEvidencePorts()
      ),
    persistLaunchStateSnapshot: (run, launchPhase) =>
      this.persistLaunchStateSnapshot(run, launchPhase),
    getMixedSecondaryLaunchPhase: (run) => this.getMixedSecondaryLaunchPhase(run),
    beginRebootstrapLease: (teamName, memberName, runId) =>
      this.beginOpenCodeAggregatePrimaryRestart(teamName, memberName, runId),
    resolveLeadName: (run) => this.getRunLeadName(run),
  };

  private readonly aggregatePrimaryProgress = new OpenCodeAggregatePrimaryProgressPublisher(
    this.aggregatePrimaryLaneHost
  );

  protected async waitForMemberLifecycleOperations(teamName: string): Promise<void> {
    await waitForAggregateMemberLifecycleOperations({
      teamName,
      memberLifecycleCompletions: this.memberLifecycleCompletionByKey.values(),
      failedLaneRetries: this.failedOpenCodeSecondaryRetryInFlightByTeam.entries(),
    });
  }
  protected collectFailedOpenCodeSecondaryRetryCandidates(
    run: MemberLifecycleProvisioningRun
  ): ReturnType<
    TeamProvisioningMemberLifecycleController['collectFailedOpenCodeSecondaryRetryCandidatesInternal']
  > {
    return this.memberLifecycleController.collectFailedOpenCodeSecondaryRetryCandidatesInternal(
      run
    );
  }
  private beginOpenCodeAggregatePrimaryRestart(
    teamName: string,
    memberName: string,
    runId: string
  ): { lease: OpenCodeAggregatePrimaryRestartLease; release: () => void } {
    return beginAggregatePrimaryRestart({
      teamName,
      memberName,
      runId,
      restarts: this.openCodeAggregatePrimaryRestartByTeam,
      memberLifecycleCompletions: this.memberLifecycleCompletionByKey,
    });
  }
  private isOpenCodeAggregatePrimaryRestartCandidate(
    teamName: string,
    memberName: string,
    expectedSecondary?: boolean
  ): { runId: string; run: ProvisioningRun | null } | null {
    const runtimeRun = this.runtimeAdapterRunByTeam.get(teamName);
    const aliveRunId = this.runTracking.getAliveRunId(teamName);
    const run = aliveRunId ? (this.runs.get(aliveRunId) ?? null) : null;
    return resolveAggregatePrimaryRestartCandidate({
      runtimeRun,
      run,
      memberName,
      expectedSecondary,
    });
  }
  /**
   * Delivery-time recovery for a lead whose lane never committed a session.
   * Serialized behind any in-flight team operation; every refusal gate lives in
   * the helper, so the exactly-once contract is testable without the facade.
   */
  async rebootstrapOpenCodeAggregatePrimaryLane(
    teamName: string,
    reason: string,
    expectedRunId: string | null
  ): Promise<boolean> {
    return this.runAfterInFlightSpawnOperation(teamName, async () => {
      const outcome = await rebootstrapOpenCodeAggregatePrimaryLaneHelper(
        { teamName, reason, expectedRunId },
        createOpenCodePrimaryLaneRebootstrapPorts(
          this.aggregatePrimaryLaneHost,
          this.aggregatePrimaryProgress
        )
      );
      return outcome.rebootstrapped;
    });
  }

  protected async waitForOpenCodeAggregatePrimaryRestart(
    teamName: string,
    currentMemberName?: string
  ): Promise<string | null> {
    return waitForAggregatePrimaryRestart({
      teamName,
      currentMemberName,
      restarts: this.openCodeAggregatePrimaryRestartByTeam,
    });
  }

  private async clearCancelledOpenCodeAggregateRestartState(
    teamName: string,
    runId: string,
    cancelledRestart?: OpenCodeAggregatePrimaryRestartLease,
    retiredPredecessor?: { publicationRunId: string | undefined; isCurrent(): boolean }
  ): Promise<void> {
    const restarts = this.openCodeAggregatePrimaryRestartByTeam;
    await clearCancelledAggregateRestartState({
      runId,
      restartLease: cancelledRestart ?? restarts.get(teamName.trim().toLowerCase()),
      clearLaunchState: (expectedRunId) =>
        clearPersistedAggregateLaunchStateIfOwned({
          teamName,
          expectedRunId,
          confirmedCancelledRestart: cancelledRestart,
          ...(retiredPredecessor ? { retiredPredecessor } : {}),
          getTrackedRunId: (name) => this.runTracking.getTrackedRunId(name),
          lastWrittenRunIds: this.launchStateWrittenRunIdByTeam,
          restarts,
          launchStateStore: this.launchStateStore,
          withLaunchStateLock: (operation) =>
            this.enqueueLaunchStateStoreOperation(teamName, operation),
          invalidateRuntimeSnapshotCaches: (name) => this.invalidateRuntimeSnapshotCaches(name),
        }),
      clearPrimaryLane: (ownedId) =>
        this.cancellationBoundary.clearOpenCodeRuntimeAdapterPrimaryLaneIfOwned(teamName, ownedId),
      onLaunchClearError: (ownedId, error) =>
        logger.warn(
          `[${teamName}] Failed to clear late launch state for cancelled run ${ownedId}: ${getErrorMessage(error)}`
        ),
    });
  }

  private async restartPureOpenCodeAggregatePrimaryMemberExclusive(params: {
    teamName: string;
    memberName: string;
    run: ProvisioningRun;
    restartLease: OpenCodeAggregatePrimaryRestartLease;
    admit: () => Promise<void>;
  }): Promise<void> {
    const { teamName, memberName, run, restartLease, admit } = params;
    const normalizedMemberName = memberName.trim().toLowerCase();
    const primaryMember = run.effectiveMembers.find(
      (member) => member.name.trim().toLowerCase() === normalizedMemberName
    );
    if (!primaryMember) {
      await this.memberLifecycleController.restartMember(teamName, memberName);
      return;
    }
    if (run.pendingMemberRestarts.has(memberName)) {
      throw new Error(`Restart for teammate "${memberName}" is already in progress`);
    }
    const adapter = this.appShellBoundary.getOpenCodeRuntimeAdapter();
    if (!adapter) {
      throw new Error('OpenCode runtime adapter is not available for member restart.');
    }

    const stopAllGeneration = this.stopAllTeamsGeneration;
    const stopTeamGeneration = this.getStopTeamGeneration(teamName);
    const restartNoLongerCurrent = (): boolean =>
      this.stopAllTeamsGeneration !== stopAllGeneration ||
      this.getStopTeamGeneration(teamName) !== stopTeamGeneration ||
      restartLease.cancelRequested ||
      run.processKilled ||
      run.cancelRequested ||
      this.runs.get(run.runId) !== run;
    const assertRestartCurrent = (): void => {
      if (restartNoLongerCurrent()) {
        throw getCancelledAggregateRestartError(teamName, memberName);
      }
    };
    const assertRestartCurrentAfterPersistence = async (): Promise<void> => {
      if (restartNoLongerCurrent()) {
        await this.clearCancelledOpenCodeAggregateRestartState(teamName, run.runId);
      }
      assertRestartCurrent();
    };

    const previousLaunchState = await this.launchStateStore.read(teamName);
    assertRestartCurrent();
    const previousEffectiveMembers = [...run.effectiveMembers];
    const previousExpectedMembers = [...run.expectedMembers];
    const previousSecondaryLanes = [...run.mixedSecondaryLanes];
    const leadMemberName = this.getRunLeadName(run).trim().toLowerCase();
    const currentPrimaryRun = this.runtimeAdapterRunByTeam.get(teamName);
    const assertPrimaryRuntimeOwnerCurrent = (): void => {
      if (
        currentPrimaryRun?.providerId !== 'opencode' ||
        currentPrimaryRun.runId !== run.runId ||
        this.runtimeAdapterRunByTeam.get(teamName) !== currentPrimaryRun
      ) {
        throw getCancelledAggregateRestartError(teamName, memberName);
      }
    };
    assertPrimaryRuntimeOwnerCurrent();
    const localModelPreflight = await adapter.preflightLocalModels?.({
      ...(run.request.allowExperimentalLocalModels === true
        ? { allowExperimentalLocalModels: true }
        : {}),
      targets: [
        {
          projectPath: run.request.cwd,
          modelRoute: run.request.model?.trim() ?? '',
        },
        ...run.effectiveMembers.map((member) => ({
          projectPath: member.cwd?.trim() || run.request.cwd,
          modelRoute: member.model?.trim() ?? '',
        })),
      ],
    });
    assertRestartCurrent();
    if (localModelPreflight && !localModelPreflight.ok) {
      throw new Error(
        localModelPreflight.diagnostics[0] ??
          `Local model for teammate "${memberName}" is not ready for restart.`
      );
    }
    if (localModelPreflight?.warnings.length) {
      logger.warn(
        `[${teamName}] Local model aggregate restart preflight warnings for ${memberName}: ${localModelPreflight.warnings.join(' ')}`
      );
    }

    const incarnationPorts = {
      isCurrent: () => !restartNoLongerCurrent(),
      assertCurrent: assertRestartCurrent,
      clearPublication: (runId: string, onCleared: () => void) =>
        this.clearPersistedLaunchState(teamName, { expectedRunId: runId, onCleared }),
      publishFailed: (message: string, error: unknown, retained?: true) =>
        this.aggregatePrimaryProgress.publishFailed(run, message, error, retained),
      runs: this.runs,
      provisioningRunByTeam: this.provisioningRunByTeam,
      getRuntimeOwner: (name: string) => this.runtimeAdapterRunByTeam.get(name),
      getAliveRunId: (name: string) => this.runTracking.getAliveRunId(name),
      setAliveRunId: (name: string, id: string) => this.runTracking.setAliveRunId(name, id),
      captureRetainedSecondaryDelivery: () =>
        restartNoLongerCurrent()
          ? null
          : captureRetainedSecondaryDelivery(
              run,
              this.secondaryRuntimeRunByTeam.get(teamName),
              stopAllGeneration,
              stopTeamGeneration
            ),
      mayRestore: () => !restartNoLongerCurrent() && this.hasSecondaryRuntimeRuns(teamName),
      getRestartLease: () =>
        this.openCodeAggregatePrimaryRestartByTeam.get(teamName.trim().toLowerCase()),
      getTrackedRunId: () => this.runTracking.getTrackedRunId(teamName),
    };
    const advancePrimaryIncarnation = (): void =>
      advanceOpenCodePrimaryIncarnation(run, restartLease, incarnationPorts);
    const assertSpawnAllowed = () =>
      assertUnstartedOpenCodePrimaryAdmission(run, admit, assertRestartCurrent);
    await admit();
    assertRestartCurrent();
    assertPrimaryRuntimeOwnerCurrent();
    await this.stopOpenCodeRuntimeAdapterTeam(teamName, run.runId);
    assertRestartCurrent();
    await clearStoppedAggregatePrimaryPublication(run, restartLease, incarnationPorts);
    advancePrimaryIncarnation();

    run.effectiveMembers = run.effectiveMembers.filter(
      (member) => member.name.trim().toLowerCase() !== normalizedMemberName
    );
    run.expectedMembers = run.expectedMembers.filter(
      (name) => name.trim().toLowerCase() !== normalizedMemberName
    );
    const lane: MixedSecondaryRuntimeLaneState = {
      laneId: buildOpenCodeSecondaryLaneId(primaryMember),
      providerId: 'opencode',
      member: { ...primaryMember },
      runId: null,
      state: 'queued',
      result: null,
      warnings: [],
      diagnostics: ['controlled_reattach:manual_restart', 'migrated_from_failed_primary_lane'],
    };
    run.mixedSecondaryLanes = [...run.mixedSecondaryLanes, lane];
    this.memberLifecycleUseCases.persistOpenCodeMemberRestartSystemMessage({
      teamName,
      leadName: this.getRunLeadName(run),
      leadSessionId: run.detectedSessionId?.trim() || run.runId,
      displayName: run.request.displayName?.trim() || run.teamName,
      member: primaryMember,
      reason: 'manual_restart',
      assertStillCurrent: assertRestartCurrent,
    });
    this.invalidateRuntimeSnapshotCaches(teamName);
    this.resetRuntimeToolActivity(run, memberName);
    this.clearMemberSpawnToolTracking(run, memberName);
    let primaryRelaunchResult: TeamRuntimeLaunchResult | null;
    try {
      await assertSpawnAllowed();
      primaryRelaunchResult = await this.launchOpenCodeAggregatePrimaryLane({
        run,
        adapter,
        prompt: '',
        previousLaunchState,
        assertStillCurrentAfterPersistence: assertRestartCurrent,
      });
      if (restartNoLongerCurrent()) {
        await this.stopUnretainableOpenCodePrimaryLane({
          adapter,
          run,
          previousEffectiveMembers,
          previousLaunchState,
        });
        await this.clearCancelledOpenCodeAggregateRestartState(teamName, run.runId);
        throw getCancelledAggregateLaunchError(teamName);
      }
      if (!hasRetainablePrimaryLead(primaryRelaunchResult, leadMemberName)) {
        throw new Error('OpenCode primary member restart did not retain the team lead runtime.');
      }
      run.detectedSessionId = primaryRelaunchResult?.leadSessionId?.trim() || null;
    } catch (restartError) {
      if (restartNoLongerCurrent()) {
        const abortedByOwnershipGuard = getErrorMessage(restartError).includes(
          'owning run is no longer active'
        );
        if (!abortedByOwnershipGuard) {
          await this.stopUnretainableOpenCodePrimaryLane({
            adapter,
            run,
            previousEffectiveMembers,
            previousLaunchState,
          });
        }
        await this.clearCancelledOpenCodeAggregateRestartState(teamName, run.runId);
        throw abortedByOwnershipGuard ? restartError : getCancelledAggregateLaunchError(teamName);
      }
      try {
        await this.stopFailedOpenCodeAggregatePrimaryRelaunchCandidate({
          adapter,
          run,
          previousLaunchState,
          previousOwner: currentPrimaryRun,
        });
      } catch (cleanupError) {
        run.effectiveMembers = previousEffectiveMembers;
        run.expectedMembers = previousExpectedMembers;
        run.mixedSecondaryLanes = previousSecondaryLanes;
        const recoveryError = new Error(
          `OpenCode member restart failed: ${getErrorMessage(restartError)}. Failed primary candidate cleanup prevented rollback: ${getErrorMessage(cleanupError)}. Primary run ${run.runId} remains owned because Stop was not confirmed. Inspect this team's launch diagnostics before retrying Launch.`
        );
        this.aggregatePrimaryProgress.publishFailed(
          run,
          'Primary candidate cleanup prevented rollback',
          recoveryError
        );
        throw recoveryError;
      }
      run.effectiveMembers = previousEffectiveMembers;
      run.expectedMembers = previousExpectedMembers;
      run.mixedSecondaryLanes = previousSecondaryLanes;
      this.invalidateRuntimeSnapshotCaches(teamName);

      try {
        assertRestartCurrent();
        advancePrimaryIncarnation();
        await assertSpawnAllowed();
        const rollbackResult = await this.launchOpenCodeAggregatePrimaryLane({
          run,
          adapter,
          prompt: '',
          previousLaunchState,
          assertStillCurrentAfterPersistence: assertRestartCurrent,
        });
        if (restartNoLongerCurrent()) {
          await this.clearCancelledOpenCodeAggregateRestartState(teamName, run.runId);
          throw getCancelledAggregateLaunchError(teamName);
        }
        if (!hasRetainablePrimaryLead(rollbackResult, leadMemberName)) {
          throw new Error('Primary rollback did not restore a retainable OpenCode team lead.');
        }
        run.detectedSessionId = rollbackResult?.leadSessionId?.trim() || null;
        await this.persistLaunchStateSnapshot(run, this.getMixedSecondaryLaunchPhase(run));
        await assertRestartCurrentAfterPersistence();
        this.runTracking.setAliveRunId(teamName, run.runId);
        this.aggregatePrimaryProgress.publishRestoredPrimary(run, restartError);
      } catch (rollbackError) {
        if (restartNoLongerCurrent()) {
          await this.stopUnretainableOpenCodePrimaryLane({
            adapter,
            run,
            previousEffectiveMembers,
            previousLaunchState,
          });
          await this.clearCancelledOpenCodeAggregateRestartState(teamName, run.runId);
          throw rollbackError;
        }
        const restartMessage = getErrorMessage(restartError);
        const rollbackMessage = getErrorMessage(rollbackError);
        await this.stopUnretainableOpenCodePrimaryLane({
          adapter,
          run,
          previousEffectiveMembers,
          previousLaunchState,
        });
        await this.clearCancelledOpenCodeAggregateRestartState(teamName, run.runId, restartLease, {
          publicationRunId: previousLaunchState?.publicationRunId,
          isCurrent: () =>
            !restartNoLongerCurrent() &&
            !this.runtimeAdapterRunByTeam.has(teamName) &&
            [null, run.runId].includes(this.runTracking.getAliveRunId(teamName)),
        });
        assertRestartCurrent();
        const restartFailure = publishAggregatePrimaryRestartFailure(
          run,
          restartLease,
          incarnationPorts,
          `OpenCode member restart failed: ${restartMessage}. Primary rollback failed: ${rollbackMessage}`,
          'OpenCode member restart and primary rollback failed'
        );
        this.writeLaunchFailureArtifactPackBestEffort(run, {
          reason: 'opencode_primary_restart_and_rollback_failed',
        });
        throw restartFailure;
      }
      throw createAggregatePrimaryRestoredRestartFailure(
        run,
        restartLease,
        incarnationPorts,
        getErrorMessage(restartError)
      );
    }

    const primaryOwner = this.runtimeAdapterRunByTeam.get(teamName);
    await finalizeAggregatePrimaryRestart({
      launchSecondary: () => this.launchSingleMixedSecondaryLane(run, lane),
      persistFinalSnapshot: () =>
        this.persistLaunchStateSnapshot(run, this.getMixedSecondaryLaunchPhase(run)),
      publishReady: () => {
        if (this.isTeamAlive(teamName)) {
          const retained =
            lane.result != null &&
            hasRetainableOpenCodeRuntimeMember(lane.result) &&
            hasRetainablePrimaryLead(primaryRelaunchResult, leadMemberName);
          this.aggregatePrimaryProgress.publishRestartedMember(run, retained);
        } else this.runTracking.deleteAliveRunId(teamName);
      },
      assertCurrent: assertRestartCurrentAfterPersistence,
      isOwnerCurrent: () => this.runtimeAdapterRunByTeam.get(teamName) === primaryOwner,
      publishFailure: (message) => {
        if (this.isTeamAlive(teamName))
          this.aggregatePrimaryProgress.publishRestartedMember(run, false, message);
        else this.runTracking.deleteAliveRunId(teamName);
      },
      createFailure: (message) =>
        createAggregatePrimaryRestoredRestartFailure(run, restartLease, incarnationPorts, message),
    });
  }

  private stopUnretainableOpenCodePrimaryLane(input: {
    adapter: TeamLaunchRuntimeAdapter;
    run: ProvisioningRun;
    previousEffectiveMembers: TeamCreateRequest['members'];
    previousLaunchState: Awaited<ReturnType<TeamLaunchStateStore['read']>>;
  }): Promise<void> {
    return stopUnretainableOpenCodePrimaryLaneHelper(
      input,
      createOpenCodeAggregatePrimaryLaneStopPorts(
        this.aggregatePrimaryLaneHost,
        this.aggregatePrimaryProgress,
        input.run
      )
    );
  }

  private stopFailedOpenCodeAggregatePrimaryRelaunchCandidate(input: {
    adapter: TeamLaunchRuntimeAdapter;
    run: ProvisioningRun;
    previousLaunchState: Awaited<ReturnType<TeamLaunchStateStore['read']>>;
    previousOwner: { runId: string; providerId: string; cwd?: string } | undefined;
  }): Promise<void> {
    return stopFailedOpenCodeAggregatePrimaryRelaunchCandidateHelper(
      input,
      createOpenCodeAggregatePrimaryLaneStopPorts(
        this.aggregatePrimaryLaneHost,
        this.aggregatePrimaryProgress,
        input.run
      )
    );
  }

  override async attachLiveRosterMember(
    teamName: string,
    memberName: string,
    options?: { reason?: LiveRosterAttachReason }
  ): Promise<void> {
    return this.runAfterInFlightSpawnOperation(teamName, () =>
      this.memberLifecycleController.attachLiveRosterMember(teamName, memberName, options)
    );
  }

  override async detachLiveRosterMember(teamName: string, memberName: string): Promise<void> {
    return this.runAfterInFlightTeamOperation(teamName, () =>
      this.memberLifecycleController.detachLiveRosterMember(teamName, memberName)
    );
  }

  override async restartMember(
    teamName: string,
    memberName: string,
    expectedSecondary?: boolean
  ): Promise<void> {
    return this.runAfterInFlightSpawnOperation(teamName, async (admit) => {
      const activeRestart = this.openCodeAggregatePrimaryRestartByTeam.get(
        teamName.trim().toLowerCase()
      );
      if (activeRestart) {
        throw new Error(
          `OpenCode aggregate primary restart for teammate "${activeRestart.memberName}" is already in progress for team "${teamName}"`
        );
      }
      const candidate = this.isOpenCodeAggregatePrimaryRestartCandidate(
        teamName,
        memberName,
        expectedSecondary
      );
      if (!candidate) {
        return this.memberLifecycleController.restartMember(
          teamName,
          memberName,
          expectedSecondary
        );
      }
      const restart = this.beginOpenCodeAggregatePrimaryRestart(
        teamName,
        memberName,
        candidate.runId
      );
      try {
        await Promise.all(restart.lease.precedingLifecycleOperations);
        await admit();
        if (restart.lease.cancelRequested)
          throw getCancelledAggregateRestartError(teamName, memberName);
        if (candidate.run) {
          await this.memberLifecycleOperationUseCases.runMemberLifecycleOperation(
            teamName,
            memberName,
            'manual_restart',
            () =>
              this.restartPureOpenCodeAggregatePrimaryMemberExclusive({
                teamName,
                memberName,
                run: candidate.run!,
                restartLease: restart.lease,
                admit,
              })
          );
        } else {
          await this.memberLifecycleController.restartMember(teamName, memberName);
        }
        if (restart.lease.cancelRequested) {
          await this.clearCancelledOpenCodeAggregateRestartState(teamName, restart.lease.runId);
          throw getCancelledAggregateRestartError(teamName, memberName);
        }
      } catch (error) {
        if (restart.lease.cancelRequested) {
          await this.clearCancelledOpenCodeAggregateRestartState(teamName, restart.lease.runId);
          if (getErrorMessage(error).includes('owning run is no longer active')) {
            throw error;
          }
          throw getCancelledAggregateRestartError(teamName, memberName);
        }
        throw error;
      } finally {
        restart.release();
        await this.openCodePromptDeliveryWatchdogCoordinator
          .wakeAfterRuntimeRegistration({
            teamName,
            runId: restart.lease.candidateRunId ?? restart.lease.runId,
          })
          .catch((error: unknown) => logger.warn(`OpenCode restart wake failed: ${String(error)}`));
      }
    });
  }

  override async retryFailedOpenCodeSecondaryLanes(
    teamName: string
  ): Promise<RetryFailedOpenCodeSecondaryLanesResult> {
    return this.runAfterInFlightSpawnOperation(teamName, () =>
      this.memberLifecycleController.retryFailedOpenCodeSecondaryLanes(teamName)
    );
  }

  override async reattachOpenCodeOwnedMemberLane(
    teamName: string,
    memberName: string,
    options?: { reason?: 'member_added' | 'member_updated' | 'manual_restart' }
  ): Promise<void> {
    return this.runAfterInFlightSpawnOperation(teamName, () =>
      this.memberLifecycleController.reattachOpenCodeOwnedMemberLane(teamName, memberName, options)
    );
  }

  override async detachOpenCodeOwnedMemberLane(
    teamName: string,
    memberName: string
  ): Promise<void> {
    return this.runAfterInFlightTeamOperation(teamName, () =>
      this.memberLifecycleController.detachOpenCodeOwnedMemberLane(teamName, memberName)
    );
  }
  override async stopTeam(
    teamName: string,
    captureSourceFence?: CaptureLegacyNativeStopSourceFence
  ): Promise<void> {
    const teamKey = teamName.trim().toLowerCase();
    const aggregateRestart = this.openCodeAggregatePrimaryRestartByTeam.get(teamKey);
    if (aggregateRestart) aggregateRestart.cancelRequested = true;
    const primaryStopInFlight = this.openCodeRuntimeAdapterStopInFlightByTeam.get(teamKey)?.promise;
    try {
      await super.stopTeam(teamName, captureSourceFence);
    } finally {
      await primaryStopInFlight;
    }
  }
  protected override stopOpenCodeRuntimeAdapterTeam(
    teamName: string,
    runId: string
  ): Promise<void> {
    const teamKey = teamName.trim().toLowerCase();
    const existingStop = this.openCodeRuntimeAdapterStopInFlightByTeam.get(teamKey);
    if (existingStop) {
      if (existingStop.runId === runId) {
        return existingStop.promise;
      }
      return existingStop.promise.then(() => this.stopOpenCodeRuntimeAdapterTeam(teamName, runId));
    }

    const cancelledRestartAtStop = this.openCodeAggregatePrimaryRestartByTeam.get(teamKey);
    const promise = super
      .stopOpenCodeRuntimeAdapterTeam(teamName, runId)
      .then(async () => {
        if (cancelledRestartAtStop?.runId === runId && cancelledRestartAtStop.cancelRequested) {
          await this.clearCancelledOpenCodeAggregateRestartState(
            teamName,
            runId,
            cancelledRestartAtStop
          );
        }
      })
      .finally(() => {
        if (this.openCodeRuntimeAdapterStopInFlightByTeam.get(teamKey)?.promise === promise) {
          this.openCodeRuntimeAdapterStopInFlightByTeam.delete(teamKey);
        }
      });
    this.openCodeRuntimeAdapterStopInFlightByTeam.set(teamKey, { teamName, runId, promise });
    return promise;
  }

  override isTeamAlive(teamName: string): boolean {
    const runId = this.runTracking.getAliveRunId(teamName);
    return isAggregateRuntimeOwnerAlive({
      runId,
      hasPrimaryRuntime: Boolean(
        runId && this.runtimeAdapterRunByTeam.get(teamName)?.runId === runId
      ),
      hasSecondaryRuntime: this.hasSecondaryRuntimeRuns(teamName),
      runtimeProgressState: runId
        ? this.runtimeAdapterProgressByRunId.get(runId)?.state
        : undefined,
      run: runId ? this.runs.get(runId) : undefined,
    });
  }

  override getAliveTeams(): string[] {
    return super.getAliveTeams().filter((teamName) => this.isTeamAlive(teamName));
  }

  protected override async sendOpenCodeMemberMessageToRuntimeSerialized(input: {
    teamName: string;
    laneId: string;
    memberName?: string;
    send: () => Promise<OpenCodeTeamRuntimeMessageResult>;
  }): Promise<OpenCodeTeamRuntimeMessageResult> {
    const hasTrackedRuntimeOwner =
      Boolean(this.runTracking.getTrackedRunId(input.teamName)) ||
      this.runtimeAdapterRunByTeam.has(input.teamName);
    if (
      input.laneId.trim() === 'primary' &&
      hasTrackedRuntimeOwner &&
      !this.runTracking.resolveDeliverableTrackedRuntimeRunId(input.teamName)
    ) {
      return {
        ok: false,
        providerId: 'opencode',
        memberName: input.memberName?.trim() || 'team-lead',
        diagnostics: ['opencode_primary_runtime_not_deliverable'],
      };
    }
    const memberName = input.memberName?.trim().toLowerCase();
    return await super.sendOpenCodeMemberMessageToRuntimeSerialized({
      teamName: input.teamName,
      laneId: memberName ? JSON.stringify([input.laneId.trim(), memberName]) : input.laneId,
      send: input.send,
    });
  }
}
