import { createOwnerMessageReads } from './ownerMessageReads.js';
import type { TeamConversationReadPort } from './ownerMessageReads.js';
import { pageOwnerTaskDetail } from './pageOwnerTaskDetail.js';
import { pageOwnerKanban } from './pageOwnerKanban.js';
import { pageOwnerSnapshot } from './pageOwnerSnapshot.js';
import { createTeamReadQueries } from './createTeamReadQueries.js';
import { lookupCapturedTeamCommand } from './captureCommandSelection.js';
import { lookupOwnedProductCommand } from './commandEntries.js';
import { lookupEvidenceCause } from './lookupEvidenceCause.js';
import { ordinarySubagentAllowed } from './ordinarySubagentPolicy.js';
import { lookupRetainedTaskStartCause } from './lookupRetainedTaskStartCause.js';
import { readCrossTeamReplyHints as projectCrossTeamReplyHints } from './readCrossTeamReplyHints.js';
import { projectCrossTeamMessages } from '../cross-team/projectCrossTeamMessages.js';
import { canonicalGroupMessages } from '../group-chats/groupDelivery.js';
import { teamRosterRevision } from './rosterSchema.js';
import { validateTeamText } from './validateTeamCommand.js';
import { executePreparedTeamCommand } from './executeTeamCommand.js';
import type {
  executeTeamCommand,
  PreparedTeamCommandContext,
  TeamCommandExecution,
} from './executeTeamCommand.js';
import type { createTeamDeliveryAuthority } from './TeamDeliveryAuthority.js';
import type { TeamGoals } from './TeamGoals.js';
import type { TeamProductChanges } from './TeamProductChanges.js';
import type { TeamRosterTransitions } from './TeamRosterTransitions.js';
import type { TaskRecovery } from './TaskRecovery.js';
import type { TeamInputPreparation, TeamTask } from './ports.js';
import type { ReplaceTeamRoster } from './rosterContracts.js';
import type { TeamCommand } from './contracts.js';
import type { JsonValue } from '../contracts.js';
import { createGroupCommandAccess } from '../group-chats/createGroupCommandAccess.js';
import type { GroupStorageFactory } from '../group-chats/createGroupCommandAccess.js';
import type { CapturedGroupIntent } from '../group-chats/groupCommandRecords.js';
import { createTeamWorkSyncCommands } from '../work-sync/TeamWorkSyncCommands.js';
import { continueTeamLifecycleCleanup } from './continueTeamLifecycleCleanup.js';
import type { RuntimeOwner } from '../runtime/RuntimeOwner.js';
import { TeamQueuedMessages } from './TeamQueuedMessages.js';
import type { CommandReceipt, DeliveryIntent, TeamRuntimeDeliveryPort } from './contracts.js';
import { TeamLifecycleTransitions } from './TeamLifecycleTransitions.js';
import { assertTeamExecutionAllowed } from './teamLifecycleAdmission.js';
import { memberBinding } from './DeliveryRecovery.js';
import type { TeamRuntimeBindings } from './ports.js';
import type { ImmutableDelivery } from './contracts.js';
import { createTeamReviewCommands, json } from './TeamReviewCommands.js';
import { createTeamCrossTeamCommands } from '../cross-team/TeamCrossTeamCommands.js';
import { createTeamProcessCommands } from '../process/TeamProcessCommands.js';
import { listTeamCommandEntries } from './commandEntries.js';
import { TeamOwnerError } from './contracts.js';
import { digest, safeSegment } from './identity.js';
import type { TeamBinding, TeamGrant } from './contracts.js';
import type { OwnerState } from './ownerState.js';
import type { TeamStore, TeamPolicyPort } from './ports.js';
import type {
  RegisteredProcessNative,
  RegistrarBinding,
  WindowsProcessNative,
} from '../process/registeredProcessContracts.js';

export interface TeamProcessRuntimeAccess {
  native?: RegisteredProcessNative;
  windows?: WindowsProcessNative;
  registrar?(): RegistrarBinding;
  assertCurrent?(): void;
  assertAsyncCurrent?(): void;
}
/** Existing Team command families share the same original namespace/grant fence. */
export function createTeamCommandAccess(options: {
  store: TeamStore;
  binding: TeamBinding;
  policy: TeamPolicyPort;
  state(): OwnerState;
  authorize(principalId: string, permission: TeamGrant['permissions'][number]): TeamGrant;
  invalidate(): void;
  recoverConfig(state: OwnerState): void;
  ownsTaskIntent(intent: DeliveryIntent, receipt: CommandReceipt): boolean;
  runtimeBindings?: TeamRuntimeBindings | undefined;
  groupStorage?: GroupStorageFactory | undefined;
  receiveGroup(principalId: string, intent: CapturedGroupIntent): CommandReceipt;
}) {
  const reserved = (id: string) =>
    !!options.state().rosterCommands?.some((row) => row.commandId === id) ||
    !!options.state().runtimeCaptures?.some((row) => row.commandId === id);
  const lifecycle = new TeamLifecycleTransitions({
    ...options,
    reserved,
    state() {
      options.state(); // Run existing validation/projection recovery, then retain the stored original delivery roots.
      const raw = options.store.read<OwnerState>('state.json');
      if (!raw || raw.ready !== true || digest(raw.binding) !== digest(options.binding))
        throw new TeamOwnerError('hold');
      return raw;
    },
    captureRuntimeBindings(state) {
      const initial = [...state.members, ...(state.removedMembers ?? [])].flatMap((member) =>
        member.delivery ? [memberBinding(member.delivery)] : []
      );
      const captures = (state.runtimeCaptures ?? []).flatMap((capture) =>
        capture.members.map((member) => memberBinding(member.delivery))
      );
      const current = initial.flatMap((binding) => {
        const selected = options.runtimeBindings?.current(binding);
        return selected ? [selected.binding] : [];
      });
      return [
        ...new Map(
          [...initial, ...captures, ...current].map((binding) => [digest(binding), binding])
        ).values(),
      ];
    },
  });
  const queued = new TeamQueuedMessages({ ...options, reserved });
  const common = (principalId: string) => ({
    store: options.store,
    binding: options.binding,
    principalId,
    policy: options.policy,
    invalidate: options.invalidate,
    reserved,
    canReadAll: () => options.authorize(principalId, 'read').permissions.includes('admin'),
    authorize: (action: 'read' | 'control' | 'write') =>
      options.store.fenced(
        () =>
          options.authorize(
            principalId,
            action === 'control' ? 'admin' : action === 'write' ? 'message.write' : 'read'
          ).revision ?? 1
      ),
  });
  return {
    groups: createGroupCommandAccess({
      ...options,
      storage: options.groupStorage,
      reserved,
      receive: options.receiveGroup,
    }),
    lifecycle: (principalId: string) => ({
      view: () => lifecycle.view(principalId),
      execute: (raw: unknown) => lifecycle.execute(principalId, raw),
      lookup: (commandId: string, expected: unknown) =>
        lifecycle.lookup(principalId, commandId, expected),
    }),
    lifecycleContinuation: lifecycle,
    continueLifecycleCleanup: (
      commandId: string,
      runtime: Pick<RuntimeOwner, 'stopCapturedSession' | 'readCapturedSession'>,
      delivery: TeamRuntimeDeliveryPort
    ) =>
      continueTeamLifecycleCleanup({
        commandId,
        lifecycle,
        store: options.store,
        runtime,
        delivery,
      }),
    recoverQueuedMessages: (runtime: TeamRuntimeDeliveryPort) => queued.recover(runtime),
    queuedMessages: (principalId: string, runtime: TeamRuntimeDeliveryPort) => ({
      list: (member: string) => queued.list(principalId, member, runtime),
      discard: (raw: unknown) => queued.discard(principalId, raw, runtime),
      lookup: (commandId: string, expected: unknown) =>
        queued.lookup(principalId, commandId, expected),
    }),
    authorizeRetainedCancellation: (raw: ImmutableDelivery) =>
      lifecycle.authorizeCancellation(raw) || queued.authorizeCancellation(raw),
    retractingRetainedDelivery: (raw: ImmutableDelivery) => queued.authorizeCancellation(raw, true),
    workSync: (principalId: string) => createTeamWorkSyncCommands(common(principalId)),
    review: (principalId: string) => createTeamReviewCommands(common(principalId)),
    crossTeam: (principalId: string) => createTeamCrossTeamCommands(common(principalId)),
    process(principalId: string, runtime: TeamProcessRuntimeAccess = {}) {
      const registry = options.policy.processes;
      if (!registry) throw new TeamOwnerError('hold');
      return createTeamProcessCommands({
        store: options.store,
        binding: options.binding,
        principalId,
        registry,
        digest,
        invalidate: options.invalidate,
        reserved,
        commandEntries: () => listTeamCommandEntries(options.store),
        authorize(action) {
          const grant = options.authorize(principalId, action);
          return { revision: grant.revision ?? 1, memberName: grant.memberName };
        },
        registrar() {
          assertTeamExecutionAllowed(options.state(), options.store);
          if (!runtime.registrar) throw new TeamOwnerError('forbidden');
          return runtime.registrar();
        },
        assertCurrent() {
          runtime.assertCurrent?.();
        },
        ...(runtime.native ? { native: runtime.native } : {}),
        ...(runtime.windows ? { windows: runtime.windows } : {}),
        ...(runtime.assertAsyncCurrent ? { assertAsyncCurrent: runtime.assertAsyncCurrent } : {}),
      });
    },
  };
}

/** Stateless product reads and connection composition over the same Team owner holders. */
export function createTeamProductAccess(options: {
  store: TeamStore;
  binding: TeamBinding;
  policy: TeamPolicyPort;
  taskRecovery: TaskRecovery;
  deliveryAuthority: Pick<
    ReturnType<typeof createTeamDeliveryAuthority>,
    'deliveryAuthorized' | 'authorizeIntent'
  >;
  productChanges: TeamProductChanges;
  commandAccess: ReturnType<typeof createTeamCommandAccess>;
  goals: Pick<TeamGoals, 'canStart' | 'publicStatus'>;
  messagesPageKey: string;
  snapshotPageKey: string;
  state(): OwnerState;
  authorize(principalId: string, permission: TeamGrant['permissions'][number]): TeamGrant;
  withReadAuthority<T>(principalId: string, callback: () => T): T;
  commandExecution(): TeamCommandExecution;
  prepareInput?: TeamInputPreparation | undefined;
  execute(
    principalId: string,
    command: TeamCommand,
    prepare?: Parameters<typeof executeTeamCommand>[5],
    nudge?: Parameters<typeof executeTeamCommand>[6]
  ): CommandReceipt;
  getTask(principalId: string, taskId: string): TeamTask;
  listTasks(principalId: string): TeamTask[];
  readDeletedTasks(principalId: string, query?: { cursor?: string }): JsonValue;
  revoke(principalId: string, target: string): void;
  roster: Pick<TeamRosterTransitions, 'read' | 'replace' | 'lookup'>;
}) {
  function lookupTaskStartCause(principalId: string, raw: ImmutableDelivery) {
    const cause = lookupToolInputCause(principalId, raw);
    return cause && 'taskId' in cause ? cause : null;
  }

  function lookupToolInputCause(principalId: string, raw: ImmutableDelivery) {
    return options.store.fenced(() =>
      lookupEvidenceCause({
        store: options.store,
        recovery: options.taskRecovery,
        raw,
        purpose: 'evidence',
        authorize: () => {
          options.authorize(principalId, 'read');
        },
        deliveryAuthorized: (intent) => options.deliveryAuthority.deliveryAuthorized(intent),
      })
    );
  }

  function allowsOrdinarySubagent(principalId: string, raw: ImmutableDelivery): boolean {
    return options.store.fenced(() =>
      ordinarySubagentAllowed({
        store: options.store,
        recovery: options.taskRecovery,
        raw,
        memberCount: options.state().members.length,
        authorize: () => {
          options.authorize(principalId, 'read');
        },
        deliveryAuthorized: (intent) => options.deliveryAuthority.deliveryAuthorized(intent),
      })
    );
  }

  function lookupCommand(principalId: string, commandId: string, expected?: TeamCommand) {
    return lookupCapturedTeamCommand(options.commandExecution(), principalId, commandId, expected);
  }

  function productMessages(grant: TeamGrant, members: readonly { name: string }[]): JsonValue[] {
    const recipients = grant.permissions.includes('admin')
      ? [...members.map(({ name }) => name), 'user']
      : [grant.memberName];
    return projectCrossTeamMessages({
      store: options.store,
      policy: options.policy,
      messages: canonicalGroupMessages(
        recipients.flatMap((name) => options.policy.readInbox(name))
      ),
      actor: grant.memberName,
      readAll: grant.permissions.includes('admin'),
    });
  }

  function collectProductState(principalId: string) {
    const grant = options.authorize(principalId, 'read');
    const state = options.state();
    const members = state.members.map(({ name, role }) => ({ name, role }));
    const autonomousGoal = state.autonomousGoal
      ? options.goals.publicStatus(principalId)
      : undefined;
    const snapshot = {
      teamName: options.binding.teamName,
      lifecycle: options.commandAccess.lifecycle(principalId).view(),
      configurationRevision: teamRosterRevision(
        state.members,
        state.rosterVersion,
        state.savedSettings
      ),
      // Retained captures and original bindings survive roster changes and Host restart.
      // Only their complete absence proves this owner has no native launch obligations.
      ...(state.runtimeNeverLaunched === true &&
      !state.runtimeCaptures?.length &&
      ![...state.members, ...(state.removedMembers ?? [])].some((member) => member.delivery) &&
      !state.lifecycle?.cleanupPending
        ? { runtimeNeverLaunched: true }
        : {}),
      members,
      autonomousGoalAvailable: options.goals.canStart(),
      ...(autonomousGoal ? { autonomousGoal } : {}),
      tasks: options.policy.taskBoard().listTasks(),
      ...(options.policy.processes
        ? { processes: options.commandAccess.process(principalId).list() }
        : {}),
      messages: productMessages(grant, [...members, ...(state.removedMembers ?? [])]),
      kanbanState: options.store.read('../kanban-state.json') ?? {
        teamName: options.binding.teamName,
        reviewers: [],
        tasks: {},
      },
    };
    return snapshot;
  }

  function readSnapshot(
    principalId: string,
    query: { cursor?: string; maxBytes?: number } = {}
  ): JsonValue {
    return options.store.fenced(() => {
      const state = collectProductState(principalId);
      const revision = digest(state);
      return pageOwnerSnapshot({
        principalId,
        key: options.snapshotPageKey,
        snapshot: json({
          ...state,
          revision,
          feed: options.productChanges.snapshot(principalId, revision),
        }),
        ...query,
      });
    });
  }

  function pendingDeliveries(principalId: string): DeliveryIntent[] {
    return options.store.fenced(() => {
      options.authorize(principalId, 'read');
      return options.store
        .list<DeliveryIntent>('outbox')
        .filter((entry) => entry.phase === 'pending' && entry.principalId === principalId);
    });
  }

  /** Where an unsent message went after its member's generation was replaced; the receipt stays original. */
  function transferredBinding(principalId: string, commandId: string) {
    return options.store.fenced(() => {
      options.authorize(principalId, 'read');
      const original = lookupOwnedProductCommand(options.store, principalId, commandId);
      if (original?.command.operation !== 'message.send') return undefined;
      const intent = options.store.read<DeliveryIntent>(`outbox/${original.effects.deliveryId}.json`);
      return intent?.transferredFrom ? structuredClone(intent.binding) : undefined;
    });
  }

  function readTaskInputCause(principalId: string, raw: ImmutableDelivery) {
    return options.withReadAuthority(principalId, () =>
      lookupRetainedTaskStartCause({
        store: options.store,
        recovery: options.taskRecovery,
        raw,
      })
    );
  }

  function readCrossTeamReplyHints(principalId: string, active: readonly ImmutableDelivery[]) {
    return options.withReadAuthority(principalId, () =>
      projectCrossTeamReplyHints({
        store: options.store,
        active,
        authorizeOriginal: (raw) => options.deliveryAuthority.authorizeIntent(raw, 'read'),
      })
    );
  }

  function crossTeamIdentity(principalId: string, write = false) {
    return options.store.fenced(() => {
      options.authorize(principalId, 'read');
      const grant = options.authorize(principalId, write ? 'message.write' : 'read');
      return structuredClone({
        actor: grant.memberName,
        revision: grant.revision ?? 1,
        members: options.state().members,
      });
    });
  }

  function connect(principalId: string, conversation?: TeamConversationReadPort) {
    validateTeamText(principalId);
    const messages = createOwnerMessageReads({
      binding: options.binding,
      principalId,
      key: options.messagesPageKey,
      changes: options.productChanges,
      fenced: (action) => options.store.fenced(action),
      authority: () => {
        const grant = options.authorize(principalId, 'read');
        const state = options.state();
        return { grant, members: state.members, removedMembers: state.removedMembers ?? [] };
      },
      productMessages: (grant, members) => productMessages(grant, members),
      productRevision: () => digest(collectProductState(principalId)),
      ...(conversation ? { conversation } : {}),
    });
    return Object.freeze({
      ...(options.prepareInput
        ? {
            executePrepared: (command: TeamCommand, context?: PreparedTeamCommandContext) =>
              executePreparedTeamCommand(options.commandExecution(), principalId, command, context),
          }
        : {}),
      execute: (
        command: TeamCommand,
        prepare?: Parameters<typeof executeTeamCommand>[5],
        nudge?: Parameters<typeof executeTeamCommand>[6]
      ) => options.execute(principalId, command, prepare, nudge),
      lookup: (commandId: string, expected?: TeamCommand) =>
        lookupCommand(principalId, commandId, expected),
      transferredBinding: (commandId: string) => transferredBinding(principalId, commandId),
      getTask: (taskId: string) => options.getTask(principalId, taskId),
      readTaskPage: (taskId: string, cursor?: string) =>
        options.store.fenced(() => {
          const grant = options.authorize(principalId, 'read');
          safeSegment(taskId);
          const task = options.policy.taskBoard().getTask(taskId);
          return pageOwnerTaskDetail({
            principalId,
            grant,
            key: options.snapshotPageKey,
            teamName: options.binding.teamName,
            taskId: task.id,
            task: json(task),
            ...(cursor === undefined ? {} : { cursor }),
          });
        }),
      readKanbanPage: (cursor?: string) =>
        options.store.fenced(() => {
          const grant = options.authorize(principalId, 'read');
          return pageOwnerKanban({
            principalId,
            grant,
            key: options.snapshotPageKey,
            teamName: options.binding.teamName,
            board: options.policy.taskBoard().getKanbanState({ strict: true }),
            ...(cursor === undefined ? {} : { cursor }),
          });
        }),
      listTasks: () => options.listTasks(principalId),
      // Identity reads retain the original Team fence and current read grant.
      // They expose the immutable binding name without loading unrelated product history.
      readIdentity: () =>
        options.store.fenced(() => {
          options.authorize(principalId, 'read');
          return { kind: 'team_identity' as const, teamName: options.binding.teamName };
        }),
      readSnapshot: (query: { cursor?: string } = {}) => readSnapshot(principalId, query),
      readMessagesPage: (options: { cursor?: string; limit?: number; groupChatId?: string } = {}) =>
        messages.readMessagesPage(options),
      readDeletedTasks: (query: { cursor?: string } = {}) =>
        options.readDeletedTasks(principalId, query),
      ...(options.policy.reads
        ? {
            readQueries: createTeamReadQueries({
              reads: options.policy.reads,
              commentPages: {
                principalId,
                key: options.snapshotPageKey,
                teamName: options.binding.teamName,
              },
              fenced: (action) => options.store.fenced(action),
              authority: () => ({
                grant: options.authorize(principalId, 'read'),
                members: options.state().members,
              }),
              getTeam: (cursor?: string) =>
                readSnapshot(principalId, { ...(cursor ? { cursor } : {}), maxBytes: 128 * 1024 }),
            }),
          }
        : {}),
      readChanges: (cursor?: string) => messages.readChanges(cursor),
      pendingDeliveries: () => pendingDeliveries(principalId),
      revoke: (target: string) => options.revoke(principalId, target),
      readRoster: () => options.roster.read(principalId),
      replaceRoster: (input: ReplaceTeamRoster) => options.roster.replace(principalId, input),
      lookupRoster: (commandId: string, expected?: Omit<ReplaceTeamRoster, 'commandId'>) =>
        options.roster.lookup(principalId, commandId, expected),
    });
  }
  return {
    lookupTaskStartCause,
    lookupToolInputCause,
    allowsOrdinarySubagent,
    readTaskInputCause,
    readCrossTeamReplyHints,
    crossTeamIdentity,
    connect,
  };
}
