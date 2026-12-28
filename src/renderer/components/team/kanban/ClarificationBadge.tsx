import { useAppTranslation } from '@features/localization/renderer';
import { requestQuestionsView } from '@features/user-attention/renderer';
import { useStore } from '@renderer/store';
import { getOpenClarificationQuestionSet, hasClarificationOutcome } from '@shared/utils/clarificationQuestions';
import { HelpCircle } from 'lucide-react';

import type { TeamTask } from '@shared/types';

export const ClarificationBadge = ({ task, teamName, contextId, onTaskClick }: {
  task: TeamTask;
  teamName: string;
  contextId: string;
  onTaskClick?: (task: TeamTask) => void;
}): React.JSX.Element | null => {
  const { t } = useAppTranslation('team');
  const { t: tCommon } = useAppTranslation('common');
  if (!task.needsClarification) return null;
  const set = getOpenClarificationQuestionSet(task);
  const unresolved = set?.questions.filter((question) => !hasClarificationOutcome(question)) ?? [];
  return <button type="button" onKeyDown={(event) => event.stopPropagation()} onClick={(event) => {
    event.stopPropagation();
    if (!set || task.needsClarification !== 'user') { onTaskClick?.(task); return; }
    const state = useStore.getState();
    const focused = state.paneLayout.panes.find((pane) => pane.id === state.paneLayout.focusedPaneId);
    const existing = focused?.tabs.find((tab) => tab.type === 'attention');
    if (existing) state.setActiveTab(existing.id);
    else state.openTab({ type: 'attention', label: tCommon('attention.tab') });
    const target = useStore.getState().getActiveTab();
    if (target?.type !== 'attention') return;
    requestQuestionsView(contextId, target.id, { teamName, taskId: task.id, teamDisplayName: teamName, subject: task.subject,
      projectPath: task.projectPath, requestedAt: task.clarificationRequestedAt ?? null, questionSet: set });
  }} className={`mt-1 inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium ${task.needsClarification === 'user' ? 'bg-red-500/15 text-red-400' : 'bg-blue-500/15 text-blue-600 dark:text-blue-400'}`}>
    <HelpCircle size={10} aria-hidden="true" />
    {set ? tCommon('attention.questionSets.viewQuestions') : task.needsClarification === 'user' ? t('kanban.taskCard.awaitingUser') : t('kanban.taskCard.awaitingLead')}
    {set && ` (${unresolved.length})`}
    {unresolved.some((q) => q.blocksProgress === true || (q.blocksProgress === undefined && q.required)) && <span> · {tCommon('attention.questionSets.blocks')}</span>}
  </button>;
};
