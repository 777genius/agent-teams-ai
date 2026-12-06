import { replaceRosterPayloadSchema } from '@agent-teams/legacy-agent-host/team-host/readiness';
import { hostTeamSelectionKey, isHostTeamSelectionKey } from '@features/agent-backend/contracts';
import {
  buildOpenCodeGatewayModelRoute,
  toOpenCodeGatewayProviderId,
} from '@features/gateway-provider/main';

import type {
  CapturedHostTeamReads,
  CaptureHostTeamReads,
  HostTeamOperationIntegration,
} from '@features/agent-backend/main';
import type { GatewayProviderFeatureFacade } from '@features/gateway-provider/main';

type HostReads = Pick<
  CapturedHostTeamReads,
  | 'bindings'
  | 'unavailableOwners'
  | 'assertCurrent'
  | 'connection'
  | 'logicalConnection'
  | 'product'
  | 'observeSavedConfiguration'
>;

/** Translate existing Host ownership into the gateway's authored team/member names. */
export function createHostGatewayTeamOwnership(
  capture: () => Promise<HostReads | undefined>,
  isLegacyMemberSaved?: (teamName: string, memberName: string) => Promise<boolean>
) {
  const requireReads = (reads: HostReads | undefined): HostReads => {
    if (!reads || reads.unavailableOwners.length)
      throw new Error('Host team ownership is unavailable. Refresh and retry.');
    reads.assertCurrent();
    return reads;
  };

  const logicalTeams = async (reads: HostReads) => {
    const selections = new Set(
      reads.bindings.map((binding) =>
        hostTeamSelectionKey(reads.logicalConnection(binding).handle.handleId)
      )
    );
    const teams = await Promise.all(
      [...selections].map(async (selection) => {
        const product = await reads.product(selection);
        product.assertCurrent();
        return { selection, name: product.data.teamName };
      })
    );
    reads.assertCurrent();
    return teams;
  };

  const find = async (reads: HostReads, name: string) => {
    const matches = (await logicalTeams(reads)).filter(
      (team) => team.name.toLowerCase() === name.toLowerCase()
    );
    if (matches.length > 1) throw new Error('Host team ownership is ambiguous.');
    return matches[0];
  };

  return {
    async resolveTeamName(selection: string) {
      const captured = await capture();
      const draftName = selection.trim();
      // Only an unconfigured Host permits the existing legacy name path.
      // An opaque Host selection must never become a legacy team name.
      if (!captured && !isHostTeamSelectionKey(selection))
        return { teamName: draftName, assertCurrent: () => undefined };
      const reads = requireReads(captured);
      // A new creation draft has no Host handle yet. Its authored name remains
      // the existing gateway owner; saved Host handles must be proved below.
      if (!isHostTeamSelectionKey(selection))
        return { teamName: draftName, assertCurrent: () => reads.assertCurrent() };
      const binding = reads.logicalConnection(reads.connection(selection));
      const logical = hostTeamSelectionKey(binding.handle.handleId);
      const product = await reads.product(logical);
      product.assertCurrent();
      const owner = await find(reads, product.data.teamName);
      if (!owner || owner.selection !== logical)
        throw new Error('Host team ownership changed. Refresh and retry.');
      return {
        teamName: owner.name,
        assertCurrent: () => {
          reads.assertCurrent();
          product.assertCurrent();
        },
      };
    },

    async readUsageAliases(): Promise<ReadonlyMap<string, string>> {
      const captured = await capture();
      if (!captured) return new Map();
      const reads = requireReads(captured);
      const aliases = new Map<string, string>();
      const names = new Set<string>();
      for (const team of await logicalTeams(reads)) {
        const name = team.name.toLowerCase();
        if (names.has(name)) throw new Error('Host team ownership is ambiguous.');
        names.add(name);
        aliases.set(team.name, team.selection);
      }
      reads.assertCurrent();
      return aliases;
    },

    async isMemberSaved(teamName: string, memberName: string): Promise<boolean> {
      const captured = await capture();
      if (!captured && !isHostTeamSelectionKey(teamName) && isLegacyMemberSaved)
        return isLegacyMemberSaved(teamName, memberName);
      const reads = requireReads(captured);
      const team = await find(reads, teamName.trim());
      if (!team) return false;
      // Registry members are the immutable creation intent. Only this existing
      // fenced reader knows the current roster after additions and removals.
      const saved = await reads.observeSavedConfiguration(team.selection);
      saved.assertCurrent();
      const member = memberName.trim().toLowerCase();
      return saved.configuration.members.some((row) => row.name.toLowerCase() === member);
    },
  };
}

/** A mutable launch/roster read is not a receipt for a completed original mutation. */
export function confirmedHostRosterRevision(
  result: unknown,
  commandId: string
): string | undefined {
  if (
    !result ||
    typeof result !== 'object' ||
    Array.isArray(result) ||
    !('ok' in result) ||
    result.ok !== true ||
    !('value' in result) ||
    !result.value ||
    typeof result.value !== 'object' ||
    Array.isArray(result.value) ||
    !('commandId' in result.value) ||
    result.value.commandId !== commandId ||
    !('revision' in result.value) ||
    typeof result.value.revision !== 'string' ||
    !/^[a-f0-9]{64}$/.test(result.value.revision)
  )
    return undefined;
  return result.value.revision;
}

/** Retire only the original funding receipt of a confirmed, removed logical roster member. */
export function withHostRosterBindingRetirement(
  run: HostTeamOperationIntegration,
  deps: {
    feature: Pick<
      GatewayProviderFeatureFacade,
      'listGatewayUsageSources' | 'retireMemberGatewayBindings'
    >;
    captureHost: CaptureHostTeamReads;
    configurationOperation<T>(teamName: string, operation: () => Promise<T>): Promise<T>;
    onRecoveryFailure?(): void;
  }
): HostTeamOperationIntegration {
  return async (operation, dispatch) => {
    const lookup = operation.method === 'team.roster.lookup';
    if ((!lookup && operation.method !== 'team.roster.replace') || !operation.handle)
      return run(operation, dispatch);
    const original = structuredClone(operation);
    const parsed = replaceRosterPayloadSchema.safeParse(
      lookup &&
        original.payload &&
        typeof original.payload === 'object' &&
        'expected' in original.payload
        ? original.payload.expected
        : original.payload
    );
    if (!parsed.success) return run(original, dispatch);
    const selection = hostTeamSelectionKey(operation.handle.handleId);
    const nextNames = new Set(parsed.data.members.map((member) => member.name.toLowerCase()));
    const prepare = async () => {
      const reads = await deps.captureHost();
      if (!reads || reads.contextId !== original.contextId || reads.unavailableOwners.length)
        return;
      const connection = reads.connection(selection);
      if (connection.ownerResourceRef !== original.ownerResourceRef || connection.projectContext)
        return;
      const saved = await reads.observeSavedConfiguration(selection);
      if (!lookup && saved.configuration.revision !== parsed.data.expectedRevision) return;
      const candidates = (
        lookup ? saved.configuration.removedMembers : saved.configuration.members
      ).filter((member) => member.name !== 'team-lead' && !nextNames.has(member.name.toLowerCase()));
      if (!candidates.length) return;
      const owner = await createHostGatewayTeamOwnership(async () => reads).resolveTeamName(
        selection
      );
      const sources = (await deps.feature.listGatewayUsageSources()).filter(
        (source) =>
          source.teamName === owner.teamName &&
          source.hasActiveBinding &&
          source.managed?.kind === 'gettok' &&
          candidates.some((member) => member.name === source.memberName)
      );
      owner.assertCurrent();
      return async (result: unknown) => {
        const revision = confirmedHostRosterRevision(result, original.commandId);
        if (!revision) return;
        await deps.configurationOperation(owner.teamName, async () => {
          owner.assertCurrent();
          const confirmed = await reads.observeSavedConfiguration(selection);
          if (confirmed.configuration.revision !== revision) return;
          const receipts = sources.flatMap((source) => {
            const candidate = candidates.find((member) => member.name === source.memberName);
            const removed = confirmed.configuration.removedMembers.find(
              (member) => member.memberId === candidate?.memberId && member.name === source.memberName
            );
            if (
              !removed ||
              confirmed.configuration.members.some(
                (member) => member.name.toLowerCase() === source.memberName.toLowerCase()
              )
            )
              return [];
            // A recovered receipt must identify the removed authored route, not a later draft.
            if (
              lookup &&
              (!source.managed ||
                removed.settings.model !==
                  buildOpenCodeGatewayModelRoute({
                    providerId: toOpenCodeGatewayProviderId(source),
                    defaultModelId: source.managed.modelId,
                  }) ||
                !(Date.parse(source.lastBoundAt) < Date.parse(removed.removedAt)))
            )
              return [];
            return [{
              memberName: source.memberName,
              gatewayUsageRef: source.gatewayUsageRef,
              boundAt: source.lastBoundAt,
            }];
          });
          if (receipts.length)
            await deps.feature.retireMemberGatewayBindings(
              owner.teamName,
              receipts,
              owner.assertCurrent
            );
        });
      };
    };
    const retire = await prepare().catch(() => {
      deps.onRecoveryFailure?.();
      return undefined;
    });
    const result = await run(original, dispatch);
    await retire?.(result).catch(() => deps.onRecoveryFailure?.());
    return result;
  };
}
