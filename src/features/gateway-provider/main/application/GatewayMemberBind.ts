import { deriveSecretFingerprint } from '@agent-teams/legacy-agent-host/management/secret-fingerprint';

import {
  gatewayBindingKey,
  GatewayValidationError,
  normalizeGatewayBaseUrl,
  requireGatewayName as requireName,
  utcDayAt,
} from '../../core/domain';
import {
  hashGatewayUsageRef,
  matchesSourceCredential,
} from '../adapters/output/GatewayCredentialStore';

import { gatewayHostCreationForSources } from './GatewayHostCreation';
import {
  getManagedModelRoute,
  issueGatewayBindingReceipt,
  retireOrRetainPreviousGatewaySource as retainPreviousSource,
} from './GatewayProviderStateHelpers';

import type {
  GatewayBindMemberRequest,
  GatewayCredentialStatus,
  GatewayMemberBindingDto,
  GetTokManagedBinding,
} from '../../contracts';
import type {
  GatewayBindingSnapshot,
  GatewayProviderState,
  GatewayUsageSource,
} from '../../core/domain';
import type { GatewayProviderServiceDeps } from './GatewayProviderService';

export async function bindGatewayMember(
  deps: GatewayProviderServiceDeps,
  request: GatewayBindMemberRequest,
  draftOwner?: string,
  managed?: GetTokManagedBinding,
  expectedBinding?: Pick<GatewayMemberBindingDto, 'gatewayUsageRef' | 'boundAt'> | null,
  assertCurrent?: () => void,
  expectedManagedEndpoint?: string,
  ownershipSelection?: string
): Promise<GatewayMemberBindingDto> {
  assertCurrent?.();
  const teamName = requireName(request.teamName, 'Team name');
  const memberName = requireName(request.memberName, 'Member name');
  const apiKey = request.apiKey.trim();
  if (!apiKey) throw new GatewayValidationError('Gateway API key is required.');
  const managedDraft = Boolean(managed && draftOwner && deps.drafts);
  if (managedDraft && !deps.drafts?.getMemberModel)
    throw new Error('Saved member model evidence is unavailable for managed gateway recovery.');
  const memberSaved =
    !draftOwner ||
    !deps.drafts ||
    (ownershipSelection === undefined
      ? await deps.drafts.isMemberSaved(teamName, memberName)
      : await deps.drafts.isMemberSaved(teamName, memberName, ownershipSelection));
  assertCurrent?.();
  const now = deps.clock.now();
  const nowIso = now.toISOString();
  let createdStorageRef: string | undefined;
  let preparedForPublication = false;

  const bind = async (state: GatewayProviderState) => {
    if (expectedBinding !== undefined) {
      const current = state.bindings.find(
        (item) => item.teamName === teamName && item.memberName === memberName
      );
      if (
        expectedBinding === null
          ? current !== undefined
          : !current ||
            current.gatewayUsageRef !== expectedBinding.gatewayUsageRef ||
            current.boundAt !== expectedBinding.boundAt
      )
        throw new GatewayValidationError(
          'The participant connection changed during Agent Teams AI subscription setup.'
        );
    }
    const profile = state.profiles.find((candidate) => candidate.id === request.profileId);
    if (!profile) throw new GatewayValidationError('Gateway profile was not found.');
    const baseUrl = normalizeGatewayBaseUrl({
      baseUrl: profile.baseUrl,
      allowPrivateNetwork: profile.allowPrivateNetwork,
    });
    // The GetTok endpoint was authenticated before profile lookup; a concurrent
    // settings edit must not redirect the newly issued managed credential.
    if (managed && baseUrl !== expectedManagedEndpoint)
      throw new GatewayValidationError(
        'Agent Teams AI subscription gateway endpoint changed during setup.'
      );

    let source: GatewayUsageSource | undefined;
    for (const candidate of state.sources) {
      const matches = await matchesSourceCredential(apiKey, candidate);
      assertCurrent?.();
      if (matches) {
        source = candidate;
        break;
      }
    }
    const bindingId = gatewayBindingKey(teamName, memberName);
    const bindingIndex = state.bindings.findIndex(
      (binding) => gatewayBindingKey(binding.teamName, binding.memberName) === bindingId
    );
    const previous = bindingIndex === -1 ? undefined : state.bindings[bindingIndex];
    const previousSource = previous
      ? state.sources.find((entry) => entry.gatewayUsageRef === previous.gatewayUsageRef)
      : undefined;
    const retainedPrevious = previous?.draftChange?.previous;
    const retainedSource = retainedPrevious
      ? state.sources.find((entry) => entry.gatewayUsageRef === retainedPrevious.gatewayUsageRef)
      : undefined;
    const requireModel = Boolean(
      (previousSource?.managed && !previous?.draftOwner && !previousSource.draftOnly) ||
      (retainedSource?.managed && !retainedPrevious?.draftOwner && !retainedSource.draftOnly)
    );
    const savedModel = managedDraft
      ? await deps.drafts!.getMemberModel!(teamName, memberName, {
          hostCreation: gatewayHostCreationForSources(previousSource, retainedSource),
          requireModel,
          ...(ownershipSelection === undefined ? {} : { ownershipSelection }),
        })
      : undefined;
    const saved = managedDraft ? false : memberSaved;
    const previousModel = previousSource?.managed
      ? getManagedModelRoute(previousSource)
      : savedModel?.model;
    const previousReceipt: GatewayBindingSnapshot | undefined = previous
      ? (retainedPrevious ?? {
          profileId: previous.profileId,
          apiKeyRef: previous.apiKeyRef,
          gatewayUsageRef: previous.gatewayUsageRef,
          boundAt: previous.boundAt,
          ...(previousModel ? { model: previousModel } : {}),
          ...(previous.draftOwner ? { draftOwner: previous.draftOwner } : {}),
          ownershipSelection: previous.ownershipSelection,
        })
      : undefined;
    assertCurrent?.();
    const previousSourceBoundAt = source?.lastBoundAt ?? null;
    if (source && source.canonicalEndpoint !== baseUrl) {
      throw new GatewayValidationError(
        'This key is already bound to another gateway endpoint. Use a new key for this profile.'
      );
    }
    if (source && (source.teamName !== teamName || source.memberName !== memberName)) {
      throw new GatewayValidationError(
        'This key belongs to another teammate. Use a new key for this teammate.'
      );
    }
    if (
      source &&
      (source.managed?.bindingId !== managed?.bindingId ||
        source.managed?.accountId !== managed?.accountId)
    )
      throw new GatewayValidationError('The credential already has a different managed owner.');

    const fingerprint = source?.keyFingerprintKdf
      ? await deriveSecretFingerprint(apiKey, source.keyFingerprintKdf)
      : await deriveSecretFingerprint(apiKey);
    assertCurrent?.();
    const gatewayUsageRef =
      source?.gatewayUsageRef ?? hashGatewayUsageRef(baseUrl, fingerprint.fingerprint);
    const storageRef = await deps.credentials.ensure({
      apiKey,
      keyFingerprint: fingerprint.fingerprint,
      keyFingerprintKdf: fingerprint.fingerprintKdf,
      teamName,
      memberName,
      existingStorageRef: source?.secretStorageRef,
      managed: managed !== undefined,
      assertCurrent,
    });
    if (storageRef !== source?.secretStorageRef) createdStorageRef = storageRef;
    assertCurrent?.();
    if (managed) {
      if (!deps.validateManagedBinding)
        throw new Error('Agent Teams AI subscription is unavailable.');
      await deps.validateManagedBinding(managed);
    }
    assertCurrent?.();

    if (!source) {
      source = {
        gatewayUsageRef,
        fundingSource: managed ? 'gettok' : 'other',
        managed,
        canonicalEndpoint: baseUrl,
        allowPrivateNetwork: profile.allowPrivateNetwork,
        keyFingerprint: fingerprint.fingerprint,
        keyFingerprintKdf: fingerprint.fingerprintKdf,
        secretStorageRef: storageRef,
        teamName,
        memberName,
        agentId: `${teamName}:${memberName}`,
        firstUsageDay: utcDayAt(now),
        createdAt: nowIso,
        lastBoundAt: nowIso,
        draftOnly: !saved ? true : undefined,
        draftOwner: !saved ? draftOwner : undefined,
        ownershipSelection,
        hasActiveBinding: true,
        hasRuntimeArtifact: false,
      };
      state.sources.push(source);
    } else {
      // Replaying an existing recipient can enrich a legacy receipt without
      // allocating a new source or changing its managed owner.
      if (source.managed && managed?.groupId && managed.subscriptionId) {
        source.managed = {
          ...source.managed,
          groupId: managed.groupId,
          subscriptionId: managed.subscriptionId,
        };
      }
      if (ownershipSelection !== undefined) source.ownershipSelection = ownershipSelection;
      source.agentId ??= `${teamName}:${memberName}`;
      source.keyFingerprint = fingerprint.fingerprint;
      source.keyFingerprintKdf = fingerprint.fingerprintKdf;
      source.secretStorageRef = storageRef;
      source.hasActiveBinding = true;
      delete source.lastUnboundAt;
    }

    const conflicting = state.bindings.find(
      (binding) =>
        binding.gatewayUsageRef === source.gatewayUsageRef &&
        gatewayBindingKey(binding.teamName, binding.memberName) !== bindingId
    );
    if (conflicting) {
      throw new GatewayValidationError('This gateway key is already bound to another teammate.');
    }

    const provisional = managedDraft || (!saved && (!previous || Boolean(previous.draftOwner)));
    const boundAt = issueGatewayBindingReceipt(
      state,
      source,
      now,
      previous?.boundAt,
      previousSourceBoundAt
    );
    const binding = {
      ownershipSelection:
        ownershipSelection ?? previous?.ownershipSelection ?? source.ownershipSelection,
      ...(provisional ? { draftOwner } : {}),
      ...(managedDraft
        ? {
            draftChange: {
              kind: 'replacement' as const,
              ...(previousReceipt ? { previous: previousReceipt } : {}),
            },
          }
        : {}),
      teamName,
      memberName,
      profileId: profile.id,
      apiKeyRef: storageRef,
      gatewayUsageRef: source.gatewayUsageRef,
      boundAt,
    };
    if (!provisional) {
      delete source.draftOnly;
      delete source.draftOwner;
    } else if (source.draftOnly) source.draftOwner = draftOwner;
    source.lastBoundAt = nowIso;
    if (bindingIndex === -1) {
      state.bindings.push(binding);
    } else {
      const previous = state.bindings[bindingIndex];
      state.bindings[bindingIndex] = binding;
      if (previous.gatewayUsageRef !== source.gatewayUsageRef)
        retainPreviousSource(state, previous, binding, managedDraft, nowIso);
    }
    preparedForPublication = true;
    return {
      teamName,
      memberName,
      profileId: profile.id,
      profileDisplayName: profile.displayName,
      gatewayUsageRef: binding.gatewayUsageRef,
      boundAt: binding.boundAt,
      credentialStatus: 'ready' as GatewayCredentialStatus,
      managed: source.managed,
      managedModelRoute: getManagedModelRoute(source),
      ...(source.managed && !binding.draftOwner && !source.draftOnly
        ? { managedSaved: true as const }
        : {}),
      ...(binding.draftChange ? { managedDraftChange: binding.draftChange.kind } : {}),
    };
  };
  try {
    return await deps.store.mutate(bind, assertCurrent);
  } catch (error) {
    if (createdStorageRef) {
      // The guarded writer may reject after rename. Delete only a proven
      // unpublished credential; an unreadable outcome is not rollback proof.
      const snapshot = preparedForPublication
        ? await deps.store.read().catch(() => undefined)
        : undefined;
      if (
        !preparedForPublication ||
        (snapshot &&
          !snapshot.sources.some((source) => source.secretStorageRef === createdStorageRef) &&
          !snapshot.bindings.some((binding) => binding.apiKeyRef === createdStorageRef))
      )
        await deps.credentials.remove(createdStorageRef).catch(() => undefined);
    }
    throw error;
  }
}
