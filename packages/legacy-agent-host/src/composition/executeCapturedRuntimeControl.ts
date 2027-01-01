import { z } from 'zod';
import { RuntimeOwnerError } from '../runtime/contracts.js';
import { runtimeDigest } from '../runtime/identity.js';
import { managementValuesEqual } from '../management/identity.js';
import { readMemberProfileOriginal, readMemberProfilePairs } from './createMemberEntry.js';
import { sameRuntimeTeam } from './sameRuntimeTeam.js';
import { stopLeadRestart } from './executeLeadSettingsRestart.js';
import { selectedLaunchConfiguration } from './launchConfiguration.js';
import {
  attachMemberModelReadiness,
  captureActionModelReadiness,
  capturePreparedModelReference,
  inspectMemberModelReadiness,
  prepareMemberModelReadiness,
  assertMemberModelReadinessFileHandoffsAvailable,
  assertPreparedMemberModelReadiness,
  installMemberModelReadinessFileKey,
  settleMemberModelReadinessFileHandoff,
  type LocalModelReadinessAction,
  type PreparedModelReadinessReference,
} from './prepareTeamModelReadiness.js';
import { attachInitialRuntimeModelAdmission } from './PreparedModelReadinessSource.js';
import type { ReadinessManagement } from './PreparedModelReadinessSource.js';
import type { TeamProbeManagement } from './captureTeamProbePreparation.js';
import { assertRuntimeWorktree } from './runtimeWorktreeCapture.js';
import { captureRuntimeControlAuthority } from './runtimeControlAuthority.js';
import { captureTeamAccountRead } from './captureTeamAccountRead.js';
import { readCapturedTeamModelReadiness } from './TeamLaunchComposition.js';
import { resolveRuntimeControlEntry } from './resolveRuntimeControlEntry.js';
import { readRemovedMemberStop } from './readRemovedMemberStop.js';
import { checkCapturedPromptOperation } from './checkCapturedPromptOperation.js';
import { checkRuntimeRecoveryEffects } from './checkRuntimeRecoveryEffects.js';
import { boundProductCommandReceipt } from '../team/boundProductCommandReceipt.js';
import { interactionPreviewInput } from './HostInteractionControls.js';
import {
  runtimeMember as member,
  runtimeControlId as id,
  runtimeActivityCursor as activityCursor,
  runtimeInteraction as interaction,
  runtimeReadWithPromptProof,
  runtimeRecoverySend,
} from './runtimeControlValues.js';
import { decodeActivityCursor } from './runtimeActivityProjection.js';
import { rejectedChange, restoreMemberSession } from './restoreMemberSession.js';
import { readMemberCheckpoints } from './readMemberCheckpoints.js';
import { closeLaunchResumeOnStop, settleLaunchResumeRefusal } from './prepareLaunchResume.js';
import { releaseStopped } from './releaseStopped.js';
import type { HostInteractionControls } from './HostInteractionControls.js';
import type { HostedTeam, MemberEntry, RuntimeMemberObservation } from './MemberEntry.js';
import type { RuntimeOwner } from '../runtime/RuntimeOwner.js';
import type { TeamLaunchOwner } from '../team-launch/TeamLaunchOwner.js';
import type { RuntimeBinding, RuntimeSessionRecord } from '../runtime/contracts.js';
import type {
  RuntimeActivityCursor,
  RuntimeActivityFeed,
  RuntimeActivitySnapshot,
} from '../runtime/activityContracts.js';
import type { JsonValue } from '../contracts.js';
import type { RuntimeLauncherSourceOriginal } from './captureRuntimeProcessOrigin.js';

/** Existing captured member controls; the coordinator retains registry and lifecycle ownership. */
export async function executeCapturedRuntimeControl(
  options: {
    teams: ReadonlyMap<string, HostedTeam>;
    capturedTeams: ReadonlyMap<string, HostedTeam>;
    entries: ReadonlyMap<string, MemberEntry>;
    readObservations?(teamId: string): readonly RuntimeMemberObservation[];
    readActiveTeam?(teamId: string): HostedTeam | undefined;
    prepareSelected?(input: {
      teamId: string;
      launchId: string;
      memberIds: string[];
      assertPreparationCurrent(): void;
      onPrepared?(entries: readonly MemberEntry[]): void;
    }): Promise<unknown>;
    launches: ReadonlyMap<string, TeamLaunchOwner>;
    retainedLaunches: ReadonlyMap<string, { team: HostedTeam; launch: TeamLaunchOwner }>;
    modelReadiness?: TeamProbeManagement & ReadinessManagement;
    captureLauncherSource?(entry: MemberEntry): RuntimeLauncherSourceOriginal;
    runtime: RuntimeOwner;
    interactionControls: HostInteractionControls;
    principalId: string;
    hostIncarnation: string;
    isSealed(): boolean;
    assertWriter(): void;
    kick(): void;
    dispatchSettled(binding: RuntimeBinding): Promise<void> | undefined;
    closeEndpoint(entry: MemberEntry): Promise<void>;
    rekey(previous: RuntimeBinding, entry: MemberEntry): void;
    projection(
      entry: MemberEntry | RuntimeMemberObservation,
      record: RuntimeSessionRecord | undefined,
      binding?: RuntimeBinding
    ): JsonValue;
    activityProjection(
      entry: MemberEntry | RuntimeMemberObservation,
      source: RuntimeActivityFeed | RuntimeActivitySnapshot,
      requested?: RuntimeActivityCursor
    ): JsonValue;
  },
  teamId: string,
  operation: string,
  raw: unknown,
  commandId?: string,
  readiness?: LocalModelReadinessAction
): Promise<JsonValue> {
  const admittedAt = Date.now();
  if (options.isSealed()) throw new RuntimeOwnerError('hold');
  if (readiness && operation !== 'open') throw new RuntimeOwnerError('invalid');
  if (operation === 'approval.settings.read' || operation === 'approval.settings.update')
    return options.interactionControls.executeSettings(options.teams.get(teamId), operation, raw);
  const parsed =
    operation === 'recovery.send'
      ? runtimeRecoverySend.parse(raw)
      : operation === 'interaction.preview.read'
      ? interactionPreviewInput.parse(raw)
      : operation === 'checkpoints.read'
        ? member.extend({ expectedGeneration: id }).strict().parse(raw)
        : operation === 'restore'
          ? member
              .extend({
                reference: z.string().regex(/^cp1-[a-f0-9]{64}$/),
                expectedGeneration: id,
                resumeId: id.optional(),
              })
              .strict()
              .parse(raw)
          : operation === 'interrupt'
            ? member.extend({ inputId: id }).strict().parse(raw)
            : operation === 'interaction'
              ? interaction.parse(raw)
              : operation === 'checkpoint'
                ? member.extend({ checkpointId: id }).strict().parse(raw)
                : operation === 'activity.feed'
                  ? member.extend({ cursor: activityCursor }).strict().parse(raw)
                  : operation === 'read'
                    ? runtimeReadWithPromptProof.parse(raw)
                    : member.parse(raw);
  const readSelectedTeam = () =>
    options.capturedTeams.get(teamId) ?? options.readActiveTeam?.(teamId);
  const selectedTeam = readSelectedTeam();
  const assertSelectedTeam = () => {
    if (parsed.expectedGeneration === undefined && readSelectedTeam() !== selectedTeam)
      throw new RuntimeOwnerError('hold');
  };
  if (operation === 'stop')
    stopLeadRestart(options.runtime, teamId, parsed.memberId, parsed.expectedGeneration);
  const entries = [...(options.readObservations?.(teamId) ?? options.entries.values())];
  let original: MemberEntry | RuntimeMemberObservation;
  try {
    original = resolveRuntimeControlEntry<MemberEntry | RuntimeMemberObservation>({
      entries,
      capturedTeam: selectedTeam,
      teamId,
      operation,
      parsed,
      principalId: options.principalId,
      assertWriter: options.assertWriter,
    });
  } catch (error) {
    if (operation !== 'stop') throw error;
    return readRemovedMemberStop({ ...options, entries, teamId, parsed }, error);
  }
  if ('assertOriginal' in original) original.assertOriginal();
  assertSelectedTeam();
  if (operation === 'open' || operation === 'restore' || operation === 'dispatch') {
    const authority = captureRuntimeControlAuthority({
      entry: original,
      principalId: options.principalId,
      assertWriter: options.assertWriter,
      isSealed: options.isSealed,
      restore: operation === 'restore',
    });
    const continuation = captureRuntimePreparationContinuation(original, () => {
      authority();
      assertSelectedTeam();
    });
    continuation.assertCurrent();
    if (options.prepareSelected) {
      try {
        await options.prepareSelected({
          teamId,
          launchId: original.binding.runId,
          memberIds: [original.profile.memberId],
          assertPreparationCurrent: continuation.assertCurrent,
          onPrepared: continuation.onPrepared,
        });
      } finally {
        continuation.close();
      }
      continuation.assertInstalled(options.entries.get(runtimeDigest(original.binding)));
    } else if (!('profileIdentity' in original)) throw new RuntimeOwnerError('hold');
    continuation.assertCurrent();
  }
  const qualified = options.entries.get(runtimeDigest(original.binding));
  if (
    qualified &&
    (qualified.team.owner !== original.team.owner ||
      !managementValuesEqual(qualified.binding, original.binding) ||
      Object.entries(original.profile).some(
        ([key, value]) => !managementValuesEqual(Reflect.get(qualified.profile, key), value)
      ))
  )
    throw new RuntimeOwnerError('hold');
  const entry = qualified ?? original;
  if (operation === 'interaction.preview.read') {
    return { ...options.interactionControls.preview(original, raw, qualified) };
  }
  const readOnly =
    operation === 'read' || operation === 'checkpoints.read' || operation.startsWith('activity.');
  const assertAuthority = readOnly
    ? undefined
    : captureRuntimeControlAuthority({
        entry,
        principalId: options.principalId,
        assertWriter: () => options.assertWriter(),
        isSealed: () => options.isSealed(),
        restore: operation === 'restore',
      });
  assertAuthority?.();
  if (operation === 'recovery.send') {
    if (!commandId || entry.profile.provider !== 'opencode' || !('profileIdentity' in entry))
      throw new RuntimeOwnerError('forbidden');
    const request = runtimeRecoverySend.parse(raw), observed = options.runtime.readSession(entry.binding);
    const record = observed.record;
    const matching = record?.inputs.filter(input => input.intent.inputId === request.inputId) ?? [];
    if (!observed.attached || matching.length !== 1 || matching[0]!.intent.messageId !== request.sourceMessageId)
      throw new RuntimeOwnerError('hold');
    const failed = matching[0]!;
    const member = entry.team.connection.readRoster().members.find(value => value.memberId === entry.binding.memberId);
    if (!member || member.name !== entry.team.owner.connect(entry.profile.principalId).readRoster().members
      .find(value => value.memberId === entry.binding.memberId)?.name) throw new RuntimeOwnerError('hold');
    const command = { commandId, operation: 'message.send' as const,
      payload: { to: member.name, text: request.text, messageId: commandId, actionMode: 'do' as const } };
    const prior = entry.team.connection.lookup(commandId, command);
    if (!prior || !['completed', 'rejected'].includes(prior.phase)) {
      const proof = checkRuntimeRecoveryEffects({ entry, record, runtime: options.runtime,
        hostIncarnation: options.hostIncarnation, inputId: request.inputId,
        assertReadCurrent: () => { assertAuthority?.(); } });
      if (proof.effects !== 'none' || proof.sourceMessageId !== request.sourceMessageId)
        throw new RuntimeOwnerError('hold');
    }
    assertAuthority?.();
    const receipt = entry.team.owner.executeRuntimeRecovery({ principalId: options.principalId,
      actorPrincipalId: entry.profile.principalId, failed, command,
      assertCurrent: () => { assertAuthority?.(); } });
    options.kick();
    return boundProductCommandReceipt(receipt);
  }
  if (operation === 'checkpoints.read') return { ...readMemberCheckpoints(entry, options.runtime) };
  if (operation === 'restore') {
    if (!('profileIdentity' in entry)) throw new RuntimeOwnerError('hold');
    readMemberProfilePairs(entry);
    await assertRuntimeWorktree(entry);
    assertAuthority?.();
    if (!commandId) throw new RuntimeOwnerError('invalid');
    const input = member
      .extend({
        reference: z.string().regex(/^cp1-[a-f0-9]{64}$/),
        expectedGeneration: id,
        resumeId: id.optional(),
      })
      .strict()
      .parse(raw);
    const launch = options.launches.get(teamId)!;
    launch.requestResumeMember(input.resumeId, {
      memberId: input.memberId,
      sourceGeneration: input.expectedGeneration,
      reference: input.reference,
      commandId,
    });
    let restored: Awaited<ReturnType<typeof restoreMemberSession>>;
    try {
      restored = await restoreMemberSession({
        entry,
        runtime: options.runtime,
        launch,
        commandId,
        reference: input.reference,
        expectedGeneration: input.expectedGeneration,
        ...(rejectedChange(entry, options.runtime) ? { returnFromFailed: true } : {}),
        assertAuthority,
        rekey: options.rekey,
      });
    } catch (error) {
      settleLaunchResumeRefusal(
        entry,
        options.runtime,
        launch,
        {
          ...(input.resumeId === undefined ? {} : { resumeId: input.resumeId }),
          commandId,
          sourceGeneration: input.expectedGeneration,
        },
        error
      );
      throw error;
    }
    options.assertWriter();
    if (
      options.isSealed() ||
      !entry.team.owner.authorizeRuntimeAccess(options.principalId, restored.binding, 'read')
    )
      throw new RuntimeOwnerError('forbidden');
    options.kick();
    return options.projection(entry, restored.record, restored.binding);
  }
  if (operation === 'activity.snapshot') {
    const snapshot = options.runtime.readActivitySnapshot(entry.binding);
    return options.activityProjection(entry, snapshot);
  }
  if (operation === 'activity.feed') {
    const cursor = decodeActivityCursor(
      member.extend({ cursor: activityCursor }).strict().parse(raw).cursor
    );
    return options.activityProjection(
      entry,
      options.runtime.readActivityFeed(entry.binding, cursor),
      cursor
    );
  }
  let record: RuntimeSessionRecord | undefined;
  if (operation === 'open') {
    if (!('profileIdentity' in entry)) throw new RuntimeOwnerError('hold');
    const profilePairs = readMemberProfilePairs(entry);
    const selection = {
      binding: entry.binding,
      configRevision: entry.profile.configRevision,
      configurationDigest: profilePairs.configurationDigest,
      ...(profilePairs.configurationIdentity
        ? { configurationIdentity: profilePairs.configurationIdentity }
        : {}),
    };
    const retained = options.retainedLaunches.get(
      runtimeDigest({ teamId, launchId: entry.binding.runId })
    );
    const launch = retained?.launch ?? options.launches.get(teamId)!;
    let preparation: ReturnType<typeof captureActionModelReadiness> | undefined;
    let prepared: PreparedModelReadinessReference | undefined;
    const isCurrent = () => {
      try {
        assertAuthority?.();
        return true;
      } catch {
        return false;
      }
    };
    let actorDigest: string | undefined;
    if (entry.profile.provider === 'opencode') {
      if (
        !retained ||
        retained.team.owner !== entry.team.owner ||
        runtimeDigest(retained.team.definition.binding) !==
          runtimeDigest(entry.team.definition.binding) ||
        !assertAuthority
      )
        throw new RuntimeOwnerError('hold');
      const current = options.runtime.readSession(entry.binding);
      if (
        current.record === undefined &&
        !current.attached &&
        entry.initialModelAdmission === undefined
      ) {
        const selected = structuredClone(selection);
        const original = launch.readModelReadiness(selected);
        if (
          original.reference &&
          !original.consumer.initialProfile &&
          !original.consumer.continuation
        ) {
          const material = structuredClone({
            profile: entry.profile,
            baseProfile: entry.baseProfile,
            config: entry.config,
            selection: entry.selection,
            binding: entry.binding,
          });
          let lost = false;
          const assertOriginal = () => {
            if (lost) throw new RuntimeOwnerError('hold');
            try {
              assertAuthority();
              if (
                options.retainedLaunches.get(
                  runtimeDigest({ teamId, launchId: entry.binding.runId })
                ) !== retained ||
                original.consumer.cutoff === undefined ||
                Date.now() >= original.consumer.cutoff ||
                !managementValuesEqual(material, {
                  profile: entry.profile,
                  baseProfile: entry.baseProfile,
                  config: entry.config,
                  selection: entry.selection,
                  binding: entry.binding,
                }) ||
                !managementValuesEqual(
                  original,
                  readCapturedTeamModelReadiness(launch, entry.team.owner, selected)
                )
              )
                throw new RuntimeOwnerError('hold');
            } catch (error) {
              lost = true;
              throw error;
            }
          };
          assertOriginal();
          prepared = await prepareMemberModelReadiness({
            launch,
            entry,
            ...(options.modelReadiness ? { management: options.modelReadiness } : {}),
            isCurrent: () => {
              try {
                assertOriginal();
                return true;
              } catch {
                return false;
              }
            },
            withAccountRead: captureTeamAccountRead({
              entry,
              principalId: options.principalId,
              assertCurrent: assertOriginal,
            }),
          });
          assertOriginal();
          const observed = options.runtime.readSession(entry.binding);
          if (!prepared || observed.record !== undefined || observed.attached)
            throw new RuntimeOwnerError('hold');
          assertOriginal();
        }
      }
      // The original seed has no Runtime row until the first launch claim.
      const initialBeforeOpen =
        current.record === undefined &&
        !current.attached &&
        entry.initialModelAdmission !== undefined &&
        entry.selection === undefined;
      if (
        initialBeforeOpen ||
        (current.record?.phase === 'unopened' &&
          current.record.custody === 'owned' &&
          !current.attached)
      ) {
        actorDigest = runtimeDigest(
          entry.team.owner.withLaunchAuthority(options.principalId, 'control', (revision) => ({
            principalId: options.principalId,
            revision,
          }))
        );
        if (!readiness && entry.initialModelAdmission && !entry.selection) {
          if (!commandId) throw new RuntimeOwnerError('hold');
          const initial = await attachInitialRuntimeModelAdmission({
            launch,
            entries: [entry],
            method: 'runtime.open',
            teamId,
            commandId,
            payload: raw,
            actorDigest,
            hostIncarnation: options.hostIncarnation,
            captureReference: capturePreparedModelReference,
            ...(options.modelReadiness ? { management: options.modelReadiness } : {}),
            assertCurrent: assertAuthority,
          });
          prepared = initial.get(entry.profile.memberId);
        }
        let qualified = false;
        try {
          prepared ??= await prepareMemberModelReadiness({
            launch,
            entry,
            isCurrent,
            ...(options.modelReadiness ? { management: options.modelReadiness } : {}),
            withAccountRead: captureTeamAccountRead({
              entry,
              principalId: options.principalId,
              assertCurrent: assertAuthority,
            }),
          });
          assertAuthority();
          const selected = inspectMemberModelReadiness({
            ...(options.modelReadiness ? { management: options.modelReadiness } : {}),
            launch,
            entry,
            hostIncarnation: options.hostIncarnation,
            assertCurrent: assertAuthority,
            ...(prepared?.fileKey ? { fileKey: prepared.fileKey } : {}),
            withAccountRead: captureTeamAccountRead({
              entry,
              principalId: options.principalId,
              assertCurrent: assertAuthority,
            }),
          });
          const reference = selected.reference;
          const initialReference =
            reference &&
            entry.initialModelAdmission?.admissions.some((admission) =>
              admission.targets.some(
                (target) =>
                  target.memberId === entry.profile.memberId &&
                  target.source.kind === 'native-local-readiness' &&
                  target.source.probe.commandId === reference.commandId &&
                  target.source.probe.profileId === reference.profileId &&
                  target.source.probe.configRevision === reference.configRevision &&
                  target.source.probe.context === reference.context
              )
            );
          qualified = !readiness || (selected.kind !== 'initial' && !initialReference);
        } catch {
          assertAuthority();
        }
        if (!qualified) {
          if (
            !options.modelReadiness ||
            !commandId ||
            !readiness ||
            parsed.expectedGeneration !== entry.binding.generation
          )
            throw new RuntimeOwnerError('hold');
          preparation = captureActionModelReadiness({
            management: options.modelReadiness,
            launch,
            targets: [
              {
                entry,
                profile: entry.profile,
                binding: entry.binding,
                profileIdentity: entry.profileIdentity,
              },
            ],
            commandId,
            ...(options.captureLauncherSource
              ? { captureLauncherSource: options.captureLauncherSource }
              : {}),
            payload: raw,
            actorDigest,
            admittedAt,
            readiness,
            assertCurrent: assertAuthority,
          });
          prepared = undefined;
        }
      }
    }
    await assertRuntimeWorktree(entry);
    assertAuthority?.();
    if (!entry.team.owner.authorizeMemberBinding(entry.binding, 'admit'))
      throw new RuntimeOwnerError('forbidden');
    if (preparation) {
      prepared = (await preparation.prepare()).get(entry.profile.memberId);
      assertAuthority?.();
      if (!prepared) throw new RuntimeOwnerError('hold');
    }
    if (prepared) {
      if (!options.modelReadiness) throw new RuntimeOwnerError('hold');
      assertMemberModelReadinessFileHandoffsAvailable([entry]);
      assertPreparedMemberModelReadiness({
        management: options.modelReadiness,
        profile: entry.profile,
        prepared,
        isCurrent,
        ...(assertAuthority
          ? {
              withAccountRead: captureTeamAccountRead({
                entry,
                principalId: options.principalId,
                assertCurrent: assertAuthority,
              }),
            }
          : {}),
      });
      if (preparation)
        attachMemberModelReadiness({
          launch,
          entry,
          reference: prepared.reference,
          commandId: commandId!,
          actorDigest: actorDigest!,
          inputDigest: preparation.inputDigest,
          cutoff: preparation.cutoff,
        });
      else {
        const original = launch.readModelReadiness(selection);
        if (runtimeDigest(original.reference ?? null) !== runtimeDigest(prepared.reference))
          throw new RuntimeOwnerError('hold');
      }
    }
    const attempt = prepared?.fileKey ? launch.readModelReadiness(selection).attempt : undefined;
    const handoff =
      prepared?.fileKey && attempt
        ? installMemberModelReadinessFileKey({
            launch,
            entry,
            prepared,
            expectedAttemptId: attempt.attemptId,
            hostIncarnation: options.hostIncarnation,
            assertCurrent: () => {
              assertAuthority?.();
            },
          })
        : undefined;
    try {
      const opening = launch.startMember(entry.profile.memberId, assertAuthority);
      if (opening) await opening;
    } finally {
      settleMemberModelReadinessFileHandoff({
        launch,
        entry,
        handoff,
        hostIncarnation: options.hostIncarnation,
        assertCurrent: () => {
          assertAuthority?.();
        },
      });
    }
    record = options.runtime.readSession(entry.binding).record;
    options.kick();
  } else if (operation === 'read') record = options.runtime.readSession(entry.binding).record;
  else if (operation === 'dispatch') {
    if (!('profileIdentity' in entry)) throw new RuntimeOwnerError('hold');
    readMemberProfilePairs(entry);
    options.kick();
    await options.dispatchSettled(entry.binding);
    record = options.runtime.readSession(entry.binding).record;
  } else if (operation === 'stop') {
    entry.team.owner.goals.stopForRuntime(entry.binding, assertAuthority!);
    const launch = options.retainedLaunches.get(
      runtimeDigest({ teamId, launchId: entry.binding.runId })
    )?.launch;
    const closed = closeLaunchResumeOnStop(launch, entry.binding, commandId, true);
    if (entry.profile.provider === 'opencode') {
      const cancellation = options.modelReadiness?.probes.cancelTeamPreparations(
        runtimeDigest(entry.team.definition.binding),
        undefined,
        runtimeDigest({ launchId: entry.binding.runId, memberId: entry.profile.memberId })
      );
      const [stopped, preparations] = await Promise.allSettled([
        options.runtime.stopSession(entry.binding, assertAuthority, commandId),
        cancellation,
      ]);
      if ('profileIdentity' in entry) await options.closeEndpoint(entry);
      if (stopped.status !== 'fulfilled' || preparations.status !== 'fulfilled')
        throw new RuntimeOwnerError('hold');
      record = stopped.value;
    } else {
      record = await options.runtime.stopSession(entry.binding, assertAuthority, commandId);
      if ('profileIdentity' in entry) await options.closeEndpoint(entry);
    }
    record = await releaseStopped(options.runtime, entry, record, options.assertWriter);
    closed(); // A journal failure of the early close surfaces only after the physical Stop.
    if (record.phase === 'closed' && record.custody === 'released' && launch) {
      options.assertWriter();
      launch.refresh(); // The final observation precedes the Stop receipt.
    }
  } else if (operation === 'reconcile') record = options.runtime.reconcileSession(entry.binding);
  else if (operation === 'interrupt')
    record = await options.runtime.interrupt(
      entry.binding,
      member.extend({ inputId: id }).strict().parse(raw).inputId,
      assertAuthority
    );
  else if (operation === 'interaction') {
    const input = interaction.parse(raw);
    record = await options.runtime.respondToInteraction(
      entry.binding,
      input.inputId,
      input.interactionRef,
      input.reply,
      assertAuthority
    );
  } else if (operation === 'checkpoint') {
    const input = member.extend({ checkpointId: id }).strict().parse(raw);
    const receipt = await options.runtime.captureCheckpoint(
      { binding: entry.binding, checkpointId: input.checkpointId },
      assertAuthority
    );
    if (!entry.team.owner.authorizeRuntimeAccess(options.principalId, entry.binding, 'control'))
      throw new RuntimeOwnerError('forbidden');
    return JSON.parse(JSON.stringify(receipt)) as JsonValue;
  } else throw new RuntimeOwnerError('invalid');
  if (
    !(operation === 'read'
      ? entry.team.owner.withLaunchAuthority(options.principalId, 'read', () => true)
      : entry.team.owner.authorizeRuntimeAccess(options.principalId, entry.binding, 'control'))
  )
    throw new RuntimeOwnerError('forbidden');
  const projected = options.projection(entry, record);
  if (operation !== 'read') return projected;
  const { nativePromptProof: proof, recoveryInputId } = runtimeReadWithPromptProof.parse(raw);
  if (!proof && !recoveryInputId) return projected;
  if (!projected || typeof projected !== 'object' || Array.isArray(projected))
    return { ...(proof ? { nativePromptCurrent: false } : {}), ...(recoveryInputId ? { recoveryEffects: 'unknown' } : {}) };
  const recovery = recoveryInputId ? checkRuntimeRecoveryEffects({ entry, record,
    runtime: options.runtime, hostIncarnation: options.hostIncarnation, inputId: recoveryInputId,
    assertReadCurrent: () => {
      if ('assertOriginal' in entry) entry.assertOriginal();
      entry.team.owner.withLaunchAuthority(options.principalId, 'read', () => undefined);
    } }) : undefined;
  return {
    ...projected,
    ...(proof ? { nativePromptCurrent: checkCapturedPromptOperation({
      entry,
      record,
      projection: projected,
      hostIncarnation: options.hostIncarnation,
      proof,
    }) } : {}),
    ...(recovery ? { recoveryEffects: recovery.effects,
      ...(recovery.sourceMessageId ? { recoverySourceMessageId: recovery.sourceMessageId } : {}) } : {}),
  };
}

/** Only this selected preparation may advance from absent pairs to its own published proof. */
function captureRuntimePreparationContinuation(
  original: MemberEntry | RuntimeMemberObservation,
  assertAuthority: () => void
) {
  const team = original.team,
    owner = team.owner;
  const metadata = () => ({
    definition: team.definition,
    capture: team.capture,
    configurationRevision: team.configurationRevision,
    launchId: team.launchId,
    operatorPrincipalId: team.operatorPrincipalId,
    profile: original.profile,
    binding: original.binding,
    delivery: original.delivery,
    config: original.config,
    selection: original.selection,
    configuration: 'assertOriginal' in original ? original.configuration : undefined,
    pairs: 'assertOriginal' in original ? original.profilePairs : undefined,
  });
  const captured = structuredClone(metadata());
  const oldPairs = structuredClone(
    'assertOriginal' in original ? original.profilePairs : readMemberProfilePairs(original)
  );
  let prepared: MemberEntry | undefined,
    accepting = true,
    lost = false;
  function held(): never {
    lost = true;
    throw new RuntimeOwnerError('hold');
  }
  const assertCurrent = () => {
    if (lost) held();
    try {
      assertAuthority();
      if (
        original.team !== team ||
        team.owner !== owner ||
        !managementValuesEqual(metadata(), captured)
      )
        held();
      if (!prepared) {
        if ('assertOriginal' in original) original.assertOriginal();
        else readMemberProfilePairs(original);
        return;
      }
      const entry = prepared;
      if (
        !sameRuntimeTeam(entry.team, team, captured) ||
        !managementValuesEqual(entry.binding, captured.binding) ||
        !managementValuesEqual(entry.delivery, captured.delivery) ||
        !managementValuesEqual(entry.config, captured.config) ||
        Object.entries(captured.profile).some(
          ([key, value]) => !managementValuesEqual(Reflect.get(entry.profile, key), value)
        ) ||
        (captured.configuration !== undefined &&
          !managementValuesEqual(
            selectedLaunchConfiguration(entry.profile),
            captured.configuration
          ))
      )
        held();
      const pairs = readMemberProfilePairs(entry),
        current = readMemberProfileOriginal(entry);
      const skipped =
        captured.definition.members.find((member) => member.memberId === entry.profile.memberId)
          ?.launchPolicy === 'skip';
      const initialSelection = {
        binding: captured.binding,
        generation: entry.profile.generation,
        skipped,
        workAllowed: !skipped,
        ...pairs,
      };
      let selection = captured.selection;
      if (oldPairs === undefined && selection === undefined && current.pairs !== undefined)
        selection = initialSelection;
      if (
        (!managementValuesEqual(
          { selection: entry.selection },
          { selection: captured.selection }
        ) &&
          (entry.selection !== undefined ||
            !managementValuesEqual(
              { selection: captured.selection },
              { selection: initialSelection }
            ))) ||
        (oldPairs !== undefined && !managementValuesEqual(pairs, oldPairs)) ||
        !managementValuesEqual({ selection: current.selection }, { selection })
      )
        held();
    } catch (error) {
      lost = true;
      throw error;
    }
  };
  return {
    assertCurrent,
    onPrepared(entries: readonly MemberEntry[]) {
      if (!accepting || prepared) held();
      assertCurrent();
      const matches = entries.filter((entry) =>
        managementValuesEqual(entry.binding, captured.binding)
      );
      const selected = matches[0];
      if (
        matches.length !== 1 ||
        !selected ||
        (!('assertOriginal' in original) && selected !== original)
      )
        held();
      prepared = selected;
      assertCurrent();
    },
    close() {
      accepting = false;
    },
    assertInstalled(entry: MemberEntry | undefined) {
      assertCurrent();
      if (
        !prepared ||
        entry !== prepared ||
        readMemberProfileOriginal(prepared).pairs === undefined
      )
        held();
    },
  };
}
