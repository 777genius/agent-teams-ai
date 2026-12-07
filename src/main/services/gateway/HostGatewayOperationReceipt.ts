import { createHash } from 'node:crypto';

import { teamModelProbeSelectionSchema } from '@agent-teams/legacy-agent-host/team-host/readiness';
import { createTeamLaunchPreparationSnapshotSchema } from '@agent-teams/legacy-agent-host/team-registry/create-launch-contracts';

import type {
  GatewayHostCorrelation,
  GatewayLaunchSnapshot,
  GatewayRunMetadataStore,
} from './GatewayRunMetadataStore';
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

export { record, valueOf, digest, operationKind };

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
      // Host cancellation retires same-context pending preparations before
      // returning not-started. Ordinary prepare/read can still advance them.
      const terminal =
        probe &&
        (['completed', 'cancelled'].includes(probe.phase) ||
          (operation.method === 'team.creation.probe.cancel' && probe.phase === 'not-started'));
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
