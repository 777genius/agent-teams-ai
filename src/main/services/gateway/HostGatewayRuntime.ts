import { createHash } from 'node:crypto';

import { modelSelectionSchema } from '@agent-teams/legacy-agent-host/team/contracts';
import {
  teamModelProbeSelectionSchema,
} from '@agent-teams/legacy-agent-host/team-host/readiness';
import {
  createTeamLaunchCaptureResultSchema,
  createTeamLaunchPreparationInputSchema,
  createTeamLaunchPreparationSnapshotSchema,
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
} from '@features/gateway-provider/main';
import { normalizeOptionalTeamProviderId } from '@shared/utils/teamProvider';

import { hostGatewayRunId } from './GatewayRunMetadataStore';
import {
  configuredHostGatewayMembers as configuredMembers,
  gatewayModel,
} from './HostGatewayModelSelection';
import {
  createHostGatewayTeamOwnership,
  createRosterCaptureObserver,
  observeHostRosterLaunch,
  readHostLaunchConfiguration,
  selectHostRosterMembers,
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
  | 'recordHostRuns'
  | 'recordHostCapture'
  | 'confirmHostRunsStopped'
  | 'confirmLaunchStopped'
  | 'abortUnspawnedLaunch'
>;
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const valueOf = (value: unknown): unknown =>
  record(value) && value.ok === true ? value.value : undefined;
const digest = (value: unknown): string =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');
const operationKind = (method: string): GatewayHostCorrelation['operation'] =>
  method.startsWith('team.creation.probe.') || method === 'team.creation.prepare'
    ? 'creation-probe'
    : method.startsWith('team.launch.probe.')
      ? 'member-probe'
      : 'launch';

/** App-shell translation only. Existing Host owners admit, launch, replay and stop native work. */
export function createHostGatewayRuntime(deps: {
  feature: Pick<
    GatewayProviderFeatureFacade,
    | 'resolveMemberConnection'
    | 'markRuntimeArtifactActive'
    | 'retireTeamGatewayBindings'
    | 'retireMemberGatewayBindings'
    | 'listGatewayUsageSources'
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

  async function selectedMembers(operation: HostTeamOperation) {
    if (!operation.handle) {
      const input = createTeamLaunchPreparationInputSchema.parse(operation.payload);
      if (input.draft.contextId !== operation.contextId)
        throw new Error('Host creation ownership changed.');
      const reads = await deps.captureHost();
      if (!reads || reads.contextId !== operation.contextId || reads.unavailableOwners.length)
        throw new Error('Host creation ownership is unavailable.');
      return {
        teamName: input.draft.teamName,
        members: configuredMembers(
          input.draft.savedSettings,
          input.draft.members.map((member) => ({
            name: member.name,
            settings: member.memberSettings,
          }))
        ),
        current: () => reads.assertCurrent(),
        savedOnly: false,
      };
    }
    const reads = await deps.captureHost();
    if (!reads || reads.contextId !== operation.contextId || reads.unavailableOwners.length)
      throw new Error('Host team ownership is unavailable.');
    const selection = hostTeamSelectionKey(operation.handle.handleId);
    const connection = reads.connection(selection);
    if (connection.ownerResourceRef !== operation.ownerResourceRef)
      throw new Error('The original Host owner changed.');
    const logical = reads.logicalConnection(connection);
    const ownership = createHostGatewayTeamOwnership(async () => reads);
    const resolved = await ownership.resolveTeamName(selection);
    const teamName = resolved.teamName;
    const saved = await reads.observeSavedConfiguration(
      hostTeamSelectionKey(logical.handle.handleId)
    );
    const current = () => {
      reads.assertCurrent();
      saved.assertCurrent();
      resolved.assertCurrent();
    };
    let members = configuredMembers(
      saved.configuration.savedSettings!,
      saved.configuration.members.filter((member) => member.role !== 'lead')
    );
    members[0].memberId = saved.configuration.members.find(
      (member) => member.role === 'lead'
    )?.memberId;
    let savedOnly = false;
    if (operation.method === 'team.launch.probe.start') {
      const probe = teamModelProbeSelectionSchema.parse(operation.payload);
      const prior = members.find((member) => member.memberId === probe.memberId);
      const name = probe.draft
        ? probe.draft.target.kind === 'lead'
          ? 'team-lead'
          : probe.draft.target.name
        : prior?.name;
      if (!name) throw new Error('The original Host participant is unavailable.');
      members = [
        {
          name,
          memberId: probe.memberId,
          model: probe.model === '__provider_default__' ? prior?.model : probe.model,
          provider: probe.draft?.providerId ?? prior?.provider,
        },
      ];
    } else if (operation.method === 'team.roster.replace') {
      ({ members, savedOnly } = await selectHostRosterMembers(
        reads,
        operation,
        members,
        saved.configuration.savedSettings!,
        readConfiguration,
        deps.readOperation
      ));
    } else if (operation.method !== 'team.launch.capture') {
      const captured = await readConfiguration(operation);
      if (!captured) throw new Error('The original Host launch is unavailable.');
      const payload = record(operation.payload) ? operation.payload : {};
      const configuration = record(payload.configuration) ? payload.configuration : undefined;
      const choices = Array.isArray(configuration?.members) ? configuration.members : [];
      const selectedIds = Array.isArray(payload.memberIds) ? payload.memberIds : undefined;
      members = captured.view.members
        .filter(
          (member) =>
            (typeof payload.memberId !== 'string' || member.memberId === payload.memberId) &&
            (!selectedIds || selectedIds.includes(member.memberId))
        )
        .map((member): Member => {
          const choice = choices.find(
            (choice) => record(choice) && choice.memberId === member.memberId
          );
          const model =
            record(choice) && choice.model !== undefined
              ? modelSelectionSchema.parse(choice.model)
              : (member.selected?.qualifiedModel ?? member.selected?.model);
          const binding = captured.launch.members.find(
            (row) => row.memberId === member.memberId
          )?.binding;
          if (
            operation.method === 'runtime.restore' &&
            (!binding || binding.generation !== payload.expectedGeneration)
          )
            throw new Error('The original Host restore generation changed.');
          return {
            name: member.label,
            memberId: member.memberId,
            provider: member.selected?.provider,
            model,
            ...(binding ? { expectedBinding: binding } : {}),
          };
        });
    }
    current();
    return { teamName, members, current, savedOnly };
  }

  async function observeProbe(
    operation: HostTeamOperation,
    result: unknown,
    rows: readonly Snapshot[]
  ) {
    if (!rows.length) return;
    const method =
      operationKind(operation.method) === 'creation-probe'
        ? 'team.creation.prepare'
        : 'team.launch.probe.start';
    const fingerprint = digest({ handle: operation.handle, method, payload: operation.payload });
    if (rows.some((row) => row.host.selectionFingerprint !== fingerprint)) return;
    if (operationKind(operation.method) === 'creation-probe') {
      const parsed = createTeamLaunchPreparationSnapshotSchema.safeParse(result);
      if (!parsed.success || parsed.data.preparationId !== operation.commandId) return;
      for (const row of rows) {
        const probe = parsed.data.probes.find((probe) => probe.memberName === row.memberName);
        if (probe && ['completed', 'cancelled'].includes(probe.phase))
          await metadata.confirmLaunchStopped(row.id);
      }
      return;
    }
    const value = valueOf(result),
      input = teamModelProbeSelectionSchema.parse(operation.payload);
    if (
      !record(value) ||
      value.commandId !== operation.commandId ||
      value.memberId !== input.memberId ||
      value.launchId !== input.launchId ||
      value.rosterRevision !== input.rosterRevision ||
      value.model !== input.model
    )
      return;
    if (value.phase === 'completed' || value.phase === 'cancelled')
      for (const row of rows) await metadata.confirmLaunchStopped(row.id);
  }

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
        launch = (await readConfiguration(operation))?.launch;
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
    for (const row of rows) {
      if (row.endedAt) continue;
      // A launch read from a different start command is not evidence for this command.
      if (
        row.host.original?.method === 'team.launch.start' &&
        launch.admission?.commandId !== row.host.commandId
      )
        continue;
      const memberId =
        row.host.memberId ?? names.find((member) => member.name === row.memberName)?.memberId;
      const member = launch.members.find((member) => member.memberId === memberId);
      if (member?.attempt.noAllocation && ['failed', 'skipped'].includes(member.attempt.status)) {
        await metadata.abortUnspawnedLaunch(row.id, 'no-allocation');
        continue;
      }
      if (!member?.binding) continue;
      const binding = member.binding;
      if (binding.memberId !== member.memberId || binding.runId !== launch.launchId) continue;
      const known = row.hostBindings ?? [];
      if (
        known.length &&
        !known.some((value) => hostGatewayRunId(value) === hostGatewayRunId(binding))
      )
        continue;
      if (selectedGeneration && binding.generation !== selectedGeneration) continue;
      const expected = row.host.expectedBinding ?? row.hostCapturedBinding;
      if (
        expected &&
        !selectedGeneration &&
        hostGatewayRunId(expected) !== hostGatewayRunId(binding)
      )
        continue;
      // Current launch reads are not original generation receipts. Missing evidence keeps the hold.
      if (recovery && !known.length && !expected && !selectedGeneration) continue;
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
    const pending = (await metadata.readPendingHostLaunches()).filter(
      (row) =>
        !operation ||
        (row.host.ownerResourceRef === operation.ownerResourceRef &&
          row.host.contextId === operation.contextId)
    );
    const seen = new Set<string>();
    for (const row of pending) {
      const key = digest([
        row.host.ownerResourceRef,
        row.host.contextId,
        row.host.operation,
        row.host.commandId,
      ]);
      if (seen.has(key) || preparing.has(key)) continue;
      seen.add(key);
      try {
        const rows = await metadata.readHostOperation(
          row.host.ownerResourceRef,
          row.host.contextId,
          row.host.operation,
          row.host.commandId
        );
        const original = rows.find((row) => row.host.original)?.host.original;
        if (!original) continue;
        for (const snapshot of rows)
          if (!snapshot.hostDispatched)
            await metadata.abortUnspawnedLaunch(snapshot.id, 'undispatched-only');
        if (!rows.some((row) => row.hostDispatched && !row.endedAt)) continue;
        try {
          const expected = rows[0]?.host.expectedBinding;
          const result = await deps.readOperation(
            original.method === 'runtime.restore' && expected
              ? {
                  ...original,
                  method: 'team.launch.restorations.read',
                  payload: { launchId: expected.runId },
                }
              : original
          );
          if (row.host.operation === 'launch') await observeLaunch(original, result, rows, true);
          else await observeProbe(original, result, rows);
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
    if (operation.method === 'team.lifecycle.purge' && operation.handle) {
      const reads = await deps.captureHost();
      if (!reads || reads.contextId !== operation.contextId || reads.unavailableOwners.length)
        throw new Error('Host purge ownership is unavailable.');
      const selection = hostTeamSelectionKey(operation.handle.handleId);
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
          const result = await dispatch(),
            value = valueOf(result);
          if (value !== undefined) {
            const receipt = projectTeamLifecycle(value, operation.method, operation.commandId);
            if (receipt?.kind === 'team_purge' && receipt.phase === 'deleted')
              await deps.feature.retireTeamGatewayBindings(owner.teamName, () =>
                reads.assertCurrent()
              );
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
      if (operation.method === 'team.roster.lookup') {
        const lookupPayload = record(operation.payload) ? operation.payload : undefined;
        const expected =
          lookupPayload && record(lookupPayload.expected) ? lookupPayload.expected : undefined;
        if (expected) {
          const original: HostTeamOperation = {
            ...operation,
            method: 'team.roster.replace',
            payload: expected as HostTeamOperation['payload'],
          };
          const selected = await selectedMembers(original);
          return dispatch(
            createRosterCaptureObserver(
              selected.members,
              () => originalRows(original),
              metadata,
              selected.current,
              deps.onRecoveryFailure
            )
          );
        }
      }
      const result = await dispatch();
      if (operation.method === 'team.creation.capture')
        await observeCreationCapture(operation, result);
      else if (
        operation.method.includes('.probe.read') ||
        operation.method.includes('.probe.cancel')
      )
        await metadataOperation(false, async () =>
          observeProbe(operation, result, await originalRows(operation))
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
      const ordinary = await selectedMembers(operation);
      if (ordinary.members.some((member) => gatewayModel(member.model))) throw error;
      ordinary.current();
      deps.onRecoveryFailure?.();
      return dispatch();
    }
    if (prior.some((row) => row.host.selectionFingerprint !== fingerprint))
      throw new Error('The original Host command has a different model selection.');
    // A replay owns its original artifact and funding source. Current bindings cannot replace them.
    const replay = async () => {
      const result = await dispatch();
      await metadataOperation(
        prior.some((row) => Boolean(row.gatewayUsageRef)),
        async () => {
          if (operationKind(operation.method) === 'launch')
            await observeLaunch(operation, result, prior, true);
          else await observeProbe(operation, result, prior);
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
      : await selectedMembers(operation);
    const managed =
      prior.some((row) => Boolean(row.gatewayUsageRef)) ||
      selected.members.some((member) => gatewayModel(member.model));
    let retained: Snapshot[] = [];
    const key = operationKey(operation, operationKind(operation.method));
    preparing.set(key, (preparing.get(key) ?? 0) + 1);
    try {
      return await deps.configurationOperation(selected.teamName, async () => {
        // A queued retry may now own an already-dispatched original command.
        prior = (await metadataOperation(managed, () => originalRows(operation))) ?? prior;
        if (prior.some((row) => row.host.selectionFingerprint !== fingerprint))
          throw new Error('The original Host command has a different model selection.');
        if (prior.length && prior.every((row) => row.hostDispatched)) return replay();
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
            [...(row.hostBindings ?? []), row.hostCapturedBinding, row.host.expectedBinding].flatMap(
              (binding) => (binding ? [hostGatewayRunId(binding)] : [])
            )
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
        if (
          ids.length &&
          !(await metadataOperation(managed, async () => {
            await metadata.markHostDispatched(ids);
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
            await Promise.all(ids.map((id) => metadata.abortUnspawnedLaunch(id, 'not-dispatched')));
          throw error;
        }
        if (
          !prior.some((row) => row.hostDispatched) &&
          record(result) &&
          result.ok === false &&
          result.outcome === 'not-dispatched'
        )
          await Promise.all(ids.map((id) => metadata.abortUnspawnedLaunch(id, 'not-dispatched')));
        await metadataOperation(managed, async () => {
          const rows = ids.length ? await originalRows(operation) : [];
          if (operationKind(operation.method) === 'launch')
            await observeLaunch(operation, result, rows);
          else await observeProbe(operation, result, rows);
        });
        for (const retainedRow of retained)
          await settleBindings(retainedRow, operation).catch(() => deps.onRecoveryFailure?.());
        if (
          operation.method === 'team.roster.replace' ||
          operation.method === 'team.member.action.execute'
        )
          await metadataOperation(managed, () => reconcile(operation));
        return result;
      });
    } finally {
      const remaining = preparing.get(key)! - 1;
      if (remaining) preparing.set(key, remaining);
      else preparing.delete(key);
    }
  };
  return { operations: withHostRosterBindingRetirement(operations, deps), reconcile };
}
