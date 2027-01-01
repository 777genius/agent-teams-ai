import { LAUNCH_CAPTURE_BUDGET_MS } from '../management/readinessEpoch.js';
import { createHostCreationMethods } from './createTeamCreationMethods.js';
import { createHostProjectContextComposition } from './createHostProjectContextComposition.js';
import { createHostGroupComposition } from './createHostGroupComposition.js';
import { preflightNativeMemberModel } from './preflightNativeMemberModel.js';
import { createProviderManagementMethods } from './createProviderManagementMethods.js';
import { createHostProviderManagementComposition } from './createHostProviderManagementComposition.js';
import { createRuntimeSourceMethods } from './createRuntimeSourceMethods.js';
import { createHostScheduledRunComposition, scheduledRunPreparationPorts } from './createHostScheduledRunComposition.js';
import {
  envelopeSchema,
  parsePreparationEnvelope,
  parseRuntimeHostEnvelope,
  projectTeamHostRead,
  projectTeamHostCapabilities,
  equalFields,
  json,
  selectBoundHostTeam,
} from './teamHostEnvelope.js';
import { join } from 'node:path';
import { createHostTeamLifecycleComposition } from './createHostTeamLifecycleComposition.js';
import { createHostWorkSyncComposition } from './createHostWorkSyncComposition.js';
import { TeamOwnerStore } from '../adapters/team/TeamOwnerStore.js';
import { admitTeamNamespace } from '../adapters/team/admitTeamNamespace.js';
import { createRuntimeHostMethods } from './createRuntimeHostMethods.js';
import { createHostCrossTeamComposition } from './createHostCrossTeamComposition.js';
import { createProcessCustody } from './processCustody.js';
import { HostWindowsLaunch } from '../owned-process/HostWindowsLaunch.js';
import { HOST_CUSTODY_LAUNCH_MS } from '../owned-process/hostCustody.js';
import { createTeamProcessComposition } from './createTeamProcessComposition.js';
import { createTeamReviewComposition } from './TeamReviewComposition.js';
import { createStoppedImportComposition } from './createStoppedImportComposition.js';
import { createTeamAttachmentComposition } from './createTeamAttachmentComposition.js';
import { z } from 'zod';
import { boundProductCommandReceipt } from '../team/boundProductCommandReceipt.js';
import { acquireProfileWriterLease } from '../adapters/profile/ProfileWriterLease.js';
import { createFilesystemTeamOwner } from '../adapters/team/createFilesystemTeamOwner.js';
import { admitRegistryTeamNamespace } from '../adapters/team-registry/admitRegistryTeamNamespace.js';
import { FileTeamRegistryStore } from '../adapters/team-registry/FileTeamRegistryStore.js';
import { TeamRegistry } from '../team-registry/TeamRegistry.js';
import { hostedTeamDefinitionSchema } from '../team-registry/definition.js';
import { createHostServer } from '../index.js';
import { captureTeamHostSourceInstallation, installRuntimeSourceAuthority } from './readProfile.js';
import type { HostSourceInstallation } from './readProfile.js';
import { TEAM_HOST_DISPOSE_TIMEOUT_MS } from '../contracts.js';
import { AUTONOMOUS_GOAL_MAX_ATTEMPTS, TeamOwnerError } from '../team/contracts.js';
import { RuntimeOwnerError } from '../runtime/contracts.js';
import { TeamLaunchError } from '../team-launch/contracts.js';
import { RuntimeTeamCoordinator } from './RuntimeTeamCoordinator.js';
import {
  type CapturedPromptSuggestionNotice,
  captureTeamHostStartupOptions,
  PROMPT_SUGGESTION_PROVIDERS,
  type PromptSuggestionProvider,
} from './createCapturedPromptSuggestionBinding.js';
import { hasRetainedTeamRuntime } from './RuntimeTeamCaptures.js';
import type { ProviderManagementCoordinator } from './ProviderManagementCoordinator.js';
import { assertAccountNamespaces } from './assertAccountNamespaces.js';
import { ManagementCommandError } from '../management/commandRecords.js';
import { createTeamLaunchMethods } from './createTeamLaunchMethods.js';
import { replaceRosterPayloadSchema } from '../team/rosterSchema.js';
import { CreateTeamLaunchCoordinator } from './CreateTeamLaunchCoordinator.js';
import { teamHostProfileSchema } from './teamHostProfile.js';
import type { TeamHostProfile } from './teamHostProfile.js';

import type { HostServer, HostServerOptions } from '../index.js';
import type { JsonValue } from '../contracts.js';
import type { ProviderOAuthSnapshot } from '../management/contracts.js';
import type { TeamCommand } from '../team/contracts.js';
import type { TeamInputPreflight, TeamInputPreparation } from '../team/ports.js';
import type { HostedTeam } from './RuntimeTeamCoordinator.js';
import type {
  MemberProvider,
  MemberProviderContext,
} from '../adapters/providers/MemberProvider.js';
import type {
  ScheduledRunProvider,
  ScheduledRunProviderContext,
} from '../adapters/providers/ScheduledRunProvider.js';
export { teamHostProfileSchema } from './teamHostProfile.js';
export type { TeamHostProfile } from './teamHostProfile.js';

const id = z.string().min(1).max(256);

/**
 * Captured product owner and optional real provider Runtime. Aggregate bootstrap
 * readiness is separate from an individual native member's readiness.
 */
export function createTeamHost(
  rawProfile: TeamHostProfile,
  streams: Pick<HostServerOptions, 'input' | 'output' | 'limits' | 'onTransportFailure'>,
  composition?: {
    createProvider?(context: MemberProviderContext): MemberProvider;
    createScheduledProvider?(context: ScheduledRunProviderContext): ScheduledRunProvider;
    /** Separate captured app preference per provider, evaluated only when the Host is constructed. */
    promptSuggestionProviders?: readonly PromptSuggestionProvider[];
    reviewFlowDefaultsDirectory?: string;
  },
  sourceInstallation: HostSourceInstallation | undefined = captureTeamHostSourceInstallation(streams)
): HostServer {
  const profile = structuredClone(teamHostProfileSchema.parse(rawProfile));
  composition ??= captureTeamHostStartupOptions(streams);
  // CLI/Main owns this app-level preference. Profile remains digest-bound and
  // existing sessions are never interrupted to apply a change.
  const promptSuggestionProviders: readonly PromptSuggestionProvider[] =
    composition?.promptSuggestionProviders ??
    (profile.promptSuggestions?.enabled ? PROMPT_SUGGESTION_PROVIDERS : []);
  assertAccountNamespaces([
    ...(profile.runtime?.members ?? []),
    ...(profile.runtime?.providerTemplates ?? []),
    ...(profile.management ?? []),
  ]);
  const lease = acquireProfileWriterLease(profile.owner.storageRoot);
  let sealed = false;
  let runtime: RuntimeTeamCoordinator | undefined;
  let management: ProviderManagementCoordinator | undefined;
  let scheduledRuns: ReturnType<typeof createHostScheduledRunComposition> | undefined;
  let projects: ReturnType<typeof createHostProjectContextComposition> | undefined;
  let emitOAuthProgress: ((snapshot: ProviderOAuthSnapshot) => void) | undefined;
  let emitPromptSuggestion: ((notice: CapturedPromptSuggestionNotice) => void) | undefined;
  try {
    const sourceAuthority =
      sourceInstallation === undefined
        ? undefined
        : installRuntimeSourceAuthority(profile, lease, sourceInstallation);
    const processCustody = createProcessCustody(profile.processCustody);
    const retainedWindowsLaunch =
      profile.processCustody && 'kind' in profile.processCustody
        ? new HostWindowsLaunch(() => server.nativeCustody)
        : undefined;
    const providerManagement = createHostProviderManagementComposition(
      profile,
      () => {
        if (sealed) throw new ManagementCommandError('held');
        lease.assertCurrent();
      },
      (snapshot) => emitOAuthProgress?.(snapshot),
      processCustody,
      lease.assertCurrent,
      retainedWindowsLaunch,
      sourceAuthority
    );
    management = providerManagement.management;
    const sources = providerManagement.sources;
    const initializeRuntimeSources =
      sources || profile.runtime?.providerTemplates?.length
        ? providerManagement.initialize
        : undefined;
    const captureTemplates = providerManagement.captureTemplates;
    const teams = new Map<string, HostedTeam>();
    const assertCurrent = () => {
      if (sealed) throw new TeamOwnerError('hold');
      lease.assertCurrent();
    };
    if (profile.runtime)
      scheduledRuns = createHostScheduledRunComposition({
        profile,
        teams,
        assertWriter: () => lease.assertCurrent(),
        ...(sources ? { sources } : {}),
        ...scheduledRunPreparationPorts(providerManagement),
        ...(initializeRuntimeSources ? { initializeSources: initializeRuntimeSources } : {}),
        ...(processCustody ? { processCustody } : {}),
        ...(retainedWindowsLaunch ? { retainedWindowsLaunch } : {}),
        ...(composition?.createScheduledProvider
          ? { createProvider: composition.createScheduledProvider }
          : {}),
      });
    const inputPreflight: TeamInputPreflight = (input) => {
      if (!runtime) throw new TeamOwnerError('hold');
      return runtime.preflightInput(input);
    };
    const prepareInput: TeamInputPreparation = (input, assertOriginal) => {
      if (!runtime) throw new TeamOwnerError('hold');
      return runtime.prepareInput(input, assertOriginal);
    };
    const crossTeam = createHostCrossTeamComposition({
      profile,
      teams,
      assertCurrent,
      activeInputs: (binding) => runtime?.crossTeamActiveInputs(binding) ?? [],
      inputPreflight,
      prepareInput,
      resolveTarget: (...args) => {
        if (!projects) throw new TeamOwnerError('hold');
        return projects.contexts.resolveCrossTeamTarget(...args);
      },
      assertPair: (...args) => {
        if (!projects) throw new TeamOwnerError('hold');
        projects.contexts.assertCrossTeamPair(...args);
      },
    });
    const groups = createHostGroupComposition({
      profile,
      teams,
      assertCurrent,
      getRun: async (teamId, memberName) => runtime?.groupRun(teamId, memberName) ?? null,
      kick: () => runtime?.kick(),
    });
    const processes = createTeamProcessComposition({
      profile,
      teams,
      assertCurrent,
      ...(processCustody ? { native: processCustody } : {}),
      ...(retainedWindowsLaunch ? { windows: retainedWindowsLaunch.registeredProcesses } : {}),
    });
    const lifecycle = createHostTeamLifecycleComposition({
      profile,
      teams,
      assertCurrent,
      assertWriter: () => lease.assertCurrent(),
      isShuttingDown: () => sealed,
      runtime: () => runtime,
      importer: () => imports,
      registry: () => projects?.registry,
      ...(processCustody ? { processCustody } : {}),
      ...(retainedWindowsLaunch ? { windows: retainedWindowsLaunch.registeredProcesses } : {}),
    });
    const workSync = createHostWorkSyncComposition({
      teamsBasePath: join(profile.owner.storageRoot, 'teams'),
      identity: (teamId, principalId) => lifecycle.storage.identity(teamId, principalId),
      assertCurrent,
    });
    const attachTeam = (definition: TeamHostProfile['teams'][number], dynamic = false): void => {
      if (lifecycle.retirement.isRetired(definition)) return;
      const prior = teams.get(definition.binding.teamId);
      if (dynamic && prior && equalFields(prior.definition, definition)) {
        if (dynamic) prior.connection.readRoster();
        return;
      }
      if (
        definition.binding.backendId !== profile.owner.ownerId ||
        definition.binding.teamId !== definition.scope.teamId ||
        teams.has(definition.binding.teamId) ||
        [...teams.values()].some(
          (team) =>
            team.definition.binding.teamName.toLowerCase() ===
            definition.binding.teamName.toLowerCase()
        )
      )
        throw new TeamOwnerError('invalid');
      admitTeamNamespace(profile.owner.storageRoot, definition.binding);
      const store = new TeamOwnerStore(profile.owner.storageRoot, definition.binding.teamName);
      const team = createFilesystemTeamOwner({
        store,
        root: profile.owner.storageRoot,
        ...(composition?.reviewFlowDefaultsDirectory
          ? { reviewFlowDefaultsDirectory: composition.reviewFlowDefaultsDirectory }
          : {}),
        binding: definition.binding,
        crossTeamSourceAuthority: crossTeam.sourceAuthorized,
        inputPreflight,
        prepareInput,
        ...(definition.savedSettings === undefined
          ? {}
          : { savedSettings: definition.savedSettings }),
        members: definition.members.map(({ memberId, name, role, delivery, settings }) => ({
          memberId,
          name,
          role,
          ...(delivery ? { delivery } : {}),
          ...(settings === undefined ? {} : { settings }),
        })),
        grants: definition.grants.map(({ principalId, memberName, permissions, revoked }) => ({
          principalId,
          memberName,
          permissions,
          ...(revoked === undefined ? {} : { revoked }),
        })),
        assertRosterEditable: (members, pending) => {
          if (runtime) runtime.assertRosterEditable(definition.binding.teamId, members, pending);
          else if (members.some((member) => member.delivery)) throw new TeamOwnerError('hold');
        },
      });
      // Bootstrap must prove the product owner and captured principal are readable.
      if (dynamic) team.connect(profile.principalId).readRoster();
      lifecycle.stores.set(definition.binding.teamId, store);
      teams.set(definition.binding.teamId, {
        // Retained selections mutate the hosted projection, never the captured profile.
        definition: structuredClone(definition),
        owner: team,
        connection: team.connect(profile.principalId, (capture, mode) =>
          runtime?.readConversation(capture, mode)
        ),
        operatorPrincipalId: profile.principalId,
      });
    };
    for (const definition of profile.teams) attachTeam(definition);
    const imports = createStoppedImportComposition({
      profile,
      assertCurrent,
      assertLifecycleWriter: () => lease.assertCurrent(),
      isRetired: lifecycle.retirement.isRetired,
      attach: (definition) => attachTeam(definition, true),
      validateConfiguration(raw) {
        const definition = hostedTeamDefinitionSchema.parse(raw);
        if (
          definition.binding.backendId !== profile.owner.ownerId ||
          definition.scope.teamId !== definition.binding.teamId ||
          !profile.creation?.contextIds.includes(definition.scope.projectId) ||
          definition.scope.workspaceId !== definition.scope.projectId ||
          definition.members.some((member) => member.delivery)
        )
          throw new TeamOwnerError('invalid');
      },
    });
    const attachments = createTeamAttachmentComposition({
      profile,
      teams,
      read: imports?.readTaskAttachment,
      assertCurrent,
    });
    const registry = profile.creation
      ? new TeamRegistry({
          ownerId: profile.owner.ownerId,
          profileId: profile.owner.profileId,
          principalId: profile.principalId,
          contextIds: profile.creation.contextIds,
          staticTeams: profile.teams,
          additionalCatalog: () => imports?.catalog() ?? { teams: [], held: [] },
          isRetired: lifecycle.retirement.isRetired,
          store: new FileTeamRegistryStore(profile.owner.storageRoot, () => lease.assertCurrent()),
          assertWriter: () => lease.assertCurrent(),
          admit: (definition, fresh, bootstrapPublished) =>
            admitRegistryTeamNamespace(
              profile.owner.storageRoot,
              definition.binding,
              fresh,
              bootstrapPublished
            ),
          attach: (definition) => attachTeam(definition, true),
        })
      : undefined;
    registry?.restore();
    imports?.restorePublished();
    // Saved configuration survives a stale private runtime descriptor. Product
    // APIs remain usable; native allocation requires a fresh explicit capture.
    const runtimeTeams = teams;
    if (profile.runtime || hasRetainedTeamRuntime(profile, teams))
      runtime = new RuntimeTeamCoordinator({
        profile,
        teams: runtimeTeams,
        captureFingerprintIdentity: providerManagement.captureFingerprintIdentity,
        prepareTemplates: providerManagement.prepareTemplates,
        ...(sources ? { sources } : {}),
        captureTemplates,
        ...(initializeRuntimeSources ? { initializeSources: initializeRuntimeSources } : {}),
        workSync,
        ...(management
          ? {
              modelReadiness: management,
              nativeMemberModelPreflight: (input) =>
                preflightNativeMemberModel({ ...input, management: management! }),
            }
          : {}),
        ...(processCustody ? { processCustody } : {}),
        ...(retainedWindowsLaunch ? { retainedWindowsLaunch } : {}),
        groups: (entry, capture, current) => groups.member(entry, capture, current),
        crossTeam: (team, principal, binding, current) =>
          crossTeam.memberPort(team, principal, binding, current),
        assertWriter: () => lease.assertCurrent(),
        ...(promptSuggestionProviders.length > 0
          ? {
              promptSuggestionProviders,
              onPromptSuggestion: (notice: CapturedPromptSuggestionNotice) =>
                emitPromptSuggestion?.(notice),
            }
          : {}),
        ...(composition?.createProvider ? { createProvider: composition.createProvider } : {}),
      });
    projects = createHostProjectContextComposition({
      profile,
      teams,
      stores: lifecycle.stores,
      ...(registry ? { registry } : {}),
      runtime: () => runtime,
      assertCurrent,
      ...(imports ? { importOrigin: imports.origin } : {}),
    });
    const creationLaunch =
      registry && runtime && management
        ? new CreateTeamLaunchCoordinator({
            profile,
            prepareTemplates: providerManagement.prepareTemplates,
            ...(sources ? { sources } : {}),
            captureTemplates,
            ...(initializeRuntimeSources ? { initializeSources: initializeRuntimeSources } : {}),
            registry,
            projects: projects.contexts,
            runtime,
            management,
            team: (teamId) => teams.get(teamId),
            assertCurrent: () => {
              if (sealed) throw new TeamLaunchError('hold', 'sealed');
              lease.assertCurrent();
            },
          })
        : undefined;

    const method = (
      operation:
        | 'execute'
        | 'lookup'
        | 'getTask'
        | 'listTasks'
        | 'snapshot'
        | 'identity.read'
        | 'review-flow.read'
        | 'goal.control'
        | 'messages.page'
        | 'activity.logs'
        | 'activity.stats'
        | 'lead.activity'
        | 'lead.context'
        | 'changes'
        | 'roster.read'
        | 'roster.lookup'
        | 'roster.replace'
    ): NonNullable<HostServerOptions['methods']>[string] => ({
      lane: operation === 'execute' || operation === 'roster.replace' ? 'work' : 'control',
      async handle(raw, context): Promise<JsonValue> {
        try {
          if (sealed) throw new TeamOwnerError('hold');
          lease.assertCurrent();
          const input = parsePreparationEnvelope(raw, `team.${operation}`);
          const selected = selectBoundHostTeam(input, profile.owner, teams);
          if (!selected) throw new TeamOwnerError('forbidden');
          const target = { team: selected, handleId: input.binding.handleId };
          if (input.liveRoster) {
            const project = await projects!.definitions.execute(target, {
              teamId: selected.definition.binding.teamId,
              method: `team.${operation}` as 'team.roster.replace' | 'team.roster.lookup',
              commandId: input.commandId,
              payload: input.payload,
              binding: input.binding,
              conversation: input.liveRoster,
              ...(input.localModelReadinessOrigin
                ? { localModelReadinessOrigin: input.localModelReadinessOrigin }
                : {}),
            });
            if (project) return json(project);
            if (input.liveRoster.phase !== 'read')
              projects!.contexts.assertDefinitionAdmission(target);
            if (runtime)
              return json(
                await runtime.executeLiveRoster({
                  teamId: selected.definition.binding.teamId,
                  method: `team.${operation}` as 'team.roster.replace' | 'team.roster.lookup',
                  commandId: input.commandId,
                  payload: input.payload,
                  binding: input.binding,
                  conversation: input.liveRoster,
                  ...(input.localModelReadinessOrigin
                    ? { localModelReadinessOrigin: input.localModelReadinessOrigin }
                    : {}),
                })
              );
            if (input.liveRoster.phase === 'continue') throw new TeamOwnerError('hold');
          }
          const connection = selected.connection;
          if (operation === 'goal.control') {
            const payload = z
              .strictObject({
                goalId: id,
                expectedRevision: z.number().int().positive(),
                action: z.enum(['stop', 'resume', 'extend', 'close']),
                deadlineAt: z.string().optional(),
                attemptLimit: z.number().int().min(1).max(AUTONOMOUS_GOAL_MAX_ATTEMPTS).optional(),
              })
              .parse(input.payload);
            const control = {
              commandId: input.commandId,
              goalId: payload.goalId,
              expectedRevision: payload.expectedRevision,
              action: payload.action,
              ...(payload.deadlineAt === undefined ? {} : { deadlineAt: payload.deadlineAt }),
              ...(payload.attemptLimit === undefined ? {} : { attemptLimit: payload.attemptLimit }),
            };
            const value = selected.owner.goals.control(
              profile.principalId,
              control,
              !!runtime?.goalReadyFor(selected.definition.binding.teamId, payload.action, selected.owner.goals)
            );
            runtime?.kick();
            return { ok: true, value: json(value) };
          }
          const observation = projectTeamHostRead(operation, input, {
            profile,
            selected,
            connection,
            target,
            projects: projects!,
            runtime,
          });
          if (observation !== undefined) return observation;
          if (operation === 'roster.replace') {
            const payload = replaceRosterPayloadSchema.parse(input.payload);
            const project = await projects!.definitions.execute(target, {
              teamId: selected.definition.binding.teamId,
              method: 'team.roster.replace',
              commandId: input.commandId,
              payload,
              binding: input.binding,
              conversation: { phase: 'capture', remainingMs: LAUNCH_CAPTURE_BUDGET_MS },
            });
            if (project) return json(project);
            projects!.contexts.assertDefinitionAdmission(target);
            return {
              ok: true,
              value: json(connection.replaceRoster({ ...payload, commandId: input.commandId })),
            };
          }
          const payload = z
            .object({ operation: id, payload: z.unknown() })
            .strict()
            .parse(input.payload);
          const command = { ...payload, commandId: input.commandId } as TeamCommand;
          const owner = selected.owner,
            projectContexts = projects!.contexts;
          const prepared = connection.executePrepared?.bind(connection);
          const assertRequest = () => {
            assertCurrent();
            if (
              context.signal.aborted ||
              selectBoundHostTeam(input, profile.owner, teams) !== selected ||
              selected.owner !== owner ||
              selected.connection !== connection ||
              projects!.contexts !== projectContexts
            )
              throw new TeamOwnerError('hold');
            if (command.operation !== 'task.board.review-flow')
              projectContexts.assertProductMutation(target);
          };
          let receipt;
          let prepareHostCost: Parameters<typeof connection.execute>[1];
          try {
            assertRequest();
            if (!prepared) throw new TeamOwnerError('hold');
            if (
              command.operation === 'message.send' &&
              command.payload?.nativeCommand === true &&
              !connection.lookup(input.commandId, command)
            ) {
              if (!runtime) throw new TeamOwnerError('invalid');
              prepareHostCost = runtime.assertNativeMessage(
                selected.definition.binding.teamId,
                command
              );
            }
            const preparationContext = {
              assertCurrent: assertRequest,
              ...(prepareHostCost ? { prepareHostCost } : {}),
            };
            if (command.operation === 'task.board.review-flow')
              receipt =
                projects!.review.execute(target, command) ??
                (await prepared(command, preparationContext));
            else {
              if (
                command.operation === 'message.send' &&
                command.payload.autonomousGoal &&
                !connection.lookup(input.commandId, command)
              ) {
                if (!runtime) throw new TeamOwnerError('hold');
                const goalRuntime = runtime,
                  recipient = command.payload.to;
                const intake = goalRuntime.goalIntake(
                  selected.definition.binding.teamId,
                  recipient
                );
                receipt = await owner.executePreparedGoalCommand(
                  profile.principalId,
                  command,
                  { intake },
                  () => {
                    assertRequest();
                    if (
                      runtime !== goalRuntime ||
                      !equalFields(
                        intake.binding,
                        goalRuntime.goalIntake(selected.definition.binding.teamId, recipient)
                          .binding
                      )
                    )
                      throw new TeamOwnerError('hold');
                  },
                  preparationContext
                );
              } else receipt = await prepared(command, preparationContext);
            }
            assertRequest();
          } catch (error) {
            if (
              !(error instanceof TeamOwnerError) ||
              error.code !== 'hold' ||
              !runtime ||
              !runtimeTeams.has(selected.definition.binding.teamId) ||
              command.operation === 'message.send' ||
              command.operation === 'task.board.review-flow'
            )
              throw error;
            assertRequest();
            if (!connection.lookup(input.commandId, command)) throw error;
            await runtime.settleTeamCommands(selected.definition.binding.teamId);
            assertRequest();
            const saved = connection.lookup(input.commandId, command);
            if (!saved || (saved.phase !== 'completed' && saved.phase !== 'rejected')) throw error;
            receipt = saved;
          } finally {
            runtime?.kick();
          }
          return { ok: true, value: boundProductCommandReceipt(receipt) };
        } catch (error) {
          const code =
            error instanceof TeamOwnerError
              ? error.code
              : error instanceof z.ZodError
                ? 'invalid'
                : 'hold';
          return { ok: false, code, outcome: code === 'hold' ? 'unknown' : 'rejected' };
        }
      },
    });

    const { registryMethods, creationMethods } = createHostCreationMethods({
      profile,
      registry,
      creationLaunch,
      isSealed: () => sealed,
      assertWriter: () => lease.assertCurrent(),
      trackPreparation: (action) => providerManagement.trackPreparation(action),
    });

    const launchMethods = createTeamLaunchMethods({
      profile,
      teams,
      contexts: projects.contexts,
      assertCurrent,
      ...(runtime ? { runtime } : {}),
      ...(management ? { management } : {}),
    });

    const runtimeMethods = runtime
      ? createRuntimeHostMethods({
          runtime,
          parse(raw, method) {
            if (sealed) throw new RuntimeOwnerError('hold');
            lease.assertCurrent();
            return parseRuntimeHostEnvelope(raw, method, profile.owner, teams);
          },
        })
      : {};

    const managementMethods = createProviderManagementMethods(management, () => sealed);

    const review = createTeamReviewComposition({
      profile,
      assertCurrent,
      readInitialRuntimeObservations: () => runtime?.readInitialRuntimeObservations() ?? [],
      select(raw) {
        const input = envelopeSchema.parse(raw),
          team = selectBoundHostTeam(input, profile.owner, teams);
        if (!team) throw new TeamOwnerError('forbidden');
        team.connection.readRoster();
        return { commandId: input.commandId, payload: input.payload, team };
      },
    });

    const server: HostServer = createHostServer({
      ...streams,
      ...(retainedWindowsLaunch ? { nativeCustody: { timeoutMs: HOST_CUSTODY_LAUNCH_MS } } : {}),
      // Runtime/provider drain and final backup must finish before the original lease is released.
      limits: { disposeTimeoutMs: TEAM_HOST_DISPOSE_TIMEOUT_MS, ...streams.limits },
      ...(profile.reviewTransport ? { reviewTransport: profile.reviewTransport } : {}),
      buildId: profile.owner.buildId,
      capabilities: projectTeamHostCapabilities({
        profile,
        registry: !!registry,
        imports: !!imports,
        creationLaunch: !!creationLaunch,
        sources: !!sources,
        scheduledRuns: !!scheduledRuns,
        runtime: !!runtime,
        management: !!management,
        groups: groups.methods,
        crossTeam: crossTeam.methods,
        processes: processes.methods,
        lifecycle: lifecycle.methods,
      }),
      methods: {
        'team.execute': method('execute'),
        'team.lookup': method('lookup'),
        'team.task.get': method('getTask'),
        'team.tasks.list': method('listTasks'),
        'team.snapshot': method('snapshot'),
        'team.identity.read': method('identity.read'),
        'team.goal.control': method('goal.control'),
        'team.review-flow.read': method('review-flow.read'),
        'team.messages.page': method('messages.page'),
        'team.roster.read': method('roster.read'),
        'team.roster.lookup': method('roster.lookup'),
        'team.roster.replace': method('roster.replace'),
        'team.changes.read': method('changes'),
        ...(runtime
          ? {
              'team.lead.activity.read': method('lead.activity'),
              'team.lead.context.read': method('lead.context'),
              'team.activity.logs.read': method('activity.logs'),
              'team.activity.stats.read': method('activity.stats'),
            }
          : {}),
        ...registryMethods,
        ...projects.methods,
        ...groups.methods,
        ...crossTeam.methods,
        ...processes.methods,
        ...lifecycle.methods,
        ...imports?.methods,
        ...attachments.methods,
        ...creationMethods,
        ...managementMethods,
        ...createRuntimeSourceMethods(sources, management, assertCurrent),
        ...runtimeMethods,
        ...scheduledRuns?.methods,
        ...launchMethods,
        ...review.methods,
      },
      onSeal() {
        review.seal();
        sealed = true;
        for (const team of teams.values()) team.owner.sealPreparedCommands();
        runtime?.seal();
        scheduledRuns?.seal();
        management?.seal();
        sources?.seal();
      },
      async onDispose(_reason, deadlineMs) {
        review.seal();
        let qualificationsSettled = false;
        try {
          const cleanup = Promise.allSettled([
            ...[...teams.values()].map((team) => team.owner.settlePreparedCommands()),
            runtime?.close(),
            scheduledRuns?.close(),
            management?.close(),
            sources?.close(),
            providerManagement.settlePreparations(),
            workSync.close(),
          ]);
          // Start actual allocated cleanup before joining unrelated material preparation.
          const qualifications = server.nativeCustody?.drainQualifications(deadlineMs);
          const results = await cleanup;
          const backups = await Promise.allSettled([lifecycle.shutdown()]);
          qualificationsSettled = qualifications === undefined || (await qualifications).confirmed;
          if (!qualificationsSettled) throw new ManagementCommandError('held');
          const failure = [...results, ...backups].find((result) => result.status === 'rejected');
          if (failure?.status === 'rejected') throw failure.reason;
        } finally {
          if (qualificationsSettled) lease.release();
        }
      },
    });
    emitOAuthProgress = (snapshot) => {
      if (!sealed) server.notifyData('management.oauth.progress', json(snapshot));
    };
    emitPromptSuggestion = (notice) => {
      // Auxiliary, bounded, best-effort notification; never changes Team/Runtime result.
      if (!sealed && promptSuggestionProviders.length > 0)
        server.notifyData('runtime.prompt-suggestion.updated', json(notice));
    };
    runtime?.kick(); // Resume original durable obligations on startup, without opening/adopting native sessions.
    return server;
  } catch (error) {
    sealed = true;
    runtime?.seal();
    scheduledRuns?.seal();
    management?.seal();
    lease.release();
    throw error;
  }
}

export type {
  LocalModelReadinessOrigin,
  LocalModelReadinessPreparation,
  ReadinessSourceReference,
} from '../management/commandRecords.js';
export { localModelReadinessTransferSchema } from './prepareTeamModelReadiness.js';
export type { LocalModelReadinessTransfer } from './prepareTeamModelReadiness.js';
export {
  actualCaptureReadinessCommandId,
  localModelReadinessCaptureSchema,
  localModelReadinessCaptureViewSchema,
} from '../team-launch/launchReadiness.js';
export type {
  LocalModelReadinessCapture,
  LocalModelReadinessCaptureView,
} from '../team-launch/launchReadiness.js';
export { parseLiveRosterResponse } from '../team/liveRosterMembership.js';
export type { LiveRosterPrivateInput } from '../team/liveRosterMembership.js';
