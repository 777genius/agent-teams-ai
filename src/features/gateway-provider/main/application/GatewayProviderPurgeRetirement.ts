import { GatewayValidationError } from '../../core/domain';
import type { GatewayProviderState, GatewayPurgeRetirementIntent } from '../../core/domain';
import type { GatewayMemberBindingDto } from '../../core/contracts';
import type { GatewayProviderStorePort } from './ports';

export function retireGatewayUsageSource(
  state: GatewayProviderState,
  gatewayUsageRef: string,
  nowIso: string
): void {
  const source = state.sources[gatewayUsageRef];
  if (!source || source.status === 'retired') return;
  source.status = 'retired';
  source.retiredAt = nowIso;
  source.updatedAt = nowIso;
}

export async function retireGatewayBindings(
  store: GatewayProviderStorePort,
  teamName: string,
  receipts: readonly GatewayMemberBindingDto[],
  nowIso: string,
  assertCurrent?: () => void
): Promise<void> {
  assertCurrent?.();
  await store.mutate((state) => {
    assertCurrent?.();
    const memberNames = new Set(receipts.map((receipt) => receipt.memberName.toLowerCase()));
    const targets = state.bindings.filter(
      (binding) =>
        binding.teamName.toLowerCase() === teamName.toLowerCase() &&
        memberNames.has(binding.memberName.toLowerCase())
    );
    if (targets.length !== receipts.length) {
      throw new GatewayValidationError('Gateway membership changed before it could be removed.');
    }
    for (const target of targets) retireGatewayUsageSource(state, target.gatewayUsageRef, nowIso);
    state.bindings = state.bindings.filter((binding) => !targets.includes(binding));
  }, { terminal: true });
}

export async function prepareGatewayTeamPurgeRetirement(
  store: GatewayProviderStorePort,
  input: Omit<GatewayPurgeRetirementIntent, 'receipts'>
): Promise<void> {
  await store.mutate((state) => {
    const teamName = input.teamName.toLowerCase();
    const existing = state.pendingTeamRetirements.find(
      (intent) => intent.commandId === input.commandId
    );
    if (
      existing &&
      (existing.teamName.toLowerCase() !== teamName ||
        existing.confirmation !== input.confirmation)
    ) {
      throw new GatewayValidationError('A purge command cannot be reused for another team.');
    }
    if (existing) return;
    const receipts = state.bindings
      .filter((binding) => binding.teamName.toLowerCase() === teamName)
      .map((binding) => ({
        memberName: binding.memberName,
        gatewayUsageRef: binding.gatewayUsageRef,
        boundAt: binding.boundAt,
      }));
    state.pendingTeamRetirements.push({ ...input, teamName, receipts });
  }, { terminal: true });
}

export async function completeGatewayTeamPurgeRetirement(
  store: GatewayProviderStorePort,
  commandId: string,
  nowIso: string
): Promise<number> {
  let removed = 0;
  await store.mutate((state) => {
    const pending = state.pendingTeamRetirements.find(
      (intent) => intent.commandId === commandId
    );
    if (!pending) return;
    const receiptRefs = new Set(pending.receipts.map((receipt) => receipt.gatewayUsageRef));
    const targets = state.bindings.filter(
      (binding) =>
        binding.teamName.toLowerCase() === pending.teamName.toLowerCase() &&
        receiptRefs.has(binding.gatewayUsageRef)
    );
    if (targets.length !== pending.receipts.length) {
      throw new GatewayValidationError('Gateway membership changed before the purge could be completed.');
    }
    for (const target of targets) {
      retireGatewayUsageSource(state, target.gatewayUsageRef, nowIso);
    }
    state.bindings = state.bindings.filter((binding) => !targets.includes(binding));
    state.pendingTeamRetirements = state.pendingTeamRetirements.filter(
      (intent) => intent.commandId !== commandId
    );
    removed = targets.length;
  }, { terminal: true });
  return removed;
}

export async function cancelGatewayTeamPurgeRetirement(
  store: GatewayProviderStorePort,
  commandId: string
): Promise<void> {
  await store.mutate((state) => {
    state.pendingTeamRetirements = state.pendingTeamRetirements.filter(
      (intent) => intent.commandId !== commandId
    );
  }, { terminal: true });
}

export async function listGatewayTeamPurgeRetirements(
  store: GatewayProviderStorePort
): Promise<GatewayPurgeRetirementIntent[]> {
  const state = await store.read();
  return structuredClone(state.pendingTeamRetirements);
}
