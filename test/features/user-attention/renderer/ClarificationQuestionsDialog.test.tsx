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
    expect([...document.querySelectorAll('[role="status"]')].some((node) => node.textContent === 'attention.questionSets.saved')).toBe(true);
    act(() => render(partial));
    expect(document.querySelector('textarea')?.value).toBe('EU');
    act(() => {
      Array.from(document.querySelectorAll('button')).find((button) => button.textContent === 'attention.questionSets.next')?.click();
    });
    act(() => enterAnswer(0, 'PostgreSQL'));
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

it('sends a structured choice without treating punctuation as a separator', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const onSave = vi.fn().mockResolvedValue(questionSet);
  const choiceSet: ClarificationQuestionSet = {
    ...questionSet,
    questions: [{ id: '1', prompt: 'Pick?', required: true, mode: 'multiple', options: [
      { id: 'a', label: 'Alpha, beta' }, { id: 'b', label: 'Gamma' },
    ] }],
  };
  try {
    act(() => root.render(<ClarificationQuestionsDialog task={task} questionSet={choiceSet} onClose={() => {}} onOpenTask={() => {}} onSave={onSave} />));
    act(() => document.querySelector<HTMLButtonElement>('[role="checkbox"]')?.click());
    act(() => enterAnswer(0, 'Custom'));
    await act(async () => {
      document.querySelector<HTMLButtonElement>('button[type="submit"]')?.click();
      await Promise.resolve();
    });
    expect(onSave).toHaveBeenCalledWith({ requestId: choiceSet.requestId, revision: 0, answers: [
      { questionId: '1', selection: { optionIds: ['a'], customText: 'Custom' } },
    ] });
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('keeps a human draft when the agent resolves the question during save', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const latest: ClarificationQuestionSet = { ...questionSet, revision: 1, questions: [
    { ...questionSet.questions[0], blocksProgress: true, agentResolution: { actor: 'bob', text: 'Already decided', resolvedAt: '2026-01-01T00:00:00.000Z' } },
    questionSet.questions[1],
  ] };
  const onDisagree = vi.fn().mockResolvedValue({});
  const onSave = vi.fn().mockRejectedValueOnce(new Error('changed')).mockResolvedValueOnce({
    ...latest, revision: 2, resolvedAt: '2026-01-01T00:01:00.000Z',
    questions: [latest.questions[0], { ...latest.questions[1], answer: 'PostgreSQL' }],
  });
  try {
    act(() => root.render(<ClarificationQuestionsDialog task={task} questionSet={questionSet} onClose={() => {}} onOpenTask={() => {}}
      onSave={onSave} onReload={vi.fn().mockResolvedValue(latest)} onDisagree={onDisagree} />));
    act(() => enterAnswer(0, 'My preference'));
    await act(async () => { document.querySelector<HTMLButtonElement>('button[type="submit"]')?.click(); await Promise.resolve(); await Promise.resolve(); });
    expect(document.body.textContent).toContain('Already decided');
    expect(document.body.textContent).not.toContain('attention.questionSets.blocks');
    expect(document.querySelector('textarea')).toBeNull();
    act(() => [...document.querySelectorAll('button')].find((button) => button.textContent === 'attention.questionSets.next')?.click());
    act(() => enterAnswer(0, 'PostgreSQL'));
    await act(async () => { document.querySelector<HTMLButtonElement>('button[type="submit"]')?.click(); await Promise.resolve(); });
    act(() => [...document.querySelectorAll('button')].find((button) => button.textContent === 'attention.questionSets.previous')?.click());
    const disagree = [...document.querySelectorAll('button')].find((button) => button.textContent === 'attention.questionSets.disagree');
    act(() => disagree?.click());
    expect(document.querySelector<HTMLTextAreaElement>('[role="alertdialog"] textarea')?.value).toBe('My preference');
    await act(async () => { [...document.querySelectorAll('button')].find((button) => button.textContent === 'attention.questionSets.sendDisagreement')?.click(); await Promise.resolve(); });
    expect(onDisagree).toHaveBeenCalledWith('1', 'My preference');
  } finally { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});

it('shows the earlier saved disagreement when a concurrent response wins', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const resolved: ClarificationQuestionSet = { ...questionSet, questions: [
    { ...questionSet.questions[0], agentResolution: { actor: 'bob', text: 'Agent decision', resolvedAt: '2026-01-01T00:00:00Z' } },
    questionSet.questions[1],
  ] };
  try {
    act(() => root.render(<ClarificationQuestionsDialog task={task} questionSet={resolved}
      onClose={() => {}} onOpenTask={() => {}} onSave={vi.fn()}
      onDisagree={vi.fn().mockResolvedValue({ text: 'Already saved response' })} />));
    act(() => [...document.querySelectorAll('button')].find((button) => button.textContent === 'attention.questionSets.disagree')?.click());
    act(() => enterAnswer(0, 'Different response'));
    await act(async () => { [...document.querySelectorAll('button')].find((button) => button.textContent === 'attention.questionSets.sendDisagreement')?.click(); await Promise.resolve(); });
    expect(document.body.textContent).toContain('Already saved response');
    expect(document.querySelector('[role="alert"]')?.textContent).toContain('attention.questionSets.disagreementAlreadySaved');
    expect(document.querySelector<HTMLTextAreaElement>('textarea[readonly]')?.value).toBe('Different response');
  } finally { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});

it('preserves unsaved text when navigating between questions', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  try {
    act(() => root.render(<ClarificationQuestionsDialog task={task} questionSet={questionSet}
      onClose={() => {}} onOpenTask={() => {}} onSave={vi.fn()} />));
    act(() => enterAnswer(0, 'First draft'));
    act(() => [...document.querySelectorAll('button')]
      .find((button) => button.textContent === 'attention.questionSets.next')?.click());
    act(() => enterAnswer(0, 'Second draft'));
    act(() => [...document.querySelectorAll('button')]
      .find((button) => button.textContent === 'attention.questionSets.previous')?.click());
    expect(document.querySelector('textarea')?.value).toBe('First draft');
    act(() => [...document.querySelectorAll('button')]
      .find((button) => button.textContent === 'attention.questionSets.next')?.click());
    expect(document.querySelector('textarea')?.value).toBe('Second draft');
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('asks before closing a round with unanswered optional questions', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const set = { ...questionSet, questions: [questionSet.questions[0], { ...questionSet.questions[1], required: false }] };
  const onSave = vi.fn().mockResolvedValue({ ...set, revision: 1, resolvedAt: '2026-01-01T00:00:00Z' });
  try {
    act(() => root.render(<ClarificationQuestionsDialog task={task} questionSet={set}
      onClose={() => {}} onOpenTask={() => {}} onSave={onSave} />));
    act(() => enterAnswer(0, 'Europe'));
    act(() => document.querySelector<HTMLButtonElement>('button[type="submit"]')?.click());
    expect(onSave).not.toHaveBeenCalled();
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain('attention.questionSets.optionalTitle');
    act(() => [...document.querySelectorAll('button')].find((button) => button.textContent === 'attention.questionSets.reviewOptional')?.click());
    expect(document.body.textContent).toContain('Database?');
    expect(document.activeElement?.textContent).toContain('Database?');
    act(() => [...document.querySelectorAll('button')].find((button) => button.textContent === 'attention.questionSets.previous')?.click());
    act(() => document.querySelector<HTMLButtonElement>('button[type="submit"]')?.click());
    await act(async () => {
      [...document.querySelectorAll('button')].find((button) => button.textContent === 'attention.questionSets.closeRequest')?.click();
      await Promise.resolve();
    });
    expect(onSave).toHaveBeenCalledWith({ requestId: set.requestId, revision: 0, answers: [{ questionId: '1', text: 'Europe' }] });
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('does not show investigation as ongoing after a user answer is saved', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const set = { ...questionSet, questions: [
    { ...questionSet.questions[0], investigatingBy: 'bob', answer: 'Europe' },
    questionSet.questions[1],
  ] };
  try {
    act(() => root.render(<ClarificationQuestionsDialog task={task} questionSet={set}
      onClose={() => {}} onOpenTask={() => {}} onSave={vi.fn()} />));
    expect(document.body.textContent).not.toContain('attention.questionSets.investigating');
    expect(document.querySelector('textarea')?.value).toBe('Europe');
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});

it('hides a question dialog on tab deactivation and preserves its draft on return', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const noop = () => undefined;
  const render = (visible: boolean) => root.render(<ClarificationQuestionsDialog
    task={task} questionSet={questionSet} visible={visible}
    onClose={noop} onOpenTask={noop} onSave={vi.fn()} />);
  try {
    act(() => render(true));
    act(() => enterAnswer(0, 'Draft while switching'));
    act(() => render(false));
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    act(() => render(true));
    expect(document.querySelector('textarea')?.value).toBe('Draft while switching');
  } finally { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});


it('keeps an optional choice draft selectable when an agent closes the round first', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const initial: ClarificationQuestionSet = { ...questionSet, questions: [
    { id: '1', prompt: 'Required?', required: true, requiresHumanDecision: false },
    { id: '2', prompt: 'Optional?', required: false, mode: 'multiple', options: [
      { id: 'a', label: 'Option; one' }, { id: 'b', label: 'Option two' },
    ] },
  ] };
  const closed: ClarificationQuestionSet = { ...initial, revision: 1, resolvedAt: '2026-01-01T00:00:00Z',
    questions: [{ ...initial.questions[0], agentResolution: { actor: 'bob', text: 'Resolved', resolvedAt: '2026-01-01T00:00:00Z' } }, initial.questions[1]] };
  const onDisagree = vi.fn();
  try {
    act(() => root.render(<ClarificationQuestionsDialog task={task} questionSet={initial}
      onClose={() => {}} onOpenTask={() => {}} onSave={vi.fn().mockRejectedValue(new Error('stale'))}
      onReload={vi.fn().mockResolvedValue(closed)} onDisagree={onDisagree} />));
    act(() => [...document.querySelectorAll('button')].find((button) => button.textContent === 'attention.questionSets.next')?.click());
    act(() => document.querySelector<HTMLButtonElement>('[role="checkbox"]')?.click());
    act(() => enterAnswer(0, 'Unsent custom answer'));
    await act(async () => { document.querySelector<HTMLButtonElement>('button[type="submit"]')?.click(); await Promise.resolve(); await Promise.resolve(); });
    const draft = document.querySelector<HTMLTextAreaElement>('textarea');
    expect(draft?.value).toBe('Unsent custom answer');
    expect(document.querySelector('[role=alert]')?.textContent).toContain('attention.questionSets.closedWithUnsavedDraft');
    expect(document.body.textContent).toContain('attention.questionSets.closed');
    expect(document.body.textContent).not.toContain('attention.questionSets.resolved');
    expect(draft?.readOnly).toBe(true);
    expect(draft?.disabled).toBe(false);
    expect(document.querySelector('[role="checkbox"][data-state="checked"]')).not.toBeNull();
    expect(document.querySelector('button[type="submit"]')).toBeNull();
    expect(onDisagree).not.toHaveBeenCalled();
  } finally { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});


it('moves keyboard focus to the new question when navigation disables the next button', () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    act(() => root.render(<ClarificationQuestionsDialog task={task} questionSet={questionSet}
      onClose={() => {}} onOpenTask={() => {}} onSave={vi.fn()} />));
    const next = [...document.querySelectorAll('button')].find((button) => button.textContent === 'attention.questionSets.next');
    act(() => { next?.focus(); next?.click(); });
    expect(document.activeElement?.textContent).toContain('Database?');
    expect(document.activeElement?.closest('[role="dialog"]')).not.toBeNull();
  } finally { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});

it('confirms a saved answer when the IPC reply is lost after the round closes', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const single: ClarificationQuestionSet = { ...questionSet, questions: [questionSet.questions[0]] };
  const closed: ClarificationQuestionSet = { ...single, revision: 1, resolvedAt: '2026-01-01T00:00:00Z',
    questions: [{ ...single.questions[0], answer: 'Europe' }] };
  const onClose = vi.fn();
  try {
    act(() => root.render(<ClarificationQuestionsDialog task={task} questionSet={single}
      onClose={onClose} onOpenTask={() => {}} onSave={vi.fn().mockRejectedValue(new Error('lost reply'))}
      onReload={vi.fn().mockResolvedValue(closed)} />));
    act(() => enterAnswer(0, 'Europe'));
    await act(async () => { document.querySelector<HTMLButtonElement>('button[type="submit"]')?.click(); await Promise.resolve(); await Promise.resolve(); });
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(document.body.textContent).toContain('attention.questionSets.resolved');
    expect(document.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe('Europe');
    act(() => [...document.querySelectorAll('button')].find((button) => button.textContent === 'actions.close')?.click());
    expect(onClose).toHaveBeenCalledOnce();
  } finally { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});

it('confirms a lost partial-save reply and retains only conflicting edits for retry', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const set: ClarificationQuestionSet = { ...questionSet, questions: [questionSet.questions[0],
    { id: '2', prompt: 'Choice?', required: true, mode: 'multiple', options: [
      { id: 'a', label: 'First; option' }, { id: 'b', label: 'Second' },
    ] },
  ] };
  const refreshed: ClarificationQuestionSet = { ...set, revision: 1, questions: [
    { ...set.questions[0], answer: 'Europe' }, set.questions[1],
  ] };
  const onSave = vi.fn().mockRejectedValueOnce(new Error('lost reply')).mockResolvedValueOnce(refreshed);
  try {
    act(() => root.render(<ClarificationQuestionsDialog task={task} questionSet={set}
      onClose={() => {}} onOpenTask={() => {}} onSave={onSave} onReload={vi.fn().mockResolvedValue(refreshed)} />));
    act(() => enterAnswer(0, 'Europe'));
    act(() => [...document.querySelectorAll('button')].find((button) => button.textContent === 'attention.questionSets.next')?.click());
    act(() => document.querySelector<HTMLButtonElement>('[role="checkbox"]')?.click());
    act(() => enterAnswer(0, 'Custom'));
    await act(async () => { document.querySelector<HTMLButtonElement>('button[type="submit"]')?.click(); await Promise.resolve(); await Promise.resolve(); });
    expect(document.querySelector('[role="alert"]')?.textContent).toContain('attention.questionSets.partialSaveRecovered');
    expect(document.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe('Custom');
    await act(async () => { document.querySelector<HTMLButtonElement>('button[type="submit"]')?.click(); await Promise.resolve(); });
    expect(onSave).toHaveBeenLastCalledWith({ requestId: set.requestId, revision: 1, answers: [
      { questionId: '2', selection: { optionIds: ['a'], customText: 'Custom' } },
    ] });
  } finally { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});

it('confirms a saved partial answer when the IPC reply is lost', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const partial: ClarificationQuestionSet = { ...questionSet, revision: 1, questions: [
    { ...questionSet.questions[0], answer: 'Europe' }, questionSet.questions[1],
  ] };
  const onClose = vi.fn();
  try {
    act(() => root.render(<ClarificationQuestionsDialog task={task} questionSet={questionSet}
      onClose={onClose} onOpenTask={() => {}} onSave={vi.fn().mockRejectedValue(new Error('lost reply'))}
      onReload={vi.fn().mockResolvedValue(partial)} />));
    act(() => enterAnswer(0, 'Europe'));
    await act(async () => { document.querySelector<HTMLButtonElement>('button[type="submit"]')?.click(); await Promise.resolve(); await Promise.resolve(); });
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(document.body.textContent).toContain('attention.questionSets.saved');
    expect(document.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe('Europe');
    act(() => [...document.querySelectorAll('button')].find((button) => button.textContent === 'actions.close')?.click());
    expect(onClose).toHaveBeenCalledOnce();
  } finally { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});
