import crypto from 'node:crypto';

import { deriveSecretFingerprint } from '@agent-teams/legacy-agent-host/management/secret-fingerprint';

import {
  gatewayBindingKey,
  GatewayValidationError,
  normalizeGatewayBaseUrl,
  resolveGatewayConnectionSpec,
  utcDayAt,
} from '../../core/domain/index';
import {
  GatewayCredentialError,
  hashGatewayUsageRef,
  matchesSourceCredential,
} from '../adapters/output/GatewayCredentialStore';
import { probeGatewayModels, readGatewayUsageDay } from '../adapters/output/HttpGatewayClient';

import {
  hasLiveDraftOwnerProcess,
  recoverGatewayDraftBindings,
} from './GatewayDraftBindingRecovery';
import { reconcileManagedGatewayBindingDraft } from './GatewayManagedBindingDraftReconciler';
import { unbindGatewayMember } from './GatewayMemberUnbind';
import {
  getManagedModelRoute,
  retireGatewayUsageSource,
  retireOrRetainPreviousGatewaySource as retainPreviousSource,
  sourceToUsageInfo,
} from './GatewayProviderStateHelpers';

import type {
  GatewayBindMemberRequest,
  GatewayCredentialStatus,
  GatewayMemberBindingDto,
  GatewayProbeModelsRequest,
  GatewayProfileDto,
  GatewayProfileSaveRequest,
  GatewayUnbindMemberRequest,
  GetTokManagedBinding,
} from '../../contracts/index';
import type { GatewayClockPort, GatewayProviderStorePort } from '../../core/application/ports';
import type { GatewayModelUsage, GatewayUsageSourceInfo } from '../../core/application/usage';
import type {
  GatewayBindingSnapshot,
  GatewayConnectionSpec,
  GatewayProviderState,
  GatewayUsageSource,
} from '../../core/domain/index';
import type { GatewayCredentialStore } from '../adapters/output/GatewayCredentialStore';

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
  /** Full source-specific route submitted by native lead preparation. */
  submittedManagedRoute?: string;
}

export interface GatewayProviderServiceDeps {
  store: GatewayProviderStorePort;
  credentials: Pick<GatewayCredentialStore, 'ensure' | 'readExact' | 'status'>;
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
    isMemberSaved(teamName: string, memberName: string): Promise<boolean>;
    getMemberModel?(
      teamName: string,
      memberName: string,
      options?: { requireModel?: boolean }
    ): Promise<{ saved: boolean; model?: string }>;
    hasSourceHistory(gatewayUsageRef: string): Promise<boolean>;
    onRecoveryFailure?(teamName: string): void;
    configurationOperation(teamName: string, operation: () => Promise<void>): Promise<void>;
  };
}

const NAME_MAX_LENGTH = 120;
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function requireName(value: string, label: string): string {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > NAME_MAX_LENGTH) {
    throw new GatewayValidationError(`${label} is required.`);
  }
  return trimmed;
}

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
    expectedManagedEndpoint?: string
  ): Promise<GatewayMemberBindingDto> {
    assertCurrent?.();
    const teamName = requireName(request.teamName, 'Team name');
    if (draftOwner && this.drafts) this.liveDraftOwners.add(draftOwner);
    let result!: GatewayMemberBindingDto;
    if (this.drafts) {
      await this.drafts.configurationOperation(teamName, async () => {
        result = await this.bindMemberUnlocked(
          request,
          draftOwner,
          managed,
          expectedBinding,
          assertCurrent,
          expectedManagedEndpoint
        );
      });
    } else {
      result = await this.bindMemberUnlocked(
        request,
        draftOwner,
        managed,
        expectedBinding,
        assertCurrent,
        expectedManagedEndpoint
      );
    }
    this.onBindingsChanged?.();
    return result;
  }

  private async bindMemberUnlocked(
    request: GatewayBindMemberRequest,
    draftOwner?: string,
    managed?: GetTokManagedBinding,
    expectedBinding?: Pick<GatewayMemberBindingDto, 'gatewayUsageRef' | 'boundAt'> | null,
    assertCurrent?: () => void,
    expectedManagedEndpoint?: string
  ): Promise<GatewayMemberBindingDto> {
    assertCurrent?.();
    const teamName = requireName(request.teamName, 'Team name');
    const memberName = requireName(request.memberName, 'Member name');
    const apiKey = request.apiKey.trim();
    if (!apiKey) throw new GatewayValidationError('Gateway API key is required.');
    const managedDraft = Boolean(managed && draftOwner && this.drafts?.getMemberModel);
    const draftSnapshot = managedDraft ? await this.store.read() : undefined;
    const previousBinding = draftSnapshot?.bindings.find(
      (binding) => binding.teamName === teamName && binding.memberName === memberName
    );
    const previousBindingSource = previousBinding
      ? draftSnapshot?.sources.find(
          (source) => source.gatewayUsageRef === previousBinding.gatewayUsageRef
        )
      : undefined;
    const saved = managedDraft
      ? false
      : !draftOwner || !this.drafts || (await this.drafts.isMemberSaved(teamName, memberName));
    const previousManagedRoute = previousBinding?.draftChange?.previous;
    const previousManagedSource = previousManagedRoute
      ? draftSnapshot?.sources.find(
          (source) => source.gatewayUsageRef === previousManagedRoute.gatewayUsageRef
        )
      : undefined;
    const hasCommittedPreviousManagedRoute = Boolean(
      (previousBindingSource?.managed &&
        !previousBinding?.draftOwner &&
        !previousBindingSource.draftOnly) ||
      (previousManagedSource?.managed &&
        previousManagedRoute &&
        !previousManagedRoute.draftOwner &&
        !previousManagedSource.draftOnly)
    );
    const savedModel = managedDraft
      ? await this.drafts!.getMemberModel!(teamName, memberName, {
          requireModel: hasCommittedPreviousManagedRoute,
        })
      : undefined;
    assertCurrent?.();
    const now = this.clock.now();
    const nowIso = now.toISOString();

    const result = await this.store.mutate(async (state) => {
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
            'The participant connection changed during GetTok setup.'
          );
      }
      const profile = state.profiles.find((candidate) => candidate.id === request.profileId);
      if (!profile) throw new GatewayValidationError('Gateway profile was not found.');
      const baseUrl = normalizeGatewayBaseUrl({
        baseUrl: profile.baseUrl,
        allowPrivateNetwork: profile.allowPrivateNetwork,
      });

      // Never publish an issued GetTok credential under a changed profile endpoint.
      if (managed && expectedManagedEndpoint !== undefined && baseUrl !== expectedManagedEndpoint)
        throw new GatewayValidationError('GetTok gateway endpoint changed during setup.');

      let source: GatewayUsageSource | undefined;
      let legacySource = false;
      for (const candidate of state.sources) {
        const matches = await matchesSourceCredential(apiKey, candidate);
        assertCurrent?.();
        if (matches) {
          source = candidate;
          legacySource = !candidate.keyFingerprintKdf;
          break;
        }
      }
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
      if (source && legacySource) {
        source.keyFingerprint = fingerprint.fingerprint;
        source.keyFingerprintKdf = fingerprint.fingerprintKdf;
      }
      const storageRef = await this.credentials.ensure({
        apiKey,
        keyFingerprint: fingerprint.fingerprint,
        keyFingerprintKdf: fingerprint.fingerprintKdf,
        teamName,
        memberName,
        existingStorageRef: source?.secretStorageRef,
        managed: managed !== undefined,
        assertCurrent,
      });
      assertCurrent?.();
      if (managed) {
        if (!this.deps.validateManagedBinding) throw new Error('GetTok is unavailable.');
        await this.deps.validateManagedBinding(managed);
      }
      assertCurrent?.();

      if (!source) {
        const gatewayUsageRef = hashGatewayUsageRef(baseUrl, fingerprint.fingerprint);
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
          hasActiveBinding: true,
          hasRuntimeArtifact: false,
        };
        state.sources.push(source);
      } else {
        source.agentId ??= `${teamName}:${memberName}`;
        source.keyFingerprint = fingerprint.fingerprint;
        source.keyFingerprintKdf = fingerprint.fingerprintKdf;
        source.secretStorageRef = storageRef;
        source.hasActiveBinding = true;
        source.lastBoundAt = nowIso;
        delete source.lastUnboundAt;
      }

      const bindingId = gatewayBindingKey(teamName, memberName);
      const bindingIndex = state.bindings.findIndex(
        (binding) => gatewayBindingKey(binding.teamName, binding.memberName) === bindingId
      );
      const conflicting = state.bindings.find(
        (binding) =>
          binding.gatewayUsageRef === source.gatewayUsageRef &&
          gatewayBindingKey(binding.teamName, binding.memberName) !== bindingId
      );
      if (conflicting) {
        throw new GatewayValidationError('This gateway key is already bound to another teammate.');
      }

      const previous = state.bindings[bindingIndex];
      const previousSource = previous
        ? state.sources.find((source) => source.gatewayUsageRef === previous.gatewayUsageRef)
        : undefined;
      const previousModel = previousSource?.managed
        ? getManagedModelRoute(previousSource)
        : savedModel?.model;
      const previousReceipt: GatewayBindingSnapshot | undefined = previous
        ? (previous.draftChange?.previous ?? {
            profileId: previous.profileId,
            apiKeyRef: previous.apiKeyRef,
            gatewayUsageRef: previous.gatewayUsageRef,
            boundAt: previous.boundAt,
            ...(previousModel ? { model: previousModel } : {}),
            ...(previous.draftOwner ? { draftOwner: previous.draftOwner } : {}),
          })
        : undefined;
      const provisional = managedDraft || (!saved && (!previous || Boolean(previous.draftOwner)));
      // Receipts must differ even when a draft rebind happens in the same clock tick.
      const previousTime = Date.parse(previous?.boundAt ?? '');
      const receiptDate = new Date(
        Math.max(now.getTime(), Number.isFinite(previousTime) ? previousTime + 1 : now.getTime())
      );
      const boundAt = Number.isFinite(receiptDate.getTime()) ? receiptDate.toISOString() : nowIso;
      const binding = {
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
      source.lastBoundAt = boundAt;
      if (bindingIndex === -1) {
        state.bindings.push(binding);
      } else {
        const previous = state.bindings[bindingIndex];
        state.bindings[bindingIndex] = binding;
        if (previous.gatewayUsageRef !== source.gatewayUsageRef)
          retainPreviousSource(state, previous, binding, managedDraft, nowIso);
      }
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
    }, assertCurrent);
    return result;
  }

  async reconcileGatewayDraftBindings(
    teamName: string,
    memberNames: readonly string[],
    owner?: string
  ): Promise<void> {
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
          preserveUnpersisted: Boolean(
            receipt.draftOwner && this.liveDraftOwners.has(receipt.draftOwner)
          ),
        })
      );
    }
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
    });
  }

  async unbindMember(request: GatewayUnbindMemberRequest, draftOwner?: string): Promise<void> {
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
    });
  }

  async unbindTeam(teamName: string): Promise<void> {
    const name = requireName(teamName, 'Team name');
    const nowIso = this.clock.now().toISOString();
    await this.store.mutate((state) => {
      const removed = state.bindings.filter((binding) => binding.teamName === name);
      state.bindings = state.bindings.filter((binding) => binding.teamName !== name);
      const refs = new Set<string>();
      for (const binding of removed) {
        refs.add(binding.gatewayUsageRef);
        if (binding.draftChange?.previous?.gatewayUsageRef)
          refs.add(binding.draftChange.previous.gatewayUsageRef);
      }
      for (const ref of refs) retireGatewayUsageSource(state, ref, nowIso);
    });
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
      const submittedRoute =
        options?.managedOnly && memberName === 'team-lead' && liveDraft
          ? options.submittedManagedRoute
          : undefined;
      if (submittedRoute && draft.draftChange.kind === 'replacement') {
        const draftSource = before.sources.find(
          (source) => source.gatewayUsageRef === draft.gatewayUsageRef
        );
        if (getManagedModelRoute(draftSource) !== submittedRoute)
          throw new Error('The submitted GetTok lead route changed. Select its model again.');
      }
      // Background resolution must not cancel a live editor's staged detach.
      // Save/discard owns reconciliation; existing runtime reads use its predecessor.
      if (!liveDraft || draft.draftChange.kind !== 'detach')
        await reconcileManagedGatewayBindingDraft({
          store: this.store,
          clock: this.clock,
          drafts: this.drafts,
          receipt: draft,
          owner: draft.draftOwner,
          preserveUnpersisted: liveDraft,
          preserveSubmittingRoute: submittedRoute,
        });
    }
    const state = await this.store.read();
    const storedBinding = state.bindings.find(
      (candidate) => candidate.teamName === teamName && candidate.memberName === memberName
    );
    const binding =
      storedBinding?.draftChange?.kind === 'detach' &&
      storedBinding.draftOwner &&
      (this.liveDraftOwners.has(storedBinding.draftOwner) ||
        hasLiveDraftOwnerProcess(storedBinding.draftOwner))
        ? storedBinding.draftChange.previous
        : storedBinding;
    if (!binding) return null;
    const profile = state.profiles.find((candidate) => candidate.id === binding.profileId);
    if (!profile) {
      throw new GatewayValidationError('Gateway profile for this teammate was not found.');
    }
    const source = state.sources.find(
      (candidate) => candidate.gatewayUsageRef === binding.gatewayUsageRef
    );
    if (!source) {
      throw new GatewayValidationError('Gateway usage source for this teammate was not found.');
    }
    // Native lead preparation must not read unrelated ordinary gateway secrets.
    if (options?.managedOnly && !source.managed) return null;
    if (
      options?.submittedManagedRoute &&
      getManagedModelRoute(source) !== options.submittedManagedRoute
    )
      throw new Error('The submitted GetTok lead route changed. Select its model again.');
    if (source.managed) {
      if (!this.deps.validateManagedBinding) throw new Error('GetTok is unavailable.');
      await this.deps.validateManagedBinding(source.managed);
      if (model !== source.managed.modelId)
        throw new Error('Choose an available GetTok model before launching.');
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
      if (source) source.hasRuntimeArtifact = true;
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
      if (!this.deps.readManagedUsageDay) throw new Error('GetTok usage is unavailable.');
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
