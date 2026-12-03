import { z } from 'zod';
import { RuntimeOwnerError } from '../runtime/contracts.js';
import { runtimeDigest } from '../runtime/identity.js';
import { managementValuesEqual } from '../management/identity.js';
import { attachMemberModelReadiness, captureActionModelReadiness,
  capturePreparedModelReference, inspectMemberModelReadiness, prepareMemberModelReadiness,
  assertMemberModelReadinessFileHandoffsAvailable, assertPreparedMemberModelReadiness,
  installMemberModelReadinessFileKey, settleMemberModelReadinessFileHandoff } from './prepareTeamModelReadiness.js';
import { attachInitialRuntimeModelAdmission } from './initialRuntimeModelAdmission.js';
import type { LocalModelReadinessAction, PreparedModelReadinessReference } from './prepareTeamModelReadiness.js';
import type { ReadinessManagement } from './PreparedModelReadinessSource.js';
import type { TeamProbeManagement } from './captureTeamProbePreparation.js';
import { assertRuntimeWorktree } from './runtimeWorktreeCapture.js';
import { captureRuntimeControlAuthority } from './runtimeControlAuthority.js';
import { captureTeamAccountRead } from './captureTeamAccountRead.js';
import { readCapturedTeamModelReadiness } from './TeamLaunchComposition.js';
import { resolveRuntimeControlEntry } from './resolveRuntimeControlEntry.js';
import { checkCapturedPromptOperation } from './checkCapturedPromptOperation.js';
import { interactionPreviewInput } from './HostInteractionControls.js';
import {
  runtimeMember as member,
  runtimeControlId as id,
  runtimeActivityCursor as activityCursor,
  runtimeInteraction as interaction,
  runtimeReadWithPromptProof,
} from './runtimeControlValues.js';
import { decodeActivityCursor } from './runtimeActivityProjection.js';
import { restoreMemberSession } from './restoreMemberSession.js';
import { readMemberCheckpoints } from './readMemberCheckpoints.js';
import { settleLaunchResumeRefusal } from './prepareLaunchResume.js';
import type { HostInteractionControls } from './HostInteractionControls.js';
import type { HostedTeam, MemberEntry } from './MemberEntry.js';
import type { RuntimeOwner } from '../runtime/RuntimeOwner.js';
import type { TeamLaunchOwner } from '../team-launch/TeamLaunchOwner.js';
import type { RuntimeBinding, RuntimeSessionRecord } from '../runtime/contracts.js';
import type {
  RuntimeActivityCursor,
  RuntimeActivityFeed,
  RuntimeActivitySnapshot,
} from '../runtime/activityContracts.js';
import type { JsonValue } from '../contracts.js';
import type { RuntimeSourceProcessOrigin } from './runtimeSourceProcessOrigin.js';

/** Existing captured member controls; the coordinator retains registry and lifecycle ownership. */
export async function executeCapturedRuntimeControl(
  options: {
    teams: ReadonlyMap<string, HostedTeam>;
    capturedTeams: ReadonlyMap<string, HostedTeam>;
    entries: ReadonlyMap<string, MemberEntry>;
    launches: ReadonlyMap<string, TeamLaunchOwner>;
    retainedLaunches: ReadonlyMap<string, { team: HostedTeam; launch: TeamLaunchOwner }>;
    modelReadiness?: TeamProbeManagement & ReadinessManagement;
    captureProcessOrigin?(entry: MemberEntry): RuntimeSourceProcessOrigin | undefined;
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
      entry: MemberEntry,
      record: RuntimeSessionRecord | undefined,
      binding?: RuntimeBinding
    ): JsonValue;
    activityProjection(
      entry: MemberEntry,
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
  if (options.isSealed()) throw new RuntimeOwnerError('hold');
  if (readiness && operation !== 'open') throw new RuntimeOwnerError('invalid');
  if (operation === 'approval.settings.read' || operation === 'approval.settings.update')
    return options.interactionControls.executeSettings(options.teams.get(teamId), operation, raw);
  const parsed =
    operation === 'interaction.preview.read'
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
  const entry = resolveRuntimeControlEntry({
    entries: options.entries.values(),
    capturedTeam: options.capturedTeams.get(teamId),
    teamId,
    operation,
    parsed,
    principalId: options.principalId,
    assertWriter: options.assertWriter,
  });
  if (operation === 'interaction.preview.read')
    return { ...options.interactionControls.preview(entry, raw) };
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
  if (operation === 'checkpoints.read') return { ...readMemberCheckpoints(entry, options.runtime) };
  if (operation === 'restore') {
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
    const retained = options.retainedLaunches.get(runtimeDigest({ teamId, launchId: entry.binding.runId }));
    const launch = retained?.launch ?? options.launches.get(teamId)!;
    let preparation: ReturnType<typeof captureActionModelReadiness> | undefined;
    let prepared: PreparedModelReadinessReference | undefined;
    const isCurrent = () => { try { assertAuthority?.(); return true; } catch { return false; } };
    let actorDigest: string | undefined;
    if (entry.profile.provider === 'opencode') {
      if (!retained || retained.team.owner !== entry.team.owner ||
          runtimeDigest(retained.team.definition.binding) !== runtimeDigest(entry.team.definition.binding) ||
          !assertAuthority) throw new RuntimeOwnerError('hold');
      const current = options.runtime.readSession(entry.binding);
      if (current.record === undefined && !current.attached && entry.initialModelAdmission === undefined) {
        const selected = { binding: structuredClone(entry.binding), configRevision: entry.profile.configRevision,
          configurationDigest: runtimeDigest(entry.profile) };
        const original = launch.readModelReadiness(selected);
        if (original.reference && !original.consumer.initialProfile && !original.consumer.continuation) {
          const material = structuredClone({ profile: entry.profile, baseProfile: entry.baseProfile,
            config: entry.config, selection: entry.selection, binding: entry.binding });
          let lost = false;
          const assertOriginal = () => {
            if (lost) throw new RuntimeOwnerError('hold');
            try {
              assertAuthority();
              if (options.retainedLaunches.get(runtimeDigest({ teamId, launchId: entry.binding.runId })) !== retained ||
                  original.consumer.cutoff === undefined || Date.now() >= original.consumer.cutoff ||
                  !managementValuesEqual(material, { profile: entry.profile, baseProfile: entry.baseProfile,
                    config: entry.config, selection: entry.selection, binding: entry.binding }) ||
                  !managementValuesEqual(original, readCapturedTeamModelReadiness(launch, entry.team.owner, selected)))
                throw new RuntimeOwnerError('hold');
            } catch (error) { lost = true; throw error; }
          };
          assertOriginal();
          prepared = await prepareMemberModelReadiness({ launch, entry,
            ...(options.modelReadiness ? { management: options.modelReadiness } : {}),
            isCurrent: () => { try { assertOriginal(); return true; } catch { return false; } },
            withAccountRead: captureTeamAccountRead({ entry, principalId: options.principalId,
              assertCurrent: assertOriginal }) });
          assertOriginal();
          const observed = options.runtime.readSession(entry.binding);
          if (!prepared || observed.record !== undefined || observed.attached) throw new RuntimeOwnerError('hold');
          assertOriginal();
        }
      }
      // The original seed has no Runtime row until the first launch claim.
      const initialBeforeOpen = current.record === undefined && !current.attached &&
        entry.initialModelAdmission !== undefined && entry.selection === undefined;
      if (initialBeforeOpen || current.record?.phase === 'unopened' && current.record.custody === 'owned' && !current.attached) {
        actorDigest = runtimeDigest(entry.team.owner.withLaunchAuthority(options.principalId, 'control',
          revision => ({ principalId: options.principalId, revision })));
        if (!readiness && entry.initialModelAdmission && !entry.selection) {
          if (!commandId) throw new RuntimeOwnerError('hold');
          const initial = await attachInitialRuntimeModelAdmission({ launch, entries: [entry], method: 'runtime.open',
            teamId, commandId, payload: raw, actorDigest, hostIncarnation: options.hostIncarnation,
            captureReference: capturePreparedModelReference,
            ...(options.modelReadiness ? { management: options.modelReadiness } : {}), assertCurrent: assertAuthority });
          prepared = initial.get(entry.profile.memberId);
        }
        let qualified = false;
        try {
          prepared ??= await prepareMemberModelReadiness({ launch, entry, isCurrent,
            ...(options.modelReadiness ? { management: options.modelReadiness } : {}),
            withAccountRead: captureTeamAccountRead({ entry, principalId: options.principalId,
              assertCurrent: assertAuthority }) });
          assertAuthority();
          const selected = inspectMemberModelReadiness({ ...(options.modelReadiness ? { management: options.modelReadiness } : {}),
            launch, entry, hostIncarnation: options.hostIncarnation, assertCurrent: assertAuthority,
            ...(prepared?.fileKey ? { fileKey: prepared.fileKey } : {}),
            withAccountRead: captureTeamAccountRead({ entry, principalId: options.principalId,
              assertCurrent: assertAuthority }) });
          const reference = selected.reference;
          const initialReference = reference && entry.initialModelAdmission?.admissions.some(admission =>
            admission.targets.some(target => target.memberId === entry.profile.memberId &&
              target.source.kind === 'native-local-readiness' && target.source.probe.commandId === reference.commandId &&
              target.source.probe.profileId === reference.profileId && target.source.probe.configRevision === reference.configRevision &&
              target.source.probe.context === reference.context));
          qualified = !readiness || selected.kind !== 'initial' && !initialReference;
        } catch { assertAuthority(); }
        if (!qualified) {
          if (!options.modelReadiness || !commandId || !readiness || parsed.expectedGeneration !== entry.binding.generation)
            throw new RuntimeOwnerError('hold');
          preparation = captureActionModelReadiness({ management: options.modelReadiness, launch,
            targets: [{ entry, profile: entry.profile, binding: entry.binding }], commandId,
            ...(options.captureProcessOrigin ? { captureProcessOrigin: options.captureProcessOrigin } : {}),
            payload: raw, actorDigest, readiness, assertCurrent: assertAuthority });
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
      assertPreparedMemberModelReadiness({ management: options.modelReadiness, profile: entry.profile,
        prepared, isCurrent, ...(assertAuthority ? { withAccountRead: captureTeamAccountRead({
          entry, principalId: options.principalId, assertCurrent: assertAuthority }) } : {}) });
      if (preparation) attachMemberModelReadiness({ launch, entry, reference: prepared.reference,
        commandId: commandId!, actorDigest: actorDigest!, inputDigest: preparation.inputDigest, cutoff: preparation.cutoff });
      else {
        const original = launch.readModelReadiness({ binding: entry.binding,
          configRevision: entry.profile.configRevision, configurationDigest: runtimeDigest(entry.profile) });
        if (runtimeDigest(original.reference ?? null) !== runtimeDigest(prepared.reference))
          throw new RuntimeOwnerError('hold');
      }
    }
    const attempt = prepared?.fileKey ? launch.readModelReadiness({ binding: entry.binding,
      configRevision: entry.profile.configRevision, configurationDigest: runtimeDigest(entry.profile) }).attempt : undefined;
    const handoff = prepared?.fileKey && attempt ? installMemberModelReadinessFileKey({ launch, entry, prepared,
      expectedAttemptId: attempt.attemptId, hostIncarnation: options.hostIncarnation,
      assertCurrent: () => { assertAuthority?.(); } }) : undefined;
    try {
      const opening = launch.startMember(entry.profile.memberId, assertAuthority);
      if (opening) await opening;
    } finally {
      settleMemberModelReadinessFileHandoff({ launch, entry, handoff, hostIncarnation: options.hostIncarnation,
        assertCurrent: () => { assertAuthority?.(); } });
    }
    record = options.runtime.readSession(entry.binding).record;
    options.kick();
  } else if (operation === 'read') record = options.runtime.readSession(entry.binding).record;
  else if (operation === 'dispatch') {
    options.kick();
    await options.dispatchSettled(entry.binding);
    record = options.runtime.readSession(entry.binding).record;
  } else if (operation === 'stop') {
    entry.team.owner.goals.stopForRuntime(entry.binding, assertAuthority!);
    if (entry.profile.provider === 'opencode') {
      const launch = options.retainedLaunches.get(runtimeDigest({ teamId, launchId: entry.binding.runId }))?.launch;
      launch?.retireModelReadiness(entry.profile.memberId);
      const cancellation = options.modelReadiness?.probes.cancelTeamPreparations(
        runtimeDigest(entry.team.definition.binding), undefined,
        runtimeDigest({ launchId: entry.binding.runId, memberId: entry.profile.memberId }));
      const [stopped, preparations] = await Promise.allSettled([
        options.runtime.stopSession(entry.binding, assertAuthority), cancellation,
      ]);
      await options.closeEndpoint(entry);
      if (stopped.status !== 'fulfilled' || preparations.status !== 'fulfilled') throw new RuntimeOwnerError('hold');
      record = stopped.value;
    } else {
      record = await options.runtime.stopSession(entry.binding, assertAuthority);
      await options.closeEndpoint(entry);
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
      {
        binding: entry.binding,
        checkpointId: input.checkpointId,
      },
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
  const proof = runtimeReadWithPromptProof.parse(raw).nativePromptProof;
  if (!proof) return projected;
  if (!projected || typeof projected !== 'object' || Array.isArray(projected))
    return { nativePromptCurrent: false };
  return {
    ...projected,
    nativePromptCurrent: checkCapturedPromptOperation({
      entry, record, projection: projected, hostIncarnation: options.hostIncarnation, proof,
    }),
  };
}
