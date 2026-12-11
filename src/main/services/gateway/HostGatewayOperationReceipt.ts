import { createHash } from 'node:crypto';

import { teamModelProbeSelectionSchema } from '@agent-teams/legacy-agent-host/team-host/readiness';
import {
  createTeamLaunchPreparationInputSchema,
  createTeamLaunchSubmitResultSchema,
  launchSummarySchema,
} from '@agent-teams/legacy-agent-host/team-registry/create-launch-contracts';
import { createTeamLaunchPreparationSnapshotSchema } from '@agent-teams/legacy-agent-host/team-registry/create-launch-contracts';
import { readMemberActionView } from '@features/agent-backend/contracts';
import { projectLaunchRestorations } from '@features/agent-backend/main';

import { hostGatewayRunId } from './GatewayRunMetadataStore';

import type {
  GatewayHostCorrelation,
  GatewayLaunchSnapshot,
  GatewayRunMetadataStore,
} from './GatewayRunMetadataStore';
import type { readHostLaunchConfiguration } from './HostGatewayTeamOwnership';
import type { HostTeamOperation } from '@features/agent-backend/main';

type Snapshot = GatewayLaunchSnapshot & { host: GatewayHostCorrelation };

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

export { digest, operationKind, record, valueOf };

export async function observeHostProbe(
  metadata: Pick<GatewayRunMetadataStore, 'confirmLaunchStopped'>,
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
      const terminal = probe && ['completed', 'cancelled'].includes(probe.phase);
      if (terminal) await metadata.confirmLaunchStopped(row.id);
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

/** Read only each retained exact generation; an unrelated current runtime cannot release it. */
export async function settleHostBindings(
  metadata: Pick<GatewayRunMetadataStore, 'confirmHostRunsStopped'>,
  readOperation: (operation: HostTeamOperation) => Promise<unknown>,
  row: Snapshot,
  original: HostTeamOperation
): Promise<void> {
  const handleId = row.hostHandleId ?? original.handle?.handleId;
  if (!handleId) return;
  const bindings = row.hostBindings?.length
    ? row.hostBindings
    : row.hostCapturedBinding
      ? [row.hostCapturedBinding]
      : [];
  for (const binding of bindings) {
    const raw = await readOperation({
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

export function createHostLaunchObserver(
  metadata: Pick<GatewayRunMetadataStore, 'recordHostRuns' | 'abortUnspawnedLaunch'>,
  readConfiguration: ReturnType<typeof readHostLaunchConfiguration>,
  observeRoster: (
    operation: HostTeamOperation,
    result: unknown,
    rows: readonly Snapshot[]
  ) => Promise<void>
) {
  async function observeLaunch(
    operation: HostTeamOperation,
    result: unknown,
    rows: readonly Snapshot[],
    recovery = false
  ) {
    if (operation.method === 'team.roster.replace') return observeRoster(operation, result, rows);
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
      if (
        (operation.method === 'team.launch.retry' &&
          (typeof payload.attemptId !== 'string' ||
            memberId === undefined ||
            !Array.isArray(payload.memberIds) ||
            !payload.memberIds.includes(memberId) ||
            member?.attempt.attemptId !== payload.attemptId)) ||
        (row.hostRetryAttemptId !== undefined &&
          member?.attempt.attemptId !== row.hostRetryAttemptId)
      )
        continue;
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

  return observeLaunch;
}
