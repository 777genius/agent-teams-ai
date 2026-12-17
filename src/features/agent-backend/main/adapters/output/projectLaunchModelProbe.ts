import {
  LAUNCH_EVIDENCE_MAX_MS,
  PURPOSE_PROBE_MAX_MS,
} from '@agent-teams/legacy-agent-host/management/readiness-epoch';

import type {
  BackendLaunchModelProbe,
  BackendLaunchModelProbeStatus,
} from '../../../contracts/launch';
import type { BackendOperationRequest } from '../../../contracts/operations';

/** Clock slack between the Host deadline and this read. */
const PROBE_EXPIRY_SLACK_MS = 15_000;

/** Only application scope and finite model observations cross the Desktop boundary. */
export function projectLaunchModelProbe(
  raw: unknown,
  request: BackendOperationRequest
): BackendLaunchModelProbe | null {
  if (raw === null && request.operation === 'team.launch.probe.read') return null;
  if (
    !raw ||
    typeof raw !== 'object' ||
    Array.isArray(raw) ||
    Buffer.byteLength(JSON.stringify(raw)) > 8192 ||
    !request.operation.startsWith('team.launch.probe.') ||
    !('model' in request.payload)
  )
    throw new Error('Invalid launch model probe');
  const value = raw as Record<string, unknown>,
    input = request.payload;
  for (const key of ['launchId', 'rosterRevision', 'memberId', 'model'] as const)
    if (value[key] !== input[key]) throw new Error('Wrong launch model probe');
  if (
    value.commandId !== request.commandId ||
    !['running', 'completed', 'cancelled', 'held'].includes(String(value.phase)) ||
    typeof value.ok !== 'boolean' ||
    (value.ok && value.phase !== 'completed') ||
    !Number.isSafeInteger(value.expiresAt) ||
    Number(value.expiresAt) < 1 ||
    // A held projection can retain a completed original's evidence cutoff without granting readiness.
    Number(value.expiresAt) >
      Date.now() +
        (value.phase === 'completed' || value.phase === 'held'
          ? LAUNCH_EVIDENCE_MAX_MS
          : PURPOSE_PROBE_MAX_MS) +
        PROBE_EXPIRY_SLACK_MS
  )
    throw new Error('Invalid launch model probe');
  const result: BackendLaunchModelProbe = {
    commandId: request.commandId,
    launchId: input.launchId,
    rosterRevision: input.rosterRevision,
    ...(input.projectPath === undefined ? {} : { projectPath: input.projectPath }),
    memberId: input.memberId,
    model: input.model,
    ...(input.draft === undefined ? {} : { draft: input.draft }),
    phase: value.phase as BackendLaunchModelProbe['phase'],
    ok: value.ok && Number(value.expiresAt) > Date.now(),
    expiresAt: Number(value.expiresAt),
  };
  if (value.effort !== undefined) {
    if (
      !['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'].includes(
        String(value.effort)
      )
    )
      throw new Error('Invalid probe effort');
    result.effort = value.effort as BackendLaunchModelProbe['effort'];
  }
  if (value.context !== undefined) {
    if (value.context !== 'model-default' && value.context !== 'one-million')
      throw new Error('Invalid probe context');
    result.context = value.context;
  }
  if (
    (input.effort !== undefined && result.effort !== input.effort) ||
    (input.context !== undefined && result.context !== input.context)
  )
    throw new Error('Wrong launch model probe selection');
  return result;
}

/**
 * A waiting status crosses only its own command and a running flag. Phase, ok and expiry are never
 * accepted here, so it cannot be mistaken for the outcome the full read projects.
 */
export function projectLaunchModelProbeStatus(
  raw: unknown,
  request: BackendOperationRequest
): BackendLaunchModelProbeStatus {
  if (
    request.operation !== 'team.launch.probe.status' ||
    !raw ||
    typeof raw !== 'object' ||
    Array.isArray(raw) ||
    Object.keys(raw).length !== 2
  )
    throw new Error('Invalid launch model probe status');
  const value = raw as Record<string, unknown>;
  if (value.commandId !== request.commandId || typeof value.running !== 'boolean')
    throw new Error('Invalid launch model probe status');
  return { commandId: request.commandId, running: value.running };
}
