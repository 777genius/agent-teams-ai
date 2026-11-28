import React, { act, useEffect, useLayoutEffect } from 'react';
import { createRoot } from 'react-dom/client';

import { createTaskDetailReadEntry, taskDetailKey } from '@features/team-task-detail/core';
import { TaskDetailEditorActivationFeedback } from '@features/team-task-detail/renderer/adapters/TaskDetailEditorActivationFeedback';
import { TaskDetailReadCoordinator } from '@features/team-task-detail/renderer/adapters/TaskDetailReadCoordinator';
import { useTaskDetailEditorHost } from '@features/team-task-detail/renderer/hooks/useTaskDetailEditorHost';
import { useTaskDetailReviewRoute } from '@features/team-task-detail/renderer/hooks/useTaskDetailReviewRoute';
import { useTaskDetailSession } from '@features/team-task-detail/renderer/hooks/useTaskDetailSession';
import { useStore } from '@renderer/store';
import { __resetTeamSliceModuleStateForTests } from '@renderer/store/slices/teamSlice';
import {
  acceptTaskDetailLiveTeamSnapshot,
  captureTaskDetailReadScope,
  invalidateTeamSnapshotResource,
  invalidateTeamTaskFullResource,
} from '@renderer/store/team/taskDetailReadAuthority';
import { invalidateContextScopedRequestEpoch } from '@renderer/store/utils/contextScopedRequestEpoch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { TaskDetailIdentity } from '@features/team-task-detail/contracts';
import type { TaskDetailSessionController } from '@features/team-task-detail/renderer';
import type { TaskComment, TeamSummary, TeamTaskWithKanban, TeamViewSnapshot } from '@shared/types';

const apiMock = vi.hoisted(() => ({
  teams: {
    addTaskComment: vi.fn(),
    getData: vi.fn(),
    getTask: vi.fn(),
    restoreTeam: vi.fn(),
    softDeleteTask: vi.fn(),
  },
}));
vi.mock('@renderer/api', () => ({ api: apiMock, isElectronMode: () => true }));
vi.mock('@renderer/services/draftStorage', () => ({
  draftStorage: {
    loadDraft: vi.fn(async () => null),
    saveDraft: vi.fn(async () => {}),
    deleteDraft: vi.fn(async () => {}),
    cleanupExpired: vi.fn(async () => {}),
  },
}));

const initial = useStore.getState();
const identity: TaskDetailIdentity = { contextId: 'local', teamName: 'TEST-team', taskId: '1' };
const key = taskDetailKey(identity);
const task: TeamTaskWithKanban = { id: '1', subject: 'TEST task', status: 'pending' };
const teamDeletedAt = '2026-10-14T18:00:00.000Z';
const teamSummary: TeamSummary = {
  teamName: identity.teamName,
  displayName: identity.teamName,
  description: 'TEST team',
  memberCount: 0,
  taskCount: 1,
  lastActivity: null,
};
const teamSnapshot: TeamViewSnapshot = {
  teamName: identity.teamName,
  config: { name: identity.teamName },
  tasks: [task],
  members: [],
  kanbanState: { teamName: identity.teamName, reviewers: [], tasks: {} },
  processes: [],
};
const roots: ReturnType<typeof createRoot>[] = [];

function acceptLiveTeamSnapshotFixture(
  teamName: string,
  snapshot: TeamViewSnapshot = {
    ...teamSnapshot,
    teamName,
    config: { ...teamSnapshot.config, name: teamName },
  }
) {
  const existing = useStore.getState();
  if (
    existing.teamByName[teamName]?.deletedAt ||
    existing.teamDataCacheByName[teamName]?.config.deletedAt
  ) {
    return;
  }
  acceptTaskDetailLiveTeamSnapshot(
    captureTaskDetailReadScope(teamName, identity.contextId),
    snapshot
  );
  useStore.setState((state) => ({
    teamByName: {
      ...state.teamByName,
      [teamName]: {
        ...(state.teamByName[teamName] ?? teamSummary),
        teamName,
        displayName: teamName,
      },
    },
    teamDataCacheByName: {
      ...state.teamDataCacheByName,
      [teamName]: snapshot,
    },
  }));
}

function mount(
  surfaceId: string,
  receive: (controller: TaskDetailSessionController) => void,
  taskIdentity = identity
) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  roots.push(root);
  const View = () => {
    const controller = useTaskDetailSession({
      identity: { ...taskIdentity },
      surfaceId,
      currentTask: task,
    });
    useEffect(() => {
      receive(controller);
    }, [controller]);
    return React.createElement(
      'span',
      { 'data-owner': controller.isOwner },
      controller.session.commentText
    );
  };
  root.render(React.createElement(View));
  return root;
}

describe('task session surface and origin integration', () => {
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.clearAllMocks();
    __resetTeamSliceModuleStateForTests();
    useStore.setState(
      {
        ...initial,
        activeContextId: 'local',
        isContextSwitching: false,
        taskDetailById: {
          [key]: {
            ...createTaskDetailReadEntry(identity),
            phase: 'ready',
            full: task,
            loading: false,
          },
        },
        taskDetailSessionById: {},
        teamByName: { [identity.teamName]: teamSummary },
        teamDataCacheByName: { [identity.teamName]: teamSnapshot },
        refreshTeamData: vi.fn(async (teamName: string) => {
          acceptLiveTeamSnapshotFixture(teamName);
        }),
      },
      true
    );
    acceptLiveTeamSnapshotFixture(identity.teamName);
  });
  afterEach(async () => {
    await act(async () => {
      for (const root of roots.splice(0)) root.unmount();
    });
    document.body.innerHTML = '';
    vi.unstubAllGlobals();
  });

  it('refuses retained callbacks after metadata invalidation before a new render', async () => {
    let controller!: TaskDetailSessionController;
    await act(async () => {
      mount('dialog', (value) => {
        controller = value;
      });
    });
    const chip = {
      id: 'TEST-chip',
      filePath: '/TEST/retained.ts',
      fileName: 'retained.ts',
      fromLine: null,
      toLine: null,
      codeText: '',
      language: 'typescript',
    };
    await act(async () => {
      controller.setCommentText('TEST retained draft');
      controller.addCommentChip(chip);
    });
    const retained = controller;
    const before = structuredClone(retained.session);
    const fileReader = vi.fn(() => {
      throw new Error('Unexpected FileReader before current owner authority');
    });
    vi.stubGlobal('FileReader', fileReader);
    invalidateTeamSnapshotResource(identity.contextId, identity.teamName);
    expect(retained.isOwner).toBe(true);
    expect(retained.canEditNow()).toBe(false);
    await act(async () => {
      retained.setCommentText('TEST refused typing');
      retained.addCommentChip({ ...chip, id: 'TEST-refused' });
      retained.removeCommentChip(chip.id);
      retained.setReply({ taskId: identity.taskId, author: 'alice', text: 'TEST refused reply' });
      await retained.addPendingFiles([new File(['TEST'], 'refused.txt', { type: 'text/plain' })]);
      await retained.submitComment();
      useStore.setState((state) => ({ teamDataCacheByName: { ...state.teamDataCacheByName } }));
    });
    expect(controller.isOwner).toBe(false);
    expect(controller.canSubmit).toBe(false);
    expect(controller.session).toEqual(before);
    expect(fileReader).not.toHaveBeenCalled();
    expect(apiMock.teams.addTaskComment).not.toHaveBeenCalled();
    await act(async () => acceptLiveTeamSnapshotFixture(identity.teamName));
    expect(controller.isOwner).toBe(true);
    expect(controller.canEditNow()).toBe(true);
    expect(controller.session.ownerSurfaceId).toBe(before.ownerSurfaceId);
    expect(controller.session.ownerRevision).toBe(before.ownerRevision);
    await act(async () => controller.setCommentText('TEST current owner resumes editing'));
    expect(controller.session.commentText).toBe('TEST current owner resumes editing');
    const current = controller;
    invalidateContextScopedRequestEpoch();
    expect(current.canEditNow()).toBe(false);
    await act(async () => current.setCommentText('TEST stale scope refusal'));
    expect(useStore.getState().taskDetailSessionById[key].commentText).toBe(
      'TEST current owner resumes editing'
    );
  });

  it('retains Host comment ID/payload across actual unmount/reopen and retirement while preserving newer draft edits', async () => {
    const hostIdentity = { ...identity, teamName: 'host-team:TEST-owner' };
    const hostKey = taskDetailKey(hostIdentity);
    acceptLiveTeamSnapshotFixture(hostIdentity.teamName);
    useStore.setState((state) => ({
      taskDetailById: {
        ...state.taskDetailById,
        [hostKey]: {
          ...createTaskDetailReadEntry(hostIdentity),
          phase: 'ready',
          full: task,
          loading: false,
        },
      },
    }));
    apiMock.teams.addTaskComment
      .mockRejectedValueOnce(new Error('TEST lost ACK'))
      .mockResolvedValueOnce({
        id: 'TEST-comment',
        text: 'ORIGINAL',
        author: 'user',
        createdAt: '2026-10-27',
        type: 'regular',
      });
    let first!: TaskDetailSessionController;
    let originalRoot!: ReturnType<typeof createRoot>;
    await act(async () => {
      originalRoot = mount(
        'host-dialog',
        (value) => {
          first = value;
        },
        hostIdentity
      );
    });
    await act(async () => {
      first.setCommentText('ORIGINAL');
    });
    await act(async () => {
      await first.submitComment();
    });
    expect(console.error).toHaveBeenCalledTimes(1);
    expect(vi.mocked(console.error).mock.calls.flat().join(' ')).toBe(
      '[Renderer:unwrapIpc] [team:addTaskComment] TEST lost ACK'
    );
    vi.mocked(console.error).mockClear();
    const originalRequest = structuredClone(apiMock.teams.addTaskComment.mock.calls[0]![2]);
    expect(originalRequest.command).toEqual({
      commandId: expect.any(String),
      idempotencyKey: expect.any(String),
    });
    await act(async () => {
      first.setCommentText('NEWER');
      originalRoot.unmount();
      roots.splice(roots.indexOf(originalRoot), 1);
    });
    useStore
      .getState()
      .retireTaskDetailSessionWork({ contextId: 'local', teamName: hostIdentity.teamName });
    expect(useStore.getState().taskDetailSessionById[hostKey].commentIntent?.request).toEqual(
      originalRequest
    );
    let reopened!: TaskDetailSessionController;
    await act(async () => {
      mount(
        'host-tab',
        (value) => {
          reopened = value;
        },
        hostIdentity
      );
    });
    expect(reopened.isOwner).toBe(true);
    await act(async () => {
      await reopened.submitComment();
    });
    expect(apiMock.teams.addTaskComment).toHaveBeenCalledTimes(2);
    expect(apiMock.teams.addTaskComment.mock.calls[1]![2]).toEqual(originalRequest);
    expect(useStore.getState().taskDetailSessionById[hostKey].commentText).toBe('NEWER');
    expect(useStore.getState().taskDetailSessionById[hostKey].commentIntent).toBeUndefined();
  });

  it('binds a task-scoped user answer to its exact clarification cycle', async () => {
    const requestId = 'cb1a6074-c19f-49f8-8f3f-aa7e2b93515a';
    apiMock.teams.addTaskComment.mockResolvedValue({
      id: 'reply', author: 'user', text: 'Use PostgreSQL',
      createdAt: '2026-11-24T16:00:00Z', type: 'regular',
    } as TaskComment);
    let controller!: TaskDetailSessionController;
    await act(async () => {
      useStore.setState((state) => ({
        taskDetailById: {
          ...state.taskDetailById,
          [key]: {
            ...state.taskDetailById[key],
            full: { ...task, needsClarification: 'user',
              clarificationRequestId: requestId },
          },
        },
      }));
      mount('dialog', (value) => { controller = value; });
    });
    expect(controller.isOwner).toBe(true);
    await act(async () => { controller.setCommentText('Use PostgreSQL'); });
    await act(async () => { await controller.submitComment(); });
    expect(apiMock.teams.addTaskComment).toHaveBeenCalledWith(
      identity.teamName, identity.taskId,
      expect.objectContaining({
        text: 'Use PostgreSQL',
        answerClarificationRequestId: requestId,
      })
    );
  });

  it('keeps a draft bound to clarification A after B appears, without posting or losing text', async () => {
    const cycleA = 'f6282305-a901-4bd9-8760-d49e855bac54';
    const cycleB = '26a92089-0505-42d4-9f1c-4ab9b30c8b8f';
    let controller!: TaskDetailSessionController;
    await act(async () => {
      useStore.setState((state) => ({
        taskDetailById: { ...state.taskDetailById, [key]: {
          ...state.taskDetailById[key],
          full: { ...task, needsClarification: 'user', clarificationRequestId: cycleA },
        } },
      }));
      mount('dialog', (value) => { controller = value; });
    });
    await act(async () => { controller.setCommentText('TEST answer meant for A'); });
    expect(useStore.getState().taskDetailSessionById[key]).toMatchObject({
      commentText: 'TEST answer meant for A',
      answerClarificationRequestId: cycleA,
    });
    await act(async () => {
      useStore.setState((state) => ({
        taskDetailById: { ...state.taskDetailById, [key]: {
          ...state.taskDetailById[key],
          full: { ...task, needsClarification: 'user', clarificationRequestId: cycleB },
        } },
      }));
    });
    await act(async () => { await controller.submitComment(); });
    expect(apiMock.teams.addTaskComment).not.toHaveBeenCalled();
    expect(useStore.getState().taskDetailSessionById[key]).toMatchObject({
      commentText: 'TEST answer meant for A',
      answerClarificationRequestId: cycleA,
      submitPending: false,
    });
    expect(useStore.getState().taskDetailSessionById[key]?.submitError).toContain('clarification changed');

    // Explicitly removing the old text resets the draft identity. Typing a
    // fresh answer captures B; no automatic rebinding of the original text.
    await act(async () => { controller.setCommentText(''); });
    expect(useStore.getState().taskDetailSessionById[key].answerClarificationRequestId)
      .toBeUndefined();
    await act(async () => { controller.setCommentText('TEST new answer for B'); });
    expect(useStore.getState().taskDetailSessionById[key].answerClarificationRequestId).toBe(cycleB);
  });

  it('refreshes same-ID tasks across teams once per identity from root interest', async () => {
    const other = { ...identity, teamName: 'TEST-other-team' };
    const otherKey = taskDetailKey(other);
    const tails = new Map([
      [identity.teamName, 'full tail A'],
      [other.teamName, 'full tail B'],
    ]);
    let fullRefresh: Promise<void> | undefined = undefined;
    apiMock.teams.getTask.mockImplementation(async (teamName: string) => {
      if (teamName === identity.teamName && fullRefresh) await fullRefresh;
      return { ...task, needsClarification: 'user', description: tails.get(teamName) };
    });
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    roots.push(root);
    await act(async () => {
      useStore.setState({ taskDetailById: {} });
      useStore.getState().openTaskDetailTab(identity);
      useStore.getState().openTaskDetailTab(other);
      useStore.getState().setTaskDetailSurfaceInterest('duplicate-dialog', identity);
      root.render(React.createElement(TaskDetailReadCoordinator));
    });
    expect(apiMock.teams.getTask).toHaveBeenCalledTimes(2);
    expect(useStore.getState().taskDetailById[key].full?.description).toBe('full tail A');
    expect(useStore.getState().taskDetailById[otherKey].full?.description).toBe('full tail B');

    let controller!: TaskDetailSessionController;
    await act(async () => {
      mount('duplicate-dialog', value => { controller = value; });
    });
    const mutation = vi.fn(async () => {});
    let finishMetadata!: () => void, finishFull!: () => void;
    const metadata = new Promise<void>(resolve => { finishMetadata = resolve; });
    fullRefresh = new Promise<void>(resolve => { finishFull = resolve; });
    useStore.setState({
      setTaskNeedsClarification: mutation,
      refreshTeamData: vi.fn(async (teamName: string) => {
        if (teamName === identity.teamName) await metadata;
        acceptLiveTeamSnapshotFixture(teamName);
      }),
    });
    tails.set(identity.teamName, 'changed tail A');
    tails.set(other.teamName, 'changed tail B');
    await act(async () => {
      useStore.getState().invalidateTaskDetailTeamSource('local', identity.teamName, '1');
      useStore.getState().invalidateTaskDetailTeamSource('local', other.teamName, '1');
    });
    expect(controller.canEditNow()).toBe(false);
    expect(controller.canResolveClarification).toBe(true);
    await act(async () => {
      controller.resolveClarification();
      controller.resolveClarification();
    });
    expect(mutation).not.toHaveBeenCalled();
    expect(controller.canResolveClarification).toBe(false);
    await act(async () => { finishMetadata(); });
    expect(controller.canEditNow()).toBe(true);
    expect(useStore.getState().taskDetailById[key].loading).toBe(true);
    expect(mutation).not.toHaveBeenCalled();
    await act(async () => { finishFull(); });
    expect(mutation).toHaveBeenCalledTimes(1);
    expect(mutation).toHaveBeenCalledWith(identity.teamName, identity.taskId, null);
    expect(apiMock.teams.getTask).toHaveBeenCalledTimes(4);
    expect(useStore.getState().taskDetailById[key].full?.description).toBe('changed tail A');
    expect(useStore.getState().taskDetailById[otherKey].full?.description).toBe('changed tail B');
    await act(async () => {
      useStore.getState().setTaskDetailSurfaceInterest('duplicate-dialog', null);
      useStore.setState({ selectedProjectId: 'TEST-unrelated-selection' });
    });
    expect(useStore.getState().taskDetailSurfaceInterests).not.toHaveProperty('duplicate-dialog');
    expect(apiMock.teams.getTask).toHaveBeenCalledTimes(4);
  });

  it.each([
    { label: 'same request', before: 'TEST-cycle-A', after: 'TEST-cycle-A', calls: 1 },
    { label: 'replacement request', before: 'TEST-cycle-A', after: 'TEST-cycle-B', calls: 0 },
    { label: 'new request identity', before: undefined, after: 'TEST-cycle-B', calls: 0 },
    { label: 'removed request identity', before: 'TEST-cycle-A', after: undefined, calls: 0 },
    { label: 'legacy request without identity', before: undefined, after: undefined, calls: 1 },
  ])('keeps deferred Resolve bound to its clarification cycle: $label', async ({ before, after, calls }) => {
    const original: TeamTaskWithKanban = {
      ...task,
      needsClarification: 'user',
      ...(before === undefined ? {} : { clarificationRequestId: before }),
    };
    const next: TeamTaskWithKanban = {
      ...task,
      needsClarification: 'user',
      ...(after === undefined ? {} : { clarificationRequestId: after }),
    };
    const mutation = vi.fn(async () => {});
    useStore.setState({ setTaskNeedsClarification: mutation });
    apiMock.teams.getTask.mockReset().mockResolvedValue(original);
    let controller!: TaskDetailSessionController;
    await act(async () => {
      await useStore.getState().ensureTaskDetail(identity);
      mount('TEST-clarification-cycle', (value) => { controller = value; });
    });

    let finish!: (value: TeamTaskWithKanban) => void;
    const pendingRead = new Promise<TeamTaskWithKanban>((resolve) => { finish = resolve; });
    let reading: Promise<void> | undefined;
    apiMock.teams.getTask.mockReturnValueOnce(pendingRead);
    try {
      await act(async () => {
        useStore.getState().invalidateTaskDetailSource(identity);
        reading = useStore.getState().ensureTaskDetail(identity);
      });
      expect(controller.canResolveClarification).toBe(true);
      await act(async () => {
        controller.resolveClarification();
        controller.resolveClarification();
      });
      expect(mutation).not.toHaveBeenCalled();
      expect(controller.canResolveClarification).toBe(false);

      await act(async () => { finish(next); await reading; });
      expect(useStore.getState().taskDetailById[key].full).toEqual(next);
      expect(mutation).toHaveBeenCalledTimes(calls);
      if (calls) expect(mutation).toHaveBeenCalledWith(identity.teamName, identity.taskId, null);

      // A later ordinary read cannot revive the cancelled original Resolve intent.
      apiMock.teams.getTask.mockResolvedValue(next);
      await act(async () => {
        invalidateTeamTaskFullResource(identity);
        await useStore.getState().ensureTaskDetail(identity);
      });
      expect(mutation).toHaveBeenCalledTimes(calls);
    } finally {
      await act(async () => {
        finish(next);
        await reading;
      });
    }
  });

  it.each(['accepted', 'failed'] as const)(
    'joins a successor started before coordinator dispatch and preserves its %s outcome',
    async (outcome) => {
      const pending = () => {
        let resolve!: (value: TeamViewSnapshot) => void;
        let reject!: (error: Error) => void;
        const promise = new Promise<TeamViewSnapshot>((done, fail) => {
          resolve = done;
          reject = fail;
        });
        return { promise, resolve, reject };
      };
      const first = pending();
      const accepted = pending();
      const latest = pending();
      const full = { ...task, description: 'TEST original full read after successor' };
      const failure = 'TEST original joined metadata failed';
      apiMock.teams.getData
        .mockReset()
        .mockReturnValueOnce(first.promise)
        .mockReturnValueOnce(accepted.promise)
        .mockReturnValueOnce(latest.promise);
      apiMock.teams.getTask.mockReset().mockResolvedValueOnce(full);
      useStore.setState({
        selectedTeamName: identity.teamName,
        selectedTeamData: teamSnapshot,
        refreshTeamData: initial.refreshTeamData,
      });
      useStore.getState().setTaskDetailSurfaceInterest('TEST-read-work', identity);
      useStore.getState().setTaskDetailVisibleResourceDemand(
        'TEST-read-work', identity, 'detail', true
      );
      useStore.getState().updateTaskDetailSessionPart(
        identity, 'commentText', 'TEST retained draft'
      );
      const detail = useStore.getState().ensureTaskDetail(identity);
      const refresh = useStore.getState().refreshTeamData(identity.teamName, { withDedup: false });
      let successor: Promise<void> | undefined;
      try {
        first.resolve(teamSnapshot);
        await detail;
        expect(useStore.getState().taskDetailById[key]).toMatchObject({
          full: task,
          loading: false,
          refreshPending: true,
        });
        accepted.resolve(teamSnapshot);
        await refresh;
        const originalCache = useStore.getState().teamDataCacheByName[identity.teamName];
        expect(apiMock.teams.getData).toHaveBeenCalledTimes(2);
        expect(apiMock.teams.getTask).not.toHaveBeenCalled();

        const View = () => {
          useLayoutEffect(() => {
            const before = useStore.getState();
            successor = before.refreshTeamData(identity.teamName, { withDedup: false });
            expect(useStore.getState()).toBe(before);
          }, []);
          return React.createElement(TaskDetailReadCoordinator);
        };
        const host = document.createElement('div');
        document.body.appendChild(host);
        const root = createRoot(host);
        roots.push(root);
        await act(async () => {
          root.render(React.createElement(View));
        });
        expect(successor).toBeDefined();
        expect(apiMock.teams.getData).toHaveBeenCalledTimes(3);
        expect(apiMock.teams.getTask).not.toHaveBeenCalled();
        expect(useStore.getState().taskDetailById[key]).toMatchObject({
          full: task,
          loading: true,
          refreshPending: false,
        });

        await act(async () => {
          if (outcome === 'failed') latest.reject(new Error(failure));
          else latest.resolve(teamSnapshot);
          await successor;
        });
        expect(useStore.getState().teamDataCacheByName[identity.teamName]).toBe(originalCache);
        if (outcome === 'accepted') {
          expect(useStore.getState().taskDetailById[key]).toMatchObject({
            phase: 'ready',
            full,
            loading: false,
            refreshPending: false,
          });
          expect(apiMock.teams.getTask).toHaveBeenCalledTimes(1);
        } else {
          expect(console.error).toHaveBeenCalledTimes(1);
          expect(console.error).toHaveBeenCalledWith(
            '[Renderer:unwrapIpc]', '[team:getData] ' + failure
          );
          vi.mocked(console.error).mockClear();
          vi.mocked(console.warn).mockClear();
          expect(useStore.getState().taskDetailById[key]).toMatchObject({
            phase: 'unavailable',
            full: task,
            loading: false,
            refreshPending: false,
            error: failure,
          });
          await act(async () => {
            useStore.setState({ selectedProjectId: 'TEST-refused-read-observation' });
          });
          expect(apiMock.teams.getTask).not.toHaveBeenCalled();
        }
        expect(useStore.getState().taskDetailSessionById[key].commentText)
          .toBe('TEST retained draft');
        expect(apiMock.teams.getData).toHaveBeenCalledTimes(3);
      } finally {
        first.resolve(teamSnapshot);
        accepted.resolve(teamSnapshot);
        latest.resolve(teamSnapshot);
        await act(async () => {
          await Promise.allSettled([detail, refresh, ...(successor ? [successor] : [])]);
        });
      }
    }
  );

  it('keeps refused reviews and ignores a late confirmation for an older nonce', async () => {
    let first!: (accepted: boolean) => void;
    let second!: (accepted: boolean) => void;
    const openReview = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<boolean>((resolve) => {
            first = resolve;
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise<boolean>((resolve) => {
            second = resolve;
          })
      )
      .mockResolvedValue(true);
    useStore.setState({
      selectTeam: vi.fn(async (teamName: string) => {
        useStore.setState({ selectedTeamName: teamName });
      }),
    });
    useStore.getState().updateTaskDetailSessionPart(identity, 'commentText', 'keep route draft');
    expect(useStore.getState().openTaskDetailReview(identity, { requestOptions: {} })).toBe(true);
    const targetId = useStore.getState().pendingReviewRequest!.targetTeamTabId;
    const firstNonce = useStore.getState().pendingReviewRequest!.nonce;
    const Target = ({ teamName }: { teamName: string }) => {
      useTaskDetailReviewRoute({
        teamName,
        tabId: targetId,
        active: true,
        ready: true,
        openReview,
      });
      return null;
    };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    roots.push(root);
    await act(async () => {
      // TeamDetailView consumes only after its target team data is selected.
      useStore.setState({ selectedTeamName: identity.teamName });
      root.render(
        React.createElement(
          React.Fragment,
          null,
          React.createElement(Target, { teamName: 'TEST-wrong-team' }),
          React.createElement(Target, { teamName: identity.teamName })
        )
      );
    });
    expect(openReview).toHaveBeenCalledTimes(1);
    expect(useStore.getState().pendingReviewRequest?.status).toBe('opening');
    await act(async () => {
      useStore
        .getState()
        .openTaskDetailReview(identity, { filePath: 'next.ts', requestOptions: {} });
    });
    const secondNonce = useStore.getState().pendingReviewRequest!.nonce;
    expect(secondNonce).not.toBe(firstNonce);
    await act(async () => {
      first(true);
    });
    expect(useStore.getState().pendingReviewRequest?.nonce).toBe(secondNonce);
    await act(async () => {
      second(false);
    });
    expect(useStore.getState().pendingReviewRequest?.status).toBe('blocked');
    expect(useStore.getState().pendingReviewRequest?.nonce).toBe(secondNonce);
    await act(async () => {
      useStore.getState().retryPendingTaskDetailReview(secondNonce);
    });
    expect(openReview).toHaveBeenCalledTimes(3);
    expect(useStore.getState().pendingReviewRequest).toBeNull();
    expect(useStore.getState().taskDetailSessionById[key].commentText).toBe('keep route draft');
    await act(async () => {
      useStore.getState().openTaskDetailTab(identity);
      useStore.setState({ setActiveTab: vi.fn() });
      expect(useStore.getState().openTaskDetailReview(identity, { requestOptions: {} })).toBe(
        false
      );
    });
    expect(useStore.getState().pendingReviewRequest).toBeNull();
    expect(useStore.getState().taskDetailReviewActivationFailure?.identity).toEqual(identity);
    useStore
      .getState()
      .closeTaskDetailReviewActivationFailure(
        useStore.getState().taskDetailReviewActivationFailure!.nonce
      );
    expect(useStore.getState().taskDetailReviewActivationFailure).toBeNull();
  });

  it('addresses editor requests to one host and keeps blocked or retired requests inert', async () => {
    const projectPath = '/TEST/editor-project';
    const intent = { projectPath, filePath: `${projectPath}/README.md`, line: 7 };
    const openEditor = vi.fn();
    const wrongEditor = vi.fn();
    const reveal = vi.fn();
    useStore.setState({
      selectTeam: vi.fn(async () => {}),
      editorProjectPath: projectPath,
      editorFileTree: [],
      editorFileTreeLoading: true,
      editorFileTreeError: null,
      revealFileInEditor: reveal,
    });
    expect(useStore.getState().openTaskDetailEditor(identity, intent)).toBe(true);
    const request = useStore.getState().pendingTaskDetailEditorRequest!;
    const Host = ({ wrong = false }: { wrong?: boolean }) => {
      useTaskDetailEditorHost({
        teamName: wrong ? 'TEST-other-team' : identity.teamName,
        tabId: wrong ? 'TEST-other-tab' : request.targetTeamTabId,
        active: true,
        projectPath,
        openEditor: wrong ? wrongEditor : openEditor,
      });
      return null;
    };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    roots.push(root);
    await act(async () => {
      root.render(
        React.createElement(
          React.Fragment,
          null,
          React.createElement(Host),
          React.createElement(Host, { wrong: true })
        )
      );
    });
    expect(openEditor).toHaveBeenCalledTimes(1);
    expect(wrongEditor).not.toHaveBeenCalled();
    expect(reveal).not.toHaveBeenCalled();
    await act(async () => {
      useStore.setState({ editorFileTreeError: 'TEST unavailable' });
    });
    expect(useStore.getState().pendingTaskDetailEditorRequest?.status).toBe('blocked');
    await act(async () => {
      useStore.setState({ editorFileTreeError: null, editorFileTreeLoading: false });
    });
    expect(reveal).not.toHaveBeenCalled();
    await act(async () => {
      expect(useStore.getState().retryPendingTaskDetailEditor(request.nonce)).toBe(true);
    });
    expect(reveal).toHaveBeenCalledExactlyOnceWith(intent.filePath);
    expect(useStore.getState().editorPendingGoToLine).toBe(7);
    expect(useStore.getState().pendingTaskDetailEditorRequest).toBeNull();
    await act(async () => {
      useStore.setState({ editorFileTreeLoading: true });
      useStore.getState().openTaskDetailEditor(identity, intent);
    });
    const retired = useStore.getState().pendingTaskDetailEditorRequest!;
    invalidateContextScopedRequestEpoch();
    expect(useStore.getState().retryPendingTaskDetailEditor(retired.nonce)).toBe(false);
    await act(async () => {
      useStore.setState({ editorFileTreeLoading: false });
    });
    expect(reveal).toHaveBeenCalledTimes(1);
    expect(wrongEditor).not.toHaveBeenCalled();
  });

  it('shows a refused editor activation only in its originating task', async () => {
    const other = { ...identity, taskId: '2' };
    const intent = { projectPath: '/TEST/project', filePath: '/TEST/project/a.ts', line: null };
    useStore.setState({ openTeamTab: vi.fn() });
    expect(useStore.getState().openTaskDetailEditor(identity, intent)).toBe(false);
    const nonce = useStore.getState().taskDetailEditorActivationFailure!.nonce;
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    roots.push(root);
    await act(async () => {
      root.render(
        React.createElement(
          React.Fragment,
          null,
          React.createElement(
            'div',
            { 'data-source': '1' },
            React.createElement(TaskDetailEditorActivationFeedback, { identity, active: true })
          ),
          React.createElement(
            'div',
            { 'data-source': '2' },
            React.createElement(TaskDetailEditorActivationFeedback, {
              identity: other,
              active: true,
            })
          )
        )
      );
    });
    expect(host.querySelector('[data-source="1"] button')).not.toBeNull();
    expect(host.querySelector('[data-source="2"]')?.textContent).toBe('');
    await act(async () => {
      expect(useStore.getState().openTaskDetailEditor(other, intent)).toBe(false);
    });
    expect(useStore.getState().retryTaskDetailEditorActivationFailure(nonce)).toBe(false);
    expect(host.querySelector('[data-source="1"]')?.textContent).toBe('');
    expect(host.querySelector('[data-source="2"] button')).not.toBeNull();
  });

  it('continues a FileReader after dialog unmount and does not read a removed queued file', async () => {
    const readers: DeferredReader[] = [];
    class DeferredReader {
      result: string | null = null;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      readAsDataURL() {
        readers.push(this);
      }
    }
    vi.stubGlobal('FileReader', DeferredReader);
    let source!: TaskDetailSessionController;
    let target!: TaskDetailSessionController;
    let successor!: TaskDetailSessionController;
    let targetRoot!: ReturnType<typeof createRoot>;
    let sourceRoot!: ReturnType<typeof createRoot>;
    await act(async () => {
      sourceRoot = mount('dialog', (value) => {
        source = value;
      });
    });
    let reading!: Promise<void>;
    await act(async () => {
      reading = source.addPendingFiles([
        new File(['hello'], 'keep.txt', { type: 'text/plain' }),
        new File(['world'], 'remove.txt', { type: 'text/plain' }),
      ]);
    });
    expect(source.canSubmit).toBe(false);
    expect(source.session.pendingAttachments.map((file) => file.filename)).toEqual([
      'keep.txt',
      'remove.txt',
    ]);
    await act(async () => {
      expect(source.openInTaskTab()).toBe(true);
    });
    const tabId = useStore.getState().taskDetailSessionById[key].ownerSurfaceId!;
    await act(async () => {
      sourceRoot.unmount();
      roots.splice(roots.indexOf(sourceRoot), 1);
      targetRoot = mount(tabId, (value) => {
        target = value;
      });
    });
    expect(target.isOwner).toBe(true);
    const removed = target.session.pendingAttachments.find(
      (file) => file.filename === 'remove.txt'
    )!;
    await act(async () => {
      target.removePendingAttachment(removed.id);
    });
    await act(async () => {
      readers[0].result = 'data:text/plain;base64,aGVsbG8=';
      readers[0].onload?.();
      await reading;
    });
    expect(readers).toHaveLength(1);
    expect(target.session.pendingAttachments).toMatchObject([
      { filename: 'keep.txt', base64Data: 'aGVsbG8=', size: 5 },
    ]);
    expect(target.session.ownerSurfaceId).toBe(tabId);
    expect(target.session.pendingAttachmentPreparationIds).toEqual([]);
    await act(async () => {
      mount('successor', (value) => {
        successor = value;
      });
    });
    expect(successor.isOwner).toBe(false);
    await act(async () => {
      targetRoot.unmount();
      roots.splice(roots.indexOf(targetRoot), 1);
    });
    expect(successor.isOwner).toBe(true);
  });

  it('rejects edits after delete acceptance while the successor refresh is pending', async () => {
    let controller!: TaskDetailSessionController;
    await act(async () => {
      mount('dialog', (value) => {
        controller = value;
      });
    });
    await act(async () => controller.setCommentText('TEST preserved deletion draft'));
    let finishRefresh!: () => void;
    const refresh = new Promise<void>((resolve) => {
      finishRefresh = resolve;
    });
    apiMock.teams.softDeleteTask.mockResolvedValue(undefined);
    await act(async () => {
      useStore.setState({
        refreshTeamData: vi.fn(() => refresh),
        fetchDeletedTasks: vi.fn(async () => {}),
      });
    });
    let deleting!: Promise<void>;
    await act(async () => {
      deleting = useStore.getState().softDeleteTask(identity.teamName, identity.taskId);
    });
    expect(useStore.getState().refreshTeamData).toHaveBeenCalledTimes(1);
    expect(useStore.getState().taskDetailById[key].full?.status).toBe('pending');
    const canEditAfterDeleteAcceptance = controller.canEditNow();
    await act(async () => {
      finishRefresh();
      await deleting;
    });
    expect(controller.session.commentText).toBe('TEST preserved deletion draft');
    expect(canEditAfterDeleteAcceptance).toBe(false);

    await act(async () => {
      for (const mounted of roots.splice(0)) mounted.unmount();
    });
    for (const cause of [
      'deletion', 'owner', 'context', 'team-epoch', 'invalidation', 'successor',
      'failure', 'clarification', 'disabled', 'unmount',
    ] as const) {
      __resetTeamSliceModuleStateForTests();
      const clarified: TeamTaskWithKanban = { ...task, needsClarification: 'user' };
      const mutation = vi.fn(async () => {});
      apiMock.teams.getTask.mockReset().mockResolvedValue(clarified);
      useStore.setState({
        ...initial, activeContextId: identity.contextId, isContextSwitching: false,
        taskDetailById: {}, taskDetailSessionById: {}, taskDetailSurfaceInterests: {},
        teamByName: { [identity.teamName]: teamSummary },
        teamDataCacheByName: { [identity.teamName]: teamSnapshot },
        setTaskNeedsClarification: mutation,
        refreshTeamData: vi.fn(async (teamName: string) => { acceptLiveTeamSnapshotFixture(teamName); }),
      }, true);
      acceptLiveTeamSnapshotFixture(identity.teamName);
      await act(async () => { await useStore.getState().ensureTaskDetail(identity); });
      let current!: TaskDetailSessionController;
      let enabled = true;
      const View = () => {
        const value = useTaskDetailSession({ identity, surfaceId: 'TEST-clarification', currentTask: clarified, enabled });
        useEffect(() => { current = value; }, [value]);
        return null;
      };
      const host = document.createElement('div'); document.body.appendChild(host);
      const activeRoot = createRoot(host); roots.push(activeRoot);
      let finish!: (value: TeamTaskWithKanban) => void, fail!: (error: Error) => void;
      const pendingRead = new Promise<TeamTaskWithKanban>((resolve, reject) => { finish = resolve; fail = reject; });
      let reading: Promise<void> | undefined, successor: Promise<void> | undefined;
      try {
        await act(async () => { activeRoot.render(React.createElement(View)); });
        apiMock.teams.getTask.mockReturnValueOnce(pendingRead);
        await act(async () => {
          useStore.getState().invalidateTaskDetailSource(identity);
          reading = useStore.getState().ensureTaskDetail(identity);
        });
        expect(current.canResolveClarification, cause).toBe(true);
        const originalResolve = current.resolveClarification;
        await act(async () => {
          current.resolveClarification();
          current.resolveClarification();
        });
        expect(mutation, cause).not.toHaveBeenCalled();
        expect(current.canResolveClarification, cause).toBe(false);
        await act(async () => {
          const state = useStore.getState();
          if (cause === 'deletion') state.setTaskDetailDeletionIntent(identity, 'deleting',
            captureTaskDetailReadScope(identity.teamName, identity.contextId));
          if (cause === 'owner') state.transferTaskDetailOwner(identity, 'TEST-clarification',
            'TEST-successor', current.session.ownerRevision);
          if (cause === 'context') {
            invalidateContextScopedRequestEpoch();
            useStore.setState({ activeContextId: 'TEST-other-context' });
          }
          if (cause === 'team-epoch') state.clearDeletedTeamLocalState(identity.teamName);
          if (cause === 'invalidation') state.invalidateTaskDetailSource(identity);
          if (cause === 'successor') {
            invalidateTeamTaskFullResource(identity);
            successor = state.ensureTaskDetail(identity);
          }
          if (cause === 'clarification') useStore.setState(currentState => ({
            taskDetailById: { ...currentState.taskDetailById,
              [key]: { ...currentState.taskDetailById[key], full: { ...clarified, needsClarification: 'lead' } } },
          }));
          if (cause === 'disabled') {
            enabled = false; activeRoot.render(React.createElement(View));
          }
          if (cause === 'unmount') {
            activeRoot.unmount(); roots.splice(roots.indexOf(activeRoot), 1);
          }
        });
        await act(async () => {
          if (cause === 'failure') fail(new Error('TEST clarification read failure'));
          else finish(clarified);
          await reading; await successor;
        });
        expect(mutation, cause).not.toHaveBeenCalled();
        if (cause === 'failure') {
          expect(console.error).toHaveBeenCalledTimes(1);
          expect(vi.mocked(console.error).mock.calls.flat().join(' ')).toContain('TEST clarification read failure');
          vi.mocked(console.error).mockClear();
        }
        // A later ordinary ready read cannot revive the cancelled user intent.
        await act(async () => {
          if (cause === 'context') invalidateContextScopedRequestEpoch();
          useStore.setState({
            activeContextId: identity.contextId, isContextSwitching: false,
            teamByName: { [identity.teamName]: teamSummary },
            teamDataCacheByName: { [identity.teamName]: teamSnapshot },
          });
          acceptLiveTeamSnapshotFixture(identity.teamName);
          const state = useStore.getState();
          state.setTaskDetailDeletionIntent(identity, null,
            captureTaskDetailReadScope(identity.teamName, identity.contextId));
          if (cause === 'owner') state.transferTaskDetailOwner(identity, 'TEST-successor',
            'TEST-clarification', state.taskDetailSessionById[key].ownerRevision);
          if (cause === 'disabled') {
            enabled = true; activeRoot.render(React.createElement(View));
          }
          await state.ensureTaskDetail(identity);
        });
        expect(useStore.getState().taskDetailById[key].phase, cause).toBe('ready');
        if (cause === 'disabled' || cause === 'unmount') await act(async () => { originalResolve(); });
        expect(apiMock.teams.getTask, cause).toHaveBeenCalledTimes(cause === 'successor' ? 4 : 3);
        expect(mutation, cause).not.toHaveBeenCalled();
      } finally {
        await act(async () => {
          if (roots.includes(activeRoot)) {
            activeRoot.unmount(); roots.splice(roots.indexOf(activeRoot), 1);
          }
          finish(clarified);
          await reading; await successor;
        });
      }
    }
  });

  it('finishes a selected file in its own draft across context changes and honors removal', async () => {
    const readers: { result: string | null; onload: (() => void) | null }[] = [];
    class DeferredReader {
      result: string | null = null;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      readAsDataURL() {
        readers.push(this);
      }
    }
    vi.stubGlobal('FileReader', DeferredReader);
    let controller!: TaskDetailSessionController;
    await act(async () => {
      mount('dialog', (value) => {
        controller = value;
      });
    });
    let reading!: Promise<void>;
    await act(async () => {
      reading = controller.addPendingFiles([
        new File(['hello'], 'keep.txt', { type: 'text/plain' }),
        new File(['world'], 'remove.txt', { type: 'text/plain' }),
      ]);
    });
    await act(async () => {
      controller.removePendingAttachment(controller.session.pendingAttachments[1].id);
      useStore.getState().retireTaskDetailSessionWork();
      invalidateContextScopedRequestEpoch();
      useStore.setState({ activeContextId: 'TEST-context-B' });
    });
    await act(async () => {
      readers[0].result = 'data:text/plain;base64,aGVsbG8=';
      readers[0].onload?.();
      await reading;
      invalidateContextScopedRequestEpoch();
      useStore.setState({ activeContextId: identity.contextId });
    });
    expect(controller.session.pendingAttachments).toMatchObject([
      {
        filename: 'keep.txt',
        base64Data: 'aGVsbG8=',
        previewUrl: 'data:text/plain;base64,aGVsbG8=',
      },
    ]);
    expect(controller.session.pendingAttachmentPreparationIds).toEqual([]);
    expect(readers).toHaveLength(1);
    expect(apiMock.teams.addTaskComment).not.toHaveBeenCalled();
  });

  it('makes deleted-team task details unavailable while preserving drafts and the other team', async () => {
    let controller!: TaskDetailSessionController;
    const other = { ...identity, teamName: 'TEST-independent-team' };
    const otherKey = taskDetailKey(other);
    await act(async () => {
      mount('dialog', (value) => {
        controller = value;
      });
      useStore.setState((state) => ({
        taskDetailById: {
          ...state.taskDetailById,
          [otherKey]: { ...createTaskDetailReadEntry(other), phase: 'ready', full: task },
        },
      }));
    });
    await act(async () => {
      controller.setCommentText('TEST draft survives unavailable team');
      useStore.setState({
        teamByName: {
          [identity.teamName]: { ...teamSummary, deletedAt: teamDeletedAt },
        },
        teamDataCacheByName: {
          [identity.teamName]: {
            ...teamSnapshot,
            config: { ...teamSnapshot.config, deletedAt: teamDeletedAt },
          },
        },
      });
      useStore.getState().clearDeletedTeamLocalState(identity.teamName);
    });
    // Soft-deleting a team retains its physical task JSON. A successor full
    // read must not turn that retained task back into an editable live task.
    apiMock.teams.getTask.mockResolvedValue({ ...task });
    await act(async () => {
      await useStore.getState().ensureTaskDetail(identity);
    });
    expect(controller.session.commentText).toBe('TEST draft survives unavailable team');
    expect(useStore.getState().taskDetailById[otherKey].phase).toBe('ready');
    expect(useStore.getState().taskDetailById[key].phase).toBe('unavailable');
    expect(controller.canEditNow()).toBe(false);
    expect(apiMock.teams.addTaskComment).not.toHaveBeenCalled();

    await act(async () => {
      useStore.setState({ taskDetailById: {} });
      await useStore.getState().ensureTaskDetail(identity);
    });
    expect(useStore.getState().taskDetailById[key].phase).toBe('unavailable');
    expect(controller.canEditNow()).toBe(false);
    expect(apiMock.teams.getTask).not.toHaveBeenCalled();

    apiMock.teams.restoreTeam.mockResolvedValue(undefined);
    useStore.setState({
      refreshTeamData: vi.fn(async () => {
        useStore.setState({
          teamByName: { [identity.teamName]: teamSummary },
          teamDataCacheByName: { [identity.teamName]: teamSnapshot },
        });
        acceptLiveTeamSnapshotFixture(identity.teamName);
      }),
      fetchTeams: vi.fn(async () => {}),
      fetchAllTasks: vi.fn(async () => {}),
    });
    await act(async () => {
      await useStore.getState().restoreTeam(identity.teamName);
      await useStore.getState().ensureTaskDetail(identity);
    });
    expect(apiMock.teams.restoreTeam).toHaveBeenCalledWith(identity.teamName);
    expect(apiMock.teams.getTask).toHaveBeenCalledTimes(1);
    expect(useStore.getState().taskDetailById[key].phase).toBe('ready');
    expect(controller.session.commentText).toBe('TEST draft survives unavailable team');
    expect(controller.canEditNow()).toBe(true);
  });

  it.each(['success', 'failure'] as const)(
    'retires a pending submit after a same-team epoch reset before its late %s',
    async (outcome) => {
      let controller!: TaskDetailSessionController;
      await act(async () => {
        mount('dialog', (value) => {
          controller = value;
        });
      });
      await act(async () => controller.setCommentText('TEST draft survives team reset'));
      const other = { ...identity, teamName: 'TEST-independent-team' };
      const otherKey = taskDetailKey(other);
      await act(async () => {
        useStore.setState((state) => ({
          taskDetailById: {
            ...state.taskDetailById,
            [otherKey]: {
              ...createTaskDetailReadEntry(other),
              phase: 'ready',
              full: task,
              loading: false,
            },
          },
        }));
        useStore.getState().updateTaskDetailSessionPart(other, 'commentText', 'TEST B independent');
        useStore.getState().beginTaskDetailSubmitSession(other);
      });
      let resolve!: (comment: TaskComment) => void;
      let reject!: (error: Error) => void;
      apiMock.teams.addTaskComment.mockReturnValue(
        new Promise<TaskComment>((accept, fail) => {
          resolve = accept;
          reject = fail;
        })
      );
      let submitting!: Promise<void>;
      await act(async () => {
        submitting = controller.submitComment();
      });
      expect(useStore.getState().taskDetailSessionById[key].submitPending).toBe(true);
      await act(async () => {
        useStore.getState().clearDeletedTeamLocalState(identity.teamName);
      });
      await act(async () => {
        if (outcome === 'failure') reject(new Error('TEST retired request failure'));
        else
          resolve({
            id: 'retired-comment',
            author: 'user',
            text: 'TEST draft survives team reset',
            createdAt: '2026-10-14T00:00:00Z',
            type: 'regular',
          });
        await submitting;
      });
      if (outcome === 'failure') {
        expect(console.error).toHaveBeenCalledTimes(1);
        expect(vi.mocked(console.error).mock.calls.flat().join(' ')).toBe(
          '[Renderer:unwrapIpc] [team:addTaskComment] TEST retired request failure'
        );
        vi.mocked(console.error).mockClear();
      }
      expect(useStore.getState().taskDetailSessionById[key]).toMatchObject({
        commentText: 'TEST draft survives team reset',
        submitPending: false,
        submitError: null,
      });
      expect(useStore.getState().taskDetailSessionById[otherKey]).toMatchObject({
        commentText: 'TEST B independent',
        submitPending: true,
      });
      expect(useStore.getState().refreshTeamData).not.toHaveBeenCalled();
      expect(apiMock.teams.addTaskComment).toHaveBeenCalledTimes(1);
      // A retained ready DTO cannot restore a deleted team's permissions.
      await act(async () => {
        useStore.setState((state) => ({
          taskDetailById: {
            ...state.taskDetailById,
            [key]: { ...createTaskDetailReadEntry(identity), phase: 'ready', full: task },
          },
        }));
      });
      expect(controller.canSubmit).toBe(false);
      apiMock.teams.restoreTeam.mockResolvedValue(undefined);
      apiMock.teams.getTask.mockResolvedValue({ ...task });
      useStore.setState({
        refreshTeamData: vi.fn(async () => {
          useStore.setState({
            teamByName: { [identity.teamName]: teamSummary },
            teamDataCacheByName: { [identity.teamName]: teamSnapshot },
          });
          acceptLiveTeamSnapshotFixture(identity.teamName);
        }),
        fetchTeams: vi.fn(async () => {}),
        fetchAllTasks: vi.fn(async () => {}),
      });
      await act(async () => {
        await useStore.getState().restoreTeam(identity.teamName);
        await useStore.getState().ensureTaskDetail(identity);
      });
      expect(apiMock.teams.restoreTeam).toHaveBeenCalledWith(identity.teamName);
      expect(apiMock.teams.getTask).toHaveBeenCalledTimes(1);
      expect(controller.canSubmit).toBe(true);
    }
  );

  it('keeps a refused handoff and prevents a late submit from changing another context', async () => {
    let source!: TaskDetailSessionController;
    let peer!: TaskDetailSessionController;
    await act(async () => {
      mount('dialog', (value) => {
        source = value;
      });
      mount('peer', (value) => {
        peer = value;
      });
    });
    expect(source.isOwner).toBe(true);
    expect(peer.isOwner).toBe(false);
    await act(async () => {
      source.setCommentText('keep A');
      peer.setCommentText('wrong peer');
    });
    let ordinaryTabId!: string;
    let targetTabId!: string;
    await act(async () => {
      useStore.getState().openTab({ type: 'settings', label: 'TEST settings' });
      ordinaryTabId = useStore.getState().activeTabId!;
      targetTabId = useStore.getState().openTaskDetailTab(identity)!.tabId;
      useStore.getState().setActiveTab(ordinaryTabId);
      useStore.setState({ setActiveTab: vi.fn() });
    });
    await act(async () => {
      expect(source.openInTaskTab()).toBe(false);
    });
    expect(useStore.getState().taskDetailSessionById[key].ownerSurfaceId).toBe('dialog');
    expect(useStore.getState().taskDetailSessionById[key].commentText).toBe('keep A');
    expect(targetTabId).not.toBe(ordinaryTabId);

    let finish!: (comment: TaskComment) => void;
    apiMock.teams.addTaskComment.mockReturnValue(
      new Promise<TaskComment>((resolve) => {
        finish = resolve;
      })
    );
    let submitting!: Promise<void>;
    await act(async () => {
      submitting = source.submitComment();
    });
    const other = { ...identity, contextId: 'remote-test' };
    const otherKey = taskDetailKey(other);
    await act(async () => {
      useStore.getState().retireTaskDetailSessionWork();
      invalidateContextScopedRequestEpoch();
      useStore.setState({ activeContextId: other.contextId });
      useStore.getState().updateTaskDetailSessionPart(other, 'commentText', 'keep B');
      useStore.getState().beginTaskDetailSubmitSession(other);
      useStore.setState({ addingComment: true, addCommentError: 'B error' });
    });
    await act(async () => {
      finish({
        id: 'comment-1',
        author: 'user',
        text: 'keep A',
        createdAt: '2026-10-14T00:00:00Z',
        type: 'regular',
      });
      await submitting;
    });
    const state = useStore.getState();
    expect(state.taskDetailSessionById[otherKey]).toMatchObject({
      commentText: 'keep B',
      submitPending: true,
    });
    expect(state.taskDetailSessionById[key]).toMatchObject({
      commentText: 'keep A',
      submitPending: false,
    });
    expect(state.addingComment).toBe(true);
    expect(state.addCommentError).toBe('B error');
    expect(state.refreshTeamData).not.toHaveBeenCalled();
  });
});
