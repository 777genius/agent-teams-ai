const crypto = require('crypto');
const { archiveQuestionSet } = require('./taskClarificationQuestions.js');

function updateClarificationFlag(task, value, expected) {
  const wasAwaitingUser = task.needsClarification === 'user';
  const active = task.clarificationQuestionSet;
  if (value !== 'user' && expected && task.needsClarification &&
      (!wasAwaitingUser || expected.requestId !== task.clarificationRequestId)) {
    throw new Error('Clarification request changed; reload the task before clearing');
  }
  if (value !== 'user' && wasAwaitingUser && active &&
      active.requestId === task.clarificationRequestId && !active.resolvedAt) {
    if (active.questions.some((question) => question.blocksProgress !== undefined) &&
        (expected?.requestId !== active.requestId || expected?.revision !== active.revision)) {
      throw new Error('Clarification request changed; reload the task before clearing');
    }
    archiveQuestionSet(task, new Date().toISOString(), true);
    delete task.clarificationQuestionSet;
  }
  if (value === null || value === 'clear') delete task.needsClarification;
  else if (value === 'lead' || value === 'user') task.needsClarification = value;
  else throw new Error(`Invalid clarification value: ${String(value)}`);
  if (value === 'user' && !wasAwaitingUser) {
    task.clarificationRequestedAt = new Date().toISOString();
    task.clarificationRequestId = crypto.randomUUID();
  }
  if (value !== 'user') {
    delete task.clarificationRequestedAt;
    delete task.clarificationRequestId;
  }
  return task;
}

module.exports = { updateClarificationFlag };
