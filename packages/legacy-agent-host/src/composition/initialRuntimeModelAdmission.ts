import { randomBytes } from 'node:crypto';
import { z } from 'zod';

import { managementDigest, managementValuesEqual } from '../management/identity.js';
import { sameProfileDigestPair, validProfileDigestPairs } from '../management/commandIdentity.js';
import {
  secretFingerprintKdfSchema,
  secretFingerprintsEqual,
} from '../management/secretFingerprint.js';
import { RuntimeOwnerError } from '../runtime/contracts.js';
import { normalizeBinding, runtimeDigest } from '../runtime/identity.js';
import { applyLaunchConfiguration, launchConfigurationSchema } from './launchConfiguration.js';
import { teamModelProbeMechanism } from './prepareTeamModelIdentity.js';
import { readMemberProfilePairs } from './createMemberEntry.js';
import {
  prepareInitialRuntimeProfileFingerprint,
  prepareInitialRuntimeRecipeFingerprint,
  prepareInitialRuntimeSource,
  capturedInitialRuntimeTeam,
  assertInitialParent,
  captureLegacyInitialRuntimeSource,
  initialRuntimeModelReadinessScope,
} from './prepareInitialRuntimeSource.js';

import type { ModelReadinessProbeScope } from '../management/commandRecords.js';
import { PreparedManagementTarget } from '../management/PreparedManagementTarget.js';
import type { TeamHostProfile } from './TeamHost.js';
import type { MemberEntry, MemberProfilePairs } from './MemberEntry.js';
import type { OpenCodeMemberProfile } from './runtimeProfile.js';
import type { LaunchReadinessConsumer } from '../team-launch/launchReadiness.js';

const id = z
  .string()
  .min(1)
  .max(256)
  .refine((value) => !/[\0\r\n]/u.test(value));
const hash = z.string().regex(/^[a-f0-9]{64}$/u);
const binding = z
  .object({ backendId: id, teamId: id, runId: id, memberId: id, generation: id })
  .strict();
const probe = z
  .object({ commandId: id, profileId: id, configRevision: id, context: hash })
  .strict();
const actionSchema = z.discriminatedUnion('method', [
  z
    .object({
      method: z.literal('runtime.open'),
      teamId: id,
      commandId: id,
      payload: z.object({ memberId: id, expectedGeneration: id.optional() }).strict(),
    })
    .strict(),
  z
    .object({
      method: z.literal('team.launch.start'),
      teamId: id,
      commandId: id,
      payload: z
        .object({
          configuration: z.lazy(() => launchConfigurationSchema).optional(),
          initialPrompt: z
            .string()
            .min(1)
            .max(100000)
            .refine((value) => Boolean(value.trim()) && !value.includes('\0'))
            .nullable()
            .optional(),
        })
        .strict(),
    })
    .strict(),
]);
const targetSchema = z
  .object({
    memberId: id,
    binding,
    recipeDigest: hash,
    sourceDigest: hash,
    accountDigest: hash,
    source: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('native-bootstrap') }).strict(),
      z.object({ kind: z.literal('native-local-readiness'), probe }).strict(),
    ]),
  })
  .strict();

const initialShape = {
  captureDigest: hash,
  ownerDigest: hash,
  principalId: id,
  teamDigest: hash,
  teamBindingDigest: hash,
  profileDigest: hash,
  action: actionSchema,
  targets: z.array(targetSchema).min(1).max(256),
};
/** Private hashed-profile input only. An inline descriptor does not change a retained V1 algorithm. */
export const initialRuntimeModelAdmissionSchema = z
  .discriminatedUnion('schemaVersion', [
    z
      .object({
        schemaVersion: z.literal(1),
        ...initialShape,
        sourceFingerprintKdf: secretFingerprintKdfSchema.optional(),
      })
      .strict(),
    z
      .object({
        schemaVersion: z.literal(2),
        ...initialShape,
        sourceFingerprintKdf: secretFingerprintKdfSchema,
      })
      .strict(),
  ])
  .refine((value) => {
    const { captureDigest, ...body } = value;
    return (
      managementDigest(body) === captureDigest &&
      new Set(value.targets.map((target) => target.memberId)).size === value.targets.length &&
      value.targets.every(
        (target) =>
          target.memberId === target.binding.memberId &&
          target.binding.teamId === value.action.teamId
      ) &&
      (value.action.method !== 'runtime.open' ||
        (value.targets.length === 1 &&
          value.targets[0]!.memberId === value.action.payload.memberId)) &&
      Buffer.byteLength(JSON.stringify(value)) <= 256 * 1024
    );
  });
export type InitialRuntimeModelAdmission = z.infer<typeof initialRuntimeModelAdmissionSchema>;
export type InitialRuntimeModelProbeLocator = z.infer<typeof probe> & { memberId: string };
export type InitialRuntimeModelAction = z.infer<typeof actionSchema>;
export interface InitialRuntimeMemberAdmission {
  readonly admissions: readonly InitialRuntimeModelAdmission[];
}

type InitialSource = { assertCurrent(): void };
interface InitialMemberRecord {
  readonly parent: TeamHostProfile;
  readonly entry: MemberEntry;
  readonly holder: InitialRuntimeMemberAdmission;
  readonly seed: OpenCodeMemberProfile;
  readonly sources: Map<string, InitialSource>;
  assertCurrent(): void;
}
// Both private keys name the SAME issuance. Removing/copying the entry's DTO cannot mint a replacement holder.
const preparedSources = new WeakMap<
  InitialRuntimeMemberAdmission | MemberEntry,
  InitialMemberRecord
>();

function held(): never {
  throw new RuntimeOwnerError('hold');
}
// Full runtime profiles can contain credentials; equality needs no fingerprint.
const equal = managementValuesEqual;
type ReadinessProfilePairs = Pick<LaunchReadinessConsumer, keyof MemberProfilePairs>;
export function sameInitialRuntimeProfilePairs(
  left: ReadinessProfilePairs,
  right: ReadinessProfilePairs
): boolean {
  return (
    validProfileDigestPairs(left) &&
    validProfileDigestPairs(right) &&
    sameProfileDigestPair(
      left.configurationDigest,
      left.configurationIdentity,
      right.configurationDigest,
      right.configurationIdentity
    ) &&
    sameProfileDigestPair(
      left.baseConfigurationDigest,
      left.baseConfigurationIdentity,
      right.baseConfigurationDigest,
      right.baseConfigurationIdentity
    )
  );
}
function immutable<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) immutable(child);
    Object.freeze(value);
  }
  return value;
}
/** Capture after the original recipe/management inputs are complete, before profile serialization/hash. */
export async function captureInitialRuntimeModelAdmission(
  profile: TeamHostProfile,
  input: InitialRuntimeModelAction & { prepared?: readonly InitialRuntimeModelProbeLocator[] },
  assertPreparationCurrent: () => void = () => {}
): Promise<InitialRuntimeModelAdmission> {
  const originalInput = structuredClone(input);
  const { prepared = [], ...rawAction } = originalInput,
    action = actionSchema.parse(rawAction);
  const team = capturedInitialRuntimeTeam(profile, action.teamId),
    original = structuredClone(profile);
  const members = profile.runtime?.members.filter(
    (member) =>
      member.teamId === action.teamId &&
      member.provider === 'opencode' &&
      (action.method === 'runtime.open'
        ? member.memberId === action.payload.memberId
        : team.members.some(
            (row) => row.memberId === member.memberId && row.launchPolicy !== 'skip'
          ))
  );
  if (
    !members?.length ||
    new Set(prepared.map((row) => row.memberId)).size !== prepared.length ||
    prepared.some((row) => !members.some((member) => member.memberId === row.memberId))
  )
    held();
  const current = () => managementValuesEqual(profile, original);
  const assertOriginal = () => {
    if (!current() || !managementValuesEqual(input, originalInput)) held();
  };
  const sourceFingerprintKdf = Object.freeze({
    version: 1 as const,
    salt: randomBytes(16).toString('hex'),
  });
  const targets: z.infer<typeof targetSchema>[] = [];
  const sources: { assertCurrent(): void }[] = [];
  assertPreparationCurrent();
  const aggregate = await prepareInitialRuntimeProfileFingerprint(
    profile,
    action.teamId,
    sourceFingerprintKdf,
    assertOriginal,
    assertPreparationCurrent
  );
  for (const member of members) {
    if (member.provider !== 'opencode') return held();
    const selected = team.members.find((row) => row.memberId === member.memberId),
      delivery = selected?.delivery;
    if (
      !delivery ||
      delivery.runId !== team.scope.runId ||
      delivery.teamId !== team.binding.teamId ||
      delivery.backendId !== team.binding.backendId ||
      !team.grants.some(
        (grant) =>
          grant.principalId === member.principalId &&
          grant.memberName === selected?.name &&
          !grant.revoked
      )
    )
      held();
    const recipeDigest = await prepareInitialRuntimeRecipeFingerprint(
      member,
      { ownerId: profile.owner.ownerId, profileId: profile.owner.profileId },
      sourceFingerprintKdf,
      assertOriginal,
      assertPreparationCurrent
    );
    const observed = await prepareInitialRuntimeSource(
      member,
      sourceFingerprintKdf,
      assertOriginal,
      assertPreparationCurrent
    );
    sources.push(observed);
    const selectedProbe = prepared.find((row) => row.memberId === member.memberId);
    if (
      selectedProbe &&
      !profile.management?.some(
        (row) =>
          row.profileId === selectedProbe.profileId &&
          row.configRevision === selectedProbe.configRevision
      )
    )
      held();
    targets.push({
      memberId: member.memberId,
      binding: normalizeBinding(delivery),
      recipeDigest,
      sourceDigest: observed.sourceDigest,
      accountDigest: observed.accountDigest,
      source: selectedProbe
        ? {
            kind: 'native-local-readiness' as const,
            probe: probe.parse(
              Object.fromEntries(
                Object.entries(selectedProbe).filter(([name]) => name !== 'memberId')
              )
            ),
          }
        : { kind: 'native-bootstrap' as const },
    });
    observed.assertCurrent();
    assertPreparationCurrent();
  }
  const body = {
    schemaVersion: 2 as const,
    sourceFingerprintKdf,
    ownerDigest: managementDigest(profile.owner),
    principalId: profile.principalId,
    teamDigest: managementDigest(team),
    teamBindingDigest: runtimeDigest({
      backendId: team.binding.backendId,
      teamId: team.binding.teamId,
      teamName: team.binding.teamName,
    }),
    profileDigest: aggregate,
    action,
    targets,
  };
  assertOriginal();
  for (const source of sources) source.assertCurrent();
  assertPreparationCurrent();
  return immutable(
    initialRuntimeModelAdmissionSchema.parse({ ...body, captureDigest: managementDigest(body) })
  );
}

/** Pre-mutation constructor seed only. A selected entry retains provenance, never fresh initial authority. */
export function captureInitialRuntimeMemberAdmission(
  profile: TeamHostProfile,
  entry: MemberEntry,
  assertParentCurrent: () => void
): InitialRuntimeMemberAdmission | undefined {
  const issued = preparedSources.get(entry);
  if (issued) {
    if (issued.parent !== profile || issued.entry !== entry) held();
    issued.assertCurrent();
    return issued.holder;
  }
  if (entry.initialModelAdmission !== undefined) held();
  assertParentCurrent();
  const originals = profile.runtime?.initialModelAdmissions ?? [];
  if (
    entry.profile.provider !== 'opencode' ||
    entry.team.capture !== undefined ||
    entry.team.configurationRevision !== undefined
  )
    return undefined;
  const team = capturedInitialRuntimeTeam(profile, entry.binding.teamId);
  const seed = profile.runtime?.members.find(
    (row) => row.teamId === entry.binding.teamId && row.memberId === entry.profile.memberId
  );
  const delivery = team.members.find((row) => row.memberId === entry.profile.memberId)?.delivery;
  if (
    !seed ||
    seed.provider !== 'opencode' ||
    !delivery ||
    !equal(seed, entry.baseProfile) ||
    !equal(team.binding, entry.team.definition.binding) ||
    !equal(team.scope, entry.team.definition.scope)
  )
    held();
  const selectedPairs = readMemberProfilePairs(entry);
  const effective = entry.selection?.configuration
    ? applyLaunchConfiguration(seed, entry.selection.configuration)
    : structuredClone(seed);
  if (entry.selection) {
    effective.generation = entry.selection.generation;
    if (!sameInitialRuntimeProfilePairs(entry.selection, selectedPairs)) held();
  }
  if (
    !equal(effective, entry.profile) ||
    !equal(entry.binding, entry.selection?.binding ?? normalizeBinding(delivery))
  )
    held();
  const admissions = originals
    .filter(
      (raw) =>
        raw.action.teamId === entry.binding.teamId &&
        raw.targets.some((target) => target.memberId === entry.profile.memberId)
    )
    .map((raw) => {
      const admission = initialRuntimeModelAdmissionSchema.parse(raw),
        target = admission.targets.find((row) => row.memberId === entry.profile.memberId)!;
      assertInitialParent(profile, admission, seed);
      if (!equal(target.binding, normalizeBinding(delivery))) held();
      return admission;
    });
  if (!admissions.length) return undefined;
  const holder = immutable({ admissions: structuredClone(admissions) });
  const originalSeed = structuredClone(seed);
  let lost = false;
  const assertCurrent = () => {
    if (lost) held();
    try {
      assertParentCurrent();
      readMemberProfilePairs(entry);
      if (
        entry.initialModelAdmission !== holder ||
        !managementValuesEqual(seed, originalSeed) ||
        !managementValuesEqual(entry.baseProfile, originalSeed) ||
        !equal(team.binding, entry.team.definition.binding) ||
        !equal(team.scope, entry.team.definition.scope)
      )
        held();
    } catch (error) {
      lost = true;
      throw error;
    }
  };
  const record: InitialMemberRecord = {
    parent: profile,
    entry,
    holder,
    seed,
    sources: new Map(),
    assertCurrent,
  };
  entry.initialModelAdmission = holder;
  preparedSources.set(holder, record);
  preparedSources.set(entry, record);
  assertCurrent();
  return holder;
}

/** New original operation only; verification consumes the caller's already captured absolute cutoff. */
export async function initialRuntimeModelProbeScope(options: {
  profile: TeamHostProfile;
  admission: InitialRuntimeModelAdmission;
  member: OpenCodeMemberProfile;
  cutoff: number;
  prepared: PreparedManagementTarget;
  assertParentCurrent(): void;
  assertPreparationCurrent(): void;
}): Promise<ModelReadinessProbeScope> {
  const { profile, admission, member, cutoff, prepared } = options;
  const parsed = initialRuntimeModelAdmissionSchema.parse(admission);
  const original = structuredClone(profile),
    originalMember = structuredClone(member);
  const target = parsed.targets.find((row) => row.memberId === member.memberId);
  if (
    !(prepared instanceof PreparedManagementTarget) ||
    !parsed.sourceFingerprintKdf ||
    !target ||
    target.source.kind !== 'native-local-readiness' ||
    target.source.probe.profileId !== prepared.target.profileId ||
    target.source.probe.configRevision !== prepared.target.configRevision
  )
    held();
  const assertOriginal = () => {
    options.assertParentCurrent();
    if (
      !managementValuesEqual(profile, original) ||
      !managementValuesEqual(member, originalMember) ||
      !managementValuesEqual(admission, parsed) ||
      profile.runtime?.initialModelAdmissions?.filter((row) => managementValuesEqual(row, parsed))
        .length !== 1
    )
      held();
    assertInitialParent(profile, parsed, member);
    prepared.assertMatches({
      ...teamModelProbeMechanism(member),
      profileId: prepared.target.profileId,
      configRevision: prepared.target.configRevision,
    });
  };
  const preparing = () => {
    options.assertPreparationCurrent();
    if (!Number.isSafeInteger(cutoff) || cutoff <= Date.now()) held();
    assertOriginal();
  };
  preparing();
  if (parsed.schemaVersion === 2) {
    const aggregate = await prepareInitialRuntimeProfileFingerprint(
      profile,
      parsed.action.teamId,
      parsed.sourceFingerprintKdf,
      assertOriginal,
      preparing
    );
    if (!secretFingerprintsEqual(aggregate, parsed.profileDigest)) held();
    const recipe = await prepareInitialRuntimeRecipeFingerprint(
      member,
      { ownerId: profile.owner.ownerId, profileId: profile.owner.profileId },
      parsed.sourceFingerprintKdf,
      assertOriginal,
      preparing
    );
    if (!secretFingerprintsEqual(recipe, target.recipeDigest)) held();
  }
  preparing();
  return initialRuntimeModelReadinessScope(parsed, member, cutoff, prepared.mechanismDigest);
}

function initialSelection(entry: MemberEntry, captureDigest: string) {
  preparedSources.get(entry)?.assertCurrent();
  const original = entry.initialModelAdmission;
  const record = original && preparedSources.get(original);
  if (
    !record ||
    record.holder !== original ||
    record.entry !== entry ||
    preparedSources.get(entry) !== record
  )
    held();
  record.assertCurrent();
  const matches = original?.admissions.filter((row) => row.captureDigest === captureDigest) ?? [];
  const admission = matches[0],
    target = admission?.targets.find((row) => row.memberId === entry.profile.memberId);
  if (
    matches.length !== 1 ||
    !original ||
    !admission ||
    !target ||
    entry.profile.provider !== 'opencode' ||
    entry.baseProfile.provider !== 'opencode' ||
    entry.team.capture !== undefined ||
    entry.team.configurationRevision !== undefined ||
    !equal(entry.profile, { ...entry.baseProfile, generation: entry.profile.generation }) ||
    !equal({ ...entry.binding, generation: target.binding.generation }, target.binding)
  )
    held();
  initialRuntimeModelAdmissionSchema.parse(admission);
  assertInitialParent(record.parent, admission, entry.baseProfile);
  return { original, record, admission, target, profile: entry.baseProfile };
}

/** Prepare only this retained original before an existing async attach or cold admission boundary. */
export async function prepareInitialRuntimeModelAdmissionSource(
  entry: MemberEntry,
  captureDigest: string,
  assertPreparationCurrent: () => void
): Promise<void> {
  await prepareInitialSources([entry], captureDigest, assertPreparationCurrent);
}

/** Private batch only: no public digest cache, and no partial holder publication across selected members. */
async function prepareInitialSources(
  entries: readonly MemberEntry[],
  captureDigest: string,
  assertPreparationCurrent: () => void
): Promise<void> {
  assertPreparationCurrent();
  const selected = entries.map((entry) => {
    const value = initialSelection(entry, captureDigest);
    const key = managementDigest({ captureDigest, memberId: value.profile.memberId });
    return {
      entry,
      ...value,
      key,
      existing: value.record.sources.get(key),
      pairs: readMemberProfilePairs(entry),
      current: structuredClone({
        profile: entry.profile,
        binding: entry.binding,
        selection: entry.selection,
      }),
    };
  });
  const first = selected[0];
  if (
    !first ||
    new Set(entries).size !== entries.length ||
    selected.some(
      (row) =>
        row.record.parent !== first.record.parent ||
        !managementValuesEqual(row.admission, first.admission)
    )
  )
    held();
  const assertOriginal = () => {
    for (const row of selected) row.record.assertCurrent();
  };
  const preparing = () => {
    assertOriginal();
    assertPreparationCurrent();
    for (const row of selected) {
      if (
        initialSelection(row.entry, captureDigest).record !== row.record ||
        row.record.sources.get(row.key) !== row.existing ||
        !sameInitialRuntimeProfilePairs(readMemberProfilePairs(row.entry), row.pairs) ||
        !managementValuesEqual(row.current, {
          profile: row.entry.profile,
          binding: row.entry.binding,
          selection: row.entry.selection,
        })
      )
        held();
      // An observed lost source remains lost. A later invocation never replaces this same issued witness.
      row.existing?.assertCurrent();
    }
  };
  preparing();
  if (selected.every((row) => row.existing)) return;
  const admission = first.admission,
    descriptor = admission.sourceFingerprintKdf;
  if (admission.schemaVersion === 2) {
    const aggregate = await prepareInitialRuntimeProfileFingerprint(
      first.record.parent,
      admission.action.teamId,
      admission.sourceFingerprintKdf,
      assertOriginal,
      preparing
    );
    if (!secretFingerprintsEqual(aggregate, admission.profileDigest)) held();
  }
  const prepared: { record: InitialMemberRecord; key: string; source: InitialSource }[] = [];
  for (const row of selected) {
    preparing();
    if (row.existing) continue;
    if (admission.schemaVersion === 2) {
      const owner = row.record.parent.owner;
      const recipe = await prepareInitialRuntimeRecipeFingerprint(
        row.profile,
        { ownerId: owner.ownerId, profileId: owner.profileId },
        admission.sourceFingerprintKdf,
        row.record.assertCurrent,
        preparing
      );
      if (!secretFingerprintsEqual(recipe, row.target.recipeDigest)) held();
    }
    const source =
      descriptor === undefined
        ? captureLegacyInitialRuntimeSource(row.profile, admission, row.record.assertCurrent)
        : await prepareInitialRuntimeSource(
            row.profile,
            descriptor,
            row.record.assertCurrent,
            preparing
          );
    preparing();
    source.assertCurrent();
    if (
      descriptor !== undefined &&
      (!('sourceDigest' in source) ||
        !('accountDigest' in source) ||
        typeof source.sourceDigest !== 'string' ||
        typeof source.accountDigest !== 'string' ||
        !secretFingerprintsEqual(source.sourceDigest, row.target.sourceDigest) ||
        !secretFingerprintsEqual(source.accountDigest, row.target.accountDigest))
    )
      held();
    prepared.push({ record: row.record, key: row.key, source });
  }
  preparing();
  for (const row of prepared) row.source.assertCurrent();
  for (const row of prepared) row.record.sources.set(row.key, row.source);
}

export function readInitialRuntimeModelAdmissionSource(
  entry: MemberEntry,
  captureDigest: string,
  isCurrent: () => boolean
) {
  if (!isCurrent()) held();
  const selected = initialSelection(entry, captureDigest);
  const key = managementDigest({ captureDigest, memberId: selected.profile.memberId });
  const source = selected.record.sources.get(key);
  if (!source) held();
  source.assertCurrent();
  return {
    admission: selected.admission,
    target: selected.target,
    assertCurrent() {
      if (!isCurrent()) held();
      source.assertCurrent();
      const current = initialSelection(entry, captureDigest);
      if (current.original !== selected.original || !equal(current.admission, selected.admission))
        held();
    },
  };
}

/** The readiness consumer receives checked original data, never the private issuance record. */
export function readInitialRuntimeSelection(entry: MemberEntry, captureDigest: string) {
  const selected = initialSelection(entry, captureDigest);
  return { admission: selected.admission, target: selected.target };
}

/** The actual Initial owner joins every selected member before publishing any prepared source. */
export async function prepareInitialRuntimeModelAdmissionSources(
  entries: readonly MemberEntry[],
  captureDigest: string,
  assertPreparationCurrent: () => void
): Promise<void> {
  await prepareInitialSources(entries, captureDigest, assertPreparationCurrent);
}

export function parseInitialRuntimeModelAction(value: unknown): InitialRuntimeModelAction {
  return actionSchema.parse(value);
}
