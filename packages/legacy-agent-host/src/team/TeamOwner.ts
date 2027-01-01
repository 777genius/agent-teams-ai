import { randomUUID } from 'node:crypto';
import type { TeamConversationReadPort } from './ownerMessageReads.js';
import { pageOwnerSnapshot } from './pageOwnerSnapshot.js';
import {
  createPreparedTeamCommands,
  executePreparedTeamCommand,
  executeTeamCommand,
  resumeHostCostCommands,
  sealPreparedTeamCommands,
  settlePreparedTeamCommands,
} from './executeTeamCommand.js';
import type { PreparedTeamCommandContext, TeamCommandExecution } from './executeTeamCommand.js';
import { capturedTaskAuthorityCurrent } from './captureCommandSelection.js';
import { readProductCommand } from './commandEntries.js';
import { TeamGoals } from './TeamGoals.js';
import type { GoalCommandPreparation, GoalInputSource } from './goalContracts.js';
import { readGroupInputSource } from '../group-chats/readGroupInputSource.js';
import type { NativeMcpAuthorityProof } from './NativeMcpAuthority.js';
import { groupTargetCommand } from '../group-chats/groupDelivery.js';
import type {
  GroupStorageFactory,
  GroupRuntimeAccess,
} from '../group-chats/createGroupCommandAccess.js';
import type { CapturedGroupIntent } from '../group-chats/groupCommandRecords.js';
import { withNativeMemberActionAuthority } from './NativeMemberActionAuthority.js';
import type { NativeMemberActionRequest } from './NativeMemberActionAuthority.js';
import { captureNativeMcpAuthority } from './NativeMcpAuthority.js';
import { inspectRuntimeRecoveryEffects } from './runtimeRecoveryEffects.js';
import type { RuntimeOwner } from '../runtime/RuntimeOwner.js';
import { runtimeInputFits } from '../runtime/runtimeDelivery.js';
import { initializeTeamOwner } from './initializeTeamOwner.js';
import { assertTeamExecutionAllowed } from './teamLifecycleAdmission.js';
import { TeamContextReminders } from './TeamContextReminders.js';
import { authorizeTeamGrant, createTeamDeliveryAuthority } from './TeamDeliveryAuthority.js';
import { crossTeamTargetCommand } from '../cross-team/crossTeamInbound.js';
import type { CapturedCrossTeamIntent } from '../cross-team/contracts.js';
import { lookupEvidenceCause, lookupHistoricalGoalInputTaskScope } from './lookupEvidenceCause.js';
import { json } from './TeamReviewCommands.js';
import { createTeamCommandAccess, createTeamProductAccess } from './createTeamCommandAccess.js';
import type { TeamProcessRuntimeAccess } from './createTeamCommandAccess.js';
import { digest, safeSegment } from './identity.js';
import { TeamOwnerError } from './contracts.js';
import { DeliveryRecovery, memberBinding } from './DeliveryRecovery.js';
import { TaskRecovery } from './TaskRecovery.js';
import { TeamProductChanges } from './TeamProductChanges.js';
import { TeamRuntimeRegistration } from './TeamRuntimeRegistration.js';
import type { RegisterTeamRuntime } from './runtimeRegistrationContracts.js';
import { TeamRosterTransitions } from './TeamRosterTransitions.js';

import type {
  TaskMutationPort,
  TeamInputPreflight,
  TeamInputPreparation,
  TeamPolicyPort,
  TeamStore,
  TeamTask,
  TeamRuntimeBindings,
} from './ports.js';
import type { JsonValue } from '../contracts.js';
import type { OwnerState } from './ownerState.js';
import type { TeamSavedSettings } from './rosterContracts.js';
import type {
  CommandReceipt,
  DeliveryIntent,
  DeliveryResumeResult,
  ImmutableDelivery,
  RuntimeMemberBinding,
  TeamBinding,
  TeamCommand,
  TeamGrant,
  TeamMember,
  TeamRuntimeDeliveryPort,
} from './contracts.js';

export interface TeamOwnerOptions {
  binding: TeamBinding;
  /** Bootstrap-only trusted composition values; reopening never resets grants/config. */
  members: TeamMember[];
  /** Trusted creation-only inactive metadata; never grants delivery or runtime authority. */
  removedMembers?: OwnerState['removedMembers'];
  savedSettings?: TeamSavedSettings;
  grants: TeamGrant[];
  store: TeamStore;
  policy: TeamPolicyPort;
  taskMutations: TaskMutationPort;
  runtimeBindings?: TeamRuntimeBindings;
  inputPreflight?: TeamInputPreflight;
  prepareInput?: TeamInputPreparation;
  /** Synchronous Runtime proof; absent composition permits only product-only members. */
  assertRosterEditable?(members: readonly TeamMember[], excludeOpening?: Promise<unknown>): void;
  groupStorage?: GroupStorageFactory;
  crossTeamSourceAuthority?(intent: CapturedCrossTeamIntent): boolean;
}

/** Internal synchronous continuation; the existing Team owner retains its original fence. */
export type CapturedProviderCurrent = (owner: TeamOwner, binding: RuntimeMemberBinding) => void;

/**
 * One Team's product owner. All local transitions are synchronous within the same
 * filesystem authority fence. Native delivery is deliberately not dispatched here.
 */
export class TeamOwner {
  /** Trusted composition only; never exposed on connect/MCP. */
  readonly contextReminders: TeamContextReminders;
  readonly goals: TeamGoals;
  readonly nativeRoster: Pick<TeamRosterTransitions,
    | 'nativeCreation'
    | 'capturedMemberCurrent'
    | 'liveMembership'
    | 'replaceAuthored' | 'savedSettingsAt'
    | 'previewLeadRuntime' | 'beginLeadRuntime' | 'publishLeadRuntime' | 'rejectLeadRuntime' | 'leadRuntime' | 'pendingLeadRuntime'
    | 'replaceWhileOpening'
    | 'readExpectation'
  >;
  readonly hasRetainedRuntime = () => this.runtimeRegistration.hasRetained();
  private readonly commandAccess: ReturnType<typeof createTeamCommandAccess>;
  private readonly productAccess: ReturnType<typeof createTeamProductAccess>;
  private readonly productChanges = new TeamProductChanges();
  /** Volatile key: continuation cursors expire on owner recreation. */
  private readonly messagesPageKey = randomUUID();
  private readonly snapshotPageKey = randomUUID();
  private readonly store: TeamStore;
  private readonly policy: TeamPolicyPort;
  private readonly inputPreflight: TeamInputPreflight;
  private readonly prepareInput: TeamInputPreparation | undefined;
  private readonly preparedCommands = createPreparedTeamCommands();
  private readonly binding: TeamBinding;
  private readonly deliveryRecovery: DeliveryRecovery;
  private readonly deliveryAuthority: ReturnType<typeof createTeamDeliveryAuthority>;
  private readonly taskRecovery: TaskRecovery;
  private readonly runtimeBindings: TeamRuntimeBindings | undefined;
  private readonly roster: TeamRosterTransitions;
  private readonly runtimeRegistration: TeamRuntimeRegistration;

  constructor(options: TeamOwnerOptions) {
    this.binding = structuredClone(options.binding);
    for (const value of Object.values(this.binding)) safeSegment(value);
    this.store = options.store;
    this.runtimeBindings = options.runtimeBindings;
    this.policy = options.policy;
    this.prepareInput = options.prepareInput;
    this.inputPreflight = options.inputPreflight ?? ((input) => runtimeInputFits(input.content));
    this.contextReminders = new TeamContextReminders({
      store: this.store,
      policy: this.policy,
      state: () => this.state(),
      authorize: (principalId) => this.authorize(principalId, 'read'),
    });
    this.commandAccess = createTeamCommandAccess({
      store: this.store,
      binding: this.binding,
      policy: this.policy,
      state: () => this.state(),
      recoverConfig: (state) => this.roster.recover(state),
      ownsTaskIntent: (intent, receipt) => this.taskRecovery.owns(intent, receipt),
      runtimeBindings: this.runtimeBindings,
      groupStorage: options.groupStorage,
      receiveGroup: (principalId, intent) =>
        this.execute(principalId, groupTargetCommand(intent), undefined, intent),
      authorize: (principalId, permission) => this.authorize(principalId, permission),
      invalidate: () => this.productChanges.invalidate(),
    });
    initializeTeamOwner({ ...options, binding: this.binding, store: this.store }, (state) =>
      this.finishBootstrap(state)
    );
    const assertEditable = (
      members: readonly TeamMember[],
      excludeOpening?: Promise<unknown>
    ): void => {
      if (options.assertRosterEditable) {
        const result: unknown = options.assertRosterEditable(members, excludeOpening);
        if (result !== undefined) {
          void Promise.resolve(result).catch(() => {});
          throw new TeamOwnerError('hold');
        }
      } else if (members.some((member) => member.delivery)) throw new TeamOwnerError('hold');
    };
    this.roster = new TeamRosterTransitions({
      binding: this.binding,
      store: this.store,
      state: () => this.state(),
      authorize: (principalId, permission) => this.authorize(principalId, permission),
      assertEditable,
      invalidate: () => this.productChanges.invalidate(),
    });
    this.nativeRoster = this.roster;
    this.runtimeRegistration = new TeamRuntimeRegistration({
      binding: this.binding,
      store: this.store,
      state: () => this.state(),
      authorize: (principalId, permission) => this.authorize(principalId, permission),
      assertEditable,
      hasRuntimeProof: !!options.assertRosterEditable,
      invalidate: () => this.productChanges.invalidate(),
    });
    this.taskRecovery = new TaskRecovery(
      this.store,
      options.taskMutations,
      (receipt) => this.taskAuthorityCurrent(receipt),
      (receipt) =>
        this.prepareInput
          ? executePreparedTeamCommand(
              this.commandExecution(),
              receipt.principalId,
              receipt.command
            )
          : void this.execute(receipt.principalId, receipt.command),
      this.inputPreflight,
      !!this.prepareInput
    );
    this.deliveryAuthority = createTeamDeliveryAuthority({
      binding: this.binding,
      store: this.store,
      readInbox: (memberName) => this.policy.readInbox(memberName),
      readInboxStrict: (memberName) =>
        this.policy.readInboxStrict?.(memberName) ?? this.policy.readInbox(memberName),
      state: () => this.state(),
      authorize: (principal, permission) => this.authorize(principal, permission),
      runtimeBindings: this.runtimeBindings,
      taskRecovery: this.taskRecovery,
      inputPreflight: this.inputPreflight,
      hasRuntimeCapture: (principalId, binding) => this.runtimeRegistration.has(principalId, binding),
      authorizeRetainedCancellation: this.commandAccess.authorizeRetainedCancellation,
      retractingRetainedDelivery: this.commandAccess.retractingRetainedDelivery,
      taskAuthorityCurrent: (receipt) => this.taskAuthorityCurrent(receipt),
      crossTeamSourceAuthority: options.crossTeamSourceAuthority,
    });
    this.deliveryRecovery = new DeliveryRecovery(
      this.store,
      (intent) => this.deliveryAuthority.admissible(intent),
      () => this.productChanges.invalidate(),
      this.deliveryAuthority.transfers
    );
    this.goals = new TeamGoals({
      store: this.store,
      policy: this.policy,
      state: () => this.state(),
      authorize: (principal, permission) => this.authorize(principal, permission),
      authorizeDelivery: (raw, action) => this.deliveryAuthority.authorizeIntent(raw, action),
      humanTaskStart: (intent, receipt) =>
        !!this.taskRecovery.lookupTaskStartCause(intent, receipt, 'historical'),
      execute: (principal, command, preparation) =>
        this.execute(principal, command, undefined, undefined, undefined, undefined, preparation),
      invalidate: () => this.productChanges.invalidate(),
    });
    this.productAccess = createTeamProductAccess({
      store: this.store,
      binding: this.binding,
      policy: this.policy,
      taskRecovery: this.taskRecovery,
      deliveryAuthority: this.deliveryAuthority,
      productChanges: this.productChanges,
      commandAccess: this.commandAccess,
      goals: this.goals,
      messagesPageKey: this.messagesPageKey,
      snapshotPageKey: this.snapshotPageKey,
      state: () => this.state(),
      authorize: (principal, permission) => this.authorize(principal, permission),
      withReadAuthority: (principal, callback) =>
        this.withLaunchAuthority(principal, 'read', callback),
      commandExecution: () => this.commandExecution(),
      prepareInput: this.prepareInput,
      execute: (principal, command, prepare, nudge) =>
        this.execute(principal, command, undefined, undefined, prepare, nudge),
      getTask: (principal, taskId) => this.getTask(principal, taskId),
      listTasks: (principal) => this.listTasks(principal),
      readDeletedTasks: (principal, query) => this.readDeletedTasks(principal, query),
      revoke: (principal, target) => this.revoke(principal, target),
      roster: this.roster,
    });
    this.commandAccess.lifecycleContinuation.recover();
    if (!this.prepareInput) this.goals.resumeCommands();
  }

  assertExecutionAllowed(principalId: string): void {
    this.store.fenced(() => {
      this.authorize(principalId, 'admin');
      assertTeamExecutionAllowed(this.state(), this.store);
    });
  }
  recoverQueuedMessages(runtime: TeamRuntimeDeliveryPort) {
    return this.commandAccess.recoverQueuedMessages(runtime);
  }
  queuedMessages(principalId: string, runtime: TeamRuntimeDeliveryPort) {
    return this.commandAccess.queuedMessages(principalId, runtime);
  }
  lifecycleCommands(principalId: string) {
    return this.commandAccess.lifecycle(principalId);
  }
  /** Trusted composition continuation, never exposed through connect/MCP. */
  lifecycleContinuation() {
    return this.commandAccess.lifecycleContinuation;
  }
  continueLifecycleCleanup(
    commandId: string,
    runtime: Pick<RuntimeOwner, 'stopCapturedSession' | 'readCapturedSession'>,
    delivery: TeamRuntimeDeliveryPort
  ) {
    return this.commandAccess.continueLifecycleCleanup(commandId, runtime, delivery);
  }
  reviewCommands(principalId: string) {
    return this.commandAccess.review(principalId);
  }
  /** Trusted native composition; no raw receipt or filesystem selector crosses this boundary. */
  groupInputSource(principalId: string, proof: Readonly<NativeMcpAuthorityProof>) {
    return this.store.fenced(() =>
      readGroupInputSource({
        store: this.store,
        proof,
        capture: (raw) => this.captureNativeMcpAuthority(principalId, proof.source, raw, false),
      })
    );
  }
  groupCommands(principalId: string, runtime: GroupRuntimeAccess) {
    return this.commandAccess.groups.commands(principalId, runtime);
  }
  crossTeamCommands(principalId: string) {
    return this.commandAccess.crossTeam(principalId);
  }
  /** Private feature composition; actual native original-input proof is required for every mutation. */
  workSyncCommands(principalId: string) {
    return this.commandAccess.workSync(principalId);
  }
  processCommands(principalId: string, runtime?: TeamProcessRuntimeAccess) {
    return this.commandAccess.process(principalId, runtime);
  }

  /** Trusted composition only; never exposed through connect/MCP. */
  registerRuntime(
    principalId: string,
    input: RegisterTeamRuntime,
    excludeOpening?: Promise<unknown>
  ) {
    return this.runtimeRegistration.register(principalId, input, excludeOpening);
  }
  /** Trusted composition only; same registration/custody guards, with no publication. */
  assertRuntimeRegistration(
    principalId: string,
    input: RegisterTeamRuntime,
    excludeOpening?: Promise<unknown>
  ): string {
    return this.runtimeRegistration.assertRegistration(principalId, input, excludeOpening);
  }
  runtimeCapture(principalId: string) {
    return this.runtimeRegistration.current(principalId);
  }
  runtimeCaptures(principalId: string, inheritedNamespace?: true) {
    // A joined original read retains both inventory namespace observations.
    if (inheritedNamespace)
      return this.store.fenced(() => this.runtimeRegistration.all(principalId));
    return this.runtimeRegistration.all(principalId);
  }
  hasRuntimeCapture(principalId: string, binding: RuntimeMemberBinding): boolean {
    return this.runtimeRegistration.has(principalId, binding);
  }

  /** Trusted host composition only; this capability is intentionally absent from connect/MCP. */
  matchesCapturedRoster(
    members: readonly Pick<TeamMember, 'memberId' | 'name' | 'role' | 'settings'>[],
    savedSettings?: TeamSavedSettings
  ): boolean {
    return this.roster.matchesCaptured(members, savedSettings);
  }

  /** Trusted provider check; an optional closed same-Team guard cannot retain state or do Runtime work. */
  capturedProviderAuthority(
    principalId: string,
    binding: RuntimeMemberBinding,
    expectedRevision: string,
    expected: Pick<TeamMember, 'memberId' | 'name' | 'role' | 'settings' | 'delivery'> | undefined,
    savedSettings?: TeamSavedSettings,
    onCurrent?: CapturedProviderCurrent
  ): 'current' | 'roster-not-applicable' {
    return this.store.fenced(() => {
      const state = this.state(),
        grant = authorizeTeamGrant(state, this.store, principalId, 'read');
      if (!this.deliveryAuthority.providerAuthorized(state, grant, binding))
        throw new TeamOwnerError('forbidden');
      const current = this.roster.capturedMemberCurrentInState(
        state,
        expectedRevision,
        expected,
        savedSettings
      );
      // Recovery and policy reads precede this original nested namespace revalidation.
      return this.store.fenced(() => {
        if (!current) return 'roster-not-applicable';
        if (onCurrent?.(this, binding) !== undefined) throw new TeamOwnerError('hold');
        return 'current';
      });
    });
  }

  /** Trusted host composition only; this capability is intentionally absent from connect/MCP. */
  resumeDeliveries(runtime: TeamRuntimeDeliveryPort): Promise<DeliveryResumeResult[]> {
    return this.deliveryRecovery.resume(runtime);
  }

  sealPreparedCommands(): void {
    sealPreparedTeamCommands(this.preparedCommands);
  }
  settlePreparedCommands(): Promise<void> {
    return settlePreparedTeamCommands(this.preparedCommands);
  }

  /** Trusted continuation of prepared Task facts and saved Host replies. */
  async resumeTaskCommands(runtime?: TeamRuntimeDeliveryPort) {
    if (this.prepareInput) {
      let receipts: CommandReceipt[] = [];
      try {
        receipts = this.goals.pendingCommands();
      } catch {
        /* Malformed originals stay held; unrelated recovery retains its own guards. */
      }
      for (const receipt of receipts) {
        try {
          await executePreparedTeamCommand(
            this.commandExecution(),
            receipt.principalId,
            receipt.command,
            {
              assertCurrent: () =>
                this.store.fenced(() => {
                  if (digest(readProductCommand(this.store, receipt.commandId)) !== digest(receipt))
                    throw new TeamOwnerError('hold');
                }),
            }
          );
        } catch {
          /* The same saved Goal command remains available to authenticated recovery. */
        }
      }
    } else this.goals.resumeCommands();
    resumeHostCostCommands(this.store, (receipt) =>
      this.execute(receipt.principalId, receipt.command)
    );
    return this.taskRecovery.resume(runtime);
  }
  lookupTaskStartCause(principalId: string, raw: ImmutableDelivery) {
    return this.productAccess.lookupTaskStartCause(principalId, raw);
  }

  /** Private composition lookup: exact persisted Task/message input, never dispatches. */
  lookupToolInputCause(principalId: string, raw: ImmutableDelivery) {
    return this.productAccess.lookupToolInputCause(principalId, raw);
  }

  /** Historical goal input proof; uses the original receipt/message, not the sender's current grant. */
  lookupGoalInputTaskScope(
    principalId: string,
    intent: DeliveryIntent,
    goalId: string,
    revision: number,
    source?: GoalInputSource
  ): string | undefined {
    return this.withLaunchAuthority(principalId, 'read', () =>
      lookupHistoricalGoalInputTaskScope(
        this.store,
        this.taskRecovery,
        this.policy,
        intent,
        goalId,
        revision,
        source
      )
    );
  }

  /** Exact input policy for ordinary child delegation; no model field is authority. */
  allowsOrdinarySubagent(principalId: string, raw: ImmutableDelivery): boolean {
    return this.productAccess.allowsOrdinarySubagent(principalId, raw);
  }
  /** Private native feature capability: actual member, original input and current DO policy. */
  withNativeMemberActionAuthority<T>(input: NativeMemberActionRequest, callback: () => T): T {
    return this.store.fenced(() =>
      withNativeMemberActionAuthority(
        {
          ...input,
          state: this.state(),
          store: this.store,
          grant: this.authorize(input.proof.principalId, 'read'),
          runtimeBindings: this.runtimeBindings,
        },
        callback
      )
    );
  }

  captureNativeMcpAuthority(
    principalId: string,
    source: RuntimeMemberBinding,
    raw: ImmutableDelivery,
    requireLead: boolean
  ) {
    return this.store.fenced(() =>
      captureNativeMcpAuthority({
        principalId,
        source,
        raw,
        requireLead,
        store: this.store,
        members: this.state().members,
        grant: this.authorize(principalId, 'read'),
        lookupCause: () =>
          lookupEvidenceCause({
            store: this.store,
            recovery: this.taskRecovery,
            raw,
            authorize: () => {
              this.authorize(principalId, 'read');
            },
            deliveryAuthorized: (intent) => this.deliveryAuthority.deliveryAuthorized(intent),
          }),
      })
    );
  }
  /** Trusted composition reads the launch-owned current technical selection, never native tokens. */
  runtimeSelection(principalId: string, memberId: string, checkpointRef?: string) {
    return this.store.fenced(() => {
      this.authorize(principalId, 'read');
      const member = this.state().members.find((item) => item.memberId === memberId);
      if (!member?.delivery) throw new TeamOwnerError('invalid');
      return this.runtimeBindings?.current(memberBinding(member.delivery), checkpointRef);
    });
  }

  /** Trusted aggregate lifecycle composition only; no async work is allowed inside this fence. */
  withLaunchAuthority<T>(
    principalId: string,
    action: 'read' | 'control',
    callback: (authorityRevision: number, original: Readonly<Pick<TeamStore, 'read'>>) => T,
    inheritedNamespace?: true
  ): T {
    return this.store.fenced(() => {
      const read = () => {
        const grant = this.authorize(principalId, action === 'read' ? 'read' : 'admin');
        let active = true;
        const original: Readonly<Pick<TeamStore, 'read'>> = Object.freeze({
          read: <R>(name: string, decode?: (text: string) => R): R | undefined => {
            if (!active) throw new TeamOwnerError('hold');
            return this.store.read<R>(name, decode);
          },
        });
        try {
          return callback(grant.revision ?? 1, original);
        } finally {
          active = false;
        }
      };
      // A joined original fence still observes both original entry namespace boundaries.
      return inheritedNamespace ? this.store.fenced(read) : read();
    });
  }

  authorizeRuntimeAccess(
    ...args: Parameters<ReturnType<typeof createTeamDeliveryAuthority>['runtimeAccess']>
  ): boolean {
    return this.deliveryAuthority.runtimeAccess(...args);
  }
  authorizeMemberBinding(
    binding: RuntimeMemberBinding,
    action: 'read' | 'admit' | 'dispatch' | 'control'
  ): boolean {
    return this.deliveryAuthority.authorizeMember(binding, action);
  }
  authorizeDeliveryIntent(
    raw: ImmutableDelivery,
    action: 'read' | 'prepare' | 'admit' | 'dispatch' | 'control' = 'admit'
  ): boolean {
    return this.store.fenced(
      () =>
        this.deliveryAuthority.authorizeIntent(raw, action === 'prepare' ? 'admit' : action) &&
        (action === 'prepare' || action === 'admit' || action === 'dispatch'
          ? this.goals.authorizeInput(raw, action)
          : true)
    );
  }

  isOriginalHumanDirectDelivery(raw: ImmutableDelivery): boolean {
    return this.deliveryAuthority.isOriginalHumanDirect(raw);
  }
  /** Read-only conversation proof, including original retained Runtime generations. */
  isRetainedHumanDirectDelivery(raw: ImmutableDelivery, operationRef: string): boolean {
    return this.deliveryAuthority.isRetainedHumanDirect(raw, operationRef);
  }
  /** Batch historical display proofs under one fresh Team fence and recipient inbox snapshot. */
  isRetainedHumanDirectDeliveries(
    rows: readonly { raw: ImmutableDelivery; operationRef: string }[]
  ): (boolean | null)[] {
    return this.deliveryAuthority.isRetainedHumanDirectBatch(rows);
  }
  /** Changes when a Team ACK/recovery updates any retained delivery receipt. */
  conversationRevision() {
    return this.store.fenced(() => this.store.metadata?.('outbox'));
  }
  private finishBootstrap(state: OwnerState): void {
    const expected = {
      name: this.binding.teamName,
      ...(state.savedSettings === undefined ? {} : { savedSettings: state.savedSettings }),
      members: state.members.map((member) => ({
        ...member.settings,
        name: member.name,
        ...(member.settings === undefined ? {} : { role: member.role }),
        agentType: member.role === 'lead' ? 'team-lead' : 'general-purpose',
      })),
    };
    const config = this.store.read<unknown>('../config.json');
    if (config !== undefined && digest(config) !== digest(expected))
      throw new TeamOwnerError('hold');
    if (config === undefined) this.store.write('../config.json', expected);
    this.store.write('state.json', { ...state, ready: true });
  }

  /** principalId must come from captured IPC/MCP authentication, not tool arguments. */
  connect(principalId: string, conversation?: TeamConversationReadPort) {
    return this.productAccess.connect(principalId, conversation);
  }

  private state(): OwnerState {
    let state: OwnerState;
    if (this.runtimeRegistration) state = this.runtimeRegistration.readOriginalState();
    else {
      const initial = this.store.read<OwnerState>('state.json');
      if (
        !initial ||
        !initial.ready ||
        initial.schemaVersion !== 1 ||
        digest(initial.binding) !== digest(this.binding)
      )
        throw new TeamOwnerError('hold');
      state = initial;
    }
    this.roster.recover(state);
    return {
      ...state,
      members: state.members.map((member) => {
        const selection =
          member.delivery && this.runtimeBindings?.current(memberBinding(member.delivery));
        return selection
          ? {
              ...member,
              delivery: { ...member.delivery!, ...selection.binding },
            }
          : member;
      }),
    };
  }

  private authorize(principalId: string, permission: TeamGrant['permissions'][number]): TeamGrant {
    return authorizeTeamGrant(this.state(), this.store, principalId, permission);
  }

  private taskAuthorityCurrent(receipt: CommandReceipt): boolean {
    return capturedTaskAuthorityCurrent(this.commandExecution(), receipt);
  }

  private revoke(principalId: string, target: string): void {
    this.store.fenced(() => {
      this.authorize(principalId, 'admin');
      const state = this.state();
      const targetGrant = state.grants.find((grant) => grant.principalId === target);
      if (!targetGrant) throw new TeamOwnerError('invalid');
      if (targetGrant.revoked) return;
      targetGrant.revoked = true;
      targetGrant.revision = (targetGrant.revision ?? 1) + 1;
      this.store.write('state.json', state);
      this.productChanges.invalidate();
    });
  }

  private getTask(principalId: string, taskId: string): TeamTask {
    return this.store.fenced(() => {
      this.authorize(principalId, 'read');
      safeSegment(taskId);
      return this.policy.taskBoard().getTask(taskId);
    });
  }

  private listTasks(principalId: string): TeamTask[] {
    return this.store.fenced(() => {
      this.authorize(principalId, 'read');
      return this.policy.taskBoard().listTasks();
    });
  }

  /** Trash uses the same revision-bound Owner pager as active tasks, including nested history. */
  private readDeletedTasks(principalId: string, query: { cursor?: string } = {}): JsonValue {
    return this.store.fenced(() => {
      this.authorize(principalId, 'read');
      const tasks = this.policy.taskBoard().listDeletedTasks();
      return pageOwnerSnapshot({
        principalId,
        key: this.snapshotPageKey,
        snapshot: json({
          kind: 'deleted-tasks',
          teamName: this.binding.teamName,
          revision: digest(tasks),
          tasks,
          messages: [],
          kanbanState: { teamName: this.binding.teamName, tasks: {}, reviewers: [] },
        }),
        ...query,
      });
    });
  }

  /** Shared owner-authorized inbox and cross-team attribution, inside the existing fence. */

  /** Product read under the current actor grant and the same fence as revoke/writes. */

  /** Every page is grant-checked and revision-bound; no persisted history is discarded. */

  readTaskInputCause(principalId: string, raw: ImmutableDelivery) {
    return this.productAccess.readTaskInputCause(principalId, raw);
  }
  /** Original member and Runtime input are captured by trusted Host composition, never RPC payload. */
  inspectRuntimeRecoveryEffects(principalId: string, input: import('../runtime/contracts.js').RuntimeInput) {
    return this.store.fenced(() => {
      const actor = this.authorize(principalId, 'read');
      const state = this.state();
      const member = state.members.find(candidate => candidate.memberId === input.intent.binding.memberId);
      if (!member?.delivery || member.name !== actor.memberName ||
          digest(memberBinding(member.delivery)) !== digest(input.intent.binding))
        throw new TeamOwnerError('forbidden');
      const effects = inspectRuntimeRecoveryEffects({ store: this.store, input, actor, grants: state.grants,
        cause: this.productAccess.lookupToolInputCause(principalId, input.intent) });
      // Prepared commands have not published a receipt yet. A simultaneous message
      // from this member could still be its reply, so absence is not proof while it runs.
      if (effects === 'none' && [...this.preparedCommands.flights.values()].some(flight =>
        !flight.done && flight.capture?.receipt.principalId === principalId &&
        flight.capture.receipt.command.operation === 'message.send')) return 'unknown';
      return effects;
    });
  }
  readCrossTeamReplyHints(principalId: string, active: readonly ImmutableDelivery[]) {
    return this.productAccess.readCrossTeamReplyHints(principalId, active);
  }
  /** Private paired authority only; absent from connect/MCP ordinary message dispatch. */
  receiveCrossTeam(principalId: string, intent: CapturedCrossTeamIntent): CommandReceipt {
    return this.execute(principalId, crossTeamTargetCommand(intent), structuredClone(intent));
  }
  /** Native/Host composition only; the public MCP command never supplies original input proof. */
  executeGoalCommand(
    principalId: string,
    command: TeamCommand,
    preparation: GoalCommandPreparation
  ) {
    return this.execute(
      principalId,
      command,
      undefined,
      undefined,
      undefined,
      undefined,
      preparation
    );
  }
  /** Native composition has already captured and fenced the exact active input. */
  executeNativeMessage(
    principalId: string,
    command: TeamCommand,
    source: GoalInputSource,
    assertTeamInput: () => void,
    cost?: Parameters<typeof executeTeamCommand>[5],
    nudge?: Parameters<typeof executeTeamCommand>[6]
  ) {
    return executeTeamCommand(this.commandExecution(), principalId, command, undefined, undefined,
      cost, nudge, undefined, source, assertTeamInput);
  }
  /** Private captured source; ordinary prepared-command callers cannot supply this provenance. */
  executePreparedNativeMessage(
    principalId: string,
    command: TeamCommand,
    source: GoalInputSource,
    assertOriginalInput: () => void,
    context?: PreparedTeamCommandContext
  ) {
    return executePreparedTeamCommand(this.commandExecution(), principalId, command, context,
      undefined, undefined, source, assertOriginalInput);
  }
  /** Same Team fence proves the failed input and records its deterministic recovery command. */
  executeRuntimeRecovery(input: {
    principalId: string;
    actorPrincipalId: string;
    failed: import('../runtime/contracts.js').RuntimeInput;
    command: TeamCommand;
    assertCurrent(): void;
  }): CommandReceipt {
    const source: GoalInputSource = { binding: input.failed.intent.binding,
      inputId: input.failed.intent.inputId, operationRef: input.failed.operationRef,
      inputFingerprint: input.failed.fingerprint };
    const check = () => {
      input.assertCurrent();
      const grant = this.authorize(input.principalId, 'message.write');
      const actor = this.authorize(input.actorPrincipalId, 'read');
      if (grant.memberName !== 'user' || input.command.operation !== 'message.send' ||
          input.command.payload.to !== actor.memberName || !input.command.payload.messageId ||
          input.command.payload.actionMode !== 'do' || input.command.payload.nativeCommand ||
          input.command.payload.autonomousGoal || input.command.payload.attachments?.length ||
          input.failed.phase !== 'terminal' || input.failed.terminal !== 'failed' ||
          !['unavailable', 'output-limit'].includes(input.failed.terminalCode ?? ''))
        throw new TeamOwnerError('forbidden');
      const prior = readProductCommand(this.store, input.command.commandId);
      if (prior) {
        if (prior.principalId !== input.principalId || digest(prior.command) !== digest(input.command) ||
            !prior.recoverySource || digest(prior.recoverySource) !== digest(source))
          throw new TeamOwnerError('conflict');
        if (prior.phase === 'completed' || prior.phase === 'rejected') return;
      }
      if (this.inspectRuntimeRecoveryEffects(input.actorPrincipalId, input.failed) !== 'none')
        throw new TeamOwnerError('hold');
      input.assertCurrent();
    };
    return executeTeamCommand(this.commandExecution(), input.principalId, input.command,
      undefined, undefined, undefined, undefined, undefined, undefined, check, source);
  }
  /** Trusted native composition; ordinary MCP context cannot supply Goal input proof. */
  executePreparedGoalCommand(
    principalId: string,
    command: TeamCommand,
    preparation: GoalCommandPreparation,
    assertOriginalGoalInput: () => void,
    context?: PreparedTeamCommandContext
  ) {
    return executePreparedTeamCommand(
      this.commandExecution(),
      principalId,
      command,
      context,
      preparation,
      assertOriginalGoalInput
    );
  }
  /** New admission captures this grant and roster once. */
  crossTeamIdentity(principalId: string, write = false) {
    return this.productAccess.crossTeamIdentity(principalId, write);
  }
  private commandExecution(): TeamCommandExecution {
    return {
      binding: this.binding,
      ...(this.prepareInput
        ? { preparation: { state: this.preparedCommands, input: this.prepareInput } }
        : {}),
      store: this.store,
      policy: this.policy,
      goals: this.goals,
      taskRecovery: this.taskRecovery,
      inputPreflight: this.inputPreflight,
      assertTaskGroupAssociation: (principal, groupChatId) =>
        this.commandAccess.groups.assertTaskAssociation(principal, groupChatId),
      state: () => this.state(),
      authorize: (principal, permission) => this.authorize(principal, permission),
      crossTeamOriginalAuthorized: (intent) =>
        this.deliveryAuthority.crossTeamOriginalAuthorized(intent),
      invalidate: () => this.productChanges.invalidate(),
    };
  }

  private execute(
    principalId: string,
    rawCommand: TeamCommand,
    crossTeam?: CapturedCrossTeamIntent,
    group?: CapturedGroupIntent,
    prepareHostCost?: Parameters<typeof executeTeamCommand>[5],
    prepareWorkSyncNudge?: Parameters<typeof executeTeamCommand>[6],
    goalPreparation?: GoalCommandPreparation
  ): CommandReceipt {
    return executeTeamCommand(
      this.commandExecution(),
      principalId,
      rawCommand,
      crossTeam,
      group,
      prepareHostCost,
      prepareWorkSyncNudge,
      goalPreparation
    );
  }
}
