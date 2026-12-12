import { GatewayValidationError, requireGatewayName as requireName } from '../../core/domain/index';

import { retireGatewayUsageSource } from './GatewayProviderStateHelpers';

import type { GatewayMemberBindingDto } from '../../contracts/index';
import type { GatewayClockPort, GatewayProviderStorePort } from '../../core/application/ports';
import type { GatewayProviderState, GatewayPurgeRetirementIntent } from '../../core/domain/index';

/** Exact current candidate and, when selected from a draft, its retained saved receipt. */
export type GatewayMemberRetirementReceipt = Pick<
  GatewayMemberBindingDto,
  'memberName' | 'gatewayUsageRef' | 'boundAt'
> & { previous?: Pick<GatewayMemberBindingDto, 'gatewayUsageRef' | 'boundAt'> };

/** Persist the exact bindings that a logical Host team purge is allowed to retire. */
export async function preparePurgeRetirement(
  store: GatewayProviderStorePort,
  input: Omit<GatewayPurgeRetirementIntent, 'receipts'>
): Promise<void> {
  const teamName = requireName(input.teamName, 'Team name');
  const commandId = requireName(input.commandId, 'Command ID');
  const expectedRevision = requireName(input.expectedRevision, 'Expected revision');
  const ownerResourceRef = requireName(input.ownerResourceRef, 'Owner resource');
  const contextId = requireName(input.contextId, 'Host context');
  const handleId = requireName(input.handleId, 'Host handle');
  await store.mutate((state) => {
    const pending = (state.pendingTeamRetirements ??= []);
    const existing = pending.find((intent) => intent.commandId === commandId);
    if (existing) {
      if (
        existing.teamName !== teamName ||
        existing.expectedRevision !== expectedRevision ||
        existing.ownerResourceRef !== ownerResourceRef ||
        existing.contextId !== contextId ||
        existing.handleId !== handleId
      )
        throw new GatewayValidationError('The Host purge retirement intent changed.');
      return;
    }
    pending.push({
      commandId,
      teamName,
      expectedRevision,
      ownerResourceRef,
      contextId,
      handleId,
      receipts: state.bindings
        .filter((binding) => binding.teamName === teamName)
        .map(({ memberName, gatewayUsageRef, boundAt }) => ({
          memberName,
          gatewayUsageRef,
          boundAt,
        })),
    });
  });
}

/** Complete only the binding generations captured before the matching Host purge. */
export async function completePurgeRetirement(
  store: GatewayProviderStorePort,
  clock: GatewayClockPort,
  identity: Omit<GatewayPurgeRetirementIntent, 'receipts'>
): Promise<number> {
  const id = requireName(identity.commandId, 'Command ID');
  const nowIso = clock.now().toISOString();
  return store.mutate((state) => {
    const intents = state.pendingTeamRetirements ?? [];
    const pending = intents.find(
      (intent) =>
        intent.commandId === id &&
        intent.teamName === identity.teamName &&
        intent.expectedRevision === identity.expectedRevision &&
        intent.ownerResourceRef === identity.ownerResourceRef &&
        intent.contextId === identity.contextId &&
        intent.handleId === identity.handleId
    );
    if (!pending) return 0;
    const shouldRetire = (binding: GatewayProviderState['bindings'][number]) =>
      binding.teamName === pending.teamName &&
      pending.receipts.some(
        (receipt) =>
          receipt.memberName === binding.memberName &&
          receipt.gatewayUsageRef === binding.gatewayUsageRef &&
          receipt.boundAt === binding.boundAt
      );
    const removed = state.bindings.filter(shouldRetire);
    state.bindings = state.bindings.filter((binding) => !shouldRetire(binding));
    for (const binding of removed) {
      retireSource(state, binding.gatewayUsageRef, nowIso);
      if (binding.draftChange?.previous)
        retireSource(state, binding.draftChange.previous.gatewayUsageRef, nowIso);
    }
    state.pendingTeamRetirements = intents.filter((intent) => intent.commandId !== id);
    if (!state.pendingTeamRetirements.length) delete state.pendingTeamRetirements;
    return removed.length;
  });
}

export async function cancelPurgeRetirement(
  store: GatewayProviderStorePort,
  identity: Omit<GatewayPurgeRetirementIntent, 'receipts'>
): Promise<void> {
  const id = requireName(identity.commandId, 'Command ID');
  await store.mutate((state) => {
    if (!state.pendingTeamRetirements) return;
    state.pendingTeamRetirements = state.pendingTeamRetirements.filter(
      (intent) =>
        intent.commandId !== id ||
        intent.teamName !== identity.teamName ||
        intent.expectedRevision !== identity.expectedRevision ||
        intent.ownerResourceRef !== identity.ownerResourceRef ||
        intent.contextId !== identity.contextId ||
        intent.handleId !== identity.handleId
    );
    if (!state.pendingTeamRetirements.length) delete state.pendingTeamRetirements;
  });
}

export async function retireGatewayBindings(
  store: GatewayProviderStorePort,
  clock: GatewayClockPort,
  teamName: string,
  receipts: readonly GatewayMemberRetirementReceipt[] | undefined,
  assertCurrent?: () => void
): Promise<void> {
  assertCurrent?.();
  const name = requireName(teamName, 'Team name');
  const nowIso = clock.now().toISOString();
  await store.mutate((state) => {
    const shouldRetire = (binding: GatewayProviderState['bindings'][number]) =>
      binding.teamName === name &&
      (receipts === undefined ||
        receipts.some(
          (receipt) =>
            receipt.memberName === binding.memberName &&
            receipt.gatewayUsageRef === binding.gatewayUsageRef &&
            receipt.boundAt === binding.boundAt &&
            (!receipt.previous ||
              (receipt.previous.gatewayUsageRef ===
                binding.draftChange?.previous?.gatewayUsageRef &&
                receipt.previous.boundAt === binding.draftChange?.previous?.boundAt))
        ));
    const removed = state.bindings.filter(shouldRetire);
    state.bindings = state.bindings.filter((binding) => !shouldRetire(binding));
    for (const binding of removed) {
      retireSource(state, binding.gatewayUsageRef, nowIso);
      if (binding.draftChange?.previous)
        retireSource(state, binding.draftChange.previous.gatewayUsageRef, nowIso);
    }
  }, assertCurrent);
}

export function retireSource(
  state: GatewayProviderState,
  gatewayUsageRef: string,
  nowIso: string
): void {
  retireGatewayUsageSource(state, gatewayUsageRef, nowIso);
}
