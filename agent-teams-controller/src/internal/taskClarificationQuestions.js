const { randomUUID } = require('crypto');

const MAX_QUESTIONS = 12;

function boundedText(value, limit, field, optional = false) {
  if (value === undefined && optional) return undefined;
  if (typeof value !== 'string' || value.length > limit || (!optional && !value.trim())) {
    throw new Error(`Invalid ${field}`);
  }
  return value.trim();
}

function archiveQuestionSet(task, now, cancelled = false) {
  const prior = task.clarificationQuestionSet;
  if (!prior) return;
  const comments = Array.isArray(task.comments) ? [...task.comments] : [];
  const previousIndex = comments.findIndex(
    (comment) =>
      comment.id === `clarification-questions-answer-${prior.requestId}` ||
      comment.id === `clarification-questions-round-${prior.requestId}`
  );
  if (previousIndex >= 0) {
    const previous = comments[previousIndex];
    if (!previous.clarificationQuestionSet) {
      comments[previousIndex] = { ...previous, clarificationQuestionSet: prior };
    }
  } else {
    comments.push({
      id: `clarification-questions-round-${prior.requestId}`,
      author: prior.requestedBy,
      text: cancelled ? 'Clarification request cancelled' : 'Previous clarification request',
      createdAt: now,
      type: 'regular',
      clarificationQuestionSet: prior,
      clarificationCancelled: cancelled,
    });
  }
  task.comments = comments;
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
    const required = question.required !== false;
    if (question.blocksProgress !== undefined && typeof question.blocksProgress !== 'boolean') {
      throw new Error('Invalid clarification progress dependency');
    }
    if (question.blocksProgress === true && !required) {
      throw new Error('A question that blocks progress must be required');
    }
    if (question.requiresHumanDecision !== undefined && typeof question.requiresHumanDecision !== 'boolean') {
      throw new Error('Invalid clarification decision owner');
    }
    let choices;
    if (question.mode !== undefined || question.options !== undefined) {
      if (
        !['single', 'multiple'].includes(question.mode) ||
        !Array.isArray(question.options) ||
        question.options.length < 2 ||
        question.options.length > 8
      )
        throw new Error('Invalid clarification options');
      const ids = new Set();
      const labels = new Set();
      const options = question.options.map((option) => {
        const id = boundedText(option?.id, 128, 'option id');
        const label = boundedText(option?.label, 120, 'option label');
        const description = boundedText(option?.description, 400, 'option description', true);
        if (ids.has(id) || labels.has(label.toLocaleLowerCase()))
          throw new Error('Duplicate clarification option');
        ids.add(id);
        labels.add(label.toLocaleLowerCase());
        return { id, label, ...(description ? { description } : {}) };
      });
      choices = { mode: question.mode, options };
    }
    return {
      ...(choices || {}),
      prompt: boundedText(question.prompt, 400, 'question'),
      required,
      blocksProgress: question.blocksProgress === true,
      requiresHumanDecision: question.requiresHumanDecision !== false,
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
  if (
    prior &&
    input.replaceRequestId !== undefined &&
    task.needsClarification === 'user' &&
    prior.requestId === task.clarificationRequestId &&
    !prior.resolvedAt &&
    prior.questions.some((question) => question.blocksProgress !== undefined) &&
    (!Number.isSafeInteger(input.expectedRevision) || input.expectedRevision !== prior.revision)
  ) {
    throw new Error('Clarification request changed; reload the task before replacing');
  }
  if (prior && input.replaceRequestId === undefined) {
    const sameQuestions =
      prior.questions.length === questions.length &&
      questions.every(
        ({ prompt, required, blocksProgress }, index) =>
          prior.questions[index].prompt === prompt &&
          prior.questions[index].required === required &&
          (prior.questions[index].blocksProgress === blocksProgress ||
            (prior.questions[index].blocksProgress === undefined &&
              input.questions[index].blocksProgress === undefined)) &&
          (prior.questions[index].requiresHumanDecision ?? true) === questions[index].requiresHumanDecision &&
          prior.questions[index].mode === questions[index].mode &&
          JSON.stringify(prior.questions[index].options) ===
            JSON.stringify(questions[index].options)
      );
    if (sameQuestions && prior.requestedBy === requestedBy && prior.purpose === purpose)
      return task;
    if (task.clarificationRequestId === prior.requestId && task.needsClarification === 'user') {
      throw new Error(
        'A question set is already open; explicitly replace its request ID to start a new round'
      );
    }
  }
  if (prior) archiveQuestionSet(task, now, !prior.resolvedAt);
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

function hasQuestionAnswer(question) {
  return Boolean(
    question.answer ||
    question.agentResolution ||
    question.selection?.optionIds?.length ||
    question.selection?.customText
  );
}

function displayQuestionAnswer(question) {
  if (question.answer) return `User: ${question.answer}`;
  if (question.agentResolution)
    return `Agent ${question.agentResolution.actor}: ${question.agentResolution.text}`;
  const chosen = (question.selection?.optionIds || []).map(
    (id) => question.options.find((option) => option.id === id)?.label || id
  );
  if (question.selection?.customText) chosen.push(question.selection.customText);
  return `User: ${chosen.join(', ')}`;
}

// Legacy user clarifications keep their original waiting semantics.
function isWaitingForUser(task) {
  if (task.needsClarification !== 'user') return false;
  const set = task.clarificationQuestionSet;
  if (
    !set ||
    set.resolvedAt ||
    set.requestId !== task.clarificationRequestId ||
    !Array.isArray(set.questions)
  )
    return true;
  return set.questions.some(
    (question) =>
      !hasQuestionAnswer(question) &&
      (question.blocksProgress === true ||
        (question.blocksProgress === undefined && question.required))
  );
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
    const target = set.questions.find((question) => question.id === edit.questionId);
    if (target.agentResolution) throw new Error('Question was resolved by an agent');
    if (target.mode) {
      if (edit.text !== undefined || !edit.selection || !Array.isArray(edit.selection.optionIds))
        throw new Error('Invalid choice answer');
      const optionIds = edit.selection.optionIds;
      const customText = boundedText(edit.selection.customText, 2000, 'custom answer', true) || '';
      if (
        new Set(optionIds).size !== optionIds.length ||
        optionIds.some(
          (id) => typeof id !== 'string' || !target.options.some((option) => option.id === id)
        ) ||
        (target.mode === 'single' && optionIds.length + (customText ? 1 : 0) > 1)
      )
        throw new Error('Invalid choice answer');
      edits.set(edit.questionId, { optionIds: [...optionIds], customText });
    } else {
      if (edit.selection !== undefined) throw new Error('Invalid text answer');
      const text = boundedText(edit.text, 2000, 'answer', true);
      if (text === undefined) throw new Error('Missing answer text');
      edits.set(edit.questionId, text);
    }
  }
  const unchanged = set.questions.every(
    (question) =>
      !edits.has(question.id) ||
      (question.mode
        ? JSON.stringify(edits.get(question.id)) ===
          JSON.stringify(question.selection ?? { optionIds: [], customText: '' })
        : edits.get(question.id) === (question.answer ?? ''))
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
    !edits.has(question.id)
      ? question
      : question.mode
        ? { ...question, selection: edits.get(question.id) }
        : { ...question, answer: edits.get(question.id) || undefined }
  );
  const complete = questions.every((question) => !question.required || hasQuestionAnswer(question));
  task.clarificationQuestionSet = {
    ...set,
    revision: set.revision + 1,
    questions,
    ...(complete ? { resolvedAt: now } : {}),
  };
  if (complete) {
    const text = questions
      .filter(hasQuestionAnswer)
      .map((question) => `${question.prompt}\n${displayQuestionAnswer(question)}`)
      .join('\n\n');
    task.comments = [
      ...(Array.isArray(task.comments) ? task.comments : []),
      {
        id: 'clarification-questions-answer-' + set.requestId,
        author: 'user',
        text,
        createdAt: now,
        type: 'regular',
        clarificationQuestionSet: task.clarificationQuestionSet,
      },
    ];
    delete task.needsClarification;
    delete task.clarificationRequestedAt;
    delete task.clarificationRequestId;
  }
  return task;
}

function applyAgentQuestionAction(task, input, now) {
  const set = task.clarificationQuestionSet;
  if (!set || set.requestId !== input.requestId) throw new Error('Clarification request changed');
  const question = set.questions.find((entry) => entry.id === input.questionId);
  if (!question) throw new Error('Unknown clarification question');
  const actor = boundedText(input.actor, 128, 'actor');
  const text = input.action === 'resolve' ? boundedText(input.text, 2000, 'resolution') : undefined;
  if (input.action !== 'resolve' && input.action !== 'investigate')
    throw new Error('Invalid action');
  if (input.action === 'resolve' && question.requiresHumanDecision !== false && !question.agentResolution)
    throw new Error('Only the user may decide this question');
  const identical =
    input.action === 'investigate'
      ? question.investigatingBy === actor && !hasQuestionAnswer(question)
      : question.agentResolution?.actor === actor && question.agentResolution?.text === text;
  if (identical) return task;
  if (
    !Number.isSafeInteger(input.revision) ||
    input.revision !== set.revision ||
    set.resolvedAt ||
    task.needsClarification !== 'user' ||
    task.clarificationRequestId !== set.requestId ||
    hasQuestionAnswer(question)
  )
    throw new Error('Clarification request changed');
  const questions = set.questions.map((entry) =>
    entry.id !== question.id
      ? entry
      : input.action === 'investigate'
        ? { ...entry, investigatingBy: actor }
        : { ...entry, agentResolution: { actor, text, resolvedAt: now } }
  );
  const complete = questions.every((entry) => !entry.required || hasQuestionAnswer(entry));
  task.clarificationQuestionSet = {
    ...set,
    revision: set.revision + 1,
    questions,
    ...(complete ? { resolvedAt: now } : {}),
  };
  if (complete) {
    const text = questions
      .filter(hasQuestionAnswer)
      .map((entry) => `${entry.prompt}\n${displayQuestionAnswer(entry)}`)
      .join('\n\n');
    task.comments = [
      ...(Array.isArray(task.comments) ? task.comments : []),
      {
        id: 'clarification-questions-answer-' + set.requestId,
        author: actor,
        text,
        createdAt: now,
        type: 'regular',
        clarificationQuestionSet: task.clarificationQuestionSet,
      },
    ];
    delete task.needsClarification;
    delete task.clarificationRequestedAt;
    delete task.clarificationRequestId;
  }
  return task;
}

module.exports = {
  openQuestionSet,
  applyQuestionAnswers,
  isWaitingForUser,
  applyAgentQuestionAction,
  archiveQuestionSet,
};
