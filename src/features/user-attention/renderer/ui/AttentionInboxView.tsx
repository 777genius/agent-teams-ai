import { useState } from 'react';

import { useAttentionInbox } from '../hooks/useAttentionInbox';
import { useAttentionInboxNavigation } from '../hooks/useAttentionInboxNavigation';
import { useClarificationAnswers } from '../hooks/useClarificationAnswers';

import { AttentionInboxPanel } from './AttentionInboxPanel';
import { ClarificationQuestionsDialog } from './ClarificationQuestionsDialog';

import type { AttentionTaskCandidate } from '../../contracts';

export function AttentionInboxView({ variant = 'full' }: Readonly<{
  variant?: 'compact' | 'full';
}>): React.JSX.Element | null {
  const { model, loading, error, refresh, supported } = useAttentionInbox();
  const { onOpenTask, onOpenChat, onOpenFull } = useAttentionInboxNavigation();
  const { canSave, epoch, save } = useClarificationAnswers(refresh);
  const [selection, setSelection] = useState<{ task: AttentionTaskCandidate; epoch: number } | null>(null);
  const active = selection?.epoch === epoch ? selection.task : null;
  if (!supported) return null;

  return (
    <div className={variant === 'compact' ? 'mb-6' : 'flex-1 overflow-auto bg-surface px-6 py-8'}>
      <div className={variant === 'compact' ? undefined : 'mx-auto max-w-5xl'}>
        <AttentionInboxPanel
          variant={variant}
          model={model}
          loading={loading}
          error={error}
          onRetry={refresh}
          onOpenTask={(task) => {
            if (canSave && task.questionSet) setSelection({ task, epoch });
            else onOpenTask(task);
          }}
          onOpenChat={onOpenChat}
          onOpenFull={variant === 'compact' ? onOpenFull : undefined}
        />
        {active?.questionSet && (
          <ClarificationQuestionsDialog
            key={active.questionSet.requestId}
            task={active}
            questionSet={active.questionSet}
            onClose={() => setSelection(null)}
            onOpenTask={() => {
              setSelection(null);
              onOpenTask(active);
            }}
            onSave={(request) => save(active, request)}
          />
        )}
      </div>
    </div>
  );
}
