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
      (question.blocksProgress !== undefined && typeof question.blocksProgress !== 'boolean') ||
      (question.blocksProgress === true && !question.required) ||
      (question.requiresHumanDecision !== undefined && typeof question.requiresHumanDecision !== 'boolean') ||
      (question.investigatingBy !== undefined &&
        (typeof question.investigatingBy !== 'string' ||
          !question.investigatingBy.trim() ||
          question.investigatingBy.length > 128)) ||
      (question.agentResolution !== undefined &&
        (!question.agentResolution ||
          typeof question.agentResolution.actor !== 'string' ||
          !question.agentResolution.actor.trim() ||
          question.agentResolution.actor.length > 128 ||
          typeof question.agentResolution.text !== 'string' ||
          !question.agentResolution.text.trim() ||
          question.agentResolution.text.length > MAX_CLARIFICATION_ANSWER_LENGTH ||
          typeof question.agentResolution.resolvedAt !== 'string' ||
          !Number.isFinite(Date.parse(question.agentResolution.resolvedAt)))) ||
      (question.answer !== undefined &&
        (typeof question.answer !== 'string' ||
          question.answer.length > MAX_CLARIFICATION_ANSWER_LENGTH))
    )
      return undefined;
    if (
      question.mode !== undefined ||
      question.options !== undefined ||
      question.selection !== undefined
    ) {
      if (
        (question.mode !== 'single' && question.mode !== 'multiple') ||
        !Array.isArray(question.options) ||
        question.options.length < 2 ||
        question.options.length > 8 ||
        question.answer !== undefined
      )
        return undefined;
      const optionIds = new Set<string>();
      const labels = new Set<string>();
      for (const option of question.options) {
        if (
          !option ||
          typeof option.id !== 'string' ||
          !option.id.trim() ||
          option.id.length > 128 ||
          typeof option.label !== 'string' ||
          !option.label.trim() ||
          option.label.length > 120 ||
          (option.description !== undefined &&
            (typeof option.description !== 'string' || option.description.length > 400)) ||
          optionIds.has(option.id) ||
          labels.has(option.label.toLocaleLowerCase())
        )
          return undefined;
        optionIds.add(option.id);
        labels.add(option.label.toLocaleLowerCase());
      }
      if (question.selection !== undefined) {
        const selection = question.selection;
        if (
          !selection ||
          !Array.isArray(selection.optionIds) ||
          typeof selection.customText !== 'string' ||
          selection.customText.length > MAX_CLARIFICATION_ANSWER_LENGTH ||
          new Set(selection.optionIds).size !== selection.optionIds.length ||
          selection.optionIds.some((id) => typeof id !== 'string' || !optionIds.has(id)) ||
          (question.mode === 'single' &&
            selection.optionIds.length + (selection.customText.trim() ? 1 : 0) > 1)
        )
          return undefined;
      }
    }
    ids.add(question.id);
    questions.push({
      id: question.id,
      prompt: question.prompt,
      required: question.required,
      ...(question.blocksProgress !== undefined ? { blocksProgress: question.blocksProgress } : {}),
      ...(question.requiresHumanDecision !== undefined ? { requiresHumanDecision: question.requiresHumanDecision } : {}),
      ...(question.investigatingBy !== undefined
        ? { investigatingBy: question.investigatingBy }
        : {}),
      ...(question.agentResolution !== undefined
        ? { agentResolution: question.agentResolution }
        : {}),
      answer: question.answer,
      ...(question.mode
        ? { mode: question.mode, options: question.options, selection: question.selection }
        : {}),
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

/** A saved user answer or agent resolution closes this individual question. */
export function hasClarificationOutcome(question: ClarificationQuestion): boolean {
  return Boolean(question.answer || question.agentResolution ||
    question.selection?.optionIds.length || question.selection?.customText);
}

/** Whether clarification prevents the task from progressing under the current request. */
export function isTaskWaitingForClarification(task: {
  needsClarification?: 'lead' | 'user' | null;
  clarificationRequestId?: string;
  clarificationQuestionSet?: ClarificationQuestionSet;
}): boolean {
  if (task.needsClarification === 'lead') return true;
  if (task.needsClarification !== 'user') return false;
  const set = task.clarificationQuestionSet;
  if (!set || set.resolvedAt || set.requestId !== task.clarificationRequestId) return true;
  return set.questions.some(
    (question) =>
      !hasClarificationOutcome(question) &&
      (question.blocksProgress === true ||
        (question.blocksProgress === undefined && question.required))
  );
}

export function isValidClarificationVersion(value: unknown): value is { requestId: string; revision: number } | undefined {
  if (value === undefined) return true;
  if (!value || typeof value !== 'object') return false;
  const { requestId, revision } = value as { requestId?: unknown; revision?: unknown };
  return typeof requestId === 'string' && CLARIFICATION_REQUEST_ID_PATTERN.test(requestId) &&
    typeof revision === 'number' && Number.isSafeInteger(revision) && revision >= 0;
}
