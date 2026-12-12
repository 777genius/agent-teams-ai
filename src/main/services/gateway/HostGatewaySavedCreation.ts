import {
  createTeamRegistryPayloadSchema,
  teamRegistryReceiptSchema,
} from '@agent-teams/legacy-agent-host/team-registry/contracts';
import { hostTeamSelectionKey, isHostTeamSelectionKey } from '@features/agent-backend/contracts';
import { BackendRoutingError, HostClientError } from '@features/agent-backend/main';
import { getManagedModelRoute } from '@features/gateway-provider/main';

import {
  configuredHostGatewayMembers,
  gatewayModel,
  isManagedHostModel,
} from './HostGatewayModelSelection';
import { record } from './HostGatewayOperationReceipt';

import type { HostTeamOperation, HostTeamOperationIntegration } from '@features/agent-backend/main';
import type { GatewayProviderFeatureFacade } from '@features/gateway-provider/main';

/** Save-only creation owns its exact funding receipt before Host can publish a team. */
export function withHostGatewaySavedCreation(
  run: HostTeamOperationIntegration,
  deps: {
    feature: Pick<
      GatewayProviderFeatureFacade,
      'readGatewayRetirementSnapshot' | 'retainHostTeamCreation' | 'forgetHostTeamCreation'
    >;
    configurationOperation<T>(teamName: string, work: () => Promise<T>): Promise<T>;
    readOperation(operation: HostTeamOperation): Promise<unknown>;
    onRecoveryFailure?(): void;
  }
): HostTeamOperationIntegration {
  return async (operation, dispatch) => {
    if (operation.method !== 'team.registry.create') return run(operation, dispatch);
    const payload = createTeamRegistryPayloadSchema.parse(operation.payload);
    if (operation.handle || payload.contextId !== operation.contextId)
      throw new Error('The original Host creation owner changed.');
    const members = configuredHostGatewayMembers(
      payload.savedSettings,
      payload.members.map((member) => ({ name: member.name, settings: member.memberSettings }))
    );
    if (!members.some((member) => member.provider === 'opencode' && gatewayModel(member.model)))
      return run(operation, dispatch);
    return deps.configurationOperation(payload.teamName, async () => {
      const snapshot = await deps.feature.readGatewayRetirementSnapshot();
      const selected = members.filter(
        (member) =>
          member.provider === 'opencode' && isManagedHostModel(member.model, snapshot.sources)
      );
      const committed = selected.flatMap((member) =>
        snapshot.sources.filter(
          (source) =>
            source.teamName === payload.teamName &&
            source.memberName === member.name &&
            getManagedModelRoute(source) === member.model &&
            isHostTeamSelectionKey(source.ownershipSelection ?? '')
        )
      );
      if (committed.length) {
        const original = teamRegistryReceiptSchema.parse(await deps.readOperation(operation));
        if (
          original.commandId !== operation.commandId ||
          original.phase !== 'published' ||
          original.record.contextId !== operation.contextId ||
          original.record.teamName !== payload.teamName ||
          original.record.projectContext ||
          committed.some(
            (source) =>
              source.ownershipSelection !== hostTeamSelectionKey(original.record.binding.handleId)
          )
        )
          throw new Error('The original saved Host creation owner changed.');
      }
      const receipts = selected.flatMap((member) => {
        const source = snapshot.sources.find(
          (entry) =>
            entry.teamName === payload.teamName &&
            entry.memberName === member.name &&
            getManagedModelRoute(entry) === member.model
        );
        if (source && committed.includes(source)) return [];
        if (
          source?.hostCreation?.ownerResourceRef === operation.ownerResourceRef &&
          source.hostCreation.contextId === operation.contextId &&
          source.hostCreation.commandId === operation.commandId &&
          source.hostCreation.payloadJson === JSON.stringify(payload)
        )
          return [source.hostCreation];
        const binding =
          source &&
          snapshot.bindings.find(
            (entry) =>
              entry.teamName === payload.teamName &&
              entry.memberName === member.name &&
              entry.gatewayUsageRef === source.gatewayUsageRef
          );
        if (!source || !binding)
          throw new Error('The original Host creation funding is unavailable. Refresh and retry.');
        return [
          {
            ownerResourceRef: operation.ownerResourceRef,
            contextId: operation.contextId,
            commandId: operation.commandId,
            payloadJson: JSON.stringify(payload),
            teamName: payload.teamName,
            memberName: member.name,
            gatewayUsageRef: source.gatewayUsageRef,
            boundAt: binding.boundAt,
          },
        ];
      });
      if (!receipts.length) return run(operation, dispatch);
      const installed = await deps.feature.retainHostTeamCreation(receipts);
      const release = async () => {
        if (!installed.length) return;
        try {
          // Local registration can fail after Host publication with a no-dispatch label.
          // Only an absent original plus that definitive outcome releases this attempt.
          if ((await deps.readOperation(operation)) === null)
            await deps.feature.forgetHostTeamCreation(installed);
        } catch {
          deps.onRecoveryFailure?.();
        }
      };
      try {
        const result = await run(operation, dispatch);
        if (record(result) && result.ok === false && result.outcome === 'not-dispatched')
          await release();
        return result;
      } catch (error) {
        if (
          (error instanceof BackendRoutingError || error instanceof HostClientError) &&
          error.outcome === 'not-dispatched'
        )
          await release();
        throw error;
      }
    });
  };
}
