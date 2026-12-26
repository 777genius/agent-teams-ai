import { isDeepStrictEqual } from 'node:util';

import { isHostTeamSelectionKey } from '@features/agent-backend/contracts';

import { gatewayBindingKey, GatewayValidationError } from '../../core/domain/index';

import { gatewayHostCreationForSources } from './GatewayHostCreation';
import {
  assertGatewayHostOwnership,
  reconcileManagedGatewayBindingDraft,
} from './GatewayManagedBindingDraftReconciler';
import {
  getManagedModelRoute,
  removeUnreferencedGatewayCredentials,
  retainGatewayCredentialCleanup,
  retireGatewayUsageSource,
} from './GatewayProviderStateHelpers';

import type { GatewayUnbindMemberRequest } from '../../contracts/index';
import type {
  GatewayClockPort,
  GatewayProviderStorePort,
  GatewaySavedMemberModel,
  GatewaySavedModelReadOptions,
} from '../../core/application/ports';
import type { GatewayProviderState } from '../../core/domain';
import type { GatewayCredentialStore } from '../adapters/output/GatewayCredentialStore';

interface GatewayUnbindDraftPort {
  isMemberSaved(
    teamName: string,
    memberName: string,
    ownershipSelection?: string
  ): Promise<boolean>;
  getMemberModel?(
    teamName: string,
    memberName: string,
    options?: GatewaySavedModelReadOptions
  ): Promise<GatewaySavedMemberModel>;
  hasSourceHistory(gatewayUsageRef: string): Promise<boolean>;
  configurationOperation(teamName: string, operation: () => Promise<void>): Promise<void>;
}

export async function unbindGatewayMember(input: {
  store: GatewayProviderStorePort;
  clock: GatewayClockPort;
  drafts?: GatewayUnbindDraftPort;
  liveDraftOwners: Set<string>;
  onBindingsChanged?: () => void;
  teamName: string;
  memberName: string;
  request: GatewayUnbindMemberRequest;
  draftOwner?: string;
  assertCurrent?: () => void;
  ownershipSelection?: string;
  credentials?: Pick<GatewayCredentialStore, 'remove'>;
}): Promise<void> {
  const {
    store,
    clock,
    drafts,
    liveDraftOwners,
    onBindingsChanged,
    teamName,
    memberName,
    request,
    draftOwner,
  } = input;
  const { assertCurrent, ownershipSelection } = input;
  assertCurrent?.();
  const removedStorageRefs: string[] = [];
  const expected = request.expectedBinding;
  if ((request.discardDraft || request.retireSaved) && !expected)
    throw new GatewayValidationError(
      'An exact gateway binding is required for draft disposal or roster retirement.'
    );
  if (
    expected !== undefined &&
    (!expected ||
      typeof expected.gatewayUsageRef !== 'string' ||
      typeof expected.boundAt !== 'string')
  )
    throw new GatewayValidationError('Invalid expected gateway binding.');
  const remove = async (): Promise<void> => {
    assertCurrent?.();
    const snapshot = await store.read();
    const current = snapshot.bindings.find(
      (binding) => binding.teamName === teamName && binding.memberName === memberName
    );
    if (
      expected &&
      (!current ||
        current.gatewayUsageRef !== expected.gatewayUsageRef ||
        current.boundAt !== expected.boundAt)
    )
      return;
    const refs = [current?.gatewayUsageRef, current?.draftChange?.previous?.gatewayUsageRef];
    const originalSources = snapshot.sources.filter((entry) =>
      refs.includes(entry.gatewayUsageRef)
    );
    const hostCreation = gatewayHostCreationForSources(...originalSources);
    const pendingWitness = (state: GatewayProviderState) => ({
      binding: state.bindings.find(
        (binding) => binding.teamName === teamName && binding.memberName === memberName
      ),
      sources: state.sources
        .filter((entry) => refs.includes(entry.gatewayUsageRef))
        .map((source) => ({
          gatewayUsageRef: source.gatewayUsageRef,
          ownershipSelection: source.ownershipSelection,
          hostCreation: source.hostCreation,
          model: getManagedModelRoute(source),
        })),
    });
    const before = structuredClone(pendingWitness(snapshot));
    const pending = hostCreation
      ? await drafts?.getMemberModel?.(teamName, memberName, {
          hostCreation,
          requireModel: false,
          ownershipSelection: ownershipSelection ?? current?.ownershipSelection,
        })
      : undefined;
    if (hostCreation && !isHostTeamSelectionKey(pending?.ownershipSelection ?? ''))
      throw new Error('The original Host creation ownership is unavailable.');
    assertCurrent?.();
    const qualifiedSelection = pending?.ownershipSelection ?? ownershipSelection;
    const assertPendingCurrent = (state: GatewayProviderState) => {
      if (hostCreation && !isDeepStrictEqual(pendingWitness(state), before))
        throw new Error('The pending Host funding changed. Refresh and retry.');
    };
    if (expected && current) {
      const source = originalSources.find(
        (entry) => entry.gatewayUsageRef === current.gatewayUsageRef
      );
      if (request.retireSaved) {
        if (!draftOwner || !drafts || !source?.managed || current.draftOwner || current.draftChange)
          throw new GatewayValidationError(
            'A committed managed binding is required for roster retirement.'
          );
        if (await drafts.isMemberSaved(teamName, memberName, qualifiedSelection))
          throw new GatewayValidationError('The participant is still present in the saved roster.');
        const refs = [current.gatewayUsageRef];
        const history = new Map<string, boolean>();
        for (const ref of refs) history.set(ref, await drafts.hasSourceHistory(ref));
        const nowIso = clock.now().toISOString();
        await store.mutate((state) => {
          const index = state.bindings.findIndex(
            (binding) =>
              binding.teamName === teamName &&
              binding.memberName === memberName &&
              binding.gatewayUsageRef === expected.gatewayUsageRef &&
              binding.boundAt === expected.boundAt
          );
          if (index === -1) return;
          assertPendingCurrent(state);
          assertGatewayHostOwnership(state, state.bindings[index], qualifiedSelection);
          const [removed] = state.bindings.splice(index, 1);
          const sourceRefs = [
            ...new Set([
              removed.gatewayUsageRef,
              ...(removed.draftChange?.previous?.gatewayUsageRef
                ? [removed.draftChange.previous.gatewayUsageRef]
                : []),
            ]),
          ];
          for (const ref of sourceRefs) {
            retireGatewayUsageSource(state, ref, nowIso);
            const sourceToRetire = state.sources.find((entry) => entry.gatewayUsageRef === ref);
            if (!sourceToRetire) continue;
            if (
              sourceToRetire.draftOnly &&
              !sourceToRetire.hasRuntimeArtifact &&
              !history.get(ref)
            ) {
              removedStorageRefs.push(retainGatewayCredentialCleanup(state, sourceToRetire));
            } else {
              delete sourceToRetire.draftOnly;
              delete sourceToRetire.draftOwner;
            }
          }
        }, assertCurrent);
        return;
      }
      if (current.draftChange && draftOwner && source?.managed) {
        if (current.draftOwner !== draftOwner)
          throw new GatewayValidationError('This managed participant is being edited elsewhere.');
        if (request.discardDraft) {
          if (!drafts?.getMemberModel)
            throw new Error(
              'Saved member model evidence is unavailable for managed gateway recovery.'
            );
          await reconcileManagedGatewayBindingDraft({
            store: store,
            clock: clock,
            drafts: drafts,
            receipt: current,
            owner: draftOwner,
            assertCurrent,
            ownershipSelection,
            credentials: input.credentials,
          });
          return;
        }
        // An explicit ordinary-provider choice supersedes an in-flight
        // replacement draft. Preserve its original committed source so the
        // saved roster can either commit the detach or cancel it safely.
        await store.mutate((state) => {
          const index = state.bindings.findIndex(
            (binding) =>
              binding.teamName === teamName &&
              binding.memberName === memberName &&
              binding.gatewayUsageRef === expected.gatewayUsageRef &&
              binding.boundAt === expected.boundAt &&
              binding.draftOwner === draftOwner
          );
          if (index === -1) return;
          const binding = state.bindings[index];
          assertPendingCurrent(state);
          assertGatewayHostOwnership(state, binding, qualifiedSelection);
          binding.draftChange = {
            kind: 'detach',
            ...(binding.draftChange?.previous ? { previous: binding.draftChange.previous } : {}),
          };
        }, assertCurrent);
        liveDraftOwners.add(draftOwner);
        return;
      } else if (current.draftChange) {
        if (draftOwner && current.draftOwner !== draftOwner)
          throw new GatewayValidationError('This managed participant is being edited elsewhere.');
      } else if (draftOwner && source?.managed && drafts?.getMemberModel) {
        if (request.discardDraft) return;
        const savedModel = await drafts.getMemberModel(teamName, memberName, {
          hostCreation: source.hostCreation,
          requireModel: true,
          ...(ownershipSelection === undefined ? {} : { ownershipSelection }),
        });
        assertCurrent?.();
        await store.mutate((state) => {
          const index = state.bindings.findIndex(
            (binding) =>
              binding.teamName === teamName &&
              binding.memberName === memberName &&
              binding.gatewayUsageRef === expected.gatewayUsageRef &&
              binding.boundAt === expected.boundAt
          );
          if (index === -1) return;
          const binding = state.bindings[index];
          assertPendingCurrent(state);
          assertGatewayHostOwnership(
            state,
            binding,
            savedModel.ownershipSelection ?? qualifiedSelection
          );
          const stored = state.sources.find(
            (entry) => entry.gatewayUsageRef === binding.gatewayUsageRef
          );
          const route = getManagedModelRoute(stored);
          // As in draft reconciliation, only the requested owner's exact saved route
          // replaces provenance that a save-only Host Create kept from its authored name.
          const savedOwner =
            route &&
            savedModel.saved &&
            savedModel.model === route &&
            (savedModel.providerId ?? 'opencode') === 'opencode'
              ? savedModel.ownershipSelection
              : undefined;
          if (savedOwner) binding.ownershipSelection = savedOwner;
          else binding.ownershipSelection ??= ownershipSelection;
          const previous = binding.draftChange?.previous ?? {
            profileId: binding.profileId,
            apiKeyRef: binding.apiKeyRef,
            gatewayUsageRef: binding.gatewayUsageRef,
            boundAt: binding.boundAt,
            ...(savedModel.model ? { model: savedModel.model } : {}),
            ownershipSelection: binding.ownershipSelection,
          };
          if (stored && savedOwner) stored.ownershipSelection = savedOwner;
          binding.draftOwner = draftOwner;
          binding.draftChange = { kind: 'detach', previous };
        }, assertCurrent);
        liveDraftOwners.add(draftOwner);
        return;
      }
    }
    const saved =
      expected && drafts
        ? await drafts.isMemberSaved(teamName, memberName, qualifiedSelection)
        : true;
    const used =
      expected && drafts ? await drafts.hasSourceHistory(expected.gatewayUsageRef) : true;
    const nowIso = clock.now().toISOString();
    await store.mutate((state) => {
      const bindingId = gatewayBindingKey(teamName, memberName);
      const index = state.bindings.findIndex(
        (binding) => gatewayBindingKey(binding.teamName, binding.memberName) === bindingId
      );
      if (index === -1) return;
      const current = state.bindings[index];
      if (
        expected &&
        (current.gatewayUsageRef !== expected.gatewayUsageRef ||
          current.boundAt !== expected.boundAt)
      )
        return;
      assertPendingCurrent(state);
      assertGatewayHostOwnership(state, current, qualifiedSelection);
      const managedSource = state.sources.find(
        (entry) => entry.gatewayUsageRef === current.gatewayUsageRef
      );
      if (managedSource?.managed && !expected)
        throw new GatewayValidationError(
          'An exact Agent Teams AI subscription binding receipt is required to unbind.'
        );
      const [removed] = state.bindings.splice(index, 1);
      retireGatewayUsageSource(state, removed.gatewayUsageRef, nowIso);
      const source = state.sources.find(
        (entry) => entry.gatewayUsageRef === removed.gatewayUsageRef
      );
      if (source?.draftOnly && !source.hasRuntimeArtifact && !saved && !used) {
        removedStorageRefs.push(retainGatewayCredentialCleanup(state, source));
      }
    }, assertCurrent);
  };
  if (drafts) await drafts.configurationOperation(teamName, remove);
  else await remove();
  await removeUnreferencedGatewayCredentials(store, input.credentials, removedStorageRefs);
  onBindingsChanged?.();
}
