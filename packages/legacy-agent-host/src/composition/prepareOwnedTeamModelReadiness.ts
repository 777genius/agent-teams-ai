import type { TeamLaunchOwner } from '../team-launch/TeamLaunchOwner.js';
import { runtimeDigest } from '../runtime/identity.js';
import { readMemberProfilePairs } from './createMemberEntry.js';
import { prepareInitialRuntimeModelAdmissionSource } from './initialRuntimeModelAdmission.js';
import { actualCaptureReadinessCommandId } from '../team-launch/launchReadiness.js';
import { teamModelProbeEffort, teamModelProbeActionDigest } from './teamLaunchModelProbe.js';
import {
  assertProjectReadinessTransfer,
  readCreatedProjectReadinessTransfer,
} from '../team-project-context/projectReadinessTransfer.js';
import type { ModelReadinessReference, StoredModelProbe } from '../management/commandRecords.js';
import type { HostedTeam, MemberEntry } from './MemberEntry.js';
import type { RuntimeCaptureSource } from './runtimeCaptureSource.js';
import type { LaunchReadinessCaptureAdmission } from '../team-launch/launchReadiness.js';
import type {
  CaptureModelReadinessTransfer,
  LocalModelReadinessTransfer,
} from './prepareTeamModelReadiness.js';
import type { ProjectModelReadinessTransfer } from '../team-project-context/projectReadinessTransfer.js';
import { ManagementCommandError } from '../management/commandRecords.js';
import { managementValuesEqual } from '../management/identity.js';
import { launchCaptureCutoff } from '../management/readinessEpoch.js';
import {
  modelProbeInputSchema,
  nativeLocalReadinessPurpose,
} from '../management/ModelProbeOwner.js';
import { teamModelProbeProfile, teamModelProbeMechanism } from './teamLaunchModelProbe.js';
import {
  capturePreparedModelReference,
  assertPreparedMemberModelReadiness,
  sameReadinessPairs,
  memberReadinessSelection,
  localModelReadinessTransferSchema,
} from './prepareTeamModelReadiness.js';
import type { TeamProbeManagement } from './captureTeamProbePreparation.js';
import type { ReadinessManagement } from './PreparedModelReadinessSource.js';
import type { PreparedModelReadinessReference } from './prepareTeamModelReadiness.js';
import type { RuntimeMemberProfile } from './runtimeProfile.js';
import type { RuntimeSourceProcessOrigin } from './runtimeSourceProcessOrigin.js';
import type { RuntimeLauncherSourceOriginal } from './captureRuntimeProcessOrigin.js';
import type {
  ModelReadinessProbeScope,
  ReadinessPreparationAnchor,
  LocalModelReadinessOrigin,
} from '../management/commandRecords.js';

function held(): never {
  throw new ManagementCommandError('held');
}

/** The existing owner registers cancellation before any profile, source or account derivation. */
export async function prepareTeamModelReadiness(options: {
  management: TeamProbeManagement & ReadinessManagement;
  profile: RuntimeMemberProfile;
  commandId: string;
  context: string;
  cutoff: number;
  scope: Omit<ModelReadinessProbeScope, 'mechanismDigest' | 'accountDigest'>;
  prepared?: { anchor: ReadinessPreparationAnchor; origin?: LocalModelReadinessOrigin };
  processOrigin?: RuntimeSourceProcessOrigin;
  launcherSource?: RuntimeLauncherSourceOriginal;
  isCurrent(): boolean;
}): Promise<PreparedModelReadinessReference> {
  const { management, commandId, context, cutoff, isCurrent } = options;
  const raw = structuredClone(options.profile),
    originalScope = structuredClone(options.scope);
  const originalPrepared = structuredClone(options.prepared);
  const processOrigin = structuredClone(options.processOrigin);
  const launcherSource = options.launcherSource;
  launcherSource?.assertCurrent();
  if (
    raw.provider !== 'opencode' ||
    options.scope.cutoff !== cutoff ||
    options.scope.workspace !== raw.cwd
  )
    held();
  const current = () =>
    isCurrent() &&
    Date.now() < cutoff &&
    options.management === management &&
    options.commandId === commandId &&
    options.context === context &&
    options.cutoff === cutoff &&
    options.isCurrent === isCurrent &&
    managementValuesEqual(raw, options.profile) &&
    managementValuesEqual(originalScope, options.scope) &&
    managementValuesEqual(
      { prepared: originalPrepared, processOrigin },
      { prepared: options.prepared, processOrigin: options.processOrigin }
    );
  const check = () => {
    if (!current() || options.launcherSource !== launcherSource) held();
    launcherSource?.assertCurrent();
  };
  check();
  const owner = management.probes;
  const existing = owner.readPreparationContextual(commandId, context);
  if (existing) {
    const {
      mechanismDigest: _mechanism,
      accountDigest: _account,
      ...scope
    } = existing.readinessScope ?? held();
    if (!managementValuesEqual(scope, originalScope)) throw new ManagementCommandError('conflict');
    const profile = {
      ...teamModelProbeMechanism(raw),
      profileId: existing.profileId,
      configRevision: existing.configRevision,
    };
    if (profile.provider !== 'opencode') held();
    if (
      existing.providerId !== raw.nativeOptions.providerId ||
      existing.modelId !== raw.model ||
      existing.effort !== profile.variant ||
      existing.modelContext !== undefined ||
      (originalPrepared &&
        !managementValuesEqual(
          { anchor: originalPrepared.anchor, origin: originalPrepared.origin },
          {
            anchor: existing.localModelReadinessPreparation,
            origin: existing.localModelReadinessOrigin,
          }
        ))
    )
      throw new ManagementCommandError('conflict');
    await owner.awaitPrepared(commandId, context);
    check();
    return capturePreparedModelReference({
      ...options,
      ...(options.scope.kind === 'native' ? { kind: 'native' as const } : {}),
      isCurrent: current,
    });
  }
  return owner.prepareContextual(
    commandId,
    context,
    {
      operation: 'team-readiness',
      profile: raw,
      scope: originalScope,
      prepared: originalPrepared,
      processOrigin,
    },
    async (pendingCurrent) => {
      const live = () => pendingCurrent() && current();
      const assertOriginal = () => {
        if (!pendingCurrent()) held();
        check();
      };
      assertOriginal();
      const profile = await teamModelProbeProfile(
        raw,
        management.captureFingerprintIdentity(),
        assertOriginal
      );
      if (profile.provider !== 'opencode') held();
      const target = await management.prepareProfileTarget(profile, assertOriginal);
      assertOriginal();
      const input = modelProbeInputSchema.parse({
        commandId,
        profileId: profile.profileId,
        configRevision: profile.configRevision,
        context,
        providerId: raw.nativeOptions.providerId,
        modelId: raw.model,
        ...(profile.variant === undefined ? {} : { effort: profile.variant }),
      });
      const purpose = originalPrepared?.origin ? nativeLocalReadinessPurpose : undefined;
      const admission = await management.prepareTeamProbeAdmission(
        profile,
        input,
        assertOriginal,
        processOrigin,
        purpose,
        originalPrepared?.origin,
        launcherSource,
        cutoff
      );
      assertOriginal();
      const scope = {
        ...originalScope,
        mechanismDigest: target.mechanismDigest,
        ...(admission.account?.digest === undefined
          ? {}
          : { accountDigest: admission.account.digest }),
      };
      owner.startPrepared(input, live, originalPrepared, scope, admission.prepare);
      await owner.awaitPrepared(input.commandId, context);
      assertOriginal();
      return capturePreparedModelReference({
        ...options,
        ...(scope.kind === 'native' ? { kind: 'native' as const } : {}),
        isCurrent: live,
      });
    }
  );
}

const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/** An existing consumer is observed only; a retry advances it solely in the launch owner. */
export async function prepareMemberModelReadiness(options: {
  management?: ReadinessManagement;
  launch: TeamLaunchOwner;
  entry: MemberEntry;
  isCurrent(): boolean;
  withAccountRead?: <T>(read: () => T) => T;
}): Promise<PreparedModelReadinessReference | undefined> {
  if (!options.isCurrent()) held();
  const selected = memberReadinessSelection(options.entry);
  const original = options.launch.readModelReadiness(selected);
  if (!sameReadinessPairs(original.consumer, readMemberProfilePairs(options.entry))) held();
  if (original.consumer.initialProfile) {
    await prepareInitialMemberModelReadinessSource(options);
    if (
      !options.isCurrent() ||
      !sameReadinessPairs(original.consumer, readMemberProfilePairs(options.entry)) ||
      !managementValuesEqual(original, options.launch.readModelReadiness(selected))
    )
      held();
    return undefined;
  }
  if (original.consumer.continuation) return undefined;
  if (!options.management || !original.reference) held();
  const prepared = await capturePreparedModelReference({
    ...options,
    management: options.management,
    profile: options.entry.profile,
    commandId: original.reference.commandId,
    context: original.reference.context,
    ...(original.reference.purpose === 'ordinary' ? { kind: 'native' as const } : {}),
  });
  if (
    !options.isCurrent() ||
    !sameReadinessPairs(original.consumer, readMemberProfilePairs(options.entry)) ||
    !managementValuesEqual(original, options.launch.readModelReadiness(selected)) ||
    !managementValuesEqual(original.reference, prepared.reference)
  )
    held();
  return prepared;
}

/** Targeted cold preparation; no initial source is derived from a caller-supplied capture digest. */
export async function prepareInitialMemberModelReadinessSource(options: {
  launch: Pick<TeamLaunchOwner, 'readModelReadiness'>;
  entry: MemberEntry;
  isCurrent(): boolean;
}): Promise<void> {
  if (!options.isCurrent()) held();
  const { entry } = options,
    admission = entry.initialModelAdmission;
  const material = structuredClone({
    binding: entry.binding,
    profile: entry.profile,
    baseProfile: entry.baseProfile,
    config: entry.config,
    initial: admission,
    pairs: readMemberProfilePairs(entry),
  });
  const selected = memberReadinessSelection(entry);
  const original = options.launch.readModelReadiness(selected);
  if (!sameReadinessPairs(original.consumer, material.pairs)) held();
  if (!original.consumer.initialProfile) return;
  let lost = false;
  const current = () => {
    if (lost) held();
    try {
      if (
        !options.isCurrent() ||
        entry.initialModelAdmission !== admission ||
        !managementValuesEqual(material, {
          binding: entry.binding,
          profile: entry.profile,
          baseProfile: entry.baseProfile,
          config: entry.config,
          initial: entry.initialModelAdmission,
          pairs: readMemberProfilePairs(entry),
        }) ||
        !managementValuesEqual(original, options.launch.readModelReadiness(selected))
      )
        held();
    } catch (error) {
      lost = true;
      throw error;
    }
  };
  current();
  await prepareInitialRuntimeModelAdmissionSource(
    entry,
    original.consumer.initialProfile.captureDigest,
    current
  );
  current();
}

export function attachMemberModelReadiness(options: {
  launch: Pick<TeamLaunchOwner, 'attachModelReadiness'>;
  entry: MemberEntry;
  reference: ModelReadinessReference;
  commandId: string;
  actorDigest: string;
  inputDigest: string;
  cutoff: number;
  policyCommandId?: string;
  authorized?: <T>(operation: () => T) => T;
}): void {
  const { entry, launch, reference } = options;
  launch.attachModelReadiness(
    {
      reference,
      consumer: {
        memberId: entry.profile.memberId,
        actionId: options.commandId,
        actorDigest: options.actorDigest,
        inputDigest: options.inputDigest,
        binding: entry.binding,
        ...readMemberProfilePairs(entry),
        configRevision: entry.profile.configRevision,
        cutoff: Math.min(options.cutoff, reference.expiresAt),
        groupCommandId: reference.commandId,
        ...(options.policyCommandId ? { policyCommandId: options.policyCommandId } : {}),
      },
    },
    options.authorized
  );
}

/** Await only groups already admitted by the original first capture/Main child calls. */
export async function prepareCapturedLaunchReadiness(options: {
  management: ReadinessManagement;
  launch: TeamLaunchOwner;
  entries: readonly MemberEntry[];
  commandId: string;
  payload: unknown;
  principalId: string;
  isCurrent(): boolean;
}): Promise<
  { references: Map<string, PreparedModelReadinessReference>; cutoff: number } | undefined
> {
  const summary = options.launch.read();
  const eligible = new Set(options.launch.readModelProbeSelection('read').memberIds);
  const selected = options.entries.filter(
    (entry) =>
      entry.profile.provider === 'opencode' &&
      eligible.has(entry.profile.memberId) &&
      summary.members.some(
        (row) =>
          row.memberId === entry.profile.memberId &&
          runtimeDigest(row.binding) === runtimeDigest(entry.binding) &&
          row.attempt.status !== 'skipped' &&
          !row.attempt.claimed
      )
  );
  if (!selected.length) return;
  const capture = options.launch.readModelReadinessAdmission();
  if (!capture) held();
  options.launch.assertModelReadinessCapture();
  const current = () => {
    try {
      for (const entry of selected)
        options.launch.assertModelReadinessCapture(entry.profile.memberId);
      return options.isCurrent() && Date.now() < capture.cutoff;
    } catch {
      return false;
    }
  };
  const references = new Map<string, PreparedModelReadinessReference>();
  for (const entry of selected) {
    const target = capture.targets.find((row) => row.memberId === entry.profile.memberId);
    if (
      !target ||
      target.retired ||
      runtimeDigest(entry.team.definition.binding) !== capture.teamBindingDigest
    )
      held();
    const changed = target.originalWorkspace !== entry.profile.cwd;
    const commandId = changed
      ? actualCaptureReadinessCommandId(
          capture.preparationId,
          capture.commandId,
          entry.profile.memberId
        )
      : target.originalProbeCommandId;
    const selection = {
      launchId: summary.launchId,
      rosterRevision: object(options.payload) ? options.payload.rosterRevision : undefined,
      memberId: entry.profile.memberId,
      model: entry.profile.model,
      ...(teamModelProbeEffort(entry.profile) === undefined
        ? {}
        : { effort: teamModelProbeEffort(entry.profile) }),
    };
    const original = changed
      ? options.management.probes.readScopedProbe(
          commandId,
          capture.teamBindingDigest,
          runtimeDigest(selection)
        )
      : options.management.probes.readRetainedProbe(commandId, target.originalContext);
    if (changed) await options.management.probes.awaitPrepared(commandId, original.context!);
    if (!current()) held();
    const prepared = await capturePreparedModelReference({
      management: options.management,
      profile: entry.profile,
      commandId,
      context: original.context!,
      isCurrent: current,
    });
    if (
      !changed &&
      runtimeDigest(options.launch.readModelReadinessGroup(commandId) ?? null) !==
        runtimeDigest(prepared.reference)
    )
      held();
    references.set(entry.profile.memberId, prepared);
  }
  if (!current()) held();
  return { references, cutoff: capture.cutoff };
}

/** Exact original publication bridge; the old pre-CAS roster callback is deliberately not re-run. */
export async function captureLaunchModelReadiness(options: {
  management: ReadinessManagement;
  team: HostedTeam;
  source: RuntimeCaptureSource;
  profiles: RuntimeMemberProfile[];
  principalId: string;
  hostIncarnation: string;
  transfer: CaptureModelReadinessTransfer;
  admittedAt: number;
  isCurrent(): boolean;
}): Promise<{ capture: LaunchReadinessCaptureAdmission; groups: ModelReadinessReference[] }> {
  const { team, source, transfer } = options;
  const creating = 'kind' in transfer && transfer.kind === 'create';
  const createdProjectSettings = creating
    ? readCreatedProjectReadinessTransfer(transfer)
    : undefined;
  const project = 'kind' in transfer && transfer.kind === 'project' ? transfer : undefined;
  const savedTransfer = transfer as LocalModelReadinessTransfer | ProjectModelReadinessTransfer;
  if (project) assertProjectReadinessTransfer(project);
  if (!creating && !project) localModelReadinessTransferSchema.parse(transfer);
  const teamBindingDigest = runtimeDigest(team.definition.binding);
  const actor = team.owner.withLaunchAuthority(
    options.principalId,
    'control',
    (revision) => revision
  );
  const receipt = team.connection.lookupRoster(transfer.roster.commandId, transfer.roster.expected);
  if (
    !receipt ||
    transfer.roster.commandId !== source.rosterCommandId ||
    receipt.revision !== source.configurationRevision ||
    team.connection.readRoster().revision !== receipt.revision
  )
    held();
  const current = () => {
    try {
      if (project) assertProjectReadinessTransfer(project);
      if (creating) readCreatedProjectReadinessTransfer(transfer);
      return (
        options.isCurrent() &&
        team.connection.readRoster().revision === receipt.revision &&
        team.owner.withLaunchAuthority(options.principalId, 'control', (revision) => revision) ===
          actor
      );
    } catch {
      return false;
    }
  };
  const groups: ModelReadinessReference[] = [];
  const preparations: {
    profile: RuntimeMemberProfile;
    prepared: PreparedModelReadinessReference;
  }[] = [];
  const targets: LaunchReadinessCaptureAdmission['targets'] = [];
  const expected = options.profiles.filter((row) => row.provider === 'opencode');
  for (const profile of expected) {
    const destination = source.members.find((row) => row.memberId === profile.memberId);
    if (!destination) held();
    let saved: Readonly<StoredModelProbe>;
    if (creating) {
      const probe = transfer.probes.find((row) => row.memberName === destination.name);
      if (!probe) held();
      saved = options.management.probes.readRetainedProbe(probe.commandId, probe.context);
      if (
        saved.readinessScope?.kind !== 'create' ||
        saved.readinessScope.sourceRevision !== transfer.draftDigest ||
        saved.readinessScope.selectionDigest !== runtimeDigest(transfer.input) ||
        !saved.readinessScope.destinationKeys.includes(runtimeDigest(destination.name))
      )
        held();
      const intended =
        destination.role === 'lead'
          ? {}
          : transfer.input.draft.members.find((row) => row.name === destination.name)
              ?.memberSettings;
      if (
        !intended ||
        runtimeDigest(intended) !== runtimeDigest(destination.settings) ||
        runtimeDigest(source.savedSettings) !==
          runtimeDigest(createdProjectSettings ?? transfer.input.draft.savedSettings)
      )
        held();
    } else {
      const logicalMemberId = project?.logicalMembers.find(
        (row) => row.name === destination.name && row.role === destination.role
      )?.memberId;
      if (project && !logicalMemberId) held();
      const intendedMemberId = logicalMemberId ?? destination.memberId;
      const matches = savedTransfer.probes.filter(({ selection }) => {
        const target = selection.draft?.target;
        return !target
          ? selection.memberId === intendedMemberId
          : target.kind === 'lead'
            ? destination.role === 'lead'
            : destination.role === 'member' &&
              target.name === destination.name &&
              (selection.memberId === intendedMemberId ||
                (!target.originalName && selection.memberId === `draft:${target.name}`));
      });
      if (matches.length !== 1) held();
      const original = matches[0]!,
        input = original.selection;
      if (input.draft && input.draft.providerId !== 'opencode') held();
      saved = options.management.probes.readScopedProbe(
        original.commandId,
        project?.logicalBindingDigest ?? teamBindingDigest,
        runtimeDigest(input)
      );
      if (
        saved.readinessScope?.kind !== 'team' ||
        saved.readinessScope.sourceRevision !== input.launchId ||
        saved.readinessScope.rosterRevision !== input.rosterRevision ||
        !saved.readinessScope.destinationKeys.includes(
          runtimeDigest(
            input.draft?.target ?? {
              launchId: input.launchId,
              memberId: input.memberId,
            }
          )
        )
      )
        held();
      if (
        input.draft &&
        !input.launchId.startsWith('saved-model-') &&
        saved.readinessScope.actionDigest !==
          teamModelProbeActionDigest(original.commandId, saved.context!)
      ) {
        if (
          saved.readinessScope.actionDigest !==
          teamModelProbeActionDigest(
            original.commandId,
            saved.context!,
            project?.probeRevision ?? transfer.roster.expected.expectedRevision
          )
        )
          held();
      } else if (
        input.rosterRevision !==
        (project?.probeRevision ?? transfer.roster.expected.expectedRevision)
      )
        held();
      if (input.draft?.target.kind === 'member') {
        const intended = transfer.roster.expected.members.find(
          (row) => row.name === destination.name
        );
        if (!intended) held();
        const { name: _name, ...settings } = intended;
        if (runtimeDigest(settings) !== runtimeDigest(destination.settings)) held();
      }
    }
    const prepared = await capturePreparedModelReference({
      management: options.management,
      profile,
      commandId: saved.commandId,
      context: saved.context!,
      isCurrent: current,
    });
    preparations.push({ profile, prepared });
    const { reference } = prepared;
    if (!groups.some((row) => row.commandId === reference.commandId)) groups.push(reference);
    targets.push({
      memberId: profile.memberId,
      originalProbeCommandId: saved.commandId,
      originalContext: saved.context!,
      originalWorkspace: saved.readinessScope!.workspace,
    });
  }
  for (const { profile, prepared } of preparations)
    assertPreparedMemberModelReadiness({
      management: options.management,
      profile,
      prepared,
      isCurrent: current,
    });
  if (!targets.length || !current()) held();
  // The capture still finishes its readiness inside its own request; the start gets its own window.
  const requestCutoff = creating ? transfer.cutoff : options.admittedAt + savedTransfer.remainingMs;
  const cutoff = launchCaptureCutoff({
    admittedAt: options.admittedAt,
    requestCutoff,
    participants: targets.length,
    evidenceExpiresAt: groups.map((row) => row.expiresAt),
  });
  if (Date.now() >= Math.min(requestCutoff, cutoff)) held();
  return {
    capture: {
      commandId: source.commandId,
      preparationId: creating ? transfer.input.preparationId : savedTransfer.preparationId,
      rosterCommandId: source.rosterCommandId,
      rosterRevision: source.configurationRevision,
      teamBindingDigest,
      actorDigest: runtimeDigest({ principalId: options.principalId, actor }),
      associationDigest: runtimeDigest(transfer),
      sourceDigest: runtimeDigest(source),
      admission: '',
      hostIncarnation: options.hostIncarnation,
      cutoff,
      phase: 'capturing',
      targets,
    },
    groups,
  };
}
