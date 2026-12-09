import { reconcileManagedGatewayBindingDraft } from './GatewayManagedBindingDraftReconciler';
import {
  rememberGatewayBindingReceipt,
  removeUnreferencedGatewayCredentials,
  retireGatewayUsageSource,
} from './GatewayProviderStateHelpers';

import type { GatewayClockPort, GatewayProviderStorePort } from '../../core/application/ports';
import type { GatewayCredentialStore } from '../adapters/output/GatewayCredentialStore';

interface GatewayDraftRecoveryPort {
  isMemberSaved(teamName: string, memberName: string): Promise<boolean>;
  getMemberModel?(
    teamName: string,
    memberName: string,
    options?: { requireModel?: boolean; ownershipSelection?: string }
  ): Promise<{ saved: boolean; model?: string; providerId?: string }>;
  hasSourceHistory(gatewayUsageRef: string): Promise<boolean>;
  onRecoveryFailure?(teamName: string): void;
  configurationOperation(teamName: string, operation: () => Promise<void>): Promise<void>;
}

export function hasLiveDraftOwnerProcess(ownerId: string): boolean {
  // New owners include their Desktop PID. Unknown legacy IDs are retained
  // conservatively: a second process may still be running an older build.
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(ownerId))
    return true;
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
  const eligible = (draftOwner: string | undefined): boolean =>
    Boolean(draftOwner) &&
    (owner === undefined
      ? !liveDraftOwners.has(draftOwner!) && !hasLiveDraftOwnerProcess(draftOwner!)
      : draftOwner === owner);
  const snapshot = await store.read();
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
  const pending = snapshot.bindings.filter((binding) => eligible(binding.draftOwner));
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
          credentials: input.credentials,
          shouldRecover: (binding) => eligible(binding.draftOwner),
        });
        return;
      }
      const saved = await drafts.isMemberSaved(receipt.teamName, receipt.memberName);
      const used = await drafts.hasSourceHistory(receipt.gatewayUsageRef);
      const removedStorageRef = await store.mutate((state) => {
        const index = state.bindings.findIndex(
          (binding) =>
            binding.teamName === receipt.teamName &&
            binding.memberName === receipt.memberName &&
            binding.gatewayUsageRef === receipt.gatewayUsageRef &&
            binding.boundAt === receipt.boundAt &&
            binding.draftOwner === receipt.draftOwner
        );
        if (index === -1 || !eligible(state.bindings[index].draftOwner)) return;
        const source = state.sources.find(
          (entry) => entry.gatewayUsageRef === receipt.gatewayUsageRef
        );
        if (saved || used || source?.hasRuntimeArtifact) {
          delete state.bindings[index].draftOwner;
          if (source) {
            delete source.draftOnly;
            delete source.draftOwner;
          }
        } else {
          state.bindings.splice(index, 1);
          retireGatewayUsageSource(state, receipt.gatewayUsageRef, clock.now().toISOString());
          if (source?.draftOnly) {
            rememberGatewayBindingReceipt(state, source);
            state.sources = state.sources.filter((entry) => entry !== source);
            return source.secretStorageRef;
          }
        }
      });
      if (removedStorageRef)
        await removeUnreferencedGatewayCredentials(store, input.credentials, [removedStorageRef]);
    });
  }
  for (const receipt of snapshot.sources.filter(
    (source) => source.draftOnly && eligible(source.draftOwner)
  )) {
    await attempt(receipt.teamName, async () => {
      const saved = await drafts.isMemberSaved(receipt.teamName, receipt.memberName);
      const used = await drafts.hasSourceHistory(receipt.gatewayUsageRef);
      const removedStorageRef = await store.mutate((state) => {
        const source = state.sources.find(
          (entry) =>
            entry.gatewayUsageRef === receipt.gatewayUsageRef &&
            entry.draftOwner === receipt.draftOwner &&
            entry.lastBoundAt === receipt.lastBoundAt
        );
        if (!source || !source.draftOnly || !eligible(source.draftOwner)) return;
        if (saved || used || source.hasRuntimeArtifact) {
          delete source.draftOnly;
          delete source.draftOwner;
        } else if (
          !state.bindings.some(
            (binding) =>
              binding.gatewayUsageRef === source.gatewayUsageRef ||
              binding.draftChange?.previous?.gatewayUsageRef === source.gatewayUsageRef
          )
        ) {
          rememberGatewayBindingReceipt(state, source);
          state.sources = state.sources.filter((entry) => entry !== source);
          return source.secretStorageRef;
        }
      });
      if (removedStorageRef)
        await removeUnreferencedGatewayCredentials(store, input.credentials, [removedStorageRef]);
    });
  }
  if (pending.length) onBindingsChanged?.();
}
