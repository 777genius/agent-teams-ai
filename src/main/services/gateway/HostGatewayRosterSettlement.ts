import { createHash } from 'node:crypto';

import { stableJson } from '@agent-teams/legacy-agent-host/team/command-proof';
import { parseLiveRosterResponse } from '@agent-teams/legacy-agent-host/team-host/readiness';
import { hostTeamSelectionKey } from '@features/agent-backend/contracts';
import { toOpenCodeGatewayProviderId } from '@features/gateway-provider/main';

import { hostGatewayRunId } from './GatewayRunMetadataStore';

import type {
  GatewayHostCorrelation,
  GatewayLaunchSnapshot,
  GatewayRunMetadataStore,
} from './GatewayRunMetadataStore';
import type { CaptureHostTeamReads, HostTeamOperation } from '@features/agent-backend/main';

/** Release only the original uncontinued capture after Host's durable rejection. */
export async function settleUncontinuedHostRoster(
  operation: HostTeamOperation,
  raw: unknown,
  rows: readonly (GatewayLaunchSnapshot & { host: GatewayHostCorrelation })[],
  deps: {
    captureHost: CaptureHostTeamReads;
    metadata: Pick<GatewayRunMetadataStore, 'abortUnspawnedLaunch'>;
  }
): Promise<boolean> {
  let result: ReturnType<typeof parseLiveRosterResponse>;
  try {
    result = parseLiveRosterResponse(raw);
  } catch {
    return false;
  }
  if (
    result.ok ||
    result.outcome !== 'rejected' ||
    !result.uncontinuedCapture?.runtimeBinding ||
    !operation.handle
  )
    return false;
  const capture = result.uncontinuedCapture,
    binding = capture.runtimeBinding!;
  const payload = operation.payload as { expectedRevision?: unknown };
  const requestDigest = createHash('sha256')
    .update(stableJson({ commandId: operation.commandId, payload: operation.payload }))
    .digest('hex');
  const reads = await deps.captureHost();
  if (!reads || reads.contextId !== operation.contextId || reads.unavailableOwners.length)
    return false;
  const original = reads.connection(hostTeamSelectionKey(operation.handle.handleId));
  if (original.ownerResourceRef !== operation.ownerResourceRef) return false;
  const project = result.projectDefinition;
  if (
    project
      ? project.logicalCommandId !== operation.commandId ||
        project.logicalHandleId !== operation.handle.handleId ||
        !reads.matchesNativeTeam(original, project.logicalTeamId) ||
        project.logicalExpectedRevision !== payload.expectedRevision ||
        project.logicalRequestDigest !== requestDigest
      : capture.commandId !== operation.commandId ||
        !reads.matchesNativeTeam(original, capture.teamId) ||
        capture.expectedRevision !== payload.expectedRevision ||
        capture.requestDigest !== requestDigest
  )
    return false;
  const executions = reads.bindings.filter(
    (entry) =>
      entry.ownerResourceRef === original.ownerResourceRef &&
      reads.logicalConnection(entry).handle.handleId ===
        reads.logicalConnection(original).handle.handleId &&
      reads.matchesNativeTeam(entry, capture.teamId)
  );
  if (executions.length !== 1) return false;
  const execution = executions[0]!;
  for (const row of rows) {
    if (
      row.memberName !== capture.target.name ||
      !row.hostDispatched ||
      row.endedAt ||
      row.runs.length ||
      row.host.commandId !== operation.commandId ||
      row.host.ownerResourceRef !== operation.ownerResourceRef ||
      row.host.contextId !== operation.contextId
    )
      continue;
    if (
      row.hostCapturedBinding
        ? row.hostHandleId !== execution.handle.handleId ||
          hostGatewayRunId(row.hostCapturedBinding) !== hostGatewayRunId(binding)
        : row.hostHandleId !== undefined && row.hostHandleId !== execution.handle.handleId
    )
      continue;
    if (
      row.gatewayUsageRef &&
      (capture.target.provider !== 'opencode' ||
        capture.target.modelProviderId !==
          toOpenCodeGatewayProviderId({
            teamName: row.teamName,
            memberName: row.memberName,
            gatewayUsageRef: row.gatewayUsageRef,
          }))
    )
      continue;
    reads.assertCurrent();
    await deps.metadata.abortUnspawnedLaunch(
      row.id,
      'uncontinued',
      row.hostDispatchId,
      row.hostCapturedBinding
        ? { binding: row.hostCapturedBinding, handleId: row.hostHandleId }
        : null
    );
  }
  reads.assertCurrent();
  return true;
}
