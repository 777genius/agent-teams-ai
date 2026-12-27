import crypto from 'node:crypto';

import { GatewayStorePublicationError } from '../../core/application/ports';
import {
  GatewayValidationError,
  normalizeGatewayBaseUrl,
  requireGatewayName as requireName,
  resolveGatewayConnectionSpec,
} from '../../core/domain/index';
import {
  GatewayCredentialError,
  matchesSourceCredential,
} from '../adapters/output/GatewayCredentialStore';
import { probeGatewayModels, readGatewayUsageDay } from '../adapters/output/HttpGatewayClient';

import {
  cancelPurgeRetirement,
  completePurgeRetirement,
  preparePurgeRetirement,
  retireGatewayBindings,
} from './gatewayBindingRetirement';
import {
  hasLiveDraftOwnerProcess,
  recoverGatewayDraftBindings,
} from './GatewayDraftBindingRecovery';
import { forgetHostTeamCreation, retainHostTeamCreation } from './GatewayHostCreation';
import { reconcileManagedGatewayBindingDraft } from './GatewayManagedBindingDraftReconciler';
import { bindGatewayMember } from './GatewayMemberBind';
import { unbindGatewayMember } from './GatewayMemberUnbind';
import { getManagedModelRoute, sourceToUsageInfo } from './GatewayProviderStateHelpers';

import type {
  GatewayBindMemberRequest,
  GatewayMemberBindingDto,
  GatewayProbeModelsRequest,
  GatewayProfileDto,
  GatewayProfileSaveRequest,
  GatewayUnbindMemberRequest,
  GetTokManagedBinding,
} from '../../contracts/index';
import type {
  GatewayClockPort,
  GatewayProviderStorePort,
  GatewaySavedMemberModel,
  GatewaySavedModelReadOptions,
} from '../../core/application/ports';
import type { GatewayModelUsage, GatewayUsageSourceInfo } from '../../core/application/usage';
import type {
  GatewayConnectionSpec,
  GatewayHostCreationReceipt,
  GatewayProviderState,
  GatewayPurgeRetirementIntent,
  GatewayUsageSource,
} from '../../core/domain/index';
import type { GatewayCredentialStore } from '../adapters/output/GatewayCredentialStore';
import type { GatewayMemberRetirementReceipt } from './gatewayBindingRetirement';

export { sourceToUsageInfo } from './GatewayProviderStateHelpers';

export interface ResolvedMemberGatewayConnection {
  fundingSource?: 'gettok' | 'other';
  managed?: GetTokManagedBinding;
  spec: GatewayConnectionSpec;
  apiKey: string;
  gatewayUsageRef: string;
  teamName: string;
  memberName: string;
}

export interface ResolveMemberGatewayConnectionOptions {
  managedOnly?: boolean;
  /** Exact source-specific route submitted by original native preparation. */
  submittedManagedRoute?: string;
  ownershipSelection?: string;
  /** Main-owned preparation inside the original roster command's already-held fence. */
  observeCommittedRoster?: boolean;
}

export interface GatewayProviderServiceDeps {
  store: GatewayProviderStorePort;
  credentials: Pick<GatewayCredentialStore, 'ensure' | 'readExact' | 'status' | 'remove'>;
  clock: GatewayClockPort;
  probeModels?: typeof probeGatewayModels;
  readUsageDay?: typeof readGatewayUsageDay;
  onBindingsChanged?: () => void;
  validateManagedBinding?: (binding: GetTokManagedBinding) => Promise<void>;
  readManagedUsageDay?: (
    binding: GetTokManagedBinding,
    day: string
  ) => Promise<GatewayModelUsage[]>;
  drafts?: {
    isMemberSaved(
      teamName: string,
      memberName: string,
      ownershipSelection?: string
    ): Promise<boolean>;
    isManagedModelSaved?(
      teamName: string,
      memberName: string,
      modelRoute: string,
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
  };
}

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function requireDay(value: string): string {
  if (!DAY_PATTERN.test(value)) throw new GatewayValidationError('Invalid gateway usage day.');
  return value;
}

function toProfileDto(profile: GatewayProviderState['profiles'][number]): GatewayProfileDto {
  return { ...profile };
}

function bindingReferencesProfile(
  binding: GatewayProviderState['bindings'][number],
  profileId: string
): boolean {
  return binding.profileId === profileId || binding.draftChange?.previous?.profileId === profileId;
}

export class GatewayProviderService {
  private readonly store: GatewayProviderStorePort;
  private readonly credentials: GatewayProviderServiceDeps['credentials'];
  private readonly clock: GatewayClockPort;
  private readonly probeModelsImpl: typeof probeGatewayModels;
  private readonly readUsageDayImpl: typeof readGatewayUsageDay;
  private readonly onBindingsChanged?: () => void;
  private readonly drafts?: GatewayProviderServiceDeps['drafts'];
  private readonly liveDraftOwners = new Set<string>();

  constructor(private readonly deps: GatewayProviderServiceDeps) {
    this.store = deps.store;
    this.drafts = deps.drafts;
    this.credentials = deps.credentials;
    this.clock = deps.clock;
    this.probeModelsImpl = deps.probeModels ?? probeGatewayModels;
    this.readUsageDayImpl = deps.readUsageDay ?? readGatewayUsageDay;
    this.onBindingsChanged = deps.onBindingsChanged;
  }

  async listProfiles(): Promise<GatewayProfileDto[]> {
    const state = await this.store.read();
    return state.profiles
      .slice()
      .sort((left, right) => left.displayName.localeCompare(right.displayName))
      .map(toProfileDto);
  }

  async saveProfile(request: GatewayProfileSaveRequest): Promise<GatewayProfileDto> {
    const displayName = requireName(request.displayName, 'Profile name');
    const now = this.clock.now().toISOString();
    return this.store.mutate((state) => {
      if (request.id) {
        const index = state.profiles.findIndex((profile) => profile.id === request.id);
        if (index === -1) throw new GatewayValidationError('Gateway profile was not found.');
        const existing = state.profiles[index];
        const baseUrl = normalizeGatewayBaseUrl({
          baseUrl: request.baseUrl,
          allowPrivateNetwork: request.allowPrivateNetwork,
        });
        if (
          baseUrl !== existing.baseUrl &&
          state.bindings.some((binding) => bindingReferencesProfile(binding, existing.id))
        ) {
          throw new GatewayValidationError(
            'Unbind teammates from this profile before changing its URL, or create another profile.'
          );
        }
        state.profiles[index] = {
          ...existing,
          displayName,
          baseUrl,
          allowPrivateNetwork: request.allowPrivateNetwork === true,
          updatedAt: now,
        };
        return toProfileDto(state.profiles[index]);
      }

      const baseUrl = normalizeGatewayBaseUrl({
        baseUrl: request.baseUrl,
        allowPrivateNetwork: request.allowPrivateNetwork,
      });
      const profile = {
        id: crypto.randomUUID(),
        displayName,
        baseUrl,
        allowPrivateNetwork: request.allowPrivateNetwork === true,
        createdAt: now,
        updatedAt: now,
      };
      state.profiles.push(profile);
      return toProfileDto(profile);
    });
  }

  async deleteProfile(id: string): Promise<void> {
    await this.store.mutate((state) => {
      if (state.bindings.some((binding) => bindingReferencesProfile(binding, id))) {
        throw new GatewayValidationError('Unbind teammates from this profile before deleting it.');
      }
      const index = state.profiles.findIndex((profile) => profile.id === id);
      if (index === -1) throw new GatewayValidationError('Gateway profile was not found.');
      state.profiles.splice(index, 1);
    });
  }

  async listBindings(teamName?: string, draftOwner?: string): Promise<GatewayMemberBindingDto[]> {
    const state = await this.store.read();
    const bindings = state.bindings.filter(
      (binding) =>
        (!teamName || binding.teamName === teamName) &&
        !(draftOwner && binding.draftOwner === draftOwner && binding.draftChange?.kind === 'detach')
    );
    const result: GatewayMemberBindingDto[] = [];
    for (const binding of bindings) {
      const profile = state.profiles.find((candidate) => candidate.id === binding.profileId);
      const source = state.sources.find(
        (candidate) => candidate.gatewayUsageRef === binding.gatewayUsageRef
      );
      const credentialStatus = source
        ? await this.credentials.status(
            source.secretStorageRef,
            source.keyFingerprint,
            source.keyFingerprintKdf
          )
        : 'credential_missing';
      result.push({
        teamName: binding.teamName,
        memberName: binding.memberName,
        profileId: binding.profileId,
        profileDisplayName: profile?.displayName ?? 'Deleted profile',
        gatewayUsageRef: binding.gatewayUsageRef,
        boundAt: binding.boundAt,
        credentialStatus,
        managed: source?.managed,
        managedModelRoute: getManagedModelRoute(source),
        ...(source?.managed && !binding.draftOwner && !source.draftOnly
          ? { managedSaved: true as const }
          : {}),
        ...(binding.draftChange ? { managedDraftChange: binding.draftChange.kind } : {}),
      });
    }
    return result;
  }

  async probeModels(request: GatewayProbeModelsRequest): Promise<string[]> {
    const apiKey = request.apiKey.trim();
    if (!apiKey) throw new GatewayValidationError('Gateway API key is required.');
    const state = await this.store.read();
    const profile = state.profiles.find((candidate) => candidate.id === request.profileId);
    if (!profile) throw new GatewayValidationError('Gateway profile was not found.');
    const baseUrl = normalizeGatewayBaseUrl({
      baseUrl: profile.baseUrl,
      allowPrivateNetwork: profile.allowPrivateNetwork,
    });
    await this.assertKeyAvailableForEndpoint(state, apiKey, baseUrl);
    return this.probeModelsImpl({ baseUrl, apiKey });
  }

  async bindMember(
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
    if (draftOwner && this.drafts) this.liveDraftOwners.add(draftOwner);
    let result!: GatewayMemberBindingDto;
    try {
      if (this.drafts) {
        await this.drafts.configurationOperation(teamName, async () => {
          result = await bindGatewayMember(
            this.deps,
            request,
            draftOwner,
            managed,
            expectedBinding,
            assertCurrent,
            expectedManagedEndpoint,
            ownershipSelection
          );
        });
      } else {
        result = await bindGatewayMember(
          this.deps,
          request,
          draftOwner,
          managed,
          expectedBinding,
          assertCurrent,
          expectedManagedEndpoint,
          ownershipSelection
        );
      }
    } catch (error) {
      // Invalidate observers only; strict store reads keep retirement behind durable publication.
      if (error instanceof GatewayStorePublicationError) this.onBindingsChanged?.();
      throw error;
    }
    this.onBindingsChanged?.();
    return result;
  }

  async reconcileGatewayDraftBindings(
    teamName: string,
    memberNames: readonly string[],
    owner?: string,
    assertCurrent?: () => void,
    ownershipSelection?: string
  ): Promise<void> {
    assertCurrent?.();
    const drafts = this.drafts;
    if (!drafts?.getMemberModel) return;
    const wanted = new Set(memberNames.map((name) => name.trim()).filter(Boolean));
    if (!wanted.size) return;
    const snapshot = await this.store.read();
    for (const receipt of snapshot.bindings.filter(
      (binding) =>
        binding.teamName === teamName &&
        wanted.has(binding.memberName) &&
        Boolean(binding.draftOwner || binding.draftChange) &&
        (owner === undefined || binding.draftOwner === owner)
    )) {
      const source = snapshot.sources.find(
        (entry) => entry.gatewayUsageRef === receipt.gatewayUsageRef
      );
      if (!source?.managed) continue;
      await drafts.configurationOperation(teamName, () =>
        reconcileManagedGatewayBindingDraft({
          store: this.store,
          clock: this.clock,
          drafts,
          receipt,
          owner,
          assertCurrent,
          ownershipSelection,
          credentials: this.credentials,
          preserveUnpersisted: Boolean(
            receipt.draftOwner && this.liveDraftOwners.has(receipt.draftOwner)
          ),
        })
      );
    }
    assertCurrent?.();
    this.onBindingsChanged?.();
  }

  async recoverDraftBindings(owner?: string): Promise<void> {
    if (!this.drafts) return;
    await recoverGatewayDraftBindings({
      store: this.store,
      clock: this.clock,
      drafts: this.drafts,
      liveDraftOwners: this.liveDraftOwners,
      owner,
      onBindingsChanged: this.onBindingsChanged,
      credentials: this.credentials,
    });
  }

  async unbindMember(
    request: GatewayUnbindMemberRequest,
    assertCurrent?: () => void,
    ownershipSelection?: string,
    draftOwner?: string
  ): Promise<void> {
    await unbindGatewayMember({
      store: this.store,
      clock: this.clock,
      drafts: this.drafts,
      liveDraftOwners: this.liveDraftOwners,
      onBindingsChanged: () => this.onBindingsChanged?.(),
      teamName: requireName(request.teamName, 'Team name'),
      memberName: requireName(request.memberName, 'Member name'),
      request,
      draftOwner,
      assertCurrent,
      ownershipSelection,
      credentials: this.credentials,
    });
  }

  unbindTeam(teamName: string, assertCurrent?: () => void): Promise<void> {
    return this.retireBindings(teamName, undefined, assertCurrent);
  }

  /** Called by Main after an original, confirmed roster removal under its configuration fence. */
  retireMemberBindings(
    teamName: string,
    receipts: readonly GatewayMemberRetirementReceipt[],
    assertCurrent: () => void
  ): Promise<void> {
    return this.retireBindings(teamName, receipts, assertCurrent);
  }

  retainHostTeamCreation(
    receipts: readonly GatewayHostCreationReceipt[]
  ): Promise<GatewayHostCreationReceipt[]> {
    return retainHostTeamCreation(this.store, receipts);
  }

  forgetHostTeamCreation(receipts: readonly GatewayHostCreationReceipt[]): Promise<void> {
    return forgetHostTeamCreation(this.store, receipts);
  }

  prepareTeamPurgeRetirement(input: Omit<GatewayPurgeRetirementIntent, 'receipts'>): Promise<void> {
    return preparePurgeRetirement(this.store, input);
  }

  async completeTeamPurgeRetirement(
    identity: Omit<GatewayPurgeRetirementIntent, 'receipts'>
  ): Promise<void> {
    const removedCount = await completePurgeRetirement(this.store, this.clock, identity);
    if (removedCount) this.onBindingsChanged?.();
  }

  cancelTeamPurgeRetirement(
    identity: Omit<GatewayPurgeRetirementIntent, 'receipts'>
  ): Promise<void> {
    return cancelPurgeRetirement(this.store, identity);
  }

  async listPendingTeamPurgeRetirements(): Promise<GatewayPurgeRetirementIntent[]> {
    const state = await this.store.read();
    return structuredClone(state.pendingTeamRetirements ?? []);
  }

  private async retireBindings(
    teamName: string,
    receipts: readonly GatewayMemberRetirementReceipt[] | undefined,
    assertCurrent?: () => void
  ): Promise<void> {
    await retireGatewayBindings(this.store, this.clock, teamName, receipts, assertCurrent);
    this.onBindingsChanged?.();
  }

  async resolveMemberConnection(
    teamName: string,
    memberName: string,
    model?: string,
    options?: ResolveMemberGatewayConnectionOptions
  ): Promise<ResolvedMemberGatewayConnection | null> {
    const before = await this.store.read();
    const draft = before.bindings.find(
      (candidate) => candidate.teamName === teamName && candidate.memberName === memberName
    );
    if (draft?.draftChange) {
      if (!this.drafts?.getMemberModel)
        throw new Error('Saved member model evidence is unavailable for managed gateway recovery.');
      const liveDraft = Boolean(
        draft.draftOwner &&
        (this.liveDraftOwners.has(draft.draftOwner) || hasLiveDraftOwnerProcess(draft.draftOwner))
      );
      // A managed-only lead lookup is part of launch preparation. An explicit
      // detach draft means this launch is using ordinary funding; do not interpret
      // the still-saved GetTok model as cancellation of that user intent.
      if (
        options?.managedOnly &&
        memberName === 'team-lead' &&
        liveDraft &&
        !options.submittedManagedRoute &&
        draft.draftChange.kind === 'detach'
      )
        return null;
      const submittedRoute = liveDraft ? options?.submittedManagedRoute : undefined;
      if (submittedRoute && draft.draftChange.kind === 'replacement') {
        const draftSource = before.sources.find(
          (source) => source.gatewayUsageRef === draft.gatewayUsageRef
        );
        const retainedSource = before.sources.find(
          (source) => source.gatewayUsageRef === draft.draftChange?.previous?.gatewayUsageRef
        );
        if (
          getManagedModelRoute(draftSource) !== submittedRoute &&
          getManagedModelRoute(retainedSource) !== submittedRoute
        )
          throw new Error(
            'The submitted Agent Teams AI subscription lead route changed. Select its model again.'
          );
      }
      if (!liveDraft || draft.draftChange.kind !== 'detach')
        await reconcileManagedGatewayBindingDraft({
          store: this.store,
          clock: this.clock,
          drafts: this.drafts,
          receipt: draft,
          owner: draft.draftOwner,
          ownershipSelection: options?.ownershipSelection,
          ...(options?.observeCommittedRoster ? { observeCommittedRoster: true } : {}),
          credentials: this.credentials,
          preserveUnpersisted: liveDraft,
          preserveSubmittingRoute: liveDraft
            ? getManagedModelRoute(
                before.sources.find((entry) => entry.gatewayUsageRef === draft.gatewayUsageRef)
              )
            : submittedRoute,
        });
    }
    const state = await this.store.read();
    const storedBinding = state.bindings.find(
      (candidate) => candidate.teamName === teamName && candidate.memberName === memberName
    );
    const previous = storedBinding?.draftChange?.previous;
    const previousRoute = getManagedModelRoute(
      state.sources.find((source) => source.gatewayUsageRef === previous?.gatewayUsageRef)
    );
    // Ordinary reads use the retained saved source during an uncommitted editor choice.
    const binding =
      previous &&
      storedBinding?.draftOwner &&
      (this.liveDraftOwners.has(storedBinding.draftOwner) ||
        hasLiveDraftOwnerProcess(storedBinding.draftOwner)) &&
      (!options?.submittedManagedRoute ||
        storedBinding.draftChange?.kind === 'detach' ||
        options.submittedManagedRoute === previousRoute)
        ? previous
        : storedBinding;
    if (!binding) return null;
    // A saved launch may still use A while an editor owns provisional B. Its
    // retained receipt is authority only while the current saved roster names A.
    if (binding === previous && options?.submittedManagedRoute) {
      if (!this.drafts?.getMemberModel)
        throw new Error('Saved member model evidence is unavailable for managed gateway recovery.');
      const saved = await this.drafts.getMemberModel(teamName, memberName, {
        requireModel: true,
        ...(options.observeCommittedRoster ? { observeCommittedRoster: true } : {}),
        ...(options.ownershipSelection === undefined
          ? {}
          : { ownershipSelection: options.ownershipSelection }),
      });
      if (
        !saved.saved ||
        saved.model !== options.submittedManagedRoute ||
        (saved.providerId !== undefined && saved.providerId !== 'opencode')
      )
        throw new Error(
          'The submitted Agent Teams AI subscription lead route changed. Select its model again.'
        );
    }
    const source = state.sources.find(
      (candidate) => candidate.gatewayUsageRef === binding.gatewayUsageRef
    );
    if (!source) {
      throw new GatewayValidationError('Gateway usage source for this teammate was not found.');
    }
    // Native lead preparation must not read unrelated ordinary gateway secrets.
    if (options?.managedOnly && !source.managed) return null;
    // An editor's first choice (or its retained provisional predecessor) is not
    // funding authority for an ordinary launch. Only an exact saved route is.
    if (source.managed && storedBinding?.draftChange && !options?.submittedManagedRoute) {
      if (!this.drafts?.getMemberModel)
        throw new Error('Saved member model evidence is unavailable for managed gateway recovery.');
      const ownershipSelection = options?.ownershipSelection ?? storedBinding.ownershipSelection;
      const saved = await this.drafts.getMemberModel(teamName, memberName, {
        requireModel: false,
        ...(options?.observeCommittedRoster ? { observeCommittedRoster: true } : {}),
        ...(ownershipSelection === undefined ? {} : { ownershipSelection }),
      });
      if (
        !saved.saved ||
        saved.model !== getManagedModelRoute(source) ||
        (saved.providerId !== undefined && saved.providerId !== 'opencode')
      )
        return null;
    }
    const profile = state.profiles.find((candidate) => candidate.id === binding.profileId);
    if (!profile) {
      throw new GatewayValidationError('Gateway profile for this teammate was not found.');
    }
    if (
      options?.submittedManagedRoute &&
      getManagedModelRoute(source) !== options.submittedManagedRoute
    )
      throw new Error(
        'The submitted Agent Teams AI subscription lead route changed. Select its model again.'
      );
    if (source.managed) {
      if (!this.deps.validateManagedBinding)
        throw new Error('Agent Teams AI subscription is unavailable.');
      await this.deps.validateManagedBinding(source.managed);
      if (model !== source.managed.modelId)
        throw new Error('Choose an available Agent Teams AI subscription model before launching.');
    }
    const credential = await this.credentials.readExact(
      source.secretStorageRef,
      source.keyFingerprint,
      source.keyFingerprintKdf
    );
    return {
      spec: resolveGatewayConnectionSpec({
        profile,
        credentialRef: source.secretStorageRef,
        model,
      }),
      apiKey: credential.value,
      gatewayUsageRef: source.gatewayUsageRef,
      teamName: source.teamName,
      memberName: source.memberName,
      fundingSource: source.fundingSource,
      managed: source.managed,
    };
  }

  async markRuntimeArtifactActive(gatewayUsageRef: string): Promise<void> {
    await this.store.mutate((state) => {
      const source = state.sources.find(
        (candidate) => candidate.gatewayUsageRef === gatewayUsageRef
      );
      if (
        !source?.hasActiveBinding ||
        !state.bindings.some(
          (binding) =>
            binding.teamName === source.teamName &&
            binding.memberName === source.memberName &&
            (binding.gatewayUsageRef === gatewayUsageRef ||
              binding.draftChange?.previous?.gatewayUsageRef === gatewayUsageRef)
        )
      )
        throw new GatewayValidationError(
          'The participant connection changed before publishing its runtime artifact.'
        );
      source.hasRuntimeArtifact = true;
    });
  }

  async markRuntimeArtifactRetired(gatewayUsageRef: string): Promise<void> {
    const nowIso = this.clock.now().toISOString();
    await this.store.mutate((state) => {
      const source = state.sources.find(
        (candidate) => candidate.gatewayUsageRef === gatewayUsageRef
      );
      if (!source) return;
      source.hasRuntimeArtifact = false;
      source.runtimeArtifactRetiredAt = nowIso;
    });
  }

  async readRetirementSnapshot(): Promise<{
    sources: GatewayUsageSource[];
    bindings: import('../../core/domain/index').MemberGatewayBinding[];
  }> {
    const state = await this.store.read();
    return {
      sources: structuredClone(state.sources),
      bindings: structuredClone(state.bindings),
    };
  }

  async listUsageSources(): Promise<GatewayUsageSourceInfo[]> {
    const state = await this.store.read();
    return state.sources.map(sourceToUsageInfo);
  }

  async readUsageDay(gatewayUsageRef: string, day: string): Promise<GatewayModelUsage[]> {
    const normalizedDay = requireDay(day);
    const state = await this.store.read();
    const source = state.sources.find((candidate) => candidate.gatewayUsageRef === gatewayUsageRef);
    if (!source)
      throw new GatewayCredentialError('Gateway usage source was not found.', 'credential_missing');
    if (source.managed) {
      if (!this.deps.readManagedUsageDay)
        throw new Error('Agent Teams AI subscription usage is unavailable.');
      return this.deps.readManagedUsageDay(source.managed, normalizedDay);
    }
    const baseUrl = normalizeGatewayBaseUrl({
      baseUrl: source.canonicalEndpoint,
      allowPrivateNetwork: source.allowPrivateNetwork,
    });
    if (baseUrl !== source.canonicalEndpoint) {
      throw new GatewayValidationError('Stored gateway endpoint is not canonical.');
    }
    const credential = await this.credentials.readExact(
      source.secretStorageRef,
      source.keyFingerprint,
      source.keyFingerprintKdf
    );
    return this.readUsageDayImpl({ baseUrl, apiKey: credential.value, day: normalizedDay });
  }

  private async assertKeyAvailableForEndpoint(
    state: GatewayProviderState,
    apiKey: string,
    baseUrl: string
  ): Promise<void> {
    for (const source of state.sources) {
      const matches = await matchesSourceCredential(apiKey, source);
      if (matches && source.canonicalEndpoint !== baseUrl) {
        throw new GatewayValidationError(
          'This key is already bound to another gateway endpoint. Use a new key for this profile.'
        );
      }
    }
  }
}
