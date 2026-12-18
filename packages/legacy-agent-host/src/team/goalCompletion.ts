import {
  listProductCommandReceipts,
  listTeamCommandEntries,
  readProductCommand,
} from './commandEntries.js';
import type { CommandReceipt } from './contracts.js';
import type { GoalContinuation } from './goalContracts.js';
import type { WorkSyncCommandReceipt } from '../work-sync/commandContracts.js';
import type { OwnerState } from './ownerState.js';
import type { TeamGoals } from './TeamGoals.js';
import { TeamOwnerError } from './contracts.js';
import { GoalProposalHold } from './goalProposalHold.js';
import { digest, effectId } from './identity.js';
import type { TeamTask } from './ports.js';
import type { GoalInputSource, GoalProposalRequest, GoalRecord } from './goalContracts.js';
import type { RuntimeInput } from '../runtime/contracts.js';
import {
  getTeamTaskWorkflowColumn,
  isTeamTaskDeleted,
  isTeamTaskNeedsFixActionable,
} from '../task-workflow/taskState.js';

/** Exclude display/read clocks; retain the canonical work, review and artifact identity. */
export function goalTaskFingerprint(tasks: readonly TeamTask[]): string {
  return digest(
    tasks
      .map((task) => ({
        id: task.id,
        status: task.status,
        subject: task.subject,
        description: task.description,
        owner: task.owner,
        blockedBy: task.blockedBy,
        deletedAt: task.deletedAt,
        reviewState: task.reviewState,
        reviewRequestId: task.reviewRequestId,
        reviewer: task.reviewer,
        kanbanColumn: task.kanbanColumn,
        needsClarification: task.needsClarification,
        clarificationRequestId: task.clarificationRequestId,
        attachments: task.attachments,
        comments: task.comments,
        historyEvents: task.historyEvents,
        goalReviewFlow: task.goalReviewFlow,
        humanApprovalPending: task.humanApprovalPending,
      }))
      .sort((a, b) => a.id.localeCompare(b.id))
  );
}

/** A published result or an explicit user Close is the only way a goal frees the team for a new one. */
export function goalAllowsSuccessor(goal: GoalRecord | undefined): boolean {
  return (
    !goal || goal.closed === true || (goal.disposition === 'accepted' && goal.published === true)
  );
}

function incomplete(tasks: readonly TeamTask[]): boolean {
  return tasks.some(
    (task) =>
      isTeamTaskDeleted(task) ||
      task.status !== 'completed' ||
      getTeamTaskWorkflowColumn(task) === 'review' ||
      isTeamTaskNeedsFixActionable(task) ||
      Boolean(task.needsClarification) ||
      task.humanApprovalPending === true
  );
}

export function proposeGoal(
  goal: GoalRecord,
  tasks: readonly TeamTask[],
  principalId: string,
  source: GoalInputSource,
  request: GoalProposalRequest,
  authorityRevision: number,
  evidenceFingerprint: string
): GoalRecord {
  if (
    !request ||
    Object.keys(request).some((key) => !['commandId', 'result', 'evidence'].includes(key)) ||
    typeof request.commandId !== 'string' ||
    !request.commandId.trim() ||
    request.commandId.length > 256 ||
    typeof request.result !== 'string' ||
    !request.result.trim() ||
    request.result.includes('\0') ||
    request.result.length > 48000 ||
    (request.evidence !== undefined &&
      (typeof request.evidence !== 'string' || request.evidence.length > 8192))
  )
    throw new TeamOwnerError('invalid');
  if (!/^[a-f0-9]{64}$/.test(evidenceFingerprint))
    throw new GoalProposalHold('evidence-unavailable');
  const proposal = {
    ...request,
    source: structuredClone(source),
    principalId,
    revision: goal.revision,
    authorityRevision,
    evidenceFingerprint,
    taskFingerprint: goalTaskFingerprint(tasks),
    resultMessageId: effectId('goal-result', goal.goalId, request.commandId),
  };
  if (goal.proposal?.commandId === request.commandId) {
    if (digest(goal.proposal) !== digest(proposal)) throw new TeamOwnerError('conflict');
    return goal;
  }
  if (goal.disposition !== 'active') throw new GoalProposalHold('goal-not-active');
  if (incomplete(tasks)) throw new GoalProposalHold('tasks-incomplete');
  const next = structuredClone(goal);
  next.disposition = 'finalizing';
  next.proposal = proposal;
  delete next.reason;
  return next;
}

export function reconcileGoalCandidate(
  goal: GoalRecord,
  tasks: readonly TeamTask[],
  inputs: readonly RuntimeInput[],
  pendingWait: boolean,
  waitFailure?: string,
  evidenceFingerprint?: string
): GoalRecord {
  if (goal.disposition !== 'finalizing' || !goal.proposal) return goal;
  const next = structuredClone(goal),
    proposal = goal.proposal;
  const proposing = inputs.find(
    (input) =>
      input.intent.inputId === proposal.source.inputId &&
      input.operationRef === proposal.source.operationRef &&
      input.fingerprint === proposal.source.inputFingerprint
  );
  if (
    waitFailure ||
    proposal.revision !== goal.revision ||
    incomplete(tasks) ||
    goalTaskFingerprint(tasks) !== proposal.taskFingerprint ||
    (evidenceFingerprint !== undefined && evidenceFingerprint !== proposal.evidenceFingerprint) ||
    (proposing && ['not-sent', 'cancelled', 'rejected'].includes(proposing.phase)) ||
    (proposing?.phase === 'terminal' && proposing.terminal !== 'succeeded')
  ) {
    next.disposition = 'active';
    delete next.proposal;
    next.reason = waitFailure ?? 'verification-changed';
    return next;
  }
  if (
    !proposing ||
    proposing.phase !== 'terminal' ||
    proposing.terminal !== 'succeeded' ||
    pendingWait ||
    evidenceFingerprint === undefined ||
    inputs.some((input) => ['admitted', 'claimed', 'consumed', 'unknown'].includes(input.phase))
  ) {
    next.reason = pendingWait ? 'verification-waiting' : 'waiting-for-input-settlement';
    return next;
  }
  next.disposition = 'accepted';
  delete next.reason;
  return next;
}

/** Stateless read adapters retain the exact owner options and live state accessor. */
export function createGoalReadAccess(
  options: ConstructorParameters<typeof TeamGoals>[0],
  readState: () => OwnerState
) {
  function receipts(goal: GoalRecord): CommandReceipt[] {
    return listProductCommandReceipts(options.store).filter(
      (row) =>
        row.goal?.goalId === goal.goalId &&
        row.goal.revision === goal.revision &&
        row.phase !== 'rejected'
    );
  }

  function taskIds(goal: GoalRecord): Set<string> {
    return new Set(
      receipts(goal)
        .filter((row) => row.command.operation === 'task.create')
        .map((row) => row.effects.taskId)
    );
  }

  function scopedTasks(): TeamTask[] {
    return options.store.fenced(() => {
      const goal = readState().autonomousGoal;
      if (!goal) return [];
      const board = options.policy.taskBoard();
      const kanban = board.getKanbanState({ strict: true }) as {
        reviewFlow?: string;
        tasks?: Record<string, { column?: string }>;
      };
      const flow = kanban.reviewFlow ?? 'agent_approval';
      if (!['agent_approval', 'human_approval', 'lead_then_human'].includes(flow))
        throw new TeamOwnerError('hold');
      const tasks = new Map(
        [...board.listTasks(), ...board.listDeletedTasks()].map((task) => [task.id, task])
      );
      return [...taskIds(goal)].sort().map((id) => {
        const task = structuredClone(tasks.get(id) ?? { id, status: 'missing' });
        const column = kanban.tasks?.[id]?.column;
        if (column) task.kanbanColumn = column;
        task.goalReviewFlow = flow;
        task.humanApprovalPending =
          flow !== 'agent_approval' &&
          !(task.reviewState === 'approved' && task.kanbanColumn === 'approved');
        return task;
      });
    });
  }

  function continuations(): (GoalContinuation & { inputId: string; createdAt: string })[] {
    return options.store.fenced(() => {
      const goal = readState().autonomousGoal;
      return goal
        ? receipts(goal).flatMap((row) =>
            row.goal?.continuation
              ? [
                  {
                    ...structuredClone(row.goal.continuation),
                    inputId: row.effects.deliveryId,
                    createdAt: row.createdAt,
                  },
                ]
              : []
          )
        : [];
    });
  }

  function progressEvidence(taskId?: string): string[] {
    return options.store.fenced(() => {
      const goal = readState().autonomousGoal;
      if (!goal) return [];
      const ids = taskIds(goal),
        refs: string[] = [];
      for (const receipt of receipts(goal)) {
        if (
          receipt.phase !== 'completed' ||
          !('taskId' in receipt.command.payload) ||
          !ids.has(receipt.command.payload.taskId) ||
          (taskId && receipt.command.payload.taskId !== taskId)
        )
          continue;
        if (receipt.command.operation === 'task.attachment.add')
          refs.push(digest(receipt.command.payload.attachment));
        if (receipt.command.operation === 'task.comment')
          for (const attachment of receipt.command.payload.attachments ?? [])
            refs.push(digest(attachment));
      }
      for (const task of scopedTasks()) {
        if ((taskId && task.id !== taskId) || !Array.isArray(task.historyEvents)) continue;
        for (const event of task.historyEvents) {
          if (
            event &&
            typeof event === 'object' &&
            !Array.isArray(event) &&
            ['review_completed', 'review_approved', 'human_approved', 'changes_requested'].includes(
              String(event.type)
            )
          )
            refs.push(digest({ taskId: task.id, event }));
        }
      }
      return [...new Set(refs)].sort();
    });
  }

  function workSyncReports(): WorkSyncCommandReceipt[] {
    return options.store.fenced(() => {
      const goal = readState().autonomousGoal;
      if (!goal) return [];
      return listTeamCommandEntries(options.store)
        .filter(
          (row): row is WorkSyncCommandReceipt =>
            'family' in row &&
            row.family === 'work-sync' &&
            row.operation === 'report' &&
            row.phase === 'completed' &&
            row.nativeInput.team.mode === 'goal' &&
            row.nativeInput.team.goal.goalId === goal.goalId &&
            row.nativeInput.team.goal.revision === goal.revision
        )
        .map((row) => structuredClone(row));
    });
  }

  function canStart(): boolean {
    try {
      return options.store.fenced(() => {
        const goal = readState().autonomousGoal;
        return (
          goalAllowsSuccessor(goal) &&
          !listProductCommandReceipts(options.store).some(
            (receipt) =>
              receipt.goal?.kind === 'intake' && !['completed', 'rejected'].includes(receipt.phase)
          )
        );
      });
    } catch {
      return false;
    } // Unreadable original receipts close new goal admission, not ordinary reads.
  }

  /** Exact saved originals for the owning Host's asynchronous startup continuation. */
  function pendingCommands(): CommandReceipt[] {
    return options.store.fenced(() =>
      listProductCommandReceipts(options.store)
        .filter(
          (receipt) =>
            receipt.goal &&
            receipt.command.operation === 'message.send' &&
            !['completed', 'rejected'].includes(receipt.phase)
        )
        .map((receipt) => structuredClone(receipt))
    );
  }

  function objective(): string {
    return options.store.fenced(() => {
      const goal = readState().autonomousGoal;
      if (!goal) return '';
      const receipt = readProductCommand(options.store, goal.rootCommandId);
      if (receipt?.command.operation !== 'message.send' || receipt.goal?.goalId !== goal.goalId)
        throw new TeamOwnerError('hold');
      return receipt.command.payload.text;
    });
  }
  return {
    canStart,
    pendingCommands,
    objective,
    taskIds,
    scopedTasks,
    continuations,
    progressEvidence,
    workSyncReports,
  };
}
