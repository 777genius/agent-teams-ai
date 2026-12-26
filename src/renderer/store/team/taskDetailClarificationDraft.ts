import { getLegacyClarificationRequestId } from '@shared/utils/clarificationQuestions';

import type { TaskDetailSession } from '@features/team-task-detail/core';
import type { TeamTask } from '@shared/types/team';

/** Bind only when a draft first gains content; later snapshots cannot rebind it. */
export function bindTaskDetailClarificationDraft(
  session: TaskDetailSession,
  task: TeamTask | null | undefined
): TaskDetailSession {
  const hasContent = Boolean(
    session.commentText.trim() ||
    session.commentChips.length ||
    session.pendingAttachments.length ||
    session.reply
  );
  const requestId = !hasContent
    ? undefined
    : session.answerClarificationRequestId === undefined
      ? (getLegacyClarificationRequestId(task) ?? null)
      : session.answerClarificationRequestId;
  return requestId === session.answerClarificationRequestId
    ? session
    : { ...session, answerClarificationRequestId: requestId };
}
