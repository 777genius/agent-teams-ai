import { act } from 'react';
import { createRoot } from 'react-dom/client';

import { ClarificationQuestionsDialog } from '@features/user-attention/renderer/ui/ClarificationQuestionsDialog';
import { expect, it, vi } from 'vitest';

import type { AttentionTaskCandidate } from '@features/user-attention/contracts';
import type { ClarificationQuestionSet } from '@shared/types/clarification';

vi.mock('@features/localization/renderer', () => ({
  useAppTranslation: () => ({ t: (key: string) => key }),
}));

const questionSet: ClarificationQuestionSet = {
  requestId: '6d4a9eb2-e553-4e16-a64b-567b43de431c',
  revision: 0,
  requestedBy: 'lead',
  questions: [
    { id: '1', prompt: 'Region?', required: true },
    { id: '2', prompt: 'Database?', required: true },
  ],
};
const task: AttentionTaskCandidate = {
  teamName: 'team-project-a',
  teamDisplayName: 'Builders',
  taskId: 'demo-task',
  subject: 'Decide the scope',
  projectPath: '/projects/alpha',
  requestedAt: null,
};

function enterAnswer(question: number, answer: string): void {
  const field = document.querySelectorAll('textarea')[question];
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(field, answer);
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

it('sends only edited answers and restores a saved partial answer when reopened', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const partial = {
    ...questionSet,
    revision: 1,
    questions: [{ ...questionSet.questions[0], answer: 'EU' }, questionSet.questions[1]],
  };
  const complete = {
    ...partial,
    revision: 2,
    resolvedAt: '2026-12-15T10:00:00Z',
    questions: [partial.questions[0], { ...partial.questions[1], answer: 'PostgreSQL' }],
  };
  const onSave = vi.fn().mockResolvedValueOnce(partial).mockResolvedValueOnce(complete);
  const noop = () => undefined;
  const render = (set: ClarificationQuestionSet) =>
    root.render(
      <ClarificationQuestionsDialog
        key={set.revision}
        task={task}
        questionSet={set}
        onClose={noop}
        onOpenTask={noop}
        onSave={onSave}
      />
    );

  try {
    act(() => render(questionSet));
    act(() => enterAnswer(0, 'EU'));
    await act(async () => {
      document.querySelector<HTMLButtonElement>('button[type="submit"]')?.click();
      await Promise.resolve();
    });
    expect(onSave).toHaveBeenNthCalledWith(1, {
      requestId: questionSet.requestId,
      revision: 0,
      answers: [{ questionId: '1', text: 'EU' }],
    });
    act(() => render(partial));
    expect(document.querySelector('textarea')?.value).toBe('EU');
    act(() => enterAnswer(1, 'PostgreSQL'));
    await act(async () => {
      document.querySelector<HTMLButtonElement>('button[type="submit"]')?.click();
      await Promise.resolve();
    });
    expect(onSave).toHaveBeenNthCalledWith(2, {
      requestId: questionSet.requestId,
      revision: 1,
      answers: [{ questionId: '2', text: 'PostgreSQL' }],
    });
    expect(document.querySelector('[role="status"]')?.textContent).toBe(
      'attention.questionSets.resolved'
    );
    expect(document.querySelector('button[type="submit"]')).toBeNull();
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('keeps a failed answer draft and clears the failure when the user edits it', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onSave = vi.fn().mockRejectedValue(new Error('request changed'));
  const noop = () => undefined;
  try {
    act(() =>
      root.render(
        <ClarificationQuestionsDialog
          task={task}
          questionSet={questionSet}
          onClose={noop}
          onOpenTask={noop}
          onSave={onSave}
        />
      )
    );
    act(() => enterAnswer(0, 'EU'));
    await act(async () => {
      document.querySelector<HTMLButtonElement>('button[type="submit"]')?.click();
      await Promise.resolve();
    });
    expect(document.querySelector('[role="alert"]')).not.toBeNull();
    expect(document.querySelector('textarea')?.value).toBe('EU');
    act(() => enterAnswer(0, 'US'));
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(document.querySelector('textarea')?.value).toBe('US');
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
