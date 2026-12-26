const { randomUUID } = require('crypto');

const MAX_QUESTIONS = 12;

function boundedText(value, limit, field, optional = false) {
  if (value === undefined && optional) return undefined;
  if (typeof value !== 'string' || value.length > limit || (!optional && !value.trim())) {
    throw new Error(`Invalid ${field}`);
  }
  return value.trim();
}

function openQuestionSet(task, input, now) {
  if (
    !Array.isArray(input.questions) ||
    !input.questions.length ||
    input.questions.length > MAX_QUESTIONS
  ) {
    throw new Error('Provide between one and twelve clarification questions');
  }
  const questions = input.questions.map((question) => {
    if (!question || (question.required !== undefined && typeof question.required !== 'boolean')) {
      throw new Error('Invalid clarification question');
    }
    return {
      prompt: boundedText(question.prompt, 400, 'question'),
      required: question.required !== false,
    };
  });
  if (!questions.some((question) => question.required)) {
    throw new Error('At least one clarification question must be required');
  }
  const requestedBy = boundedText(input.requestedBy, 128, 'requester');
  const purpose = boundedText(input.purpose, 400, 'purpose', true);
  const prior = task.clarificationQuestionSet;
  const activeRequestId =
    task.needsClarification === 'user' ? task.clarificationRequestId : undefined;
  if (
    input.replaceRequestId !== undefined &&
    input.replaceRequestId !== (activeRequestId ?? prior?.requestId)
  ) {
    throw new Error('Clarification request changed; reload the task before opening a new round');
  }
  if (prior && input.replaceRequestId === undefined) {
    const sameQuestions =
      prior.questions.length === questions.length &&
      questions.every(
        ({ prompt, required }, index) =>
          prior.questions[index].prompt === prompt && prior.questions[index].required === required
      );
    if (sameQuestions && prior.requestedBy === requestedBy && prior.purpose === purpose)
      return task;
    if (task.clarificationRequestId === prior.requestId && task.needsClarification === 'user') {
      throw new Error(
        'A question set is already open; explicitly replace its request ID to start a new round'
      );
    }
  }
  const requestId = randomUUID();
  task.needsClarification = 'user';
  task.clarificationRequestedAt = now;
  task.clarificationRequestId = requestId;
  task.clarificationQuestionSet = {
    requestId,
    revision: 0,
    requestedBy,
    purpose,
    questions: questions.map((question, index) => ({ id: String(index + 1), ...question })),
  };
  return task;
}

function applyQuestionAnswers(task, input, now) {
  const set = task.clarificationQuestionSet;
  if (!set || set.requestId !== input.requestId) {
    throw new Error('Clarification request changed; reload the task before replying');
  }
  if (
    !Number.isSafeInteger(input.revision) ||
    input.revision < 0 ||
    !Array.isArray(input.answers) ||
    !input.answers.length ||
    input.answers.length > MAX_QUESTIONS
  ) {
    throw new Error('Invalid clarification answers');
  }
  const edits = new Map();
  for (const edit of input.answers) {
    if (
      !edit ||
      typeof edit.questionId !== 'string' ||
      edits.has(edit.questionId) ||
      !set.questions.some((question) => question.id === edit.questionId)
    ) {
      throw new Error('Unknown or duplicate clarification question');
    }
    const text = boundedText(edit.text, 2000, 'answer', true);
    if (text === undefined) throw new Error('Missing answer text');
    edits.set(edit.questionId, text);
  }
  const unchanged = set.questions.every(
    ({ id, answer }) => !edits.has(id) || edits.get(id) === (answer ?? '')
  );
  if (set.resolvedAt && unchanged) return task;
  if (
    set.resolvedAt ||
    task.needsClarification !== 'user' ||
    task.clarificationRequestId !== set.requestId ||
    (input.revision !== set.revision && !unchanged)
  ) {
    throw new Error('Clarification request changed; reload the task before replying');
  }
  if (unchanged) return task;

  const questions = set.questions.map((question) =>
    edits.has(question.id) ? { ...question, answer: edits.get(question.id) || undefined } : question
  );
  const complete = questions.every(({ required, answer }) => !required || Boolean(answer));
  task.clarificationQuestionSet = {
    ...set,
    revision: set.revision + 1,
    questions,
    ...(complete ? { resolvedAt: now } : {}),
  };
  if (complete) {
    const text = questions
      .filter(({ answer }) => answer)
      .map(({ prompt, answer }) => `${prompt}\n${answer}`)
      .join('\n\n');
    task.comments = [
      ...(Array.isArray(task.comments) ? task.comments : []),
      {
        id: 'clarification-questions-answer-' + set.requestId,
        author: 'user',
        text,
        createdAt: now,
        type: 'regular',
      },
    ];
    delete task.needsClarification;
    delete task.clarificationRequestedAt;
    delete task.clarificationRequestId;
  }
  return task;
}

module.exports = { openQuestionSet, applyQuestionAnswers };
