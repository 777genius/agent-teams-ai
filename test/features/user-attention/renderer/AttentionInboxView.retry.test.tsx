import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import { AttentionInboxView } from '@features/user-attention/renderer/ui/AttentionInboxView';
import { requestQuestionsView } from '@features/user-attention/renderer/hooks/questionNavigation';
import { expect, it, vi } from 'vitest';

import type { AttentionTaskCandidate } from '@features/user-attention/contracts';

const state = vi.hoisted(() => ({
  activeContextId: 'local',
  refresh: vi.fn(),
  getUserAttentionSnapshot: vi.fn(),
  getTask: vi.fn(),
  onOpenTask: vi.fn(),
}));
vi.mock('@renderer/api', () => ({
  api: {
    getUserAttentionSnapshot: state.getUserAttentionSnapshot,
    saveClarificationAnswers: vi.fn(),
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
  captureContextScopedRequestEpoch: () => 0,
  isContextScopedRequestEpochCurrent: (epoch: number) => epoch === 0,
  subscribeContextScopedRequestEpoch: () => () => undefined,
}));
vi.mock('@features/localization/renderer', () => ({
  useAppTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('@features/user-attention/renderer/hooks/useAttentionInbox', () => ({
  useAttentionInbox: () => ({
    model: null,
    loading: false,
    error: null,
    supported: true,
    refresh: state.refresh,
  }),
}));
vi.mock('@features/user-attention/renderer/hooks/useAttentionInboxNavigation', () => ({
  useAttentionInboxNavigation: () => ({
    onOpenTask: state.onOpenTask,
    onOpenChat: vi.fn(),
    onOpenFull: vi.fn(),
  }),
}));
vi.mock('@features/user-attention/renderer/ui/AttentionInboxPanel', () => ({
  AttentionInboxPanel: ({
    error,
    onOpenTask,
    onRetry,
  }: {
    error: string | null;
    onOpenTask: (task: AttentionTaskCandidate) => void;
    onRetry: () => void;
  }) => (
    <div>
      <button
        type="button"
        onClick={() =>
          onOpenTask({
            teamName: 'test-team',
            teamDisplayName: 'Builders',
            taskId: 'scope',
            subject: 'Scope',
            requestedAt: null,
            questionSet: {
              requestId: 'request',
              revision: 0,
              requestedBy: 'lead',
              questions: [{ id: '1', prompt: 'Region?', required: true }],
            },
          })
        }
      >
        Open questions
      </button>
      {error && (
        <p role="alert">
          Unable to load{' '}
          <button type="button" onClick={onRetry}>
            Retry
          </button>
        </p>
      )}
    </div>
  ),
}));

vi.mock('@features/user-attention/renderer/ui/ClarificationQuestionsDialog', () => ({
  ClarificationQuestionsDialog: () => <span data-testid="question-dialog">Questions open</span>,
}));

it('opens a requested task only in the targeted Attention tab', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const task: AttentionTaskCandidate = { teamName: 'test-team', teamDisplayName: 'Builders',
    taskId: 'scope', subject: 'Scope', requestedAt: null, questionSet: {
      requestId: 'request', revision: 0, requestedBy: 'lead',
      questions: [{ id: '1', prompt: 'Region?', required: true }],
    } };
  state.getUserAttentionSnapshot.mockResolvedValue({ contextId: 'local', complete: true,
    teams: [{ teamName: task.teamName, tasks: [task] }] });
  state.getTask.mockResolvedValue({ id: task.taskId, needsClarification: 'user',
    clarificationRequestId: task.questionSet!.requestId, clarificationQuestionSet: task.questionSet, comments: [] });
  try {
    act(() => root.render(<><div data-testid="pane-a"><AttentionInboxView tabId="tab-a" /></div>
      <div data-testid="pane-b"><AttentionInboxView tabId="tab-b" /></div></>));
    await act(async () => { requestQuestionsView('local', 'tab-b', task); await Promise.resolve(); });
    expect(state.getUserAttentionSnapshot).toHaveBeenCalledOnce();
    expect(host.querySelector('[data-testid="pane-a"] [data-testid="question-dialog"]')).toBeNull();
    expect(host.querySelector('[data-testid="pane-b"] [data-testid="question-dialog"]')).not.toBeNull();
  } finally { act(() => root.unmount()); host.remove(); vi.resetAllMocks(); vi.unstubAllGlobals(); }
});

it('clears a failed question-load alert and reconciles the inbox when its Retry action is clicked', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  state.getUserAttentionSnapshot.mockRejectedValueOnce(new Error('Offline'));
  try {
    act(() => root.render(<AttentionInboxView />));
    await act(async () => {
      host.querySelector<HTMLButtonElement>('button')?.click();
      await Promise.resolve();
    });
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
    const priorRefreshes = state.refresh.mock.calls.length;
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[role="alert"] button')?.click();
      await Promise.resolve();
    });
    expect(state.refresh).toHaveBeenCalledTimes(priorRefreshes + 1);
    expect(host.querySelector('[role="alert"]')).toBeNull();
  } finally {
    act(() => root.unmount());
    host.remove();
    vi.resetAllMocks();
    vi.unstubAllGlobals();
  }
});

it('does not open a late question after leaving and returning to the tab', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  let resolveSnapshot!: (value: unknown) => void;
  state.getUserAttentionSnapshot.mockImplementationOnce(() => new Promise((resolve) => { resolveSnapshot = resolve; }));
  const task: AttentionTaskCandidate = { teamName: 'test-team', teamDisplayName: 'Builders',
    taskId: 'scope', subject: 'Scope', requestedAt: null, questionSet: {
      requestId: 'request', revision: 0, requestedBy: 'lead',
      questions: [{ id: '1', prompt: 'Region?', required: true }],
    } };
  state.getTask.mockResolvedValue({ id: task.taskId, needsClarification: 'user',
    clarificationRequestId: 'request', clarificationQuestionSet: task.questionSet, comments: [] });
  try {
    act(() => root.render(<AttentionInboxView tabId="tab-a" isActive />));
    act(() => host.querySelector<HTMLButtonElement>('button')!.click());
    act(() => root.render(<AttentionInboxView tabId="tab-a" isActive={false} />));
    act(() => root.render(<AttentionInboxView tabId="tab-a" isActive />));
    await act(async () => {
      resolveSnapshot({ contextId: 'local', complete: true, teams: [{ teamName: task.teamName, tasks: [task] }] });
      await Promise.resolve();
    });
    expect(host.querySelector('[data-testid="question-dialog"]')).toBeNull();
  } finally { act(() => root.unmount()); host.remove(); vi.resetAllMocks(); vi.unstubAllGlobals(); }
});


it('does not navigate after its Attention tab is closed during a question load', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  let resolveSnapshot!: (value: unknown) => void;
  state.getUserAttentionSnapshot.mockImplementationOnce(() => new Promise((resolve) => { resolveSnapshot = resolve; }));
  try {
    act(() => root.render(<AttentionInboxView tabId="tab-a" />));
    act(() => host.querySelector<HTMLButtonElement>('button')!.click());
    act(() => root.unmount());
    await act(async () => {
      resolveSnapshot({ contextId: 'local', complete: true, teams: [{ teamName: 'test-team', tasks: [] }] });
      await Promise.resolve();
    });
    expect(state.onOpenTask).not.toHaveBeenCalled();
  } finally { host.remove(); vi.resetAllMocks(); vi.unstubAllGlobals(); }
});

it('opens the same task after a tab round trip even when the first load is still pending', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  let resolveOld!: (value: unknown) => void;
  let resolveNew!: (value: unknown) => void;
  state.getUserAttentionSnapshot.mockReturnValueOnce(new Promise((done) => { resolveOld = done; }))
    .mockReturnValueOnce(new Promise((done) => { resolveNew = done; }));
  const task: AttentionTaskCandidate = { teamName: 'test-team', teamDisplayName: 'Builders',
    taskId: 'scope', subject: 'Scope', requestedAt: null, questionSet: {
      requestId: 'request', revision: 0, requestedBy: 'lead', questions: [{ id: '1', prompt: 'Region?', required: true }],
    } };
  state.getTask.mockResolvedValue({ id: task.taskId, needsClarification: 'user', clarificationRequestId: 'request',
    clarificationQuestionSet: task.questionSet, comments: [] });
  try {
    act(() => root.render(<AttentionInboxView tabId="tab-a" isActive />));
    act(() => host.querySelector<HTMLButtonElement>('button')!.click());
    act(() => root.render(<AttentionInboxView tabId="tab-a" isActive={false} />));
    act(() => root.render(<AttentionInboxView tabId="tab-a" isActive />));
    act(() => host.querySelector<HTMLButtonElement>('button')!.click());
    await act(async () => { resolveNew({ contextId: 'local', complete: true, teams: [{ teamName: task.teamName, tasks: [task] }] }); await Promise.resolve(); });
    expect(host.querySelector('[data-testid="question-dialog"]')).not.toBeNull();
    await act(async () => { resolveOld({ contextId: 'local', complete: true, teams: [{ teamName: task.teamName, tasks: [task] }] }); await Promise.resolve(); });
    expect(host.querySelectorAll('[data-testid="question-dialog"]')).toHaveLength(1);
  } finally { act(() => root.unmount()); host.remove(); vi.resetAllMocks(); vi.unstubAllGlobals(); }
});
