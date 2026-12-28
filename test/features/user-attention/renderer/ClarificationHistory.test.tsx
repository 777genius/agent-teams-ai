import { act } from 'react';
import { createRoot } from 'react-dom/client';

import { ClarificationHistory } from '@features/user-attention/renderer/ui/ClarificationHistory';
import { expect, it, vi } from 'vitest';

import type { TeamTask } from '@shared/types';

vi.mock('@features/localization/renderer', () => ({ useAppTranslation: () => ({ t: (key: string) => key }) }));
const state = vi.hoisted(() => ({ epoch: 0, open: vi.fn(), reloadRoundDetails: vi.fn() }));
vi.mock('@features/user-attention/renderer/hooks/useClarificationAnswers', () => ({
  useClarificationAnswers: () => ({ epoch: state.epoch, canSave: true, open: state.open, reloadRoundDetails: state.reloadRoundDetails, save: vi.fn(), disagree: vi.fn() }),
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
    state.epoch += 1;
    act(() => root.render(<ClarificationHistory task={task} teamName="team" />));
    expect(document.body.textContent).not.toContain('Already configured');
    expect(document.body.textContent).not.toContain('attention.questionSets.disagreeHint');
    act(() => history?.click());
    expect(document.body.textContent).toContain('Already configured');
    act(() => root.render(<ClarificationHistory task={{ ...task, projectPath: '/different' }} teamName="team" />));
    expect(document.body.textContent).not.toContain('Already configured');
    act(() => root.render(<ClarificationHistory task={task} teamName="team" />));
    expect(document.body.textContent).not.toContain('Already configured');
  } finally { act(() => root.unmount()); host.remove(); state.epoch = 0; vi.unstubAllGlobals(); }
});

it('does not open an old request after a project round trip', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const requestId = '6d4a9eb2-e553-4e16-a64b-567b43de431c';
  const set = { requestId, revision: 0, requestedBy: 'lead', questions: [
    { id: '1', prompt: 'Old project question?', required: true },
  ] };
  const task = { id: '1', subject: 'Task', status: 'pending', needsClarification: 'user',
    clarificationRequestId: requestId, clarificationQuestionSet: set } as TeamTask;
  let resolve!: (value: unknown) => void;
  state.open.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
  try {
    act(() => root.render(<ClarificationHistory task={task} teamName="team" />));
    const button = [...document.querySelectorAll('button')].find((item) => item.textContent === 'attention.questionSets.viewQuestions');
    expect(button).toBeTruthy();
    act(() => button?.click());
    act(() => root.render(<ClarificationHistory task={{ ...task, projectPath: '/different' }} teamName="team" />));
    act(() => root.render(<ClarificationHistory task={task} teamName="team" />));
    await act(async () => { resolve({ questionSet: set }); await Promise.resolve(); });
    expect(document.body.textContent).not.toContain('Old project question?');
  } finally { act(() => root.unmount()); host.remove(); state.open.mockReset(); vi.unstubAllGlobals(); }
});


it('opens the original round from fresh history when it was closed or replaced', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const requestId = '6d4a9eb2-e553-4e16-a64b-567b43de431c';
  const set = { requestId, revision: 0, requestedBy: 'lead', questions: [
    { id: '1', prompt: 'Original question?', required: true },
  ] };
  const task = { id: '1', subject: 'Task', status: 'pending', needsClarification: 'user',
    clarificationRequestId: requestId, clarificationQuestionSet: set } as TeamTask;
  state.open.mockResolvedValueOnce({ teamName: 'team', taskId: '1', questionSet: undefined });
  state.reloadRoundDetails.mockResolvedValueOnce({ round: { ...set, resolvedAt: '2026-01-01T00:00:00Z',
    questions: [{ ...set.questions[0], agentResolution: { actor: 'bob', text: 'Original resolution', resolvedAt: '2026-01-01T00:00:00Z' } }] },
    priorDisagreements: { '1': 'Saved user response' } });
  try {
    act(() => root.render(<ClarificationHistory task={task} teamName="team" />));
    await act(async () => { [...document.querySelectorAll('button')].find((button) => button.textContent === 'attention.questionSets.viewQuestions')?.click(); await Promise.resolve(); await Promise.resolve(); });
    expect(state.reloadRoundDetails).toHaveBeenCalledWith(expect.objectContaining({ teamName: 'team', taskId: '1' }), requestId);
    expect(document.body.textContent).toContain('Original resolution');
    expect(document.body.textContent).toContain('Saved user response');
  } finally { act(() => root.unmount()); host.remove(); state.open.mockReset(); state.reloadRoundDetails.mockReset(); vi.unstubAllGlobals(); }
});

it('shows an error when the original historical round cannot be refreshed', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const requestId = '6d4a9eb2-e553-4e16-a64b-567b43de431c';
  const set = { requestId, revision: 0, requestedBy: 'lead', questions: [{ id: '1', prompt: 'Question?', required: true }] };
  const task = { id: '1', subject: 'Task', status: 'pending', needsClarification: 'user', clarificationRequestId: requestId, clarificationQuestionSet: set } as TeamTask;
  state.open.mockResolvedValueOnce({ teamName: 'team', taskId: '1', questionSet: undefined });
  state.reloadRoundDetails.mockRejectedValueOnce(new Error('unavailable'));
  try {
    act(() => root.render(<ClarificationHistory task={task} teamName="team" />));
    await act(async () => { [...document.querySelectorAll('button')].find((button) => button.textContent === 'attention.questionSets.viewQuestions')?.click(); await Promise.resolve(); await Promise.resolve(); });
    expect(document.querySelector('[role="alert"]')?.textContent).toContain('attention.loadFailed');
  } finally { act(() => root.unmount()); host.remove(); state.open.mockReset(); state.reloadRoundDetails.mockReset(); vi.unstubAllGlobals(); }
});

it('reopens the same round after leaving and returning while the first load is pending', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const requestId = '6d4a9eb2-e553-4e16-a64b-567b43de431c';
  const set = { requestId, revision: 0, requestedBy: 'lead', questions: [{ id: '1', prompt: 'Original question?', required: true }] };
  const task = { id: '1', subject: 'Task', status: 'pending', needsClarification: 'user',
    clarificationRequestId: requestId, clarificationQuestionSet: set } as TeamTask;
  let resolveOld!: (value: unknown) => void;
  state.open.mockReturnValueOnce(new Promise((done) => { resolveOld = done; }))
    .mockResolvedValueOnce({ questionSet: set });
  try {
    act(() => root.render(<ClarificationHistory task={task} teamName="team" />));
    act(() => [...document.querySelectorAll('button')].find((button) => button.textContent === 'attention.questionSets.viewQuestions')?.click());
    act(() => root.render(<ClarificationHistory task={{ ...task, projectPath: '/different' }} teamName="team" />));
    act(() => root.render(<ClarificationHistory task={task} teamName="team" />));
    await act(async () => { [...document.querySelectorAll('button')].find((button) => button.textContent === 'attention.questionSets.viewQuestions')?.click(); await Promise.resolve(); });
    expect(state.open).toHaveBeenCalledTimes(2);
    expect(state.open.mock.calls[0][1]).not.toBe(state.open.mock.calls[1][1]);
    expect(document.body.textContent).toContain('Original question?');
    await act(async () => { resolveOld({ questionSet: set }); await Promise.resolve(); });
    expect(document.body.textContent).toContain('Original question?');
  } finally { act(() => root.unmount()); host.remove(); state.open.mockReset(); state.reloadRoundDetails.mockReset(); vi.unstubAllGlobals(); }
});
