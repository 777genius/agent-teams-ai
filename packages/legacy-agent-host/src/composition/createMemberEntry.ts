import { isDeepStrictEqual } from 'node:util';
import { FileTeamRuntimeBindings } from '../adapters/team/FileTeamRuntimeBindings.js';
import { TeamOwnerStore } from '../adapters/team/TeamOwnerStore.js';
import { canonicalManagementValue, managementValuesEqual } from '../management/identity.js';
import { sameProfileDigestPair, validProfileDigestPairs } from '../management/commandIdentity.js';
import { RuntimeOwnerError } from '../runtime/contracts.js';
import { normalizeBinding, runtimeDigest } from '../runtime/identity.js';
import { TeamLaunchError } from '../team-launch/contracts.js';
import { applyLaunchConfiguration, selectedLaunchConfiguration } from './launchConfiguration.js';
import { PreparedRuntimeProfileIdentity } from './PreparedRuntimeRecipeTemplates.js';
import { runtimeMemberProfileSchema } from './runtimeProfile.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import type {
  HostedTeam,
  MemberEntry,
  MemberObservationProjection,
  MemberObservationOptions,
  RuntimeMemberOriginal,
  MemberProfileOriginal,
  MemberProfilePairs,
  RuntimeMemberObservation,
  RuntimeMemberProfileMetadata,
} from './MemberEntry.js';
import type { RuntimeMemberProfile } from './runtimeProfile.js';
import type { TeamRuntimeSelection } from '../team/ports.js';
import type { RuntimeBinding } from '../runtime/contracts.js';

const held = (): never => {
  throw new TeamLaunchError('hold', 'runtime-profile-original');
};
const hash = /^[a-f0-9]{64}$/u;

/** Captured profiles have already passed the schema; preserve canonical optional omissions. */
const sameCapturedProfile = (value: RuntimeMemberProfile, original: RuntimeMemberProfile) =>
  isDeepStrictEqual(value, original) || managementValuesEqual(value, original);

function check(guard: () => void): void {
  if (typeof guard !== 'function') held();
  const result: unknown = guard();
  if (result !== undefined) {
    void Promise.resolve(result).catch(() => {});
    held();
  }
}

function metadata(profile: RuntimeMemberProfile): RuntimeMemberProfileMetadata {
  return {
    teamId: profile.teamId,
    memberId: profile.memberId,
    principalId: profile.principalId,
    sessionId: profile.sessionId,
    generation: profile.generation,
    configRevision: profile.configRevision,
    provider: profile.provider,
    cwd: profile.cwd,
    ...(profile.provider === 'opencode' && profile.nativeGeneration
      ? { nativeGeneration: profile.nativeGeneration }
      : {}),
  };
}

function pairs(value: MemberProfilePairs): MemberProfilePairs {
  if (
    !value ||
    !validProfileDigestPairs(value) ||
    typeof value.configurationDigest !== 'string' ||
    typeof value.baseConfigurationDigest !== 'string' ||
    !hash.test(value.configurationDigest) ||
    !hash.test(value.baseConfigurationDigest)
  )
    held();
  return structuredClone({
    configurationDigest: value.configurationDigest,
    ...(Object.hasOwn(value, 'configurationIdentity')
      ? { configurationIdentity: value.configurationIdentity! }
      : {}),
    baseConfigurationDigest: value.baseConfigurationDigest,
    ...(Object.hasOwn(value, 'baseConfigurationIdentity')
      ? { baseConfigurationIdentity: value.baseConfigurationIdentity! }
      : {}),
  });
}

function original(read: () => MemberProfileOriginal): MemberProfileOriginal {
  const value = read();
  if (
    !value ||
    typeof value !== 'object' ||
    !Object.hasOwn(value, 'selection') ||
    !Object.hasOwn(value, 'pairs')
  )
    held();
  const selected = value.selection;
  if (
    selected !== undefined &&
    (!selected ||
      typeof selected !== 'object' ||
      !Number.isSafeInteger(selected.generation) ||
      selected.generation < 0)
  )
    held();
  const result = {
    selection: selected === undefined ? undefined : structuredClone(selected),
    pairs: value.pairs === undefined ? undefined : pairs(value.pairs),
  };
  if (selected && (!result.pairs || !managementValuesEqual(pairs(selected), result.pairs))) held();
  return result;
}

/** These two owner-controlled flags may advance during an already admitted action. */
function preparationOriginal(value: MemberProfileOriginal): MemberProfileOriginal {
  if (!value.selection) return value;
  const selection = structuredClone(value.selection);
  delete selection.workAllowed;
  delete selection.skipped;
  return { selection, pairs: value.pairs };
}

function effectiveProfile(base: RuntimeMemberProfile, selection: TeamRuntimeSelection | undefined) {
  const profile =
    selection?.configuration === undefined
      ? structuredClone(base)
      : applyLaunchConfiguration(base, selection.configuration);
  if (selection) profile.generation = selection.generation;
  return runtimeMemberProfileSchema.parse(profile);
}

/** Scope loss short-circuits the same single original read in both metadata views. */
export function sameMetadataOriginal(
  scope: HostedTeam['definition']['scope'], originalScope: HostedTeam['definition']['scope'],
  original: MemberProfileOriginal, readOriginal: () => MemberProfileOriginal
): boolean {
  if (!managementValuesEqual(scope, originalScope)) return false;
  const current = readOriginal();
  return isDeepStrictEqual(current, original) || managementValuesEqual(current, original);
}

/** One captured metadata pass. The caller performs the final close after all member callbacks. */
export function captureMetadataOriginal(options: {
  team: HostedTeam;
  observedOriginal: MemberProfileOriginal;
  readOriginal(): MemberProfileOriginal;
  assertOriginal(): void;
}, binding: RuntimeBinding): RuntimeMemberOriginal {
  options.assertOriginal();
  const original = options.observedOriginal,
    team = options.team,
    scope = structuredClone(team.definition.scope);
  let lost = false;
  const close = () => {
    if (lost) throw new RuntimeOwnerError('hold');
    try {
      options.assertOriginal();
      if (!sameMetadataOriginal(team.definition.scope, scope, original, () => options.readOriginal()))
        throw new RuntimeOwnerError('hold');
    } catch (error) {
      lost = true;
      throw error;
    }
  };
  close();
  return Object.freeze({ binding: Object.freeze({ ...binding }), assertOriginal: close });
}

/** Read actual selection metadata without preparing material, mutating the Team or granting work. */
export function createMemberObservation(options: MemberObservationOptions): RuntimeMemberObservation {
  return memberObservation(options, true);
}
/** Only the canonical initial inventory requests a private binding and closing witness. */
export function captureMemberOriginal(options: MemberObservationOptions): RuntimeMemberOriginal {
  return memberObservation(options, false);
}
function memberObservation(options: MemberObservationOptions, project: true): RuntimeMemberObservation;
function memberObservation(options: MemberObservationOptions, project: false): RuntimeMemberOriginal;
function memberObservation(options: MemberObservationOptions, project: boolean): RuntimeMemberOriginal {
  check(options.assertOriginal);
  const base = runtimeMemberProfileSchema.parse(options.baseProfile),
    team = options.team;
  const selected = team.definition.members.find((member) => member.memberId === base.memberId);
  const grant = team.definition.grants.find((row) => row.principalId === base.principalId);
  if (
    !selected?.delivery ||
    grant?.memberName !== selected.name ||
    team.definition.binding.teamId !== base.teamId
  )
    throw new RuntimeOwnerError('invalid');
  const observedOriginal = options.observedOriginal,
    capturedOriginal = original(
      observedOriginal === undefined ? options.readOriginal : () => observedOriginal
    ),
    selection = capturedOriginal.selection;
  const profile = effectiveProfile(base, selection);
  const delivery = structuredClone(
    selection ? { ...selected.delivery, ...selection.binding } : selected.delivery
  );
  const binding = normalizeBinding(delivery);
  if (binding.teamId !== base.teamId || binding.memberId !== base.memberId) held();
  const scope = structuredClone(team.definition.scope),
    member = structuredClone(selected),
    originalGrant = structuredClone(grant),
    capturedSelection = structuredClone(selection);
  const config: MemberEntry['config'] = {
    tenantId: options.ownerId,
    projectId: scope.projectId,
    sessionId: profile.sessionId,
    generation: profile.generation,
    configRevision: profile.configRevision,
    requiredCapabilities:
      profile.provider === 'claude' ? ['session.conversation'] : ['text', 'tools'],
  };
  // Only private detached constants are serialized once. Every current value is still read anew.
  const expected = Object.freeze({
    scope: canonicalManagementValue(scope),
    member: canonicalManagementValue(member),
    grant: canonicalManagementValue(originalGrant),
    original: canonicalManagementValue(capturedOriginal),
    ...(project ? {
      pairs: canonicalManagementValue({ pairs: capturedOriginal.pairs }),
      profile: canonicalManagementValue(metadata(profile)),
      configuration: canonicalManagementValue(selectedLaunchConfiguration(profile)),
      binding: canonicalManagementValue(binding),
      config: canonicalManagementValue(config),
      delivery: canonicalManagementValue(delivery),
      selection: canonicalManagementValue({ selection: capturedSelection }),
    } : {}),
  });
  let lost = false, observation: RuntimeMemberObservation | undefined;
  const assertOriginal = () => {
    if (lost) held();
    try {
      check(options.assertOriginal);
      if (
        options.team !== team ||
        (observation !== undefined && observation.team !== team) ||
        !sameCapturedProfile(options.baseProfile, base) ||
        canonicalManagementValue(team.definition.scope) !== expected.scope ||
        canonicalManagementValue(
          team.definition.members.find((row) => row.memberId === base.memberId)
        ) !== expected.member ||
        canonicalManagementValue(
          team.definition.grants.find((row) => row.principalId === base.principalId)
        ) !== expected.grant ||
        canonicalManagementValue(original(options.readOriginal)) !== expected.original ||
        (observation !== undefined && (
          canonicalManagementValue({ pairs: observation.profilePairs }) !== expected.pairs ||
          canonicalManagementValue(observation.profile) !== expected.profile ||
          canonicalManagementValue(observation.configuration) !== expected.configuration ||
          canonicalManagementValue(observation.binding) !== expected.binding ||
          canonicalManagementValue(observation.config) !== expected.config ||
          canonicalManagementValue(observation.delivery) !== expected.delivery ||
          canonicalManagementValue({ selection: observation.selection }) !== expected.selection))
      )
        held();
    } catch (error) {
      lost = true;
      throw error;
    }
  };
  if (!project) {
    const witness = Object.freeze({ binding: Object.freeze(binding), assertOriginal });
    assertOriginal();
    return witness;
  }
  const projected: RuntimeMemberObservation = {
    profile: metadata(profile),
    profilePairs: structuredClone(capturedOriginal.pairs),
    configuration: selectedLaunchConfiguration(profile),
    team,
    delivery: structuredClone(delivery),
    binding: structuredClone(binding),
    config: structuredClone(config),
    ...(selection ? { selection: structuredClone(selection) } : {}),
    assertOriginal,
    assertProfileIdentity() {
      projected.assertOriginal();
      for (const identity of [
        capturedOriginal.pairs?.baseConfigurationIdentity,
        capturedOriginal.pairs?.configurationIdentity,
      ]) {
        if (identity === undefined) continue;
        if (!options.captureFingerprintIdentity) held();
        const header = options.captureFingerprintIdentity!(identity.fingerprintKdf);
        header.assertCurrent();
        if (
          header.value.ownerId !== options.ownerId ||
          !managementValuesEqual(header.value.fingerprintKdf, identity.fingerprintKdf)
        )
          held();
        projected.assertOriginal();
        header.assertCurrent();
      }
    },
  };
  observation = projected;
  projected.assertOriginal();
  return projected;
}

/** Historical spelling retained for metadata callers. Qualification is explicitly asynchronous. */
export function createMemberEntry(
  options: MemberObservationProjection & { root: string }
): RuntimeMemberObservation {
  const selected = options.team.definition.members.find(
    (member) => member.memberId === options.baseProfile.memberId
  );
  if (!selected?.delivery) throw new RuntimeOwnerError('invalid');
  const initial = structuredClone(selected.delivery);
  const store = new TeamOwnerStore(options.root, options.team.definition.binding.teamName, {
    createNamespace: false,
  });
  const bindings = new FileTeamRuntimeBindings(store);
  return createMemberObservation({
    ...options,
    readOriginal: () => store.fenced(() => bindings.profileOriginal(initial)),
  });
}

/** Expected metadata only; it never enters the qualified runtime registry. */
export function createPreparedMemberEntry(
  options: MemberObservationProjection & {
    readOriginal(): MemberProfileOriginal;
  }
): RuntimeMemberObservation {
  return createMemberObservation(options);
}

function protectedPairs(
  entry: Pick<MemberEntry, 'baseProfile' | 'profile' | 'baseProfileIdentity' | 'profileIdentity'>
): MemberProfilePairs {
  if (
    !PreparedRuntimeProfileIdentity.is(entry.baseProfileIdentity) ||
    !PreparedRuntimeProfileIdentity.is(entry.profileIdentity)
  )
    held();
  return {
    baseConfigurationDigest: entry.baseProfileIdentity.digest(entry.baseProfile),
    baseConfigurationIdentity: structuredClone(entry.baseProfileIdentity.identity),
    configurationDigest: entry.profileIdentity.digest(entry.profile),
    configurationIdentity: structuredClone(entry.profileIdentity.identity),
  };
}

function assertMatches(
  entry: Pick<MemberEntry, 'baseProfile' | 'profile' | 'baseProfileIdentity' | 'profileIdentity'>,
  selected: MemberProfilePairs
): void {
  const fresh = protectedPairs(entry),
    stored = pairs(selected);
  if (
    !sameProfileDigestPair(
      stored.baseConfigurationDigest,
      stored.baseConfigurationIdentity,
      stored.baseConfigurationIdentity === undefined
        ? runtimeDigest(entry.baseProfile)
        : fresh.baseConfigurationDigest,
      stored.baseConfigurationIdentity === undefined ? undefined : fresh.baseConfigurationIdentity
    ) ||
    !sameProfileDigestPair(
      stored.configurationDigest,
      stored.configurationIdentity,
      stored.configurationIdentity === undefined
        ? runtimeDigest(entry.profile)
        : fresh.configurationDigest,
      stored.configurationIdentity === undefined ? undefined : fresh.configurationIdentity
    )
  )
    held();
}

/** Metadata reader only. readMemberProfilePairs brackets it with the actual material proofs. */
function retainPairs(
  entry: MemberEntry,
  expected: MemberProfilePairs,
  readOriginal: () => MemberProfileOriginal,
  initiallyPresent: boolean
): () => MemberProfilePairs {
  const base = structuredClone(entry.baseProfile),
    profile = structuredClone(entry.profile),
    binding = structuredClone(entry.binding),
    config = structuredClone(entry.config),
    baseProfileIdentity = entry.baseProfileIdentity,
    profileIdentity = entry.profileIdentity,
    captured = pairs(expected);
  let present = initiallyPresent,
    lost = false;
  return () => {
    if (lost) held();
    try {
      if (
        entry.baseProfileIdentity !== baseProfileIdentity ||
        entry.profileIdentity !== profileIdentity ||
        !sameCapturedProfile(entry.baseProfile, base) ||
        !sameCapturedProfile(entry.profile, profile) ||
        !managementValuesEqual(entry.binding, binding) ||
        !managementValuesEqual(entry.config, config)
      )
        held();
      const current = original(readOriginal);
      if (!current.pairs) {
        if (present) held();
      } else {
        if (!managementValuesEqual(current.pairs, captured)) held();
        if (
          current.selection &&
          (!managementValuesEqual(normalizeBinding(current.selection.binding), binding) ||
            !sameCapturedProfile(effectiveProfile(base, current.selection), profile))
        )
          held();
        present = true;
      }
      return pairs(captured);
    } catch (error) {
      lost = true;
      throw error;
    }
  };
}

/** Every runnable comparison requires real proofs as well as its actual original digest pair. */
export function readMemberProfilePairs(entry: MemberEntry): MemberProfilePairs {
  protectedPairs(entry);
  if (typeof entry.readProfilePairs !== 'function') held();
  const selected = pairs(entry.readProfilePairs());
  assertMatches(entry, selected);
  return selected;
}

/** The callback belongs to the qualified entry's actual owner, never to a parsed selection DTO. */
export function readMemberProfileOriginal(entry: MemberEntry): MemberProfileOriginal {
  if (
    !PreparedRuntimeProfileIdentity.is(entry.baseProfileIdentity) ||
    !PreparedRuntimeProfileIdentity.is(entry.profileIdentity)
  )
    held();
  entry.baseProfileIdentity.assertCurrent();
  entry.profileIdentity.assertCurrent();
  return original(entry.readProfileOriginal);
}

/** Complete selected preparation. The caller retains this whole promise in its existing opening owner. */
export async function qualifyMemberObservation(options: {
  observation: RuntimeMemberObservation;
  baseProfile: RuntimeMemberProfile;
  identity: CapturedHostFingerprintIdentity;
  preparedBaseIdentity?: PreparedRuntimeProfileIdentity;
  assertStableOriginal(): void;
  assertPreparationCurrent(): void;
  readOriginal(): MemberProfileOriginal;
}): Promise<MemberEntry> {
  const observation = options.observation,
    baseProfile = runtimeMemberProfileSchema.parse(options.baseProfile);
  const captured = original(options.readOriginal);
  const profile = effectiveProfile(baseProfile, captured.selection);
  const preparing = () => {
    check(options.assertPreparationCurrent);
    check(observation.assertOriginal);
    if (
      !managementValuesEqual(original(options.readOriginal), captured) ||
      !managementValuesEqual(
        { selection: observation.selection },
        { selection: captured.selection }
      ) ||
      !managementValuesEqual({ pairs: observation.profilePairs }, { pairs: captured.pairs }) ||
      !managementValuesEqual(observation.profile, metadata(profile))
    )
      held();
  };
  const stable = () => {
    check(options.assertStableOriginal);
    if (!sameCapturedProfile(options.baseProfile, baseProfile)) held();
  };
  preparing();
  if (options.identity.value.ownerId !== observation.config.tenantId) held();
  options.identity.assertCurrent();
  const descriptor = { version: 1, fingerprintKdf: options.identity.value.fingerprintKdf };
  for (const identity of [
    captured.pairs?.baseConfigurationIdentity,
    captured.pairs?.configurationIdentity,
  ])
    if (identity !== undefined && !managementValuesEqual(identity, descriptor)) held();
  const supplied = options.preparedBaseIdentity;
  if (supplied !== undefined) {
    if (!PreparedRuntimeProfileIdentity.is(supplied)) held();
    supplied.assertHeader(options.identity);
    supplied.digest(baseProfile);
  }
  const baseProfileIdentity =
    supplied === undefined
      ? await PreparedRuntimeProfileIdentity.prepare({
          profile: baseProfile,
          identity: options.identity,
          assertCurrent: stable,
          assertPreparationCurrent: preparing,
        })
      : await PreparedRuntimeProfileIdentity.prepareDerived({
          profile: baseProfile,
          previous: supplied,
          assertCurrent: stable,
          assertPreparationCurrent: preparing,
        });
  preparing();
  const profileIdentity = await PreparedRuntimeProfileIdentity.prepareDerived({
    profile,
    previous: baseProfileIdentity,
    assertCurrent: () => baseProfileIdentity.assertCurrent(),
    assertPreparationCurrent: preparing,
  });
  preparing();
  const readActual = options.readOriginal;
  let originalSeen = captured.pairs !== undefined,
    originalLost = false;
  const readProfileOriginal = () => {
    if (originalLost) held();
    try {
      baseProfileIdentity.assertCurrent();
      const value = original(readActual);
      if (value.pairs === undefined && originalSeen) held();
      if (value.pairs !== undefined) originalSeen = true;
      return value;
    } catch (error) {
      originalLost = true;
      throw error;
    }
  };
  const entry: MemberEntry = {
    profile,
    baseProfile,
    baseProfileIdentity,
    profileIdentity,
    team: observation.team,
    delivery: structuredClone(observation.delivery),
    binding: structuredClone(observation.binding),
    config: structuredClone(observation.config),
    ...(captured.selection ? { selection: structuredClone(captured.selection) } : {}),
    readProfilePairs: held,
    readProfileOriginal,
  };
  const selected = captured.pairs ?? protectedPairs(entry);
  assertMatches(entry, selected);
  entry.readProfilePairs = retainPairs(
    entry,
    selected,
    readProfileOriginal,
    captured.pairs !== undefined
  );
  readMemberProfilePairs(entry);
  preparing();
  return entry;
}

export interface PreparedMemberProfileChange {
  readonly entry: MemberEntry;
  readonly baseProfile: RuntimeMemberProfile;
  readonly profile: RuntimeMemberProfile;
  readonly binding: RuntimeBinding;
  readonly config: MemberEntry['config'];
  readonly baseProfileIdentity: PreparedRuntimeProfileIdentity;
  readonly profileIdentity: PreparedRuntimeProfileIdentity;
  readonly pairs: MemberProfilePairs;
  assertCurrent(): void;
}

/** A new effective choice retains the actual old base pair, including historical marker absence. */
export async function prepareMemberProfile(options: {
  entry: MemberEntry;
  profile: RuntimeMemberProfile;
  binding?: RuntimeBinding;
  assertPreparationCurrent(): void;
  readOriginal(): MemberProfileOriginal;
  /** Existing action/restore owner only; a present reader must return the actual complete pair. */
  readRetainedTarget?(): MemberProfilePairs;
}): Promise<PreparedMemberProfileChange> {
  const entry = options.entry,
    baseProfile = structuredClone(entry.baseProfile),
    profile = runtimeMemberProfileSchema.parse(options.profile),
    before = structuredClone(entry.profile),
    binding = structuredClone(entry.binding),
    config = structuredClone(entry.config),
    selection = structuredClone(entry.selection),
    captured = original(options.readOriginal),
    previousPairs = readMemberProfilePairs(entry),
    baseProfileIdentity = entry.baseProfileIdentity,
    previous = entry.profileIdentity;
  const readRetainedTarget = options.readRetainedTarget;
  const retainedTarget = readRetainedTarget === undefined ? undefined : pairs(readRetainedTarget());
  if (
    retainedTarget &&
    !sameProfileDigestPair(
      retainedTarget.baseConfigurationDigest,
      retainedTarget.baseConfigurationIdentity,
      previousPairs.baseConfigurationDigest,
      previousPairs.baseConfigurationIdentity
    )
  )
    held();
  const targetBinding = normalizeBinding(options.binding ?? binding);
  if (
    targetBinding.teamId !== profile.teamId ||
    targetBinding.memberId !== profile.memberId ||
    targetBinding.backendId !== binding.backendId ||
    targetBinding.teamId !== binding.teamId ||
    targetBinding.memberId !== binding.memberId ||
    targetBinding.runId !== binding.runId ||
    profile.principalId !== before.principalId ||
    profile.provider !== before.provider
  )
    held();
  const targetConfig = {
    ...structuredClone(config),
    sessionId: profile.sessionId,
    generation: profile.generation,
    configRevision: profile.configRevision,
  };
  const expectedBinding = structuredClone(targetBinding),
    expectedConfig = structuredClone(targetConfig);
  if (captured.pairs && !managementValuesEqual(captured.pairs, previousPairs)) held();
  const current = () => {
    check(options.assertPreparationCurrent);
    if (
      options.entry !== entry ||
      entry.baseProfileIdentity !== baseProfileIdentity ||
      entry.profileIdentity !== previous ||
      !managementValuesEqual(entry.baseProfile, baseProfile) ||
      !managementValuesEqual(entry.profile, before) ||
      !managementValuesEqual(entry.binding, binding) ||
      !managementValuesEqual(entry.config, config) ||
      !managementValuesEqual(
        preparationOriginal({ selection: entry.selection, pairs: undefined }),
        preparationOriginal({ selection, pairs: undefined })
      ) ||
      !managementValuesEqual(options.profile, profile) ||
      !managementValuesEqual(targetBinding, expectedBinding) ||
      !managementValuesEqual(targetConfig, expectedConfig) ||
      (options.binding !== undefined &&
        !managementValuesEqual(normalizeBinding(options.binding), expectedBinding)) ||
      options.readRetainedTarget !== readRetainedTarget ||
      (readRetainedTarget !== undefined &&
        !managementValuesEqual(pairs(readRetainedTarget()), retainedTarget)) ||
      !managementValuesEqual(
        preparationOriginal(original(options.readOriginal)),
        preparationOriginal(captured)
      ) ||
      !managementValuesEqual(readMemberProfilePairs(entry), previousPairs)
    )
      held();
  };
  current();
  const profileIdentity = await PreparedRuntimeProfileIdentity.prepareDerived({
    profile,
    previous,
    assertCurrent: () => baseProfileIdentity.assertCurrent(),
    assertPreparationCurrent: current,
  });
  current();
  const selected: MemberProfilePairs = retainedTarget ?? {
    baseConfigurationDigest: previousPairs.baseConfigurationDigest,
    ...(Object.hasOwn(previousPairs, 'baseConfigurationIdentity')
      ? { baseConfigurationIdentity: structuredClone(previousPairs.baseConfigurationIdentity!) }
      : {}),
    configurationDigest: profileIdentity.digest(profile),
    configurationIdentity: structuredClone(profileIdentity.identity),
  };
  assertMatches({ baseProfile, profile, baseProfileIdentity, profileIdentity }, selected);
  return {
    entry,
    baseProfile,
    profile,
    binding: targetBinding,
    config: targetConfig,
    baseProfileIdentity,
    profileIdentity,
    pairs: selected,
    assertCurrent: current,
  };
}

/** The existing owner supplies its actual synchronous publication and same-entry adoption. */
export function adoptMemberProfiles<T>(options: {
  changes: readonly PreparedMemberProfileChange[];
  assertCurrent(): void;
  publish(adopt: (created: boolean) => void): T;
  readOriginal(entry: MemberEntry): MemberProfileOriginal;
  adopt(change: PreparedMemberProfileChange, selection: TeamRuntimeSelection | undefined): void;
}): T {
  check(options.assertCurrent);
  if (new Set(options.changes.map((change) => change.entry)).size !== options.changes.length)
    held();
  for (const change of options.changes) {
    check(change.assertCurrent);
    readMemberProfilePairs(change.entry);
    assertMatches(change, change.pairs);
  }
  check(options.assertCurrent);
  let adopted = false;
  const result = options.publish((created) => {
    if (adopted || typeof created !== 'boolean') held();
    adopted = true;
    check(options.assertCurrent);
    const originals = options.changes.map((change) => {
      const selected = original(() => options.readOriginal(change.entry));
      const selectedPairs = selected.pairs;
      if (selectedPairs === undefined) return held();
      if (
        !managementValuesEqual(selectedPairs, pairs(change.pairs)) ||
        (selected.selection &&
          (!managementValuesEqual(normalizeBinding(selected.selection.binding), change.binding) ||
            !managementValuesEqual(
              effectiveProfile(change.baseProfile, selected.selection),
              change.profile
            )))
      )
        held();
      if (!managementValuesEqual(readMemberProfileOriginal(change.entry), selected)) held();
      assertMatches(change, selectedPairs);
      return selected;
    });
    if (!created) {
      for (const change of options.changes)
        if (
          !managementValuesEqual(change.entry.profile, change.profile) ||
          !managementValuesEqual(change.entry.binding, change.binding) ||
          !managementValuesEqual(change.entry.config, change.config) ||
          !managementValuesEqual(readMemberProfilePairs(change.entry), change.pairs)
        )
          held();
      return;
    }
    for (const [index, change] of options.changes.entries()) {
      const selected = originals[index]!;
      check(() => options.adopt(change, selected.selection));
      const entry = change.entry;
      if (
        !managementValuesEqual(entry.profile, change.profile) ||
        !managementValuesEqual(entry.baseProfile, change.baseProfile) ||
        !managementValuesEqual(entry.binding, change.binding) ||
        !managementValuesEqual(entry.config, change.config) ||
        !managementValuesEqual({ selection: entry.selection }, { selection: selected.selection })
      )
        held();
      entry.baseProfileIdentity = change.baseProfileIdentity;
      entry.profileIdentity = change.profileIdentity;
      entry.readProfilePairs = retainPairs(
        entry,
        change.pairs,
        () => readMemberProfileOriginal(entry),
        true
      );
      readMemberProfilePairs(entry);
    }
  });
  if (!adopted) held();
  return result;
}

/** Capture installation keeps cold observations outside the qualified runtime registry. */
export function installRuntimeCaptureEntries(
  options: {
    root: string;
    ownerId: string;
    observations: Map<string, RuntimeMemberObservation>;
    assertOriginal(): void;
    install(
      team: HostedTeam,
      observations: RuntimeMemberObservation[],
      active: boolean,
      prepare: boolean
    ): void;
  },
  team: HostedTeam,
  profiles: RuntimeMemberProfile[],
  mode: 'prepare' | 'retain' | 'activate'
): void {
  const observations = profiles.map((baseProfile) => {
    const next = createMemberEntry({
      root: options.root,
      ownerId: options.ownerId,
      team,
      baseProfile,
      assertOriginal: options.assertOriginal,
    });
    const key = runtimeDigest(normalizeBinding(next.binding)),
      prior = options.observations.get(key);
    if (prior) {
      prior.assertOriginal();
      if (
        !managementValuesEqual(prior.profile, next.profile) ||
        !managementValuesEqual({ capture: prior.team.capture }, { capture: next.team.capture })
      )
        throw new RuntimeOwnerError('conflict');
      return prior;
    }
    if (mode !== 'prepare') options.observations.set(key, next);
    return next;
  });
  options.install(team, observations, mode === 'activate', mode === 'prepare');
}
