import { getErrorMessage } from '@shared/utils/errorHandling';

import { clearBootstrapState } from '../TeamBootstrapStateReader';

import type { TeamLaunchStateStore } from '../TeamLaunchStateStore';
import type { ProvisioningRun } from './TeamProvisioningRunModel';
import type { OpenCodeAggregatePrimaryRestartLease } from './TeamProvisioningServiceMemberLifecycleFacade';

interface MemberLifecycleCompletion {
  teamKey: string;
  completion: Promise<void>;
}

export async function waitForAggregateMemberLifecycleOperations(input: {
  teamName: string;
  memberLifecycleCompletions: Iterable<MemberLifecycleCompletion>;
  failedLaneRetries: Iterable<[string, Promise<unknown>]>;
}): Promise<void> {
  const teamKey = input.teamName.trim().toLowerCase();
  const completions = Array.from(input.memberLifecycleCompletions)
    .filter((entry) => entry.teamKey === teamKey)
    .map((entry) => entry.completion);
  const failedLaneRetry = Array.from(input.failedLaneRetries).find(
    ([candidateTeamName]) => candidateTeamName.trim().toLowerCase() === teamKey
  )?.[1];
  if (failedLaneRetry) {
    completions.push(
      failedLaneRetry.then(
        () => undefined,
        () => undefined
      )
    );
  }
  await Promise.all(completions);
}

export function beginAggregatePrimaryRestart(input: {
  teamName: string;
  memberName: string;
  runId: string;
  restarts: Map<string, OpenCodeAggregatePrimaryRestartLease>;
  memberLifecycleCompletions: Map<string, MemberLifecycleCompletion>;
}): { lease: OpenCodeAggregatePrimaryRestartLease; release: () => void } {
  const teamKey = input.teamName.trim().toLowerCase();
  const activeRestart = input.restarts.get(teamKey);
  if (activeRestart) {
    throw new Error(
      `OpenCode aggregate primary restart for teammate "${activeRestart.memberName}" is already in progress for team "${input.teamName}"`
    );
  }

  const memberKey = `${teamKey}\0${input.memberName.trim().toLowerCase()}`;
  const precedingLifecycleOperations = Array.from(input.memberLifecycleCompletions.entries())
    .filter(([operationKey, entry]) => entry.teamKey === teamKey && operationKey !== memberKey)
    .map(([, entry]) => entry.completion);
  let resolveCompletion!: () => void;
  const completion = new Promise<void>((resolve) => {
    resolveCompletion = resolve;
  });
  const lease: OpenCodeAggregatePrimaryRestartLease = {
    teamName: input.teamName,
    runId: input.runId,
    memberName: input.memberName,
    completion,
    precedingLifecycleOperations,
    cancelRequested: false,
  };
  input.restarts.set(teamKey, lease);
  return {
    lease,
    release: () => {
      resolveCompletion();
      if (input.restarts.get(teamKey) === lease) input.restarts.delete(teamKey);
    },
  };
}

export async function waitForAggregatePrimaryRestart(input: {
  teamName: string;
  currentMemberName?: string;
  restarts: Map<string, OpenCodeAggregatePrimaryRestartLease>;
}): Promise<string | null> {
  const restart = input.restarts.get(input.teamName.trim().toLowerCase());
  if (!restart) return null;
  if (restart.memberName.trim().toLowerCase() === input.currentMemberName?.trim().toLowerCase()) {
    return restart.runId;
  }
  await restart.completion;
  return restart.runId;
}

export function assertSecondaryRetryOwned(
  run:
    | {
        processKilled: boolean;
        cancelRequested: boolean;
        mixedSecondaryLanes: readonly { member: { name: string } }[];
      }
    | null
    | undefined,
  memberName: string
): void {
  const tracked =
    run &&
    !run.processKilled &&
    !run.cancelRequested &&
    run.mixedSecondaryLanes.some(
      (lane) => lane.member.name.trim().toLowerCase() === memberName.trim().toLowerCase()
    );
  if (!tracked) {
    throw new Error(
      `Secondary lane for teammate "${memberName}" is no longer tracked; refusing aggregate primary restart`
    );
  }
}

export function resolveAggregatePrimaryRestartCandidate(input: {
  runtimeRun?: { runId: string; providerId: string };
  run: ProvisioningRun | null;
  memberName: string;
  expectedSecondary?: boolean;
}): { runId: string; run: ProvisioningRun | null } | null {
  if (input.expectedSecondary) {
    assertSecondaryRetryOwned(input.run, input.memberName);
    return null;
  }
  if (input.runtimeRun?.providerId !== 'opencode') return null;
  if (!input.run || input.run.processKilled || input.run.cancelRequested) {
    return { runId: input.runtimeRun.runId, run: null };
  }
  const memberName = input.memberName.trim().toLowerCase();
  const hasSecondaryLane = input.run.mixedSecondaryLanes.some(
    (lane) => lane.member.name.trim().toLowerCase() === memberName
  );
  return hasSecondaryLane ? null : { runId: input.run.runId, run: input.run };
}

export function assertAggregatePrimaryStopConfirmed(result: {
  stopped: boolean;
  diagnostics: string[];
  warnings: string[];
}): void {
  if (result.stopped) return;
  const detail = [...result.diagnostics, ...result.warnings]
    .map((entry) => entry.trim())
    .filter(Boolean)
    .join('; ');
  throw new Error(
    detail
      ? `OpenCode primary lane did not confirm stop: ${detail}`
      : 'OpenCode primary lane did not confirm stop'
  );
}

export function getCancelledAggregateRestartError(teamName: string, memberName: string): Error {
  return new Error(
    `OpenCode aggregate primary restart for teammate "${memberName}" was cancelled because team "${teamName}" is no longer running`
  );
}

export function getCancelledAggregateLaunchError(teamName: string): Error {
  return new Error(
    `OpenCode aggregate primary launch for team "${teamName}" was cancelled because the owning run is no longer active`
  );
}

export async function clearCancelledAggregateRestartState(input: {
  runId: string;
  restartLease?: OpenCodeAggregatePrimaryRestartLease;
  clearLaunchState(runId: string): Promise<void>;
  clearPrimaryLane(runId: string): Promise<void>;
  onLaunchClearError(runId: string, error: unknown): void;
}): Promise<void> {
  const { runId, restartLease } = input;
  const ownedRunIds =
    restartLease?.runId === runId && restartLease.cancelRequested && restartLease.candidateRunId
      ? [runId, restartLease.candidateRunId]
      : [runId];
  for (const ownedRunId of ownedRunIds) {
    await input.clearLaunchState(ownedRunId).catch((error: unknown) => {
      input.onLaunchClearError(ownedRunId, error);
    });
    await input.clearPrimaryLane(ownedRunId).catch((error: unknown) => {
      input.onLaunchClearError(ownedRunId, error);
    });
  }
}

export async function clearPersistedAggregateLaunchStateIfOwned(input: {
  teamName: string;
  expectedRunId: string;
  confirmedCancelledRestart?: OpenCodeAggregatePrimaryRestartLease;
  retiredPredecessor?: { publicationRunId: string | undefined; isCurrent(): boolean };
  getTrackedRunId(teamName: string): string | null | undefined;
  lastWrittenRunIds: Map<string, string>;
  restarts: Map<string, OpenCodeAggregatePrimaryRestartLease>;
  launchStateStore: Pick<TeamLaunchStateStore, 'read' | 'readResult' | 'clear'>;
  withLaunchStateLock(operation: () => Promise<void>): Promise<void>;
  invalidateRuntimeSnapshotCaches(teamName: string): void;
}): Promise<void> {
  await input.withLaunchStateLock(async () => {
    // Both replacement attempts have settled after the original primary Stop.
    // The active restart can retire its captured predecessor, never a successor publication.
    const retired = input.retiredPredecessor;
    const lease = input.confirmedCancelledRestart;
    if (retired && lease) {
      const predecessorRunId = lease.runId;
      const isAuthorized = (): boolean => {
        const tracked = input.getTrackedRunId(input.teamName);
        return (
          retired.isCurrent() &&
          lease.teamName === input.teamName &&
          input.restarts.get(input.teamName.trim().toLowerCase()) === lease &&
          !lease.cancelRequested &&
          lease.candidateRunId === input.expectedRunId &&
          predecessorRunId !== input.expectedRunId &&
          predecessorRunId !== '' &&
          retired.publicationRunId === predecessorRunId &&
          (!tracked || tracked === input.expectedRunId) &&
          input.lastWrittenRunIds.get(input.teamName) === predecessorRunId
        );
      };
      if (isAuthorized()) {
        await input.launchStateStore.clear(input.teamName, isAuthorized, predecessorRunId);
        const observed = await input.launchStateStore.readResult(input.teamName);
        if (observed.status === 'absent' && isAuthorized()) {
          input.lastWrittenRunIds.delete(input.teamName);
          input.invalidateRuntimeSnapshotCaches(input.teamName);
        }
        return;
      }
    }
    const trackedRunId = input.getTrackedRunId(input.teamName);
    if (trackedRunId && trackedRunId !== input.expectedRunId) return;
    const lastWrittenRunId = input.lastWrittenRunIds.get(input.teamName);
    if (lastWrittenRunId && lastWrittenRunId !== input.expectedRunId) return;
    const cancelledRestart = input.restarts.get(input.teamName.trim().toLowerCase());
    const ownedByCancelledRestart =
      (cancelledRestart?.runId === input.expectedRunId && cancelledRestart.cancelRequested) ||
      (input.confirmedCancelledRestart?.runId === input.expectedRunId &&
        input.confirmedCancelledRestart.cancelRequested);
    const snapshot = await input.launchStateStore.read(input.teamName).catch(() => null);
    const persistedPrimaryRunIds = new Set(
      Object.values(snapshot?.members ?? {})
        .filter((member) => member.laneId === 'primary' || member.laneKind === 'primary')
        .map((member) => member.runtimeRunId?.trim())
        .filter((runId): runId is string => Boolean(runId))
    );
    if (
      lastWrittenRunId !== input.expectedRunId &&
      !ownedByCancelledRestart &&
      (persistedPrimaryRunIds.size !== 1 || !persistedPrimaryRunIds.has(input.expectedRunId))
    ) {
      return;
    }
    await input.launchStateStore.clear(input.teamName);
    input.lastWrittenRunIds.delete(input.teamName);
    await clearBootstrapState(input.teamName);
    input.invalidateRuntimeSnapshotCaches(input.teamName);
  });
}

/** Finish a committed successor without losing its call-correlated failure authority. */
export async function finalizeAggregatePrimaryRestart(ports: {
  launchSecondary(): Promise<void>;
  persistFinalSnapshot(): Promise<unknown>;
  assertCurrent(): Promise<void>;
  isOwnerCurrent(): boolean;
  publishReady(): void;
  publishFailure(message: string): void;
  createFailure(message: string): Error;
}): Promise<void> {
  const failureMessage = (error: unknown): string =>
    getErrorMessage(error) || 'OpenCode member restart finalization failed';
  try {
    let message: string | undefined;
    try {
      await ports.launchSecondary();
    } catch (error) {
      message = failureMessage(error);
    }
    await ports.assertCurrent();
    if (!ports.isOwnerCurrent())
      throw new Error('OpenCode primary owner changed during restart finalization');
    try {
      await ports.persistFinalSnapshot();
    } catch (error) {
      message =
        message === undefined
          ? failureMessage(error)
          : `${message}. Final snapshot persistence failed: ${failureMessage(error)}`;
    }
    await ports.assertCurrent();
    if (message !== undefined) throw new Error(message);
    if (!ports.isOwnerCurrent())
      throw new Error('OpenCode primary owner changed during restart finalization');
    ports.publishReady();
    await ports.assertCurrent();
    if (!ports.isOwnerCurrent())
      throw new Error('OpenCode primary owner changed during restart finalization');
  } catch (error) {
    await ports.assertCurrent();
    let message = failureMessage(error);
    if (!ports.isOwnerCurrent()) throw new Error(message);
    try {
      ports.publishFailure(message);
    } catch (publicationError) {
      message += `. Failure progress publication failed: ${getErrorMessage(publicationError)}`;
    }
    // Notifications can synchronously replace an owner with the same run ID.
    if (!ports.isOwnerCurrent()) throw new Error(message);
    throw ports.createFailure(message);
  }
}
