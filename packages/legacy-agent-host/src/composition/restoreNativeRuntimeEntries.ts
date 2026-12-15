import { attachRuntimeSourceOriginal } from './observeRuntimeMemberMetadata.js';
import { TeamOwnerStore } from '../adapters/team/TeamOwnerStore.js';
import { FileTeamRuntimeBindings } from '../adapters/team/FileTeamRuntimeBindings.js';
import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { TeamLaunchError } from '../team-launch/contracts.js';
import { validateNativeLaunchAdditions } from '../team-launch/nativeLaunchAddition.js';
import {
  liveRosterSegment,
  liveRosterValidationRecord,
} from '../team-launch/liveRosterMembership.js';
import { validateLaunchRecord } from '../team-launch/validateLaunchRecord.js';
import { normalizeBinding, runtimeDigest } from '../runtime/identity.js';
import { effectId } from '../team/identity.js';
import {
  compileNativeMemberRuntimeCapture,
  compileNativeMemberProfile,
  nativeMemberBaseRecipe,
  nativeMemberHostedTeam,
  nativeMemberRuntimeCaptureSchema,
} from './nativeMemberRuntimeCapture.js';
import { qualifyMemberObservation } from './createMemberEntry.js';
import {
  loadCapturedRuntimeMcpRecipe,
  validateCapturedRuntimeMcpRecipe,
} from './capturedRuntimeMcpRecipes.js';
import { RetainedRuntimeRecipeOriginal } from './RetainedRuntimeRecipeOriginal.js';
import { PreparedRuntimeProfileIdentity } from './PreparedRuntimeRecipeTemplates.js';
import { runtimeRecipeRawSelection } from './runtimeRecipe.js';
import { compileRuntimeMemberProfile } from './runtimeCaptureSource.js';
import { applyLaunchConfiguration, selectedLaunchConfiguration } from './launchConfiguration.js';
import type {
  PreparedRuntimeRecipeTemplates,
  PrepareRuntimeRecipeTemplates,
} from './PreparedRuntimeRecipeTemplates.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import type { SecretFingerprintKdf } from '../management/secretFingerprint.js';
import type { TeamHostProfile } from './TeamHost.js';
import type {
  HostedTeam,
  MemberProfileOriginal,
  RuntimeMemberObservation,
  RuntimeMemberOriginal,
  RuntimeMemberPreparation,
} from './MemberEntry.js';
import type { TeamLaunchRecord } from '../team-launch/contracts.js';

interface NativeRuntimeObservationOptions {
  profile: TeamHostProfile;
  team: HostedTeam;
  assertCurrent(): void;
  captureFingerprintIdentity(
    descriptor?: Readonly<SecretFingerprintKdf>
  ): CapturedHostFingerprintIdentity;
  prepareTemplates?: PrepareRuntimeRecipeTemplates;
  captureTemplates?(): PreparedRuntimeRecipeTemplates | undefined;
}
const held = (): never => {
  throw new TeamLaunchError('hold', 'native-member-original');
};

/** Original inventory only. Each selected runnable continuation remains in its caller's owner. */
export function restoreNativeRuntimeEntries(
  options: NativeRuntimeObservationOptions
): RuntimeMemberPreparation[] {
  return retainedNativeAdditions(options.profile, options.team).map((row) =>
    observeNativeRuntimeEntry(options, row)
  );
}

export function readNativeRuntimeCaptureOriginal(
  profile: TeamHostProfile,
  team: HostedTeam,
  commandId: string
) {
  return retainedNativeAdditions(profile, team).find((row) => row.addition.commandId === commandId);
}

function observeNativeRuntimeEntry(
  options: NativeRuntimeObservationOptions,
  first: ReturnType<typeof retainedNativeAdditions>[number]
): RuntimeMemberPreparation {
  const { profile, team } = options;
  options.assertCurrent();
  const { addition, receipt } = first,
    capture = nativeMemberRuntimeCaptureSchema.parse(addition.capture);
  const store = new TeamOwnerStore(profile.owner.storageRoot, team.definition.binding.teamName, {
    createNamespace: false,
  });
  const owner = team.owner;
  const scope = structuredClone(team.definition.scope),
    sourceCapture = structuredClone(team.capture);
  const initial = receipt.nativeCreation.selection ?? {
    principalId: `agent:${effectId('agent', capture.launchId, capture.member.memberId)}`,
    delivery: { ...team.definition.binding, ...addition.member.binding! },
    configurationDigest: addition.member.baseConfigurationDigest!,
    ...(addition.member.baseConfigurationIdentity
      ? { configurationIdentity: structuredClone(addition.member.baseConfigurationIdentity) }
      : {}),
  };
  const target = nativeMemberHostedTeam(team, capture.member, initial, receipt.revision);
  const targetDefinition = structuredClone(target.definition);
  const originalReceipt = (value: typeof receipt) => {
    const { phase: _phase, ...nativeCreation } = value.nativeCreation;
    return { ...value, nativeCreation };
  };
  let lost = false;
  const assertStable = () => {
    if (lost) return held();
    try {
      options.assertCurrent();
      const current = readNativeRuntimeCaptureOriginal(profile, team, addition.commandId);
      if (
        team.owner !== owner ||
        target.owner !== owner ||
        !isDeepStrictEqual(target.definition, targetDefinition) ||
        !isDeepStrictEqual(team.definition.scope, scope) ||
        !isDeepStrictEqual(team.capture, sourceCapture) ||
        !current ||
        !isDeepStrictEqual(current.addition, addition) ||
        !isDeepStrictEqual(originalReceipt(current.receipt), originalReceipt(receipt))
      )
        return held();
    } catch (error) {
      lost = true;
      throw error;
    }
  };
  const observe = ((part: 'configuration' | 'custody') => {
    assertStable();
    const row = readNativeRuntimeCaptureOriginal(profile, team, addition.commandId) ?? held();
    const observed = owner.withLaunchAuthority(profile.principalId, 'read', (_revision, original) =>
      new FileTeamRuntimeBindings(original).profileOriginal(initial.delivery)
    );
    if (
      !observed.pairs ||
      !row.current?.configRevision ||
      row.current.runtimeGeneration === undefined
    )
      return held();
    const descriptors = [
      capture.templateIdentity?.fingerprintKdf,
      capture.recipeIdentity?.fingerprintKdf,
      observed.pairs.baseConfigurationIdentity?.fingerprintKdf,
      observed.pairs.configurationIdentity?.fingerprintKdf,
    ].filter((value): value is SecretFingerprintKdf => value !== undefined);
    const descriptor = descriptors[0];
    if (descriptors.some((value) => !isDeepStrictEqual(value, descriptor))) return held();
    let originalHeader: CapturedHostFingerprintIdentity | undefined;
    const readOriginal = () => {
      assertStable();
      return owner.withLaunchAuthority(profile.principalId, 'read', (_revision, original) =>
        new FileTeamRuntimeBindings(original).profileOriginal(initial.delivery)
      );
    };
    const providerId = receipt.nativeCreation.input.member.providerId;
    const provider: RuntimeMemberObservation['profile']['provider'] =
      providerId === 'anthropic' ? 'claude' : providerId;
    let nativeGeneration: 'v2' | undefined;
    let raw: ReturnType<typeof runtimeRecipeRawSelection> | undefined;
    let configuration: RuntimeMemberObservation['configuration'];
    if (part === 'configuration')
      try {
        raw = runtimeRecipeRawSelection(
          profile.runtime,
          scope.teamId,
          capture.member.memberId,
          providerId,
          true
        );
        if (raw.recipe.provider === 'opencode') nativeGeneration = raw.recipe.nativeGeneration;
        const base = compileRuntimeMemberProfile(
          raw.recipe,
          capture,
          capture.member,
          capture.leadProvider,
          capture.launchId
        );
        configuration = selectedLaunchConfiguration(
          observed.selection?.configuration === undefined
            ? base
            : applyLaunchConfiguration(base, observed.selection.configuration)
        );
      } catch {
        /* Missing material withholds UI configuration without erasing structural cleanup metadata. */
      }
    const delivery = structuredClone({
      ...initial.delivery,
      ...(observed.selection?.binding ?? {}),
    });
    const metadata = {
      teamId: scope.teamId,
      memberId: capture.member.memberId,
      principalId: initial.principalId,
      sessionId: effectId('session', capture.launchId, capture.member.memberId),
      generation: observed.selection?.generation ?? row.current.runtimeGeneration,
      configRevision: row.current.configRevision,
      provider,
      cwd: capture.savedSettings.cwd,
      ...(nativeGeneration ? { nativeGeneration } : {}),
    };
    const config: RuntimeMemberObservation['config'] = {
      tenantId: profile.owner.ownerId,
      projectId: scope.projectId,
      sessionId: metadata.sessionId,
      generation: metadata.generation,
      configRevision: metadata.configRevision,
      requiredCapabilities: provider === 'claude' ? ['session.conversation'] : ['text', 'tools'],
    };
    const observation: RuntimeMemberObservation = {
      profile: structuredClone(metadata),
      profilePairs: structuredClone(observed.pairs),
      ...(configuration ? { configuration: structuredClone(configuration) } : {}),
      team: target,
      delivery: structuredClone(delivery),
      binding: normalizeBinding(delivery),
      config: structuredClone(config),
      ...(observed.selection ? { selection: structuredClone(observed.selection) } : {}),
      assertOriginal() {
        if (
          !isDeepStrictEqual(readOriginal(), observed) ||
          !isDeepStrictEqual(observation.profile, metadata) ||
          observation.team !== target ||
          !isDeepStrictEqual(observation.profilePairs, observed.pairs) ||
          !isDeepStrictEqual(observation.delivery, delivery) ||
          !isDeepStrictEqual(observation.config, config) ||
          !isDeepStrictEqual(observation.binding, normalizeBinding(delivery)) ||
          !isDeepStrictEqual(observation.configuration, configuration) ||
          !isDeepStrictEqual(observation.selection, observed.selection)
        )
          return held();
      },
      assertProfileIdentity() {
        observation.assertOriginal();
        validateCapturedRuntimeMcpRecipe(
          store,
          capture.commandId,
          capture.mcpRecipeReference,
          capture.savedSettings.cwd
        );
        if (
          configuration &&
          !isDeepStrictEqual(
            runtimeRecipeRawSelection(
              profile.runtime,
              scope.teamId,
              capture.member.memberId,
              providerId,
              true
            ),
            raw
          )
        )
          return held();
        if (descriptor) {
          originalHeader ??= options.captureFingerprintIdentity(descriptor);
          originalHeader.assertCurrent();
        }
      },
    };
    attachRuntimeSourceOriginal(observation, () => {
      assertStable();
      const reference = undefined;
      if (!reference && raw?.recipe.runtimeTransport) return held();
      return { reference, projectPath: capture.savedSettings.cwd };
    });
    observation.assertOriginal();
    // Custody closes structurally; an unprojected configuration never becomes an observation.
    if (part === 'custody')
      return { binding: observation.binding, assertOriginal: () => observation.assertOriginal() };
    return {
      observation,
      prepare: (guard: () => void) => {
        observation.assertProfileIdentity();
        return prepareNativeRuntimeEntry({
          options,
          capture,
          addition,
          receipt,
          observation,
          assertStable,
          readOriginal,
          descriptor,
          originalHeader,
          providerId,
          assertPreparationCurrent: guard,
        });
      },
    };
  }) as {
    (part: 'custody'): RuntimeMemberOriginal;
    (part: 'configuration'): Pick<RuntimeMemberPreparation, 'observation' | 'prepare'>;
  };
  return {
    get observation() {
      return observe('configuration').observation;
    },
    captureOriginal: () => observe('custody'),
    prepare: (guard) => observe('configuration').prepare(guard),
  };
}

async function prepareNativeRuntimeEntry(input: {
  options: NativeRuntimeObservationOptions;
  capture: ReturnType<typeof nativeMemberRuntimeCaptureSchema.parse>;
  addition: ReturnType<typeof retainedNativeAdditions>[number]['addition'];
  receipt: ReturnType<typeof retainedNativeAdditions>[number]['receipt'];
  observation: RuntimeMemberObservation;
  assertStable(): void;
  readOriginal(): MemberProfileOriginal;
  descriptor: Readonly<SecretFingerprintKdf> | undefined;
  originalHeader: CapturedHostFingerprintIdentity | undefined;
  providerId: 'anthropic' | 'codex' | 'opencode';
  assertPreparationCurrent(): void;
}) {
  const {
    options,
    capture,
    addition,
    receipt,
    observation,
    readOriginal,
    originalHeader,
    descriptor,
    providerId,
  } = input;
  const { profile, team } = options,
    teamId = team.definition.binding.teamId;
  const store = new TeamOwnerStore(profile.owner.storageRoot, team.definition.binding.teamName, {
    createNamespace: false,
  });
  const raw = runtimeRecipeRawSelection(
    profile.runtime,
    teamId,
    capture.member.memberId,
    providerId,
    true
  );
  const stable = () => {
    input.assertStable();
    if (
      !isDeepStrictEqual(
        runtimeRecipeRawSelection(
          profile.runtime,
          teamId,
          capture.member.memberId,
          providerId,
          true
        ),
        raw
      )
    )
      return held();
  };
  const preparing = () => {
    input.assertPreparationCurrent();
    observation.assertProfileIdentity();
    stable();
  };
  preparing();
  const identity = originalHeader || options.captureFingerprintIdentity();
  const templates = raw.usesTemplate
    ? capture.templateIdentity
      ? options.prepareTemplates
        ? await options.prepareTemplates([raw.recipe.provider], preparing, descriptor)
        : options.captureTemplates?.()
      : RetainedRuntimeRecipeOriginal.capture({
          teamId,
          memberIds: [capture.member.memberId],
          original: capture,
          readOriginal: () =>
            readNativeRuntimeCaptureOriginal(profile, team, addition.commandId)?.addition.capture,
          assertCurrent: stable,
        })
    : undefined;
  preparing();
  const base = nativeMemberBaseRecipe(profile, teamId, capture, true, templates);
  const baseIdentity = await PreparedRuntimeProfileIdentity.prepare({
    profile: base,
    identity,
    assertCurrent: stable,
    assertPreparationCurrent: preparing,
  });
  preparing();
  const selected = loadCapturedRuntimeMcpRecipe(
    store,
    capture.commandId,
    base,
    capture.mcpRecipeReference,
    true,
    baseIdentity
  );
  const recipeCurrent = () => {
    stable();
    if (
      !isDeepStrictEqual(
        loadCapturedRuntimeMcpRecipe(
          store,
          capture.commandId,
          base,
          capture.mcpRecipeReference,
          true,
          baseIdentity
        ),
        selected
      )
    )
      return held();
  };
  const recipeIdentity = await PreparedRuntimeProfileIdentity.prepareDerived({
    profile: selected,
    previous: baseIdentity,
    assertCurrent: recipeCurrent,
    assertPreparationCurrent: preparing,
  });
  preparing();
  const compiled = compileNativeMemberProfile(team, capture, selected);
  const compiledIdentity = await PreparedRuntimeProfileIdentity.prepareDerived({
    profile: compiled,
    previous: recipeIdentity,
    assertCurrent: recipeCurrent,
    assertPreparationCurrent: preparing,
  });
  preparing();
  const checked = compileNativeMemberRuntimeCapture(
    profile,
    team,
    capture,
    true,
    templates,
    { base: baseIdentity, recipe: recipeIdentity, compiled: compiledIdentity },
    addition.member
  );
  if (
    receipt.nativeCreation.selection &&
    !isDeepStrictEqual(checked.selection, receipt.nativeCreation.selection)
  )
    return held();
  const entry = await qualifyMemberObservation({
    observation,
    baseProfile: checked.profile,
    identity,
    preparedBaseIdentity: compiledIdentity,
    assertStableOriginal: recipeCurrent,
    assertPreparationCurrent: preparing,
    readOriginal,
  });
  entry.readProcessOrigin = () => {
    compiledIdentity.assertCurrent();
    recipeCurrent();
    return undefined;
  };
  return entry;
}

/** Validate every original addition receipt before any current private recipe is considered. */
export function validateRetainedNativeRuntimeEntries(
  profile: TeamHostProfile,
  team: HostedTeam
): void {
  retainedNativeAdditions(profile, team);
}

function retainedNativeAdditions(profile: TeamHostProfile, team: HostedTeam) {
  const launchId = team.launchId ?? team.definition.scope.runId;
  const store = new TeamOwnerStore(profile.owner.storageRoot, team.definition.binding.teamName, {
    createNamespace: false,
  });
  const name = `launches/${runtimeDigest(launchId)}.json`;
  let stat;
  try {
    stat = lstatSync(join(store.directory, name));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024 * 1024) return held();
  const record = store.read<TeamLaunchRecord>(name);
  if (
    !record ||
    record.definition.launchId !== launchId ||
    record.fingerprint !== runtimeDigest(record.definition)
  )
    return held();
  validateLaunchRecord(
    liveRosterValidationRecord(record),
    record.fingerprint,
    record.definition.members.length
  );
  validateNativeLaunchAdditions(record);
  if (!record.nativeAdditions?.length) return [];
  const receipts = team.owner.nativeRoster.nativeCreation().retained(profile.principalId);
  return record.nativeAdditions.map((addition) => {
    const receipt = receipts.find((row) => row.commandId === addition.commandId),
      selection = receipt?.nativeCreation.selection;
    if (
      !receipt ||
      receipt.revision !== addition.rosterRevision ||
      receipt.nativeCreation.inputAuthority !== addition.inputAuthority
    )
      throw new TeamLaunchError('hold', 'native-member-receipt');
    const capture = nativeMemberRuntimeCaptureSchema.parse(addition.capture);
    if (
      capture.launchId !== launchId ||
      capture.member.memberId !== addition.member.memberId ||
      capture.mcpRecipeReference.memberId !== capture.member.memberId ||
      !isDeepStrictEqual(capture.member, {
        memberId: receipt.nativeCreation.member.memberId,
        name: receipt.nativeCreation.member.name,
        role: 'member',
        settings: receipt.nativeCreation.member.settings,
      })
    )
      throw new TeamLaunchError('hold', 'native-member-binding');
    return {
      addition,
      receipt,
      selection,
      current:
        liveRosterSegment(record, addition.member.binding!)?.member ??
        record.definition.members.find((member) => member.memberId === addition.member.memberId),
    };
  });
}
