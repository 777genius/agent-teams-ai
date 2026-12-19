import { modelReadinessMechanismDigest } from '../team-launch/launchReadiness.js';
import { RetainedOpenCodeProbeOriginal } from '../adapters/providers/OpenCodeV2CredentialScope.js';
import { protectRetainedReadinessOrigin } from '../adapters/providers/PreparedOpenCodeReadinessOrigin.js';
import {
  captureOpenCodeProbeAccount,
  prepareRetainedOpenCodeProbeAccount,
} from './openCodeProbeAccount.js';
import {
  captureReadinessPreparation,
  captureOpenCodeReadinessOrigin,
  originalReadinessSubset,
} from '../adapters/providers/OpenCodeReadinessOrigin.js';
import { ManagementCommandError } from '../management/commandRecords.js';
import { canonicalManagementValue, managementDigest, managementValuesEqual } from '../management/identity.js';
import { sameProfileDigestPair, validProfileDigestPairs } from '../management/commandIdentity.js';
import { runtimeDigest } from '../runtime/identity.js';
import { teamModelProbeMechanism, teamModelProbeEffort } from './teamLaunchModelProbe.js';
import { PreparedTeamModelIdentity } from './prepareTeamModelIdentity.js';
import { PreparedRuntimeProfileIdentity } from './PreparedRuntimeRecipeTemplates.js';
import { readMemberProfilePairs } from './createMemberEntry.js';
import {
  assertMemberModelReadinessFileHandoffsAvailable,
  sameReadinessPairs,
  memberReadinessSelection,
  sameCapturedModel,
  prepareTeamModelReadiness,
} from './prepareTeamModelReadiness.js';
import type {
  LocalModelReadinessAction,
  PreparedModelReadinessReference,
} from './prepareTeamModelReadiness.js';
import type { TeamProbeManagement } from './captureTeamProbePreparation.js';
import type { ReadinessManagement } from './PreparedModelReadinessSource.js';
import type { TeamLaunchOwner } from '../team-launch/TeamLaunchOwner.js';
import type { LaunchReadinessConsumer } from '../team-launch/launchReadiness.js';
import type { RuntimeMemberProfile } from './runtimeProfile.js';
import type { MemberEntry, MemberProfilePairs } from './MemberEntry.js';
import type { RuntimeBinding } from '../runtime/contracts.js';
import type { RuntimeLauncherSourceOriginal } from './captureRuntimeProcessOrigin.js';

const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
function held(): never {
  throw new ManagementCommandError('held');
}
/** The same `held` refusal with one closed token that the launch route may report. */
export class ActionModelReadinessHeld extends ManagementCommandError {
  constructor(
    readonly reason: 'launch-readiness-launcher-changed' | 'launch-readiness-preparation-stale'
  ) {
    super('held');
  }
}
type ReadinessProfilePairs = Pick<LaunchReadinessConsumer, keyof MemberProfilePairs>;
function samePairs(left: ReadinessProfilePairs, right: ReadinessProfilePairs): boolean {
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

/** One explicit action attachment in the existing launch record, before Stop or workspace awaits. */
export function captureActionModelReadiness(options: {
  management: TeamProbeManagement & ReadinessManagement;
  launch: Pick<TeamLaunchOwner, 'attachModelReadiness' | 'readModelReadinessAction'>;
  targets: readonly {
    entry: MemberEntry;
    profile: RuntimeMemberProfile;
    binding: RuntimeBinding;
    profileIdentity: PreparedRuntimeProfileIdentity;
  }[];
  commandId: string;
  payload: unknown;
  actorDigest: string;
  readiness?: LocalModelReadinessAction;
  nativeSource?: Awaited<ReturnType<typeof captureNativeRestartReadiness>>;
  admittedAt?: number;
  captureLauncherSource?(entry: MemberEntry): RuntimeLauncherSourceOriginal;
  authorized?: <T>(operation: () => T) => T;
  assertCurrent(): void;
}) {
  const admittedAt = options.admittedAt ?? Date.now(),
    payload = structuredClone(options.payload),
    inputDigest = runtimeDigest(payload);
  const targets = options.targets.filter((row) => row.profile.provider === 'opencode');
  if (!targets.length || targets.length > 256 || (options.readiness && options.nativeSource))
    held();
  options.assertCurrent();
  const captured = targets.map((row) => {
    const launcherSource = options.captureLauncherSource?.(row.entry);
    const sourcePairs = readMemberProfilePairs(row.entry);
    if (
      !PreparedRuntimeProfileIdentity.is(row.profileIdentity) ||
      !managementValuesEqual(row.profileIdentity.identity, row.entry.profileIdentity.identity)
    )
      held();
    const targetPairs = {
      ...sourcePairs,
      configurationDigest: row.profileIdentity.digest(row.profile),
      configurationIdentity: structuredClone(row.profileIdentity.identity),
    };
    return {
      ...row,
      profile: structuredClone(row.profile),
      binding: structuredClone(row.binding),
      sourceBinding: structuredClone(row.entry.binding),
      sourceProfile: structuredClone(row.entry.profile),
      sourcePairs,
      targetPairs,
      ...(launcherSource ? { launcherSource } : {}),
    };
  });
  const firstTeam = runtimeDigest(captured[0]!.entry.team.definition.binding);
  if (
    captured.some(
      (row) =>
        runtimeDigest(row.entry.team.definition.binding) !== firstTeam ||
        options.launch.readModelReadinessAction(options.commandId, row.entry.profile.memberId)
    )
  )
    held();
  const groups = new Map<string, typeof captured>();
  for (const target of captured) {
    if (target.profile.provider !== 'opencode') held();
    const profile = teamModelProbeMechanism(target.profile);
    const key = canonicalManagementValue({
      mechanism: profile,
      providerId: target.profile.nativeOptions.providerId,
      model: target.profile.model,
      effort: teamModelProbeEffort(target.profile),
    });
    groups.set(key, [...(groups.get(key) ?? []), target]);
  }
  const groupCommand = (rows: typeof captured) =>
    `action-probe-${runtimeDigest({
      commandId: options.commandId,
      team: firstTeam,
      members: rows.map((row) => row.entry.profile.memberId),
    })}`;
  const firstCommand = groupCommand(groups.values().next().value!);
  const prepared = options.readiness
    ? captureReadinessPreparation(options.readiness.preparation, {
        kind: 'team',
        owner: options.readiness.owner,
        contextId: options.readiness.preparation.origin.contextId,
        commandId: options.commandId,
        selection: {
          handleId: options.readiness.handleId,
          scope: options.readiness.scope,
          payload,
        },
        workspaces: captured.map((row) => row.profile.cwd),
        targets: captured.map((row) => ({
          workspace: row.profile.cwd,
          providerId:
            row.profile.provider === 'opencode' ? row.profile.nativeOptions.providerId : '',
        })),
        anchorCommandId: firstCommand,
        original: options.management.probes.readPreparation(firstCommand),
        admittedAt,
      })
    : undefined;
  if ((!prepared && !options.nativeSource) || (options.nativeSource && captured.length !== 1))
    held();
  options.nativeSource?.assertCurrent();
  const nativePreparation = options.nativeSource
    ? options.management.probes.readPreparation(firstCommand) : undefined;
  const cutoff = Math.min(
    prepared?.anchor.expiresAt ?? Infinity,
    nativePreparation?.anchor?.expiresAt ?? Infinity,
    ...captured.map(
      (row) => admittedAt + (teamModelProbeMechanism(row.profile).modelProbeTimeoutMs ?? 90000)
    )
  );
  if (Date.now() >= cutoff) held();
  assertMemberModelReadinessFileHandoffsAvailable(captured.map((row) => row.entry));
  for (const target of captured)
    options.launch.attachModelReadiness(
      {
        consumer: {
          memberId: target.entry.profile.memberId,
          actionId: options.commandId,
          actorDigest: options.actorDigest,
          inputDigest,
          binding: target.sourceBinding,
          ...target.sourcePairs,
          configRevision: target.entry.profile.configRevision,
          cutoff,
          admissionOnly: true,
        },
      },
      options.authorized
    );
  let retainedCutoff = Infinity;
  const current = () => {
    try {
      options.assertCurrent();
      options.nativeSource?.assertCurrent();
      return (
        Date.now() < Math.min(cutoff, retainedCutoff) &&
        captured.every((target) => {
          target.launcherSource?.assertCurrent();
          const row = options.launch.readModelReadinessAction(
            options.commandId,
            target.entry.profile.memberId
          );
          const pairs = readMemberProfilePairs(target.entry),
            targetPair = {
              ...target.sourcePairs,
              configurationDigest: target.profileIdentity.digest(target.profile),
              configurationIdentity: target.profileIdentity.identity,
            };
          return (
            row?.admissionOnly === true &&
            row.disposition === 'pending' &&
            row.cutoff === cutoff &&
            row.actorDigest === options.actorDigest &&
            row.inputDigest === inputDigest &&
            runtimeDigest(row.binding) === runtimeDigest(target.sourceBinding) &&
            runtimeDigest(target.entry.binding) === runtimeDigest(target.sourceBinding) &&
            samePairs(row, target.sourcePairs) &&
            samePairs(targetPair, target.targetPairs) &&
            ((managementValuesEqual(target.entry.profile, target.sourceProfile) &&
              samePairs(pairs, target.sourcePairs)) ||
              (managementValuesEqual(target.entry.profile, target.profile) &&
                samePairs(pairs, target.targetPairs)))
          );
        })
      );
    } catch {
      return false;
    }
  };
  // A configured Launch adopts its admitted target profile after this attachment and before
  // preparation. Each launcher captured from the source entry moves to that adopted entry once and
  // keeps every other captured check; a restart still prepares before it adopts.
  const adoptLauncherSources = () => {
    for (const target of captured) {
      if (
        !target.launcherSource ||
        managementValuesEqual(target.sourceProfile, target.profile) ||
        !managementValuesEqual(target.entry.profile, target.profile)
      )
        continue;
      try {
        if (!target.launcherSource.adoptEntryProfile) held();
        target.launcherSource.adoptEntryProfile(target.profile);
      } catch {
        try {
          options.assertCurrent();
          options.nativeSource?.assertCurrent();
        } catch {
          held();
        }
        throw new ActionModelReadinessHeld('launch-readiness-launcher-changed');
      }
    }
  };
  let invoked = false;
  return {
    cutoff,
    inputDigest,
    async prepare() {
      if (invoked) held();
      adoptLauncherSources();
      if (!current()) throw new ActionModelReadinessHeld('launch-readiness-preparation-stale');
      invoked = true;
      const references = new Map<string, PreparedModelReadinessReference>();
      for (const rows of groups.values()) {
        const target = rows[0]!,
          profile = target.profile;
        if (profile.provider !== 'opencode') held();
        const commandId = groupCommand(rows);
        const selection = { payload, targets: rows.map((row) => ({ binding: row.binding })) };
        const fingerprintIdentity = options.management.captureFingerprintIdentity();
        if (
          rows.some(
            (row) =>
              !managementValuesEqual(
                row.profileIdentity.identity.fingerprintKdf,
                fingerprintIdentity.value.fingerprintKdf
              )
          )
        )
          held();
        const identity = await PreparedTeamModelIdentity.prepare({
          purpose: 'team-model-context-v2',
          profiles: rows.map((row) => row.profile),
          context: { commandId, selection, actor: options.actorDigest },
          identity: fingerprintIdentity,
          assertCurrent: () => {
            if (!current()) held();
          },
        });
        identity.assertCurrent();
        const context = identity.fingerprint;
        const selectionDigest = identity.fingerprint;
        const original = options.nativeSource?.original;
        let origin = prepared
          ? originalReadinessSubset(prepared.origin, profile.cwd, profile.nativeOptions.providerId)
          : original?.localModelReadinessOrigin;
        let replayCutoff: number | undefined;
        let anchor =
          prepared?.anchor ??
          (origin && original?.localModelReadinessPreparation
            ? {
                ...original.localModelReadinessPreparation,
                commandId: options.commandId,
                selectionDigest,
                anchorCommandId: firstCommand,
                expiresAt: cutoff,
              }
            : undefined);
        if (origin && !anchor) held();
        if (options.nativeSource && origin && anchor) {
          const readChild = () => options.management.probes.readPreparationContextual(commandId, context);
          const child = readChild();
          const assertOriginal = () => {
            if (!current() || !managementValuesEqual(child, readChild()) ||
                !managementValuesEqual(nativePreparation, options.management.probes.readPreparation(firstCommand)))
              held();
          };
          assertOriginal();
          const childOrigin = child?.localModelReadinessOrigin;
          if (child && (!childOrigin || !child.localModelReadinessPreparation)) held();
          if (child) {
            replayCutoff = child.readinessScope?.cutoff ?? held();
            retainedCutoff = Math.min(retainedCutoff, replayCutoff, child.localModelReadinessPreparation!.expiresAt);
            const { originDigest: _current, expiresAt: _cutoff, ...expected } = anchor;
            const { originDigest: _saved, expiresAt: _savedCutoff, ...retained } = child.localModelReadinessPreparation!;
            if (!managementValuesEqual(expected, retained)) held();
          }
          origin = await protectRetainedReadinessOrigin(
            { ...origin, commandId: options.commandId, selectionDigest }, assertOriginal, childOrigin
          );
          assertOriginal();
          anchor = child?.localModelReadinessPreparation ?? { ...anchor, originDigest: managementDigest(origin) };
        }
        const preparationCutoff = replayCutoff ?? cutoff;
        const reference = await prepareTeamModelReadiness({
          management: options.management,
          profile,
          commandId,
          context,
          cutoff: preparationCutoff,
          isCurrent: current,
          ...(target.launcherSource ? { launcherSource: target.launcherSource } : {}),
          ...(anchor && origin
            ? { prepared: { anchor: replayCutoff === undefined ? { ...anchor, expiresAt: cutoff } : anchor, origin } }
            : {}),
          scope: {
            schemaVersion: 1,
            kind: options.nativeSource ? 'native' : 'team',
            teamBindingDigest: firstTeam,
            actionDigest: runtimeDigest({
              commandId: options.commandId,
              actor: options.actorDigest,
              inputDigest,
            }),
            selectionDigest,
            sourceRevision: runtimeDigest(
              target.entry.team.capture ?? target.entry.team.definition
            ),
            rosterRevision:
              object(payload) && typeof payload.rosterRevision === 'string'
                ? payload.rosterRevision
                : runtimeDigest(target.sourceBinding),
            workspace: profile.cwd,
            cutoff: preparationCutoff,
            destinationKeys: rows.map((row) =>
              runtimeDigest({ launchId: row.binding.runId, memberId: row.entry.profile.memberId })
            ),
          },
        });
        for (const row of rows) references.set(row.entry.profile.memberId, reference);
      }
      if (!current()) held();
      return references;
    },
  };
}

/** Only the original captured native action can use these unchanged source facts for a new Restart. */
export async function captureNativeRestartReadiness(options: {
  management: ReadinessManagement;
  launch: Pick<TeamLaunchOwner, 'readModelReadinessSource'>;
  entry: MemberEntry;
  isCurrent(): boolean;
  cutoff: number;
}) {
  const { entry, management } = options;
  const originalProfile = structuredClone(entry.profile),
    originalBase = structuredClone(entry.baseProfile);
  const selected = memberReadinessSelection(entry);
  const readSource = () => options.launch.readModelReadinessSource(selected);
  const source = readSource();
  if (!source?.reference || !sameReadinessPairs(source.consumer, readMemberProfilePairs(entry)))
    held();
  const reference = source.reference;
  if (entry.profile.provider !== 'opencode') held();
  const providerId = entry.profile.nativeOptions.providerId,
    model = entry.profile.model;
  // Historical source facts survive only monotonic retirement by the admitted action.
  let retired = source.consumer.disposition === 'retired';
  const sameSource = (latest: ReturnType<typeof readSource>) => {
    if (
      !latest ||
      (retired && latest.consumer.disposition !== 'retired') ||
      (latest.consumer.disposition !== source.consumer.disposition &&
        latest.consumer.disposition !== 'retired') ||
      !managementValuesEqual(source, {
        ...latest,
        consumer: { ...latest.consumer, disposition: source.consumer.disposition },
      })
    )
      return false;
    if (latest.consumer.disposition === 'retired') retired = true;
    return true;
  };
  let observingRead = false;
  const current = () =>
    (observingRead || options.isCurrent()) &&
    Date.now() < options.cutoff &&
    managementValuesEqual(entry.profile, originalProfile) &&
    managementValuesEqual(entry.baseProfile, originalBase) &&
    runtimeDigest(selected.binding) === runtimeDigest(entry.binding) &&
    (observingRead ||
      (sameReadinessPairs(source.consumer, readMemberProfilePairs(entry)) &&
        sameSource(readSource())));
  const readOriginal = () =>
    management.probes.readRetainedProbe(reference.commandId, reference.context);
  const initial = readOriginal();
  const mechanism = teamModelProbeMechanism(entry.profile);
  if (mechanism.provider !== 'opencode') held();
  const profile = {
    ...mechanism,
    profileId: initial.profileId,
    configRevision: initial.configRevision,
  };
  const provenance = RetainedOpenCodeProbeOriginal.captureHistorical(
    profile,
    initial,
    readOriginal,
    current
  );
  const assertCurrent = () => provenance.assertCurrent();
  const target =
    initial.selectionFingerprintKdf === undefined
      ? undefined
      : await management.prepareProfileTarget(profile, assertCurrent);
  assertCurrent();
  if (
    (target && !managementValuesEqual(target.fingerprintKdf, initial.selectionFingerprintKdf)) ||
    management.readinessTarget(profile, initial).selectionDigest !== initial.selectionDigest
  )
    held();
  const mechanismDigest = target?.mechanismDigest ?? modelReadinessMechanismDigest(profile);
  if (
    mechanismDigest !== reference.mechanismDigest ||
    (initial.readinessScope && initial.readinessScope.mechanismDigest !== mechanismDigest)
  )
    held();
  const prepared = await prepareRetainedOpenCodeProbeAccount({
    profile,
    input: initial,
    original: initial,
    readOriginal,
    provenance,
    ...(target ? { target } : {}),
    isCurrent: current,
    assertOperationOriginal: assertCurrent,
  });
  assertCurrent();
  const read = () =>
    management.probes.readReadinessProvenance(reference, (saved) => {
      if (
        !current() ||
        saved.providerId !== providerId ||
        !sameCapturedModel(profile, providerId, saved.modelId, model) ||
        saved.effort !== profile.variant
      )
        held();
      const policy = saved.localModelReadinessOrigin
        ? captureOpenCodeReadinessOrigin(
            saved.localModelReadinessOrigin,
            profile,
            providerId,
            current,
            prepared.account?.readinessOrigin
          )
        : undefined;
      const account =
        saved.readiness ||
        saved.readinessScope?.accountDigest !== undefined ||
        saved.nativeFileKeyWitness !== undefined
          ? captureOpenCodeProbeAccount(
              profile,
              saved,
              current,
              saved,
              undefined,
              prepared.fileKey,
              prepared.account
            )
          : undefined;
      if (saved.nativeFileKeyWitness !== undefined && !account) held();
      return {
        target: management.readinessTarget(profile, saved),
        originCurrent: current() && (policy?.isCurrent() ?? true) && (account?.isCurrent() ?? true),
        ...(account ? { accountDigest: account.digest } : {}),
      };
    });
  const readCurrent = () => {
    if (observingRead) held();
    provenance.assertCurrent();
    let observed: ReturnType<typeof read> | undefined;
    // This private reader only inspects retained source/account metadata. Repeated
    // callbacks share one original observation; no await or allocation enters it.
    observingRead = true;
    try {
      provenance.assertCurrent(() => (observed = read()));
    } finally {
      observingRead = false;
      provenance.assertCurrent();
    }
    return observed ?? held();
  };
  const original = readCurrent();
  if (!managementValuesEqual(initial, original) || !managementValuesEqual(source, readSource()))
    held();
  return {
    reference,
    original,
    assertCurrent() {
      readCurrent();
    },
  };
}
