import {
  createTeamLaunchCaptureResultSchema,
  createTeamLaunchPreparationInputSchema,
  createTeamLaunchSubmitResultSchema,
  launchSummarySchema,
} from '@agent-teams/legacy-agent-host/team-registry/create-launch-contracts';
import { hostTeamSelectionKey, readMemberActionView } from '@features/agent-backend/contracts';
import {
  BackendRoutingError,
  HostClientError,
  projectLaunchRestorations,
  projectTeamLifecycle,
} from '@features/agent-backend/main';
import {
  buildOpenCodeGatewayArtifactConfigureInput,
  buildOpenCodeGatewayModelRoute,
  toOpenCodeGatewayProviderId,
} from '@features/gateway-provider/main';
import { normalizeOptionalTeamProviderId } from '@shared/utils/teamProvider';

import { hostGatewayRunId } from './GatewayRunMetadataStore';
import {
  configuredHostGatewayMembers as configuredMembers,
  gatewayModel,
} from './HostGatewayModelSelection';
import {
  digest,
  observeHostProbe,
  operationKind,
  record,
  valueOf,
} from './HostGatewayOperationReceipt';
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
  GatewayRunMetadataStore,
} from './GatewayRunMetadataStore';
import type { HostGatewayMember as Member } from './HostGatewayModelSelection';
import type {
  CaptureHostTeamReads,
  HostTeamOperation,
  HostTeamOperationIntegration,
} from '@features/agent-backend/main';
import type { GatewayProviderFeatureFacade } from '@features/gateway-provider/main';
import type { OpenCodeLocalProviderConnector } from '@features/runtime-provider-management/main';

type Snapshot = GatewayLaunchSnapshot & { host: GatewayHostCorrelation };
type Metadata = Pick<
  GatewayRunMetadataStore,
  | 'snapshotHostLaunch'
  | 'markHostDispatched'
  | 'readHostOperation'
  | 'readHostBindingOwners'
  | 'readPendingHostLaunches'
  | 'withHostPreparation'
  | 'recoverHostOperation'
  | 'recordHostRuns'
  | 'recordHostCapture'
  | 'confirmHostRunsStopped'
  | 'confirmLaunchStopped'
  | 'abortUnspawnedLaunch'
>;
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
  >;
  connector: Pick<OpenCodeLocalProviderConnector, 'configureGatewayProvider'>;
  metadata: Metadata;
  captureHost: CaptureHostTeamReads;
  readOperation(operation: HostTeamOperation): Promise<unknown>;
  configurationOperation<T>(teamName: string, operation: () => Promise<T>): Promise<T>;
  assertArtifactOwner?(operation: HostTeamOperation): Promise<void> | void;
  onRecoveryFailure?(): void;
}) {
  const metadata = deps.metadata;
  const preparing = new Map<string, number>();
  async function metadataOperation<T>(
    required: boolean,
    action: () => Promise<T>
  ): Promise<T | undefined> {
    try {
      return await action();
    } catch (error) {
      if (required) throw error;
      deps.onRecoveryFailure?.();
      return undefined;
    }
  }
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

  async function observeLaunch(
    operation: HostTeamOperation,
    result: unknown,
    rows: readonly Snapshot[],
    recovery = false
  ) {
    if (operation.method === 'team.roster.replace')
      return observeHostRosterLaunch(operation, result, rows, deps, readConfiguration);
    if (!rows.length) return;
    let handleId = operation.handle?.handleId;
    let launch: ReturnType<typeof launchSummarySchema.parse> | undefined;
    let names: { memberId: string; name: string }[] = [];
    let selectedGeneration: string | undefined;
    if (operation.method === 'team.creation.submit') {
      const parsed = createTeamLaunchSubmitResultSchema.safeParse(result);
      if (!parsed.success || parsed.data.creation.commandId !== operation.commandId) return;
      const original = createTeamLaunchPreparationInputSchema.parse(operation.payload);
      if (
        parsed.data.creation.record.teamName !== original.draft.teamName ||
        parsed.data.creation.record.contextId !== operation.contextId
      )
        return;
      const execution = parsed.data.execution ?? parsed.data.creation.record;
      handleId = execution.binding.handleId;
      names = execution.members.map((member) => ({
        memberId: member.memberId,
        name: member.label,
      }));
      launch = parsed.data.launch;
    } else {
      const value = valueOf(result),
        parsed = launchSummarySchema.safeParse(value);
      if (parsed.success) launch = parsed.data;
      else if (operation.method === 'runtime.restore') {
        const input = record(operation.payload) ? operation.payload : {};
        const expected = rows[0]?.host.expectedBinding;
        if (!expected || !operation.handle) return;
        if (record(value) && Array.isArray(value.restorations)) {
          const restored = projectLaunchRestorations(value, {
            handle: operation.handle,
            commandId: operation.commandId,
            operation: 'team.launch.restorations.read',
            payload: { launchId: expected.runId },
          });
          const receipt = restored.restorations.find(
            (row) =>
              row.commandId === operation.commandId &&
              row.memberId === input.memberId &&
              row.sourceGeneration === input.expectedGeneration &&
              row.reference === input.reference
          );
          selectedGeneration = receipt?.selectedGeneration;
        } else if (
          record(value) &&
          value.memberId === input.memberId &&
          typeof value.generation === 'string'
        ) {
          selectedGeneration = value.generation;
        }
        if (!selectedGeneration || selectedGeneration === input.expectedGeneration) return;
        launch = (await readConfiguration({ ...operation, payload: { launchId: expected.runId } }))
          ?.launch;
      } else if (operation.method === 'team.member.action.execute' && value) {
        const action = readMemberActionView(value);
        if (
          action.commandId !== operation.commandId ||
          action.action !== 'restart' ||
          !action.selectedGeneration
        )
          return;
        selectedGeneration = action.selectedGeneration;
        launch = (await readConfiguration(operation))?.launch;
      } else if (operation.method === 'runtime.open') {
        const captured = await readConfiguration(operation);
        launch = captured?.launch;
        names =
          captured?.view.members.map((member) => ({
            memberId: member.memberId,
            name: member.label,
          })) ?? [];
      }
    }
    if (!launch || !handleId) return;
    const payload = record(operation.payload) ? operation.payload : {};
    if (typeof payload.launchId === 'string' && launch.launchId !== payload.launchId) return;
    const originalWasStart = operation.method === 'team.launch.start';
    for (const row of rows) {
      if (
        row.endedAt &&
        !(row.hostCapturedStopped && row.hostDispatched && row.hostCapturedBinding)
      )
        continue;
      // A launch read from a different start command is not evidence for any participant.
      if (originalWasStart && launch.admission?.commandId !== row.host.commandId) continue;
      const memberId =
        row.host.memberId ?? names.find((member) => member.name === row.memberName)?.memberId;
      const member = launch.members.find((member) => member.memberId === memberId);
      const noAllocation =
        member?.attempt.noAllocation && ['failed', 'skipped'].includes(member.attempt.status);
      const known = row.hostBindings ?? [];
      const expected = row.host.expectedBinding ?? row.hostCapturedBinding;
      if (!member?.binding) {
        // Only a command-correlated creation/start with no retained generation can
        // prove that a null binding never allocated this receipt's runtime.
        if (
          noAllocation &&
          !known.length &&
          !expected &&
          !selectedGeneration &&
          (operation.method === 'team.creation.submit' || originalWasStart)
        )
          await metadata.abortUnspawnedLaunch(row.id, 'no-allocation', row.hostDispatchId);
        continue;
      }
      const binding = member.binding;
      if (binding.memberId !== member.memberId || binding.runId !== launch.launchId) continue;
      if (
        known.length &&
        !known.some((value) => hostGatewayRunId(value) === hostGatewayRunId(binding))
      )
        continue;
      if (selectedGeneration && binding.generation !== selectedGeneration) continue;
      if (
        row.hostCapturedBinding &&
        hostGatewayRunId(row.hostCapturedBinding) !== hostGatewayRunId(binding)
      )
        continue;
      if (
        expected &&
        !selectedGeneration &&
        hostGatewayRunId(expected) !== hostGatewayRunId(binding)
      )
        continue;
      // Current launch reads are not original generation receipts. Missing evidence keeps the hold.
      if (recovery && !known.length && !expected && !selectedGeneration) continue;
      if (noAllocation) {
        await metadata.abortUnspawnedLaunch(row.id, 'no-allocation', row.hostDispatchId);
        continue;
      }
      if (!member.attempt.claimed && !member.attempt.everReady) continue;
      await metadata.recordHostRuns(
        row.id,
        [
          {
            binding,
            startedAt: new Date(member.attempt.startedAtMs).toISOString(),
            running: member.attempt.nativeReady,
          },
        ],
        handleId
      );
    }
  }

  async function observeCreationCapture(operation: HostTeamOperation, result: unknown) {
    const capture = createTeamLaunchCaptureResultSchema.parse(result);
    const original = createTeamLaunchPreparationInputSchema.parse(operation.payload);
    if (
      capture.creation.commandId !== operation.commandId ||
      capture.creation.record.contextId !== operation.contextId ||
      capture.creation.record.teamName !== original.draft.teamName
    )
      throw new Error('The original Host creation capture changed.');
    const execution = capture.execution ?? capture.creation.record;
    const required = configuredMembers(
      original.draft.savedSettings,
      original.draft.members.map((member) => ({
        name: member.name,
        settings: member.memberSettings,
      }))
    ).some((member) => gatewayModel(member.model));
    await metadataOperation(required, async () => {
      for (const row of await originalRows(operation)) {
        if (row.endedAt) continue;
        const memberId = execution.members.find(
          (member) => member.label === row.memberName
        )?.memberId;
        const member = capture.launch.members.find((member) => member.memberId === memberId);
        if (!member?.binding) continue;
        if (
          member.binding.memberId !== memberId ||
          member.binding.teamId !== execution.teamId ||
          member.binding.runId !== capture.launch.launchId
        )
          throw new Error('The original Host capture participant changed.');
        await metadata.recordHostCapture(row.id, member.binding, execution.binding.handleId);
      }
    });
  }

  async function settleBindings(row: Snapshot, original: HostTeamOperation) {
    const handleId = row.hostHandleId ?? original.handle?.handleId;
    if (!handleId) return;
    const bindings = row.hostBindings?.length
      ? row.hostBindings
      : row.hostCapturedBinding
        ? [row.hostCapturedBinding]
        : [];
    for (const binding of bindings) {
      const raw = await deps.readOperation({
        ...original,
        handle: { handleId },
        method: 'runtime.read',
        payload: { memberId: binding.memberId, expectedGeneration: binding.generation },
      });
      const value = valueOf(raw);
      if (
        record(value) &&
        value.memberId === binding.memberId &&
        value.generation === binding.generation &&
        value.phase === 'closed' &&
        value.custody === 'released' &&
        value.attached === false
      )
        await metadata.confirmHostRunsStopped(row.id, [binding]);
    }
  }

  async function reconcile(operation?: HostTeamOperation) {
    const pendingPurges = (
      (await metadataOperation(false, () => deps.feature.listPendingTeamPurgeRetirements())) ?? []
    ).filter(
      (intent) =>
        !operation ||
        (intent.ownerResourceRef === operation.ownerResourceRef &&
          intent.contextId === operation.contextId)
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
        !operation ||
        (row.host.ownerResourceRef === operation.ownerResourceRef &&
          row.host.contextId === operation.contextId)
    );
    const seen = new Set<string>();
    for (const row of pending) {
      const key = operationKey(row.host, row.host.operation);
      if (seen.has(key) || preparing.has(key)) continue;
      seen.add(key);
      try {
        const rows = await metadata.recoverHostOperation(key, row.host);
        const original = rows.find((row) => row.host.original)?.host.original;
        if (!original) continue;
        if (
          !rows.some(
            (row) =>
              row.hostDispatched &&
              (!row.endedAt || (row.hostCapturedStopped && Boolean(row.hostCapturedBinding)))
          )
        )
          continue;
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
          if (row.host.operation === 'launch') await observeLaunch(original, result, rows, true);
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
            await metadataOperation(false, () => reconcile(operation));
            return result;
          }
          const value = valueOf(result);
          if (value === undefined || value === null) {
            await metadataOperation(false, () => reconcile(operation));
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
          await metadataOperation(false, () => reconcile(operation));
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
      if (ordinary.members.some((member) => gatewayModel(member.model))) throw error;
      ordinary.current();
      deps.onRecoveryFailure?.();
      return dispatch();
    }
    if (prior.some((row) => row.host.selectionFingerprint !== fingerprint))
      throw new Error('The original Host command has a different model selection.');
    // A replay owns its original artifact and funding source. Current bindings cannot replace them.
    const replay = async () => {
      // A prior rename may have succeeded even if its durability confirmation failed.
      await metadataOperation(
        prior.some((row) => Boolean(row.gatewayUsageRef)),
        () => metadata.markHostDispatched(prior.map((row) => row.id))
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
          if (operationKind(operation.method) === 'launch')
            await observeLaunch(operation, result, prior, true);
          else await observeHostProbe(metadata, operation, result, prior);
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
        }
      : await selectHostGatewayMembers(operation, deps, readConfiguration);
    const managed =
      prior.some((row) => Boolean(row.gatewayUsageRef)) ||
      selected.members.some((member) => gatewayModel(member.model));
    let retained: Snapshot[] = [];
    const key = operationKey(operation, operationKind(operation.method));
    preparing.set(key, (preparing.get(key) ?? 0) + 1);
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
            if (!route) {
              await snapshotMember(member);
              continue;
            }
            // Provider IDs are user-controlled OpenCode configuration. The
            // reserved-looking ID shape alone is not proof of GetTok ownership:
            // require the exact saved member route receipt before treating it as paid.
            const bindings = await deps.feature.listGatewayBindings(selected.teamName);
            selected.current();
            const exactManagedBinding = bindings.find(
              (binding) =>
                binding.memberName === member.name && binding.managedModelRoute === member.model
            );
            if (!exactManagedBinding) {
              const sources = await deps.feature.listGatewayUsageSources();
              selected.current();
              if (
                bindings.some(
                  (binding) =>
                    binding.managed?.kind === 'gettok' &&
                    gatewayModel(binding.managedModelRoute)?.sourceId === route.sourceId
                ) ||
                sources.some(
                  (source) =>
                    (source.managed?.kind === 'gettok' || source.fundingSource === 'gettok') &&
                    toOpenCodeGatewayProviderId(source) === route.sourceId
                )
              )
                throw new Error('This participant no longer owns its saved gateway route.');
              await snapshotMember(member);
              continue;
            }
            if (member.provider !== 'opencode')
              throw new Error('This GetTok model requires OpenCode.');
            await deps.assertArtifactOwner?.(operation);
            selected.current();
            const connection = await deps.feature.resolveMemberConnection(
              selected.teamName,
              member.name,
              route.modelId
            );
            selected.current();
            if (!connection)
              throw new Error('This participant no longer owns its saved gateway route.');
            const artifact = buildOpenCodeGatewayArtifactConfigureInput(connection);
            if (!artifact || buildOpenCodeGatewayModelRoute(artifact.input) !== member.model)
              throw new Error('This participant no longer owns its saved gateway route.');
            await snapshotMember(member, connection);
            await deps.feature.markRuntimeArtifactActive(connection.gatewayUsageRef);
            await deps.connector.configureGatewayProvider(artifact.input, artifact.target);
            await deps.assertArtifactOwner?.(operation);
            selected.current();
          }
        } catch (error) {
          await Promise.allSettled(
            ids.map((id) => metadata.abortUnspawnedLaunch(id, 'undispatched-only'))
          );
          throw error;
        }
        selected.current();
        const dispatchIds = [...ids, ...retained.map((row) => row.id)];
        if (
          dispatchIds.length &&
          !(await metadataOperation(managed, async () => {
            await metadata.markHostDispatched(dispatchIds);
            return true;
          }))
        )
          ids.length = 0;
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
            await Promise.allSettled(
              ids.map((id) => metadata.abortUnspawnedLaunch(id, 'not-dispatched'))
            );
          throw error;
        }
        if (
          !prior.some((row) => row.hostDispatched) &&
          record(result) &&
          result.ok === false &&
          result.outcome === 'not-dispatched'
        )
          await Promise.allSettled(
            ids.map((id) => metadata.abortUnspawnedLaunch(id, 'not-dispatched'))
          );
        await metadataOperation(managed, async () => {
          const rows = ids.length ? await originalRows(operation) : [];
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
          await metadataOperation(false, () => reconcile(operation));
        return result;
      };
      return await deps.configurationOperation(selected.teamName, () =>
        managed ? metadata.withHostPreparation(key, execute) : execute()
      );
    } finally {
      const remaining = preparing.get(key)! - 1;
      if (remaining) preparing.set(key, remaining);
      else preparing.delete(key);
    }
  };
  return { operations: withHostRosterBindingRetirement(operations, deps), reconcile };
}
