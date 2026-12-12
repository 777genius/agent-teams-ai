import { randomUUID } from 'crypto';

import { getCancelledAggregateLaunchError } from './OpenCodeAggregatePrimaryRestartPolicy';
import { OpenCodeRetainedPrimaryRestartError } from './OpenCodeRetainedPrimaryRestartError';
import { createInitialMemberSpawnStatusEntry } from './TeamProvisioningMemberSpawnStatusPolicy';
import { isRecoverableOpenCodeRuntimeEvidence } from './TeamProvisioningOpenCodeRuntimeEvidencePolicy';

import type { TeamRuntimeLaunchResult } from '../runtime/TeamRuntimeAdapter';
import type { OpenCodeRetainedSecondaryDelivery } from './OpenCodeRetainedSecondaryOwnership';
import type { ProvisioningRun } from './TeamProvisioningRunModel';
import type { SecondaryRuntimeRunEntry } from './TeamProvisioningSecondaryRuntimeRuns';
import type { OpenCodeAggregatePrimaryRestartLease } from './TeamProvisioningServiceMemberLifecycleFacade';

/** Synchronous handoff after a confirmed primary stop; secondary lanes keep their identities. */
export function advanceOpenCodePrimaryIncarnation(
  run: ProvisioningRun,
  lease: OpenCodeAggregatePrimaryRestartLease,
  ports: {
    runs: Map<string, ProvisioningRun>;
    provisioningRunByTeam: Map<string, string>;
    getRuntimeOwner(teamName: string): unknown;
    getAliveRunId(teamName: string): string | null;
    setAliveRunId(teamName: string, runId: string): void;
  }
): void {
  const previousRunId = run.runId;
  const tracked = ports.provisioningRunByTeam.get(run.teamName);
  const alive = ports.getAliveRunId(run.teamName);
  if (
    lease.cancelRequested ||
    lease.teamName !== run.teamName ||
    (lease.candidateRunId ?? lease.runId) !== previousRunId ||
    run.cancelRequested ||
    run.processKilled ||
    ports.runs.get(previousRunId) !== run ||
    ports.getRuntimeOwner(run.teamName) ||
    (tracked && tracked !== previousRunId) ||
    (alive && alive !== previousRunId)
  ) {
    throw getCancelledAggregateLaunchError(run.teamName);
  }
  delete run.retainedSecondaryDelivery;
  const runId = randomUUID();
  ports.runs.delete(previousRunId);
  run.runId = runId;
  run.detectedSessionId = null;
  for (const member of run.effectiveMembers) {
    run.memberSpawnStatuses.set(member.name, createInitialMemberSpawnStatusEntry());
  }
  run.progress = {
    ...run.progress,
    runId,
    state: 'disconnected',
    retainedSecondaryRuntime: undefined,
  };
  lease.candidateRunId = runId;
  ports.runs.set(runId, run);
  ports.provisioningRunByTeam.set(run.teamName, runId);
  ports.setAliveRunId(run.teamName, runId);
}

/** Preserve the aggregate owner when a failed primary leaves owned secondary lanes. */
export function retainSecondaryAggregateOwnership(
  run: Pick<
    ProvisioningRun,
    'teamName' | 'runId' | 'retainedSecondaryDelivery' | 'processKilled' | 'cancelRequested'
  >,
  lease: OpenCodeAggregatePrimaryRestartLease,
  ports: {
    captureRetainedSecondaryDelivery?(): OpenCodeRetainedSecondaryDelivery | null;
    mayRestore(): boolean;
    getRestartLease(): OpenCodeAggregatePrimaryRestartLease | undefined;
    getTrackedRunId(): string | null;
    getRuntimeOwner(teamName: string): unknown;
    getAliveRunId(teamName: string): string | null;
    setAliveRunId(teamName: string, runId: string): void;
  }
): void {
  const aliveRunId = ports.getAliveRunId(run.teamName);
  const trackedRunId = ports.getTrackedRunId();
  if (
    ports.mayRestore() &&
    !run.processKilled &&
    !run.cancelRequested &&
    lease.teamName === run.teamName &&
    ports.getRestartLease() === lease &&
    !lease.cancelRequested &&
    (lease.candidateRunId ?? lease.runId) === run.runId &&
    (!trackedRunId || trackedRunId === run.runId) &&
    !ports.getRuntimeOwner(run.teamName) &&
    (!aliveRunId || aliveRunId === run.runId)
  ) {
    ports.setAliveRunId(run.teamName, run.runId);
    const fact = ports.captureRetainedSecondaryDelivery?.();
    if (fact?.ownerRunId === run.runId) run.retainedSecondaryDelivery = fact;
  }
}

export function hasRetainablePrimaryLead(
  result: TeamRuntimeLaunchResult | null,
  leadName: string
): boolean {
  if (!result) return false;
  const leadEvidence = Object.entries(result.members).find(
    ([name, evidence]) => (evidence.memberName?.trim() || name.trim()).toLowerCase() === leadName
  )?.[1];
  return Boolean(
    leadEvidence &&
    leadEvidence.launchState !== 'failed_to_start' &&
    leadEvidence.hardFailure !== true &&
    isRecoverableOpenCodeRuntimeEvidence(leadEvidence)
  );
}

export function captureRetainedSecondaryDelivery(
  run: Pick<ProvisioningRun, 'runId' | 'mixedSecondaryLanes'>,
  owners: ReadonlyMap<string, SecondaryRuntimeRunEntry> | undefined,
  stopAllTeamsGeneration: number,
  stopTeamGeneration: number
): OpenCodeRetainedSecondaryDelivery | null {
  const lanes = run.mixedSecondaryLanes.flatMap((lane) => {
    const owner = owners?.get(lane.laneId);
    return owner && owner.runId === lane.runId && owner.memberName === lane.member.name
      ? [{ laneId: owner.laneId, runId: owner.runId, memberName: owner.memberName }]
      : [];
  });
  return lanes.length
    ? { ownerRunId: run.runId, stopAllTeamsGeneration, stopTeamGeneration, lanes }
    : null;
}

function hasCurrentRetainedSecondaryDelivery(
  run: Pick<
    ProvisioningRun,
    'teamName' | 'runId' | 'processKilled' | 'cancelRequested' | 'retainedSecondaryDelivery'
  >,
  lease: OpenCodeAggregatePrimaryRestartLease,
  ports: Parameters<typeof retainSecondaryAggregateOwnership>[2]
): boolean {
  const fact = run.retainedSecondaryDelivery;
  return Boolean(
    fact &&
    ports.mayRestore() &&
    !run.cancelRequested &&
    !run.processKilled &&
    ports.getRestartLease() === lease &&
    !lease.cancelRequested &&
    lease.teamName === run.teamName &&
    (lease.candidateRunId ?? lease.runId) === run.runId &&
    ports.getAliveRunId(run.teamName) === run.runId &&
    (!ports.getTrackedRunId() || ports.getTrackedRunId() === run.runId) &&
    !ports.getRuntimeOwner(run.teamName) &&
    JSON.stringify(ports.captureRetainedSecondaryDelivery?.()) === JSON.stringify(fact)
  );
}

export function createAggregatePrimaryRestartFailure(
  run: Parameters<typeof hasCurrentRetainedSecondaryDelivery>[0],
  lease: OpenCodeAggregatePrimaryRestartLease,
  ports: Parameters<typeof retainSecondaryAggregateOwnership>[2],
  message: string
): Error {
  if (hasCurrentRetainedSecondaryDelivery(run, lease, ports)) {
    return new OpenCodeRetainedPrimaryRestartError(message, {
      teamName: run.teamName,
      memberName: lease.memberName,
      predecessorRunId: lease.runId,
      successorRunId: run.runId,
    });
  }
  return new Error(message);
}

type AggregatePrimaryFailurePorts = Parameters<typeof retainSecondaryAggregateOwnership>[2] & {
  publishFailed(message: string, error: unknown, confirmedRetainedSecondaryRuntime?: true): void;
};

/** Preserve exact secondary ownership and report a failed primary handoff. */
export function publishAggregatePrimaryRestartFailure(
  run: ProvisioningRun,
  lease: OpenCodeAggregatePrimaryRestartLease,
  ports: AggregatePrimaryFailurePorts,
  message: string,
  summary: string
): Error {
  retainSecondaryAggregateOwnership(run, lease, ports);
  const failure = createAggregatePrimaryRestartFailure(run, lease, ports, message);
  ports.publishFailed(summary, failure);
  return failure;
}

/** A failed publication clear cannot allocate a successor or orphan live secondary lanes. */
export async function clearStoppedAggregatePrimaryPublication(
  run: ProvisioningRun,
  lease: OpenCodeAggregatePrimaryRestartLease,
  ports: AggregatePrimaryFailurePorts & {
    clearPublication(runId: string, onCleared: () => void): Promise<void>;
    assertCurrent(): void;
  }
): Promise<void> {
  const clearingRunId = run.runId;
  const assertCurrent = (): void => {
    ports.assertCurrent();
    if (run.runId !== clearingRunId) throw getCancelledAggregateLaunchError(run.teamName);
  };
  try {
    let cleared = false;
    await ports.clearPublication(clearingRunId, () => {
      cleared = true;
    });
    if (!cleared) {
      throw new Error('Original launch state was not cleared');
    }
  } catch (error) {
    assertCurrent();
    retainSecondaryAggregateOwnership(run, lease, ports);
    if (hasCurrentRetainedSecondaryDelivery(run, lease, ports)) {
      ports.publishFailed('OpenCode primary restart blocked by launch-state cleanup', error, true);
    }
    // No handoff occurred: preserve the ordinary error instead of an invalid same-run IPC outcome.
    throw error;
  }
  assertCurrent();
}

/** A restored primary owns a new incarnation even though the requested restart failed. */
export function createAggregatePrimaryRestoredRestartFailure(
  run: Pick<
    ProvisioningRun,
    'teamName' | 'runId' | 'progress' | 'cancelRequested' | 'processKilled'
  >,
  lease: OpenCodeAggregatePrimaryRestartLease,
  ports: Pick<
    Parameters<typeof retainSecondaryAggregateOwnership>[2],
    'getRestartLease' | 'getRuntimeOwner' | 'getAliveRunId' | 'getTrackedRunId'
  > & { isCurrent(): boolean },
  message: string
): Error {
  const owner = ports.getRuntimeOwner(run.teamName);
  if (
    ports.isCurrent() &&
    !run.cancelRequested &&
    !run.processKilled &&
    ports.getRestartLease() === lease &&
    !lease.cancelRequested &&
    lease.teamName === run.teamName &&
    lease.candidateRunId === run.runId &&
    lease.runId !== run.runId &&
    run.progress.runId === run.runId &&
    run.progress.state === 'ready' &&
    ports.getTrackedRunId() === run.runId &&
    ports.getAliveRunId(run.teamName) === run.runId &&
    owner &&
    typeof owner === 'object' &&
    'runId' in owner &&
    owner.runId === run.runId &&
    'providerId' in owner &&
    owner.providerId === 'opencode' &&
    ports.getRuntimeOwner(run.teamName) === owner
  ) {
    return new OpenCodeRetainedPrimaryRestartError(
      message,
      {
        teamName: run.teamName,
        memberName: lease.memberName,
        predecessorRunId: lease.runId,
        successorRunId: run.runId,
      },
      'failed_restored'
    );
  }
  return new Error(message);
}

export function isAggregateRuntimeOwnerAlive(input: {
  runId: string | null;
  hasPrimaryRuntime: boolean;
  hasSecondaryRuntime: boolean;
  runtimeProgressState: ProvisioningRun['progress']['state'] | undefined;
  run: Pick<ProvisioningRun, 'processKilled' | 'cancelRequested' | 'child'> | undefined;
}): boolean {
  if (!input.runId) return false;
  if (
    !input.hasSecondaryRuntime &&
    ['disconnected', 'failed', 'cancelled'].includes(input.runtimeProgressState ?? '')
  )
    return false;
  if (!input.run) return input.hasPrimaryRuntime || input.hasSecondaryRuntime;
  return (
    (input.hasPrimaryRuntime || input.hasSecondaryRuntime || input.run.child != null) &&
    !input.run.processKilled &&
    !input.run.cancelRequested
  );
}
