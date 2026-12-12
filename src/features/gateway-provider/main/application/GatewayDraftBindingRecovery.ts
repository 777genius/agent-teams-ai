import os from 'node:os';

import { readGatewayLegacyDraftObservation } from '../../core/domain';

import { reconcileManagedGatewayBindingDraft } from './GatewayManagedBindingDraftReconciler';
import {
  getManagedModelRoute,
  isGatewayCredentialCleanupPending,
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
import type { GatewayLegacyDraftObservation } from '../../core/domain';
import type { GatewayCredentialStore } from '../adapters/output/GatewayCredentialStore';

interface GatewayDraftRecoveryPort {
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
  onRecoveryFailure?(teamName: string): void;
  configurationOperation(teamName: string, operation: () => Promise<void>): Promise<void>;
}

const LEGACY_OWNER_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function readSystemUptime(): number | null {
  try {
    const seconds = os.uptime();
    return Number.isFinite(seconds) && seconds >= 0 ? seconds : null;
  } catch {
    return null;
  }
}

function validLegacyReceipt(ownerId: string | undefined, receiptAt: string): boolean {
  if (!ownerId || !LEGACY_OWNER_PATTERN.test(ownerId)) return false;
  const parsed = Date.parse(receiptAt);
  return Number.isFinite(parsed) && new Date(parsed).toISOString() === receiptAt;
}

export function hasLiveDraftOwnerProcess(ownerId: string): boolean {
  // A UUID's first segment can be entirely decimal; it still carries no PID.
  if (LEGACY_OWNER_PATTERN.test(ownerId)) return true;
  const match = /^([1-9][0-9]{0,9})-/.exec(ownerId);
  if (!match) return true;
  const pid = Number(match[1]);
  if (!Number.isSafeInteger(pid) || pid <= 1) return true;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}

export async function recoverGatewayDraftBindings(input: {
  store: GatewayProviderStorePort;
  clock: GatewayClockPort;
  drafts: GatewayDraftRecoveryPort;
  liveDraftOwners: Set<string>;
  owner?: string;
  onBindingsChanged?: () => void;
  credentials?: Pick<GatewayCredentialStore, 'remove'>;
}): Promise<void> {
  const { store, clock, drafts, liveDraftOwners, owner, onBindingsChanged } = input;
  if (owner !== undefined) liveDraftOwners.delete(owner);
  const needsObservation = (
    draftOwner: string | undefined,
    gatewayUsageRef: string,
    receiptAt: string,
    observation: GatewayLegacyDraftObservation | undefined
  ): boolean =>
    owner === undefined &&
    validLegacyReceipt(draftOwner, receiptAt) &&
    !liveDraftOwners.has(draftOwner!) &&
    !readGatewayLegacyDraftObservation(observation, draftOwner, gatewayUsageRef, receiptAt);
  let snapshot = await store.read();
  if (
    snapshot.bindings.some((binding) =>
      needsObservation(
        binding.draftOwner,
        binding.gatewayUsageRef,
        binding.boundAt,
        binding.legacyDraftObservation
      )
    ) ||
    snapshot.sources.some(
      (source) =>
        source.draftOnly &&
        needsObservation(
          source.draftOwner,
          source.gatewayUsageRef,
          source.lastBoundAt,
          source.legacyDraftObservation
        )
    )
  ) {
    snapshot = await store.mutate((state) => {
      const observe = (
        draftOwner: string | undefined,
        gatewayUsageRef: string,
        receiptAt: string,
        observation: GatewayLegacyDraftObservation | undefined
      ) => {
        if (!needsObservation(draftOwner, gatewayUsageRef, receiptAt, observation))
          return observation;
        const systemUptimeSeconds = readSystemUptime();
        return systemUptimeSeconds === null
          ? undefined
          : { ownerId: draftOwner!, gatewayUsageRef, receiptAt, systemUptimeSeconds };
      };
      for (const binding of state.bindings)
        binding.legacyDraftObservation = observe(
          binding.draftOwner,
          binding.gatewayUsageRef,
          binding.boundAt,
          binding.legacyDraftObservation
        );
      for (const source of state.sources)
        if (source.draftOnly)
          source.legacyDraftObservation = observe(
            source.draftOwner,
            source.gatewayUsageRef,
            source.lastBoundAt,
            source.legacyDraftObservation
          );
      return structuredClone(state);
    });
  }
  const eligible = (
    draftOwner: string | undefined,
    gatewayUsageRef: string,
    receiptAt: string,
    observation: GatewayLegacyDraftObservation | undefined
  ): boolean => {
    if (!draftOwner) return false;
    if (owner !== undefined) return draftOwner === owner;
    if (liveDraftOwners.has(draftOwner)) return false;
    if (!LEGACY_OWNER_PATTERN.test(draftOwner)) return !hasLiveDraftOwnerProcess(draftOwner);
    if (!validLegacyReceipt(draftOwner, receiptAt)) return false;
    const previous = readGatewayLegacyDraftObservation(
      observation,
      draftOwner,
      gatewayUsageRef,
      receiptAt
    );
    // Sample after the receipt read, not before an awaited store operation: another
    // process may have recorded a later observation during that wait in this boot.
    const currentUptime = readSystemUptime();
    return Boolean(
      previous && currentUptime !== null && currentUptime < previous.systemUptimeSeconds
    );
  };
  const failedTeams = new Set<string>();
  const attempt = async (teamName: string, operation: () => Promise<void>): Promise<void> => {
    if (failedTeams.has(teamName)) return;
    try {
      await drafts.configurationOperation(teamName, operation);
    } catch {
      // A missing/unreadable roster is not proof of abandonment.
      failedTeams.add(teamName);
      drafts.onRecoveryFailure?.(teamName);
    }
  };
  const pending = snapshot.bindings.filter((binding) =>
    eligible(
      binding.draftOwner,
      binding.gatewayUsageRef,
      binding.boundAt,
      binding.legacyDraftObservation
    )
  );
  for (const receipt of pending) {
    await attempt(receipt.teamName, async () => {
      const source = snapshot.sources.find(
        (entry) => entry.gatewayUsageRef === receipt.gatewayUsageRef
      );
      if (source?.managed) {
        if (!drafts.getMemberModel)
          throw new Error(
            'Saved member model evidence is unavailable for managed gateway recovery.'
          );
        await reconcileManagedGatewayBindingDraft({
          store,
          clock,
          drafts: {
            getMemberModel: drafts.getMemberModel.bind(drafts),
            hasSourceHistory: drafts.hasSourceHistory.bind(drafts),
          },
          receipt,
          owner,
          ownershipSelection: receipt.ownershipSelection,
          credentials: input.credentials,
          shouldRecover: (binding) =>
            eligible(
              binding.draftOwner,
              binding.gatewayUsageRef,
              binding.boundAt,
              binding.legacyDraftObservation
            ),
        });
        return;
      }
      const saved = await drafts.isMemberSaved(
        receipt.teamName,
        receipt.memberName,
        receipt.ownershipSelection
      );
      const used = await drafts.hasSourceHistory(receipt.gatewayUsageRef);
      const removedStorageRef = await store.mutate((state) => {
        const index = state.bindings.findIndex(
          (binding) =>
            binding.teamName === receipt.teamName &&
            binding.memberName === receipt.memberName &&
            binding.gatewayUsageRef === receipt.gatewayUsageRef &&
            binding.boundAt === receipt.boundAt &&
            binding.draftOwner === receipt.draftOwner &&
            binding.ownershipSelection === receipt.ownershipSelection
        );
        if (
          index === -1 ||
          !eligible(
            state.bindings[index].draftOwner,
            state.bindings[index].gatewayUsageRef,
            state.bindings[index].boundAt,
            state.bindings[index].legacyDraftObservation
          )
        )
          return;
        const source = state.sources.find(
          (entry) => entry.gatewayUsageRef === receipt.gatewayUsageRef
        );
        if (saved || used || source?.hasRuntimeArtifact) {
          delete state.bindings[index].draftOwner;
          delete state.bindings[index].legacyDraftObservation;
          if (source) {
            delete source.draftOnly;
            delete source.draftOwner;
            delete source.legacyDraftObservation;
          }
        } else {
          state.bindings.splice(index, 1);
          retireGatewayUsageSource(state, receipt.gatewayUsageRef, clock.now().toISOString());
          if (source?.draftOnly) return retainGatewayCredentialCleanup(state, source);
        }
      });
      if (removedStorageRef)
        await removeUnreferencedGatewayCredentials(store, input.credentials, [removedStorageRef]);
    });
  }
  for (const receipt of snapshot.sources.filter(
    (source) =>
      source.draftOnly &&
      (isGatewayCredentialCleanupPending(source) ||
        eligible(
          source.draftOwner,
          source.gatewayUsageRef,
          source.lastBoundAt,
          source.legacyDraftObservation
        ))
  )) {
    await attempt(receipt.teamName, async () => {
      let saved: boolean;
      let ownershipSelection: string | undefined;
      if (receipt.hostCreation) {
        if (!drafts.getMemberModel) throw new Error('Host creation ownership is unavailable.');
        const original = await drafts.getMemberModel(receipt.teamName, receipt.memberName, {
          requireModel: false,
          ownershipSelection: receipt.ownershipSelection,
          hostCreation: receipt.hostCreation,
        });
        saved =
          original.saved &&
          original.providerId === 'opencode' &&
          original.model === getManagedModelRoute(receipt);
        ownershipSelection = original.ownershipSelection;
      } else {
        saved = isGatewayCredentialCleanupPending(receipt)
          ? false
          : await drafts.isMemberSaved(
              receipt.teamName,
              receipt.memberName,
              receipt.ownershipSelection
            );
      }
      const used = await drafts.hasSourceHistory(receipt.gatewayUsageRef);
      const removedStorageRef = await store.mutate((state) => {
        const source = state.sources.find(
          (entry) =>
            entry.gatewayUsageRef === receipt.gatewayUsageRef &&
            entry.draftOwner === receipt.draftOwner &&
            entry.lastBoundAt === receipt.lastBoundAt &&
            entry.ownershipSelection === receipt.ownershipSelection
        );
        if (
          !source ||
          !source.draftOnly ||
          (!isGatewayCredentialCleanupPending(source) &&
            !eligible(
              source.draftOwner,
              source.gatewayUsageRef,
              source.lastBoundAt,
              source.legacyDraftObservation
            ))
        )
          return;
        if (saved || used || source.hasRuntimeArtifact) {
          delete source.hostCreation;
          if (ownershipSelection) source.ownershipSelection = ownershipSelection;
          delete source.draftOnly;
          delete source.draftOwner;
          delete source.legacyDraftObservation;
        } else if (
          !state.bindings.some(
            (binding) =>
              binding.gatewayUsageRef === source.gatewayUsageRef ||
              binding.draftChange?.previous?.gatewayUsageRef === source.gatewayUsageRef
          )
        ) {
          retireGatewayUsageSource(state, source.gatewayUsageRef, clock.now().toISOString());
          return retainGatewayCredentialCleanup(state, source);
        }
      });
      if (removedStorageRef)
        await removeUnreferencedGatewayCredentials(store, input.credentials, [removedStorageRef]);
    });
  }
  if (pending.length) onBindingsChanged?.();
}
