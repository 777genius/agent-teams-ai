export interface ClarificationQuestion {
  id: string;
  prompt: string;
  required: boolean;
  blocksProgress?: boolean;
  /** Missing or true means only the user can decide; false permits agent resolution. */
  requiresHumanDecision?: boolean;
  investigatingBy?: string;
  agentResolution?: { actor: string; text: string; resolvedAt: string };
  answer?: string;
  mode?: 'single' | 'multiple';
  options?: { id: string; label: string; description?: string }[];
  selection?: { optionIds: string[]; customText: string };
}

export interface ClarificationQuestionSet {
  requestId: string;
  revision: number;
  requestedBy: string;
  purpose?: string;
  questions: ClarificationQuestion[];
  resolvedAt?: string;
}

export interface SaveClarificationAnswersRequest {
  contextId: string;
  teamName: string;
  taskId: string;
  requestId: string;
  revision: number;
  answers: { questionId: string; text?: string; selection?: { optionIds: string[]; customText: string } }[];
}

export interface ClarificationDisagreementRequest {
  contextId: string;
  teamName: string;
  taskId: string;
  requestId: string;
  questionId: string;
  text: string;
}

export interface ClarificationCommentMetadata {
  clarificationQuestionSet?: ClarificationQuestionSet;
  clarificationCancelled?: boolean;
  clarificationDisagreement?: { requestId: string; questionId: string };
}
