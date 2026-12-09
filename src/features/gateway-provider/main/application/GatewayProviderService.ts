import crypto from 'node:crypto';

import {
  gatewayBindingKey,
  GatewayValidationError,
  normalizeGatewayBaseUrl,
  requireGatewayName as requireName,
  resolveGatewayConnectionSpec,
  utcDayAt,
} from '../../core/domain/index';
import {
  GatewayCredentialError,
  hashGatewayLiteral,
  hashGatewayUsageRef,
} from '../adapters/output/GatewayCredentialStore';
import {
  buildOpenCodeGatewayModelRoute,
  toOpenCodeGatewayProviderId,
} from '../adapters/output/GatewayRuntimeMappings';
import { probeGatewayModels, readGatewayUsageDay } from '../adapters/output/HttpGatewayClient';

import {
  cancelPurgeRetirement,
  completePurgeRetirement,
  preparePurgeRetirement,
  retireGatewayBindings,
  retireSource,
} from './gatewayBindingRetirement';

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
  GatewayConnectionSpec,
  GatewayProviderState,
  GatewayUsageSource,
  GatewayPurgeRetirementIntent,
} from '../../core/domain/index';
import type { GatewayCredentialStore } from '../adapters/output/GatewayCredentialStore';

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
    hasSourceHistory(gatewayUsageRef: string): Promise<boolean>;
    onRecoveryFailure?(teamName: string): void;
    configurationOperation(teamName: string, operation: () => Promise<void>): Promise<void>;
  };
}

const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** Project the runtime's source-owned team/member/usageRef/model identity without its secret. */
function getManagedModelRoute(source: GatewayUsageSource | undefined): string | undefined {
  if (!source?.managed) return undefined;
  return buildOpenCodeGatewayModelRoute({
    providerId: toOpenCodeGatewayProviderId(source),
    defaultModelId: source.managed.modelId,
  });
}

function requireDay(value: string): string {
  if (!DAY_PATTERN.test(value)) throw new GatewayValidationError('Invalid gateway usage day.');
  return value;
}

function toProfileDto(profile: GatewayProviderState['profiles'][number]): GatewayProfileDto {
  return { ...profile };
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
          state.bindings.some((b) => b.profileId === existing.id)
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
      if (state.bindings.some((binding) => binding.profileId === id)) {
        throw new GatewayValidationError('Unbind teammates from this profile before deleting it.');
      }
      const index = state.profiles.findIndex((profile) => profile.id === id);
      if (index === -1) throw new GatewayValidationError('Gateway profile was not found.');
      state.profiles.splice(index, 1);
    });
  }

  async listBindings(teamName?: string): Promise<GatewayMemberBindingDto[]> {
    const state = await this.store.read();
    const bindings = teamName
      ? state.bindings.filter((binding) => binding.teamName === teamName)
      : state.bindings;
    return Promise.all(
      bindings.map(async (binding) => {
        const profile = state.profiles.find((candidate) => candidate.id === binding.profileId);
        const source = state.sources.find(
          (candidate) => candidate.gatewayUsageRef === binding.gatewayUsageRef
        );
        const credentialStatus = source
          ? await this.credentials.status(source.secretStorageRef, source.keyFingerprint)
          : 'credential_missing';
        return {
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
        };
      })
    );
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
    this.assertKeyAvailableForEndpoint(state, apiKey, baseUrl);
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
    if (this.drafts) {
      await this.drafts.configurationOperation(teamName, async () => {
        result = await this.bindMemberUnlocked(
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
      result = await this.bindMemberUnlocked(
        request,
        draftOwner,
        managed,
        expectedBinding,
        assertCurrent,
        expectedManagedEndpoint,
        ownershipSelection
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
    expectedManagedEndpoint?: string,
    ownershipSelection?: string
  ): Promise<GatewayMemberBindingDto> {
    assertCurrent?.();
    const teamName = requireName(request.teamName, 'Team name');
    const memberName = requireName(request.memberName, 'Member name');
    const apiKey = request.apiKey.trim();
    if (!apiKey) throw new GatewayValidationError('Gateway API key is required.');
    const memberSaved =
      !draftOwner || !this.drafts ||
      (ownershipSelection === undefined
        ? await this.drafts.isMemberSaved(teamName, memberName)
        : await this.drafts.isMemberSaved(teamName, memberName, ownershipSelection));
    assertCurrent?.();
    const fingerprint = hashGatewayLiteral(apiKey);
    const now = this.clock.now();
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
            'The participant connection changed during GetTok setup.'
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
        throw new GatewayValidationError('GetTok gateway endpoint changed during setup.');

      let source = state.sources.find((candidate) => candidate.keyFingerprint === fingerprint);
      const bindingId = gatewayBindingKey(teamName, memberName);
      const bindingIndex = state.bindings.findIndex(
        (binding) => gatewayBindingKey(binding.teamName, binding.memberName) === bindingId
      );
      const previous = bindingIndex === -1 ? undefined : state.bindings[bindingIndex];
      const gatewayUsageRef = source?.gatewayUsageRef ?? hashGatewayUsageRef(baseUrl, fingerprint);
      const managedModelRoute = managed
        ? buildOpenCodeGatewayModelRoute({
            providerId: toOpenCodeGatewayProviderId({ teamName, memberName, gatewayUsageRef }),
            defaultModelId: managed.modelId,
          })
        : undefined;
      const saved = managed
        ? !draftOwner || !this.drafts || previous
          ? memberSaved
          : Boolean(
              managedModelRoute &&
                this.drafts.isManagedModelSaved &&
                (ownershipSelection === undefined
                  ? await this.drafts.isManagedModelSaved(teamName, memberName, managedModelRoute)
                  : await this.drafts.isManagedModelSaved(
                      teamName,
                      memberName,
                      managedModelRoute,
                      ownershipSelection
                    ))
            )
        : memberSaved;
      assertCurrent?.();
      const previousSourceTime = Date.parse(source?.lastBoundAt ?? '');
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

      const storageRef = await this.credentials.ensure({
        apiKey,
        keyFingerprint: fingerprint,
        teamName,
        memberName,
        existingStorageRef: source?.secretStorageRef,
        managed: managed !== undefined,
      });
      if (storageRef !== source?.secretStorageRef) createdStorageRef = storageRef;
      assertCurrent?.();
      if (managed) {
        if (!this.deps.validateManagedBinding) throw new Error('GetTok is unavailable.');
        await this.deps.validateManagedBinding(managed);
      }
      assertCurrent?.();

      if (!source) {
        source = {
          gatewayUsageRef,
          fundingSource: managed ? 'gettok' : 'other',
          managed,
          canonicalEndpoint: baseUrl,
          allowPrivateNetwork: profile.allowPrivateNetwork,
          keyFingerprint: fingerprint,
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

      const provisional = !saved && (!previous || Boolean(previous.draftOwner));
      // The retained source also carries the previous receipt after an unbind.
      // Ignore invalid or overflowing legacy timestamps, never reuse a valid receipt.
      const priorTimes = [
        Date.parse(previous?.boundAt ?? ''),
        previousSourceTime,
        Date.parse(source.lastIssuedBoundAt ?? ''),
        Date.parse(state.bindingWatermarks?.[fingerprint] ?? ''),
      ].filter((time) => Number.isFinite(new Date(time + 1).getTime()));
      const boundAt = new Date(
        Math.max(now.getTime(), ...priorTimes.map((time) => time + 1))
      ).toISOString();
      const binding = {
        ...(provisional ? { draftOwner } : {}),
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
      source.lastIssuedBoundAt = boundAt;
      state.bindingWatermarks ??= {};
      state.bindingWatermarks[fingerprint] = boundAt;
      if (bindingIndex === -1) {
        state.bindings.push(binding);
      } else {
        const previous = state.bindings[bindingIndex];
        state.bindings[bindingIndex] = binding;
        if (previous.gatewayUsageRef !== source.gatewayUsageRef) {
          retireSource(state, previous.gatewayUsageRef, nowIso);
        }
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
      };
    };
    try {
      return await this.store.mutate(bind, assertCurrent);
    } catch (error) {
      if (createdStorageRef) {
        // The guarded writer may reject after rename. Delete only a proven
        // unpublished credential; an unreadable outcome is not rollback proof.
        const snapshot = preparedForPublication
          ? await this.store.read().catch(() => undefined)
          : undefined;
        if (
          !preparedForPublication ||
          (snapshot &&
            !snapshot.sources.some((source) => source.secretStorageRef === createdStorageRef) &&
            !snapshot.bindings.some((binding) => binding.apiKeyRef === createdStorageRef))
        )
          await this.credentials.remove(createdStorageRef).catch(() => undefined);
      }
      throw error;
    }
  }

  async recoverDraftBindings(owner?: string): Promise<void> {
    if (!this.drafts) return;
    if (owner !== undefined) this.liveDraftOwners.delete(owner);
    const eligible = (draftOwner: string | undefined): boolean =>
      Boolean(draftOwner) &&
      (owner === undefined ? !this.liveDraftOwners.has(draftOwner!) : draftOwner === owner);
    const snapshot = await this.store.read();
    const failedTeams = new Set<string>();
    const attempt = async (teamName: string, operation: () => Promise<void>): Promise<void> => {
      if (failedTeams.has(teamName)) return;
      try {
        await this.drafts!.configurationOperation(teamName, operation);
      } catch {
        // A missing/unreadable roster is not proof of abandonment. Keep this team's
        // receipts, but allow unrelated healthy teams and saved connections to work.
        failedTeams.add(teamName);
        this.drafts!.onRecoveryFailure?.(teamName);
      }
    };
    const pending = snapshot.bindings.filter((binding) => eligible(binding.draftOwner));
    for (const receipt of pending) {
      await attempt(receipt.teamName, async () => {
        const memberSaved = await this.drafts!.isMemberSaved(receipt.teamName, receipt.memberName);
        const source = snapshot.sources.find(
          (candidate) => candidate.gatewayUsageRef === receipt.gatewayUsageRef
        );
        const managedRoute = getManagedModelRoute(source);
        const saved =
          source?.managed?.kind === 'gettok'
            ? Boolean(
                managedRoute &&
                  this.drafts!.isManagedModelSaved &&
                  (await this.drafts!.isManagedModelSaved(
                    receipt.teamName,
                    receipt.memberName,
                    managedRoute
                  ))
              )
            : memberSaved;
        const used = await this.drafts!.hasSourceHistory(receipt.gatewayUsageRef);
        const removedStorageRef = await this.store.mutate((state) => {
          const index = state.bindings.findIndex(
            (binding) =>
              binding.teamName === receipt.teamName &&
              binding.memberName === receipt.memberName &&
              binding.gatewayUsageRef === receipt.gatewayUsageRef &&
              binding.boundAt === receipt.boundAt &&
              binding.draftOwner === receipt.draftOwner
          );
          if (index === -1 || !eligible(state.bindings[index].draftOwner)) return undefined;
          const source = state.sources.find(
            (entry) => entry.gatewayUsageRef === receipt.gatewayUsageRef
          );
          if (saved || used || source?.hasRuntimeArtifact) {
            delete state.bindings[index].draftOwner;
            if (source) {
              delete source.draftOnly;
              delete source.draftOwner;
            }
            return undefined;
          }
          state.bindings.splice(index, 1);
          retireSource(state, receipt.gatewayUsageRef, this.clock.now().toISOString());
          if (!source?.draftOnly) return undefined;
          state.bindingWatermarks ??= {};
          state.bindingWatermarks[source.keyFingerprint] =
            source.lastIssuedBoundAt ?? receipt.boundAt;
          state.bindingWatermarks ??= {};
          state.bindingWatermarks[source.keyFingerprint] =
            source.lastIssuedBoundAt ?? receipt.lastBoundAt;
          state.sources = state.sources.filter((entry) => entry !== source);
          return source.secretStorageRef;
        });
        if (removedStorageRef) {
          const latest = await this.store.read();
          if (
            !latest.sources.some((source) => source.secretStorageRef === removedStorageRef) &&
            !latest.bindings.some((binding) => binding.apiKeyRef === removedStorageRef)
          )
            await this.credentials.remove(removedStorageRef);
        }
      });
    }
    for (const receipt of snapshot.sources.filter(
      (source) => source.draftOnly && eligible(source.draftOwner)
    )) {
      await attempt(receipt.teamName, async () => {
        const saved = await this.drafts!.isMemberSaved(receipt.teamName, receipt.memberName);
        const used = await this.drafts!.hasSourceHistory(receipt.gatewayUsageRef);
        const removedStorageRef = await this.store.mutate((state) => {
          const source = state.sources.find(
            (entry) =>
              entry.gatewayUsageRef === receipt.gatewayUsageRef &&
              entry.draftOwner === receipt.draftOwner &&
              entry.lastBoundAt === receipt.lastBoundAt
          );
          if (!source || !source.draftOnly || !eligible(source.draftOwner)) return undefined;
          if (saved || used || source.hasRuntimeArtifact) {
            delete source.draftOnly;
            delete source.draftOwner;
            return undefined;
          }
          if (state.bindings.some((binding) => binding.gatewayUsageRef === source.gatewayUsageRef))
            return undefined;
          state.sources = state.sources.filter((entry) => entry !== source);
          return source.secretStorageRef;
        });
        if (removedStorageRef) {
          const latest = await this.store.read();
          if (
            !latest.sources.some((source) => source.secretStorageRef === removedStorageRef) &&
            !latest.bindings.some((binding) => binding.apiKeyRef === removedStorageRef)
          )
            await this.credentials.remove(removedStorageRef);
        }
      });
    }
    if (pending.length) this.onBindingsChanged?.();
  }

  async unbindMember(
    request: GatewayUnbindMemberRequest,
    assertCurrent?: () => void,
    ownershipSelection?: string
  ): Promise<void> {
    assertCurrent?.();
    const teamName = requireName(request.teamName, 'Team name');
    const memberName = requireName(request.memberName, 'Member name');
    const expected = request.expectedBinding;
    if (
      expected !== undefined &&
      (!expected ||
        typeof expected.gatewayUsageRef !== 'string' ||
        typeof expected.boundAt !== 'string')
    )
      throw new GatewayValidationError('Invalid expected gateway binding.');
    const remove = async (): Promise<void> => {
      assertCurrent?.();
      const saved =
        expected && this.drafts
          ? ownershipSelection === undefined
            ? await this.drafts.isMemberSaved(teamName, memberName)
            : await this.drafts.isMemberSaved(teamName, memberName, ownershipSelection)
          : true;
      const used =
        expected && this.drafts
          ? await this.drafts.hasSourceHistory(expected.gatewayUsageRef)
          : true;
      assertCurrent?.();
      const nowIso = this.clock.now().toISOString();
      const unbind = (state: GatewayProviderState) => {
        const bindingId = gatewayBindingKey(teamName, memberName);
        const index = state.bindings.findIndex(
          (binding) => gatewayBindingKey(binding.teamName, binding.memberName) === bindingId
        );
        if (index === -1) return;
        const current = state.bindings[index];
        const source = state.sources.find(
          (entry) => entry.gatewayUsageRef === current.gatewayUsageRef
        );
        if (source?.managed?.kind === 'gettok' && !expected)
          throw new GatewayValidationError('An exact GetTok binding receipt is required to unbind.');
        if (
          expected &&
          (current.gatewayUsageRef !== expected.gatewayUsageRef ||
            current.boundAt !== expected.boundAt)
        )
          return;
        const [removed] = state.bindings.splice(index, 1);
        retireSource(state, removed.gatewayUsageRef, nowIso);
        if (source?.draftOnly && !source.hasRuntimeArtifact && !saved && !used) {
          state.bindingWatermarks ??= {};
          state.bindingWatermarks[source.keyFingerprint] =
            source.lastIssuedBoundAt ?? removed.boundAt;
          state.sources = state.sources.filter((entry) => entry !== source);
        }
      };
      await this.store.mutate(unbind, assertCurrent);
    };
    if (this.drafts) await this.drafts.configurationOperation(teamName, remove);
    else await remove();
    this.onBindingsChanged?.();
  }

  unbindTeam(teamName: string, assertCurrent?: () => void): Promise<void> {
    return this.retireBindings(teamName, undefined, assertCurrent);
  }

  /** Called by Main after an original, confirmed roster removal under its configuration fence. */
  retireMemberBindings(
    teamName: string,
    receipts: readonly Pick<GatewayMemberBindingDto, 'memberName' | 'gatewayUsageRef' | 'boundAt'>[],
    assertCurrent: () => void
  ): Promise<void> {
    return this.retireBindings(teamName, receipts, assertCurrent);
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
    receipts:
      | readonly Pick<GatewayMemberBindingDto, 'memberName' | 'gatewayUsageRef' | 'boundAt'>[]
      | undefined,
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
    const state = await this.store.read();
    const binding = state.bindings.find(
      (candidate) => candidate.teamName === teamName && candidate.memberName === memberName
    );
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
    if (source.managed) {
      if (!this.deps.validateManagedBinding) throw new Error('GetTok is unavailable.');
      await this.deps.validateManagedBinding(source.managed);
      if (model !== source.managed.modelId)
        throw new Error('Choose an available GetTok model before launching.');
    }
    const credential = await this.credentials.readExact(
      source.secretStorageRef,
      source.keyFingerprint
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
      source.keyFingerprint
    );
    return this.readUsageDayImpl({ baseUrl, apiKey: credential.value, day: normalizedDay });
  }

  private assertKeyAvailableForEndpoint(
    state: GatewayProviderState,
    apiKey: string,
    baseUrl: string
  ): void {
    const fingerprint = hashGatewayLiteral(apiKey);
    const source = state.sources.find((candidate) => candidate.keyFingerprint === fingerprint);
    if (source && source.canonicalEndpoint !== baseUrl) {
      throw new GatewayValidationError(
        'This key is already bound to another gateway endpoint. Use a new key for this profile.'
      );
    }
  }

}

export function sourceToUsageInfo(source: GatewayUsageSource): GatewayUsageSourceInfo {
  return {
    managed: source.managed,
    fundingSource: source.fundingSource,
    gatewayUsageRef: source.gatewayUsageRef,
    canonicalEndpoint: source.canonicalEndpoint,
    allowPrivateNetwork: source.allowPrivateNetwork,
    teamName: source.teamName,
    memberName: source.memberName,
    agentId: source.agentId ?? `${source.teamName}:${source.memberName}`,
    firstUsageDay: source.firstUsageDay,
    hasActiveBinding: source.hasActiveBinding,
    lastBoundAt: source.lastBoundAt,
    lastUnboundAt: source.lastUnboundAt,
    hasRuntimeArtifact: source.hasRuntimeArtifact,
    runtimeArtifactRetiredAt: source.runtimeArtifactRetiredAt,
  };
}
