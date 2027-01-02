import { reportUnexpectedHostHold } from './reportUnexpectedHostHold.js';
import { withDisplayRead } from './displayReadCache.js';
import { readRuntimeSourceOriginals } from './runtimeSourceOriginals.js';
import type { RuntimeSourceOriginalsInput } from './runtimeSourceOriginalsSchema.js';
import { executeLiveRosterMembership, liveRosterAdmission as liveRosterAdmissionOf } from './executeLiveRosterMembership.js';
import type { LiveRosterExecutionOptions, LiveRosterOperation } from './executeLiveRosterMembership.js';
import { executeRuntimeMemberAction } from './executeRuntimeMemberAction.js';
import { executeRuntimeLaunch } from './executeRuntimeLaunch.js';
import type {
  RuntimeLaunchAsyncOperation,
  RuntimeLaunchSyncOperation,
  RuntimeLaunchOperation,
} from './executeRuntimeLaunch.js';
import { executeCapturedRuntimeControl } from './executeCapturedRuntimeControl.js';
import { captureMemberLauncherSourceSelection } from './captureRuntimeProcessOrigin.js';
import { captureRuntimeTeamModelProbeSelection } from './savedTeamModelProbe.js';
import { prepareNativeSessionCommand } from './nativeSessionCommandAdmission.js';
import { readEntryActivitySources } from './runtimeActivitySources.js';
import { preflightMemberInput } from './runtimeDeliveryPort.js';
import { readMemberProfilePairs } from './createMemberEntry.js';
import { managementValuesEqual } from '../management/identity.js';
import { normalizeBinding } from '../runtime/identity.js';
import type { RuntimeOpeningScope } from './createRuntimeLifecyclePorts.js';
import type { RuntimeTeamCoordinatorOptions } from './RuntimeTeamCoordinatorOptions.js';
import type { RuntimeTeamCaptures } from './RuntimeTeamCaptures.js';
import type { RuntimeTeamInitialization } from './RuntimeTeamInitialization.js';
import type { HostedTeam, MemberEntry, RuntimeMemberObservation } from './MemberEntry.js';
import type { NativeMemberActionSource } from './nativeMemberActionAdmission.js';
import type { TeamModelProbeSelection } from './teamLaunchModelProbe.js';
import type { RetainedNativeLaunch } from './createRuntimeNativeMemberCreation.js';
import type { RuntimeOwner } from '../runtime/RuntimeOwner.js';
import type { RuntimeBinding, RuntimeSessionRecord } from '../runtime/contracts.js';
import type {
  RuntimeActivityCursor,
  RuntimeActivityFeed,
  RuntimeActivitySnapshot,
} from '../runtime/activityContracts.js';
import type { TeamInputPreflight, TeamInputPreparation } from '../team/ports.js';
import type { TeamLaunchOwner } from '../team-launch/TeamLaunchOwner.js';
import type { TeamMember } from '../team/contracts.js';
import type { HostInteractionControls } from './HostInteractionControls.js';
import type {
  CaptureModelReadinessTransfer,
  LocalModelReadinessAction,
} from './prepareTeamModelReadiness.js';
import { createTeamMemberActionMethods } from './createTeamMemberActionMethods.js';
import type { RuntimeMemberActionOperation } from './executeRuntimeMemberAction.js';
import { z } from 'zod';
import { RuntimeOwnerError } from '../runtime/contracts.js';
import { TeamOwnerError } from '../team/contracts.js';
import { TeamLaunchError } from '../team-launch/contracts.js';
import { RUNTIME_CONTROL_OPERATIONS } from './runtimeControlValues.js';
import type { JsonValue } from '../contracts.js';
import type { HostMethod } from '../index.js';
import type { RuntimeTeamCoordinator } from './RuntimeTeamCoordinator.js';

/** Finite Runtime routes retain the Host's original captured-envelope authorization. */
export function createRuntimeHostMethods(options: {
  runtime: Pick<RuntimeTeamCoordinator, 'execute'> & {
    executeMemberAction?(
      teamId: string,
      operation: RuntimeMemberActionOperation,
      commandId: string,
      raw: unknown,
      nativeSource?: undefined,
      readiness?: LocalModelReadinessAction
    ): Promise<unknown>;
  };
  parse(
    raw: unknown,
    method: string
  ): { teamId: string; commandId: string; payload: unknown; readiness?: LocalModelReadinessAction;
    runtimeSourceOriginals?: RuntimeSourceOriginalsInput };
}): Record<string, HostMethod> {
  const methods: Record<string, HostMethod> = {};
  for (const operation of RUNTIME_CONTROL_OPERATIONS) {
    methods[`runtime.${operation}`] = {
      lane: ['open', 'dispatch', 'restore', 'recovery.send'].includes(operation) ? 'work' : 'control',
      async handle(raw): Promise<JsonValue> {
        try {
          const input = options.parse(raw, `runtime.${operation}`);
          if (input.runtimeSourceOriginals) {
            if (operation !== 'read') throw new RuntimeOwnerError('invalid');
            return { ok: true, value: null, runtimeSourceOriginals: await options.runtime.execute(
              input.teamId, 'source.originals.read', input.runtimeSourceOriginals, input.commandId) };
          }
          return {
            ok: true,
            value: await options.runtime.execute(
              input.teamId,
              operation,
              input.payload,
              input.commandId,
              input.readiness
            ),
          };
        } catch (error) {
          const known =
            error instanceof RuntimeOwnerError ||
            error instanceof TeamOwnerError ||
            error instanceof TeamLaunchError;
          const code = known ? error.code : error instanceof z.ZodError ? 'invalid' : 'hold';
          if (!known && code === 'hold') reportUnexpectedHostHold(operation, error);
          return { ok: false, code, outcome: code === 'hold' ? 'unknown' : 'rejected' };
        }
      },
    };
  }
  if (options.runtime.executeMemberAction)
    Object.assign(
      methods,
      createTeamMemberActionMethods({
        parse: options.parse,
        execute: (teamId, operation, commandId, raw, readiness) =>
          options.runtime.executeMemberAction!(
            teamId,
            operation,
            commandId,
            raw,
            undefined,
            readiness
          ),
      })
    );
  return methods;
}

interface CoordinatedRuntimeContext {
  options: RuntimeTeamCoordinatorOptions;
  hostIncarnation: string;
  entries: Map<string, MemberEntry>;
  capturedTeams: Map<string, HostedTeam>;
  retainedLaunches: Map<string, RetainedNativeLaunch>;
  launches: Map<string, TeamLaunchOwner>;
  readonly runtime: RuntimeOwner;
  readonly captures: RuntimeTeamCaptures;
  readonly initialization: RuntimeTeamInitialization;
  readonly interactionControls: HostInteractionControls;
  readonly pumping: Promise<void> | undefined;
  memberPasses: Map<string, Promise<void>>;
  initialize(): Promise<void>;
  assertAvailable(teamId: string): void;
  assertCurrent(entry: MemberEntry, requireLiveEndpoint?: boolean): void;
  isCurrent(entry: MemberEntry): boolean;
  isSealed(): boolean;
  hasCurrentCapture(teamId: string): boolean;
  initialRuntimeEditable(teamId: string, exclude?: Promise<unknown>): boolean;
  assertRosterEditable(
    teamId: string,
    members: readonly TeamMember[],
    excludeOpening?: Promise<unknown>
  ): void;
  trackOpening<T>(
    work: Promise<T> | ((pending: Promise<T>) => Promise<T>),
    scope?: RuntimeOpeningScope
  ): Promise<T>;
  key(binding: RuntimeBinding): string;
  kick(): void;
  closeEndpoint(entry: MemberEntry): Promise<void>;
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
}

/** Stateless adapters; the Coordinator retains every registry, opening promise and lifecycle owner. */
export function createCoordinatedRuntimeOperations(context: CoordinatedRuntimeContext) {
  function liveRosterOptions(
    input: Pick<LiveRosterOperation, 'teamId' | 'conversation'>,
    admittedAt: number,
    pending?: () => Promise<unknown> | undefined
  ): LiveRosterExecutionOptions {
    const excluded = pending?.();
    return {
        profile: context.options.profile,
        ...(context.options.retainedWindowsLaunch
          ? { retainedWindowsLaunch: context.options.retainedWindowsLaunch }
          : {}),
        ...(context.options.sources ? { sources: context.options.sources } : {}),
        captureFingerprintIdentity: context.options.captureFingerprintIdentity,
        ...(context.options.prepareTemplates
          ? { prepareTemplates: context.options.prepareTemplates }
          : {}),
        ...(context.options.captureTemplates
          ? { captureTemplates: context.options.captureTemplates }
          : {}),
        ...(context.options.modelReadiness
          ? { modelReadiness: context.options.modelReadiness }
          : {}),
        teams: context.options.teams,
        capturedTeams: context.capturedTeams,
        retainedLaunches: context.retainedLaunches,
        entries: context.entries,
        runtime: context.runtime,
        hostIncarnation: context.hostIncarnation,
        admittedAt,
        ...(excluded ? { excludeOpening: excluded } : {}),
        assertCurrent: (teamId) => {
          context.options.assertWriter();
          context.assertAvailable(teamId);
          if (context.isSealed()) throw new TeamLaunchError('hold', 'sealed');
        },
        assertRosterEditable: (teamId, members) =>
          context.assertRosterEditable(teamId, members, pending?.()),
        trackOpening: (child) =>
          context.trackOpening(child, {
            teamId: input.teamId,
            operation: `live-roster.${input.conversation.phase}.prepare`,
          }),
        onProgress: () => context.kick(),
      };
  }
  function liveRosterAdmission(teamId: string, commandId: string, payload: unknown, remainingMs: number) {
    return liveRosterAdmissionOf(
      liveRosterOptions({ teamId, conversation: { phase: 'capture', remainingMs } }, Date.now()),
      { teamId, commandId, payload, remainingMs }
    );
  }
  function executeLiveRoster(supplied: LiveRosterOperation) {
    const input = structuredClone(supplied),
      admittedAt = Date.now();
    let pending: ReturnType<typeof executeLiveRosterMembership> | undefined = undefined;
    const run = async () => {
      await context.initialization.beforeOperation(input.conversation.phase);
      return executeLiveRosterMembership(liveRosterOptions(input, admittedAt, () => pending), input);
    };
    if (input.conversation.phase === 'read') return run();
    pending = context.trackOpening(run, {
      teamId: input.teamId,
      operation: `live-roster.${input.conversation.phase}`,
      commandId: input.commandId,
      input,
    });
    return pending;
  }

  function executeMemberAction(
    teamId: string,
    operation: RuntimeMemberActionOperation | 'retry',
    commandId: string,
    raw: unknown,
    nativeSource?: NativeMemberActionSource,
    readiness?: LocalModelReadinessAction
  ) {
    const input = structuredClone(raw);
    const run = async () => {
      await context.initialization.beforeOperation(operation);
      context.assertAvailable(teamId);
      return executeRuntimeMemberAction(
        {
          ...(nativeSource ? { nativeSource } : {}),
          ...(context.options.modelReadiness
            ? { modelReadiness: context.options.modelReadiness }
            : {}),
          captureLauncherSource: (entry) =>
            captureMemberLauncherSourceSelection(
              context.options.profile,
              entry,
              context.options.sources
            ),
          retainedLaunches: context.retainedLaunches,
          entries: context.entries,
          readObservations: (id, launchId) => context.captures.readObservations(id, launchId),
          prepareSelected: (selection) => context.initialization.prepareSelected(selection),
          runtime: context.runtime,
          principalId: context.options.profile.principalId,
          assertCurrent: () => {
            context.options.assertWriter();
            context.assertAvailable(teamId);
          },
          isSealed: () => context.isSealed(),
        },
        teamId,
        operation,
        commandId,
        input,
        readiness
      );
    };
    return operation === 'read' || operation === 'lookup'
      ? run()
      : context.trackOpening(run, {
          teamId,
          operation: `member.${operation}`,
          commandId,
          input,
          ...(nativeSource
            ? { continuation: nativeSource }
            : readiness
              ? { continuation: readiness }
              : {}),
        });
  }

  function executeLaunch(
    teamId: string,
    operation: RuntimeLaunchAsyncOperation,
    commandId: string,
    raw: unknown,
    readiness?: CaptureModelReadinessTransfer | LocalModelReadinessAction
  ): Promise<JsonValue>;
  function executeLaunch(
    teamId: string,
    operation: RuntimeLaunchSyncOperation,
    commandId: string,
    raw: unknown,
    readiness?: CaptureModelReadinessTransfer | LocalModelReadinessAction
  ): JsonValue;
  function executeLaunch(
    teamId: string,
    operation: RuntimeLaunchOperation,
    commandId: string,
    raw: unknown,
    readiness?: CaptureModelReadinessTransfer | LocalModelReadinessAction
  ): JsonValue | Promise<JsonValue>;
  function executeLaunch(
    teamId: string,
    operation: RuntimeLaunchOperation,
    commandId: string,
    raw: unknown,
    readiness?: CaptureModelReadinessTransfer | LocalModelReadinessAction
  ): JsonValue | Promise<JsonValue> {
    context.assertAvailable(teamId);
    const input = structuredClone(raw);
    let pending: Promise<JsonValue> | undefined;
    const run = () =>
      executeRuntimeLaunch(
        {
          profile: context.options.profile,
          captureFingerprintIdentity: context.options.captureFingerprintIdentity,
          hostIncarnation: context.hostIncarnation,
          ...(context.options.prepareTemplates
            ? { prepareTemplates: context.options.prepareTemplates }
            : {}),
          ...(context.options.modelReadiness
            ? { modelReadiness: context.options.modelReadiness }
            : {}),
          ...(context.options.sources ? { sources: context.options.sources } : {}),
          ...(context.options.captureTemplates
            ? { captureTemplates: context.options.captureTemplates }
            : {}),
          teams: context.options.teams,
          capturedTeams: context.capturedTeams,
          launches: context.launches,
          retainedLaunches: context.retainedLaunches,
          entries: context.entries,
          runtime: context.runtime,
          prepareSelected: (selection) => context.initialization.prepareSelected(selection),
          readActiveTeam: (id) => context.captures.readActiveTeam(id),
          readObservations: (id, launchId) => context.captures.readObservations(id, launchId),
          initialRuntimeEditable: () => context.initialRuntimeEditable(teamId, pending),
          capture: (id, command, value, transfer) =>
            context.captures.capture(id, command, value, transfer, pending),
          hasCurrentCapture: (id) => context.hasCurrentCapture(id),
          isSealed: () => context.isSealed(),
          assertCurrent: () => {
            context.options.assertWriter();
            context.assertAvailable(teamId);
          },
        },
        teamId,
        operation,
        commandId,
        input,
        readiness
      );
    if (!['capture', 'start', 'retry', 'model.configuration.read'].includes(operation))
      return run();
    pending = context.trackOpening(
      (opening) => {
        pending = opening;
        return Promise.resolve(run());
      },
      {
        teamId,
        operation: `launch.${operation}`,
        commandId,
        input,
        ...(readiness ? { continuation: readiness } : {}),
      }
    );
    return pending;
  }

  function captureLaunchModelProbe(
    teamId: string,
    input: TeamModelProbeSelection,
    action: 'start' | 'read' | 'cancel' | 'status',
    assertPreparationCurrent?: () => void
  ) {
    // A waiting status takes only the cleanup locator, never initialization or a fresh selection.
    const captureAction = action === 'status' ? 'cancel' : action;
    const selected = structuredClone(input);
    const capturedTeam = context.capturedTeams.get(teamId),
      launch = context.launches.get(teamId);
    let pending: Promise<Awaited<ReturnType<typeof captureRuntimeTeamModelProbeSelection>>> | undefined = undefined;
    const run = async () => {
      if (captureAction !== 'cancel') {
        await context.initialize();
        context.assertAvailable(teamId);
      }
      return captureRuntimeTeamModelProbeSelection(
        context.options,
        {
          capturedTeams: context.capturedTeams,
          launches: context.launches,
          entries: context.entries,
          runtime: context.runtime,
          retainedLaunches: context.retainedLaunches,
          assertPreparationCurrent,
          readObservations: (id, runId) => context.captures.readObservations(id, runId),
          prepareSelected: (selection) => context.initialization.prepareSelected(selection),
          initialRuntimeEditable: () => context.initialRuntimeEditable(teamId, pending),
          assertCurrent: () => {
            context.options.assertWriter();
            if (captureAction !== 'cancel') {
              context.assertAvailable(teamId);
              if (
                context.capturedTeams.get(teamId) !== capturedTeam ||
                context.launches.get(teamId) !== launch
              )
                throw new TeamLaunchError('hold', 'probe-selection');
            }
            if (context.isSealed()) throw new TeamLaunchError('hold', 'sealed');
          },
        },
        teamId,
        selected,
        captureAction
      );
    };
    pending = context.trackOpening(run, {
      teamId,
      memberId: selected.memberId,
      operation: `probe.${action}`,
      input: selected,
      ...(assertPreparationCurrent ? { continuation: assertPreparationCurrent } : {}),
    });
    return pending;
  }

  function execute(
    teamId: string,
    operation: string,
    raw: unknown,
    commandId?: string,
    readiness?: LocalModelReadinessAction
  ): Promise<JsonValue> {
    const input = structuredClone(raw);
    const run = async () => {
      if (operation === 'source.originals.read') return readRuntimeSourceOriginals({
        teamId, principalId: context.options.profile.principalId,
        storageRoot: context.options.profile.owner.storageRoot, input: input as RuntimeSourceOriginalsInput,
        readObservations: (id, launchId) => context.captures.readObservations(id, launchId),
        readActiveTeam: id => context.capturedTeams.get(id) ?? context.captures.readActiveTeam(id),
        assertCurrent: () => {
          context.options.assertWriter();
          context.captures.assertAvailable(teamId);
          if (context.isSealed()) throw new RuntimeOwnerError('hold');
        },
      });
      await context.initialization.beforeOperation(operation);
      context.assertAvailable(teamId);
      const control = () => executeCapturedRuntimeControl(
        {
          teams: context.options.teams,
          hostIncarnation: context.hostIncarnation,
          retainedLaunches: context.retainedLaunches,
          ...(context.options.modelReadiness
            ? { modelReadiness: context.options.modelReadiness }
            : {}),
          captureLauncherSource: (entry) =>
            captureMemberLauncherSourceSelection(
              context.options.profile,
              entry,
              context.options.sources
            ),
          capturedTeams: context.capturedTeams,
          entries: context.entries,
          launches: context.launches,
          readObservations: (id) => context.captures.readObservations(id),
          readActiveTeam: (id) => context.captures.readActiveTeam(id),
          prepareSelected: (input) => context.initialization.prepareSelected(input),
          runtime: context.runtime,
          interactionControls: context.interactionControls,
          principalId: context.options.profile.principalId,
          isSealed: () => context.isSealed(),
          assertWriter: () => {
            context.options.assertWriter();
            context.assertAvailable(teamId);
          },
          kick: () => context.kick(),
          dispatchSettled: async (binding) => {
            await context.pumping;
            await context.memberPasses.get(context.key(binding));
          },
          closeEndpoint: (entry) => context.closeEndpoint(entry),
          rekey: (before, current) => {
            context.entries.delete(context.key(before));
            context.entries.set(context.key(current.binding), current);
          },
          projection: (entry, record, binding) => context.projection(entry, record, binding),
          activityProjection: (entry, source, requested) =>
            context.activityProjection(entry, source, requested),
        },
        teamId,
        operation,
        input,
        commandId,
        readiness
      );
      // A runtime read is one synchronous display read up to its projection: its member and
      // observation custody questions share their verdicts there (displayReadCache).
      return operation === 'read' ? withDisplayRead(control) : control();
    };
    return ['open', 'restore', 'dispatch'].includes(operation)
      ? context.trackOpening(run, {
          teamId,
          operation: `runtime.${operation}`,
          ...(commandId ? { commandId } : {}),
          input,
          ...(readiness ? { continuation: readiness } : {}),
        })
      : run();
  }

  function assertNativeMessage(
    teamId: string,
    command: import('../team/contracts.js').TeamCommand
  ) {
    context.assertAvailable(teamId);
    context.options.assertWriter();
    const team = context.options.teams.get(teamId);
    if (!team || context.isSealed()) throw new RuntimeOwnerError('hold');
    return prepareNativeSessionCommand(
      {
        team,
        entries: context.entries.values(),
        runtime: context.runtime,
        activityEntries: (entry) => readEntryActivitySources(entry, context.retainedLaunches, true),
        principalId: context.options.profile.principalId,
        launch: () => context.launches.get(teamId)?.read(),
        isCurrent: (entry) => context.isCurrent(entry),
        assertCurrent: () => {
          context.options.assertWriter();
          if (context.isSealed()) throw new RuntimeOwnerError('hold');
        },
      },
      command
    );
  }

  function preflightInput(input: Parameters<TeamInputPreflight>[0]): boolean {
    context.assertAvailable(input.binding.teamId);
    const entry = context.entries.get(context.key(input.binding));
    if (!entry) throw new RuntimeOwnerError('forbidden');
    return preflightMemberInput({
      entry,
      storageRoot: context.options.profile.owner.storageRoot,
      input,
      assertCurrent: () => context.assertCurrent(entry, false),
    });
  }

  const prepareInput: TeamInputPreparation = (raw, assertOriginal) => {
    const input = structuredClone(raw),
      binding = normalizeBinding(input.binding);
    const team = context.options.teams.get(binding.teamId),
      owner = team?.owner;
    const original = () => {
      assertOriginal();
      context.options.assertWriter();
      context.assertAvailable(binding.teamId);
      if (
        context.isSealed() ||
        !team ||
        !owner ||
        context.options.teams.get(binding.teamId) !== team ||
        team.owner !== owner ||
        !managementValuesEqual(raw, input) ||
        !owner.authorizeMemberBinding(binding, 'admit')
      )
        throw new RuntimeOwnerError('hold');
    };
    const result = context.trackOpening(
      async () => {
        original();
        const selected = await context.initialization.prepareSelected({
          teamId: binding.teamId,
          launchId: binding.runId,
          memberIds: [binding.memberId],
          assertPreparationCurrent: original,
        });
        original();
        const entry = context.entries.get(context.key(binding));
        if (
          !entry ||
          selected.entries.length !== 1 ||
          selected.entries[0] !== entry ||
          selected.team.owner !== owner ||
          !managementValuesEqual(normalizeBinding(entry.binding), binding)
        )
          throw new RuntimeOwnerError('hold');
        const pairs = readMemberProfilePairs(entry);
        const assertCurrent = () => {
          original();
          if (
            context.entries.get(context.key(binding)) !== entry ||
            !managementValuesEqual(normalizeBinding(entry.binding), binding) ||
            !managementValuesEqual(readMemberProfilePairs(entry), pairs)
          )
            throw new RuntimeOwnerError('hold');
          context.assertCurrent(entry, false);
        };
        if (
          !preflightMemberInput({
            entry,
            input,
            storageRoot: context.options.profile.owner.storageRoot,
            assertCurrent,
          })
        )
          throw new TeamOwnerError('invalid');
        assertCurrent();
        return { assertCurrent };
      },
      { teamId: binding.teamId, memberId: binding.memberId, operation: 'team.input.prepare', input }
    );
    // The selected preparation joins all material work before resolving or refusing.
    // No provider was opened and no cleanup handle is represented by this result.
    const settlement = result.then(
      () => ({ confirmed: true as const }),
      () => ({ confirmed: true as const })
    );
    return { result, settlement };
  };

  function prepareGoalEvidence(team: HostedTeam): Promise<void> {
    const owner = team.owner,
      goal = owner.goals.snapshot();
    if (goal?.disposition !== 'finalizing' || !goal.proposal) return Promise.resolve();
    const teamId = team.definition.binding.teamId,
      bindings = [...owner.goals.inputBindings()];
    const assertOriginal = () => {
      context.options.assertWriter();
      context.assertAvailable(teamId);
      if (context.isSealed() || context.options.teams.get(teamId) !== team || team.owner !== owner)
        throw new RuntimeOwnerError('hold');
      owner.withLaunchAuthority(context.options.profile.principalId, 'read', () => {
        if (
          !managementValuesEqual(owner.goals.snapshot(), goal) ||
          !managementValuesEqual([...owner.goals.inputBindings()], bindings)
        )
          throw new RuntimeOwnerError('hold');
      });
    };
    return context.trackOpening(
      async () => {
        assertOriginal();
        const members = new Map<string, Set<string>>();
        for (const [, binding] of bindings) {
          if (
            binding.teamId !== teamId ||
            binding.backendId !== context.options.profile.owner.ownerId
          )
            throw new RuntimeOwnerError('hold');
          const selected = members.get(binding.runId) ?? new Set<string>();
          selected.add(binding.memberId);
          members.set(binding.runId, selected);
        }
        for (const [launchId, selected] of members) {
          await context.initialization.prepareSelected({
            teamId,
            launchId,
            memberIds: [...selected],
            assertPreparationCurrent: assertOriginal,
          });
          assertOriginal();
        }
      },
      { teamId, operation: 'goal.evidence.prepare', input: { goal, bindings } }
    );
  }
  return {
    executeLiveRoster,
    liveRosterAdmission,
    executeMemberAction,
    executeLaunch,
    captureLaunchModelProbe,
    execute,
    assertNativeMessage,
    preflightInput,
    prepareInput,
    prepareGoalEvidence,
  };
}
