import type { ClarificationQuestion, ClarificationQuestionSet } from '../types/clarification';
import type { TeamTask } from '../types/team';

export const MAX_CLARIFICATION_QUESTIONS = 12;
export const MAX_CLARIFICATION_ANSWER_LENGTH = 2000;
export const CLARIFICATION_REQUEST_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function readClarificationQuestionSet(value: unknown): ClarificationQuestionSet | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const set = value as Partial<ClarificationQuestionSet>;
  if (
    typeof set.requestId !== 'string' ||
    !CLARIFICATION_REQUEST_ID_PATTERN.test(set.requestId) ||
    typeof set.revision !== 'number' ||
    !Number.isSafeInteger(set.revision) ||
    set.revision < 0 ||
    typeof set.requestedBy !== 'string' ||
    !set.requestedBy.trim() ||
    set.requestedBy.length > 128 ||
    (set.purpose !== undefined && (typeof set.purpose !== 'string' || set.purpose.length > 400)) ||
    (set.resolvedAt !== undefined &&
      (typeof set.resolvedAt !== 'string' || !Number.isFinite(Date.parse(set.resolvedAt)))) ||
    !Array.isArray(set.questions) ||
    !set.questions.length ||
    set.questions.length > MAX_CLARIFICATION_QUESTIONS
  )
    return undefined;
  const ids = new Set<string>();
  const questions: ClarificationQuestion[] = [];
  for (const question of set.questions) {
    if (
      !question ||
      typeof question.id !== 'string' ||
      !/^(?:[1-9]|1[0-2])$/.test(question.id) ||
      ids.has(question.id) ||
      typeof question.prompt !== 'string' ||
      !question.prompt.trim() ||
      question.prompt.length > 400 ||
      typeof question.required !== 'boolean' ||
      (question.answer !== undefined &&
        (typeof question.answer !== 'string' ||
          question.answer.length > MAX_CLARIFICATION_ANSWER_LENGTH))
    )
      return undefined;
    ids.add(question.id);
    questions.push({
      id: question.id,
      prompt: question.prompt,
      required: question.required,
      answer: question.answer,
    });
  }
  if (!questions.some((question) => question.required)) return undefined;
  return {
    requestId: set.requestId,
    revision: set.revision,
    requestedBy: set.requestedBy,
    purpose: set.purpose,
    questions,
    resolvedAt: set.resolvedAt,
  };
}

export function getOpenClarificationQuestionSet(task: TeamTask | null | undefined) {
  const set = task?.clarificationQuestionSet;
  return task?.needsClarification === 'user' &&
    set &&
    !set.resolvedAt &&
    set.requestId === task.clarificationRequestId
    ? set
    : undefined;
}

export function getLegacyClarificationRequestId(task: TeamTask | null | undefined) {
  return task?.needsClarification === 'user' && !getOpenClarificationQuestionSet(task)
    ? task.clarificationRequestId
    : undefined;
}
