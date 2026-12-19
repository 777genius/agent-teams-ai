// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';

import { LAUNCH_CAPTURE_BUDGET_MS } from '@agent-teams/legacy-agent-host/management/readiness-epoch';
import { expect, it, vi } from 'vitest';

import {
  nextQueuedSubmitStep,
  QUEUED_SUBMIT_TIMEOUT_MS,
  queuedLaunchTimeoutMs,
  scopedQueuedSubmitKey,
  useQueuedSubmit,
} from './useQueuedSubmit';

import type { QueuedSubmitCancelReason, QueuedSubmitState } from './useQueuedSubmit';

it('only submits the exact draft that was queued once it is ready', () => {
  const step = (queuedDraftKey: string | null, draftKey: string, state: QueuedSubmitState) =>
    nextQueuedSubmitStep({ queuedDraftKey, draftKey, state });
  expect(step(null, 'a', 'ready')).toBe('wait');
  expect(step('a', 'a', 'pending')).toBe('wait');
  expect(step('a', 'a', 'ready')).toBe('submit');
  expect(step('a', 'a', 'blocked')).toBe('cancel-blocked');
  expect(step('a', 'b', 'ready')).toBe('cancel-draft-changed');
});

it('waits for every serialized Launch model check, never less than one check', () => {
  expect(queuedLaunchTimeoutMs(0)).toBe(QUEUED_SUBMIT_TIMEOUT_MS);
  expect(queuedLaunchTimeoutMs(1)).toBe(QUEUED_SUBMIT_TIMEOUT_MS);
  expect(queuedLaunchTimeoutMs(6)).toBeGreaterThan(6 * LAUNCH_CAPTURE_BUDGET_MS);
});

const Probe = (props: {
  draftKey: string;
  state: QueuedSubmitState;
  submit(): void;
  onCancel(reason: QueuedSubmitCancelReason): void;
  expose(api: ReturnType<typeof useQueuedSubmit>): void;
}): null => {
  props.expose(
    useQueuedSubmit({
      enabled: true,
      draftKey: props.draftKey,
      state: props.state,
      submit: props.submit,
      onCancel: props.onCancel,
    })
  );
  return null;
};

it('queues a click on a pending draft, submits once ready, and cancels on edit or timeout', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot(document.createElement('div'));
  const submit = vi.fn();
  const cancelled: QueuedSubmitCancelReason[] = [];
  let api!: ReturnType<typeof useQueuedSubmit>;
  const render = (draftKey: string, state: QueuedSubmitState) =>
    act(() =>
      root.render(
        <Probe
          draftKey={draftKey}
          state={state}
          submit={submit}
          onCancel={(reason) => cancelled.push(reason)}
          expose={(value) => (api = value)}
        />
      )
    );
  try {
    render('a', 'pending');
    act(() => api.request());
    expect(api.queued).toBe(true);
    expect(submit).not.toHaveBeenCalled();
    render('a', 'ready');
    expect(submit).toHaveBeenCalledTimes(1);
    expect(api.queued).toBe(false);

    render('b', 'pending');
    act(() => api.request());
    render('c', 'pending');
    expect(cancelled).toEqual(['draft-changed']);
    expect(api.queued).toBe(false);
    render('c', 'ready');
    expect(submit).toHaveBeenCalledTimes(1);

    const accountA = scopedQueuedSubmitKey('same draft', 'account-a');
    const accountB = scopedQueuedSubmitKey('same draft', 'account-b');
    render(accountA, 'pending');
    act(() => api.request());
    render(accountB, 'ready');
    expect(cancelled).toEqual(['draft-changed', 'draft-changed']);
    expect(api.queued).toBe(false);
    expect(submit).toHaveBeenCalledTimes(1);

    render(accountB, 'pending');
    act(() => api.request());
    render(scopedQueuedSubmitKey('same draft', 'account-b'), 'ready');
    expect(submit).toHaveBeenCalledTimes(2);

    render('d', 'pending');
    act(() => api.request());
    render('d', 'blocked');
    expect(cancelled).toEqual(['draft-changed', 'draft-changed', 'blocked']);

    render('e', 'pending');
    act(() => api.request());
    // A queued click outlives one whole Launch model check instead of giving up in the middle of it.
    await act(async () => void vi.advanceTimersByTime(LAUNCH_CAPTURE_BUDGET_MS));
    expect(api.queued).toBe(true);
    expect(cancelled).toEqual(['draft-changed', 'draft-changed', 'blocked']);
    await act(
      async () =>
        void vi.advanceTimersByTime(QUEUED_SUBMIT_TIMEOUT_MS - LAUNCH_CAPTURE_BUDGET_MS + 1)
    );
    expect(cancelled).toEqual(['draft-changed', 'draft-changed', 'blocked', 'timeout']);
    render('e', 'ready');
    expect(submit).toHaveBeenCalledTimes(2);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
