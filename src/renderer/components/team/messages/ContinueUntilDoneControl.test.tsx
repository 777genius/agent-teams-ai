import { act } from 'react';
import { createRoot } from 'react-dom/client';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AutonomousGoalStatus } from '@features/agent-backend/contracts';

const harness = vi.hoisted(() => ({
  invoke: vi.fn(),
  refresh: vi.fn(),
  state: {
    activeContextId: 'TEST-context',
    isContextSwitching: false,
    selectedTeamName: 'host-team:TEST-handle',
    selectedTeamError: null as string | null,
  },
}));
vi.mock('@renderer/api', () => ({ api: { agentBackend: { invoke: harness.invoke } } }));
vi.mock('@features/agent-backend/renderer', async () => ({
  controlAutonomousGoal: (await import('@features/agent-backend/renderer/controlAutonomousGoal'))
    .controlAutonomousGoal,
}));
vi.mock('@renderer/store', () => ({
  useStore: { getState: () => ({ ...harness.state, refreshTeamData: harness.refresh }) },
}));
// Real English catalog: a missing key fails the test instead of rendering a raw key path.
vi.mock('@features/localization/renderer', async () => {
  const team = (await import('@features/localization/renderer/locales/en/team.json')).default;
  const t = (key: string, values: Record<string, unknown> = {}) => {
    const text = key
      .split('.')
      .reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], team);
    if (typeof text !== 'string') throw new Error(`Missing English text: ${key}`);
    return text.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(values[name]));
  };
  return { useAppTranslation: () => ({ t }) };
});

import { AutonomousGoalStatusNotice } from './ContinueUntilDoneControl';

const goal: AutonomousGoalStatus = {
  goalId: 'TEST-goal',
  revision: 3,
  disposition: 'active',
  startedAt: '2026-11-27T08:00:00.000Z',
  deadlineAt: '2026-11-27T20:00:00.000Z',
  attemptLimit: 100,
  attemptsUsed: 4,
};

function render(shown: AutonomousGoalStatus = goal) {
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  act(() =>
    root.render(<AutonomousGoalStatusNotice teamName="host-team:TEST-handle" goal={shown} />)
  );
  return { host, root };
}
function buttons(host: HTMLElement) {
  return [...host.querySelectorAll('button')].map((candidate) => candidate.textContent);
}
function button(host: HTMLElement, text: string) {
  const found = [...host.querySelectorAll('button')].find(
    (candidate) => candidate.textContent === text
  );
  if (!found) throw new Error(`Missing button: ${text}`);
  return found;
}

describe('original continuation controls', () => {
  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    harness.state.selectedTeamName = 'host-team:TEST-handle';
    harness.state.selectedTeamError = null;
    harness.state.isContextSwitching = false;
    harness.invoke
      .mockReset()
      .mockResolvedValue({ ok: true, value: { ...goal, disposition: 'stopped' } });
    harness.refresh.mockReset().mockResolvedValue(undefined);
  });
  afterEach(() => {
    document.body.replaceChildren();
    vi.unstubAllGlobals();
  });

  it('checks the same original control after a lost reply without creating another command', async () => {
    harness.invoke.mockRejectedValueOnce(new Error('Lost reply'));
    const { host, root } = render();
    try {
      await act(async () => button(host, 'Stop continuation').click());
      expect(harness.invoke).toHaveBeenCalledTimes(1);
      expect(button(host, 'Stop continuation').disabled).toBe(true);
      expect(host.textContent).toContain('The change is not confirmed');
      await act(async () => button(host, 'Check original request').click());
      expect(harness.invoke).toHaveBeenCalledTimes(2);
      expect(harness.invoke.mock.calls[1]).toEqual(harness.invoke.mock.calls[0]);
      expect(harness.invoke.mock.calls[0]?.[0]).toMatchObject({
        handle: { handleId: 'TEST-handle' },
        operation: 'goal.control',
        payload: { goalId: 'TEST-goal', expectedRevision: 3, action: 'stop' },
      });
      expect(harness.refresh).toHaveBeenCalledTimes(1);
      expect(host.querySelector('[role="alert"]')).toBeNull();
    } finally {
      act(() => root.unmount());
    }
  });

  it('keeps an applied change distinct from a failed status refresh and allows a read-only retry', async () => {
    harness.refresh.mockRejectedValueOnce(new Error('Read unavailable'));
    const { host, root } = render();
    try {
      await act(async () => button(host, 'Stop continuation').click());
      expect(host.textContent).toContain('The change was applied');
      expect(host.textContent).not.toContain('Check original request');
      await act(async () => button(host, 'Refresh status').click());
      expect(harness.invoke).toHaveBeenCalledTimes(1);
      expect(harness.refresh).toHaveBeenCalledTimes(2);
      expect(button(host, 'Stop continuation').disabled).toBe(false);
    } finally {
      act(() => root.unmount());
    }
  });

  it('refreshes a known refusal before accepting another explicit change', async () => {
    harness.invoke.mockResolvedValueOnce({ ok: false, code: 'conflict', outcome: 'rejected' });
    const { host, root } = render();
    try {
      await act(async () => button(host, 'Stop continuation').click());
      expect(host.textContent).toContain('The change could not be applied');
      expect(host.textContent).not.toContain('Check original request');
      await act(async () => button(host, 'Refresh status').click());
      expect(harness.invoke).toHaveBeenCalledTimes(1);
      expect(button(host, 'Stop continuation').disabled).toBe(false);
    } finally {
      act(() => root.unmount());
    }
  });

  it('closes a stopped goal through the same original control path', async () => {
    harness.invoke.mockResolvedValue({
      ok: true,
      value: { ...goal, disposition: 'stopped', closed: true },
    });
    const stopped = {
      ...goal,
      disposition: 'stopped',
      reason: 'stopped-by-user',
      canResume: true,
    } as const;
    const { host, root } = render(stopped);
    try {
      expect(buttons(host)).toEqual(['Resume continuation', 'Close', 'Extend limits']);
      expect(host.textContent).toContain('close this objective to start a new one');
      await act(async () => button(host, 'Close').click());
      expect(harness.invoke.mock.calls[0]?.[0]).toMatchObject({
        operation: 'goal.control',
        payload: { goalId: 'TEST-goal', expectedRevision: 3, action: 'close' },
      });
      expect(harness.refresh).toHaveBeenCalledTimes(1);
    } finally {
      act(() => root.unmount());
    }
  });

  it('keeps a held Close recoverable and says to wait for the original request', async () => {
    harness.invoke.mockResolvedValueOnce({ ok: false, code: 'hold', outcome: 'unknown' });
    const { host, root } = render({ ...goal, disposition: 'stopped', reason: 'stopped-by-user' });
    try {
      await act(async () => button(host, 'Close').click());
      expect(host.textContent).toContain('start the team');
      expect(button(host, 'Extend limits').disabled).toBe(false);
      await act(async () => button(host, 'Check original request').click());
      expect(harness.invoke.mock.calls[1]).toEqual(harness.invoke.mock.calls[0]);
    } finally {
      act(() => root.unmount());
    }
  });

  it('keeps the held Close command after another action so its outcome can still be checked', async () => {
    harness.invoke.mockResolvedValueOnce({ ok: false, code: 'hold', outcome: 'unknown' });
    const { host, root } = render({
      ...goal,
      disposition: 'stopped',
      reason: 'stopped-by-user',
      canResume: true,
    });
    try {
      await act(async () => button(host, 'Close').click());
      await act(async () => button(host, 'Resume continuation').click());
      expect(harness.invoke.mock.calls[1]?.[0]).toMatchObject({ payload: { action: 'resume' } });
      expect(host.textContent).toContain('start the team');
      await act(async () => button(host, 'Check original request').click());
      expect(harness.invoke.mock.calls[2]).toEqual(harness.invoke.mock.calls[0]);
      expect(host.textContent).not.toContain('Check original request');
    } finally {
      act(() => root.unmount());
    }
  });

  it('shows one limit state for an exhausted goal and offers Extend or Close instead of Stop', () => {
    const exhausted = { ...goal, attemptsUsed: 100, reason: 'attempt-limit-reached' } as const;
    const { host, root } = render(exhausted);
    try {
      expect(host.textContent).toContain('Automatic attempts used up');
      expect(host.textContent).not.toContain('Continuing work');
      expect(buttons(host)).toEqual(['Close', 'Extend limits']);
    } finally {
      act(() => root.unmount());
    }
  });

  it('explains an unknown reason in plain words instead of its internal code', () => {
    const { host, root } = render({ ...goal, reason: 'proposal-authority-changed' });
    try {
      expect(host.textContent).not.toContain('proposal-authority-changed');
      expect(host.textContent).toContain('The team needs attention before it can continue.');
    } finally {
      act(() => root.unmount());
    }
  });

  it('shows the concrete Host attention reason instead of the generic fallback', () => {
    const detail = 'No verified progress after two recovery attempts: Continue task-12.';
    const { host, root } = render({ ...goal, reason: detail });
    try {
      expect(host.textContent).toContain(detail);
      expect(host.textContent).not.toContain('Check the team messages for details');
    } finally {
      act(() => root.unmount());
    }
  });

  it('does not send a control after the selected team changes', async () => {
    const { host, root } = render();
    try {
      harness.state.selectedTeamName = 'host-team:ANOTHER';
      await act(async () => button(host, 'Stop continuation').click());
      expect(harness.invoke).not.toHaveBeenCalled();
      expect(harness.refresh).not.toHaveBeenCalled();
    } finally {
      act(() => root.unmount());
    }
  });

  it('keeps the original uncertain control recoverable when a context switch fails', async () => {
    let reject!: (reason: Error) => void;
    harness.invoke.mockImplementationOnce(
      () =>
        new Promise((_resolve, fail) => {
          reject = fail;
        })
    );
    const { host, root } = render();
    try {
      await act(async () => button(host, 'Stop continuation').click());
      harness.state.isContextSwitching = true;
      await act(async () => reject(new Error('Reply lost during context switch')));
      harness.state.isContextSwitching = false;
      expect(host.textContent).toContain('The change is not confirmed');
      expect(button(host, 'Stop continuation').disabled).toBe(true);
      await act(async () => button(host, 'Check original request').click());
      expect(harness.invoke).toHaveBeenCalledTimes(2);
      expect(harness.invoke.mock.calls[1]).toEqual(harness.invoke.mock.calls[0]);
      expect(harness.refresh).toHaveBeenCalledTimes(1);
      expect(host.querySelector('[role="alert"]')).toBeNull();
    } finally {
      act(() => root.unmount());
    }
  });
});
