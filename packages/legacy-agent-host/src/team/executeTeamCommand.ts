import { assertGroupOriginal, groupTargetCommand } from '../group-chats/groupDelivery.js';
import { validateCrossTeamTargetContext } from '../cross-team/crossTeamInbound.js';
import { captureCommandSelection } from './captureCommandSelection.js';
import { assertExpectedTaskRecipient } from './expectedTaskRecipient.js';
import { validateCommandAttachments } from './validateCommandAttachments.js';
import {
  teamCommandPath,
  readProductCommand,
  listProductCommandReceipts,
} from './commandEntries.js';
import { applyTeamTask } from './applyTeamTask.js';
import { requiresHumanTaskActor } from './taskStartIntent.js';
import { commitTeamMessage, preflightTeamMessage } from './commitTeamMessage.js';
import { digest, effectId } from './identity.js';
import { TeamOwnerError } from './contracts.js';
import { TaskPolicyRejected, TaskPreparationCleanupUnconfirmed, TeamMessageDeduplicated } from './ports.js';
import { MAX_TASK_REJECTION_MESSAGE_LENGTH } from './commandProof.js';
import { validateTeamCommand } from './validateTeamCommand.js';
import { teamCommandFingerprint } from './teamCommandFingerprint.js';
import { validateHostCostCommand } from './hostCostCommand.js';
import { captureWorkSyncNudge, validateWorkSyncNudge } from './workSyncNudge.js';
import type { PrepareHostCost } from './hostCostCommand.js';
import type { PrepareWorkSyncNudge } from './workSyncNudge.js';
import type { CapturedGroupIntent } from '../group-chats/groupCommandRecords.js';
import type { CapturedCrossTeamIntent } from '../cross-team/contracts.js';
import type { OwnerState } from './ownerState.js';
import type { TaskRecovery } from './TaskRecovery.js';
import type { TeamStore, TeamPolicyPort, TeamInputPreflight, TeamInputPreparation } from './ports.js';
import type { TeamBinding, TeamGrant, TeamCommand, CommandReceipt } from './contracts.js';
import type { TeamGoals } from './TeamGoals.js';
import type { GoalCommandPreparation, GoalInputSource } from './goalContracts.js';

export interface TeamCommandExecution {
  binding: TeamBinding;
  store: TeamStore;
  policy: TeamPolicyPort;
  inputPreflight: TeamInputPreflight;
  taskRecovery: Pick<TaskRecovery, 'hasPlan' | 'commit' | 'capture'>;
  preparation?: { state: PreparedTeamCommands; input: TeamInputPreparation };
  assertTaskGroupAssociation(principalId: string, groupChatId: string): void;
  state(): OwnerState;
  authorize(principalId: string, permission: TeamGrant['permissions'][number]): TeamGrant;
  crossTeamOriginalAuthorized(intent: CapturedCrossTeamIntent): boolean;
  invalidate(): void;
  goals?: TeamGoals;
}

interface CommandCapture {
  receipt: CommandReceipt;
  previous: CommandReceipt | null;
  grant: TeamGrant;
  selection: OwnerState['members'];
  attachments: unknown[];
}

function attachmentOriginals(options: TeamCommandExecution, command: TeamCommand): unknown[] {
  const refs = command.operation === 'task.attachment.add' ? [command.payload.attachment]
    : command.operation === 'task.comment' || command.operation === 'message.send'
      ? command.payload.attachments ?? [] : [];
  return refs.map(ref => structuredClone(options.store.read(`attachments/${ref.artifactId}.json`) ?? null));
}

function captureTeamCommand(options: TeamCommandExecution, principalId: string, command: TeamCommand,
  crossTeam?: CapturedCrossTeamIntent, group?: CapturedGroupIntent,
  prepareHostCost?: PrepareHostCost, prepareWorkSyncNudge?: PrepareWorkSyncNudge,
  expected?: CommandCapture, goalPreparation?: GoalCommandPreparation, nativeInputSource?: GoalInputSource,
  recoveryInputSource?: GoalInputSource): CommandCapture {
  const captured = (receipt: CommandReceipt, previous: CommandReceipt | null, grant: TeamGrant): CommandCapture => ({
    receipt, previous, grant: structuredClone(grant),
    selection: structuredClone(command.operation === 'message.send'
      ? options.state().members.filter(member => member.name === grant.memberName || member.name === command.payload.to)
      : options.state().members),
    attachments: attachmentOriginals(options, command),
  });
  const grant = options.authorize(
    principalId,
    command.operation === 'message.send' ? 'message.write' : 'task.write'
  );
  if (group) {
    assertGroupOriginal(options.store, options.binding, group);
    if (
      crossTeam ||
      group.principalId !== principalId ||
      group.actor !== grant.memberName ||
      group.authorityRevision !== (grant.revision ?? 1) ||
      digest(groupTargetCommand(group)) !== digest(command) ||
      digest(
        options.state().members.find((member) => member.name === group.recipient.name)?.delivery
      ) !== digest(group.recipient.binding)
    )
      throw new TeamOwnerError('forbidden');
  }
  if (crossTeam) {
    validateCrossTeamTargetContext(
      options.binding,
      principalId,
      command,
      crossTeam,
      grant.revision ?? 1
    );
    if (!options.crossTeamOriginalAuthorized(crossTeam)) throw new TeamOwnerError('hold');
  }
  // Completed replay must pass current authority, not only the original mutation's check.
  options.authorize(principalId, 'read');
  if (requiresHumanTaskActor(command) && grant.memberName !== 'user')
    throw new TeamOwnerError('forbidden');
  validateCommandAttachments(command, options.policy.attachments);
  if (
    options.state().rosterCommands?.some((receipt) => receipt.commandId === command.commandId) ||
    options.state().runtimeCaptures?.some((receipt) => receipt.commandId === command.commandId)
  )
    throw new TeamOwnerError('conflict');
  let receipt = readProductCommand(options.store, command.commandId);
  const previous = receipt ? structuredClone(receipt) : null;
  if (!receipt) assertExpectedTaskRecipient(command, options.state().members,
    () => options.policy.taskBoard(grant.memberName));
  const {
    messageRecipient,
    messageRecipientRole,
    deliveryBinding,
    taskRecipients,
    taskStartLeadName,
    leadRoster: currentLeadRoster,
  } = captureCommandSelection(command, receipt, options.state().members, grant, options.binding.teamName);
  // A prepared flight keeps its first roster; a concurrent Add/Remove refreshes the next message.
  const leadRoster = !receipt && expected ? expected.receipt.leadRoster : currentLeadRoster;
  const hostCommand = receipt?.hostCommand ?? (expected ? expected.receipt.hostCommand :
    (!receipt && prepareHostCost ? structuredClone(prepareHostCost()) : undefined));
  // A replay must retain the original absence of this marker, including pre-upgrade nudges.
  const workSyncNudge = receipt ? receipt.workSyncNudge : expected ? expected.receipt.workSyncNudge :
    prepareWorkSyncNudge ? captureWorkSyncNudge(prepareWorkSyncNudge, command, grant, deliveryBinding) : undefined;
  if (workSyncNudge && (hostCommand || crossTeam || group ||
      command.operation !== 'message.send' || grant.memberName !== command.payload.to))
    throw new TeamOwnerError('forbidden');
  if (hostCommand && (grant.memberName !== 'user' || crossTeam || group))
    throw new TeamOwnerError('forbidden');
  if (hostCommand && !['completed', 'rejected'].includes(receipt?.phase ?? 'prepared')) {
    if (receipt && receipt.authorityRevision !== (grant.revision ?? 1))
      throw new TeamOwnerError('forbidden');
    if (digest(messageRecipient?.delivery) !== digest(deliveryBinding))
      throw new TeamOwnerError('hold');
  }
  const goal = receipt ? receipt.goal : options.goals?.prepare(principalId, command, deliveryBinding, goalPreparation);
  const nativeSource = receipt ? receipt.nativeInputSource : expected ? expected.receipt.nativeInputSource : nativeInputSource;
  const recoverySource = receipt ? receipt.recoverySource : expected ? expected.receipt.recoverySource : recoveryInputSource;
  if (nativeSource && (command.operation !== 'message.send' || goal || group || crossTeam))
    throw new TeamOwnerError('forbidden');
  if (recoverySource && (command.operation !== 'message.send' || goal || group || crossTeam || nativeSource))
    throw new TeamOwnerError('forbidden');
  const fingerprint = teamCommandFingerprint({
    binding: options.binding,
    principalId,
    command,
    deliveryBinding,
    taskRecipients,
    messageRecipientRole,
    taskStartLeadName,
    ...(crossTeam ? { crossTeam } : {}),
    ...(group ? { group } : {}),
    ...(hostCommand ? { hostCommand } : {}),
    ...(workSyncNudge ? { workSyncNudge } : {}),
    ...(goal ? { goal } : {}),
    ...(nativeSource ? { nativeInputSource: nativeSource } : {}),
    ...(recoverySource ? { recoverySource } : {}),
    ...(leadRoster ? { leadRoster } : {}),
  });
  if (receipt) {
    if (
      receipt.messageRecipientRole !== undefined &&
      receipt.messageRecipientRole !== messageRecipient?.role
    )
      throw new TeamOwnerError('hold');
    if (receipt.principalId !== principalId || receipt.fingerprint !== fingerprint)
      throw new TeamOwnerError('conflict');
    if (receipt.phase === 'completed' || receipt.phase === 'rejected')
      return captured(receipt, previous, grant);
    if (
      command.operation !== 'message.send' &&
      (receipt.phase !== 'prepared' || (command.operation === 'task.update' && grant.memberName === 'user')) &&
      !options.taskRecovery.hasPlan(receipt) &&
      (receipt.taskPlanVersion !== 1 ||
        receipt.taskPreimage !== options.store.productFingerprint(options.binding.teamName))
    )
      throw new TeamOwnerError('hold');
  } else {
    if (command.operation === 'message.send') {
      const to = command.payload.to;
      if (
        to === 'user'
          ? grant.memberName === 'user'
          : !options.state().members.some((member) => member.name === to && member.delivery)
      )
        throw new TeamOwnerError('invalid');
    }
    const pending = listProductCommandReceipts(options.store);
    if (
      command.operation !== 'message.send' &&
      pending.some(
        (entry) =>
          entry.command.operation !== 'message.send' &&
          !['completed', 'rejected'].includes(entry.phase)
      )
    )
      throw new TeamOwnerError('hold');
    if (command.operation === 'task.create' && command.payload.groupChatId !== undefined)
      options.assertTaskGroupAssociation(principalId, command.payload.groupChatId);
    const seed = [options.binding.backendId, options.binding.teamId, command.commandId];
    receipt = {
      schemaVersion: 1,
      binding: options.binding,
      commandId: command.commandId,
      principalId,
      fingerprint,
      command,
      ...(crossTeam ? { crossTeam: structuredClone(crossTeam) } : {}),
      ...(group ? { group: structuredClone(group) } : {}),
      ...(hostCommand ? { hostCommand } : {}),
      ...(workSyncNudge ? { workSyncNudge } : {}),
      ...(goal ? { goal } : {}),
      ...(nativeSource ? { nativeInputSource: structuredClone(nativeSource) } : {}),
      ...(recoverySource ? { recoverySource: structuredClone(recoverySource) } : {}),
      ...(taskStartLeadName ? { taskStartLeadName } : {}),
      ...(messageRecipientRole ? { messageRecipientRole } : {}),
      ...(leadRoster ? { leadRoster: structuredClone(leadRoster) } : {}),
      effects: {
        taskId: effectId('task', ...seed),
        commentId: command.operation === 'task.comment' && command.payload.answerClarificationRequestId
          ? `clarification-answer-${command.payload.answerClarificationRequestId}`
          : effectId('comment', ...seed),
        messageId: crossTeam
          ? crossTeam.request.messageId
          : command.operation === 'message.send' && command.payload.messageId !== undefined
            ? command.payload.messageId
            : effectId('message', ...seed),
        deliveryId: effectId('delivery', ...seed),
      },
      createdAt: expected?.receipt.createdAt ?? group?.message.timestamp ?? crossTeam?.timestamp ?? new Date().toISOString(),
      phase: 'prepared',
      authorityRevision: grant.revision ?? 1,
      ...(command.operation !== 'message.send'
        ? {
            taskPlanVersion: 1 as const,
            taskPreimage: options.store.productFingerprint(options.binding.teamName),
            taskRecipients: taskRecipients!,
          }
        : {}),
      ...(deliveryBinding
        ? {
            deliveryBinding: structuredClone(deliveryBinding),
            authorityRevision: grant.revision ?? 1,
          }
        : {}),
    };
    validateHostCostCommand(receipt);
    validateWorkSyncNudge(receipt);

  }
  return captured(receipt, previous, grant);
}

function commitCapturedCommand(options: TeamCommandExecution, captured: CommandCapture,
  preparedTask?: ReturnType<TaskRecovery['capture']>): CommandReceipt {
  const { receipt, grant } = captured, command = receipt.command;
  const location = teamCommandPath(command.commandId);
  if (receipt.phase === 'completed' || receipt.phase === 'rejected') return receipt;
  if (!captured.previous) {
    if (command.operation === 'message.send') preflightTeamMessage(receipt, grant.memberName, options.inputPreflight);
    options.store.write(location, receipt);
  }
  options.goals?.acceptReceipt(receipt);
  receipt.phase = 'applying';
  options.store.write(location, receipt);
  const before = options.store.productFingerprint(options.binding.teamName);
  try {
    if (command.operation === 'message.send')
      receipt.result = commitTeamMessage(
        receipt,
        grant.memberName,
        options.state().members,
        options.store,
        options.policy,
        options.inputPreflight,
        options.policy.attachments
      );
    else {
      const plan = options.taskRecovery.commit(
        receipt,
        grant.memberName,
        options.state().members,
        (board) =>
          applyTeamTask(
            receipt,
            grant.memberName,
            board,
            options.binding.teamName,
            options.policy.attachments
          ),
        preparedTask
      );
      receipt.result = plan.result;
      receipt.taskHash = plan.taskHash;
    }
    receipt.phase = 'completed';
    options.store.write(location, receipt);
    return receipt;
  } catch (error) {
    if (
      command.operation !== 'message.send' &&
      error instanceof TaskPolicyRejected &&
      options.store.productFingerprint(options.binding.teamName) === before &&
      !receipt.result
    ) {
      receipt.phase = 'rejected';
      receipt.result = {
        rejected: true,
        reason: 'policy',
        ...(error.detail ? { message: error.detail } : {}),
      };
      options.store.write(location, receipt);
      return receipt;
    }
    if (
      command.operation === 'message.send' &&
      error instanceof TeamMessageDeduplicated &&
      options.store.productFingerprint(options.binding.teamName) === before &&
      !receipt.result
    ) {
      // A held receipt would block every later runtime registration of this Team.
      receipt.phase = 'rejected';
      receipt.result = {
        rejected: true,
        reason: 'duplicate',
        duplicateOfMessageId: error.duplicateOfMessageId,
        ...(error.notice
          ? { message: error.notice.slice(0, MAX_TASK_REJECTION_MESSAGE_LENGTH) }
          : {}),
      };
      options.store.write(location, receipt);
      return receipt;
    }
    // Exception may follow partial filesystem effects; never label it not-applied.
    receipt.phase = 'held';
    options.store.write(location, receipt);
    throw new TeamOwnerError('hold');
  } finally {
    options.invalidate();
  }
}

/** One synchronous Team-fenced command transition, including private physical group delivery. */
export function executeTeamCommand(
  options: TeamCommandExecution,
  principalId: string,
  rawCommand: TeamCommand,
  crossTeam?: CapturedCrossTeamIntent,
  group?: CapturedGroupIntent,
  prepareHostCost?: PrepareHostCost,
  prepareWorkSyncNudge?: PrepareWorkSyncNudge,
  goalPreparation?: GoalCommandPreparation,
  nativeInputSource?: GoalInputSource,
  assertNativeTeamInput?: () => void,
  recoveryInputSource?: GoalInputSource
): CommandReceipt {
  validateTeamCommand(rawCommand);
  const command = structuredClone(rawCommand);
  assertNoPreparingConflict(options.preparation?.state, command);
  return options.store.fenced(() => {
    assertNativeTeamInput?.();
    return commitCapturedCommand(options,
      captureTeamCommand(options, principalId, command, crossTeam, group, prepareHostCost, prepareWorkSyncNudge,
        undefined, goalPreparation, nativeInputSource, recoveryInputSource));
  });
}

export interface PreparedTeamCommandContext {
  assertCurrent?(): void;
  prepareHostCost?: PrepareHostCost;
  prepareWorkSyncNudge?: PrepareWorkSyncNudge;
}
interface CommandFlight {
  signature: string;
  capture?: CommandCapture;
  completion: ReturnType<typeof Promise.withResolvers<CommandReceipt>>;
  settled: Promise<void>;
  task?: ReturnType<TaskRecovery['capture']>;
  lost: boolean;
  done: boolean;
  cleanupDebt: boolean;
  attemptedCommit: boolean;
}
export interface PreparedTeamCommands {
  sealed: boolean;
  flights: Map<string, CommandFlight>;
}
export function createPreparedTeamCommands(): PreparedTeamCommands {
  return { sealed: false, flights: new Map() };
}

function assertNoPreparingConflict(state: PreparedTeamCommands | undefined, command: TeamCommand): void {
  if (!state) return;
  if (state.sealed) throw new TeamOwnerError('hold');
  for (const entry of state.flights.values()) {
    if (entry.done) continue;
    if (entry.capture!.receipt.commandId === command.commandId ||
        command.operation !== 'message.send' && entry.capture!.receipt.command.operation !== 'message.send')
      throw new TeamOwnerError('hold');
  }
}

function assertRequest(context: PreparedTeamCommandContext): void {
  const result: unknown = context.assertCurrent?.();
  if (result !== undefined) {
    void Promise.resolve(result).catch(() => {});
    throw new TeamOwnerError('hold');
  }
}

function immutableReceipt(receipt: CommandReceipt): unknown {
  const { phase: _phase, result: _result, taskHash: _taskHash, ...original } = receipt;
  return original;
}

/** Actual owner/receipt observations precede any selected callback; no dry-run execute. */
export function executePreparedTeamCommand(options: TeamCommandExecution, principalId: string,
  rawCommand: TeamCommand, rawContext: PreparedTeamCommandContext = {},
  rawGoalPreparation?: GoalCommandPreparation,
  assertOriginalGoalInput?: () => void,
  rawNativeInputSource?: GoalInputSource,
  assertOriginalNativeInput?: () => void): Promise<CommandReceipt> {
  const preparation = options.preparation;
  if (!preparation || preparation.state.sealed) return Promise.reject(new TeamOwnerError('hold'));
  validateTeamCommand(rawCommand);
  const command = structuredClone(rawCommand), context = { ...rawContext }, state = preparation.state;
  const goalPreparation = rawGoalPreparation && structuredClone(rawGoalPreparation);
  const nativeInputSource = rawNativeInputSource && structuredClone(rawNativeInputSource);
  assertOriginalGoalInput?.();
  assertOriginalNativeInput?.();
  assertRequest(context);
  const signature = digest({ principalId, command, hostCost: !!context.prepareHostCost,
    workSyncNudge: !!context.prepareWorkSyncNudge, goalPreparation, nativeInputSource });
  const prior = state.flights.get(command.commandId);
  if (prior) {
    if (prior.signature !== signature) return Promise.reject(new TeamOwnerError('conflict'));
    options.store.fenced(() => {
      options.authorize(principalId, 'read');
      options.authorize(principalId, command.operation === 'message.send' ? 'message.write' : 'task.write');
      assertRequest(context);
    });
    return prior.completion.promise.then(receipt => { assertRequest(context); return structuredClone(receipt); });
  }
  assertNoPreparingConflict(state, command);
  const capture = options.store.fenced(() => captureTeamCommand(options, principalId, command,
    undefined, undefined, context.prepareHostCost, context.prepareWorkSyncNudge, undefined, goalPreparation, nativeInputSource));
  if (['completed', 'rejected'].includes(capture.receipt.phase)) return Promise.resolve(capture.receipt);
  const settlement = Promise.withResolvers<void>();
  const flight: CommandFlight = { signature, capture, completion: Promise.withResolvers<CommandReceipt>(),
    settled: settlement.promise, lost: false, done: false, cleanupDebt: false, attemptedCommit: false };
  state.flights.set(command.commandId, flight);
  const dependencies: Promise<boolean>[] = [];
  let winner: CommandReceipt | undefined;
  const check = () => {
    if (state.sealed || flight.lost || flight.done || state.flights.get(command.commandId) !== flight)
      throw new TeamOwnerError('hold');
    try {
      assertRequest(context);
      const next = captureTeamCommand(options, principalId, command, undefined, undefined,
        undefined, undefined, capture, goalPreparation, nativeInputSource);
      if (digest(next.grant) !== digest(capture.grant) || digest(next.selection) !== digest(capture.selection) ||
          digest(next.attachments) !== digest(capture.attachments)) throw new TeamOwnerError('hold');
      if (digest(next.previous) !== digest(capture.previous)) {
        if (['completed', 'rejected'].includes(next.receipt.phase) &&
            digest(immutableReceipt(next.receipt)) === digest(immutableReceipt(capture.receipt))) {
          winner = structuredClone(next.receipt);
          return;
        }
        throw new TeamOwnerError('hold');
      }
      if (digest(next.receipt) !== digest(capture.receipt)) throw new TeamOwnerError('hold');
      flight.task?.assertCurrent();
    } catch (error) { flight.lost = true; throw error; }
  };
  const assertOriginal = () => {
    try { options.store.fenced(check); }
    catch (error) { flight.lost = true; throw error; }
  };
  const fail = (error: unknown) => {
    flight.lost = true;
    if (error instanceof TaskPreparationCleanupUnconfirmed) flight.cleanupDebt = true;
    flight.completion.reject(error instanceof TeamOwnerError ? error : new TeamOwnerError('hold'));
  };
  // Register first; a reentrant seal from the preparation callback must retain this entry.
  void (async () => {
    try {
      const inputs = options.store.fenced(() => {
        check();
        if (winner) return [];
        if (command.operation !== 'message.send') {
          flight.task = options.taskRecovery.capture(capture.receipt, capture.grant.memberName,
            board => applyTeamTask(capture.receipt, capture.grant.memberName, board,
              options.binding.teamName, options.policy.attachments));
          return flight.task.inputs;
        }
        const captured: Parameters<TeamInputPreparation>[0][] = [];
        preflightTeamMessage(capture.receipt, capture.grant.memberName,
          input => { captured.push(structuredClone(input)); return true; });
        return captured;
      });
      const unique = new Map(inputs.map(input => [digest(input.binding), input]));
      const results: ReturnType<TeamInputPreparation>['result'][] = [];
      for (const input of unique.values()) {
        assertOriginal();
        if (winner) break;
        const owned = preparation.input(structuredClone(input), assertOriginal);
        const actual = Promise.resolve(owned.settlement).then(value => value?.confirmed === true, () => false);
        dependencies.push(actual);
        void actual.then(confirmed => {
          if (!confirmed) { flight.cleanupDebt = true; fail(new TeamOwnerError('hold')); }
        });
        const result = Promise.resolve(owned.result);
        void result.catch(() => {});
        results.push(result);
      }
      const proofs = await Promise.all(results);
      if ((await Promise.all(dependencies)).some(confirmed => !confirmed)) throw new TeamOwnerError('hold');
      assertOriginalGoalInput?.();
      assertOriginalNativeInput?.();
      const receipt = options.store.fenced(() => {
        check();
        for (const proof of proofs) {
          const result: unknown = proof.assertCurrent();
          if (result !== undefined) { void Promise.resolve(result).catch(() => {}); throw new TeamOwnerError('hold'); }
        }
        check();
        if (winner) return winner;
        flight.attemptedCommit = true;
        return commitCapturedCommand(options, capture, flight.task);
      });
      flight.completion.resolve(structuredClone(receipt));
    } catch (error) { fail(error); }
    finally {
      if ((await Promise.all(dependencies)).some(confirmed => !confirmed)) flight.cleanupDebt = true;
      try { flight.task?.dispose(); } catch { flight.cleanupDebt = true; }
      flight.done = true;
      let retainedOriginal = false;
      if (flight.attemptedCommit && !flight.cleanupDebt) try {
        retainedOriginal = options.store.fenced(() =>
          digest(readProductCommand(options.store, command.commandId) ?? null) === digest(capture.receipt));
      } catch { /* An uncertain original cannot become a fresh preparation. */ }
      if ((!flight.lost || retainedOriginal) && !flight.cleanupDebt && state.flights.get(command.commandId) === flight)
        state.flights.delete(command.commandId);
      // A cleanly settled refusal retains only its negative identity, not private Task payloads.
      if (!flight.cleanupDebt) {
        delete flight.task;
        delete flight.capture;
      }
      settlement.resolve();
    }
  })();
  return flight.completion.promise.then(receipt => structuredClone(receipt));
}

export function sealPreparedTeamCommands(state: PreparedTeamCommands): void {
  state.sealed = true;
  for (const entry of state.flights.values()) if (!entry.done) {
    entry.lost = true;
    entry.completion.reject(new TeamOwnerError('hold'));
  }
}

export async function settlePreparedTeamCommands(state: PreparedTeamCommands): Promise<void> {
  for (;;) {
    const pending = [...state.flights.values()].filter(entry => !entry.done);
    if (!pending.length) break;
    await Promise.all(pending.map(entry => entry.settled));
  }
  if ([...state.flights.values()].some(entry => entry.cleanupDebt)) throw new TeamOwnerError('hold');
}

/** Complete only already prepared Host output; the saved snapshot is never recaptured. */
export function resumeHostCostCommands(store: TeamStore, finish: (receipt: CommandReceipt) => void): void {
  const pending = store.fenced(() => listProductCommandReceipts(store).filter(receipt =>
    receipt.hostCommand?.kind === 'cost' && !['completed', 'rejected'].includes(receipt.phase)));
  for (const receipt of pending) {
    try { finish(receipt); } catch { /* Original authority or generation remains held. */ }
  }
}
