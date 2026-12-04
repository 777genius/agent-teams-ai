import { runtimeLaunchMembers } from './runtimeLaunchMembers.js';
import { z } from 'zod';
import { TeamLaunchError } from '../team-launch/contracts.js';
import { runtimeDigest } from '../runtime/identity.js';
import { effectId } from '../team/identity.js';
import { assertRuntimeWorktree } from './runtimeWorktreeCapture.js';
import { assertCapturedRosterCurrent, isUnstartedCaptureEditable } from './teamRoster.js';
import {
  modelConfigurationFromLaunch,
  readSavedTeamModelConfiguration,
} from './savedTeamModelProbe.js';
import { readLaunchRestorations } from './readLaunchRestorations.js';
import { prepareLaunchResume } from './prepareLaunchResume.js';
import { executeTeamLaunch, parseTeamLaunchStart } from './executeTeamLaunch.js';
import {
  prepareMemberProfile,
  readMemberProfilePairs,
  readMemberProfileOriginal,
} from './createMemberEntry.js';
import type { PreparedMemberProfileChange } from './createMemberEntry.js';
import { runtimeControlId as id } from './runtimeControlValues.js';
import type { TeamLaunchOwner } from '../team-launch/TeamLaunchOwner.js';
import type { RuntimeOwner } from '../runtime/RuntimeOwner.js';
import type { JsonValue } from '../contracts.js';
import type { HostedTeam, MemberEntry, RuntimeMemberObservation } from './MemberEntry.js';
import type { TeamHostProfile } from './TeamHost.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import type {
  PreparedRuntimeRecipeTemplates,
  PrepareRuntimeRecipeTemplates,
} from './PreparedRuntimeRecipeTemplates.js';
import type { RuntimeRecipeSources } from './runtimeSourceContracts.js';
import {
  attachMemberModelReadiness,
  captureActionModelReadiness,
  capturePreparedModelReference,
  prepareCapturedLaunchReadiness,
  prepareMemberModelReadiness,
  assertMemberModelReadinessFileHandoffsAvailable,
  assertPreparedMemberModelReadiness,
  installMemberModelReadinessFileKey,
  settleMemberModelReadinessFileHandoff,
} from './prepareTeamModelReadiness.js';
import type {
  CaptureModelReadinessTransfer,
  LocalModelReadinessAction,
  PreparedModelReadinessReference,
} from './prepareTeamModelReadiness.js';
import type { ReadinessManagement } from './PreparedModelReadinessSource.js';
import type { TeamProbeManagement } from './captureTeamProbePreparation.js';
import { applyLaunchConfiguration } from './launchConfiguration.js';
import { attachInitialRuntimeModelAdmission } from './PreparedModelReadinessSource.js';
import { captureMemberLauncherSourceSelection } from './captureRuntimeProcessOrigin.js';

export type RuntimeLaunchAsyncOperation =
  | 'capture'
  | 'start'
  | 'retry'
  | 'model.configuration.read';
export type RuntimeLaunchSyncOperation =
  | 'read'
  | 'configuration.read'
  | 'restorations.read'
  | 'resume.prepare';
export type RuntimeLaunchOperation = RuntimeLaunchAsyncOperation | RuntimeLaunchSyncOperation;
interface LaunchComposition {
  profile: TeamHostProfile;
  captureFingerprintIdentity(): CapturedHostFingerprintIdentity;
  captureTemplates?(): PreparedRuntimeRecipeTemplates | undefined;
  prepareTemplates?: PrepareRuntimeRecipeTemplates;
  hostIncarnation: string;
  sources?: RuntimeRecipeSources;
  teams: ReadonlyMap<string, HostedTeam>;
  capturedTeams: ReadonlyMap<string, HostedTeam>;
  launches: ReadonlyMap<string, TeamLaunchOwner>;
  retainedLaunches: ReadonlyMap<
    string,
    { team: HostedTeam; launch: TeamLaunchOwner; entries?: MemberEntry[] }
  >;
  entries: ReadonlyMap<string, MemberEntry>;
  readObservations?(teamId: string, launchId: string): readonly RuntimeMemberObservation[];
  initialRuntimeEditable?(): boolean;
  runtime: RuntimeOwner;
  modelReadiness?: TeamProbeManagement & ReadinessManagement;
  capture(
    teamId: string,
    commandId: string,
    raw: unknown,
    transfer?: CaptureModelReadinessTransfer
  ): Promise<string>;
  prepareSelected?(input: {
    teamId: string;
    launchId: string;
    memberIds: string[];
    assertPreparationCurrent(): void;
  }): Promise<unknown>;
  hasCurrentCapture(teamId: string): boolean;
  isSealed(): boolean;
  assertCurrent(): void;
}

/** Existing finite launch cases; workspace verification precedes any native member claim. */
export function executeRuntimeLaunch(
  options: LaunchComposition,
  teamId: string,
  operation: RuntimeLaunchSyncOperation,
  commandId: string,
  raw: unknown,
  readiness?: CaptureModelReadinessTransfer | LocalModelReadinessAction
): JsonValue;
export function executeRuntimeLaunch(
  options: LaunchComposition,
  teamId: string,
  operation: RuntimeLaunchOperation,
  commandId: string,
  raw: unknown,
  readiness?: CaptureModelReadinessTransfer | LocalModelReadinessAction
): JsonValue | Promise<JsonValue>;
export function executeRuntimeLaunch(
  options: LaunchComposition,
  teamId: string,
  operation: RuntimeLaunchOperation,
  commandId: string,
  raw: unknown,
  readiness?: CaptureModelReadinessTransfer | LocalModelReadinessAction
): JsonValue | Promise<JsonValue> {
  if (options.isSealed()) throw new TeamLaunchError('hold', 'sealed');
  options.assertCurrent();
  if (
    readiness &&
    (operation === 'capture'
      ? 'preparation' in readiness
      : operation !== 'start' || !('preparation' in readiness))
  )
    throw new TeamLaunchError('invalid', 'launch-readiness-operation');
  if (operation === 'model.configuration.read') {
    z.object({}).strict().parse(raw);
    const initial =
      options.capturedTeams.get(teamId) === undefined && options.launches.get(teamId) === undefined;
    const initialRuntimeEditable = options.initialRuntimeEditable;
    const prospective = () => {
      if (
        options.initialRuntimeEditable !== initialRuntimeEditable ||
        initial !==
          (options.capturedTeams.get(teamId) === undefined &&
            options.launches.get(teamId) === undefined)
      )
        throw new TeamLaunchError('hold', 'saved-model-runtime-history');
      if (initial) return initialRuntimeEditable?.() === true;
      return isUnstartedCaptureEditable({
        team: options.capturedTeams.get(teamId),
        launch: options.launches.get(teamId),
        retainedLaunches: options.retainedLaunches,
        entries: [...options.entries.values()],
        runtime: options.runtime,
        ...(options.readObservations ? { readObservations: options.readObservations } : {}),
      });
    };
    if (options.hasCurrentCapture(teamId) && !prospective())
      return Promise.resolve(
        modelConfigurationFromLaunch(
          executeRuntimeLaunch(options, teamId, 'configuration.read', commandId, {})
        )
      );
    const team = options.teams.get(teamId);
    if (!team) throw new TeamLaunchError('invalid', 'team');
    return readSavedTeamModelConfiguration({
      profile: options.profile,
      captureFingerprintIdentity: options.captureFingerprintIdentity,
      ...(options.captureTemplates ? { captureTemplates: options.captureTemplates } : {}),
      ...(options.prepareTemplates ? { prepareTemplates: options.prepareTemplates } : {}),
      ...(options.sources ? { sources: options.sources } : {}),
      team,
      assertOriginal: options.assertCurrent,
      assertCurrent: () => {
        options.assertCurrent();
        if (options.isSealed()) throw new TeamLaunchError('hold', 'sealed');
      },
      assertRuntimeHistory: () => {
        if (!prospective()) throw new TeamLaunchError('hold', 'saved-model-runtime-history');
      },
    });
  }
  if (operation === 'capture') {
    return options
      .capture(teamId, commandId, raw, readiness as CaptureModelReadinessTransfer | undefined)
      .then((launchId) =>
        executeRuntimeLaunch(options, teamId, 'configuration.read', commandId, { launchId })
      );
  }
  if (operation === 'restorations.read') z.object({ launchId: id }).strict().parse(raw);
  if (
    operation === 'resume.prepare' &&
    !(raw && typeof raw === 'object' && 'launchId' in raw && typeof raw.launchId === 'string')
  )
    throw new TeamLaunchError('invalid', 'launch-id');
  const requested =
    raw && typeof raw === 'object' && !Array.isArray(raw) && 'launchId' in raw
      ? raw.launchId
      : undefined;
  if (requested !== undefined && typeof requested !== 'string')
    throw new TeamLaunchError('invalid', 'launch-id');
  const selected =
    requested === undefined
      ? { team: options.capturedTeams.get(teamId), launch: options.launches.get(teamId) }
      : options.retainedLaunches.get(runtimeDigest({ teamId, launchId: requested }));
  if (!selected?.team || !selected.launch || selected.team.definition.binding.teamId !== teamId)
    throw new TeamLaunchError('invalid', 'team');
  const { team, launch } = selected;
  const readOriginal = (entry: MemberEntry) => {
    options.assertCurrent();
    if (
      entry.team.owner !== team.owner ||
      runtimeDigest(entry.team.definition.binding) !== runtimeDigest(team.definition.binding) ||
      entry.binding.runId !== (team.launchId ?? team.definition.scope.runId)
    )
      throw new TeamLaunchError('hold', 'profile-original');
    return readMemberProfileOriginal(entry);
  };
  const launchEntries =
    options.retainedLaunches.get(
      runtimeDigest({ teamId, launchId: team.launchId ?? team.definition.scope.runId })
    )?.entries ?? [...options.entries.values()].filter((entry) => entry.team === team);
  if (operation === 'restorations.read')
    return { ...readLaunchRestorations(launch, options.runtime) };
  if (operation === 'resume.prepare')
    return {
      ...prepareLaunchResume(launch, launchEntries, options.runtime, raw),
    };
  const startInput = operation === 'start' ? parseTeamLaunchStart(raw) : undefined;
  const retryInput =
    operation === 'retry'
      ? z
          .object({
            launchId: id,
            rosterRevision: id,
            attemptId: id,
            memberIds: z.array(id).min(1).max(256),
            expectedAttemptId: id.optional(),
          })
          .strict()
          .refine((input) => input.expectedAttemptId === undefined || input.memberIds.length === 1)
          .parse(raw)
      : undefined;
  if (operation === 'start' || operation === 'retry') {
    raw = structuredClone(raw);
    assertCapturedRosterCurrent(team, options.profile.principalId);
    team.owner.assertExecutionAllowed(options.profile.principalId);
  }
  const originalRevision =
    operation === 'start' || operation === 'retry'
      ? team.owner.withLaunchAuthority(
          options.profile.principalId,
          'control',
          (revision) => revision
        )
      : undefined;
  const assertStartCurrent = () => {
    options.assertCurrent();
    if (options.isSealed()) throw new TeamLaunchError('hold', 'sealed');
    assertCapturedRosterCurrent(team, options.profile.principalId);
    team.owner.withLaunchAuthority(options.profile.principalId, 'control', (revision) => {
      if (revision !== originalRevision) throw new TeamLaunchError('forbidden', 'launch-authority');
    });
    team.owner.assertExecutionAllowed(options.profile.principalId);
  };
  const isStartCurrent = () => {
    try {
      assertStartCurrent();
      return true;
    } catch {
      return false;
    }
  };
  const admittedAt = Date.now();
  const originalPreparation =
    startInput?.configuration &&
    launch.readPreparation(commandId, {
      sourceRosterRevision: startInput.rosterRevision,
      members: startInput.configuration.members.map(({ memberId, ...configuration }) => ({
        memberId,
        configuration: JSON.parse(JSON.stringify(configuration)) as JsonValue,
      })),
    });
  const runPrepared = (): JsonValue | Promise<JsonValue> => {
    const prospective = originalPreparation
      ? undefined
      : startInput?.configuration?.members.map(({ memberId, ...configuration }) => {
          const entry = launchEntries.find((candidate) => candidate.profile.memberId === memberId);
          if (!entry) throw new TeamLaunchError('invalid', 'launch-member');
          const profile = applyLaunchConfiguration(entry.baseProfile, configuration);
          profile.generation = entry.profile.generation;
          return { entry, profile };
        });
    const preparedChanges: PreparedMemberProfileChange[] = [];
    let action: ReturnType<typeof captureActionModelReadiness> | undefined;
    let initialAdmission = false;
    let preparedReferences = new Map<string, PreparedModelReadinessReference>();
    let preparedCutoff: number | undefined;
    const handoffs: {
      entry: MemberEntry;
      handoff: ReturnType<typeof installMemberModelReadinessFileKey>;
    }[] = [];
    const install = (
      entry: MemberEntry,
      prepared: PreparedModelReadinessReference,
      attemptId?: string
    ) => {
      if (!prepared.fileKey) return;
      const { configurationDigest, configurationIdentity } = readMemberProfilePairs(entry);
      const selected = launch.readModelReadiness({
        binding: entry.binding,
        configRevision: entry.profile.configRevision,
        configurationDigest,
        ...(configurationIdentity ? { configurationIdentity } : {}),
      });
      handoffs.push({
        entry,
        handoff: installMemberModelReadinessFileKey({
          launch,
          entry,
          prepared,
          expectedAttemptId: attemptId ?? selected.attempt.attemptId,
          hostIncarnation: options.hostIncarnation,
          assertCurrent: assertStartCurrent,
        }),
      });
    };
    const settle = () => {
      for (const { entry, handoff } of handoffs)
        settleMemberModelReadinessFileHandoff({
          launch,
          entry,
          handoff,
          hostIncarnation: options.hostIncarnation,
          assertCurrent: assertStartCurrent,
        });
    };
    const actorDigest = runtimeDigest({
      principalId: options.profile.principalId,
      revision: originalRevision,
    });
    const pendingOpenCode =
      operation === 'start'
        ? (() => {
            const summary = launch.read();
            const eligible = new Set(launch.readModelProbeSelection('read').memberIds);
            return launchEntries.filter(
              (entry) =>
                eligible.has(entry.profile.memberId) &&
                entry.profile.provider === 'opencode' &&
                summary.members.some(
                  (row) =>
                    row.memberId === entry.profile.memberId &&
                    runtimeDigest(row.binding) === runtimeDigest(entry.binding) &&
                    row.attempt.status !== 'skipped' &&
                    !row.attempt.claimed
                )
            );
          })()
        : [];
    const captureAction = () => {
      if (!pendingOpenCode.length || !readiness || !('preparation' in readiness)) return;
      if (!options.modelReadiness) throw new TeamLaunchError('hold', 'launch-readiness-required');
      const targets = pendingOpenCode.map((entry) => {
        const prepared = preparedChanges.find((change) => change.entry === entry);
        return {
          entry,
          profile: prepared?.profile ?? structuredClone(entry.profile),
          binding: entry.binding,
          profileIdentity: prepared?.profileIdentity ?? entry.profileIdentity,
        };
      });
      action = captureActionModelReadiness({
        management: options.modelReadiness,
        launch,
        targets,
        captureLauncherSource: (entry) =>
          captureMemberLauncherSourceSelection(options.profile, entry, options.sources),
        commandId,
        payload: raw,
        actorDigest,
        admittedAt,
        readiness,
        assertCurrent: assertStartCurrent,
      });
    };
    const retryMembers = retryInput?.memberIds;
    // An occurrence may replace the initial task or request bootstrap only. The
    // existing launch owner persists and compares this intent before beforeOpen.
    const initialPrompt =
      operation === 'start' &&
      raw &&
      typeof raw === 'object' &&
      'initialPrompt' in raw &&
      raw.initialPrompt !== undefined
        ? raw.initialPrompt
        : team.definition.savedSettings?.prompt;
    const run = () =>
      executeTeamLaunch({
        launch,
        members: runtimeLaunchMembers(team, launchEntries),
        entries: launchEntries,
        ...(options.readObservations
          ? {
              observations: options.readObservations(
                teamId,
                team.launchId ?? team.definition.scope.runId
              ),
            }
          : {}),
        operation,
        commandId,
        assertCurrent: assertStartCurrent,
        readOriginal,
        ...(prospective ? { preparedChanges } : {}),
        ...(pendingOpenCode.length
          ? {
              beforeStart: async () => {
                assertStartCurrent();
                if (initialAdmission) return;
                if (!options.modelReadiness)
                  throw new TeamLaunchError('hold', 'launch-readiness-required');
                if (action) {
                  preparedReferences = await action.prepare();
                  preparedCutoff = action.cutoff;
                } else {
                  const prepared = await prepareCapturedLaunchReadiness({
                    management: options.modelReadiness,
                    launch,
                    entries: pendingOpenCode,
                    commandId,
                    payload: raw,
                    principalId: options.profile.principalId,
                    isCurrent: isStartCurrent,
                  });
                  if (prepared) {
                    preparedReferences = prepared.references;
                    preparedCutoff = prepared.cutoff;
                  }
                }
                assertStartCurrent();
              },
            }
          : {}),
        ...(operation === 'start'
          ? {
              beforeOpen: () => {
                assertStartCurrent();
                assertMemberModelReadinessFileHandoffsAvailable(pendingOpenCode);
                for (const entry of pendingOpenCode) {
                  const prepared = preparedReferences.get(entry.profile.memberId);
                  if (!prepared) {
                    if (!initialAdmission)
                      throw new TeamLaunchError('hold', 'launch-readiness-required');
                    continue;
                  }
                  if (!options.modelReadiness)
                    throw new TeamLaunchError('hold', 'launch-readiness-required');
                  assertPreparedMemberModelReadiness({
                    management: options.modelReadiness,
                    profile: entry.profile,
                    prepared,
                    isCurrent: isStartCurrent,
                  });
                  if (initialAdmission) {
                    const { configurationDigest, configurationIdentity } =
                      readMemberProfilePairs(entry);
                    const original = launch.readModelReadiness({
                      binding: entry.binding,
                      configRevision: entry.profile.configRevision,
                      configurationDigest,
                      ...(configurationIdentity ? { configurationIdentity } : {}),
                    });
                    if (
                      runtimeDigest(original.reference ?? null) !==
                      runtimeDigest(prepared.reference)
                    )
                      throw new TeamLaunchError('hold', 'launch-readiness-required');
                  }
                }
                for (const entry of pendingOpenCode) {
                  const prepared = preparedReferences.get(entry.profile.memberId);
                  if (!prepared) continue;
                  if (!initialAdmission)
                    attachMemberModelReadiness({
                      launch,
                      entry,
                      reference: prepared.reference,
                      commandId,
                      actorDigest,
                      inputDigest: action?.inputDigest ?? runtimeDigest(raw),
                      cutoff: preparedCutoff!,
                    });
                  install(entry, prepared);
                }
                if (
                  !team.configurationRevision ||
                  typeof initialPrompt !== 'string' ||
                  !initialPrompt.trim()
                )
                  return;
                const lead = team.definition.members.find((member) => member.role === 'lead');
                if (!lead) throw new TeamLaunchError('hold', 'launch-lead');
                try {
                  team.connection.execute({
                    commandId: effectId('launch-prompt', team.definition.binding.teamId, commandId),
                    operation: 'message.send',
                    payload: { to: lead.name, text: initialPrompt },
                  });
                } catch {
                  throw new TeamLaunchError('hold', 'launch-prompt-pending');
                }
              },
            }
          : {}),
        payload:
          operation === 'read' || operation === 'configuration.read'
            ? (() => {
                z.object({ launchId: id.optional() }).strict().parse(raw);
                return {};
              })()
            : raw,
      });
    if (operation === 'start' || operation === 'retry') {
      return (async () => {
        try {
          for (const { entry, profile } of prospective ?? [])
            preparedChanges.push(
              await prepareMemberProfile({
                entry,
                profile,
                assertPreparationCurrent: assertStartCurrent,
                readOriginal: () => readOriginal(entry),
              })
            );
          assertStartCurrent();
          captureAction();
          if (
            pendingOpenCode.length &&
            !readiness &&
            pendingOpenCode.every(
              (entry) => entry.initialModelAdmission !== undefined && entry.selection === undefined
            )
          ) {
            preparedReferences = await attachInitialRuntimeModelAdmission({
              launch,
              entries: pendingOpenCode,
              method: 'team.launch.start',
              teamId,
              commandId,
              payload: raw,
              actorDigest,
              hostIncarnation: options.hostIncarnation,
              captureReference: capturePreparedModelReference,
              ...(options.modelReadiness ? { management: options.modelReadiness } : {}),
              assertCurrent: assertStartCurrent,
            });
            initialAdmission = true;
          }
          for (const entry of launchEntries) {
            if (retryMembers && !retryMembers.includes(entry.binding.memberId)) continue;
            await assertRuntimeWorktree(entry);
            assertStartCurrent();
          }
          assertStartCurrent();
          if (retryInput) {
            const retained = retryInput.memberIds.some((memberId) =>
              launch
                .memberActions()
                .read(memberId)
                .retries.some(
                  (row) => row.commandId === commandId || row.attemptId === retryInput.attemptId
                )
            );
            if (!retained) {
              const targets = launchEntries.filter(
                (entry) =>
                  entry.profile.provider === 'opencode' &&
                  retryInput.memberIds.includes(entry.profile.memberId)
              );
              assertMemberModelReadinessFileHandoffsAvailable(targets);
              for (const entry of targets) {
                const prepared = await prepareMemberModelReadiness({
                  launch,
                  entry,
                  isCurrent: isStartCurrent,
                  ...(options.modelReadiness ? { management: options.modelReadiness } : {}),
                });
                if (prepared) preparedReferences.set(entry.profile.memberId, prepared);
              }
              assertStartCurrent();
              assertMemberModelReadinessFileHandoffsAvailable(targets);
              for (const entry of targets) {
                const prepared = preparedReferences.get(entry.profile.memberId);
                if (prepared) {
                  if (!options.modelReadiness)
                    throw new TeamLaunchError('hold', 'launch-readiness-required');
                  assertPreparedMemberModelReadiness({
                    management: options.modelReadiness,
                    profile: entry.profile,
                    prepared,
                    isCurrent: isStartCurrent,
                  });
                }
              }
              for (const entry of targets) {
                const prepared = preparedReferences.get(entry.profile.memberId);
                if (prepared) install(entry, prepared, retryInput.attemptId);
              }
            }
          }
          return await run();
        } finally {
          settle();
        }
      })();
    }
    return run();
  };
  if ((operation === 'start' || operation === 'retry') && options.prepareSelected) {
    const summary = launch.read();
    const memberIds =
      retryInput?.memberIds ??
      summary.members
        .filter((row) => row.binding !== null && row.attempt.status !== 'skipped')
        .map((row) => row.memberId);
    if (
      (startInput?.launchId ?? retryInput?.launchId) !== summary.launchId ||
      memberIds.some((memberId) => !summary.members.some((row) => row.memberId === memberId))
    )
      throw new TeamLaunchError('conflict', 'launch-scope');
    const beforeSelection = runtimeDigest(summary);
    const assertPreparationCurrent = () => {
      assertStartCurrent();
      if (runtimeDigest(launch.read()) !== beforeSelection)
        throw new TeamLaunchError('hold', 'launch-selection-changed');
    };
    return (async () => {
      assertPreparationCurrent();
      if (memberIds.length)
        await options.prepareSelected!({
          teamId,
          launchId: summary.launchId,
          memberIds,
          assertPreparationCurrent,
        });
      assertPreparationCurrent();
      return runPrepared();
    })();
  }
  return runPrepared();
}
