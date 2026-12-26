import { isHostTeamSelectionKey } from '@features/agent-backend/contracts';

import { gatewayHostCreationForSources } from './GatewayHostCreation';
import {
  getManagedModelRoute,
  issueGatewayBindingReceipt,
  removeUnreferencedGatewayCredentials,
  retainGatewayCredentialCleanup,
  retireGatewayUsageSource,
} from './GatewayProviderStateHelpers';

import type {
  GatewayClockPort,
  GatewayProviderStorePort,
  GatewaySavedMemberModel,
  GatewaySavedModelReadOptions,
} from '../../core/application/ports';
import type { GatewayProviderState } from '../../core/domain';
import type { GatewayCredentialStore } from '../adapters/output/GatewayCredentialStore';

interface GatewayManagedDraftRecoveryPort {
  getMemberModel?(
    teamName: string,
    memberName: string,
    options?: GatewaySavedModelReadOptions
  ): Promise<GatewaySavedMemberModel>;
  hasSourceHistory(gatewayUsageRef: string): Promise<boolean>;
}

/** An authored draft may acquire its Host owner; an existing Host owner cannot be replaced. */
export function assertGatewayHostOwnership(
  state: GatewayProviderState,
  binding: GatewayProviderState['bindings'][number],
  selection: string | undefined,
  previous = binding.draftChange?.previous
): void {
  if (!selection) return;
  const refs = [binding.gatewayUsageRef, previous?.gatewayUsageRef];
  const owners = [
    binding.ownershipSelection,
    previous?.ownershipSelection,
    ...state.sources
      .filter((source) => refs.includes(source.gatewayUsageRef))
      .map((source) => source.ownershipSelection),
  ];
  if (owners.some((owner) => isHostTeamSelectionKey(owner) && owner !== selection))
    throw new Error('Original Host gateway ownership changed. Refresh and retry.');
}

export async function reconcileManagedGatewayBindingDraft(input: {
  store: GatewayProviderStorePort;
  clock: GatewayClockPort;
  drafts: GatewayManagedDraftRecoveryPort;
  receipt: GatewayProviderState['bindings'][number];
  owner?: string;
  assertCurrent?: () => void;
  ownershipSelection?: string;
  observeCommittedRoster?: boolean;
  credentials?: Pick<GatewayCredentialStore, 'remove'>;
  /** Recheck abandonment in the final mutation after awaited model/history reads. */
  shouldRecover?: (binding: GatewayProviderState['bindings'][number]) => boolean;
  /** Keep a live renderer's first binding while a new team roster is not yet persisted. */
  preserveUnpersisted?: boolean;
  /** Exact live candidate to retain until its saved model changes or its editor discards it. */
  preserveSubmittingRoute?: string;
}): Promise<void> {
  const { store, clock, drafts, receipt, owner, preserveUnpersisted = false } = input;
  const getMemberModel = drafts.getMemberModel;
  if (!getMemberModel)
    throw new Error('Saved member model evidence is unavailable for managed gateway recovery.');
  input.assertCurrent?.();
  const snapshot = await store.read();
  input.assertCurrent?.();
  const current = snapshot.bindings.find(
    (binding) =>
      binding.teamName === receipt.teamName &&
      binding.memberName === receipt.memberName &&
      binding.gatewayUsageRef === receipt.gatewayUsageRef &&
      binding.boundAt === receipt.boundAt &&
      binding.draftOwner === receipt.draftOwner &&
      binding.ownershipSelection === receipt.ownershipSelection &&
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
  const ownershipSelection = input.ownershipSelection ?? current.ownershipSelection;
  const saved = await getMemberModel(current.teamName, current.memberName, {
    ...(input.observeCommittedRoster ? { observeCommittedRoster: true } : {}),
    hostCreation: gatewayHostCreationForSources(currentSource, previousSource),
    requireModel:
      current.draftChange?.kind !== 'detach' &&
      (hasCommittedPreviousManagedSource || hasOtherActiveManagedSource),
    ...(ownershipSelection === undefined ? {} : { ownershipSelection }),
  });
  input.assertCurrent?.();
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
        ownershipSelection: fallback.ownershipSelection,
        profileId: profile.id,
        apiKeyRef: fallback.secretStorageRef,
        gatewayUsageRef: fallback.gatewayUsageRef,
        boundAt: fallback.lastIssuedBoundAt ?? fallback.lastBoundAt,
        model: saved.model,
      };
      previousSource = fallback;
      previousRoute = getManagedModelRoute(fallback);
    }
  }
  const managedProvider = saved.providerId === undefined || saved.providerId === 'opencode';
  const keepCurrent = Boolean(
    saved.saved && managedProvider && currentRoute && saved.model === currentRoute
  );
  const restorePrevious = Boolean(
    saved.saved &&
    previous &&
    (!previousSource?.managed || managedProvider) &&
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
  input.assertCurrent?.();
  const now = clock.now();
  const nowIso = now.toISOString();
  const removedRefs = await store.mutate((state) => {
    const removedStorageRefs: string[] = [];
    const index = state.bindings.findIndex(
      (binding) =>
        binding.teamName === current.teamName &&
        binding.memberName === current.memberName &&
        binding.gatewayUsageRef === current.gatewayUsageRef &&
        binding.boundAt === current.boundAt &&
        binding.draftOwner === current.draftOwner &&
        binding.ownershipSelection === current.ownershipSelection &&
        JSON.stringify(binding.draftChange) === JSON.stringify(current.draftChange)
    );
    if (index === -1 || (input.shouldRecover && !input.shouldRecover(state.bindings[index])))
      return removedStorageRefs;
    assertGatewayHostOwnership(
      state,
      state.bindings[index],
      saved.ownershipSelection ?? ownershipSelection,
      previous
    );
    const currentStoredSource = state.sources.find(
      (entry) => entry.gatewayUsageRef === current.gatewayUsageRef
    );
    const retire = (ref: string): void => {
      retireGatewayUsageSource(state, ref, nowIso);
      const source = state.sources.find((entry) => entry.gatewayUsageRef === ref);
      if (!source) return;
      delete source.hostCreation;
      if (
        !source.hasActiveBinding &&
        source.draftOnly &&
        !source.hasRuntimeArtifact &&
        !history.get(ref)
      ) {
        removedStorageRefs.push(retainGatewayCredentialCleanup(state, source));
      } else {
        delete source.draftOnly;
        delete source.draftOwner;
        delete source.legacyDraftObservation;
      }
    };
    if (keepCurrent) {
      // The exact route saved by the requested owner is this binding's saved-roster
      // provenance, e.g. a save-only Host Create of a draft authored by team name.
      if (saved.ownershipSelection)
        state.bindings[index].ownershipSelection = saved.ownershipSelection;
      delete state.bindings[index].draftOwner;
      delete state.bindings[index].legacyDraftObservation;
      delete state.bindings[index].draftChange;
      if (currentStoredSource) {
        delete currentStoredSource.hostCreation;
        if (saved.ownershipSelection)
          currentStoredSource.ownershipSelection = saved.ownershipSelection;
        currentStoredSource.hasActiveBinding = true;
        delete currentStoredSource.lastUnboundAt;
        delete currentStoredSource.draftOnly;
        delete currentStoredSource.draftOwner;
        delete currentStoredSource.legacyDraftObservation;
      }
      if (previous && previous.gatewayUsageRef !== current.gatewayUsageRef)
        retire(previous.gatewayUsageRef);
    } else if (restorePrevious && previous) {
      const restoredSource = state.sources.find(
        (entry) => entry.gatewayUsageRef === previous.gatewayUsageRef
      );
      if (restoredSource) {
        delete restoredSource.hostCreation;
        if (saved.ownershipSelection) restoredSource.ownershipSelection = saved.ownershipSelection;
        const boundAt = issueGatewayBindingReceipt(state, restoredSource, now, current.boundAt);
        state.bindings[index] = {
          teamName: current.teamName,
          memberName: current.memberName,
          ownershipSelection:
            saved.ownershipSelection ??
            previous.ownershipSelection ??
            previousSource?.ownershipSelection,
          profileId: previous.profileId,
          apiKeyRef: previous.apiKeyRef,
          gatewayUsageRef: previous.gatewayUsageRef,
          boundAt,
        };
        restoredSource.hasActiveBinding = true;
        delete restoredSource.lastUnboundAt;
        delete restoredSource.draftOnly;
        delete restoredSource.draftOwner;
        delete restoredSource.legacyDraftObservation;
        restoredSource.lastBoundAt = nowIso;
      }
      if (previous.gatewayUsageRef !== current.gatewayUsageRef) retire(current.gatewayUsageRef);
    } else {
      state.bindings.splice(index, 1);
      retire(current.gatewayUsageRef);
      if (previous && previous.gatewayUsageRef !== current.gatewayUsageRef)
        retire(previous.gatewayUsageRef);
    }
    return removedStorageRefs;
  }, input.assertCurrent);
  await removeUnreferencedGatewayCredentials(store, input.credentials, removedRefs);
}
