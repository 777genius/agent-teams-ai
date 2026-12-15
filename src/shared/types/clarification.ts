export interface ClarificationQuestion {
  id: string;
  prompt: string;
  required: boolean;
  answer?: string;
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
  answers: { questionId: string; text: string }[];
}
