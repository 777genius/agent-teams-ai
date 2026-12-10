import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';

import { withFileLock } from '@main/services/team/fileLock';
import { atomicWriteAsync } from '@main/utils/atomicWrite';

import {
  captureHostBinding,
  captureHostRetryAttemptId,
  recordHostCaptureMetadata,
} from './HostGatewayCaptureMetadata';

import type { HostTeamOperation } from '@features/agent-backend/main';
import type { TokenUsageRunDto } from '@features/token-usage/contracts';
import type { TeamProviderId } from '@shared/types';

export interface GatewayLaunchSnapshot {
  id: string;
  teamName: string;
  memberName: string;
  providerId: TeamProviderId;
  gatewayUsageRef?: string;
  fundingSource?: 'gettok' | 'other';
  startedAt: string;
  endedAt?: string;
  runs: TokenUsageRunDto[];
  host?: GatewayHostCorrelation;
  hostBindings?: GatewayHostRunBinding[];
  hostDispatched?: true;
  /** Unique local identity for the currently authorized Host dispatch attempt. */
  hostDispatchId?: string;
  /** Current retry attempt; host.original still owns the initial funding command. */
  hostRetryAttemptId?: string;
  /** A proven no-allocation result retains the original expected source for retry. */
  hostNoAllocation?: true;
  hostHandleId?: string;
  hostCapturedBinding?: GatewayHostRunBinding;
  /** Exact captured generation was independently proven closed/released before its run was observed. */
  hostCapturedStopped?: true;
}

/** Existing Host receipt identity; never a new command or a credential carrier. */
export interface GatewayHostCorrelation {
  ownerResourceRef: string;
  contextId: string;
  operation: 'creation-probe' | 'member-probe' | 'launch';
  commandId: string;
  selectionFingerprint: string;
  /** Original validated product intent, for an existing Host read after a lost acknowledgement. */
  original?: HostTeamOperation;
  memberId?: string;
  expectedBinding?: GatewayHostRunBinding;
}

export interface GatewayHostRunBinding {
  backendId: string;
  teamId: string;
  runId: string;
  memberId: string;
  generation: string;
}

export interface GatewayHostRun {
  binding: GatewayHostRunBinding;
  startedAt: string;
  /** False is unknown until the original Host confirms termination. */
  running: boolean;
}

export type GatewayHostLaunchInput = Pick<
  GatewayLaunchSnapshot,
  'teamName' | 'memberName' | 'providerId' | 'fundingSource' | 'gatewayUsageRef'
> & { host: GatewayHostCorrelation };

export function hostGatewayRunId(binding: GatewayHostRunBinding): string {
  return `gateway-host:${createHash('sha256')
    .update(
      JSON.stringify([
        binding.backendId,
        binding.teamId,
        binding.runId,
        binding.memberId,
        binding.generation,
      ])
    )
    .digest('hex')}`;
}

/** App-owned launch intent and native-session associations outlive team discovery files. */
export class GatewayRunMetadataStore {
  private chain: Promise<unknown> = Promise.resolve();

  constructor(private readonly filePath: string) {}

  snapshotLaunch(
    input: Omit<
      GatewayLaunchSnapshot,
      | 'id'
      | 'startedAt'
      | 'runs'
      | 'host'
      | 'hostBindings'
      | 'hostDispatched'
      | 'hostHandleId'
      | 'hostCapturedBinding'
    >
  ): Promise<string> {
    return this.update(async (snapshots) => {
      const id = randomUUID();
      snapshots.push({ ...input, id, startedAt: new Date().toISOString(), runs: [] });
      return id;
    });
  }

  /** The existing creation capture fixes a binding before any native allocation. */
  recordHostCapture(id: string, binding: GatewayHostRunBinding, handleId: string): Promise<void> {
    const captured = captureHostBinding(binding);
    if (!handleId || Object.values(captured).some((value) => typeof value !== 'string' || !value))
      return Promise.reject(new Error('Invalid Host capture identity.'));
    return this.update(async (snapshots) => {
      recordHostCaptureMetadata(snapshots, id, captured, handleId);
    });
  }

  /** Durable before probe/launch dispatch. Replaying an original command preserves its source. */
  snapshotHostLaunch(input: GatewayHostLaunchInput): Promise<string> {
    const captured: GatewayHostLaunchInput = {
      teamName: input.teamName,
      memberName: input.memberName,
      providerId: input.providerId,
      gatewayUsageRef: input.gatewayUsageRef,
      ...(input.fundingSource === undefined ? {} : { fundingSource: input.fundingSource }),
      host: {
        ownerResourceRef: input.host.ownerResourceRef,
        contextId: input.host.contextId,
        operation: input.host.operation,
        commandId: input.host.commandId,
        selectionFingerprint: input.host.selectionFingerprint,
        ...(input.host.original
          ? {
              original: {
                ownerResourceRef: input.host.original.ownerResourceRef,
                contextId: input.host.original.contextId,
                commandId: input.host.original.commandId,
                method: input.host.original.method,
                payload: structuredClone(input.host.original.payload),
                ...(input.host.original.handle
                  ? { handle: { handleId: input.host.original.handle.handleId } }
                  : {}),
              },
            }
          : {}),
        ...(input.host.memberId ? { memberId: input.host.memberId } : {}),
        ...(input.host.expectedBinding
          ? { expectedBinding: captureHostBinding(input.host.expectedBinding) }
          : {}),
      },
    };
    if (
      (captured.gatewayUsageRef !== undefined && !captured.gatewayUsageRef) ||
      !captured.host.selectionFingerprint ||
      [captured.host.ownerResourceRef, captured.host.contextId, captured.host.commandId].some(
        (value) => typeof value !== 'string' || !value
      ) ||
      (captured.host.original &&
        (captured.host.original.ownerResourceRef !== captured.host.ownerResourceRef ||
          captured.host.original.contextId !== captured.host.contextId ||
          captured.host.original.commandId !== captured.host.commandId))
    )
      return Promise.reject(new Error('Invalid Host gateway launch identity.'));
    return this.update(async (snapshots) => {
      const prior = snapshots.find(
        (snapshot) =>
          snapshot.host?.ownerResourceRef === captured.host.ownerResourceRef &&
          snapshot.host.contextId === captured.host.contextId &&
          snapshot.host.operation === captured.host.operation &&
          snapshot.host.commandId === captured.host.commandId &&
          snapshot.memberName === captured.memberName
      );
      if (prior) {
        const original: GatewayHostLaunchInput = {
          teamName: prior.teamName,
          memberName: prior.memberName,
          providerId: prior.providerId,
          gatewayUsageRef: prior.gatewayUsageRef,
          ...(prior.fundingSource === undefined ? {} : { fundingSource: prior.fundingSource }),
          host: prior.host!,
        };
        const expected = { ...captured };
        if (expected.fundingSource === undefined) delete expected.fundingSource;
        if (!isDeepStrictEqual(original, expected))
          throw new Error('The original Host command has a different gateway source.');
        // A proven no-allocation result is retryable. Clear only that exact
        // terminal marker and issue a new dispatch identity at the next dispatch.
        if (prior.hostNoAllocation && !prior.runs.length) {
          delete prior.endedAt;
          delete prior.hostNoAllocation;
          delete prior.hostDispatchId;
        } else if (!prior.hostDispatched && !prior.runs.length) {
          delete prior.endedAt;
        }
        return prior.id;
      }
      const id = randomUUID();
      snapshots.push({ ...captured, id, startedAt: new Date().toISOString(), runs: [] });
      return id;
    });
  }

  /** The artifact and original source are durable before the existing Host dispatch. */
  markHostDispatched(
    ids: readonly string[],
    dispatchId?: string,
    retryAttemptId?: string
  ): Promise<{ id: string; dispatchId: string }[]> {
    if (retryAttemptId !== undefined) captureHostRetryAttemptId(retryAttemptId);
    return this.update(async (snapshots) => {
      const receipts: { id: string; dispatchId: string }[] = [];
      for (const id of ids) {
        const snapshot = snapshots.find((entry) => entry.id === id);
        if (!snapshot?.host) throw new Error('The original Host gateway launch was not found.');
        if (snapshot.endedAt) throw new Error('The original Host preparation has ended.');
        if (!snapshot.hostDispatched) {
          if (snapshot.runs.length) throw new Error('Host runtime was associated before dispatch.');
          snapshot.hostDispatched = true;
        }
        if (
          retryAttemptId !== undefined &&
          !snapshot.runs.length &&
          snapshot.hostRetryAttemptId !== retryAttemptId
        ) {
          snapshot.hostRetryAttemptId = retryAttemptId;
          snapshot.hostDispatchId = dispatchId ?? randomUUID();
        }
        // Replays keep the same identity; a validated no-allocation retry has
        // cleared it and receives a fresh one before dispatch.
        snapshot.hostDispatchId ??= dispatchId ?? randomUUID();
        receipts.push({ id, dispatchId: snapshot.hostDispatchId });
      }
      return receipts;
    });
  }

  /** Shared exclusion for one original command; recovery never takes over a live preparer. */
  withHostPreparation<T>(
    key: string,
    action: () => Promise<T>,
    acquireTimeoutMs?: number
  ): Promise<T> {
    const lockKey = createHash('sha256').update(key).digest('hex');
    return withFileLock(`${this.filePath}.host-preparation-${lockKey}`, action, {
      preventLiveOwnerTakeover: true,
      ...(acquireTimeoutMs === undefined ? {} : { acquireTimeoutMs }),
    });
  }

  async recoverHostOperation(
    key: string,
    host: GatewayHostCorrelation,
    observe?: (rows: (GatewayLaunchSnapshot & { host: GatewayHostCorrelation })[]) => Promise<void>
  ) {
    return this.withHostPreparation(
      key,
      async () => {
        const rows = await this.readHostOperation(
          host.ownerResourceRef,
          host.contextId,
          host.operation,
          host.commandId
        );
        if (rows.some((row) => row.host.original))
          for (const row of rows)
            if (!row.hostDispatched) await this.abortUnspawnedLaunch(row.id, 'undispatched-only');
        await observe?.(rows);
        return rows;
      },
      0
    );
  }

  /** Associate only exact Host Runtime bindings returned for the original command. */
  recordHostRuns(id: string, runs: readonly GatewayHostRun[], handleId?: string): Promise<void> {
    const captured = structuredClone(runs);
    return this.update(async (snapshots) => {
      const snapshot = snapshots.find((entry) => entry.id === id);
      if (!snapshot?.host) throw new Error('The original Host gateway launch was not found.');
      if (handleId) {
        if (snapshot.hostHandleId && snapshot.hostHandleId !== handleId)
          throw new Error('The original Host runtime handle changed.');
        snapshot.hostHandleId = handleId;
      }
      for (const item of captured) {
        const binding = captureHostBinding(item.binding);
        if (
          Object.values(binding).some((value) => typeof value !== 'string' || !value) ||
          !Number.isFinite(Date.parse(item.startedAt))
        )
          throw new Error('Invalid Host gateway runtime identity.');
        const appRunId = hostGatewayRunId(binding);
        if (
          snapshots.some(
            (entry) => entry.id !== id && entry.runs.some((run) => run.appRunId === appRunId)
          )
        )
          throw new Error('This Host runtime already belongs to its original gateway launch.');
        const exactSettledCapture = Boolean(
          snapshot.endedAt &&
          snapshot.hostCapturedStopped &&
          snapshot.hostDispatched &&
          snapshot.hostCapturedBinding &&
          hostGatewayRunId(snapshot.hostCapturedBinding) === appRunId
        );
        const known = snapshot.runs.find((run) => run.appRunId === appRunId);
        if (known) {
          if (known.startedAt !== item.startedAt)
            throw new Error('The original Host runtime start changed.');
          // Exact replay is not a new runtime, and cannot rewrite a confirmed stop.
          if (known.terminationConfirmed) continue;
          if (snapshot.endedAt)
            throw new Error('A completed Host gateway launch has an unconfirmed runtime.');
          known.status = item.running ? 'running' : 'unknown';
          continue;
        }
        if (snapshot.endedAt && !exactSettledCapture)
          throw new Error('A completed Host gateway launch cannot acquire another runtime.');
        if (
          snapshot.hostCapturedBinding &&
          hostGatewayRunId(snapshot.hostCapturedBinding) !== appRunId
        )
          throw new Error('The original Host captured generation changed.');
        if (exactSettledCapture && Date.parse(item.startedAt) > Date.parse(snapshot.endedAt!))
          throw new Error('The captured Host runtime started after its confirmed stop.');
        snapshot.hostBindings ??= [];
        if (
          snapshot.hostBindings.some(
            (original) =>
              original.backendId !== binding.backendId ||
              original.teamId !== binding.teamId ||
              original.memberId !== binding.memberId
          )
        )
          throw new Error('The original Host runtime owner changed.');
        snapshot.hostBindings.push(binding);
        snapshot.runs.push({
          appRunId,
          teamName: snapshot.teamName,
          agentName: snapshot.memberName,
          agentId: binding.memberId,
          providerId: snapshot.providerId,
          runtimeKind: snapshot.providerId,
          gatewayUsageRef: snapshot.gatewayUsageRef,
          fundingSource: snapshot.fundingSource,
          commandId: snapshot.host.commandId,
          startedAt: item.startedAt,
          ...(exactSettledCapture
            ? {
                endedAt: snapshot.endedAt,
                terminationConfirmed: true,
                status: 'completed' as const,
              }
            : { status: item.running ? ('running' as const) : ('unknown' as const) }),
          source: 'team_launch_state',
          sources: [
            {
              id: `${appRunId}:binding`,
              appRunId,
              sourceType: 'runtime_trace',
              discoveredAt: new Date().toISOString(),
            },
          ],
        });
      }
    });
  }

  /** A stop proves only its original generation, never another participant or a later restart. */
  confirmHostRunsStopped(id: string, bindings: readonly GatewayHostRunBinding[]): Promise<void> {
    const selected = new Set(bindings.map(hostGatewayRunId));
    return this.update(async (snapshots) => {
      const snapshot = snapshots.find((entry) => entry.id === id);
      if (!snapshot?.host || snapshot.endedAt) return;
      const endedAt = new Date().toISOString();
      for (const run of snapshot.runs) {
        if (!selected.has(run.appRunId) || run.terminationConfirmed) continue;
        run.endedAt = endedAt;
        run.status = 'completed';
        run.terminationConfirmed = true;
      }
      // An original capture may have closed before its native run was observed.
      // Keep the captured identity and source history, without inventing a run.
      const capturedStopped =
        snapshot.hostDispatched &&
        snapshot.hostCapturedBinding &&
        selected.has(hostGatewayRunId(snapshot.hostCapturedBinding));
      if (
        (snapshot.hostCapturedBinding ? capturedStopped : snapshot.runs.length > 0) &&
        snapshot.runs.every((run) => run.terminationConfirmed)
      ) {
        snapshot.endedAt = endedAt;
        if (capturedStopped) snapshot.hostCapturedStopped = true;
      }
    });
  }

  async readPendingHostLaunches(): Promise<
    (GatewayLaunchSnapshot & { host: GatewayHostCorrelation })[]
  > {
    await this.chain;
    return (await this.read()).filter(
      (snapshot): snapshot is GatewayLaunchSnapshot & { host: GatewayHostCorrelation } =>
        Boolean(snapshot.host) &&
        (!snapshot.endedAt ||
          (snapshot.hostCapturedStopped === true &&
            snapshot.hostDispatched === true &&
            Boolean(snapshot.hostCapturedBinding)))
    );
  }

  async readHostOperation(
    ownerResourceRef: string,
    contextId: string,
    operation: GatewayHostCorrelation['operation'],
    commandId: string
  ): Promise<(GatewayLaunchSnapshot & { host: GatewayHostCorrelation })[]> {
    await this.chain;
    return (await this.read()).filter(
      (snapshot): snapshot is GatewayLaunchSnapshot & { host: GatewayHostCorrelation } =>
        snapshot.host?.ownerResourceRef === ownerResourceRef &&
        snapshot.host.contextId === contextId &&
        snapshot.host.operation === operation &&
        snapshot.host.commandId === commandId
    );
  }

  /** Existing generations keep their original source even under another open/retry command. */
  async readHostBindingOwners(
    ownerResourceRef: string,
    contextId: string,
    bindings: readonly GatewayHostRunBinding[]
  ): Promise<(GatewayLaunchSnapshot & { host: GatewayHostCorrelation })[]> {
    await this.chain;
    const selected = new Set(bindings.map(hostGatewayRunId));
    const snapshots = await this.read();
    return snapshots.filter(
      (snapshot): snapshot is GatewayLaunchSnapshot & { host: GatewayHostCorrelation } => {
        const host = snapshot.host;
        if (host?.ownerResourceRef !== ownerResourceRef || host.contextId !== contextId)
          return false;
        const candidates = [...(snapshot.hostBindings ?? [])];
        if (
          snapshot.hostDispatched &&
          snapshot.hostCapturedBinding &&
          (!snapshot.endedAt || snapshot.hostCapturedStopped || snapshot.hostNoAllocation)
        )
          candidates.push(snapshot.hostCapturedBinding);
        if ((!snapshot.endedAt || snapshot.hostNoAllocation) && snapshot.hostDispatched) {
          const original =
            host.original ??
            snapshots.find(
              (row) =>
                row.host?.ownerResourceRef === ownerResourceRef &&
                row.host.contextId === contextId &&
                row.host.commandId === host.commandId &&
                row.host.operation === host.operation &&
                row.host.original
            )?.host?.original;
          if (
            host.expectedBinding &&
            ['team.launch.start', 'team.launch.retry', 'runtime.open'].includes(
              original?.method ?? ''
            )
          )
            candidates.push(host.expectedBinding);
        }
        return candidates.some((binding) => selected.has(hostGatewayRunId(binding)));
      }
    );
  }

  abortUnspawnedLaunch(
    id: string,
    outcome?: 'not-dispatched' | 'undispatched-only' | 'no-allocation' | 'uncontinued',
    expectedDispatchId?: string,
    expectedCapture?: { binding: GatewayHostRunBinding; handleId?: string } | null
  ): Promise<void> {
    return this.update(async (snapshots) => {
      const snapshot = snapshots.find((entry) => entry.id === id);
      if (snapshot?.runs.length !== 0) return;
      if (outcome === 'undispatched-only' && snapshot.hostDispatched) return;
      if (
        (outcome === 'no-allocation' ||
          outcome === 'not-dispatched' ||
          outcome === 'uncontinued') &&
        (!snapshot.hostDispatched ||
          !expectedDispatchId ||
          snapshot.hostDispatchId !== expectedDispatchId)
      )
        return;
      if (
        outcome === 'uncontinued' &&
        (expectedCapture === undefined ||
          snapshot.hostBindings?.length ||
          (expectedCapture === null
            ? Boolean(snapshot.hostCapturedBinding)
            : snapshot.hostHandleId !== expectedCapture.handleId ||
              !isDeepStrictEqual(snapshot.hostCapturedBinding, expectedCapture.binding)))
      )
        return;
      if (outcome === 'not-dispatched') {
        if (!snapshot.hostDispatched) return;
        delete snapshot.hostDispatched;
        delete snapshot.hostDispatchId;
      }
      if (outcome === 'no-allocation') snapshot.hostNoAllocation = true;
      snapshot.endedAt ??= new Date().toISOString();
    });
  }

  confirmLaunchStopped(id: string): Promise<void> {
    return this.update(async (snapshots) => {
      const snapshot = snapshots.find((entry) => entry.id === id);
      if (!snapshot || snapshot.endedAt) return;
      snapshot.endedAt = new Date().toISOString();
      for (const run of snapshot.runs) {
        if (run.terminationConfirmed && run.endedAt) continue;
        run.endedAt = snapshot.endedAt;
        run.status = 'completed';
        run.terminationConfirmed = true;
      }
    });
  }

  confirmNativeTeamStopped(teamName: string): Promise<void> {
    return this.update(async (snapshots) => {
      const endedAt = new Date().toISOString();
      for (const snapshot of snapshots) {
        if (
          snapshot.teamName !== teamName ||
          snapshot.host ||
          snapshot.providerId === 'opencode' ||
          snapshot.endedAt
        )
          continue;
        snapshot.endedAt = endedAt;
        for (const run of snapshot.runs) {
          if (run.terminationConfirmed && run.endedAt) continue;
          run.endedAt = endedAt;
          run.status = 'completed';
          run.terminationConfirmed = true;
        }
      }
    });
  }

  reconcileRuns(runs: readonly TokenUsageRunDto[]): Promise<TokenUsageRunDto[]> {
    return this.update(async (snapshots) => {
      const result = runs.map((run) => {
        const associated = snapshots.find((snapshot) =>
          snapshot.runs.some((known) => sessionIdentity(known) === sessionIdentity(run))
        );
        // A lookup uses launch-time facts only. A later binding cannot rewrite a native session.
        const snapshot =
          associated ??
          [...snapshots]
            .reverse()
            .find(
              (candidate) =>
                candidate.teamName === run.teamName &&
                candidate.memberName === run.agentName &&
                !candidate.host &&
                candidate.providerId === run.providerId &&
                candidate.providerId !== 'opencode' &&
                candidate.startedAt <= run.startedAt
            );
        if (
          (!snapshot?.gatewayUsageRef && !snapshot?.host) ||
          (snapshot.endedAt && snapshot.endedAt < run.startedAt && !associated)
        )
          return run;
        const known = snapshot.runs.find((item) => sessionIdentity(item) === sessionIdentity(run));
        const confirmed = known?.terminationConfirmed
          ? { ...run, terminationConfirmed: true, endedAt: known.endedAt, status: known.status }
          : snapshot.endedAt
            ? {
                ...run,
                terminationConfirmed: true,
                endedAt: snapshot.endedAt,
                status: 'completed' as const,
              }
            : run;
        const marked = {
          ...confirmed,
          agentId: run.agentId ?? known?.agentId ?? `${snapshot.teamName}:${snapshot.memberName}`,
          gatewayUsageRef: snapshot.gatewayUsageRef,
          fundingSource: snapshot.fundingSource,
          ...(confirmed.terminationConfirmed
            ? {}
            : {
                endedAt: undefined,
                status: run.status === 'running' ? ('running' as const) : ('unknown' as const),
              }),
        };
        const index = snapshot.runs.findIndex(
          (known) => sessionIdentity(known) === sessionIdentity(run)
        );
        if (index < 0) snapshot.runs.push(marked);
        else snapshot.runs[index] = marked;
        return marked;
      });
      const discovered = new Set(result.map(sessionIdentity));
      for (const snapshot of snapshots) {
        if (!snapshot.gatewayUsageRef && !snapshot.host) continue;
        if (snapshot.gatewayUsageRef && snapshot.runs.length === 0) {
          result.push({
            appRunId: `gateway-launch:${snapshot.id}`,
            teamName: snapshot.teamName,
            agentName: snapshot.memberName,
            agentId: `${snapshot.teamName}:${snapshot.memberName}`,
            providerId: snapshot.providerId,
            runtimeKind: snapshot.providerId,
            gatewayUsageRef: snapshot.gatewayUsageRef,
            fundingSource: snapshot.fundingSource,
            startedAt: snapshot.startedAt,
            endedAt: snapshot.endedAt,
            terminationConfirmed: snapshot.endedAt ? true : undefined,
            status: snapshot.endedAt ? 'completed' : 'unknown',
            source: 'team_launch_state',
            sources: [],
          });
        }
        for (const run of snapshot.runs) {
          if (!discovered.has(sessionIdentity(run))) result.push(run);
        }
      }
      return result;
    });
  }

  async hasSourceHistory(gatewayUsageRef: string): Promise<boolean> {
    await this.chain;
    return (await this.read()).some((snapshot) => snapshot.gatewayUsageRef === gatewayUsageRef);
  }

  async hasUnfinishedRuns(gatewayUsageRef: string): Promise<boolean> {
    await this.chain;
    return hasUnfinished(await this.read(), gatewayUsageRef);
  }

  /** Excludes new launch snapshots while a stopped source's artifact is being retired. */
  runWhenStopped(gatewayUsageRef: string, action: () => Promise<void>): Promise<void> {
    return this.update(async (snapshots) => {
      if (!hasUnfinished(snapshots, gatewayUsageRef)) await action();
    });
  }

  recordOpenCodeSessions(
    teamName: string,
    members: readonly { memberName: string; sessionId?: string; runtimeAlive: boolean }[],
    launchSnapshotIds: readonly string[]
  ): Promise<void> {
    if (launchSnapshotIds.length === 0) return Promise.resolve();
    const allowed = new Set(launchSnapshotIds);
    return this.update(async (snapshots) => {
      for (const member of members) {
        if (!member.sessionId) continue;
        const snapshot = [...snapshots]
          .reverse()
          .find(
            (entry) =>
              allowed.has(entry.id) &&
              entry.teamName === teamName &&
              entry.memberName === member.memberName &&
              entry.providerId === 'opencode'
          );
        if (
          !snapshot?.gatewayUsageRef ||
          snapshot.runs.some((run) =>
            run.sources.some((source) => source.nativeSessionId === member.sessionId)
          )
        )
          continue;
        const appRunId = `team:${teamName}:member:${member.memberName}:opencode:${member.sessionId}`;
        snapshot.runs.push({
          appRunId,
          teamName,
          agentName: member.memberName,
          agentId: `${teamName}:${member.memberName}`,
          providerId: 'opencode',
          runtimeKind: 'opencode',
          gatewayUsageRef: snapshot.gatewayUsageRef,
          fundingSource: snapshot.fundingSource,
          startedAt: snapshot.startedAt,
          status: member.runtimeAlive ? 'running' : 'unknown',
          source: 'team_launch_state',
          sources: [
            {
              id: `${appRunId}:session`,
              appRunId,
              sourceType: 'runtime_trace',
              nativeSessionId: member.sessionId,
              discoveredAt: new Date().toISOString(),
            },
          ],
        });
      }
    });
  }

  confirmOpenCodeStopped(
    teamName: string,
    members: readonly { memberName: string; sessionId?: string; stopped: boolean }[]
  ): Promise<void> {
    return this.update(async (snapshots) => {
      const endedAt = new Date().toISOString();
      for (const snapshot of snapshots) {
        if (snapshot.host || snapshot.teamName !== teamName || snapshot.providerId !== 'opencode')
          continue;
        for (const member of members) {
          if (!member.stopped || snapshot.memberName !== member.memberName) continue;
          if (snapshot.runs.length === 0 && !member.sessionId && !snapshot.endedAt)
            snapshot.endedAt = endedAt;
          for (const run of snapshot.runs) {
            if (run.terminationConfirmed && run.endedAt) continue;
            if (
              member.sessionId &&
              !run.sources.some((source) => source.nativeSessionId === member.sessionId)
            )
              continue;
            run.endedAt = endedAt;
            run.status = 'completed';
            run.terminationConfirmed = true;
          }
        }
      }
    });
  }

  private update<T>(change: (snapshots: GatewayLaunchSnapshot[]) => Promise<T>): Promise<T> {
    const work = this.chain.then(() =>
      withFileLock(
        this.filePath,
        async () => {
          const snapshots = await this.read();
          const result = await change(snapshots);
          await atomicWriteAsync(this.filePath, JSON.stringify({ schemaVersion: 1, snapshots }), {
            mode: 0o600,
            directoryMode: 0o700,
            durability: 'strict',
            syncDirectory: true,
          });
          return result;
        },
        { preventLiveOwnerTakeover: true }
      )
    );
    this.chain = work.catch(() => {});
    return work;
  }

  private async read(): Promise<GatewayLaunchSnapshot[]> {
    try {
      const value = JSON.parse(await readFile(this.filePath, 'utf8')) as {
        snapshots?: GatewayLaunchSnapshot[];
      };
      if (!Array.isArray(value.snapshots)) throw new Error('Invalid gateway launch metadata');
      for (const row of value.snapshots)
        if (row.hostRetryAttemptId !== undefined) captureHostRetryAttemptId(row.hostRetryAttemptId);
      return value.snapshots;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw error;
    }
  }
}

function sessionIdentity(run: TokenUsageRunDto): string {
  return JSON.stringify([
    run.teamName,
    run.agentName,
    run.sources.find((source) => source.nativeSessionId)?.nativeSessionId ?? run.appRunId,
  ]);
}

function hasUnfinished(snapshots: readonly GatewayLaunchSnapshot[], ref: string): boolean {
  return snapshots.some(
    (snapshot) =>
      snapshot.gatewayUsageRef === ref &&
      ((!snapshot.endedAt && snapshot.runs.length === 0) ||
        snapshot.runs.some(
          (run) => !run.endedAt || (run.status !== 'completed' && run.status !== 'failed')
        ))
  );
}
