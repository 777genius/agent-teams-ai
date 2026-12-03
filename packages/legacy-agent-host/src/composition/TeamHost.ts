import { createTeamCreationMethods, createTeamRegistryMethods } from './createTeamCreationMethods.js';
import { createHostProjectContextComposition } from './createHostProjectContextComposition.js';
import { createHostGroupComposition } from './createHostGroupComposition.js';
import { preflightNativeMemberModel } from './preflightNativeMemberModel.js';
import { createProviderManagementMethods } from './createProviderManagementMethods.js';
import { createHostProviderManagementComposition } from './createHostProviderManagementComposition.js';
import { createRuntimeSourceMethods } from './createRuntimeSourceMethods.js';
import { createHostScheduledRunComposition } from './createHostScheduledRunComposition.js';
import { envelopeSchema, parsePreparationEnvelope, parseCreationEnvelope, equalFields, hostOwnerSchema, json, selectBoundHostTeam } from './teamHostEnvelope.js';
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
import { parseMessagesPageQuery } from './parseMessagesPageQuery.js';
import { boundProductCommandReceipt } from '../team/boundProductCommandReceipt.js';
import { acquireProfileWriterLease } from '../adapters/profile/ProfileWriterLease.js';
import { createFilesystemTeamOwner } from '../adapters/team/createFilesystemTeamOwner.js';
import { admitRegistryTeamNamespace } from '../adapters/team-registry/admitRegistryTeamNamespace.js';
import { FileTeamRegistryStore } from '../adapters/team-registry/FileTeamRegistryStore.js';
import { TeamRegistry } from '../team-registry/TeamRegistry.js';
import { hostedTeamDefinitionSchema } from '../team-registry/definition.js';
import { createHostServer } from '../index.js';
import { captureTeamHostStartupOptions } from './captureTeamHostStartupOptions.js';
import { TEAM_HOST_DISPOSE_TIMEOUT_MS } from '../contracts.js';
import { TeamOwnerError } from '../team/contracts.js';
import { RuntimeOwnerError } from '../runtime/contracts.js';
import { TeamLaunchError } from '../team-launch/contracts.js';
import { RuntimeTeamCoordinator } from './RuntimeTeamCoordinator.js';
import { type CapturedPromptSuggestionNotice, PROMPT_SUGGESTION_PROVIDERS, type PromptSuggestionProvider } from './createCapturedPromptSuggestionBinding.js';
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
import type { TeamInputPreflight } from '../team/ports.js';
import type { HostedTeam } from './RuntimeTeamCoordinator.js';
import type { MemberProvider, MemberProviderContext } from '../adapters/providers/MemberProvider.js';
import type { ScheduledRunProvider, ScheduledRunProviderContext } from '../adapters/providers/ScheduledRunProvider.js';
export { teamHostProfileSchema } from './teamHostProfile.js';
export type { TeamHostProfile } from './teamHostProfile.js';

const id = z.string().min(1).max(256);
const segment = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/);

/**
 * Captured product owner and optional real provider Runtime. Aggregate bootstrap
 * readiness is separate from an individual native member's readiness.
 */
export function createTeamHost(
  rawProfile: TeamHostProfile,
  streams: Pick<HostServerOptions, 'input' | 'output' | 'limits'>,
  composition?: { createProvider?(context: MemberProviderContext): MemberProvider;
    createScheduledProvider?(context: ScheduledRunProviderContext): ScheduledRunProvider;
    /** Separate captured app preference per provider, evaluated only when the Host is constructed. */
    promptSuggestionProviders?: readonly PromptSuggestionProvider[]; reviewFlowDefaultsDirectory?: string }
): HostServer {
  const profile = structuredClone(teamHostProfileSchema.parse(rawProfile));
  composition ??= captureTeamHostStartupOptions(streams);
  // CLI/Main owns this app-level preference. Profile remains digest-bound and
  // existing sessions are never interrupted to apply a change.
  const promptSuggestionProviders: readonly PromptSuggestionProvider[] = composition?.promptSuggestionProviders ?? (profile.promptSuggestions?.enabled ? PROMPT_SUGGESTION_PROVIDERS : []);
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
    const processCustody = createProcessCustody(profile.processCustody);
    const retainedWindowsLaunch = profile.processCustody && 'kind' in profile.processCustody
      ? new HostWindowsLaunch(() => server.nativeCustody) : undefined;
    const providerManagement = createHostProviderManagementComposition(profile, () => {
      if (sealed) throw new ManagementCommandError('held');
      lease.assertCurrent();
    }, snapshot => emitOAuthProgress?.(snapshot), processCustody, () => lease.assertCurrent(), retainedWindowsLaunch);
    management = providerManagement.management;
    const sources = providerManagement.sources;
    const initializeRuntimeSources = sources || profile.runtime?.providerTemplates?.length
      ? providerManagement.initialize : undefined;
    const captureTemplates = providerManagement.captureTemplates;
    const teams = new Map<string, HostedTeam>();
    const assertCurrent = () => {
      if (sealed) throw new TeamOwnerError('hold');
      lease.assertCurrent();
    };
    if (profile.runtime) scheduledRuns = createHostScheduledRunComposition({ profile, teams,
      assertWriter: () => lease.assertCurrent(), ...(sources ? { sources } : {}), captureTemplates,
      ...(initializeRuntimeSources ? { initializeSources: initializeRuntimeSources } : {}),
      ...(processCustody ? { processCustody } : {}),
      ...(retainedWindowsLaunch ? { retainedWindowsLaunch } : {}),
      ...(composition?.createScheduledProvider ? { createProvider: composition.createScheduledProvider } : {}) });
    const inputPreflight: TeamInputPreflight = input => {
      if (!runtime) throw new TeamOwnerError('hold');
      return runtime.preflightInput(input);
    };
    const crossTeam = createHostCrossTeamComposition({
      profile,
      teams,
      assertCurrent,
      activeInputs: (binding) => runtime?.crossTeamActiveInputs(binding) ?? [],
      inputPreflight,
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
        ...(composition?.reviewFlowDefaultsDirectory ? { reviewFlowDefaultsDirectory: composition.reviewFlowDefaultsDirectory } : {}),
        binding: definition.binding,
        crossTeamSourceAuthority: crossTeam.sourceAuthorized,
        inputPreflight,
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
        assertRosterEditable: (members) => {
          if (runtime) runtime.assertRosterEditable(definition.binding.teamId, members);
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
        connection: team.connect(profile.principalId, (capture, mode) => runtime?.readConversation(capture, mode)),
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
        profile: {
          ...profile,
          ...(profile.runtime ? { runtime: {
            ...profile.runtime,
            members: profile.runtime.members.filter((member) => teams.has(member.teamId)),
          } } : {}),
        },
        teams: runtimeTeams,
        captureFingerprintIdentity: providerManagement.captureFingerprintIdentity,
        ...(sources ? { sources } : {}), captureTemplates,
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
          ? { promptSuggestionProviders, onPromptSuggestion: (notice: CapturedPromptSuggestionNotice) =>
              emitPromptSuggestion?.(notice) }
          : {}),
        ...(composition?.createProvider ? { createProvider: composition.createProvider } : {}),
      });
    projects = createHostProjectContextComposition({ profile, teams, stores: lifecycle.stores,
      ...(registry ? { registry } : {}), runtime: () => runtime, assertCurrent });
    const creationLaunch =
      registry && runtime && management
        ? new CreateTeamLaunchCoordinator({
            profile,
            ...(sources ? { sources } : {}), captureTemplates,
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
        | 'snapshot' | 'review-flow.read'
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
      async handle(raw): Promise<JsonValue> {
        try {
          if (sealed) throw new TeamOwnerError('hold');
          lease.assertCurrent();
          const input = parsePreparationEnvelope(raw, `team.${operation}`);
          const selected = selectBoundHostTeam(input, profile.owner, teams);
          if (!selected) throw new TeamOwnerError('forbidden');
          const target = { team: selected, handleId: input.binding.handleId };
          if (input.liveRoster) {
            const project = await projects!.definitions.execute(target, { teamId: selected.definition.binding.teamId,
              method: `team.${operation}` as 'team.roster.replace' | 'team.roster.lookup', commandId: input.commandId,
              payload: input.payload, binding: input.binding, conversation: input.liveRoster,
              ...(input.localModelReadinessOrigin ? { localModelReadinessOrigin: input.localModelReadinessOrigin } : {}) });
            if (project) return json(project);
            if (input.liveRoster.phase !== 'read') projects!.contexts.assertDefinitionAdmission(target);
            if (runtime) return json(await runtime.executeLiveRoster({ teamId: selected.definition.binding.teamId,
              method: `team.${operation}` as 'team.roster.replace' | 'team.roster.lookup', commandId: input.commandId,
              payload: input.payload, binding: input.binding, conversation: input.liveRoster,
              ...(input.localModelReadinessOrigin ? { localModelReadinessOrigin: input.localModelReadinessOrigin } : {}) }));
            if (input.liveRoster.phase === 'continue') throw new TeamOwnerError('hold');
          }
          const connection = selected.connection;
          if (operation === 'goal.control') {
            const payload = z.strictObject({ goalId: id, expectedRevision: z.number().int().positive(),
              action: z.enum(['stop', 'resume', 'extend']), deadlineAt: z.string().optional(),
              attemptLimit: z.number().int().min(1).max(1000).optional() }).parse(input.payload);
            const control = { commandId: input.commandId, goalId: payload.goalId,
              expectedRevision: payload.expectedRevision, action: payload.action,
              ...(payload.deadlineAt === undefined ? {} : { deadlineAt: payload.deadlineAt }),
              ...(payload.attemptLimit === undefined ? {} : { attemptLimit: payload.attemptLimit }) };
            const value = selected.owner.goals.control(profile.principalId, control,
              payload.action === 'resume' && !!runtime?.goalReadyForResume(selected.definition.binding.teamId));
            runtime?.kick();
            return { ok: true, value: json(value) };
          }
          if (operation === 'review-flow.read') {
            z.object({}).strict().parse(input.payload);
            return { ok: true, value: json(projects!.review.read(target)) };
          }
          if (operation === 'roster.read' || operation === 'roster.lookup') {
            if (operation === 'roster.read') {
              z.object({}).strict().parse(input.payload);
              return { ok: true, value: json(connection.readRoster()) };
            }
            const payload = z
              .object({ expected: replaceRosterPayloadSchema.optional() })
              .strict()
              .parse(input.payload);
            const project = projects!.definitions.lookup(target, input.commandId, payload.expected);
            return {
              ok: true,
              value: json(project === undefined ? connection.lookupRoster(input.commandId, payload.expected) ?? null : project),
            };
          }
          if (operation === 'roster.replace') {
            const payload = replaceRosterPayloadSchema.parse(input.payload);
            const project = await projects!.definitions.execute(target, { teamId: selected.definition.binding.teamId,
              method: 'team.roster.replace', commandId: input.commandId, payload, binding: input.binding,
              conversation: { phase: 'capture', remainingMs: 100000 } });
            if (project) return json(project);
            projects!.contexts.assertDefinitionAdmission(target);
            return {
              ok: true,
              value: json(connection.replaceRoster({ ...payload, commandId: input.commandId })),
            };
          }
          if (operation === 'changes') {
            const payload = z
              .object({ cursor: z.string().min(1).max(128).optional() })
              .strict()
              .parse(input.payload);
            return {
              ok: true,
              value: connection.readChanges(payload.cursor),
            };
          }
          if (operation === 'snapshot') {
            const query = z.object({ cursor: z.string().min(1).max(128).optional() }).strict().parse(input.payload);
            const snapshot = connection.readSnapshot(query.cursor ? { cursor: query.cursor } : {});
            const goal = selected.owner.goals.publicStatus(profile.principalId);
            return { ok: true, value: json({ ...(snapshot as object),
              ...(goal ? { autonomousGoal: { ...goal, canResume: goal.canResume === true &&
                !!runtime?.goalReadyForResume(selected.definition.binding.teamId) } } : {}),
              autonomousGoalAvailable: runtime?.goalAvailable(selected.definition.binding.teamId) ?? false }) };
          }
          if (operation === 'messages.page')
            return {
              ok: true,
              value: connection.readMessagesPage(parseMessagesPageQuery(input.payload)),
            };
          if (operation === 'lead.activity' || operation === 'lead.context') {
            z.object({}).strict().parse(input.payload);
            if (!runtime) throw new TeamOwnerError('hold');
            return {
              ok: true,
              value: runtime.readLead(
                selected.definition.binding.teamId,
                operation === 'lead.activity' ? 'activity' : 'context'
              ),
            };
          }
          if (operation === 'activity.logs' || operation === 'activity.stats') {
            if (!runtime) throw new TeamOwnerError('hold');
            return {
              ok: true,
              value: runtime.readTeamActivity(
                selected.definition.binding.teamId,
                operation === 'activity.logs' ? 'logs' : 'stats',
                input.payload
              ),
            };
          }
          if (operation === 'lookup') {
            const project = projects!.review.lookup(target, input.commandId);
            const receipt = project === undefined ? connection.lookup(input.commandId) : project;
            return { ok: true, value: receipt ? boundProductCommandReceipt(receipt) : null };
          }
          if (operation === 'listTasks') {
            const query = z.strictObject({
              deleted: z.literal(true).optional(),
              cursor: z.string().regex(/^[1-9][0-9]{0,8}\.[a-f0-9]{64}$/).optional(),
            }).parse(input.payload ?? {});
            if (query.cursor !== undefined && query.deleted !== true)
              throw new TeamOwnerError('invalid');
            return {
              ok: true, value: query.deleted
                ? connection.readDeletedTasks(query.cursor ? { cursor: query.cursor } : {})
                : json(connection.listTasks()),
            };
          }
          if (operation === 'getTask') {
            const payload = z.object({ taskId: segment }).strict().parse(input.payload);
            return { ok: true, value: json(connection.getTask(payload.taskId)) };
          }
          const payload = z
            .object({ operation: id, payload: z.unknown() })
            .strict()
            .parse(input.payload);
          const command = { ...payload, commandId: input.commandId } as TeamCommand;
          let receipt;
          let prepareHostCost: Parameters<typeof connection.execute>[1];
          try {
            if (command.operation === 'message.send' && command.payload?.nativeCommand === true &&
              !connection.lookup(input.commandId, command)) {
              if (!runtime) throw new TeamOwnerError('invalid');
              prepareHostCost = runtime.assertNativeMessage(selected.definition.binding.teamId, command);
            }
            if (command.operation === 'task.board.review-flow') receipt = projects!.review.execute(target, command) ?? connection.execute(command);
            else {
              projects!.contexts.assertProductMutation(target);
              if (command.operation === 'message.send' && command.payload.autonomousGoal &&
                  !connection.lookup(input.commandId, command)) {
                if (!runtime) throw new TeamOwnerError('hold');
                receipt = selected.owner.executeGoalCommand(profile.principalId, command,
                  { intake: runtime.goalIntake(selected.definition.binding.teamId, command.payload.to) });
              } else receipt = connection.execute(command, prepareHostCost);
            }
          } catch (error) {
            if (
              !(error instanceof TeamOwnerError) ||
              error.code !== 'hold' ||
              !runtime ||
              !runtimeTeams.has(selected.definition.binding.teamId) ||
              command.operation === 'message.send' || command.operation === 'task.board.review-flow'
            )
              throw error;
            if (!connection.lookup(input.commandId, command)) throw error;
            await runtime.settleTeamCommands(selected.definition.binding.teamId);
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

    const registryMethods = createTeamRegistryMethods({
      select(raw) {
        if (sealed) throw new TeamOwnerError('hold');
        lease.assertCurrent();
        const input = z.object({ owner: hostOwnerSchema, commandId: id, payload: z.unknown() }).strict().parse(raw);
        if (!registry || !equalFields(input.owner, profile.owner))
          throw new TeamOwnerError('forbidden');
        return { registry, commandId: input.commandId, payload: input.payload };
      },
    });

    const creationMethods = createTeamCreationMethods({
      select(raw, operation) {
        if (sealed) throw new TeamLaunchError('hold', 'sealed');
        lease.assertCurrent();
        const input = parseCreationEnvelope(raw, operation);
        if (!creationLaunch || !equalFields(input.owner, profile.owner))
          throw new TeamLaunchError('forbidden', 'creation-owner');
        return {
          coordinator: creationLaunch,
          commandId: input.commandId,
          payload: input.payload,
          ...(input.localModelReadinessOrigin ? { localModelReadinessOrigin: input.localModelReadinessOrigin } : {}),
          ...(input.localModelReadinessRemainingMs === undefined ? {} : { localModelReadinessRemainingMs: input.localModelReadinessRemainingMs }),
          ...(input.localModelReadinessCapture ? { localModelReadinessCapture: input.localModelReadinessCapture } : {}),
        };
      },
    });

    const launchMethods = createTeamLaunchMethods({ profile, teams, contexts: projects.contexts, assertCurrent,
      ...(runtime ? { runtime } : {}), ...(management ? { management } : {}) });

    const runtimeMethods = runtime
      ? createRuntimeHostMethods({
          runtime,
          parse(raw, method) {
            if (sealed) throw new RuntimeOwnerError('hold');
            lease.assertCurrent();
            const input = parsePreparationEnvelope(raw, method);
            const selected = selectBoundHostTeam(input, profile.owner, teams);
            if (!selected) throw new RuntimeOwnerError('forbidden');
            return { teamId: selected.definition.binding.teamId, commandId: input.commandId, payload: input.payload,
              ...(input.localModelReadinessOrigin ? { readiness: { preparation: input.localModelReadinessOrigin,
                owner: profile.owner, handleId: input.binding.handleId, scope: input.binding.scope } } : {}),
            };
          },
        })
      : {};

    const managementMethods = createProviderManagementMethods(management, () => sealed);

    const review = createTeamReviewComposition({
      profile,
      assertCurrent,
      select(raw) {
        const input = envelopeSchema.parse(raw), team = selectBoundHostTeam(input, profile.owner, teams);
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
      capabilities: [
        'team.task',
        'team.snapshot', 'team.review-flow.read',
        'team.messages.page',
        'team.roster',
        'team.project-context',
        'team.product-changes',
        'team.message',
        'team.goal',
        'team.command-outcome',
        ...(registry ? ['team.registry'] : []),
        ...(imports ? ['team.import'] : []),
        'team.attachments',
        ...(profile.reviewTransport ? ['team.review'] : []),
        ...(creationLaunch ? ['team.creation'] : []),
        ...(sources ? ['runtime.sources'] : []),
        ...(scheduledRuns ? ['schedule.run'] : []),
        ...(profile.management?.length
          ? [
              'management.catalog',
              'management.skills',
              ...(profile.management?.some((entry) => entry.provider === 'claude')
                ? ['management.claude.metadata', 'management.claude.auth', 'management.extensions']
                : []),
              ...(profile.management?.some((entry) => entry.provider === 'codex')
                ? ['management.codex.metadata']
                : []),
              'management.credentials',
              'management.oauth',
              'management.model-probe',
            ]
          : []),
        ...(runtime
          ? ['runtime.member-session', 'runtime.checkpoint', 'runtime.activity', 'team.launch']
          : []),
        ...(runtime && management ? ['team.launch.model-probe'] : []),
        ...Object.keys(groups.methods),
        ...Object.keys(crossTeam.methods),
        ...Object.keys(processes.methods),
        ...Object.keys(lifecycle.methods),
      ],
      methods: {
        'team.execute': method('execute'),
        'team.lookup': method('lookup'),
        'team.task.get': method('getTask'),
        'team.tasks.list': method('listTasks'),
        'team.snapshot': method('snapshot'),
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
        runtime?.seal();
        scheduledRuns?.seal();
        management?.seal();
        sources?.seal();
      },
      async onDispose() {
        review.seal();
        try {
          const results = await Promise.allSettled([
            runtime?.close(),
            scheduledRuns?.close(),
            management?.close(),
            sources?.close(),
            providerManagement.settlePreparations(),
            workSync.close(),
          ]);
          const backups = await Promise.allSettled([lifecycle.shutdown()]);
          const failure = [...results, ...backups].find((result) => result.status === 'rejected');
          if (failure?.status === 'rejected') throw failure.reason;
        } finally {
          lease.release();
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

export type { LocalModelReadinessOrigin, LocalModelReadinessPreparation, ReadinessSourceReference } from '../management/commandRecords.js';
export { localModelReadinessTransferSchema } from './prepareTeamModelReadiness.js';
export type { LocalModelReadinessTransfer } from './prepareTeamModelReadiness.js';
export { actualCaptureReadinessCommandId, localModelReadinessCaptureSchema, localModelReadinessCaptureViewSchema } from '../team-launch/launchReadiness.js';
export type { LocalModelReadinessCapture, LocalModelReadinessCaptureView } from '../team-launch/launchReadiness.js';
export { parseLiveRosterResponse } from '../team/liveRosterMembership.js';
export type { LiveRosterPrivateInput } from '../team/liveRosterMembership.js';
