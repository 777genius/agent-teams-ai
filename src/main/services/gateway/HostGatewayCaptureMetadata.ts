import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

import type { GatewayHostRunBinding, GatewayLaunchSnapshot } from './GatewayRunMetadataStore';

export const captureHostBinding = (binding: GatewayHostRunBinding): GatewayHostRunBinding => ({
  backendId: binding.backendId,
  teamId: binding.teamId,
  runId: binding.runId,
  memberId: binding.memberId,
  generation: binding.generation,
});

export function captureHostRetryAttemptId(value: unknown): string {
  if (typeof value !== 'string' || !value || value.trim() !== value || value.length > 256)
    throw new Error('Invalid Host retry attempt identity.');
  return value;
}

/** Each execution of one logical roster command keeps its own immutable binding receipt. */
export function recordHostCaptureMetadata(
  snapshots: GatewayLaunchSnapshot[],
  id: string,
  binding: GatewayHostRunBinding,
  handleId: string
): void {
  const original = snapshots.find((entry) => entry.id === id);
  if (!original?.host || original.host.operation !== 'launch')
    throw new Error('The original Host gateway launch was not found.');
  const sameCommand = (row: GatewayLaunchSnapshot) =>
    row.host?.ownerResourceRef === original.host!.ownerResourceRef &&
    row.host?.contextId === original.host!.contextId &&
    row.host?.commandId === original.host!.commandId &&
    row.host?.operation === original.host!.operation;
  const sameParticipant = (row: GatewayLaunchSnapshot) =>
    sameCommand(row) && row.memberName === original.memberName;
  const existing = snapshots.find((row) => sameParticipant(row) && row.hostHandleId === handleId);
  if (existing) {
    if (existing.hostCapturedBinding && !isDeepStrictEqual(existing.hostCapturedBinding, binding))
      throw new Error('The original Host capture changed.');
    existing.hostCapturedBinding = binding;
    return;
  }
  if (original.hostHandleId && original.hostHandleId !== handleId) {
    const operation = snapshots.find((row) => sameCommand(row) && row.host?.original)?.host
      ?.original;
    if (
      operation?.method !== 'team.roster.replace' ||
      !original.hostCapturedBinding ||
      !original.hostDispatched ||
      !original.hostDispatchId ||
      original.endedAt ||
      snapshots.some(
        (row) => row.hostCapturedBinding && isDeepStrictEqual(row.hostCapturedBinding, binding)
      )
    )
      throw new Error('The original Host capture changed.');
    snapshots.push({
      id: randomUUID(),
      teamName: original.teamName,
      memberName: original.memberName,
      providerId: original.providerId,
      gatewayUsageRef: original.gatewayUsageRef,
      fundingSource: original.fundingSource,
      startedAt: original.startedAt,
      runs: [],
      host: structuredClone(original.host),
      hostDispatched: true,
      hostDispatchId: original.hostDispatchId,
      hostHandleId: handleId,
      hostCapturedBinding: binding,
    });
    return;
  }
  if (original.hostCapturedBinding && !isDeepStrictEqual(original.hostCapturedBinding, binding))
    throw new Error('The original Host capture changed.');
  original.hostHandleId = handleId;
  original.hostCapturedBinding = binding;
}
