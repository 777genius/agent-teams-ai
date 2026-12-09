import crypto, { timingSafeEqual } from 'node:crypto';

import { deriveSecretFingerprint, secretFingerprintsEqual } from '@agent-teams/legacy-agent-host/management/secret-fingerprint';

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
} from '../adapters/output/GatewayCredentialStore';
import { probeGatewayModels, readGatewayUsageDay } from '../adapters/output/HttpGatewayClient';

import type {
  GatewayBindMemberRequest,
  GatewayCredentialStatus,
  GatewayMemberBindingDto,
  GatewayProbeModelsRequest,
  GatewayProfileDto,
  GatewayProfileSaveRequest,
  GatewayUnbindMemberRequest,
} from '../../contracts/index';
import type { GatewayClockPort, GatewayProviderStorePort } from '../../core/application/ports';
import type { GatewayModelUsage, GatewayUsageSourceInfo } from '../../core/application/usage';
import type {
  GatewayConnectionSpec,
  GatewayProviderState,
  GatewayUsageSource,
} from '../../core/domain/index';
import type { GatewayCredentialStore } from '../adapters/output/GatewayCredentialStore';

export interface ResolvedMemberGatewayConnection {
  spec: GatewayConnectionSpec;
  apiKey: string;
  gatewayUsageRef: string;
  teamName: string;
  memberName: string;
}

export interface GatewayProviderServiceDeps {
  store: GatewayProviderStorePort;
  credentials: Pick<GatewayCredentialStore, 'ensure' | 'readExact' | 'status'>;
  clock: GatewayClockPort;
  probeModels?: typeof probeGatewayModels;
  readUsageDay?: typeof readGatewayUsageDay;
  onBindingsChanged?: () => void;
  drafts?: {
    isMemberSaved(teamName: string, memberName: string): Promise<boolean>;
    hasSourceHistory(gatewayUsageRef: string): Promise<boolean>;
    onRecoveryFailure?(teamName: string): void;
    configurationOperation(teamName: string, operation: () => Promise<void>): Promise<void>;
  };
}

const NAME_MAX_LENGTH = 120;
const DAY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function sameSecret(left: string, right: string): boolean {
  const a = Buffer.from(left, 'utf8');
  const b = Buffer.from(right, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

function matchesLegacyFingerprint(value: string, fingerprint: string): boolean {
  // Compatibility-only verification of the pre-KDF fingerprint. Never persist a new
  // credential digest with this fast legacy algorithm.
  if (!/^[a-f0-9]{64}$/i.test(fingerprint)) return false;
  const actual = crypto.createHash('sha256').update(value, 'utf8').digest();
  const expected = Buffer.from(fingerprint, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

async function matchesSourceCredential(apiKey: string, source: GatewayUsageSource): Promise<boolean> {
  if (!source.keyFingerprintKdf) return matchesLegacyFingerprint(apiKey, source.keyFingerprint);
  const derived = await deriveSecretFingerprint(apiKey, source.keyFingerprintKdf);
  return secretFingerprintsEqual(derived.fingerprint, source.keyFingerprint);
}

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

export class GatewayProviderService {
  private readonly store: GatewayProviderStorePort;
  private readonly credentials: GatewayProviderServiceDeps['credentials'];
  private readonly clock: GatewayClockPort;
  private readonly probeModelsImpl: typeof probeGatewayModels;
  private readonly readUsageDayImpl: typeof readGatewayUsageDay;
  private readonly onBindingsChanged?: () => void;
  private readonly drafts?: GatewayProviderServiceDeps['drafts'];
  private readonly liveDraftOwners = new Set<string>();

  constructor(deps: GatewayProviderServiceDeps) {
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
          ? await this.credentials.status(source.secretStorageRef, source.keyFingerprint, source.keyFingerprintKdf)
          : 'credential_missing';
        return {
          teamName: binding.teamName,
          memberName: binding.memberName,
          profileId: binding.profileId,
          profileDisplayName: profile?.displayName ?? 'Deleted profile',
          gatewayUsageRef: binding.gatewayUsageRef,
          boundAt: binding.boundAt,
          credentialStatus,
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
    await this.assertKeyAvailableForEndpoint(state, apiKey, baseUrl);
    return this.probeModelsImpl({ baseUrl, apiKey });
  }

  async bindMember(
    request: GatewayBindMemberRequest,
    draftOwner?: string
  ): Promise<GatewayMemberBindingDto> {
    const teamName = requireName(request.teamName, 'Team name');
    if (draftOwner && this.drafts) this.liveDraftOwners.add(draftOwner);
    let result!: GatewayMemberBindingDto;
    if (this.drafts) {
      await this.drafts.configurationOperation(teamName, async () => {
        result = await this.bindMemberUnlocked(request, draftOwner);
      });
    } else {
      result = await this.bindMemberUnlocked(request, draftOwner);
    }
    this.onBindingsChanged?.();
    return result;
  }

  private async bindMemberUnlocked(
    request: GatewayBindMemberRequest,
    draftOwner?: string
  ): Promise<GatewayMemberBindingDto> {
    const teamName = requireName(request.teamName, 'Team name');
    const memberName = requireName(request.memberName, 'Member name');
    const apiKey = request.apiKey.trim();
    if (!apiKey) throw new GatewayValidationError('Gateway API key is required.');
    const saved =
      !draftOwner || !this.drafts || (await this.drafts.isMemberSaved(teamName, memberName));
    const now = this.clock.now();
    const nowIso = now.toISOString();

    const result = await this.store.mutate(async (state) => {
      const profile = state.profiles.find((candidate) => candidate.id === request.profileId);
      if (!profile) throw new GatewayValidationError('Gateway profile was not found.');
      const baseUrl = normalizeGatewayBaseUrl({
        baseUrl: profile.baseUrl,
        allowPrivateNetwork: profile.allowPrivateNetwork,
      });

      let source: GatewayUsageSource | undefined;
      let legacySource = false;
      for (const candidate of state.sources) {
        if (await matchesSourceCredential(apiKey, candidate)) {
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

      const fingerprint = source?.keyFingerprintKdf
        ? await deriveSecretFingerprint(apiKey, source.keyFingerprintKdf)
        : await deriveSecretFingerprint(apiKey);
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
      });

      if (!source) {
        const gatewayUsageRef = hashGatewayUsageRef(baseUrl, fingerprint.fingerprint);
        source = {
          gatewayUsageRef,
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
      const provisional = !saved && (!previous || Boolean(previous.draftOwner));
      // Receipts must differ even when a draft rebind happens in the same clock tick.
      const previousTime = Date.parse(previous?.boundAt ?? '');
      const receiptDate = new Date(
        Math.max(now.getTime(), Number.isFinite(previousTime) ? previousTime + 1 : now.getTime())
      );
      const boundAt = Number.isFinite(receiptDate.getTime()) ? receiptDate.toISOString() : nowIso;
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
      source.lastBoundAt = boundAt;
      if (bindingIndex === -1) {
        state.bindings.push(binding);
      } else {
        const previous = state.bindings[bindingIndex];
        state.bindings[bindingIndex] = binding;
        if (previous.gatewayUsageRef !== source.gatewayUsageRef) {
          this.retireSource(state, previous.gatewayUsageRef, nowIso);
        }
      }
      return {
        teamName,
        memberName,
        profileId: profile.id,
        profileDisplayName: profile.displayName,
        gatewayUsageRef: binding.gatewayUsageRef,
        boundAt: binding.boundAt,
        credentialStatus: 'ready' as GatewayCredentialStatus,
      };
    });
    return result;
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
        const saved = await this.drafts!.isMemberSaved(receipt.teamName, receipt.memberName);
        const used = await this.drafts!.hasSourceHistory(receipt.gatewayUsageRef);
        await this.store.mutate((state) => {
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
            this.retireSource(state, receipt.gatewayUsageRef, this.clock.now().toISOString());
            if (source?.draftOnly)
              state.sources = state.sources.filter((entry) => entry !== source);
          }
        });
      });
    }
    for (const receipt of snapshot.sources.filter(
      (source) => source.draftOnly && eligible(source.draftOwner)
    )) {
      await attempt(receipt.teamName, async () => {
        const saved = await this.drafts!.isMemberSaved(receipt.teamName, receipt.memberName);
        const used = await this.drafts!.hasSourceHistory(receipt.gatewayUsageRef);
        await this.store.mutate((state) => {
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
            !state.bindings.some((binding) => binding.gatewayUsageRef === source.gatewayUsageRef)
          ) {
            state.sources = state.sources.filter((entry) => entry !== source);
          }
        });
      });
    }
    if (pending.length) this.onBindingsChanged?.();
  }

  async unbindMember(request: GatewayUnbindMemberRequest): Promise<void> {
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
      const saved =
        expected && this.drafts ? await this.drafts.isMemberSaved(teamName, memberName) : true;
      const used =
        expected && this.drafts
          ? await this.drafts.hasSourceHistory(expected.gatewayUsageRef)
          : true;
      const nowIso = this.clock.now().toISOString();
      await this.store.mutate((state) => {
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
        const [removed] = state.bindings.splice(index, 1);
        this.retireSource(state, removed.gatewayUsageRef, nowIso);
        const source = state.sources.find(
          (entry) => entry.gatewayUsageRef === removed.gatewayUsageRef
        );
        if (source?.draftOnly && !source.hasRuntimeArtifact && !saved && !used)
          state.sources = state.sources.filter((entry) => entry !== source);
      });
    };
    if (expected && this.drafts) await this.drafts.configurationOperation(teamName, remove);
    else await remove();
    this.onBindingsChanged?.();
  }

  async unbindTeam(teamName: string): Promise<void> {
    const name = requireName(teamName, 'Team name');
    const nowIso = this.clock.now().toISOString();
    await this.store.mutate((state) => {
      const removed = state.bindings.filter((binding) => binding.teamName === name);
      state.bindings = state.bindings.filter((binding) => binding.teamName !== name);
      for (const binding of removed) this.retireSource(state, binding.gatewayUsageRef, nowIso);
    });
    this.onBindingsChanged?.();
  }

  async resolveMemberConnection(
    teamName: string,
    memberName: string,
    model?: string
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

  private retireSource(state: GatewayProviderState, gatewayUsageRef: string, nowIso: string): void {
    const stillBound = state.bindings.some(
      (binding) => binding.gatewayUsageRef === gatewayUsageRef
    );
    if (stillBound) return;
    const source = state.sources.find((candidate) => candidate.gatewayUsageRef === gatewayUsageRef);
    if (!source) return;
    source.hasActiveBinding = false;
    source.lastUnboundAt = nowIso;
  }
}

export function sourceToUsageInfo(source: GatewayUsageSource): GatewayUsageSourceInfo {
  return {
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
