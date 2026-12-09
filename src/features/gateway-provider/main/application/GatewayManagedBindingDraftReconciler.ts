import { getManagedModelRoute, retireGatewayUsageSource } from './GatewayProviderStateHelpers';

import type { GatewayClockPort, GatewayProviderStorePort } from '../../core/application/ports';
import type { GatewayProviderState } from '../../core/domain';

interface GatewayManagedDraftRecoveryPort {
  getMemberModel?(
    teamName: string,
    memberName: string,
    options?: { requireModel?: boolean }
  ): Promise<{ saved: boolean; model?: string }>;
  hasSourceHistory(gatewayUsageRef: string): Promise<boolean>;
}

export async function reconcileManagedGatewayBindingDraft(input: {
  store: GatewayProviderStorePort;
  clock: GatewayClockPort;
  drafts: GatewayManagedDraftRecoveryPort;
  receipt: GatewayProviderState['bindings'][number];
  owner?: string;
  /** Recheck abandonment in the final mutation after awaited model/history reads. */
  shouldRecover?: (binding: GatewayProviderState['bindings'][number]) => boolean;
  /** Keep a live renderer's first binding while a new team roster is not yet persisted. */
  preserveUnpersisted?: boolean;
  /** Exact live lead route submitted for preparation before the saved model changes. */
  preserveSubmittingRoute?: string;
}): Promise<void> {
  const { store, clock, drafts, receipt, owner, preserveUnpersisted = false } = input;
  const getMemberModel = drafts.getMemberModel;
  if (!getMemberModel)
    throw new Error('Saved member model evidence is unavailable for managed gateway recovery.');
  const snapshot = await store.read();
  const current = snapshot.bindings.find(
    (binding) =>
      binding.teamName === receipt.teamName &&
      binding.memberName === receipt.memberName &&
      binding.gatewayUsageRef === receipt.gatewayUsageRef &&
      binding.boundAt === receipt.boundAt &&
      binding.draftOwner === receipt.draftOwner &&
      (owner === undefined || binding.draftOwner === owner)
  );
  if (!current) return;
  const currentSource = snapshot.sources.find(
    (entry) => entry.gatewayUsageRef === current.gatewayUsageRef
  );
  if (!currentSource?.managed) return;
  const currentRoute = getManagedModelRoute(currentSource);
  let previous = current.draftChange?.previous;
  let previousSource = previous
    ? snapshot.sources.find((entry) => entry.gatewayUsageRef === previous!.gatewayUsageRef)
    : undefined;
  const hasCommittedPreviousManagedSource = Boolean(
    previousSource?.managed && !previous?.draftOwner && !previousSource.draftOnly
  );
  const hasOtherActiveManagedSource = snapshot.sources.some(
    (entry) =>
      entry.gatewayUsageRef !== current.gatewayUsageRef &&
      entry.teamName === current.teamName &&
      entry.memberName === current.memberName &&
      Boolean(entry.managed) &&
      !entry.draftOnly &&
      entry.hasActiveBinding
  );
  const saved = await getMemberModel(current.teamName, current.memberName, {
    // Explicit detachment may persist the ordinary provider's default (no model).
    // Replacement still requires the exact previously committed managed route.
    requireModel:
      current.draftChange?.kind !== 'detach' &&
      (hasCommittedPreviousManagedSource || hasOtherActiveManagedSource),
  });
  // New-team preparation resolves the selected lead before its roster exists on disk.
  // A live owner still owns that provisional binding; only save, discard or owner recovery
  // may reconcile it after the roster's persisted state becomes authoritative.
  if (!saved.saved && preserveUnpersisted) return;
  if (
    input.preserveSubmittingRoute &&
    current.draftChange?.kind === 'replacement' &&
    currentRoute === input.preserveSubmittingRoute &&
    saved.model !== currentRoute
  )
    return;
  let previousRoute = previousSource ? getManagedModelRoute(previousSource) : undefined;
  // Recover older replaced bindings from the retained usage-source ledger.
  if (saved.saved && saved.model && saved.model !== currentRoute && !previous) {
    const fallback = snapshot.sources.find(
      (entry) =>
        entry.teamName === current.teamName &&
        entry.memberName === current.memberName &&
        getManagedModelRoute(entry) === saved.model
    );
    const profile = fallback
      ? snapshot.profiles.find((entry) => entry.baseUrl === fallback.canonicalEndpoint)
      : undefined;
    if (fallback && profile) {
      previous = {
        profileId: profile.id,
        apiKeyRef: fallback.secretStorageRef,
        gatewayUsageRef: fallback.gatewayUsageRef,
        boundAt: fallback.lastBoundAt,
        model: saved.model,
      };
      previousSource = fallback;
      previousRoute = getManagedModelRoute(fallback);
    }
  }
  const keepCurrent = Boolean(saved.saved && currentRoute && saved.model === currentRoute);
  const restorePrevious = Boolean(
    saved.saved &&
    previous &&
    (saved.model === previous.model || (previousRoute && saved.model === previousRoute))
  );
  if (
    restorePrevious &&
    (!previousSource || !snapshot.profiles.some((profile) => profile.id === previous!.profileId))
  )
    throw new Error('The previous managed gateway source is no longer recoverable.');
  const refs = [
    ...new Set([current.gatewayUsageRef, ...(previous ? [previous.gatewayUsageRef] : [])]),
  ];
  const history = new Map<string, boolean>();
  for (const ref of refs) history.set(ref, await drafts.hasSourceHistory(ref));
  const nowIso = clock.now().toISOString();
  await store.mutate((state) => {
    const index = state.bindings.findIndex(
      (binding) =>
        binding.teamName === current.teamName &&
        binding.memberName === current.memberName &&
        binding.gatewayUsageRef === current.gatewayUsageRef &&
        binding.boundAt === current.boundAt &&
        binding.draftOwner === current.draftOwner
    );
    if (index === -1 || (input.shouldRecover && !input.shouldRecover(state.bindings[index])))
      return;
    const currentStoredSource = state.sources.find(
      (entry) => entry.gatewayUsageRef === current.gatewayUsageRef
    );
    const retire = (ref: string): void => {
      retireGatewayUsageSource(state, ref, nowIso);
      const source = state.sources.find((entry) => entry.gatewayUsageRef === ref);
      if (!source) return;
      if (source.draftOnly && !source.hasRuntimeArtifact && !history.get(ref)) {
        state.sources = state.sources.filter((entry) => entry !== source);
      } else {
        delete source.draftOnly;
        delete source.draftOwner;
      }
    };
    if (keepCurrent) {
      delete state.bindings[index].draftOwner;
      delete state.bindings[index].draftChange;
      if (currentStoredSource) {
        currentStoredSource.hasActiveBinding = true;
        delete currentStoredSource.lastUnboundAt;
        delete currentStoredSource.draftOnly;
        delete currentStoredSource.draftOwner;
      }
      if (previous && previous.gatewayUsageRef !== current.gatewayUsageRef)
        retire(previous.gatewayUsageRef);
    } else if (restorePrevious && previous) {
      state.bindings[index] = {
        teamName: current.teamName,
        memberName: current.memberName,
        ...previous,
      };
      const restoredSource = state.sources.find(
        (entry) => entry.gatewayUsageRef === previous.gatewayUsageRef
      );
      if (restoredSource) {
        restoredSource.hasActiveBinding = true;
        delete restoredSource.lastUnboundAt;
        delete restoredSource.draftOnly;
        delete restoredSource.draftOwner;
        restoredSource.lastBoundAt = previous.boundAt;
      }
      if (previous.gatewayUsageRef !== current.gatewayUsageRef) retire(current.gatewayUsageRef);
    } else {
      state.bindings.splice(index, 1);
      retire(current.gatewayUsageRef);
      if (previous && previous.gatewayUsageRef !== current.gatewayUsageRef)
        retire(previous.gatewayUsageRef);
    }
  });
}
