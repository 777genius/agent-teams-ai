import { validateTaskId, validateTeamName } from '@main/ipc/guards';
import {
  CLARIFICATION_REQUEST_ID_PATTERN,
  MAX_CLARIFICATION_ANSWER_LENGTH,
  MAX_CLARIFICATION_QUESTIONS,
} from '@shared/utils/clarificationQuestions';

import type { SaveClarificationAnswersRequest } from '@shared/types/clarification';

export function validateClarificationAnswers(value: unknown): SaveClarificationAnswersRequest {
  if (!value || typeof value !== 'object') throw new Error('Invalid clarification answer');
  const { contextId, teamName, taskId, requestId, revision, answers } =
    value as Partial<SaveClarificationAnswersRequest>;
  const team = validateTeamName(teamName);
  const task = validateTaskId(taskId);
  if (
    !team.value ||
    !task.value ||
    typeof contextId !== 'string' ||
    !contextId.trim() ||
    contextId.length > 256 ||
    typeof requestId !== 'string' ||
    !CLARIFICATION_REQUEST_ID_PATTERN.test(requestId) ||
    typeof revision !== 'number' ||
    !Number.isSafeInteger(revision) ||
    revision < 0 ||
    !Array.isArray(answers) ||
    !answers.length ||
    answers.length > MAX_CLARIFICATION_QUESTIONS
  )
    throw new Error('Invalid clarification answer');

  const ids = new Set<string>();
  const safeAnswers = answers.map((answer) => {
    if (
      !answer ||
      typeof answer.questionId !== 'string' ||
      !/^(?:[1-9]|1[0-2])$/.test(answer.questionId) ||
      ids.has(answer.questionId) ||
      (typeof answer.text === 'string'
        ? answer.text.length > MAX_CLARIFICATION_ANSWER_LENGTH || answer.selection !== undefined
        : !answer.selection ||
          !Array.isArray(answer.selection.optionIds) ||
          answer.selection.optionIds.length > 8 ||
          answer.selection.optionIds.some(
            (id) => typeof id !== 'string' || !id.trim() || id.length > 128
          ) ||
          typeof answer.selection.customText !== 'string' ||
          answer.selection.customText.length > MAX_CLARIFICATION_ANSWER_LENGTH)
    )
      throw new Error('Invalid clarification question or answer');
    ids.add(answer.questionId);
    return typeof answer.text === 'string'
      ? { questionId: answer.questionId, text: answer.text }
      : { questionId: answer.questionId, selection: answer.selection! };
  });
  return {
    contextId,
    teamName: team.value,
    taskId: task.value,
    requestId,
    revision,
    answers: safeAnswers,
  };
}
