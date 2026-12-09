import { runtimeAccountTemplateViewForCapture } from './runtimeAccountTemplateView.js';
import { isDeepStrictEqual } from 'node:util';
import { managementValuesEqual } from '../management/identity.js';
import { RuntimeOwnerError } from '../runtime/contracts.js';
import { TeamOwnerStore } from '../adapters/team/TeamOwnerStore.js';
import { FileTeamRuntimeBindings } from '../adapters/team/FileTeamRuntimeBindings.js';
import { normalizeBinding } from '../runtime/identity.js';
import {
  captureMetadataOriginal,
  sameMetadataOriginal,
  createMemberObservation,
  captureMemberOriginal,
  qualifyMemberObservation,
} from './createMemberEntry.js';
import { captureInitialRuntimeMemberAdmission } from './initialRuntimeModelAdmission.js';
import {
  readRuntimeCaptureRecord,
  createInitialRuntimeMemberOriginal,
  needsRuntimeRestore,
} from './retainedRuntimeCapture.js';
import { liveRosterSegment } from '../team-launch/liveRosterMembership.js';
import { effectId } from '../team/identity.js';
import { prepareRuntimeCaptureProfiles } from './createRuntimeTeamLaunch.js';
import { runtimeRecipeRawSelection, runtimeRecipeSelection } from './runtimeRecipe.js';
import {
  runtimeCaptureCwd,
  sameRuntimeCaptureSource,
  validateRuntimeCaptureMcpArtifacts,
  capturedTeam,
  compileRuntimeMemberProfile,
} from './runtimeCaptureSource.js';
import { applyLaunchConfiguration, selectedLaunchConfiguration } from './launchConfiguration.js';
import type { RuntimeMemberProfile } from './runtimeProfile.js';
import type { RuntimeCaptureSource } from './runtimeCaptureSource.js';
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
  RuntimeOriginalInventory,
  RuntimeMemberProfileMetadata,
} from './MemberEntry.js';
import type { DeliveryBinding } from '../team/contracts.js';
import type { TeamStore } from '../team/ports.js';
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
  observedOriginal?: MemberProfileOriginal;
  readOriginal(): MemberProfileOriginal;
  assertOriginal(): void;
  captureFingerprintIdentity(
    descriptor?: Readonly<SecretFingerprintKdf>
  ): CapturedHostFingerprintIdentity;
}): RuntimeMemberObservation {
  options.assertOriginal();
  const original = options.observedOriginal ?? options.readOriginal(),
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
  let lost = false;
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
      if (lost) throw new RuntimeOwnerError('hold');
      try {
        options.assertOriginal();
        if (
          observation.team !== team ||
          !sameMetadataOriginal(team.definition.scope, scope, original, () => options.readOriginal()) ||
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
      } catch (error) {
        lost = true;
        throw error;
      }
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
  const structural = () => {
    options.assertCurrent();
    if (
      team !== options.team ||
      team.owner !== owner ||
      !managementValuesEqual(team.definition.scope, scope)
    )
      held();
  };
  const original = createInitialRuntimeMemberOriginal({
    profile: options.profile,
    team,
    delivery,
    base,
    assertCurrent: structural,
  });
  const readOriginal = original.readOriginal;
  const observe = () => {
    const captured = original.captureCurrent();
    return {
      ownerId: options.profile.owner.ownerId,
      team,
      baseProfile: base,
      assertOriginal: captured.assertCurrent,
      observedOriginal: captured.value,
      readOriginal,
      captureFingerprintIdentity: options.captureFingerprintIdentity,
    };
  };
  return {
    get observation() {
      return createMemberObservation(observe());
    },
    captureOriginal: () => captureMemberOriginal(observe()),
    initialObservation() {
      const captured = original.captureInitial();
      if (!captured.value) return undefined;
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
        observedOriginal: captured.value,
        assertOriginal: captured.assertCurrent,
        readOriginal: () => {
          captured.assertCurrent();
          return captured.value ?? held();
        },
        captureFingerprintIdentity: options.captureFingerprintIdentity,
      });
    },
    async prepare(assertPreparationCurrent) {
      const observation = createMemberObservation(observe()),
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
          (!isDeepStrictEqual(options.profile.runtime?.members, raw) &&
            !managementValuesEqual(options.profile.runtime?.members, raw))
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
  registration: TeamRuntimeCapture;
  memberId: string;
  sources?: RuntimeRecipeSources;
  captureTemplates?(): PreparedRuntimeRecipeTemplates | undefined;
  prepareTemplates?: PrepareRuntimeRecipeTemplates;
  captureFingerprintIdentity(
    descriptor?: Readonly<SecretFingerprintKdf>
  ): CapturedHostFingerprintIdentity;
  assertCurrent(): void;
  readSource(withSource?: (source: RuntimeCaptureSource) => undefined): RuntimeCaptureSource;
  readRuntimeSiblings(binding: RuntimeBinding): RuntimeSessionRecord[];
}): RuntimeMemberPreparation {
  const { team, registration, memberId } = options;
  const source = options.readSource(),
    member = source.members.find((row) => row.memberId === memberId);
  const selected = registration.members.find((row) => row.memberId === memberId);
  const accountView = runtimeAccountTemplateViewForCapture(options.profile,
    source.recipeSources?.filter(row => row.memberId === memberId), options.sources, team.definition.binding.teamId);
  if (accountView) options = { ...options, profile: accountView.profile };
  if (!member || !selected) throw new RuntimeOwnerError('hold');
  const scope = structuredClone(team.definition.scope),
    capture = structuredClone(team.capture),
    owner = team.owner;
  const store = new TeamOwnerStore(
    options.profile.owner.storageRoot,
    team.definition.binding.teamName,
    { createNamespace: false }
  );
  // Only decoded bytes survive a call; its actual original reader is revoked below.
  let bindingOriginal: Readonly<Pick<TeamStore, 'read'>> | undefined;
  const bindings = new FileTeamRuntimeBindings({
    read<T>(name: string, decode?: (text: string) => T): T | undefined {
      const original = bindingOriginal;
      if (!original) throw new RuntimeOwnerError('hold');
      return original.read<T>(name, decode);
    },
  });
  const structural = () => {
    options.assertCurrent();
    accountView?.assertCurrent();
    if (
      team.owner !== owner ||
      !managementValuesEqual(team.definition.scope, scope) ||
      (!isDeepStrictEqual(team.capture, capture) &&
        !managementValuesEqual({ capture: team.capture }, { capture }))
    )
      throw new RuntimeOwnerError('hold');
  };
  const readSelectedOriginal = (includeRecord: boolean) => {
    structural();
    const selectedOriginal: {
      value?: MemberProfileOriginal; record?: ReturnType<typeof readRuntimeCaptureRecord>;
    } = {};
    options.readSource((current) => {
      if (!sameRuntimeCaptureSource(current, source)) throw new RuntimeOwnerError('hold');
      selectedOriginal.value = owner.withLaunchAuthority(options.profile.principalId, 'read', (_revision, original) => {
        const previous = bindingOriginal;
        bindingOriginal = original;
        try {
          return bindings.profileOriginal(selected.delivery);
        } finally {
          bindingOriginal = previous;
        }
      }, true);
      if (includeRecord && !selectedOriginal.value) throw new RuntimeOwnerError('hold');
      if (includeRecord) selectedOriginal.record = owner.withLaunchAuthority(
        options.profile.principalId, 'read', (_revision, current) => readRuntimeCaptureRecord(
          { directory: store.directory, read: current.read }, registration.launchId
        ), true
      );
      return undefined;
    });
    if (!selectedOriginal.value) throw new RuntimeOwnerError('hold');
    return { value: selectedOriginal.value, record: selectedOriginal.record };
  };
  const readOriginal = () => readSelectedOriginal(false).value;
  const observe = () => {
    const { value: original, record } = readSelectedOriginal(true);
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
    const metadata = {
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
      observedOriginal: original,
      readOriginal,
      assertOriginal: structural,
      captureFingerprintIdentity: options.captureFingerprintIdentity,
    } satisfies Parameters<typeof observeRuntimeMemberMetadata>[0];
    return {
      captureOriginal: () => captureMetadataOriginal(metadata, binding),
      get observation() {
        const observation = observeRuntimeMemberMetadata(metadata);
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
      },
    };
  };
  return {
    get observation() {
      return observe().observation;
    },
    captureOriginal: () => observe().captureOriginal(),
    prepare: async (guard) => {
      const observation = observe().observation;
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
export type { RuntimeOriginalInventory } from './MemberEntry.js';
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
    liveReadinessCapture?: LiveReadinessCapture,
    initialCaptureCommandId?: string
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
    if (!needsRuntimeRestore(options.profile, team)) continue;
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
      // Validate retained artifact integrity before deferred material can be marked unavailable.
      validateRuntimeCaptureMcpArtifacts(options.profile, team, source);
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
