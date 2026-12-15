import type { MemberActionAdmission } from './nativeMemberActionAdmission.js';
import { runtimeDigest as digest } from '../runtime/identity.js';
import { RuntimeOwnerError } from '../runtime/contracts.js';
import { sameProfileDigestPair, validProfileDigestPairs } from '../management/commandIdentity.js';
import { managementValuesEqual } from '../management/identity.js';
import {
  adoptMemberProfiles,
  prepareMemberProfile,
  readMemberProfileOriginal,
  readMemberProfilePairs,
} from './createMemberEntry.js';
import { captureRuntimeControlAuthority } from './runtimeControlAuthority.js';
import { assertCapturedRosterCurrent } from './teamRoster.js';
import type { MemberEntry } from './MemberEntry.js';
import type { RuntimeBinding } from '../runtime/contracts.js';
import type { RuntimeOwner } from '../runtime/RuntimeOwner.js';
import type { TeamLaunchOwner } from '../team-launch/TeamLaunchOwner.js';
import type { ExpectedLaunchMember } from '../team-launch/contracts.js';
import { transitionRuntimeMember } from './transitionRuntimeMember.js';
import type { createLaunchMemberActions, MemberActionInput } from '../team-launch/memberActions.js';
import {
  attachMemberModelReadiness,
  captureActionModelReadiness,
  captureNativeRestartReadiness,
  assertMemberModelReadinessFileHandoffsAvailable,
  assertPreparedMemberModelReadiness,
  installMemberModelReadinessFileKey,
  settleMemberModelReadinessFileHandoff,
} from './prepareTeamModelReadiness.js';
import type {
  LocalModelReadinessAction,
  PreparedModelReadinessReference,
} from './prepareTeamModelReadiness.js';
import type { TeamProbeManagement } from './captureTeamProbePreparation.js';
import type { ReadinessManagement } from './PreparedModelReadinessSource.js';
import { teamModelProbeMechanism } from './teamLaunchModelProbe.js';
import { captureInitialRuntimeRestart } from './PreparedModelReadinessSource.js';
import type { RuntimeLauncherSourceOriginal } from './captureRuntimeProcessOrigin.js';

type Launch = Pick<
  TeamLaunchOwner,
  | 'read'
  | 'startMember'
  | 'readModelReadinessAction'
  | 'readModelReadiness'
  | 'assertOpeningOriginal'
  | 'readModelReadinessSource'
  | 'attachModelReadiness'
  | 'retireModelReadiness'
  | 'abandonPreparation'
> & {
  memberActions(): ReturnType<typeof createLaunchMemberActions>;
};
export function parseMemberAction(commandId: string, raw: unknown): MemberActionInput {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new RuntimeOwnerError('invalid');
  const row = raw as Record<string, unknown>;
  if (
    Object.keys(row).some(
      (k) =>
        ![
          'launchId',
          'rosterRevision',
          'memberId',
          'expectedGeneration',
          'action',
          'expectedFailedAttemptId',
        ].includes(k)
    )
  )
    throw new RuntimeOwnerError('invalid');
  for (const value of [commandId, row.launchId, row.rosterRevision, row.memberId])
    if (typeof value !== 'string' || !value || value.length > 256 || value.includes('\0'))
      throw new RuntimeOwnerError('invalid');
  if (
    row.expectedGeneration !== null &&
    (typeof row.expectedGeneration !== 'string' ||
      !row.expectedGeneration ||
      row.expectedGeneration.length > 256 ||
      row.expectedGeneration.includes('\0'))
  )
    throw new RuntimeOwnerError('invalid');
  if (row.action !== 'restart' && row.action !== 'skip') throw new RuntimeOwnerError('invalid');
  if (
    row.expectedFailedAttemptId !== undefined &&
    (row.action !== 'restart' ||
      typeof row.expectedFailedAttemptId !== 'string' ||
      !row.expectedFailedAttemptId ||
      row.expectedFailedAttemptId.length > 256 ||
      row.expectedFailedAttemptId.includes('\0'))
  )
    throw new RuntimeOwnerError('invalid');
  return {
    commandId,
    launchId: row.launchId as string,
    rosterRevision: row.rosterRevision as string,
    memberId: row.memberId as string,
    expectedGeneration: row.expectedGeneration as string | null,
    action: row.action,
    ...(row.expectedFailedAttemptId === undefined
      ? {}
      : { expectedFailedAttemptId: row.expectedFailedAttemptId as string }),
  };
}
/** Exact current captured member only. The current wrapper is retained for existing launch callbacks. */
export async function executeMemberAction(
  options: {
    actions?: ReturnType<typeof createLaunchMemberActions>;
    /** Trusted native admission only; never parsed from operation payload. */
    admission?: MemberActionAdmission;
    entry: MemberEntry;
    launch: Launch;
    runtime: RuntimeOwner;
    modelReadiness?: TeamProbeManagement & ReadinessManagement;
    captureLauncherSource?(entry: MemberEntry): RuntimeLauncherSourceOriginal;
    principalId: string;
    admittedAt?: number;
    assertWriter(): void;
    isSealed(): boolean;
    /** Actual Team lifecycle guard + exact captured worktree/private configuration checks; not member dispatch. */
    assertNewWorkAllowed(entry: MemberEntry): void;
    verifyNewWorkAllowed(entry: MemberEntry): Promise<void>;
    rekey(before: RuntimeBinding, entry: MemberEntry): void;
  },
  operation: 'prepare' | 'execute',
  commandId: string,
  raw: unknown,
  readiness?: LocalModelReadinessAction
) {
  const input = parseMemberAction(commandId, raw),
    { entry, launch } = options;
  if (readiness && (operation !== 'execute' || input.action !== 'restart' || options.admission))
    throw new RuntimeOwnerError('invalid');
  options.assertWriter();
  if (options.isSealed()) throw new RuntimeOwnerError('hold');
  if (options.admission) options.admission.assertRosterCurrent();
  else assertCapturedRosterCurrent(entry.team);
  const actions = options.admission?.actions ?? options.actions ?? launch.memberActions();
  const authorityRevision = options.admission
    ? undefined
    : entry.team.owner.withLaunchAuthority(options.principalId, 'control', (revision) => revision);
  const assertGrant =
    options.admission?.assertCurrent ??
    (() => {
      options.assertWriter();
      if (options.isSealed()) throw new RuntimeOwnerError('hold');
      assertCapturedRosterCurrent(entry.team);
      entry.team.owner.withLaunchAuthority(options.principalId, 'control', (revision) => {
        if (revision !== authorityRevision) throw new RuntimeOwnerError('forbidden');
      });
    });
  assertGrant();
  // A lookup is always a distinct read route. Duplicate control itself remains effect-free.
  const known = actions.lookup(commandId);
  if (known && digest(known.input) !== digest(input)) throw new RuntimeOwnerError('conflict');
  if (known && (operation === 'prepare' || known.phase !== 'prepared'))
    return Promise.resolve(known);
  if (operation === 'execute' && !known) throw new RuntimeOwnerError('conflict');
  const source = actions.source(input.memberId),
    sourceBinding = structuredClone(entry.binding),
    sourcePairs = readMemberProfilePairs(entry),
    sourceProfile = structuredClone(entry.profile),
    admittedAt = options.admittedAt ?? Date.now();
  if (
    input.launchId !== sourceBinding.runId ||
    input.memberId !== sourceBinding.memberId ||
    input.expectedGeneration !== sourceBinding.generation ||
    digest(source.binding) !== digest(sourceBinding) ||
    !validProfileDigestPairs(source) ||
    !sameProfileDigestPair(
      source.configurationDigest,
      source.configurationIdentity,
      sourcePairs.configurationDigest,
      sourcePairs.configurationIdentity
    ) ||
    !sameProfileDigestPair(
      source.baseConfigurationDigest,
      source.baseConfigurationIdentity,
      sourcePairs.baseConfigurationDigest,
      sourcePairs.baseConfigurationIdentity
    ) ||
    source.runtimeGeneration !== entry.profile.generation
  )
    throw new RuntimeOwnerError('conflict');
  const originalProvider = entry.provider,
    originalEndpoint = entry.endpoint;
  const profile = structuredClone(entry.profile);
  if (input.action === 'restart') profile.generation++;
  if (!Number.isSafeInteger(profile.generation)) throw new RuntimeOwnerError('hold');
  const binding =
    input.action === 'skip'
      ? sourceBinding
      : {
          ...sourceBinding,
          generation: `restart-${digest({ commandId, sourceBinding })}`,
        };
  const preparing = () => {
    assertGrant();
    if (
      !managementValuesEqual(entry.profile, sourceProfile) ||
      !managementValuesEqual(entry.binding, sourceBinding) ||
      !managementValuesEqual(actions.source(input.memberId), source) ||
      !managementValuesEqual(readMemberProfilePairs(entry), sourcePairs)
    )
      throw new RuntimeOwnerError('conflict');
    const action = actions.lookup(commandId);
    if (
      known
        ? !action ||
          !managementValuesEqual(action.input, known.input) ||
          !managementValuesEqual(action.actor, known.actor) ||
          !managementValuesEqual(action.source, known.source) ||
          !managementValuesEqual(action.selected, known.selected)
        : action !== null
    )
      throw new RuntimeOwnerError('conflict');
  };
  const change =
    input.action === 'restart'
      ? await prepareMemberProfile({
          entry,
          profile,
          binding,
          assertPreparationCurrent: preparing,
          readOriginal: () => readMemberProfileOriginal(entry),
          ...(known
            ? {
                readRetainedTarget: () => {
                  preparing();
                  const target = actions.lookup(commandId)!.selected;
                  if (!target.configurationDigest || !target.baseConfigurationDigest)
                    throw new RuntimeOwnerError('hold');
                  return {
                    configurationDigest: target.configurationDigest,
                    ...(target.configurationIdentity
                      ? { configurationIdentity: target.configurationIdentity }
                      : {}),
                    baseConfigurationDigest: target.baseConfigurationDigest,
                    ...(target.baseConfigurationIdentity
                      ? { baseConfigurationIdentity: target.baseConfigurationIdentity }
                      : {}),
                  };
                },
              }
            : {}),
        })
      : undefined;
  preparing();
  const selected: ExpectedLaunchMember = {
    ...source,
    binding,
    runtimeGeneration: profile.generation,
    ...(change ? change.pairs : sourcePairs),
    skipped: input.action === 'skip',
  };
  if (input.action === 'restart') delete selected.restore;
  const config = change?.config ?? { ...entry.config, generation: profile.generation };
  if (operation === 'prepare') {
    assertGrant();
    if (input.action === 'restart') options.assertNewWorkAllowed(entry);
    if (input.expectedFailedAttemptId !== undefined) {
      const prepareFailed = () => {
        // The same control fence covers the fresh readiness observation and new admission.
        const observed = launch.read(),
          member = observed.members.find((candidate) => candidate.memberId === input.memberId);
        if (
          observed.launchId !== input.launchId ||
          observed.rosterRevision !== input.rosterRevision ||
          !member ||
          member.binding?.generation !== input.expectedGeneration ||
          member.attempt.attemptId !== input.expectedFailedAttemptId ||
          member.attempt.status !== 'failed' ||
          member.attempt.noAllocation
        )
          throw new RuntimeOwnerError('conflict');
        return actions.prepare(input, selected).record;
      };
      return Promise.resolve(
        options.admission
          ? options.admission.journalAuthority.authorized('control', prepareFailed)
          : entry.team.owner.withLaunchAuthority(options.principalId, 'control', prepareFailed)
      );
    }
    return Promise.resolve(actions.prepare(input, selected).record);
  }
  const assertOriginal =
    options.admission?.captureTarget(entry) ??
    captureRuntimeControlAuthority({
      entry,
      principalId: options.principalId,
      assertWriter: options.assertWriter,
      isSealed: options.isSealed,
    });
  const current = () => {
    assertGrant();
    assertOriginal();
    if (
      !managementValuesEqual(entry.profile, sourceProfile) ||
      !managementValuesEqual(readMemberProfilePairs(entry), sourcePairs) ||
      digest(entry.binding) !== digest(sourceBinding)
    )
      throw new RuntimeOwnerError('conflict');
  };
  const isCurrent = () => {
    try {
      current();
      return true;
    } catch {
      return false;
    }
  };
  const authorized = options.admission
    ? <T>(operation: () => T) =>
        options.admission!.journalAuthority.authorized('control', operation)
    : undefined;
  const actorDigest = digest(known!.actor);
  const readinessPayload = structuredClone(raw);
  let prepared: ReturnType<typeof captureActionModelReadiness> | undefined;
  let prepareNativeSource: (() => Promise<void>) | undefined;
  let nativeSourcePrepared = false;
  let initialRestart: Awaited<ReturnType<typeof captureInitialRuntimeRestart>>;
  let reference: PreparedModelReadinessReference | undefined;
  if (entry.profile.provider === 'opencode' && input.action === 'restart') {
    if (profile.provider !== 'opencode') throw new RuntimeOwnerError('hold');
    const capture = (
      management: TeamProbeManagement & ReadinessManagement,
      nativeSource?: Awaited<ReturnType<typeof captureNativeRestartReadiness>>
    ) =>
      captureActionModelReadiness({
        management,
        launch,
        targets: [{ entry, profile, binding, profileIdentity: change!.profileIdentity }],
        commandId,
        payload: readinessPayload,
        actorDigest,
        admittedAt,
        ...(options.captureLauncherSource
          ? { captureLauncherSource: options.captureLauncherSource }
          : {}),
        ...(readiness ? { readiness } : {}),
        ...(nativeSource ? { nativeSource } : {}),
        ...(authorized ? { authorized } : {}),
        assertCurrent: current,
      });
    if (options.admission) {
      const cutoff = admittedAt + (teamModelProbeMechanism(profile).modelProbeTimeoutMs ?? 90000);
      prepareNativeSource = async () => {
        if (nativeSourcePrepared) return;
        current();
        if (authorized)
          initialRestart = await captureInitialRuntimeRestart({
            launch,
            entry,
            input,
            actorDigest,
            profile,
            binding,
            profileIdentity: change!.profileIdentity,
            assertCurrent: current,
            authorized,
          });
        current();
        if (initialRestart) {
          nativeSourcePrepared = true;
          return;
        }
        if (!options.modelReadiness) throw new RuntimeOwnerError('hold');
        const management = options.modelReadiness;
        if (Date.now() >= cutoff) throw new RuntimeOwnerError('hold');
        const nativeSource = await captureNativeRestartReadiness({
          management,
          launch,
          entry,
          isCurrent,
          cutoff,
        });
        current();
        if (Date.now() >= cutoff) throw new RuntimeOwnerError('hold');
        prepared = capture(management, nativeSource);
        nativeSourcePrepared = true;
      };
    } else {
      if (!options.modelReadiness) throw new RuntimeOwnerError('hold');
      prepared = capture(options.modelReadiness);
    }
  } else if (entry.profile.provider === 'opencode') launch.retireModelReadiness(input.memberId);
  const cancelOriginalPreparation = async () => {
    if (entry.profile.provider === 'opencode' && options.modelReadiness)
      await options.modelReadiness.probes.cancelTeamPreparations(
        digest(entry.team.definition.binding),
        undefined,
        digest({ launchId: sourceBinding.runId, memberId: input.memberId })
      );
  };
  let selectedAuthority: (() => void) | undefined;
  const assertSelectedCurrent = () => {
    assertGrant();
    if (!selectedAuthority) throw new RuntimeOwnerError('hold');
    selectedAuthority();
    options.assertNewWorkAllowed(entry);
  };
  const assertSelectedReference = () => {
    assertSelectedCurrent();
    if (!reference || !options.modelReadiness) throw new RuntimeOwnerError('hold');
    assertPreparedMemberModelReadiness({
      management: options.modelReadiness,
      profile: entry.profile,
      prepared: reference,
      isCurrent: () => {
        try {
          assertSelectedCurrent();
          return true;
        } catch {
          return false;
        }
      },
    });
  };
  return transitionRuntimeMember({
    input,
    sourceBinding,
    selected,
    actions,
    runtime: options.runtime,
    abandonPreparation() {
      assertGrant();
      assertOriginal();
      launch.abandonPreparation(input.memberId);
    },
    assertOriginalAuthority() {
      assertGrant();
      assertOriginal();
    },
    assertNewWorkAllowed() {
      assertGrant();
      options.assertNewWorkAllowed(entry);
    },
    async verifyNewWorkAllowed() {
      await options.verifyNewWorkAllowed(entry);
      // The existing transition flight is registered before this first continuation, still before Stop.
      if (prepareNativeSource && !nativeSourcePrepared) await prepareNativeSource();
    },
    ...(prepared || prepareNativeSource
      ? {
          async prepareSelected() {
            if (initialRestart) return;
            if (!prepared) throw new RuntimeOwnerError('hold');
            reference = (await prepared.prepare()).get(input.memberId);
            if (!reference) throw new RuntimeOwnerError('hold');
          },
        }
      : {}),
    async retireUnallocated() {
      if (originalProvider) return false;
      originalEndpoint?.revoke();
      await originalEndpoint?.close();
      await cancelOriginalPreparation();
      return true;
    },
    async retireOriginal() {
      if (originalProvider && !(await originalProvider.cleanup())) return false;
      originalEndpoint?.revoke();
      await originalEndpoint?.close();
      await cancelOriginalPreparation();
      return true;
    },
    installSelected(publish) {
      assertGrant();
      // Physical old closure and endpoint revocation precede replacing these captured fields.
      const adopt = (selection: MemberEntry['selection']) => {
        if (!selection) throw new RuntimeOwnerError('hold');
        entry.profile = profile;
        entry.binding = binding;
        entry.delivery = { ...entry.delivery, ...binding };
        entry.config = config;
        entry.selection = selection;
        const member = entry.team.definition.members.find((m) => m.memberId === input.memberId)!;
        member.delivery = entry.delivery;
        member.launchPolicy = input.action === 'skip' ? 'skip' : 'launch';
        delete entry.provider;
        delete entry.endpoint;
        delete entry.endpointExpiresAtMs;
        options.rekey(sourceBinding, entry);
      };
      if (change)
        adoptMemberProfiles({
          changes: [change],
          assertCurrent: assertGrant,
          publish: (inside) => publish(inside),
          readOriginal: readMemberProfileOriginal,
          adopt(_change, selection) {
            adopt(selection);
          },
        });
      else {
        current();
        publish(() => {
          assertGrant();
          const original = readMemberProfileOriginal(entry);
          if (!managementValuesEqual(original.pairs, sourcePairs))
            throw new RuntimeOwnerError('hold');
          adopt(original.selection);
          readMemberProfilePairs(entry);
        });
      }
      selectedAuthority =
        options.admission?.captureTarget(entry) ??
        captureRuntimeControlAuthority({
          entry,
          principalId: options.principalId,
          assertWriter: options.assertWriter,
          isSealed: options.isSealed,
        });
      if (prepared) {
        if (!reference) throw new RuntimeOwnerError('hold');
        assertMemberModelReadinessFileHandoffsAvailable([entry]);
        assertSelectedReference();
        attachMemberModelReadiness({
          launch,
          entry,
          reference: reference.reference,
          commandId,
          actorDigest,
          inputDigest: prepared.inputDigest,
          cutoff: prepared.cutoff,
          ...(authorized ? { authorized } : {}),
        });
      }
      if (initialRestart) {
        selectedAuthority();
        initialRestart.attach();
      }
    },
    startSelected() {
      assertSelectedCurrent();
      let handoff: ReturnType<typeof installMemberModelReadinessFileKey> = undefined;
      let hostIncarnation: string | undefined;
      try {
        if (reference) {
          assertMemberModelReadinessFileHandoffsAvailable([entry]);
          assertSelectedReference();
          const { configurationDigest, configurationIdentity } = readMemberProfilePairs(entry);
          const selected = launch.readModelReadiness({
            binding: entry.binding,
            configRevision: entry.profile.configRevision,
            configurationDigest,
            ...(configurationIdentity ? { configurationIdentity } : {}),
          });
          if (digest(selected.reference ?? null) !== digest(reference.reference))
            throw new RuntimeOwnerError('hold');
          hostIncarnation = selected.attempt.hostIncarnation;
          handoff = installMemberModelReadinessFileKey({
            launch,
            entry,
            prepared: reference,
            expectedAttemptId: selected.attempt.attemptId,
            hostIncarnation,
            assertCurrent: assertSelectedCurrent,
          });
        }
        return launch.startMember(
          input.memberId,
          assertSelectedCurrent,
          input.commandId,
          options.admission?.journalAuthority.authorized
        );
      } finally {
        if (hostIncarnation)
          settleMemberModelReadinessFileHandoff({
            launch,
            entry,
            handoff,
            hostIncarnation,
            assertCurrent: assertSelectedCurrent,
          });
      }
    },
  });
}
