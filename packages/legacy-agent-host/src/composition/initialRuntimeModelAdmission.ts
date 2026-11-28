import { randomBytes } from 'node:crypto';
import { z } from 'zod';

import { captureOpenCodeConfigurationSource } from '../adapters/providers/OpenCodeConfigurationSource.js';
import { matchesRetainedOpenCodeInitialAccount } from '../adapters/providers/OpenCodeV2CredentialScope.js';
import { managementDigest, managementValuesEqual } from '../management/identity.js';
import { secretFingerprintKdfSchema, secretFingerprintsEqual } from '../management/secretFingerprint.js';
import { RuntimeOwnerError } from '../runtime/contracts.js';
import { normalizeBinding, runtimeDigest } from '../runtime/identity.js';
import { modelReadinessMechanismDigest } from '../team-launch/launchReadiness.js';
import { applyLaunchConfiguration, launchConfigurationSchema } from './launchConfiguration.js';
import { teamModelProbeMechanism } from './teamLaunchModelProbe.js';
import { prepareInitialRuntimeSource } from './prepareInitialRuntimeSource.js';
import { assertMemberModelReadinessFileHandoffsAvailable,
  assertPreparedMemberModelReadiness } from './prepareTeamModelReadiness.js';

import type { ModelReadinessProbeScope } from '../management/commandRecords.js';
import { PreparedManagementTarget } from '../management/PreparedManagementTarget.js';
import type { TeamHostProfile } from './TeamHost.js';
import type { MemberEntry } from './MemberEntry.js';
import type { OpenCodeMemberProfile } from './runtimeProfile.js';
import type { TeamLaunchOwner } from '../team-launch/TeamLaunchOwner.js';
import type { RuntimeBinding } from '../runtime/contracts.js';
import type { MemberActionInput } from '../team-launch/memberActions.js';
import type { capturePreparedModelReference, PreparedModelReadinessReference } from './prepareTeamModelReadiness.js';

const id = z.string().min(1).max(256).refine(value => !/[\0\r\n]/u.test(value));
const hash = z.string().regex(/^[a-f0-9]{64}$/u);
const binding = z.object({ backendId: id, teamId: id, runId: id, memberId: id, generation: id }).strict();
const probe = z.object({ commandId: id, profileId: id, configRevision: id, context: hash }).strict();
const actionSchema = z.discriminatedUnion('method', [
  z.object({ method: z.literal('runtime.open'), teamId: id, commandId: id,
    payload: z.object({ memberId: id, expectedGeneration: id.optional() }).strict() }).strict(),
  z.object({ method: z.literal('team.launch.start'), teamId: id, commandId: id,
    payload: z.object({ configuration: z.lazy(() => launchConfigurationSchema).optional(),
      initialPrompt: z.string().min(1).max(100000)
        .refine(value => Boolean(value.trim()) && !value.includes('\0')).nullable().optional(),
    }).strict() }).strict(),
]);
const targetSchema = z.object({
  memberId: id, binding, recipeDigest: hash, sourceDigest: hash, accountDigest: hash,
  source: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('native-bootstrap') }).strict(),
    z.object({ kind: z.literal('native-local-readiness'), probe }).strict(),
  ]),
}).strict();

/** Private hashed-profile input only. No Runtime request or renderer selector accepts this shape. */
export const initialRuntimeModelAdmissionSchema = z.object({
  schemaVersion: z.literal(1), captureDigest: hash, ownerDigest: hash, principalId: id,
  teamDigest: hash, teamBindingDigest: hash, profileDigest: hash, action: actionSchema,
  sourceFingerprintKdf: secretFingerprintKdfSchema.optional(),
  targets: z.array(targetSchema).min(1).max(256),
}).strict().refine(value => {
  const { captureDigest, ...body } = value;
  return managementDigest(body) === captureDigest &&
    new Set(value.targets.map(target => target.memberId)).size === value.targets.length &&
    value.targets.every(target => target.memberId === target.binding.memberId &&
      target.binding.teamId === value.action.teamId) &&
    (value.action.method !== 'runtime.open' || value.targets.length === 1 &&
      value.targets[0]!.memberId === value.action.payload.memberId) &&
    Buffer.byteLength(JSON.stringify(value)) <= 256 * 1024;
});
export type InitialRuntimeModelAdmission = z.infer<typeof initialRuntimeModelAdmissionSchema>;
export type InitialRuntimeModelProbeLocator = z.infer<typeof probe> & { memberId: string };
export type InitialRuntimeModelAction = z.infer<typeof actionSchema>;
export interface InitialRuntimeMemberAdmission {
  readonly admissions: readonly InitialRuntimeModelAdmission[];
}

function held(): never { throw new RuntimeOwnerError('hold'); }
const equal = (left: unknown, right: unknown) => managementDigest(left) === managementDigest(right);
function immutable<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value)) immutable(child);
    Object.freeze(value);
  }
  return value;
}
function capturedTeam(profile: TeamHostProfile, teamId: string) {
  const team = profile.teams.find(row => row.binding.teamId === teamId);
  if (!team || team.scope.teamId !== teamId || team.binding.backendId !== profile.owner.ownerId) held();
  return team;
}
function profileDigest(profile: TeamHostProfile, teamId: string): string {
  return managementDigest({ owner: profile.owner, principalId: profile.principalId,
    team: capturedTeam(profile, teamId),
    members: profile.runtime?.members.filter(member => member.teamId === teamId),
    providerTemplates: profile.runtime?.providerTemplates ?? null, management: profile.management ?? null });
}

/** Historical source comparison only; no legacy key digest or new credential proof escapes. */
function captureLegacySource(profile: OpenCodeMemberProfile, original: InitialRuntimeModelAdmission,
  assertOriginal: () => void) {
  let lost = false;
  const check = () => {
    try { if (lost) held(); assertOriginal(); }
    catch (error) { lost = true; throw error; }
  };
  const ownerCurrent = () => { try { check(); return true; } catch { return false; } };
  const source = profile.nativeGeneration !== 'v2' || profile.embedded?.configurationSource
    ? captureOpenCodeConfigurationSource(profile, profile.embedded?.configurationSource, ownerCurrent) : undefined;
  const target = original.targets.find(row => row.memberId === profile.memberId);
  const assertCurrent = () => {
    try {
      check();
      if (original.sourceFingerprintKdf !== undefined || !target || !(source?.isCurrent() ?? true) ||
          target.sourceDigest !== (source?.digest ?? managementDigest(profile.embedded?.providerConfiguration ?? null)) ||
          !matchesRetainedOpenCodeInitialAccount({ original, memberId: profile.memberId, profile, ...(source ? { source } : {}),
            assertOriginal: check })) held();
      check();
    } catch (error) { lost = true; throw error; }
  };
  assertCurrent();
  return Object.freeze({ assertCurrent });
}

/** Capture after the original recipe/management inputs are complete, before profile serialization/hash. */
export async function captureInitialRuntimeModelAdmission(profile: TeamHostProfile,
  input: InitialRuntimeModelAction & { prepared?: readonly InitialRuntimeModelProbeLocator[] },
  assertPreparationCurrent: () => void = () => {}): Promise<InitialRuntimeModelAdmission> {
  const originalInput = structuredClone(input);
  const { prepared = [], ...rawAction } = originalInput, action = actionSchema.parse(rawAction);
  const team = capturedTeam(profile, action.teamId), original = profileDigest(profile, action.teamId);
  const members = profile.runtime?.members.filter(member => member.teamId === action.teamId &&
    member.provider === 'opencode' && (action.method === 'runtime.open'
      ? member.memberId === action.payload.memberId
      : team.members.some(row => row.memberId === member.memberId && row.launchPolicy !== 'skip')));
  if (!members?.length || new Set(prepared.map(row => row.memberId)).size !== prepared.length ||
      prepared.some(row => !members.some(member => member.memberId === row.memberId))) held();
  const current = () => original === profileDigest(profile, action.teamId);
  const assertOriginal = () => { if (!current() || !managementValuesEqual(input, originalInput)) held(); };
  const sourceFingerprintKdf = Object.freeze({ version: 1 as const, salt: randomBytes(16).toString('hex') });
  const targets: z.infer<typeof targetSchema>[] = [];
  const sources: { assertCurrent(): void }[] = [];
  assertPreparationCurrent();
  for (const member of members) {
    if (member.provider !== 'opencode') return held();
    const selected = team.members.find(row => row.memberId === member.memberId), delivery = selected?.delivery;
    if (!delivery || delivery.runId !== team.scope.runId || delivery.teamId !== team.binding.teamId ||
        delivery.backendId !== team.binding.backendId ||
        !team.grants.some(grant => grant.principalId === member.principalId && grant.memberName === selected?.name && !grant.revoked)) held();
    const observed = await prepareInitialRuntimeSource(member, sourceFingerprintKdf,
      assertOriginal, assertPreparationCurrent);
    sources.push(observed);
    const selectedProbe = prepared.find(row => row.memberId === member.memberId);
    if (selectedProbe && !profile.management?.some(row => row.profileId === selectedProbe.profileId &&
        row.configRevision === selectedProbe.configRevision)) held();
    targets.push({ memberId: member.memberId, binding: normalizeBinding(delivery), recipeDigest: managementDigest(member),
      sourceDigest: observed.sourceDigest, accountDigest: observed.accountDigest,
      source: selectedProbe ? { kind: 'native-local-readiness' as const,
        probe: probe.parse(Object.fromEntries(Object.entries(selectedProbe).filter(([name]) => name !== 'memberId'))) }
        : { kind: 'native-bootstrap' as const } });
    observed.assertCurrent();
    assertPreparationCurrent();
  }
  const body = { schemaVersion: 1 as const, sourceFingerprintKdf, ownerDigest: managementDigest(profile.owner),
    principalId: profile.principalId, teamDigest: managementDigest(team),
    teamBindingDigest: runtimeDigest({ backendId: team.binding.backendId, teamId: team.binding.teamId,
      teamName: team.binding.teamName }), profileDigest: original, action, targets };
  assertOriginal();
  for (const source of sources) source.assertCurrent();
  assertPreparationCurrent();
  return immutable(initialRuntimeModelAdmissionSchema.parse({ ...body, captureDigest: managementDigest(body) }));
}

/** Pre-mutation constructor seed only. A selected entry retains provenance, never fresh initial authority. */
export function captureInitialRuntimeMemberAdmission(profile: TeamHostProfile,
  entry: MemberEntry): InitialRuntimeMemberAdmission | undefined {
  const originals = profile.runtime?.initialModelAdmissions ?? [];
  if (entry.profile.provider !== 'opencode' || entry.team.capture !== undefined ||
      entry.team.configurationRevision !== undefined) return undefined;
  const team = capturedTeam(profile, entry.binding.teamId);
  const seed = profile.runtime?.members.find(row => row.teamId === entry.binding.teamId && row.memberId === entry.profile.memberId);
  const delivery = team.members.find(row => row.memberId === entry.profile.memberId)?.delivery;
  if (!seed || seed.provider !== 'opencode' || !delivery || !equal(seed, entry.baseProfile) ||
      !equal(team.binding, entry.team.definition.binding) || !equal(team.scope, entry.team.definition.scope)) held();
  const effective = entry.selection?.configuration ? applyLaunchConfiguration(seed, entry.selection.configuration) : structuredClone(seed);
  if (entry.selection) {
    effective.generation = entry.selection.generation;
    if (entry.selection.baseConfigurationDigest !== runtimeDigest(seed) ||
        entry.selection.configurationDigest !== runtimeDigest(effective)) held();
  }
  if (!equal(effective, entry.profile) || !equal(entry.binding, entry.selection?.binding ?? normalizeBinding(delivery))) held();
  const admissions = originals.filter(raw => raw.action.teamId === entry.binding.teamId &&
    raw.targets.some(target => target.memberId === entry.profile.memberId)).map(raw => {
    const admission = initialRuntimeModelAdmissionSchema.parse(raw), target = admission.targets.find(row => row.memberId === entry.profile.memberId)!;
    if (admission.ownerDigest !== managementDigest(profile.owner) || admission.principalId !== profile.principalId ||
        admission.profileDigest !== profileDigest(profile, entry.binding.teamId) ||
        admission.teamDigest !== managementDigest(team) ||
        target.recipeDigest !== managementDigest(seed) || !equal(target.binding, normalizeBinding(delivery))) held();
    return admission;
  });
  return admissions.length ? immutable({ admissions: structuredClone(admissions) }) : undefined;
}

function initialScope(admission: InitialRuntimeModelAdmission, member: OpenCodeMemberProfile,
  cutoff: number, mechanismDigest: string): ModelReadinessProbeScope {
  const target = admission.targets.find(row => row.memberId === member.memberId);
  if (!target || target.source.kind !== 'native-local-readiness' ||
      target.recipeDigest !== managementDigest(member)) held();
  return { schemaVersion: 1, kind: 'native', teamBindingDigest: admission.teamBindingDigest,
    actionDigest: managementDigest(admission.action), selectionDigest: managementDigest(target),
    sourceRevision: admission.captureDigest, rosterRevision: admission.teamDigest,
    mechanismDigest, workspace: member.cwd, cutoff,
    destinationKeys: [runtimeDigest({ launchId: target.binding.runId, memberId: target.memberId })] };
}

/** New original operation only; the caller prepared the exact target before its existing admission. */
export function initialRuntimeModelProbeScope(admission: InitialRuntimeModelAdmission,
  member: OpenCodeMemberProfile, cutoff: number, prepared: PreparedManagementTarget): ModelReadinessProbeScope {
  const parsed = initialRuntimeModelAdmissionSchema.parse(admission);
  const target = parsed.targets.find(row => row.memberId === member.memberId);
  if (!(prepared instanceof PreparedManagementTarget) || !parsed.sourceFingerprintKdf || !target ||
      target.source.kind !== 'native-local-readiness' ||
      target.source.probe.profileId !== prepared.target.profileId ||
      target.source.probe.configRevision !== prepared.target.configRevision) held();
  prepared.assertMatches({ ...teamModelProbeMechanism(member),
    profileId: prepared.target.profileId, configRevision: prepared.target.configRevision });
  return initialScope(parsed, member, cutoff, prepared.mechanismDigest);
}

type InitialLaunch = Pick<TeamLaunchOwner, 'read' | 'readModelReadiness' | 'readModelReadinessSource' |
  'readModelReadinessAction' | 'attachModelReadiness' | 'retireModelReadiness'>;
type Management = Parameters<typeof capturePreparedModelReference>[0]['management'];

type InitialSource = { assertCurrent(): void };
const preparedSources = new WeakMap<InitialRuntimeMemberAdmission, Map<string, InitialSource>>();

function initialSelection(entry: MemberEntry, captureDigest: string) {
  const original = entry.initialModelAdmission;
  const matches = original?.admissions.filter(row => row.captureDigest === captureDigest) ?? [];
  const admission = matches[0], target = admission?.targets.find(row => row.memberId === entry.profile.memberId);
  if (matches.length !== 1 || !original || !admission || !target || entry.profile.provider !== 'opencode' ||
      entry.baseProfile.provider !== 'opencode' || entry.team.capture !== undefined ||
      entry.team.configurationRevision !== undefined || target.recipeDigest !== managementDigest(entry.baseProfile) ||
      !equal(entry.profile, { ...entry.baseProfile, generation: entry.profile.generation }) ||
      !equal({ ...entry.binding, generation: target.binding.generation }, target.binding)) held();
  initialRuntimeModelAdmissionSchema.parse(admission);
  return { original, admission, target, profile: entry.baseProfile };
}

/** Prepare only this retained original before an existing async attach or cold admission boundary. */
export async function prepareInitialRuntimeModelAdmissionSource(entry: MemberEntry, captureDigest: string,
  assertPreparationCurrent: () => void): Promise<void> {
  assertPreparationCurrent();
  const selected = initialSelection(entry, captureDigest);
  const original = structuredClone(selected.original), profile = structuredClone(selected.profile);
  const key = managementDigest({ captureDigest, memberId: profile.memberId });
  const assertOriginal = () => {
    const current = initialSelection(entry, captureDigest);
    if (current.original !== selected.original || !managementValuesEqual(current.original, original) ||
        !managementValuesEqual(current.profile, profile)) held();
  };
  const existing = preparedSources.get(selected.original)?.get(key);
  if (existing) {
    let current = false;
    try { existing.assertCurrent(); current = true; } catch { /* A new capture must verify the same original. */ }
    assertPreparationCurrent();
    assertOriginal();
    if (current) return;
  }
  const descriptor = selected.admission.sourceFingerprintKdf;
  const source = descriptor === undefined
    ? captureLegacySource(selected.profile, selected.admission, assertOriginal)
    : await prepareInitialRuntimeSource(selected.profile, descriptor, assertOriginal, assertPreparationCurrent);
  assertOriginal();
  assertPreparationCurrent();
  source.assertCurrent();
  if (descriptor !== undefined && (!('sourceDigest' in source) || !('accountDigest' in source) ||
      typeof source.sourceDigest !== 'string' || typeof source.accountDigest !== 'string' ||
      !secretFingerprintsEqual(source.sourceDigest, selected.target.sourceDigest) ||
      !secretFingerprintsEqual(source.accountDigest, selected.target.accountDigest))) held();
  const records = preparedSources.get(selected.original) ?? new Map<string, InitialSource>();
  records.set(key, source);
  preparedSources.set(selected.original, records);
}

function sourceFor(entry: MemberEntry, captureDigest: string, isCurrent: () => boolean) {
  if (!isCurrent()) held();
  const selected = initialSelection(entry, captureDigest);
  const key = managementDigest({ captureDigest, memberId: selected.profile.memberId });
  const source = preparedSources.get(selected.original)?.get(key);
  if (!source) held();
  source.assertCurrent();
  return { admission: selected.admission, target: selected.target, assertCurrent() {
    if (!isCurrent()) held();
    source.assertCurrent();
    const current = initialSelection(entry, captureDigest);
    if (current.original !== selected.original || !equal(current.admission, selected.admission)) held();
  } };
}

/** Capture the original initial action before crypto; no missing-profile or missing-proof fallback. */
export async function attachInitialRuntimeModelAdmission(options: {
  launch: InitialLaunch; entries: readonly MemberEntry[]; method: InitialRuntimeModelAction['method'];
  teamId: string; commandId: string; payload: unknown; actorDigest: string; hostIncarnation: string;
  management?: Management; captureReference?: typeof capturePreparedModelReference; assertCurrent(): void;
}): Promise<Map<string, PreparedModelReadinessReference>> {
  const { launch, management, captureReference, assertCurrent, commandId, actorDigest, hostIncarnation } = options;
  const entries = [...options.entries], originalPayload = structuredClone(options.payload);
  assertCurrent();
  assertMemberModelReadinessFileHandoffsAvailable(entries);
  const summary = launch.read();
  let payload = originalPayload;
  if (options.method === 'team.launch.start') {
    const raw = z.object({ launchId: id, rosterRevision: id, configuration: launchConfigurationSchema.optional(),
      initialPrompt: z.string().nullable().optional() }).strict().parse(payload);
    if (raw.launchId !== summary.launchId || raw.rosterRevision !== summary.rosterRevision) held();
    const { launchId: _launchId, rosterRevision: _revision, ...intent } = raw;
    payload = intent;
  }
  const action = actionSchema.parse({ method: options.method, teamId: options.teamId, commandId, payload });
  const matches = entries[0]?.initialModelAdmission?.admissions.filter(row => equal(row.action, action)) ?? [];
  const admission = matches[0];
  if (matches.length !== 1 || !admission || !entries.length ||
      !equal(admission.targets.map(row => row.memberId).sort(), entries.map(row => row.profile.memberId).sort())) held();
  const originalAdmission = structuredClone(admission);
  const isCurrent = () => { try { assertCurrent(); return true; } catch { return false; } };
  const inspect = (entry: MemberEntry, current: ReturnType<InitialLaunch['read']>) => {
    const observed = initialSelection(entry, admission.captureDigest);
    const member = current.members.find(row => row.memberId === entry.profile.memberId);
    const initialAttempt = `initial-${runtimeDigest({ launchId: current.launchId, memberId: entry.profile.memberId })}`;
    if (entry.selection || !equal(entry.profile, entry.baseProfile) || !equal(entry.binding, observed.target.binding) ||
        !equal(observed.admission, originalAdmission) || current.launchId !== summary.launchId ||
        current.rosterRevision !== summary.rosterRevision ||
        !member || !equal(member.binding, entry.binding) || member.attempt.claimed || member.attempt.status === 'skipped' ||
        member.attempt.attemptId !== initialAttempt || member.attempt.hostIncarnation !== hostIncarnation ||
        member.attempt.startedAtMs !== 0 || member.attempt.deadlineMs !== 0) held();
    const configured = action.method === 'team.launch.start'
      ? action.payload.configuration?.members.find(row => row.memberId === entry.profile.memberId) : undefined;
    if (configured && !equal(applyLaunchConfiguration(entry.baseProfile,
      Object.fromEntries(Object.entries(configured).filter(([name]) => name !== 'memberId'))), entry.profile)) held();
    return { entry, observed, initialAttempt };
  };
  const captured = entries.map(entry => ({ ...inspect(entry, summary),
    admission: structuredClone(entry.initialModelAdmission), profile: structuredClone(entry.profile),
    binding: structuredClone(entry.binding), baseProfile: structuredClone(entry.baseProfile) }));
  const assertCaptured = () => {
    assertCurrent();
    const current = launch.read();
    for (const row of captured) {
      if (!equal(row.entry.initialModelAdmission, row.admission) || !equal(row.entry.profile, row.profile) ||
          !equal(row.entry.baseProfile, row.baseProfile) || !equal(row.entry.binding, row.binding)) held();
      inspect(row.entry, current);
    }
  };
  const prepared = new Map<string, PreparedModelReadinessReference>();
  for (const { entry, observed } of captured) {
    await prepareInitialRuntimeModelAdmissionSource(entry, admission.captureDigest, assertCaptured);
    assertCaptured();
    sourceFor(entry, admission.captureDigest, isCurrent).assertCurrent();
    if (observed.target.source.kind !== 'native-bootstrap') {
      const locator = observed.target.source.probe;
      if (!management || !captureReference || entry.profile.provider !== 'opencode') return held();
      const original = structuredClone(management.probes.readRetainedProbe(locator.commandId, locator.context));
      if (original.profileId !== locator.profileId || original.configRevision !== locator.configRevision ||
          !original.readinessScope) held();
      const candidate = { ...teamModelProbeMechanism(entry.profile),
        profileId: original.profileId, configRevision: original.configRevision };
      const sameOriginal = () => {
        assertCaptured();
        if (!managementValuesEqual(original, management.probes.readRetainedProbe(locator.commandId, locator.context))) held();
      };
      let expected: ModelReadinessProbeScope;
      if (admission.sourceFingerprintKdf) {
        const target = await management.prepareProfileTarget(candidate, sameOriginal);
        sameOriginal();
        expected = initialRuntimeModelProbeScope(admission, entry.profile, original.readinessScope.cutoff, target);
      } else {
        // Historical qualification only: preserve the original IDs and exact existing scope.
        expected = initialScope(admission, entry.profile, original.readinessScope.cutoff,
          modelReadinessMechanismDigest(candidate));
      }
      if (!equal(original.readinessScope, expected)) held();
      const value = await captureReference({ management, profile: entry.profile, commandId: locator.commandId,
        context: locator.context, kind: 'native', isCurrent });
      sameOriginal();
      prepared.set(entry.profile.memberId, value);
    }
  }
  assertCurrent();
  assertMemberModelReadinessFileHandoffsAvailable(entries);
  const current = launch.read();
  for (const row of captured) {
    if (!equal(row.entry.initialModelAdmission, row.admission) || !equal(row.entry.profile, row.profile) ||
        !equal(row.entry.baseProfile, row.baseProfile) || !equal(row.entry.binding, row.binding)) held();
    inspect(row.entry, current);
    sourceFor(row.entry, admission.captureDigest, isCurrent).assertCurrent();
    const value = prepared.get(row.entry.profile.memberId);
    if (value) {
      if (!management) held();
      assertPreparedMemberModelReadiness({ management, profile: row.profile, prepared: value, isCurrent });
    }
  }
  for (const { entry, initialAttempt } of captured) {
    const reference = prepared.get(entry.profile.memberId)?.reference;
    const consumer = {
      memberId: entry.profile.memberId, actionId: commandId, actorDigest,
      inputDigest: managementDigest(originalPayload), binding: entry.binding,
      baseConfigurationDigest: runtimeDigest(entry.baseProfile), configurationDigest: runtimeDigest(entry.profile),
      configRevision: entry.profile.configRevision,
    };
    launch.attachModelReadiness(reference ? { reference, initialAttemptId: initialAttempt, consumer: { ...consumer,
      cutoff: reference.expiresAt, groupCommandId: reference.commandId } } : { initialAttemptId: initialAttempt, consumer: {
      ...consumer, initialProfile: { kind: 'native-bootstrap',
        captureDigest: admission.captureDigest, commandId: admission.action.commandId, actionDigest: managementDigest(admission.action) },
    } });
  }
  assertCurrent();
  return prepared;
}

/** Source provenance is not execution proof; actual launch-claim time and provider allocation remain original. */
export function inspectInitialRuntimeModelAdmission(options: {
  launch: Pick<InitialLaunch, 'readModelReadiness'>; entry: MemberEntry; assertCurrent(): void;
  hostIncarnation?: string; phase: 'preclaim' | 'allocation' | 'source';
}) {
  const { entry, launch } = options;
  const selected = { binding: structuredClone(entry.binding), configRevision: entry.profile.configRevision,
    configurationDigest: runtimeDigest(entry.profile) };
  const original = launch.readModelReadiness(selected), root = original.consumer.initialProfile;
  if (!root || original.reference) held();
  const isCurrent = () => { try { options.assertCurrent(); return true; } catch { return false; } };
  const source = sourceFor(entry, root.captureDigest, isCurrent);
  if (source.target.source.kind !== 'native-bootstrap' || source.admission.action.commandId !== root.commandId ||
      managementDigest(source.admission.action) !== root.actionDigest) held();
  const current = () => {
    options.assertCurrent();
    source.assertCurrent();
    const { consumer, attempt } = launch.readModelReadiness(selected);
    if (consumer.consumerId !== original.consumer.consumerId ||
        consumer.baseConfigurationDigest !== runtimeDigest(entry.baseProfile) ||
        attempt.attemptId !== consumer.sourceAttemptId) held();
    if (options.phase === 'source') {
      if (consumer.disposition !== 'consumed' || !attempt.claimed || attempt.noAllocation) held();
    } else if (options.phase === 'allocation') {
      if (!options.hostIncarnation || attempt.hostIncarnation !== options.hostIncarnation || !attempt.claimed ||
          attempt.noAllocation || attempt.startedAtMs <= 0 || attempt.deadlineMs <= attempt.startedAtMs ||
          Date.now() >= attempt.deadlineMs) held();
    } else if (!attempt.claimed && (!options.hostIncarnation || attempt.hostIncarnation !== options.hostIncarnation ||
        attempt.startedAtMs !== 0 || attempt.deadlineMs !== 0 || consumer.disposition !== 'pending')) held();
    // A claimed precheck creates nothing: the original retry owner still proves current noAllocation before its transition.
  };
  current();
  return { assertCurrent: current, consumerId: original.consumer.consumerId, kind: 'initial' as const };
}

/** Only the already captured native action may carry an ordinary initial source to its exact successor. */
export async function captureInitialRuntimeRestart(options: {
  launch: InitialLaunch; entry: MemberEntry; input: MemberActionInput; actorDigest: string;
  profile: OpenCodeMemberProfile; binding: RuntimeBinding; assertCurrent(): void;
  authorized: <T>(operation: () => T) => T;
}) {
  const { entry, launch } = options;
  const selected = { binding: structuredClone(entry.binding), configRevision: entry.profile.configRevision,
    configurationDigest: runtimeDigest(entry.profile) };
  const original = structuredClone(launch.readModelReadinessSource(selected));
  if (!original?.consumer.initialProfile) return undefined;
  const root = structuredClone(original.consumer.initialProfile);
  const capturedEntry = structuredClone({ profile: entry.profile, baseProfile: entry.baseProfile,
    binding: entry.binding, initialModelAdmission: entry.initialModelAdmission });
  const input = structuredClone(options.input), profile = structuredClone(options.profile),
    binding = structuredClone(options.binding), actorDigest = options.actorDigest,
    originalBase = runtimeDigest(entry.baseProfile);
  const beforeRetirement = () => {
    options.assertCurrent();
    if (!equal(original, launch.readModelReadinessSource(selected)) ||
        !equal(capturedEntry, { profile: entry.profile, baseProfile: entry.baseProfile,
          binding: entry.binding, initialModelAdmission: entry.initialModelAdmission }) ||
        !equal(input, options.input) || options.actorDigest !== actorDigest ||
        !equal(profile, options.profile) || !equal(binding, options.binding)) held();
  };
  beforeRetirement();
  await prepareInitialRuntimeModelAdmissionSource(entry, root.captureDigest, beforeRetirement);
  beforeRetirement();
  inspectInitialRuntimeModelAdmission({ launch, entry, assertCurrent: beforeRetirement, phase: 'source' });
  const current = () => {
    options.assertCurrent();
    const retained = launch.readModelReadinessSource(selected)?.consumer;
    if (!retained || retained.consumerId !== original.consumer.consumerId ||
        retained.disposition !== 'retired') held();
  };
  // The old generation must no longer qualify allocation while its original native action closes it.
  launch.retireModelReadiness(entry.profile.memberId);
  current();
  return { attach() {
    if (!equal(entry.profile, profile) || !equal(entry.binding, binding) ||
        !equal(options.input, input) || options.actorDigest !== actorDigest ||
        originalBase !== runtimeDigest(entry.baseProfile) || !entry.selection ||
        input.action !== 'restart' || input.memberId !== entry.profile.memberId) held();
    const check = () => options.authorized(() => undefined);
    sourceFor(entry, root.captureDigest, () => { try { check(); return true; } catch { return false; } }).assertCurrent();
    const { commandId: _commandId, ...intent } = input;
    launch.attachModelReadiness({ consumer: {
      memberId: entry.profile.memberId, actionId: input.commandId, actorDigest,
      inputDigest: managementDigest(intent), binding: entry.binding, baseConfigurationDigest: originalBase,
      configurationDigest: runtimeDigest(entry.profile), configRevision: entry.profile.configRevision,
      initialProfile: { ...root, predecessorConsumerId: original.consumer.consumerId },
    } }, options.authorized);
  } };
}
