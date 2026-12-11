import { hostTeamSelectionKey } from '@features/agent-backend/contracts';
import {
  BackendRoutingError,
  HostClientError,
  projectTeamLifecycle,
} from '@features/agent-backend/main';
import {
  buildOpenCodeGatewayArtifactConfigureInput,
  buildOpenCodeGatewayModelRoute,
  getManagedModelRoute,
} from '@features/gateway-provider/main';
import { normalizeOptionalTeamProviderId } from '@shared/utils/teamProvider';

import { hostGatewayRunId } from './GatewayRunMetadataStore';
import { createHostCreationCaptureObserver } from './HostGatewayCreationCapture';
import {
  gatewayModel,
  hasRetainedOrdinaryHostCreation,
  isManagedHostModel,
} from './HostGatewayModelSelection';
import {
  createHostLaunchObserver,
  digest,
  observeHostProbe,
  operationKind,
  record,
  settleHostBindings,
  valueOf,
} from './HostGatewayOperationReceipt';
import {
  cleanupHostPreparations,
  createHostMetadataOperation,
  publishHostDispatch,
} from './HostGatewayPreparationCleanup';
import { createHostGatewayRosterConfiguration } from './HostGatewayRosterConfiguration';
import { withHostGatewaySavedCreation } from './HostGatewaySavedCreation';
import {
  createHostGatewayTeamOwnership,
  createRosterCaptureObserver,
  observeHostRosterLaunch,
  readHostLaunchConfiguration,
  selectHostGatewayMembers,
  withHostRosterBindingRetirement,
} from './HostGatewayTeamOwnership';

import type {
  GatewayHostCorrelation,
  GatewayHostLaunchInput,
  GatewayLaunchSnapshot,
} from './GatewayRunMetadataStore';
import type { HostGatewayMember as Member } from './HostGatewayModelSelection';
import type { HostGatewayMetadata } from './HostGatewayRuntime.types';
import type {
  CaptureHostTeamReads,
  HostTeamOperation,
  HostTeamOperationIntegration,
} from '@features/agent-backend/main';
import type { GatewayProviderFeatureFacade } from '@features/gateway-provider/main';
import type { OpenCodeLocalProviderConnector } from '@features/runtime-provider-management/main';

type Snapshot = GatewayLaunchSnapshot & { host: GatewayHostCorrelation };
/** App-shell translation only. Existing Host owners admit, launch, replay and stop native work. */
export function createHostGatewayRuntime(deps: {
  feature: Pick<
    GatewayProviderFeatureFacade,
    | 'resolveMemberConnection'
    | 'markRuntimeArtifactActive'
    | 'retireTeamGatewayBindings'
    | 'retireMemberGatewayBindings'
    | 'listGatewayUsageSources'
    | 'listGatewayBindings'
    | 'prepareTeamPurgeRetirement'
    | 'completeTeamPurgeRetirement'
    | 'cancelTeamPurgeRetirement'
    | 'listPendingTeamPurgeRetirements'
    | 'readGatewayRetirementSnapshot'
    | 'retainHostTeamCreation'
    | 'forgetHostTeamCreation'
  >;
  connector: Pick<OpenCodeLocalProviderConnector, 'configureGatewayProvider'>;
  metadata: HostGatewayMetadata;
  captureHost: CaptureHostTeamReads;
  readOperation(operation: HostTeamOperation): Promise<unknown>;
  configurationOperation<T>(teamName: string, operation: () => Promise<T>): Promise<T>;
  assertArtifactOwner?(
    operation: HostTeamOperation,
    providerId: string
  ): Promise<(() => void) | void> | (() => void) | void;
  onRecoveryFailure?(): void;
}) {
  const metadata = deps.metadata;
  const preparing = new Map<
    string,
    {
      count: number;
      classification?: { fingerprint: string; required: boolean; current(): void };
    }
  >();
  const metadataOperation = createHostMetadataOperation(deps.onRecoveryFailure);
  const operationKey = (
    value: Pick<HostTeamOperation, 'ownerResourceRef' | 'contextId' | 'commandId'>,
    kind: GatewayHostCorrelation['operation']
  ) => digest([value.ownerResourceRef, value.contextId, kind, value.commandId]);
  const originalRows = (operation: HostTeamOperation) =>
    metadata.readHostOperation(
      operation.ownerResourceRef,
      operation.contextId,
      operationKind(operation.method),
      operation.commandId
    );
  const readConfiguration = readHostLaunchConfiguration(deps.readOperation);
  const requiresManagedSource = async (members: readonly Member[]) => {
    if (!members.some((member) => gatewayModel(member.model))) return false;
    const { sources } = await deps.feature.readGatewayRetirementSnapshot();
    return members.some((member) => isManagedHostModel(member.model, sources));
  };

  const observeCreationCapture = createHostCreationCaptureObserver({
    metadata,
    metadataOperation,
    originalRows,
    required: async (operation, members) => {
      const classified = preparing.get(operationKey(operation, 'launch'))?.classification;
      if (!classified) return requiresManagedSource(members);
      if (
        classified.fingerprint !==
        digest({
          handle: operation.handle,
          method: 'team.creation.submit',
          payload: operation.payload,
        })
      )
        throw new Error('The original Host creation classification changed.');
      classified.current();
      return classified.required;
    },
  });

  const observeLaunch = createHostLaunchObserver(
    metadata,
    readConfiguration,
    (operation, result, rows) =>
      observeHostRosterLaunch(operation, result, rows, deps, readConfiguration)
  );

  const settleBindings = (row: Snapshot, original: HostTeamOperation) =>
    settleHostBindings(metadata, (input) => deps.readOperation(input), row, original);

  async function reconcile(operation?: HostTeamOperation, lockedTeamName?: string) {
    const pendingPurges = (
      (await metadataOperation(false, () => deps.feature.listPendingTeamPurgeRetirements())) ?? []
    ).filter(
      (intent) =>
        (!lockedTeamName || intent.teamName === lockedTeamName) &&
        (!operation ||
          (intent.ownerResourceRef === operation.ownerResourceRef &&
            intent.contextId === operation.contextId))
    );
    for (const intent of pendingPurges) {
      try {
        const result = await deps.readOperation({
          ownerResourceRef: intent.ownerResourceRef,
          contextId: intent.contextId,
          commandId: intent.commandId,
          method: 'team.lifecycle.purge.lookup',
          payload: { expected: { expectedRevision: intent.expectedRevision } },
          handle: { handleId: intent.handleId },
        });
        const value = valueOf(result);
        if (value === undefined || value === null) continue;
        const receipt = projectTeamLifecycle(value, 'team.lifecycle.purge', intent.commandId);
        if (receipt?.kind === 'team_purge' && receipt.phase === 'deleted')
          await deps.feature.completeTeamPurgeRetirement(intent);
      } catch {
        deps.onRecoveryFailure?.();
      }
    }
    const pending = (await metadata.readPendingHostLaunches()).filter(
      (row) =>
        (!lockedTeamName || row.teamName === lockedTeamName) &&
        (!operation ||
          (row.host.ownerResourceRef === operation.ownerResourceRef &&
            row.host.contextId === operation.contextId))
    );
    const seen = new Set<string>();
    for (const row of pending) {
      const key = operationKey(row.host, row.host.operation);
      if (seen.has(key) || preparing.has(key)) continue;
      seen.add(key);
      try {
        await deps.configurationOperation(row.teamName, () =>
          metadata.recoverHostOperation(key, row.host, async (rows) => {
            const original = rows.find((row) => row.host.original)?.host.original;
            if (!original) return;
            if (
              !rows.some(
                (row) =>
                  row.hostDispatched &&
                  (!row.endedAt || (row.hostCapturedStopped && Boolean(row.hostCapturedBinding)))
              )
            )
              return;
            try {
              const originalPayload = record(original.payload) ? original.payload : {};
              const originalMemberId =
                typeof originalPayload.memberId === 'string' ? originalPayload.memberId : undefined;
              const correlated = rows.find(
                (candidate) => !originalMemberId || candidate.host.memberId === originalMemberId
              );
              const expected =
                correlated?.host.expectedBinding ??
                correlated?.hostCapturedBinding ??
                correlated?.hostBindings?.find(
                  (binding) => !originalMemberId || binding.memberId === originalMemberId
                );
              const recoveryRead: HostTeamOperation =
                original.method === 'runtime.restore' && expected
                  ? {
                      ...original,
                      method: 'team.launch.restorations.read',
                      payload: { launchId: expected.runId },
                    }
                  : original.method === 'runtime.open' && expected
                    ? {
                        ...original,
                        payload: {
                          ...originalPayload,
                          memberId: expected.memberId,
                          expectedGeneration: expected.generation,
                        },
                      }
                    : original;
              const result = await deps.readOperation(recoveryRead);
              if (row.host.operation === 'launch')
                await observeLaunch(original, result, rows, true);
              else await observeHostProbe(metadata, original, result, rows);
            } catch {
              deps.onRecoveryFailure?.();
            }
            // Product deletion must not hide independently readable original Runtime stop receipts.
            for (const updated of await originalRows(original)) {
              if (updated.endedAt) continue;
              try {
                await settleBindings(updated, original);
              } catch {
                deps.onRecoveryFailure?.();
              }
            }
          })
        );
      } catch {
        deps.onRecoveryFailure?.();
      }
    }
  }

  const operations: HostTeamOperationIntegration = async (input, dispatch) => {
    const operation = structuredClone(input),
      payload = record(operation.payload) ? operation.payload : {};
    if (operation.method === 'team.lifecycle.purge.lookup') {
      const result = await dispatch();
      // The Host lookup is authoritative. Local retirement bookkeeping is
      // best-effort and must never replace its receipt with a local read error.
      try {
        const expected = record(payload.expected) ? payload.expected.expectedRevision : undefined;
        const pending = (await deps.feature.listPendingTeamPurgeRetirements()).find(
          (intent) =>
            intent.commandId === operation.commandId &&
            intent.ownerResourceRef === operation.ownerResourceRef &&
            intent.contextId === operation.contextId &&
            intent.expectedRevision === expected &&
            (!operation.handle || intent.handleId === operation.handle.handleId)
        );
        const value = valueOf(result);
        if (pending && value !== undefined && value !== null) {
          const receipt = projectTeamLifecycle(value, 'team.lifecycle.purge', operation.commandId);
          if (receipt?.kind === 'team_purge' && receipt.phase === 'deleted') {
            // The exact pending intent was captured under the original Host
            // ownership fence before purge dispatch. Once Host confirms deletion,
            // the live catalog may no longer contain that handle; do not require
            // a post-delete connection lookup to retire its captured receipts.
            await deps.feature.completeTeamPurgeRetirement(pending);
          }
        }
      } catch {
        deps.onRecoveryFailure?.();
      }
      return result;
    }
    if (operation.method === 'team.lifecycle.purge' && operation.handle) {
      const reads = await deps.captureHost();
      if (!reads || reads.contextId !== operation.contextId || reads.unavailableOwners.length)
        throw new Error('Host purge ownership is unavailable.');
      const handleId = operation.handle.handleId;
      const selection = hostTeamSelectionKey(handleId);
      const selected = reads.connection(selection);
      if (selected.ownerResourceRef !== operation.ownerResourceRef)
        throw new Error('The original Host purge owner changed.');
      // An execution deletion keeps the logical team's saved funding bindings.
      if (!selected.projectContext) {
        const owner = await createHostGatewayTeamOwnership(async () => reads).resolveTeamName(
          selection
        );
        return deps.configurationOperation(owner.teamName, async () => {
          owner.assertCurrent();
          const expected = record(payload.expected)
            ? payload.expected.expectedRevision
            : payload.expectedRevision;
          if (typeof expected !== 'string' || !expected.trim())
            throw new Error('The Host purge revision is unavailable.');
          const purgeIntent = {
            commandId: operation.commandId,
            teamName: owner.teamName,
            expectedRevision: expected,
            ownerResourceRef: operation.ownerResourceRef,
            contextId: operation.contextId,
            handleId,
          };
          const existingIntent = (await deps.feature.listPendingTeamPurgeRetirements()).some(
            (intent) =>
              intent.commandId === purgeIntent.commandId &&
              intent.teamName === purgeIntent.teamName &&
              intent.expectedRevision === purgeIntent.expectedRevision &&
              intent.ownerResourceRef === purgeIntent.ownerResourceRef &&
              intent.contextId === purgeIntent.contextId &&
              intent.handleId === purgeIntent.handleId
          );
          await deps.feature.prepareTeamPurgeRetirement(purgeIntent);
          const result = await dispatch().catch(async (error: unknown) => {
            if (
              (error instanceof BackendRoutingError || error instanceof HostClientError) &&
              error.outcome === 'not-dispatched' &&
              !existingIntent
            ) {
              try {
                await deps.feature.cancelTeamPurgeRetirement(purgeIntent);
              } catch {
                deps.onRecoveryFailure?.();
              }
            }
            throw error;
          });
          if (record(result) && result.ok === false) {
            if (result.outcome === 'not-dispatched' && !existingIntent) {
              try {
                await deps.feature.cancelTeamPurgeRetirement(purgeIntent);
              } catch {
                deps.onRecoveryFailure?.();
              }
            }
            await metadataOperation(false, () => reconcile(operation, owner.teamName));
            return result;
          }
          const value = valueOf(result);
          if (value === undefined || value === null) {
            await metadataOperation(false, () => reconcile(operation, owner.teamName));
            return result;
          }
          const receipt = projectTeamLifecycle(value, operation.method, operation.commandId);
          if (receipt?.kind === 'team_purge' && receipt.phase === 'deleted') {
            try {
              owner.assertCurrent();
              await deps.feature.completeTeamPurgeRetirement(purgeIntent);
            } catch {
              // Preserve the confirmed Host receipt; reconciliation owns exact retry.
              deps.onRecoveryFailure?.();
            }
          }
          await metadataOperation(false, () => reconcile(operation, owner.teamName));
          return result;
        });
      }
    }
    const prepare =
      [
        'team.creation.prepare',
        'team.creation.submit',
        'team.launch.probe.start',
        'team.launch.capture',
        'team.launch.start',
        'team.launch.retry',
        'team.roster.replace',
        'runtime.open',
        'runtime.restore',
      ].includes(operation.method) ||
      (operation.method === 'team.member.action.execute' && payload.action === 'restart');
    if (!prepare) {
      const result = await dispatch();
      if (operation.method === 'team.creation.capture')
        await observeCreationCapture(operation, result);
      else if (
        operation.method.includes('.probe.read') ||
        operation.method.includes('.probe.cancel')
      )
        await metadataOperation(false, async () =>
          observeHostProbe(metadata, operation, result, await originalRows(operation))
        );
      else if (
        [
          'runtime.stop',
          'team.lifecycle.change',
          'team.lifecycle.purge',
          'team.member.action.execute',
        ].includes(operation.method)
      )
        await metadataOperation(false, () => reconcile(operation));
      return result;
    }
    const fingerprint = digest({
      handle: operation.handle,
      method: operation.method,
      payload: operation.payload,
    });
    let prior: Snapshot[];
    try {
      prior = await originalRows(operation);
    } catch (error) {
      const ordinary = await selectHostGatewayMembers(operation, deps, readConfiguration);
      return deps.configurationOperation(ordinary.teamName, async () => {
        if (await requiresManagedSource(ordinary.members)) throw error;
        ordinary.current();
        const key = operationKey(operation, operationKind(operation.method));
        const preparation = preparing.get(key) ?? { count: 0 };
        if (preparation.classification && preparation.classification.fingerprint !== fingerprint)
          throw new Error('The original Host source classification changed.');
        preparation.count++;
        preparation.classification = { fingerprint, required: false, current: ordinary.current };
        preparing.set(key, preparation);
        try {
          deps.onRecoveryFailure?.();
          return await dispatch();
        } finally {
          if (--preparation.count === 0) preparing.delete(key);
        }
      });
    }
    if (prior.some((row) => row.host.selectionFingerprint !== fingerprint))
      throw new Error('The original Host command has a different model selection.');
    // A replay owns its original artifact and funding source. Current bindings cannot replace them.
    const replay = async () => {
      // A prior rename may have succeeded even if its durability confirmation failed.
      // Completed receipts already own their dispatch. A cached replay must not
      // reopen them or fail simply because their original runtime has stopped.
      await metadataOperation(
        prior.some((row) => Boolean(row.gatewayUsageRef)),
        () => metadata.markHostDispatched(prior.filter((row) => !row.endedAt).map((row) => row.id))
      );
      let result: Awaited<ReturnType<typeof dispatch>>;
      if (operation.method === 'team.roster.replace') {
        const original = prior.find((row) => row.host.original)?.host.original;
        if (!original) throw new Error('The original Host roster command is not retained.');
        const replaySelection = await selectHostGatewayMembers(original, deps, readConfiguration);
        replaySelection.current();
        result = await dispatch(
          createRosterCaptureObserver(
            replaySelection.members,
            () => originalRows(operation),
            metadata,
            replaySelection.current,
            deps.onRecoveryFailure
          )
        );
      } else {
        result = await dispatch();
      }
      await metadataOperation(
        prior.some((row) => Boolean(row.gatewayUsageRef)),
        async () => {
          const rows = await originalRows(operation);
          if (operationKind(operation.method) === 'launch')
            await observeLaunch(operation, result, rows, true);
          else await observeHostProbe(metadata, operation, result, rows);
        }
      );
      return result;
    };
    const replayOnly = prior.length > 0 && prior.every((row) => row.hostDispatched);
    const replayTeamName = replayOnly ? prior[0].teamName : undefined;
    if (replayOnly && new Set(prior.map((row) => row.teamName)).size !== 1)
      throw new Error('The original Host funding owner is ambiguous.');
    const selected = replayOnly
      ? {
          teamName: replayTeamName!,
          members: [] as Member[],
          current: () => undefined,
          savedOnly: true,
          ownershipSelection: undefined,
          assertManagedOwner: async () => undefined,
        }
      : await selectHostGatewayMembers(operation, deps, readConfiguration);
    let managed = prior.some((row) => Boolean(row.gatewayUsageRef));
    const ordinary = hasRetainedOrdinaryHostCreation(operation, selected, prior, fingerprint);
    let routeSnapshot:
      | Awaited<ReturnType<typeof deps.feature.readGatewayRetirementSnapshot>>
      | undefined;
    let retained: Snapshot[] = [];
    const key = operationKey(operation, operationKind(operation.method));
    const preparation = preparing.get(key) ?? { count: 0 };
    preparation.count++;
    preparing.set(key, preparation);
    try {
      const execute = async () => {
        // A queued retry may now own an already-dispatched original command.
        prior = (await metadataOperation(managed, () => originalRows(operation))) ?? prior;
        if (prior.some((row) => row.host.selectionFingerprint !== fingerprint))
          throw new Error('The original Host command has a different model selection.');
        if (prior.length && prior.every((row) => row.hostDispatched)) return replay();
        // A replay-only selection has no members to prepare after definitive no-dispatch.
        if (replayOnly) throw new Error('The original Host dispatch is no longer retained.');
        retained = ['runtime.open', 'team.launch.retry'].includes(operation.method)
          ? ((await metadataOperation(managed, () =>
              metadata.readHostBindingOwners(
                operation.ownerResourceRef,
                operation.contextId,
                selected.members.flatMap((member) =>
                  member.expectedBinding ? [member.expectedBinding] : []
                )
              )
            )) ?? [])
          : [];
        const retainedBindings = new Set(
          retained.flatMap((row) =>
            [
              ...(row.hostBindings ?? []),
              row.hostCapturedBinding,
              row.host.expectedBinding,
            ].flatMap((binding) => (binding ? [hostGatewayRunId(binding)] : []))
          )
        );
        const ids: string[] = [],
          paid = operation.method !== 'team.launch.capture';
        const members = selected.savedOnly
          ? []
          : selected.members.filter(
              (member) =>
                !member.expectedBinding ||
                !retainedBindings.has(hostGatewayRunId(member.expectedBinding))
            );
        const snapshotMember = async (
          member: Member,
          source?: Pick<GatewayHostLaunchInput, 'gatewayUsageRef' | 'fundingSource'>
        ) => {
          const providerId = normalizeOptionalTeamProviderId(
            member.provider === 'claude' ? 'anthropic' : member.provider
          );
          if (!paid || !providerId || (!source && operationKind(operation.method) !== 'launch'))
            return;
          const id = await metadataOperation(managed, () =>
            metadata.snapshotHostLaunch({
              teamName: selected.teamName,
              memberName: member.name,
              providerId,
              gatewayUsageRef: source?.gatewayUsageRef,
              fundingSource: source ? source.fundingSource : 'other',
              host: {
                ownerResourceRef: operation.ownerResourceRef,
                contextId: operation.contextId,
                commandId: operation.commandId,
                operation: operationKind(operation.method),
                selectionFingerprint: fingerprint,
                ...(ids.length === 0 ? { original: operation } : {}),
                ...(member.memberId ? { memberId: member.memberId } : {}),
                ...(member.expectedBinding ? { expectedBinding: member.expectedBinding } : {}),
              },
            })
          );
          if (id) ids.push(id);
        };
        try {
          for (const member of members) {
            const route = gatewayModel(member.model);
            if (!route || ordinary) {
              await snapshotMember(member);
              continue;
            }
            // Provider IDs are user-controlled OpenCode configuration. The
            // reserved-looking ID shape alone is not proof of GetTok ownership:
            // require the exact saved member route receipt before treating it as paid.
            if (!routeSnapshot)
              throw new Error('The original Gateway source observation is unavailable.');
            const { bindings, sources } = routeSnapshot;
            selected.current();
            const managedSource = isManagedHostModel(member.model, sources);
            managed ||= managedSource;
            const exactManagedBinding = bindings.find(
              (binding) =>
                binding.teamName === selected.teamName &&
                binding.memberName === member.name &&
                [binding.gatewayUsageRef, binding.draftChange?.previous?.gatewayUsageRef].some(
                  (ref) =>
                    ref &&
                    getManagedModelRoute(
                      sources.find((source) => source.gatewayUsageRef === ref)
                    ) === member.model
                )
            );
            if (!exactManagedBinding) {
              if (managedSource)
                throw new Error('This participant no longer owns its saved gateway route.');
              await snapshotMember(member);
              continue;
            }
            if (member.provider !== 'opencode')
              throw new Error('This GetTok model requires OpenCode.');
            const artifactOwner = await deps.assertArtifactOwner?.(operation, route.sourceId);
            const assertArtifactCurrent =
              typeof artifactOwner === 'function' ? artifactOwner : undefined;
            selected.current();
            const connection = await deps.feature.resolveMemberConnection(
              selected.teamName,
              member.name,
              route.modelId,
              {
                submittedManagedRoute: member.model,
                ownershipSelection: selected.ownershipSelection,
                ...(operation.method === 'team.roster.replace'
                  ? { observeCommittedRoster: true }
                  : {}),
              }
            );
            selected.current();
            if (!connection)
              throw new Error('This participant no longer owns its saved gateway route.');
            const artifact = buildOpenCodeGatewayArtifactConfigureInput(connection);
            if (!artifact || buildOpenCodeGatewayModelRoute(artifact.input) !== member.model)
              throw new Error('This participant no longer owns its saved gateway route.');
            await snapshotMember(member, connection);
            await deps.feature.markRuntimeArtifactActive(connection.gatewayUsageRef);
            await deps.connector.configureGatewayProvider(artifact.input, artifact.target, () => {
              selected.current();
              assertArtifactCurrent?.();
            });
            assertArtifactCurrent?.();
            selected.current();
          }
        } catch (error) {
          await cleanupHostPreparations(
            metadata,
            ids.map((id) => ({ id })),
            'undispatched-only',
            deps.onRecoveryFailure,
            error
          );
          throw error;
        }
        const dispatchPrepared = async () => {
          selected.current();
          // A fresh retry of a proven no-allocation generation keeps its original
          // funding owner. Reuse that owner's existing retry transition so the
          // next dispatch gets a new identity without replacing its source.
          for (const row of retained)
            if (row.hostNoAllocation && !row.runs.length)
              await metadataOperation(managed, () => metadata.snapshotHostLaunch(row));
          const dispatchIds = [
            ...ids,
            ...retained.filter((row) => !row.endedAt || row.hostNoAllocation).map((row) => row.id),
          ];
          const dispatched = dispatchIds.length
            ? await metadataOperation(managed, () =>
                publishHostDispatch(
                  metadata,
                  dispatchIds,
                  ids,
                  prior,
                  deps.onRecoveryFailure,
                  operation
                )
              )
            : [];
          if (!dispatched) ids.length = 0;
          const newDispatches = (dispatched ?? []).filter(({ id }) => ids.includes(id));
          let result;
          try {
            result =
              operation.method === 'team.roster.replace'
                ? await dispatch(
                    createRosterCaptureObserver(
                      selected.members,
                      () => originalRows(operation),
                      metadata,
                      selected.current,
                      deps.onRecoveryFailure
                    )
                  )
                : await dispatch();
          } catch (error) {
            if (
              !prior.some((row) => row.hostDispatched) &&
              (error instanceof BackendRoutingError || error instanceof HostClientError) &&
              error.outcome === 'not-dispatched'
            )
              await cleanupHostPreparations(
                metadata,
                newDispatches,
                'not-dispatched',
                deps.onRecoveryFailure,
                error
              );
            throw error;
          }
          if (
            !prior.some((row) => row.hostDispatched) &&
            record(result) &&
            result.ok === false &&
            result.outcome === 'not-dispatched'
          )
            await cleanupHostPreparations(
              metadata,
              newDispatches,
              'not-dispatched',
              deps.onRecoveryFailure
            );
          await metadataOperation(managed, async () => {
            const rows = ids.length ? await originalRows(operation) : [];
            // Refresh retained rows after their no-allocation transition. Using
            // their old terminal snapshot would discard the successful runtime.
            for (const retainedRow of retained) {
              const current = await metadata.readHostOperation(
                retainedRow.host.ownerResourceRef,
                retainedRow.host.contextId,
                retainedRow.host.operation,
                retainedRow.host.commandId
              );
              const row = current.find((entry) => entry.id === retainedRow.id);
              if (row && !rows.some((entry) => entry.id === row.id)) rows.push(row);
            }
            if (operationKind(operation.method) === 'launch')
              await observeLaunch(operation, result, rows);
            else await observeHostProbe(metadata, operation, result, rows);
          });
          for (const retainedRow of retained)
            await settleBindings(retainedRow, operation).catch(() => deps.onRecoveryFailure?.());
          if (
            operation.method === 'team.roster.replace' ||
            operation.method === 'team.member.action.execute'
          )
            await metadataOperation(false, () => reconcile(operation, selected.teamName));
          return result;
        };
        // Retained source rows belong to their original commands. Their existing
        // preparation locks also fence recovery before a fresh retry reaches Host.
        const retainedKeys = [
          ...new Set(retained.map((row) => operationKey(row.host, row.host.operation))),
        ]
          .filter((value) => value !== key)
          .sort();
        const withRetainedPreparation = (index: number): ReturnType<typeof dispatchPrepared> =>
          index === retainedKeys.length
            ? dispatchPrepared()
            : metadata.withHostPreparation(retainedKeys[index], () =>
                withRetainedPreparation(index + 1)
              );
        return withRetainedPreparation(0);
      };
      return await deps.configurationOperation(selected.teamName, async () => {
        // Classify under the existing configuration fence, once for the whole
        // original dispatch. A later capture must not reinterpret an ordinary route.
        const hasGatewayRoutes = selected.members.some((member) => gatewayModel(member.model));
        if (!replayOnly && !ordinary && hasGatewayRoutes) {
          routeSnapshot = await deps.feature.readGatewayRetirementSnapshot();
          managed ||= selected.members.some((member) =>
            isManagedHostModel(member.model, routeSnapshot!.sources)
          );
        }
        if (managed && !replayOnly) await selected.assertManagedOwner();
        selected.current();
        if (preparation.classification && preparation.classification.fingerprint !== fingerprint)
          throw new Error('The original Host source classification changed.');
        preparation.classification = { fingerprint, required: managed, current: selected.current };
        let entered = false;
        try {
          return await metadata.withHostPreparation(key, () => {
            entered = true;
            return execute();
          });
        } catch (error) {
          // Ordinary launch remains usable when tracking storage itself is
          // unavailable. Never mask failures from an entered dispatch.
          if (managed || entered) throw error;
          selected.current();
          deps.onRecoveryFailure?.();
          return dispatch();
        }
      });
    } finally {
      if (--preparation.count === 0) preparing.delete(key);
    }
  };
  return {
    operations: Object.assign(
      withHostGatewaySavedCreation(withHostRosterBindingRetirement(operations, deps), deps),
      {
        withRosterConfiguration: createHostGatewayRosterConfiguration(deps),
      }
    ),
    reconcile,
  };
}
