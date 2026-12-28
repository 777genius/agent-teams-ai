import { act } from 'react';
import { createRoot } from 'react-dom/client';

import { useClarificationAnswers } from '@features/user-attention/renderer/hooks/useClarificationAnswers';
import { afterEach, expect, it, vi } from 'vitest';

import type { AttentionTaskCandidate } from '@features/user-attention/contracts';

const state = vi.hoisted(() => ({
  activeContextId: 'local',
  epoch: 0,
  getUserAttentionSnapshot: vi.fn(),
  saveClarificationAnswers: vi.fn(),
  getTask: vi.fn(),
  disagreeClarification: vi.fn(),
}));
vi.mock('@renderer/api', () => ({
  api: {
    getUserAttentionSnapshot: state.getUserAttentionSnapshot,
    saveClarificationAnswers: state.saveClarificationAnswers,
    disagreeClarification: state.disagreeClarification,
    teams: { getTask: state.getTask },
  },
  isElectronMode: () => true,
}));
vi.mock('@renderer/store', () => ({
  useStore: Object.assign((select: (value: typeof state) => unknown) => select(state), {
    getState: () => state,
  }),
}));
vi.mock('@renderer/store/utils/contextScopedRequestEpoch', () => ({
  captureContextScopedRequestEpoch: () => state.epoch,
  isContextScopedRequestEpochCurrent: (epoch: number) => epoch === state.epoch,
  subscribeContextScopedRequestEpoch: () => () => undefined,
}));

const task: AttentionTaskCandidate = {
  teamName: 'test-team',
  teamDisplayName: 'Builders',
  taskId: 'scope',
  subject: 'Scope',
  requestedAt: null,
  questionSet: {
    requestId: 'old-request',
    revision: 0,
    requestedBy: 'lead',
    questions: [{ id: '1', prompt: 'Old question?', required: true }],
  },
};

let answers: ReturnType<typeof useClarificationAnswers>;
const refresh = vi.fn();
function Harness() {
  answers = useClarificationAnswers(refresh);
  return null;
}

const roots: ReturnType<typeof createRoot>[] = [];
function mount() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  roots.push(root);
  act(() => root.render(<Harness />));
  return root;
}

afterEach(() => {
  act(() => roots.splice(0).forEach((root) => root.unmount()));
  document.body.innerHTML = '';
  state.activeContextId = 'local';
  state.epoch = 0;
  vi.resetAllMocks();
  vi.unstubAllGlobals();
});

it('opens the current server question set instead of the cached row after a rejected save', async () => {
  mount();
  state.saveClarificationAnswers.mockRejectedValueOnce(new Error('request changed'));
  await act(async () => {
    await expect(
      answers.save(task, {
        requestId: 'old-request',
        revision: 0,
        answers: [{ questionId: '1', text: 'EU' }],
      })
    ).rejects.toThrow('request changed');
  });
  expect(refresh).toHaveBeenCalledOnce();
  const latest = {
    ...task,
    questionSet: {
      ...task.questionSet!,
      requestId: 'new-request',
      questions: [{ id: '1', prompt: 'New question?', required: true }],
    },
  };
  state.getUserAttentionSnapshot.mockResolvedValue({
    contextId: 'local',
    complete: true,
    teams: [{ teamName: task.teamName, tasks: [latest] }],
  });
  state.getTask.mockResolvedValueOnce({ id: task.taskId, needsClarification: 'user',
    clarificationRequestId: latest.questionSet!.requestId, clarificationQuestionSet: latest.questionSet, comments: [] });
  let opened: AttentionTaskCandidate | undefined;
  await act(async () => {
    opened = await answers.open(task);
  });
  expect(opened).toMatchObject(latest);
  expect(state.getUserAttentionSnapshot).toHaveBeenCalledWith(task.teamName);
});

it('coalesces duplicate opens and discards a response from an earlier workspace epoch', async () => {
  const root = mount();
  let resolve!: (value: unknown) => void;
  state.getUserAttentionSnapshot.mockReturnValue(
    new Promise((done) => {
      resolve = done;
    })
  );
  let pending!: Promise<AttentionTaskCandidate | undefined>;
  act(() => {
    pending = answers.open(task);
  });
  expect(answers.opening).toBe(true);
  await act(async () => {
    expect(await answers.open(task)).toBeUndefined();
  });
  expect(state.getUserAttentionSnapshot).toHaveBeenCalledOnce();
  state.epoch += 1;
  act(() => root.render(<Harness />));
  expect(answers.opening).toBe(false);
  await act(async () => {
    resolve({
      contextId: 'local',
      complete: true,
      teams: [{ teamName: task.teamName, tasks: [task] }],
    });
    expect(await pending).toBeUndefined();
  });
});

it('does not open stale questions when the authoritative refresh fails', async () => {
  mount();
  state.getUserAttentionSnapshot.mockRejectedValueOnce(new Error('offline'));
  await act(async () => {
    expect(await answers.open(task)).toBeUndefined();
  });
  expect(answers.openError).toBeTruthy();
  expect(answers.opening).toBe(false);
});

it('opens an authoritative task when only another source in the snapshot failed', async () => {
  mount();
  state.getUserAttentionSnapshot.mockResolvedValueOnce({
    contextId: 'local',
    complete: false,
    teams: [{ teamName: task.teamName, tasks: [task], error: 'Messages unavailable' }],
  });
  state.getTask.mockResolvedValueOnce({ id: task.taskId, needsClarification: 'user',
    clarificationRequestId: task.questionSet!.requestId, clarificationQuestionSet: task.questionSet, comments: [] });
  let opened: AttentionTaskCandidate | undefined;
  await act(async () => {
    opened = await answers.open(task);
  });
  expect(opened).toMatchObject(task);
  expect(answers.openError).toBeNull();
});

it('rejects a partial snapshot without an authoritative task instead of opening cached questions', async () => {
  mount();
  state.getUserAttentionSnapshot.mockResolvedValueOnce({
    contextId: 'local',
    complete: false,
    teams: [{ teamName: task.teamName, tasks: [], error: 'Tasks unavailable' }],
  });
  await act(async () => {
    expect(await answers.open(task)).toBeUndefined();
  });
  expect(answers.openError).toBeTruthy();
});

it('reloads a saved disagreement for the current round when reopening', async () => {
  mount();
  const round = { ...task.questionSet!, questions: [{ ...task.questionSet!.questions[0],
    agentResolution: { actor: 'bob', text: 'Agent choice', resolvedAt: '2026-01-01T00:00:00Z' } },
    { id: '2', prompt: 'Still open?', required: true }] };
  state.getUserAttentionSnapshot.mockResolvedValueOnce({ contextId: 'local', complete: true,
    teams: [{ teamName: task.teamName, tasks: [{ ...task, questionSet: round }] }] });
  state.getTask.mockResolvedValueOnce({ id: task.taskId, needsClarification: 'user',
    clarificationRequestId: round.requestId, clarificationQuestionSet: round, comments: [
      { author: 'user', text: 'Use another approach', clarificationDisagreement: { requestId: round.requestId, questionId: '1' } },
      { author: 'user', text: 'Old round', clarificationDisagreement: { requestId: 'older', questionId: '1' } },
    ] });
  await act(async () => {
    const opened = await answers.open(task);
    expect(opened?.priorDisagreements).toEqual({ '1': 'Use another approach' });
  });
});

it('returns the saved disagreement after a conflicting retry', async () => {
  mount();
  const saved = { id: 'saved', author: 'user', text: 'Already saved',
    clarificationDisagreement: { requestId: 'round', questionId: '1' } };
  state.disagreeClarification.mockRejectedValueOnce(new Error('already saved'));
  state.getTask.mockResolvedValueOnce({ id: task.taskId, comments: [saved] });
  await act(async () => expect(await answers.disagree(task, 'round', '1', 'Different')).toEqual(saved));
});

it('does not reopen a question set replaced during the task refresh', async () => {
  mount();
  state.getUserAttentionSnapshot.mockResolvedValueOnce({ contextId: 'local', complete: true,
    teams: [{ teamName: task.teamName, tasks: [task] }] });
  state.getTask.mockResolvedValueOnce({ id: task.taskId, needsClarification: 'user',
    clarificationRequestId: 'new-round', clarificationQuestionSet: { ...task.questionSet!, requestId: 'new-round' } });
  await act(async () => expect((await answers.open(task))?.questionSet).toBeUndefined());
});
