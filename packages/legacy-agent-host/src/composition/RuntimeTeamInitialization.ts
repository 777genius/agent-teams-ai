import { managementValuesEqual } from '../management/identity.js';
import { RuntimeOwnerError } from '../runtime/contracts.js';
import { TeamOwnerStore } from '../adapters/team/TeamOwnerStore.js';
import { FileTeamRuntimeBindings } from '../adapters/team/FileTeamRuntimeBindings.js';
import { normalizeBinding } from '../runtime/identity.js';
import { createMemberObservation, qualifyMemberObservation } from './createMemberEntry.js';
import { captureInitialRuntimeMemberAdmission } from './initialRuntimeModelAdmission.js';
import { readRuntimeCaptureRecord } from './retainedRuntimeCapture.js';
import { sameProfileDigestPair, validProfileDigestPairs } from '../management/commandIdentity.js';
import { liveRosterSegment } from '../team-launch/liveRosterMembership.js';
import { effectId } from '../team/identity.js';
import { prepareRuntimeCaptureProfiles } from './createRuntimeTeamLaunch.js';
import { runtimeRecipeRawSelection, runtimeRecipeSelection } from './runtimeRecipe.js';
import {
  runtimeCaptureCwd,
  validateRuntimeCaptureMcpArtifacts,
  capturedTeam,
  compileRuntimeMemberProfile,
} from './runtimeCaptureSource.js';
import { applyLaunchConfiguration, selectedLaunchConfiguration } from './launchConfiguration.js';
import type { RuntimeMemberProfile } from './runtimeProfile.js';
import { RuntimeSourceUnavailable } from './runtimeSourceGrantAuthority.js';
import { validateRetainedNativeRuntimeEntries } from './restoreNativeRuntimeEntries.js';
import { validateRetainedLiveRuntimeEntries } from './captureLiveRosterMember.js';
import type {
  PreparedRuntimeRecipeTemplates,
  PrepareRuntimeRecipeTemplates,
} from './PreparedRuntimeRecipeTemplates.js';
import type { ReadinessManagement } from './PreparedModelReadinessSource.js';
import type { HostWindowsLaunch } from '../owned-process/HostWindowsLaunch.js';
import type { LiveReadinessCapture } from '../team-launch/launchReadiness.js';
import type { TeamRuntimeCapture } from '../team/runtimeRegistrationContracts.js';
import type { RuntimeBinding, RuntimeSessionRecord } from '../runtime/contracts.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import type { SecretFingerprintKdf } from '../management/secretFingerprint.js';
import type { RuntimeRecipeSources } from './runtimeSourceContracts.js';
import type {
  HostedTeam,
  MemberEntry,
  MemberProfileOriginal,
  RuntimeMemberObservation,
  RuntimeMemberPreparation,
  RuntimeMemberProfileMetadata,
} from './MemberEntry.js';
import type { DeliveryBinding } from '../team/contracts.js';
import type { RuntimeTeamCaptures } from './RuntimeTeamCaptures.js';
import type { TeamHostProfile } from './TeamHost.js';

/** One original restoration. Pending proofs never enter runnable maps or become missing history. */
export class RuntimeTeamInitialization {
  private readonly profile: TeamHostProfile;
  private prepared = false;
  private complete = false;
  private pending: Promise<void> | undefined;

  constructor(
    private readonly options: {
      profile: TeamHostProfile;
      teams: ReadonlyMap<string, HostedTeam>;
      captures: RuntimeTeamCaptures;
      entries: Map<string, MemberEntry>;
      install(team: HostedTeam, entries: MemberEntry[]): void;
      assertCurrent(): void;
      prepareSources?(): Promise<void>;
    }
  ) {
    this.profile = structuredClone(options.profile);
  }

  get ready(): boolean {
    return this.complete;
  }

  async settlePreparations(): Promise<void> {
    if (this.pending) await Promise.allSettled([this.pending]);
  }

  assertReady(): void {
    if (!this.complete) {
      void this.initialize().catch(() => {});
      throw new RuntimeOwnerError('hold');
    }
  }

  /** Reads may await the original restore; a new business/control request never queues behind it. */
  async beforeOperation(operation: string): Promise<void> {
    if (
      [
        'read',
        'lookup',
        'checkpoints.read',
        'activity.snapshot',
        'activity.feed',
        'approval.settings.read',
        'interaction.preview.read',
      ].includes(operation)
    )
      await this.initialize();
    this.assertReady();
  }

  initialize(): Promise<void> {
    if (this.complete) return Promise.resolve();
    this.pending ??= Promise.resolve().then(async () => {
      if (this.complete) return;
      this.assertOriginal();
      this.prepare();
      this.finish();
    });
    return this.pending;
  }

  /** Preserve the original synchronous constructor order when no source proof is pending. */
  prepare(): void {
    this.assertOriginal();
    if (this.prepared) return;
    this.options.captures.initializeMetadata();
    this.prepared = true;
  }

  finish(): void {
    this.assertOriginal();
    if (this.complete) return;
    if (!this.prepared) throw new RuntimeOwnerError('hold');
    this.options.captures.restore();
    this.assertOriginal();
    this.complete = true;
  }

  /** The caller retains this complete selected continuation in its existing opening Set. */
  prepareSelected(input: Parameters<RuntimeTeamCaptures['prepareSelected']>[0]) {
    this.assertReady();
    return this.options.captures.prepareSelected(input);
  }

  private assertOriginal(): void {
    this.options.assertCurrent();
    if (!managementValuesEqual(this.options.profile, this.profile))
      throw new RuntimeOwnerError('hold');
  }
}

/** Cold original metadata is a custody view; it neither hashes private material nor grants execution. */
export function observeRuntimeMemberMetadata(options: {
  ownerId: string;
  team: HostedTeam;
  profile: RuntimeMemberProfileMetadata;
  configuration?: RuntimeMemberObservation['configuration'];
  delivery: DeliveryBinding;
  readOriginal(): MemberProfileOriginal;
  assertOriginal(): void;
  captureFingerprintIdentity(
    descriptor?: Readonly<SecretFingerprintKdf>
  ): CapturedHostFingerprintIdentity;
}): RuntimeMemberObservation {
  options.assertOriginal();
  const original = options.readOriginal(),
    team = options.team;
  const profile = structuredClone(options.profile),
    delivery = structuredClone(options.delivery);
  const configuration = structuredClone(options.configuration);
  const binding = normalizeBinding(delivery),
    scope = structuredClone(team.definition.scope);
  const config: RuntimeMemberObservation['config'] = {
    tenantId: options.ownerId,
    projectId: scope.projectId,
    sessionId: profile.sessionId,
    generation: profile.generation,
    configRevision: profile.configRevision,
    requiredCapabilities:
      profile.provider === 'claude' ? ['session.conversation'] : ['text', 'tools'],
  };
  const observation: RuntimeMemberObservation = {
    profile: structuredClone(profile),
    ...(configuration ? { configuration: structuredClone(configuration) } : {}),
    profilePairs: structuredClone(original.pairs),
    team,
    delivery: structuredClone(delivery),
    binding: structuredClone(binding),
    config: structuredClone(config),
    ...(original.selection ? { selection: structuredClone(original.selection) } : {}),
    assertOriginal() {
      options.assertOriginal();
      if (
        observation.team !== team ||
        !managementValuesEqual(team.definition.scope, scope) ||
        !managementValuesEqual(options.readOriginal(), original) ||
        !managementValuesEqual(observation.profile, profile) ||
        !managementValuesEqual({ configuration: observation.configuration }, { configuration }) ||
        !managementValuesEqual(observation.delivery, delivery) ||
        !managementValuesEqual(observation.binding, binding) ||
        !managementValuesEqual(observation.config, config) ||
        !managementValuesEqual({ pairs: observation.profilePairs }, { pairs: original.pairs }) ||
        !managementValuesEqual(
          { selection: observation.selection },
          { selection: original.selection }
        )
      )
        throw new RuntimeOwnerError('hold');
    },
    assertProfileIdentity() {
      observation.assertOriginal();
      for (const descriptor of [
        original.pairs?.configurationIdentity,
        original.pairs?.baseConfigurationIdentity,
      ]) {
        if (!descriptor) continue;
        const identity = options.captureFingerprintIdentity(descriptor.fingerprintKdf);
        identity.assertCurrent();
        if (
          identity.value.ownerId !== options.ownerId ||
          !managementValuesEqual(identity.value.fingerprintKdf, descriptor.fingerprintKdf)
        )
          throw new RuntimeOwnerError('hold');
        observation.assertOriginal();
        identity.assertCurrent();
      }
    },
  };
  observation.assertOriginal();
  return observation;
}

/** Initial private raw slots are captured before awaiting and are qualified only when selected. */
export function createInitialRuntimePreparation(options: {
  profile: TeamHostProfile;
  team: HostedTeam;
  index: number;
  sources?: RuntimeRecipeSources;
  assertCurrent(): void;
  captureFingerprintIdentity(
    descriptor?: Readonly<SecretFingerprintKdf>
  ): CapturedHostFingerprintIdentity;
}): RuntimeMemberPreparation & { initialObservation(): RuntimeMemberObservation | undefined } {
  const held = (): never => {
    throw new RuntimeOwnerError('hold');
  };
  const base = structuredClone(options.profile.runtime?.members[options.index] ?? held());
  const team = options.team,
    owner = team.owner,
    scope = structuredClone(team.definition.scope);
  const member = team.definition.members.find((row) => row.memberId === base.memberId);
  const delivery = structuredClone(member?.delivery ?? held());
  const store = new TeamOwnerStore(
    options.profile.owner.storageRoot,
    team.definition.binding.teamName,
    { createNamespace: false }
  );
  const structural = () => {
    options.assertCurrent();
    if (
      team !== options.team ||
      team.owner !== owner ||
      !managementValuesEqual(team.definition.scope, scope)
    )
      held();
  };
  const readOriginal = () => {
    structural();
    return owner.withLaunchAuthority(options.profile.principalId, 'read', (_revision, original) =>
      new FileTeamRuntimeBindings(original).profileOriginal(delivery)
    );
  };
  const observe = () =>
    createMemberObservation({
      ownerId: options.profile.owner.ownerId,
      team,
      baseProfile: base,
      assertOriginal: structural,
      readOriginal,
      captureFingerprintIdentity: options.captureFingerprintIdentity,
    });
  const initialOriginal = (): MemberProfileOriginal | undefined =>
    owner.withLaunchAuthority(options.profile.principalId, 'read', (_revision, original) => {
      structural();
      const record = readRuntimeCaptureRecord(
        { directory: store.directory, read: original.read },
        delivery.runId
      );
      if (!record) return { selection: undefined, pairs: undefined };
      const candidates = [
        ...(record.memberActions?.map((action) => action.source) ?? []),
        ...record.definition.members,
      ].filter(
        (member) =>
          member.memberId === base.memberId &&
          member.binding &&
          managementValuesEqual(normalizeBinding(member.binding), normalizeBinding(delivery))
      );
      const member =
        candidates[0] ?? record.preparation?.members.find((row) => row.memberId === base.memberId);
      if (!member) return undefined;
      const configurationDigest = member.configurationDigest,
        baseConfigurationDigest = member.baseConfigurationDigest;
      if (
        !validProfileDigestPairs(member) ||
        typeof configurationDigest !== 'string' ||
        typeof baseConfigurationDigest !== 'string' ||
        candidates.some(
          (row) =>
            !sameProfileDigestPair(
              row.baseConfigurationDigest,
              row.baseConfigurationIdentity,
              baseConfigurationDigest,
              member.baseConfigurationIdentity
            )
        )
      )
        return held();
      return {
        selection: undefined,
        pairs: {
          configurationDigest,
          baseConfigurationDigest,
          ...(member.configurationIdentity
            ? { configurationIdentity: structuredClone(member.configurationIdentity) }
            : {}),
          ...(member.baseConfigurationIdentity
            ? { baseConfigurationIdentity: structuredClone(member.baseConfigurationIdentity) }
            : {}),
        },
      };
    });
  return {
    get observation() {
      return observe();
    },
    initialObservation() {
      if (!initialOriginal()) return undefined;
      return observeRuntimeMemberMetadata({
        ownerId: options.profile.owner.ownerId,
        team,
        profile: {
          teamId: base.teamId,
          memberId: base.memberId,
          principalId: base.principalId,
          sessionId: base.sessionId,
          generation: base.generation,
          configRevision: base.configRevision,
          provider: base.provider,
          cwd: base.cwd,
          ...(base.provider === 'opencode' && base.nativeGeneration
            ? { nativeGeneration: base.nativeGeneration }
            : {}),
        },
        delivery,
        assertOriginal: structural,
        readOriginal: () => initialOriginal() ?? held(),
        captureFingerprintIdentity: options.captureFingerprintIdentity,
      });
    },
    async prepare(assertPreparationCurrent) {
      const observation = observe(),
        raw = structuredClone(options.profile.runtime?.members ?? held());
      if (!managementValuesEqual(raw[options.index], base)) held();
      const sourceOwner = options.sources;
      const sourceOriginal =
        sourceOwner &&
        (sourceOwner.captureRecipeSelection ?? held()).call(sourceOwner, {
          slot: { kind: 'member', index: options.index },
          scope: {
            teamId: scope.teamId,
            projectId: scope.projectId,
            workspaceId: scope.workspaceId,
          },
          projectPath: base.cwd,
          selection: { kind: 'absent' },
        });
      let sourceGuard: (() => void) | undefined;
      const stable = () => {
        structural();
        sourceGuard?.();
        if (
          options.sources !== sourceOwner ||
          !managementValuesEqual(options.profile.runtime?.members, raw)
        )
          held();
      };
      const preparing = () => {
        assertPreparationCurrent();
        observation.assertProfileIdentity();
        stable();
        sourceOriginal?.assertCurrent();
      };
      preparing();
      const descriptors = [
        observation.profilePairs?.baseConfigurationIdentity?.fingerprintKdf,
        observation.profilePairs?.configurationIdentity?.fingerprintKdf,
      ].filter((value): value is SecretFingerprintKdf => !!value);
      if (descriptors.some((value) => !managementValuesEqual(value, descriptors[0]))) held();
      const identity = options.captureFingerprintIdentity(descriptors[0]);
      let processOrigin: ReturnType<NonNullable<RuntimeRecipeSources['preparedProcessOrigin']>>;
      if (sourceOriginal && sourceOwner) {
        const pending = (sourceOwner.prepareRecipeSelection ?? held()).call(
          sourceOwner,
          sourceOriginal,
          preparing
        );
        try {
          sourceGuard = (await pending.result).assertCurrent;
        } finally {
          if (!(await pending.settlement).confirmed) held();
        }
        preparing();
        const resolved = (sourceOwner.resolvePreparedRecipe ?? held()).call(
          sourceOwner,
          sourceOriginal,
          base
        );
        if (!managementValuesEqual(resolved, base)) held();
        processOrigin = (sourceOwner.preparedProcessOrigin ?? held()).call(
          sourceOwner,
          sourceOriginal,
          base
        );
      }
      const entry = await qualifyMemberObservation({
        observation,
        baseProfile: base,
        identity,
        assertStableOriginal: stable,
        assertPreparationCurrent: preparing,
        readOriginal,
      });
      entry.readProcessOrigin = () => {
        entry.baseProfileIdentity.assertCurrent();
        stable();
        return processOrigin;
      };
      if (options.profile.runtime?.initialModelAdmissions?.length) {
        const admission = captureInitialRuntimeMemberAdmission(options.profile, entry, stable);
        if (admission) entry.initialModelAdmission = admission;
      }
      preparing();
      return entry;
    },
  };
}

/** One captured member keeps cold custody separate from selected source/material preparation. */
export function createCapturedRuntimePreparation(options: {
  profile: TeamHostProfile;
  team: HostedTeam;
  registration: import('../team/runtimeRegistrationContracts.js').TeamRuntimeCapture;
  memberId: string;
  sources?: RuntimeRecipeSources;
  captureTemplates?():
    | import('./PreparedRuntimeRecipeTemplates.js').PreparedRuntimeRecipeTemplates
    | undefined;
  prepareTemplates?: import('./PreparedRuntimeRecipeTemplates.js').PrepareRuntimeRecipeTemplates;
  captureFingerprintIdentity(
    descriptor?: Readonly<SecretFingerprintKdf>
  ): CapturedHostFingerprintIdentity;
  assertCurrent(): void;
  readSource(): import('./runtimeCaptureSource.js').RuntimeCaptureSource;
  readRuntimeSiblings(
    binding: import('../runtime/contracts.js').RuntimeBinding
  ): import('../runtime/contracts.js').RuntimeSessionRecord[];
}): RuntimeMemberPreparation {
  const { team, registration, memberId } = options;
  const source = options.readSource(),
    member = source.members.find((row) => row.memberId === memberId);
  const selected = registration.members.find((row) => row.memberId === memberId);
  if (!member || !selected) throw new RuntimeOwnerError('hold');
  const scope = structuredClone(team.definition.scope),
    capture = structuredClone(team.capture),
    owner = team.owner;
  const store = new TeamOwnerStore(
    options.profile.owner.storageRoot,
    team.definition.binding.teamName,
    { createNamespace: false }
  );
  const structural = () => {
    options.assertCurrent();
    if (
      team.owner !== owner ||
      !managementValuesEqual(team.definition.scope, scope) ||
      !managementValuesEqual({ capture: team.capture }, { capture }) ||
      !managementValuesEqual(options.readSource(), source)
    )
      throw new RuntimeOwnerError('hold');
  };
  const readOriginal = () => {
    structural();
    return owner.withLaunchAuthority(options.profile.principalId, 'read', (_revision, original) =>
      new FileTeamRuntimeBindings(original).profileOriginal(selected.delivery)
    );
  };
  const observe = () => {
    const original = readOriginal(),
      record = owner.withLaunchAuthority(
        options.profile.principalId,
        'read',
        (_revision, current) =>
          readRuntimeCaptureRecord(
            { directory: store.directory, read: current.read },
            registration.launchId
          )
      );
    const binding = normalizeBinding(original.selection?.binding ?? selected.delivery);
    const current =
      (record ? liveRosterSegment(record, binding)?.member : undefined) ??
      record?.definition.members.find((row) => row.memberId === memberId);
    if (!original.pairs || !current?.configRevision) throw new RuntimeOwnerError('hold');
    const lead = source.members.find((row) => row.role === 'lead')!;
    const leadProvider =
      source.savedSettings.providerId ??
      lead.settings.providerId ??
      runtimeRecipeSelection(
        options.profile.runtime,
        binding.teamId,
        lead.memberId,
        undefined,
        true
      ).providerId;
    const providerId =
      member.role === 'lead' ? leadProvider : (member.settings.providerId ?? leadProvider);
    if (providerId === 'gemini') throw new RuntimeOwnerError('hold');
    const provider = providerId === 'anthropic' ? 'claude' : providerId;
    let raw: ReturnType<typeof runtimeRecipeRawSelection> | undefined;
    try {
      raw = runtimeRecipeRawSelection(
        options.profile.runtime,
        binding.teamId,
        memberId,
        providerId,
        true
      );
    } catch (error) {
      if (!(error instanceof RuntimeSourceUnavailable)) throw error;
    }
    let configuration: RuntimeMemberObservation['configuration'],
      assertConfiguration: (() => void) | undefined;
    if (raw)
      try {
        const project = (recipe: RuntimeMemberProfile) => {
          const base = compileRuntimeMemberProfile(
            recipe,
            source,
            member,
            leadProvider,
            registration.launchId
          );
          return selectedLaunchConfiguration(
            original.selection?.configuration === undefined
              ? base
              : applyLaunchConfiguration(base, original.selection.configuration)
          );
        };
        const reference = source.recipeSources?.find((row) => row.memberId === memberId);
        if (!reference) configuration = project(raw.recipe);
        else {
          const sourceOwner = options.sources,
            read = sourceOwner?.projectRecipeConfiguration;
          if (!sourceOwner?.captureRecipeSelection || !read) throw new RuntimeOwnerError('hold');
          const selectedSource = sourceOwner.captureRecipeSelection({
            slot: raw.slot,
            scope: {
              teamId: scope.teamId,
              projectId: scope.projectId,
              workspaceId: scope.workspaceId,
            },
            projectPath:
              member.role === 'lead'
                ? source.savedSettings.cwd
                : (member.settings.cwd ?? source.savedSettings.cwd),
            selection: {
              kind: 'reference',
              reference: { sourceId: reference.sourceId, revision: reference.revision },
            },
          });
          configuration = read.call(sourceOwner, selectedSource, project);
          assertConfiguration = () => {
            if (
              options.sources !== sourceOwner ||
              sourceOwner.projectRecipeConfiguration !== read ||
              !managementValuesEqual(read.call(sourceOwner, selectedSource, project), configuration)
            )
              throw new RuntimeOwnerError('hold');
          };
        }
      } catch {
        /* Missing material withholds the UI selection and preserves structural custody. */
      }
    const runtime =
      current.runtimeGeneration === undefined
        ? options
            .readRuntimeSiblings(binding)
            .find((row) => managementValuesEqual(normalizeBinding(row.binding), binding))
        : undefined;
    const generation =
      original.selection?.generation ??
      current.runtimeGeneration ??
      runtime?.config?.generation ??
      (raw ? raw.recipe.generation + 1 : undefined);
    if (generation === undefined) throw new RuntimeOwnerError('hold');
    const observation = observeRuntimeMemberMetadata({
      ownerId: options.profile.owner.ownerId,
      team,
      ...(configuration ? { configuration } : {}),
      profile: {
        teamId: binding.teamId,
        memberId,
        principalId: selected.principalId,
        sessionId: effectId('session', registration.launchId, memberId),
        generation,
        configRevision: current.configRevision,
        provider,
        cwd: runtimeCaptureCwd(source, member),
        ...(raw?.recipe.provider === 'opencode' && raw.recipe.nativeGeneration
          ? { nativeGeneration: raw.recipe.nativeGeneration }
          : {}),
      },
      delivery: { ...selected.delivery, ...binding },
      readOriginal,
      assertOriginal: structural,
      captureFingerprintIdentity: options.captureFingerprintIdentity,
    });
    const assertPairs = observation.assertProfileIdentity;
    observation.assertProfileIdentity = () => {
      assertPairs();
      if (
        configuration &&
        !managementValuesEqual(
          runtimeRecipeRawSelection(
            options.profile.runtime,
            binding.teamId,
            memberId,
            providerId,
            true
          ),
          raw
        )
      )
        throw new RuntimeOwnerError('hold');
      assertConfiguration?.();
      const descriptors = [
        source.templateIdentity?.fingerprintKdf,
        member.recipeIdentity?.fingerprintKdf,
        original.pairs?.baseConfigurationIdentity?.fingerprintKdf,
        original.pairs?.configurationIdentity?.fingerprintKdf,
      ].filter((value): value is SecretFingerprintKdf => value !== undefined);
      if (descriptors.some((value) => !managementValuesEqual(value, descriptors[0])))
        throw new RuntimeOwnerError('hold');
      if (descriptors[0]) options.captureFingerprintIdentity(descriptors[0]).assertCurrent();
      validateRuntimeCaptureMcpArtifacts(options.profile, team, source, [memberId]);
      observation.assertOriginal();
    };
    return observation;
  };
  return {
    get observation() {
      return observe();
    },
    prepare: async (guard) => {
      const observation = observe();
      observation.assertProfileIdentity();
      guard();
      const prepared = await prepareRuntimeCaptureProfiles({
        ...options,
        team,
        source,
        memberIds: [memberId],
        mode: 'restore',
        readOriginal: () => options.readSource(),
        assertStableOriginal: structural,
        assertPreparationCurrent: () => {
          guard();
          observation.assertProfileIdentity();
        },
      });
      const profile = prepared.profiles[0],
        preparedBaseIdentity = prepared.identities.get(memberId);
      if (!profile || !preparedBaseIdentity) throw new RuntimeOwnerError('hold');
      const entry = await qualifyMemberObservation({
        observation,
        baseProfile: profile,
        identity: prepared.identity,
        preparedBaseIdentity,
        readOriginal,
        assertStableOriginal: prepared.assertStableOriginal,
        assertPreparationCurrent: guard,
      });
      entry.readProcessOrigin = () => {
        entry.baseProfileIdentity.assertCurrent();
        return prepared.readProcessOrigin(memberId);
      };
      guard();
      return entry;
    },
  };
}

export interface RuntimeOriginalInventory {
  team: HostedTeam;
  rows: RuntimeMemberPreparation[];
  initial: boolean;
  registration?: TeamRuntimeCapture;
  readInitial?(): readonly RuntimeMemberObservation[];
}

export interface RuntimeTeamCaptureOptions {
  profile: TeamHostProfile;
  hostIncarnation: string;
  modelReadiness?: ReadinessManagement;
  sources?: RuntimeRecipeSources;
  captureTemplates?(): PreparedRuntimeRecipeTemplates | undefined;
  captureFingerprintIdentity(
    descriptor?: Readonly<SecretFingerprintKdf>
  ): CapturedHostFingerprintIdentity;
  prepareTemplates?: PrepareRuntimeRecipeTemplates;
  retainedWindowsLaunch?: HostWindowsLaunch;
  teams: ReadonlyMap<string, HostedTeam>;
  assertCurrent(): void;
  assertOriginal(): void;
  readRuntimeSiblings(binding: RuntimeBinding): RuntimeSessionRecord[];
  readQualified(binding: RuntimeBinding): MemberEntry | undefined;
  installMetadata(
    team: HostedTeam,
    observations: readonly RuntimeMemberObservation[],
    active: boolean
  ): void;
  install(
    team: HostedTeam,
    profiles: MemberEntry[],
    mode: 'prepare' | 'retain' | 'activate',
    liveReadinessCapture?: LiveReadinessCapture
  ): void;
}

/** Build an original metadata view; its array and lifecycle remain owned by RuntimeTeamCaptures. */
export function createRuntimeMetadataInventory(
  options: RuntimeTeamCaptureOptions & {
    readRecord(
      team: HostedTeam,
      launchId: string
    ): import('../team-launch/contracts.js').TeamLaunchRecord | undefined;
    assertRecordScope(
      team: HostedTeam,
      record: import('../team-launch/contracts.js').TeamLaunchRecord | undefined
    ): void;
    readSource(
      team: HostedTeam,
      registration: TeamRuntimeCapture
    ): import('./runtimeCaptureSource.js').RuntimeCaptureSource;
    capturedPreparation(
      baseTeam: HostedTeam,
      team: HostedTeam,
      registration: TeamRuntimeCapture,
      memberId: string
    ): RuntimeMemberPreparation;
  }
): RuntimeOriginalInventory[] {
  const next: RuntimeOriginalInventory[] = [];
  for (const team of options.teams.values()) {
    const teamId = team.definition.binding.teamId;
    const rows = (options.profile.runtime?.members ?? []).flatMap((member, index) =>
      member.teamId === teamId
        ? [
            createInitialRuntimePreparation({
              ...options,
              team,
              index,
              assertCurrent: options.assertOriginal,
            }),
          ]
        : []
    );
    const seedRecord = options.readRecord(team, team.definition.scope.runId);
    options.assertRecordScope(team, seedRecord);
    validateRetainedNativeRuntimeEntries(options.profile, team);
    validateRetainedLiveRuntimeEntries(options.profile, team);
    next.push({
      team,
      rows,
      initial: true,
      readInitial: () =>
        rows.flatMap((row) => {
          const observation = row.initialObservation();
          return observation ? [observation] : [];
        }),
    });
    for (const registration of team.owner.runtimeCaptures(options.profile.principalId)) {
      const source = options.readSource(team, registration),
        target = capturedTeam(team, source, registration);
      validateRetainedNativeRuntimeEntries(options.profile, target);
      validateRetainedLiveRuntimeEntries(options.profile, target);
      next.push({
        team: target,
        rows: source.members.map((member) =>
          options.capturedPreparation(team, target, registration, member.memberId)
        ),
        initial: false,
        registration,
      });
    }
  }
  return next;
}
