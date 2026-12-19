import { replaceRosterPayloadSchema } from '@agent-teams/legacy-agent-host/team-host/readiness';
import { hostTeamSelectionKey } from '@features/agent-backend/contracts';
import {
  buildOpenCodeGatewayModelRoute,
  toOpenCodeGatewayProviderId,
} from '@features/gateway-provider/main';

import { configuredHostGatewayMembers, gatewayModel } from './HostGatewayModelSelection';

import type {
  CapturedHostTeamReads,
  CaptureHostTeamReads,
  HostTeamOperationIntegration,
} from '@features/agent-backend/main';
import type { GatewayProviderFeatureFacade } from '@features/gateway-provider/main';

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
export function createHostRosterBindingRetirement(
  run: HostTeamOperationIntegration,
  deps: {
    feature: Pick<
      GatewayProviderFeatureFacade,
      'readGatewayRetirementSnapshot' | 'retireMemberGatewayBindings'
    >;
    captureHost: CaptureHostTeamReads;
    resolveTeamName(
      reads: CapturedHostTeamReads,
      selection: string
    ): Promise<{
      teamName: string;
      assertCurrent(): void;
    }>;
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
      if (!reads) return;
      if (reads.contextId !== original.contextId || reads.unavailableOwners.length)
        throw new Error('Host roster ownership is unavailable.');
      const connection = reads.connection(selection);
      if (connection.ownerResourceRef !== original.ownerResourceRef)
        throw new Error('The original Host roster owner changed.');
      if (connection.projectContext) return;
      const saved = await reads.observeSavedConfiguration(selection);
      if (!lookup && saved.configuration.revision !== parsed.data.expectedRevision) return;
      const candidates = (
        lookup ? saved.configuration.removedMembers : saved.configuration.members
      ).filter(
        (member) => member.name !== 'team-lead' && !nextNames.has(member.name.toLowerCase())
      );
      if (!candidates.length) return;
      const gatewayCandidates = configuredHostGatewayMembers(
        saved.configuration.savedSettings!,
        candidates
      ).filter(
        // A removed member can inherit today's lead provider even though its
        // persisted model route is still the exact managed OpenCode route.
        // Source ownership below supplies the proof; do not filter by today's
        // inherited provider before checking that exact route.
        (member) => gatewayModel(member.model)
      );
      // Ordinary provider removals must not depend on Gateway source enumeration.
      if (!gatewayCandidates.length) return;
      const owner = await deps.resolveTeamName(reads, selection);
      const retirementSnapshot = await deps.feature.readGatewayRetirementSnapshot();
      const sources = retirementSnapshot.sources.filter((source) => {
        if (
          source.teamName !== owner.teamName ||
          !source.hasActiveBinding ||
          source.managed?.kind !== 'gettok'
        )
          return false;
        const candidate = gatewayCandidates.find((member) => member.name === source.memberName);
        return Boolean(
          candidate &&
          source.managed &&
          candidate.model ===
            buildOpenCodeGatewayModelRoute({
              providerId: toOpenCodeGatewayProviderId(source),
              defaultModelId: source.managed.modelId,
            })
        );
      });
      const bindings = sources.length
        ? retirementSnapshot.bindings.filter((binding) => binding.teamName === owner.teamName)
        : [];
      owner.assertCurrent();
      return async (result: unknown) => {
        const revision = confirmedHostRosterRevision(result, original.commandId);
        if (!revision) return;
        await deps.configurationOperation(owner.teamName, async () => {
          owner.assertCurrent();
          const confirmed = await reads.observeSavedConfiguration(selection);
          const receipts = sources.flatMap((source) => {
            const candidate = gatewayCandidates.find((member) => member.name === source.memberName);
            const binding = bindings.find(
              (item) =>
                item.teamName === owner.teamName &&
                item.memberName === source.memberName &&
                (item.gatewayUsageRef === source.gatewayUsageRef ||
                  item.draftChange?.previous?.gatewayUsageRef === source.gatewayUsageRef)
            );
            const removed = confirmed.configuration.removedMembers.find(
              (member) =>
                member.memberId === candidate?.memberId && member.name === source.memberName
            );
            const candidateSource = retirementSnapshot.sources.find(
              (entry) => entry.gatewayUsageRef === binding?.gatewayUsageRef
            );
            if (
              !removed ||
              removed.removalCommandId !== original.commandId ||
              removed.removalRevision !== revision ||
              !candidate ||
              !binding ||
              !candidateSource ||
              candidateSource.teamName !== owner.teamName ||
              candidateSource.memberName !== source.memberName ||
              confirmed.configuration.members.some(
                (member) => member.name.toLowerCase() === source.memberName.toLowerCase()
              )
            )
              return [];
            // Candidate.model resolves inherited/default member models through the
            // same Host policy used during preparation. lastBoundAt is wall-clock
            // chronology; binding.boundAt remains the exact compare-and-delete receipt.
            const sourceBoundAt = Date.parse(source.lastBoundAt);
            const candidateBoundAt = Date.parse(candidateSource.lastBoundAt);
            const removedAt = Date.parse(removed.removedAt);
            if (
              !source.managed ||
              candidate.model !==
                buildOpenCodeGatewayModelRoute({
                  providerId: toOpenCodeGatewayProviderId(source),
                  defaultModelId: source.managed.modelId,
                }) ||
              !Number.isFinite(sourceBoundAt) ||
              !Number.isFinite(candidateBoundAt) ||
              !Number.isFinite(removedAt) ||
              sourceBoundAt >= removedAt ||
              candidateBoundAt >= removedAt
            )
              return [];
            return [
              {
                memberName: source.memberName,
                gatewayUsageRef: binding.gatewayUsageRef,
                boundAt: binding.boundAt,
                ...(binding.gatewayUsageRef === source.gatewayUsageRef
                  ? {}
                  : {
                      previous: {
                        gatewayUsageRef: source.gatewayUsageRef,
                        boundAt: binding.draftChange!.previous!.boundAt,
                      },
                    }),
              },
            ];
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
      // Host roster operations remain authoritative even when Gateway preflight
      // is temporarily unavailable; a later exact lookup can retry retirement.
      deps.onRecoveryFailure?.();
      return undefined;
    });
    const result = await run(original, dispatch);
    try {
      await retire?.(result);
    } catch {
      // The Host receipt is already authoritative. The retained removal tombstone
      // lets the next lookup/reconciliation retry this exact Gateway retirement.
      deps.onRecoveryFailure?.();
    }
    return result;
  };
}
