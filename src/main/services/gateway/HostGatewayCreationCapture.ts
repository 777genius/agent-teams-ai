import {
  createTeamLaunchCaptureResultSchema,
  createTeamLaunchPreparationInputSchema,
} from '@agent-teams/legacy-agent-host/team-registry/create-launch-contracts';

import { configuredHostGatewayMembers as configuredMembers } from './HostGatewayModelSelection';

import type {
  GatewayHostCorrelation,
  GatewayLaunchSnapshot,
  GatewayRunMetadataStore,
} from './GatewayRunMetadataStore';
import type { HostGatewayMember } from './HostGatewayModelSelection';
import type { createHostMetadataOperation } from './HostGatewayPreparationCleanup';
import type { HostTeamOperation } from '@features/agent-backend/main';

/** The existing preparation owns source classification through durable Host capture. */
export function createHostCreationCaptureObserver(deps: {
  metadata: Pick<GatewayRunMetadataStore, 'recordHostCapture'>;
  metadataOperation: ReturnType<typeof createHostMetadataOperation>;
  originalRows(
    operation: HostTeamOperation
  ): Promise<(GatewayLaunchSnapshot & { host: GatewayHostCorrelation })[]>;
  /** `created` lists the logical and execution handles this original creation published. */
  required(
    operation: HostTeamOperation,
    members: readonly HostGatewayMember[],
    created: readonly string[]
  ): Promise<boolean>;
}) {
  return async (operation: HostTeamOperation, result: unknown) => {
    const capture = createTeamLaunchCaptureResultSchema.parse(result);
    const original = createTeamLaunchPreparationInputSchema.parse(operation.payload);
    if (
      capture.creation.commandId !== operation.commandId ||
      capture.creation.record.contextId !== operation.contextId ||
      capture.creation.record.teamName !== original.draft.teamName
    )
      throw new Error('The original Host creation capture changed.');
    const execution = capture.execution ?? capture.creation.record;
    const required = await deps.required(
      operation,
      configuredMembers(
        original.draft.savedSettings,
        original.draft.members.map((member) => ({
          name: member.name,
          settings: member.memberSettings,
        }))
      ),
      [...new Set([capture.creation.record.binding.handleId, execution.binding.handleId])]
    );
    await deps.metadataOperation(required, async () => {
      for (const row of await deps.originalRows(operation)) {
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
        await deps.metadata.recordHostCapture(row.id, member.binding, execution.binding.handleId);
      }
    });
  };
}
