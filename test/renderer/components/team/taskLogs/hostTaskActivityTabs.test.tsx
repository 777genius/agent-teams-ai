import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

import { ExactTaskLogsSection } from '@renderer/components/team/taskLogs/ExactTaskLogsSection';
import { HostTaskActivityIndex } from '@renderer/components/team/taskLogs/HostTaskActivityViews';
import { TaskActivitySection } from '@renderer/components/team/taskLogs/TaskActivitySection';
import { TaskLogStreamSection } from '@renderer/components/team/taskLogs/TaskLogStreamSection';
import { TooltipProvider } from '@renderer/components/ui/tooltip';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { resetTaskResourceTestState, TaskResourceTestHost } from './taskResourceTestHost';
const mocks = vi.hoisted(() => ({
  activity: vi.fn(),
  detail: vi.fn(),
  stream: vi.fn(),
  exact: vi.fn(),
  exactDetail: vi.fn(),
  legacyChunks: vi.fn((_props: { stream: unknown }) => null),
  normalize: vi.fn(() => {
    throw new Error('Host facts must not become transcript chunks');
  }),
}));
vi.mock('@renderer/api', () => ({
  api: {
    teams: {
      getTaskActivity: mocks.activity,
      getTaskActivityDetail: mocks.detail,
      getTaskLogStream: mocks.stream,
      getTaskExactLogSummaries: mocks.exact,
      getTaskExactLogDetail: mocks.exactDetail,
    },
  },
}));
vi.mock('@features/localization/renderer', () => ({
  useAppTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('@features/member-log-stream/renderer', () => ({
  ExecutionLogStreamView: mocks.legacyChunks,
  normalizeExecutionLogStream: mocks.normalize,
}));
const summary = {
  id: 'source/input/original',
  sourceGeneration: 'source-generation-original',
  sessionId: 'source',
  memberId: 'alice-id',
  memberName: 'alice',
  generation: 'original',
  inputId: 'original',
  eventCount: 1,
  messageCount: 0,
  gaps: [],
};
const log = {
  kind: 'host_activity' as const,
  sessionId: 'source',
  memberId: 'alice-id',
  memberName: 'alice',
  generation: 'original',
  taskId: 'task',
  description: 'Captured runtime activity',
  startTime: null,
  durationMs: null,
  messageCount: 0,
  isOngoing: false,
  gaps: ['retention'],
  events: [
    {
      eventId: 'actual-source:3',
      sequence: 3,
      inputId: 'original',
      data: {
        kind: 'tool-result' as const,
        toolRef: 'native-tool',
        content: 'actual exit seven',
        isError: true,
      },
    },
  ],
};
const activity = {
  kind: 'host_task_activity' as const,
  taskId: 'task',
  items: [summary],
  gaps: [],
  historyEvents: [
    {
      id: 'actual-history',
      type: 'status_changed' as const,
      from: 'pending' as const,
      to: 'in_progress' as const,
      timestamp: '2026-10-23T01:00:00Z',
      actor: 'user',
    },
  ],
};
const detail = {
  status: 'ok' as const,
  detail: {
    kind: 'host_task_log_detail' as const,
    id: summary.id,
    taskId: 'task',
    sourceGeneration: summary.sourceGeneration,
    log,
  },
};
const identity = { contextId: 'local', teamName: 'host-team:original', taskId: 'task' };
beforeEach(resetTaskResourceTestState);
afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});
it('original Activity/Stream/Exact surfaces show actual source facts or stale refusal without transcript fabrication', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  mocks.activity.mockResolvedValue(activity);
  mocks.detail.mockResolvedValue(detail);
  mocks.stream.mockResolvedValue({
    kind: 'host_task_log_stream',
    taskId: 'task',
    logs: [log],
    gaps: ['retention'],
  });
  mocks.exact.mockResolvedValue({
    kind: 'host_task_exact_logs',
    taskId: 'task',
    items: [summary],
    gaps: [],
  });
  mocks.exactDetail.mockResolvedValue({ status: 'stale' });
  const node = document.createElement('div'),
    root = createRoot(node);
  document.body.appendChild(node);
  try {
    await act(async () => {
      root.render(
        <TooltipProvider>
          <TaskResourceTestHost identity={identity} kind="activity">
            <TaskActivitySection identity={identity} />
          </TaskResourceTestHost>
        </TooltipProvider>
      );
    });
    expect(node.textContent).toContain('tasks.status.inProgress');
    expect(node.querySelector('pre')).toBeNull();
    await act(async () => {
      node.querySelector<HTMLButtonElement>('[aria-expanded]')!.click();
    });
    expect(mocks.detail).toHaveBeenCalledWith('host-team:original', 'task', summary.id);
    expect(node.textContent).toContain('actual exit seven');
    const taskTrigger = node.querySelector<HTMLButtonElement>('[aria-expanded="true"]')!;
    const taskContent = document.getElementById(taskTrigger.getAttribute('aria-controls')!);
    expect(taskContent).not.toBeNull();
    const memberTrigger = taskContent!.querySelector<HTMLButtonElement>('[aria-expanded="true"]')!;
    const memberContent = document.getElementById(memberTrigger.getAttribute('aria-controls')!);
    expect(memberContent).not.toBeNull();
    expect(memberContent!.textContent).toContain('actual exit seven');
    const failedResult = node.querySelector<HTMLElement>(
      '[data-host-log-event-id="actual-source:3"]'
    )!;
    expect(failedResult.dataset.hostLogIsError).toBe('true');
    expect(
      failedResult.querySelector<HTMLElement>('.base-item-status-dot')?.style.backgroundColor
    ).toBe('#ef4444');
    expect(failedResult.querySelector('[data-host-log-content]')).toBeNull();
    await act(async () => failedResult.querySelector<HTMLElement>('[role="button"]')!.click());
    expect(failedResult.querySelector('[data-host-log-content]')?.textContent).toContain(
      'actual exit seven'
    );
    expect(node.textContent).toContain('hostActivity.partial');
    expect(node.textContent).not.toContain('retention');
    await act(async () => {
      root.render(
        <TooltipProvider>
          <TaskResourceTestHost identity={identity} kind="log-stream">
            <TaskLogStreamSection identity={identity} />
          </TaskResourceTestHost>
        </TooltipProvider>
      );
    });
    expect(node.textContent).toContain('hostActivity.partial');
    await act(async () => {
      node.querySelector<HTMLButtonElement>('[aria-expanded]')!.click();
    });
    expect(node.textContent).toContain('actual exit seven');
    expect(mocks.normalize).not.toHaveBeenCalled();
    expect(mocks.legacyChunks.mock.calls.every((call) => !call[0]?.stream)).toBe(true);
    await act(async () => {
      root.render(
        <TooltipProvider>
          <TaskResourceTestHost identity={identity} kind="exact-summaries">
            <ExactTaskLogsSection identity={identity} />
          </TaskResourceTestHost>
        </TooltipProvider>
      );
    });
    await act(async () => {
      node.querySelector<HTMLButtonElement>('[aria-expanded]')!.click();
    });
    expect(mocks.exactDetail).toHaveBeenCalledWith(
      'host-team:original',
      'task',
      summary.id,
      summary.sourceGeneration
    );
    expect(node.textContent).toContain('hostActivity.changed');
    expect(mocks.exact).toHaveBeenCalledTimes(1);
  } finally {
    await act(async () => root.unmount());
    node.remove();
  }
});
it('an old expanded detail cannot paint after Task/context changes', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let finish!: (value: typeof detail) => void;
  mocks.detail.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    })
  );
  const node = document.createElement('div'),
    root = createRoot(node);
  document.body.appendChild(node);
  try {
    await act(async () => {
      root.render(
        <TooltipProvider>
          <HostTaskActivityIndex teamName="host-team:original" value={activity} mode="activity" />
        </TooltipProvider>
      );
    });
    await act(async () => {
      node.querySelector<HTMLButtonElement>('[aria-expanded]')!.click();
    });
    await act(async () => {
      root.render(
        <TooltipProvider>
          <HostTaskActivityIndex
            teamName="host-team:next"
            value={{ ...activity, taskId: 'other-task' }}
            mode="activity"
          />
        </TooltipProvider>
      );
    });
    await act(async () => finish(detail));
    expect(node.textContent).not.toContain('actual exit seven');
    expect(node.querySelector('[aria-expanded="true"]')).toBeNull();
  } finally {
    await act(async () => root.unmount());
    node.remove();
  }
});

it('closing a shared Task log expander retires its in-flight detail without reopening it', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let finish!: (value: typeof detail) => void;
  mocks.detail.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    })
  );
  mocks.detail.mockResolvedValueOnce(detail);
  const node = document.createElement('div'),
    root = createRoot(node);
  document.body.appendChild(node);
  try {
    await act(async () => {
      root.render(
        <TooltipProvider>
          <HostTaskActivityIndex teamName="host-team:original" value={activity} mode="activity" />
        </TooltipProvider>
      );
    });
    const trigger = node.querySelector<HTMLButtonElement>('[aria-expanded]')!;
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    await act(async () => trigger.click());
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(document.getElementById(trigger.getAttribute('aria-controls')!)?.textContent).toContain(
      'taskActivity.loadingDetails'
    );
    await act(async () => trigger.click());
    await act(async () => finish(detail));
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(node.textContent).not.toContain('actual exit seven');
    await act(async () => trigger.click());
    expect(node.textContent).toContain('actual exit seven');
    expect(mocks.detail).toHaveBeenCalledTimes(2);
    const content = document.getElementById(trigger.getAttribute('aria-controls')!)!;
    const memberTrigger = content.querySelector<HTMLButtonElement>('[aria-expanded="true"]')!;
    await act(async () => memberTrigger.click());
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(node.textContent).not.toContain('actual exit seven');
    expect(mocks.detail).toHaveBeenCalledTimes(2);
  } finally {
    await act(async () => root.unmount());
    node.remove();
  }
});
