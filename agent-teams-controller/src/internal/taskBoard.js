const kanban = require('./kanban.js');
const review = require('./review.js');
const tasks = require('./tasks.js');
const taskOwnershipGuards = require('./taskOwnershipGuards.js');
const taskStore = require('./taskStore.js');
const { withTeamBoardLock } = require('./boardLock.js');
const {
  openQuestionSet,
  applyQuestionAnswers,
  applyAgentQuestionAction,
} = require('./taskClarificationQuestions.js');

// Application boundary for task-board lifecycle writes.
// Keep this thin so existing task, review, and kanban behavior remains stable.

function createTask(context, flags) {
  return tasks.createTask(context, flags);
}

function reconcileTaskCreation(context, flags) {
  return tasks.reconcileTaskCreation(context, flags);
}

function getTask(context, taskId) {
  return tasks.getTask(context, taskId);
}

function getTaskComment(context, taskId, commentId) {
  return tasks.getTaskComment(context, taskId, commentId);
}

function listTasks(context) {
  return tasks.listTasks(context);
}

function listTaskInventory(context, filters) {
  return tasks.listTaskInventory(context, filters);
}

function listDeletedTasks(context) {
  return tasks.listDeletedTasks(context);
}

function resolveTaskId(context, taskRef) {
  return tasks.resolveTaskId(context, taskRef);
}

function resolveTaskActor(context, actor) {
  return taskOwnershipGuards.resolveTaskActor(context, actor);
}

function setTaskStatus(context, taskId, status, actor) {
  return tasks.setTaskStatus(context, taskId, status, actor);
}

function startTask(context, taskId, actor) {
  return tasks.startTask(context, taskId, actor);
}

function completeTask(context, taskId, actor) {
  return tasks.completeTask(context, taskId, actor);
}

function softDeleteTask(context, taskId, actor) {
  return tasks.softDeleteTask(context, taskId, actor);
}

function restoreTask(context, taskId, actor) {
  return tasks.restoreTask(context, taskId, actor);
}

function setTaskOwner(context, taskId, owner, actor) {
  return tasks.setTaskOwner(context, taskId, owner, actor);
}

function updateTaskFields(context, taskId, fields) {
  return tasks.updateTaskFields(context, taskId, fields);
}

function addTaskComment(context, taskId, flags) {
  return tasks.addTaskComment(context, taskId, flags);
}

function attachTaskFile(context, taskId, flags) {
  return tasks.attachTaskFile(context, taskId, flags);
}

function attachCommentFile(context, taskId, commentId, flags) {
  return tasks.attachCommentFile(context, taskId, commentId, flags);
}

function addTaskAttachmentMeta(context, taskId, meta) {
  return tasks.addTaskAttachmentMeta(context, taskId, meta);
}

function removeTaskAttachment(context, taskId, attachmentId) {
  return tasks.removeTaskAttachment(context, taskId, attachmentId);
}

function setNeedsClarification(context, taskId, value, questionSet, expected) {
  if (questionSet !== undefined) {
    if (value !== 'user')
      throw new Error('Question sets are only available for user clarification');
    return withTeamBoardLock(context.paths, () => {
      const current = taskOwnershipGuards.readMutableTask(
        context,
        taskId,
        'requesting clarification'
      );
      const { memberName, leadName } = resolveTaskActor(context, questionSet?.from);
      if (!memberName || !leadName || !taskOwnershipGuards.isSameMember(memberName, leadName)) {
        throw new Error('Only the configured team lead may open a user question set');
      }
      const next = openQuestionSet(
        { ...current },
        { ...questionSet, requestedBy: memberName },
        new Date().toISOString()
      );
      return next.clarificationQuestionSet === current.clarificationQuestionSet
        ? current
        : taskStore.updateTask(context.paths, taskId, () => next, { maxBytes: 2 * 1024 * 1024 });
    });
  }
  if (context.allowUserMessageSender === false && value !== 'user' && expected) {
    return withTeamBoardLock(context.paths, () => {
      taskOwnershipGuards.readMutableTask(context, taskId, 'changing clarification');
      const { memberName, leadName } = resolveTaskActor(context, expected.actor);
      if (!memberName || !leadName || !taskOwnershipGuards.isSameMember(memberName, leadName)) {
        throw new Error('Only the configured team lead may clear a structured clarification');
      }
      return taskStore.setNeedsClarification(
        context.paths,
        taskId,
        value == null ? 'clear' : value,
        expected
      );
    });
  }
  return tasks.setNeedsClarification(context, taskId, value, expected);
}

function saveClarificationAnswers(context, taskId, input) {
  if (context.allowUserMessageSender === false)
    throw new Error('Only the user may answer a task clarification');
  return withTeamBoardLock(context.paths, () => {
    const current = taskOwnershipGuards.readMutableTask(context, taskId, 'answering clarification');
    const now = new Date().toISOString();
    const next = applyQuestionAnswers({ ...current }, input, now);
    if (next.clarificationQuestionSet === current.clarificationQuestionSet)
      return current.clarificationQuestionSet;
    return taskStore.updateTask(context.paths, taskId, () => next, { maxBytes: 2 * 1024 * 1024 })
      .clarificationQuestionSet;
  });
}

function updateClarificationQuestion(context, taskId, input) {
  return withTeamBoardLock(context.paths, () => {
    const current = taskOwnershipGuards.readMutableTask(context, taskId, 'updating clarification');
    const { memberName, leadName } = resolveTaskActor(context, input?.actor);
    if (
      !memberName ||
      !leadName ||
      (!taskOwnershipGuards.isSameMember(memberName, leadName) &&
        !taskOwnershipGuards.isSameMember(memberName, current.owner))
    ) {
      throw new Error('Only the lead or task owner may update a clarification question');
    }
    const next = applyAgentQuestionAction(
      { ...current },
      { ...input, actor: memberName },
      new Date().toISOString()
    );
    if (next.clarificationQuestionSet === current.clarificationQuestionSet) return current;
    return taskStore.updateTask(context.paths, taskId, () => next, { maxBytes: 2 * 1024 * 1024 });
  });
}

function disagreeWithClarification(context, taskId, input) {
  if (context.allowUserMessageSender === false)
    throw new Error('Only the user may disagree with a clarification');
  return withTeamBoardLock(context.paths, () => {
    const task = taskOwnershipGuards.readMutableTask(
      context,
      taskId,
      'disagreeing with clarification'
    );
    if (
      !input ||
      typeof input.requestId !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        input.requestId
      ) ||
      typeof input.questionId !== 'string' ||
      !/^(?:[1-9]|1[0-2])$/.test(input.questionId) ||
      typeof input.text !== 'string' ||
      !input.text.trim() ||
      input.text.length > 2000
    ) {
      throw new Error('Invalid clarification disagreement');
    }
    const comments = Array.isArray(task.comments) ? task.comments : [];
    const set =
      task.clarificationQuestionSet?.requestId === input.requestId
        ? task.clarificationQuestionSet
        : comments.find(
            (comment) => comment.clarificationQuestionSet?.requestId === input.requestId
          )?.clarificationQuestionSet;
    const question = set?.questions?.find((entry) => entry.id === input.questionId);
    if (!question?.agentResolution) throw new Error('Agent resolution is unavailable');
    const id = `clarification-disagreement-${input.requestId}-${input.questionId}`;
    const existing = comments.find((comment) => comment.id === id);
    const text = input.text.trim();
    if (existing) {
      if (existing.author === 'user' && existing.text === text) return existing;
      throw new Error('Disagreement was already saved with different text');
    }
    const comment = {
      id,
      author: 'user',
      text,
      createdAt: new Date().toISOString(),
      type: 'regular',
      clarificationDisagreement: { requestId: input.requestId, questionId: input.questionId },
    };
    taskStore.updateTask(
      context.paths,
      taskId,
      (current) => ({ ...current, comments: [...comments, comment] }),
      { maxBytes: 2 * 1024 * 1024 }
    );
    return comment;
  });
}

function linkTask(context, taskId, targetId, linkType) {
  return tasks.linkTask(context, taskId, targetId, linkType);
}

function unlinkTask(context, taskId, targetId, linkType) {
  return tasks.unlinkTask(context, taskId, targetId, linkType);
}

function memberBriefing(context, memberName, options) {
  return tasks.memberBriefing(context, memberName, options);
}

function leadBriefing(context) {
  return tasks.leadBriefing(context);
}

function taskBriefing(context, memberName) {
  return tasks.taskBriefing(context, memberName);
}

/** Effective view (flow, prompt and source after the default/override layering). */
function getKanbanState(context) {
  return kanban.getEffectiveKanbanState(context);
}

function setKanbanColumn(context, taskId, column, options) {
  return kanban.setKanbanColumn(context, taskId, column, options);
}

function clearKanban(context, taskId, options) {
  return kanban.clearKanban(context, taskId, options);
}

function listReviewers(context) {
  return kanban.listReviewers(context);
}

function addReviewer(context, reviewer) {
  return kanban.addReviewer(context, reviewer);
}

function removeReviewer(context, reviewer) {
  return kanban.removeReviewer(context, reviewer);
}

function updateColumnOrder(context, columnId, orderedTaskIds) {
  return kanban.updateColumnOrder(context, columnId, orderedTaskIds);
}

function requestReview(context, taskId, flags) {
  return review.requestReview(context, taskId, flags);
}

function startReview(context, taskId, flags) {
  return review.startReview(context, taskId, flags);
}

function approveReview(context, taskId, flags) {
  return review.approveReview(context, taskId, flags);
}

function completeReview(context, taskId, flags) {
  return review.completeReview(context, taskId, flags);
}

function approveAsHuman(context, taskId) {
  return review.approveAsHuman(context, taskId);
}

function setReviewFlowSettings(context, settings) {
  return kanban.setReviewFlowSettings(context, settings);
}

function requestChanges(context, taskId, flags) {
  return review.requestChanges(context, taskId, flags);
}

function requestChangesAsHuman(context, taskId, flags) {
  return review.requestChangesAsHuman(context, taskId, flags);
}

module.exports = {
  addReviewer,
  addTaskAttachmentMeta,
  addTaskComment,
  approveReview,
  approveAsHuman,
  attachCommentFile,
  attachTaskFile,
  clearKanban,
  completeReview,
  completeTask,
  createTask,
  getKanbanState,
  getTask,
  getTaskComment,
  leadBriefing,
  linkTask,
  listDeletedTasks,
  listReviewers,
  listTaskInventory,
  listTasks,
  memberBriefing,
  removeReviewer,
  removeTaskAttachment,
  reconcileTaskCreation,
  requestChanges,
  requestChangesAsHuman,
  requestReview,
  resolveTaskActor,
  resolveTaskId,
  restoreTask,
  setKanbanColumn,
  setReviewFlowSettings,
  setNeedsClarification,
  saveClarificationAnswers,
  updateClarificationQuestion,
  disagreeWithClarification,
  setTaskOwner,
  setTaskStatus,
  softDeleteTask,
  startReview,
  startTask,
  taskBriefing,
  unlinkTask,
  updateColumnOrder,
  updateTaskFields,
};
