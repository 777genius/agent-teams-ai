import {
  createTeamRegistryPayloadSchema,
  teamRegistryReceiptSchema,
} from '@agent-teams/legacy-agent-host/team-registry/contracts';
import { hostTeamSelectionKey, isHostTeamSelectionKey } from '@features/agent-backend/contracts';

import { configuredHostGatewayMembers } from './HostGatewayModelSelection';

import type { createHostGatewayTeamOwnership, HostReads } from './HostGatewayTeamOwnership';
import type { HostTeamOperation } from '@features/agent-backend/main';
import type {
  GatewaySavedMemberModel,
  GatewaySavedModelReadOptions,
} from '@features/gateway-provider/main';

/** Only a retained original Host create may upgrade a plain draft name to its saved owner. */
export function createGatewaySavedModelReader(
  hostOwnership:
    | Pick<ReturnType<typeof createHostGatewayTeamOwnership>, 'getMemberModel'>
    | undefined,
  legacyRead: (
    teamName: string,
    memberName: string,
    options?: { requireModel?: boolean }
  ) => Promise<{ saved: boolean; model?: string }>,
  readCreation?: (operation: HostTeamOperation) => Promise<unknown>
) {
  return async (
    teamName: string,
    memberName: string,
    options: GatewaySavedModelReadOptions = {}
  ): Promise<GatewaySavedMemberModel> => {
    const original = options.hostCreation;
    if (original) {
      if (
        !readCreation ||
        !hostOwnership ||
        original.teamName !== teamName ||
        original.memberName !== memberName
      )
        throw new Error('The original Host creation ownership is unavailable.');
      const payload = createTeamRegistryPayloadSchema.parse(JSON.parse(original.payloadJson));
      if (payload.contextId !== original.contextId || payload.teamName !== teamName)
        throw new Error('The original Host creation intent changed.');
      const receipt = teamRegistryReceiptSchema.parse(
        await readCreation({
          ownerResourceRef: original.ownerResourceRef,
          contextId: original.contextId,
          commandId: original.commandId,
          method: 'team.registry.create',
          payload,
        })
      );
      if (
        receipt.commandId !== original.commandId ||
        receipt.phase !== 'published' ||
        receipt.record.contextId !== original.contextId ||
        receipt.record.teamName !== teamName ||
        receipt.record.projectContext
      )
        throw new Error('The original Host creation is not confirmed. Refresh and retry.');
      const ownershipSelection = hostTeamSelectionKey(receipt.record.binding.handleId);
      if (
        isHostTeamSelectionKey(options.ownershipSelection ?? '') &&
        options.ownershipSelection !== ownershipSelection
      )
        throw new Error('The original Host creation owner changed.');
      const saved = await hostOwnership.getMemberModel(teamName, memberName, {
        ...options,
        ownershipSelection,
      });
      if (!saved) throw new Error('The original Host saved configuration is unavailable.');
      return { ...saved, ownershipSelection };
    }
    const explicitLegacy =
      options.ownershipSelection !== undefined &&
      !isHostTeamSelectionKey(options.ownershipSelection);
    if (!explicitLegacy && hostOwnership) {
      const saved = await hostOwnership.getMemberModel(teamName, memberName, options);
      if (saved !== undefined) return saved;
    }
    if (isHostTeamSelectionKey(options.ownershipSelection ?? teamName))
      throw new Error('Host team ownership is unavailable. Refresh and retry.');
    return legacyRead(teamName, memberName, options);
  };
}

/** Confirm a managed route only when that exact model is already in the saved roster. */
export function createGatewayManagedModelMembershipReader(
  hostOwnership:
    | Pick<ReturnType<typeof createHostGatewayTeamOwnership>, 'isMemberModelSaved'>
    | undefined,
  isLegacyManagedModelSaved: (
    teamName: string,
    memberName: string,
    modelRoute: string
  ) => Promise<boolean>
) {
  return async (
    teamName: string,
    memberName: string,
    modelRoute: string,
    ownershipSelection?: string
  ): Promise<boolean> => {
    if (isHostTeamSelectionKey(ownershipSelection ?? teamName)) {
      if (!hostOwnership) throw new Error('Host team ownership is unavailable. Refresh and retry.');
      return hostOwnership.isMemberModelSaved(teamName, memberName, modelRoute, ownershipSelection);
    }
    // Cold recovery can recover the unique logical owner from the existing
    // catalog and exact saved route. Uncertain ownership must not delete custody.
    if (
      ownershipSelection === undefined &&
      hostOwnership &&
      (await hostOwnership.isMemberModelSaved(teamName, memberName, modelRoute))
    )
      return true;
    return isLegacyManagedModelSaved(teamName, memberName, modelRoute);
  };
}

/** Preserve the exact Host selection through the production Gateway draft-membership adapter. */
export function createGatewayDraftMembershipReader(
  hostOwnership:
    | Pick<ReturnType<typeof createHostGatewayTeamOwnership>, 'isMemberSaved'>
    | undefined,
  isLegacyMemberSaved: (teamName: string, memberName: string) => Promise<boolean>
) {
  return (teamName: string, memberName: string, ownershipSelection?: string): Promise<boolean> =>
    hostOwnership
      ? hostOwnership.isMemberSaved(teamName, memberName, ownershipSelection)
      : isLegacyMemberSaved(teamName, memberName);
}

export function createHostGatewaySavedModelReader(deps: {
  capture(): Promise<HostReads | undefined>;
  requireReads(reads: HostReads | undefined): HostReads;
  find(reads: HostReads, name: string): Promise<{ selection: string; name: string } | undefined>;
  requiresExplicitSelection?: boolean;
}) {
  const { capture, requireReads, find } = deps;
  return async (
    teamName: string,
    memberName: string,
    options: {
      requireModel?: boolean;
      ownershipSelection?: string;
      observeCommittedRoster?: boolean;
    } = {}
  ): Promise<
    { saved: boolean; model?: string; providerId?: string; ownershipSelection?: string } | undefined
  > => {
    const { ownershipSelection } = options;
    if (ownershipSelection !== undefined && !isHostTeamSelectionKey(ownershipSelection))
      return undefined;
    const captured = await capture();
    if (!captured && ownershipSelection === undefined && !isHostTeamSelectionKey(teamName))
      return undefined;
    const reads = requireReads(captured);
    const team = await find(reads, teamName.trim());
    if (!team) return ownershipSelection === undefined ? undefined : { saved: false };
    if (ownershipSelection === undefined && deps.requiresExplicitSelection)
      throw new Error('The original Gateway team ownership is ambiguous. Refresh and retry.');
    if (ownershipSelection && team.selection !== ownershipSelection) return { saved: false };
    // Original roster preparation already owns the command fence; recovery reads do not.
    const saved = options.observeCommittedRoster
      ? await reads.observeSavedConfiguration(team.selection)
      : await reads.savedConfiguration(team.selection);
    saved.assertCurrent();
    if (!saved.configuration.savedSettings)
      throw new Error('Host saved model evidence is unavailable.');
    const member = configuredHostGatewayMembers(
      saved.configuration.savedSettings,
      saved.configuration.members
    ).find((entry) => entry.name.toLowerCase() === memberName.trim().toLowerCase());
    if (!member) return { saved: false };
    if (!member.model && options.requireModel !== false)
      throw new Error('Cannot recover managed gateway binding without the persisted member model.');
    return {
      saved: true,
      ...(member.model ? { model: member.model } : {}),
      ...(member.provider ? { providerId: member.provider } : {}),
      // Only the explicitly requested owner is provenance, never a catalog name match.
      ...(ownershipSelection ? { ownershipSelection } : {}),
    };
  };
}
