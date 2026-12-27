import { act } from 'react';
import { createRoot } from 'react-dom/client';

import { ClarificationHistory } from '@features/user-attention/renderer/ui/ClarificationHistory';
import { expect, it, vi } from 'vitest';

import type { TeamTask } from '@shared/types';

vi.mock('@features/localization/renderer', () => ({ useAppTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@features/user-attention/renderer/hooks/useClarificationAnswers', () => ({
  useClarificationAnswers: () => ({ canSave: true, open: vi.fn(), save: vi.fn(), disagree: vi.fn() }),
}));

it('opens a historical agent resolution and the disagreement action', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const set = { requestId: '6d4a9eb2-e553-4e16-a64b-567b43de431c', revision: 1,
    requestedBy: 'lead', resolvedAt: '2026-01-01T00:00:00.000Z', questions: [{ id: '1', prompt: 'Question?', required: true,
      agentResolution: { actor: 'bob', text: 'Already configured', resolvedAt: '2026-01-01T00:00:00.000Z' } }] };
  const task = { id: '1', subject: 'History', status: 'pending', comments: [{ id: 'old', author: 'bob', text: 'done', type: 'regular', createdAt: set.resolvedAt, clarificationQuestionSet: set }] } as TeamTask;
  try {
    act(() => root.render(<ClarificationHistory task={task} teamName="team" />));
    const history = [...document.querySelectorAll('button')].find((b) => b.textContent === 'attention.questionSets.historyRound');
    expect(history).toBeTruthy();
    act(() => history?.click());
    expect(document.body.textContent).toContain('Already configured');
    const disagree = [...document.querySelectorAll('button')].find((b) => b.textContent === 'attention.questionSets.disagree');
    expect(disagree).toBeTruthy();
    act(() => disagree?.click());
    expect(document.body.textContent).toContain('attention.questionSets.disagreeHint');
  } finally { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});
