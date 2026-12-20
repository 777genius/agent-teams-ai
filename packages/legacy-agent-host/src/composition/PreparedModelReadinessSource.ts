import { z } from 'zod';
import { RuntimeOwnerError } from '../runtime/contracts.js';
import { runtimeDigest } from '../runtime/identity.js';
import { applyLaunchConfiguration, launchConfigurationSchema } from './launchConfiguration.js';
import { readMemberProfilePairs } from './createMemberEntry.js';
import { PreparedRuntimeProfileIdentity } from './PreparedRuntimeRecipeTemplates.js';
import { initialRuntimeModelReadinessScope } from './prepareInitialRuntimeSource.js';
import {
  readInitialRuntimeSelection,
  readInitialRuntimeModelAdmissionSource,
  prepareInitialRuntimeModelAdmissionSource,
  prepareInitialRuntimeModelAdmissionSources,
  parseInitialRuntimeModelAction,
  sameInitialRuntimeProfilePairs as samePairs,
} from './initialRuntimeModelAdmission.js';
import {
  assertMemberModelReadinessFileHandoffsAvailable,
  assertPreparedMemberModelReadiness,
} from './prepareTeamModelReadiness.js';
import type { InitialRuntimeModelAction } from './initialRuntimeModelAdmission.js';
import type { MemberEntry } from './MemberEntry.js';
import type { TeamLaunchOwner } from '../team-launch/TeamLaunchOwner.js';
import type { RuntimeBinding } from '../runtime/contracts.js';
import type { MemberActionInput } from '../team-launch/memberActions.js';
import type {
  capturePreparedModelReference,
  PreparedModelReadinessReference,
} from './prepareTeamModelReadiness.js';
import { ManagementCommandError } from '../management/commandRecords.js';
import { managementDigest, managementValuesEqual } from '../management/identity.js';
import { modelReadinessMechanismDigest } from '../team-launch/launchReadiness.js';
import { teamModelProbeMechanism } from './prepareTeamModelIdentity.js';
import { prepareRetainedOpenCodeProbeAccount } from './openCodeProbeAccount.js';
import type { ProviderManagementCoordinator } from './ProviderManagementCoordinator.js';
import type { RuntimeMemberProfile, OpenCodeMemberProfile } from './runtimeProfile.js';
import type { OpenCodeManagementProfile } from '../management/profile.js';
import type { StoredModelProbe, ModelReadinessProbeScope } from '../management/commandRecords.js';
import { PreparedManagementTarget } from '../management/PreparedManagementTarget.js';

export type ReadinessManagement = Pick<
  ProviderManagementCoordinator,
  'probes' | 'readinessTarget' | 'prepareProfileTarget' | 'captureFingerprintIdentity'
> & Partial<Pick<ProviderManagementCoordinator, 'captureRuntimeTransport'>>;

const prepared = new WeakMap<ReadinessManagement, Map<string, PreparedModelReadinessSource>>();
const held = (): never => {
  throw new ManagementCommandError('held');
};
const key = (saved: Readonly<StoredModelProbe>) => JSON.stringify([saved.commandId, saved.context]);
const candidate = (profile: RuntimeMemberProfile, saved: Readonly<StoredModelProbe>) => {
  const mechanism = teamModelProbeMechanism(profile);
  if (mechanism.provider !== 'opencode') return held();
  return { ...mechanism, profileId: saved.profileId, configRevision: saved.configRevision };
};

/** A completed probe's private source. Hot inspection only compares this same original. */
export class PreparedModelReadinessSource {
  readonly #original: Readonly<StoredModelProbe>;
  readonly #originalLost: () => boolean;
  readonly profile: OpenCodeManagementProfile;
  readonly mechanismDigest: string;
  readonly account: Awaited<ReturnType<typeof prepareRetainedOpenCodeProbeAccount>>['account'];
  readonly fileKey: Awaited<ReturnType<typeof prepareRetainedOpenCodeProbeAccount>>['fileKey'];

  private constructor(
    original: Readonly<StoredModelProbe>,
    profile: OpenCodeManagementProfile,
    mechanismDigest: string,
    value: Awaited<ReturnType<typeof prepareRetainedOpenCodeProbeAccount>>,
    originalLost: () => boolean = () => false
  ) {
    this.#original = structuredClone(original);
    this.#originalLost = originalLost;
    this.profile = structuredClone(profile);
    this.mechanismDigest = mechanismDigest;
    this.account = value.account;
    this.fileKey = value.fileKey;
    Object.freeze(this);
  }

  /** No fresh authority/source read is inserted into the existing synchronous account bracket. */
  assertMatches(profile: RuntimeMemberProfile, saved: Readonly<StoredModelProbe>): void {
    if (
      this.#originalLost() ||
      !managementValuesEqual(saved, this.#original) ||
      !managementValuesEqual(candidate(profile, saved), this.profile)
    )
      held();
  }

  static read(
    management: ReadinessManagement,
    profile: RuntimeMemberProfile,
    saved: Readonly<StoredModelProbe>
  ): PreparedModelReadinessSource {
    const value = prepared.get(management)?.get(key(saved)) ?? held();
    value.assertMatches(profile, saved);
    return value;
  }

  /** Historical metadata alone needs no credential proof, header or asynchronous preparation. */
  static metadataOnly(saved: Readonly<StoredModelProbe>): boolean {
    return (
      saved.selectionFingerprintKdf === undefined &&
      saved.readiness === undefined &&
      saved.readinessScope?.accountDigest === undefined &&
      saved.nativeFileKeyWitness === undefined
    );
  }

  static captureMetadata(
    management: ReadinessManagement,
    runtimeProfile: RuntimeMemberProfile,
    original: Readonly<StoredModelProbe>
  ): PreparedModelReadinessSource {
    if (!this.metadataOnly(original)) held();
    const profile = candidate(runtimeProfile, original);
    const result = new PreparedModelReadinessSource(
      original,
      profile,
      modelReadinessMechanismDigest(profile),
      { account: undefined }
    );
    let cache = prepared.get(management);
    if (!cache) {
      cache = new Map();
      prepared.set(management, cache);
    }
    cache.set(key(original), result);
    return result;
  }

  static async prepare(options: {
    management: ReadinessManagement;
    profile: RuntimeMemberProfile;
    original: Readonly<StoredModelProbe>;
    assertCurrent(): void;
    withAccountRead?: <T>(read: () => T) => T;
  }): Promise<PreparedModelReadinessSource> {
    const { management } = options,
      original = structuredClone(options.original);
    const profile = candidate(options.profile, original);
    if (
      !original.context ||
      original.phase !== 'completed' ||
      original.ok !== true ||
      original.resourceHeld
    )
      held();
    const readOriginal = () =>
      management.probes.readRetainedProbe(original.commandId, original.context!);
    let lost = false;
    const assertOriginal = () => {
      if (lost) held();
      try {
        if (
          !managementValuesEqual(readOriginal(), original) ||
          !managementValuesEqual(candidate(options.profile, original), profile)
        )
          held();
      } catch (error) {
        lost = true;
        throw error;
      }
    };
    const current = () => {
      options.assertCurrent();
      assertOriginal();
    };
    current();
    let target: PreparedManagementTarget | undefined;
    if (original.selectionFingerprintKdf !== undefined) {
      target = await management.prepareProfileTarget(profile, current);
      current();
      if (!managementValuesEqual(target.fingerprintKdf, original.selectionFingerprintKdf)) held();
    }
    const selected = management.readinessTarget(profile, original);
    if (selected.selectionDigest !== original.selectionDigest) held();
    // A markerless original keeps its historical comparison; no fresh record uses this digest.
    const mechanismDigest = target?.mechanismDigest ?? modelReadinessMechanismDigest(profile);
    if (original.readinessScope && original.readinessScope.mechanismDigest !== mechanismDigest)
      held();
    const value = await prepareRetainedOpenCodeProbeAccount({
      profile,
      input: original,
      original,
      readOriginal,
      ...(target ? { target } : {}),
      isCurrent: () => {
        try {
          assertOriginal();
          return true;
        } catch {
          return false;
        }
      },
      assertOperationOriginal: current,
      ...(options.withAccountRead ? { withAccountRead: options.withAccountRead } : {}),
    });
    current();
    const result = new PreparedModelReadinessSource(original, profile, mechanismDigest, value, () => lost);
    let cache = prepared.get(management);
    if (!cache) {
      cache = new Map();
      prepared.set(management, cache);
    }
    cache.set(key(original), result);
    return result;
  }
}

type InitialLaunch = Pick<
  TeamLaunchOwner,
  | 'read'
  | 'readModelReadiness'
  | 'readModelReadinessSource'
  | 'readModelReadinessAction'
  | 'attachModelReadiness'
  | 'retireModelReadiness'
>;
type Management = Parameters<typeof capturePreparedModelReference>[0]['management'];

function initialHeld(): never {
  throw new RuntimeOwnerError('hold');
}
const initialId = z
  .string()
  .min(1)
  .max(256)
  .refine((value) => !/[\0\r\n]/u.test(value));
// Readiness joins compare complete captured profiles without fingerprinting their credentials.
const equal = managementValuesEqual;

/** Capture the original initial action before crypto; no missing-profile or missing-proof fallback. */
export async function attachInitialRuntimeModelAdmission(options: {
  launch: InitialLaunch;
  entries: readonly MemberEntry[];
  method: InitialRuntimeModelAction['method'];
  teamId: string;
  commandId: string;
  payload: unknown;
  actorDigest: string;
  hostIncarnation: string;
  management?: Management;
  captureReference?: typeof capturePreparedModelReference;
  assertCurrent(): void;
}): Promise<Map<string, PreparedModelReadinessReference>> {
  const {
    launch,
    management,
    captureReference,
    assertCurrent,
    commandId,
    actorDigest,
    hostIncarnation,
  } = options;
  const entries = [...options.entries],
    originalPayload = structuredClone(options.payload);
  assertCurrent();
  assertMemberModelReadinessFileHandoffsAvailable(entries);
  const summary = launch.read();
  let payload = originalPayload;
  if (options.method === 'team.launch.start') {
    const raw = z
      .object({
        launchId: initialId,
        rosterRevision: initialId,
        configuration: launchConfigurationSchema.optional(),
        initialPrompt: z.string().nullable().optional(),
      })
      .strict()
      .parse(payload);
    if (raw.launchId !== summary.launchId || raw.rosterRevision !== summary.rosterRevision)
      initialHeld();
    const { launchId: _launchId, rosterRevision: _revision, ...intent } = raw;
    payload = intent;
  }
  const action = parseInitialRuntimeModelAction({
    method: options.method,
    teamId: options.teamId,
    commandId,
    payload,
  });
  const matches =
    entries[0]?.initialModelAdmission?.admissions.filter((row) => equal(row.action, action)) ?? [];
  const admission = matches[0];
  if (
    matches.length !== 1 ||
    !admission ||
    !entries.length ||
    !equal(
      admission.targets.map((row) => row.memberId).sort(),
      entries.map((row) => row.profile.memberId).sort()
    )
  )
    initialHeld();
  const originalAdmission = structuredClone(admission);
  const isCurrent = () => {
    try {
      assertCurrent();
      return true;
    } catch {
      return false;
    }
  };
  const inspect = (entry: MemberEntry, current: ReturnType<InitialLaunch['read']>) => {
    const observed = readInitialRuntimeSelection(entry, admission.captureDigest);
    const member = current.members.find((row) => row.memberId === entry.profile.memberId);
    const initialAttempt = `initial-${runtimeDigest({ launchId: current.launchId, memberId: entry.profile.memberId })}`;
    if (
      entry.selection ||
      !equal(entry.profile, entry.baseProfile) ||
      !equal(entry.binding, observed.target.binding) ||
      !equal(observed.admission, originalAdmission) ||
      current.launchId !== summary.launchId ||
      current.rosterRevision !== summary.rosterRevision ||
      !member ||
      !equal(member.binding, entry.binding) ||
      member.attempt.claimed ||
      member.attempt.status === 'skipped' ||
      member.attempt.attemptId !== initialAttempt ||
      member.attempt.hostIncarnation !== hostIncarnation ||
      member.attempt.startedAtMs !== 0 ||
      member.attempt.deadlineMs !== 0
    )
      initialHeld();
    const configured =
      action.method === 'team.launch.start'
        ? action.payload.configuration?.members.find(
            (row) => row.memberId === entry.profile.memberId
          )
        : undefined;
    if (
      configured &&
      !equal(
        applyLaunchConfiguration(
          entry.baseProfile,
          Object.fromEntries(Object.entries(configured).filter(([name]) => name !== 'memberId'))
        ),
        entry.profile
      )
    )
      initialHeld();
    return { entry, observed, initialAttempt };
  };
  const captured = entries.map((entry) => ({
    ...inspect(entry, summary),
    admission: structuredClone(entry.initialModelAdmission),
    profile: structuredClone(entry.profile),
    binding: structuredClone(entry.binding),
    baseProfile: structuredClone(entry.baseProfile),
    pairs: readMemberProfilePairs(entry),
  }));
  // Every actual probe and its original cutoff precedes the first asynchronous material check.
  const probes = captured.map(({ entry, observed }) => {
    if (observed.target.source.kind === 'native-bootstrap') return undefined;
    const locator = observed.target.source.probe;
    if (!management || !captureReference || entry.profile.provider !== 'opencode')
      return initialHeld();
    const original = structuredClone(
      management.probes.readRetainedProbe(locator.commandId, locator.context)
    );
    if (
      original.profileId !== locator.profileId ||
      original.configRevision !== locator.configRevision ||
      !original.readinessScope
    )
      initialHeld();
    return { locator, original, cutoff: original.readinessScope.cutoff };
  });
  const assertCaptured = () => {
    assertCurrent();
    const current = launch.read();
    for (const row of captured) {
      if (
        !equal(row.entry.initialModelAdmission, row.admission) ||
        !equal(row.entry.profile, row.profile) ||
        !equal(row.entry.baseProfile, row.baseProfile) ||
        !equal(row.entry.binding, row.binding) ||
        !samePairs(readMemberProfilePairs(row.entry), row.pairs)
      )
        initialHeld();
      inspect(row.entry, current);
    }
    for (const row of probes)
      if (row) {
        if (
          !management ||
          Date.now() >= row.cutoff ||
          !managementValuesEqual(
            row.original,
            management.probes.readRetainedProbe(row.locator.commandId, row.locator.context)
          )
        )
          initialHeld();
      }
  };
  const prepared = new Map<string, PreparedModelReadinessReference>();
  await prepareInitialRuntimeModelAdmissionSources(
    entries,
    admission.captureDigest,
    assertCaptured
  );
  assertCaptured();
  for (const [index, { entry }] of captured.entries()) {
    readInitialRuntimeModelAdmissionSource(
      entry,
      admission.captureDigest,
      isCurrent
    ).assertCurrent();
    const probe = probes[index];
    if (probe) {
      const { locator, original } = probe;
      if (!management || !captureReference || entry.profile.provider !== 'opencode')
        return initialHeld();
      const candidate = {
        ...teamModelProbeMechanism(entry.profile),
        profileId: original.profileId,
        configRevision: original.configRevision,
      };
      const sameOriginal = () => {
        assertCaptured();
        if (
          !managementValuesEqual(
            original,
            management.probes.readRetainedProbe(locator.commandId, locator.context)
          )
        )
          initialHeld();
      };
      let expected: ModelReadinessProbeScope;
      if (admission.sourceFingerprintKdf) {
        const target = await management.prepareProfileTarget(candidate, sameOriginal);
        sameOriginal();
        if (
          !(target instanceof PreparedManagementTarget) ||
          target.target.profileId !== locator.profileId ||
          target.target.configRevision !== locator.configRevision
        )
          initialHeld();
        target.assertMatches(candidate);
        readInitialRuntimeModelAdmissionSource(
          entry,
          admission.captureDigest,
          isCurrent
        ).assertCurrent();
        expected = initialRuntimeModelReadinessScope(
          admission,
          entry.profile,
          probe.cutoff,
          target.mechanismDigest
        );
      } else {
        // Historical qualification only: preserve the original IDs and exact existing scope.
        expected = initialRuntimeModelReadinessScope(
          admission,
          entry.profile,
          probe.cutoff,
          modelReadinessMechanismDigest(candidate)
        );
      }
      if (!equal(original.readinessScope, expected)) initialHeld();
      const value = await captureReference({
        management,
        profile: entry.profile,
        commandId: locator.commandId,
        context: locator.context,
        kind: 'native',
        isCurrent,
      });
      sameOriginal();
      prepared.set(entry.profile.memberId, value);
    }
  }
  assertCurrent();
  assertMemberModelReadinessFileHandoffsAvailable(entries);
  const current = launch.read();
  for (const row of captured) {
    if (
      !equal(row.entry.initialModelAdmission, row.admission) ||
      !equal(row.entry.profile, row.profile) ||
      !equal(row.entry.baseProfile, row.baseProfile) ||
      !equal(row.entry.binding, row.binding) ||
      !samePairs(readMemberProfilePairs(row.entry), row.pairs)
    )
      initialHeld();
    inspect(row.entry, current);
    readInitialRuntimeModelAdmissionSource(
      row.entry,
      admission.captureDigest,
      isCurrent
    ).assertCurrent();
    const value = prepared.get(row.entry.profile.memberId);
    if (value) {
      if (!management) initialHeld();
      assertPreparedMemberModelReadiness({
        management,
        profile: row.profile,
        prepared: value,
        isCurrent,
      });
    }
  }
  for (const { entry, initialAttempt, pairs } of captured) {
    const reference = prepared.get(entry.profile.memberId)?.reference;
    const consumer = {
      memberId: entry.profile.memberId,
      actionId: commandId,
      actorDigest,
      inputDigest: managementDigest(originalPayload),
      binding: entry.binding,
      ...pairs,
      configRevision: entry.profile.configRevision,
    };
    launch.attachModelReadiness(
      reference
        ? {
            reference,
            initialAttemptId: initialAttempt,
            consumer: {
              ...consumer,
              cutoff: reference.expiresAt,
              groupCommandId: reference.commandId,
            },
          }
        : {
            initialAttemptId: initialAttempt,
            consumer: {
              ...consumer,
              initialProfile: {
                kind: 'native-bootstrap',
                captureDigest: admission.captureDigest,
                commandId: admission.action.commandId,
                actionDigest: managementDigest(admission.action),
              },
            },
          }
    );
  }
  assertCurrent();
  return prepared;
}

/** Source provenance is not execution proof; actual launch-claim time and provider allocation remain original. */
export function inspectInitialRuntimeModelAdmission(options: {
  launch: Pick<InitialLaunch, 'readModelReadiness'>;
  entry: MemberEntry;
  assertCurrent(): void;
  hostIncarnation?: string;
  phase: 'preclaim' | 'allocation' | 'source';
  preparation?: import('../runtime/contracts.js').RuntimeLaunchPreparationEvidence;
}) {
  const { entry, launch } = options;
  const pairs = readMemberProfilePairs(entry);
  const selected = {
    binding: structuredClone(entry.binding),
    configRevision: entry.profile.configRevision,
    configurationDigest: pairs.configurationDigest,
    ...(pairs.configurationIdentity ? { configurationIdentity: pairs.configurationIdentity } : {}),
  };
  const original = launch.readModelReadiness(selected),
    root = original.consumer.initialProfile;
  if (!root || original.reference) initialHeld();
  const isCurrent = () => {
    try {
      options.assertCurrent();
      return true;
    } catch {
      return false;
    }
  };
  const source = readInitialRuntimeModelAdmissionSource(entry, root.captureDigest, isCurrent);
  if (
    source.target.source.kind !== 'native-bootstrap' ||
    source.admission.action.commandId !== root.commandId ||
    managementDigest(source.admission.action) !== root.actionDigest
  )
    initialHeld();
  const current = () => {
    options.assertCurrent();
    source.assertCurrent();
    const { consumer, attempt } = launch.readModelReadiness(selected);
    if (
      consumer.consumerId !== original.consumer.consumerId ||
      !samePairs(consumer, pairs) ||
      !samePairs(readMemberProfilePairs(entry), pairs) ||
      attempt.attemptId !== consumer.sourceAttemptId
    )
      initialHeld();
    if (options.phase === 'source') {
      if (consumer.disposition !== 'consumed' || !attempt.claimed || attempt.noAllocation)
        initialHeld();
    } else if (options.phase === 'allocation') {
      if (
        !options.hostIncarnation ||
        attempt.hostIncarnation !== options.hostIncarnation ||
        !attempt.claimed ||
        attempt.noAllocation ||
        attempt.startedAtMs <= 0 ||
        attempt.deadlineMs <= attempt.startedAtMs ||
        Date.now() >= attempt.deadlineMs
      )
        initialHeld();
    } else if (options.preparation) {
      // The same active opening may recheck its source after preparation, before its own claim.
      // A persisted nonzero clock alone never authorizes this transition.
      options.preparation.assertCurrent();
      if (
        options.preparation.assertAttempt(original.attempt, attempt) !== 'preparing' ||
        !options.hostIncarnation ||
        attempt.hostIncarnation !== options.hostIncarnation ||
        attempt.claimed ||
        !attempt.noAllocation ||
        attempt.startedAtMs <= 0 ||
        attempt.deadlineMs <= attempt.startedAtMs ||
        options.preparation.deadlineMs !== attempt.deadlineMs ||
        Date.now() >= attempt.deadlineMs ||
        consumer.disposition !== 'pending'
      )
        initialHeld();
    } else if (
      !attempt.claimed &&
      (!options.hostIncarnation ||
        attempt.hostIncarnation !== options.hostIncarnation ||
        attempt.startedAtMs !== 0 ||
        attempt.deadlineMs !== 0 ||
        consumer.disposition !== 'pending')
    )
      initialHeld();
    // A claimed precheck creates nothing: the original retry owner still proves current noAllocation before its transition.
  };
  current();
  return {
    assertCurrent: current,
    consumerId: original.consumer.consumerId,
    kind: 'initial' as const,
  };
}

/** Only the already captured native action may carry an ordinary initial source to its exact successor. */
export async function captureInitialRuntimeRestart(options: {
  launch: InitialLaunch;
  entry: MemberEntry;
  input: MemberActionInput;
  actorDigest: string;
  profile: OpenCodeMemberProfile;
  binding: RuntimeBinding;
  profileIdentity: PreparedRuntimeProfileIdentity;
  assertCurrent(): void;
  authorized: <T>(operation: () => T) => T;
}) {
  const { entry, launch } = options;
  const sourcePairs = readMemberProfilePairs(entry),
    profileIdentity = options.profileIdentity;
  if (
    !PreparedRuntimeProfileIdentity.is(profileIdentity) ||
    !managementValuesEqual(profileIdentity.identity, entry.profileIdentity.identity)
  )
    initialHeld();
  const selected = {
    binding: structuredClone(entry.binding),
    configRevision: entry.profile.configRevision,
    configurationDigest: sourcePairs.configurationDigest,
    ...(sourcePairs.configurationIdentity
      ? { configurationIdentity: sourcePairs.configurationIdentity }
      : {}),
  };
  const original = structuredClone(launch.readModelReadinessSource(selected));
  if (!original?.consumer.initialProfile) return undefined;
  const root = structuredClone(original.consumer.initialProfile);
  const capturedEntry = structuredClone({
    profile: entry.profile,
    baseProfile: entry.baseProfile,
    binding: entry.binding,
    initialModelAdmission: entry.initialModelAdmission,
  });
  const input = structuredClone(options.input),
    profile = structuredClone(options.profile),
    binding = structuredClone(options.binding),
    actorDigest = options.actorDigest;
  const targetPairs = {
    ...sourcePairs,
    configurationDigest: profileIdentity.digest(profile),
    configurationIdentity: structuredClone(profileIdentity.identity),
  };
  const beforeRetirement = () => {
    options.assertCurrent();
    if (
      !equal(original, launch.readModelReadinessSource(selected)) ||
      !samePairs(original.consumer, sourcePairs) ||
      !samePairs(readMemberProfilePairs(entry), sourcePairs) ||
      !equal(capturedEntry, {
        profile: entry.profile,
        baseProfile: entry.baseProfile,
        binding: entry.binding,
        initialModelAdmission: entry.initialModelAdmission,
      }) ||
      !equal(input, options.input) ||
      options.actorDigest !== actorDigest ||
      !equal(profile, options.profile) ||
      !equal(binding, options.binding) ||
      options.profileIdentity !== profileIdentity ||
      profileIdentity.digest(profile) !== targetPairs.configurationDigest
    )
      initialHeld();
  };
  beforeRetirement();
  await prepareInitialRuntimeModelAdmissionSource(entry, root.captureDigest, beforeRetirement);
  beforeRetirement();
  inspectInitialRuntimeModelAdmission({
    launch,
    entry,
    assertCurrent: beforeRetirement,
    phase: 'source',
  });
  const current = () => {
    options.assertCurrent();
    const retained = launch.readModelReadinessSource(selected)?.consumer;
    if (
      !retained ||
      retained.consumerId !== original.consumer.consumerId ||
      retained.disposition !== 'retired' ||
      !samePairs(retained, sourcePairs)
    )
      initialHeld();
  };
  // The old generation must no longer qualify allocation while its original native action closes it.
  launch.retireModelReadiness(entry.profile.memberId);
  current();
  return {
    attach() {
      if (
        !equal(entry.profile, profile) ||
        !equal(entry.binding, binding) ||
        !equal(options.input, input) ||
        options.actorDigest !== actorDigest ||
        !equal(entry.baseProfile, capturedEntry.baseProfile) ||
        !samePairs(readMemberProfilePairs(entry), targetPairs) ||
        options.profileIdentity !== profileIdentity ||
        profileIdentity.digest(profile) !== targetPairs.configurationDigest ||
        !entry.selection ||
        input.action !== 'restart' ||
        input.memberId !== entry.profile.memberId
      )
        initialHeld();
      const check = () => options.authorized(() => undefined);
      readInitialRuntimeModelAdmissionSource(entry, root.captureDigest, () => {
        try {
          check();
          return true;
        } catch {
          return false;
        }
      }).assertCurrent();
      const { commandId: _commandId, ...intent } = input;
      launch.attachModelReadiness(
        {
          consumer: {
            memberId: entry.profile.memberId,
            actionId: input.commandId,
            actorDigest,
            inputDigest: managementDigest(intent),
            binding: entry.binding,
            ...targetPairs,
            configRevision: entry.profile.configRevision,
            initialProfile: { ...root, predecessorConsumerId: original.consumer.consumerId },
          },
        },
        options.authorized
      );
    },
  };
}
