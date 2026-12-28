import type {
  ClarificationQuestionSet,
  SaveClarificationAnswersRequest,
} from '@shared/types/clarification';
import type { InboxMessage } from '@shared/types/team';

export const USER_ATTENTION_CHANNEL = 'user-attention:get-snapshot';
export const USER_ATTENTION_HTTP_ROUTE = '/api/user-attention';
export const DISAGREE_CLARIFICATION_CHANNEL = 'user-attention:disagree-clarification';
export const SAVE_CLARIFICATION_ANSWERS_CHANNEL = 'user-attention:save-clarification-answers';

/** The backend does not expose this feature, as distinct from a transient read failure. */
export class UserAttentionUnsupportedError extends Error {
  constructor() {
    super('User Attention is not supported by this server');
    this.name = 'UserAttentionUnsupportedError';
  }
}

export interface AttentionTaskCandidate {
  teamName: string;
  /** Visible logical parent when source is a verified project execution alias. */
  logicalTeamName?: string;
  teamDisplayName: string;
  taskId: string;
  displayId?: string;
  subject: string;
  owner?: string;
  requestedAt: string | null;
  projectPath?: string;
  questionSet?: ClarificationQuestionSet;
}

export interface AttentionTeamSnapshot {
  teamName: string;
  logicalTeamName?: string;
  teamDisplayName: string;
  projectPath?: string;
  tasks: AttentionTaskCandidate[];
  /** Canonical, user-addressed message candidates. Read state remains client-owned. */
  messages: InboxMessage[];
  /** Active direct-chat roster from the canonical team summary (excluding removed members). */
  directParticipants?: readonly string[];
  leadName?: string;
  /** Optional labels from the existing group-chat catalog; no second group model. */
  groupNames?: Record<string, string>;
  error?: string;
}

export interface AttentionSnapshot {
  contextId: string;
  teams: AttentionTeamSnapshot[];
  complete: boolean;
}

export interface UserAttentionApi {
  disagreeClarification?(request: import('@shared/types/clarification').ClarificationDisagreementRequest): Promise<import('@shared/types/team').TaskComment>;
  getUserAttentionSnapshot(teamName?: string): Promise<AttentionSnapshot>;
  saveClarificationAnswers?(
    request: SaveClarificationAnswersRequest
  ): Promise<ClarificationQuestionSet>;
}
