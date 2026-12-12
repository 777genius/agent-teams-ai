import { useCallback, useEffect, useRef, useState } from 'react';

import {
  LAUNCH_CAPTURE_BUDGET_MS,
  READINESS_EPOCH_MAX_MS,
} from '@agent-teams/legacy-agent-host/management/readiness-epoch';

/**
 * ready   - the dialog would accept the submit right now (same condition that used to enable the button)
 * pending - only still-running checks stand in the way, so a click can wait for them
 * blocked - a definitive failure or invalid input; a click must not be queued
 */
export type QueuedSubmitState = 'ready' | 'pending' | 'blocked';

export type QueuedSubmitCancelReason = 'draft-changed' | 'blocked' | 'timeout';

export type QueuedSubmitStep = 'wait' | 'submit' | 'cancel-draft-changed' | 'cancel-blocked';

/** Slack for the last Host reply and the dialog's own state update after a check's budget ends. */
const QUEUED_SUBMIT_MARGIN_MS = 30_000;

/**
 * Longest a queued submit waits for the checks before it gives up and tells the user. A queued click must
 * outlive the checks it waits for: every Create group and every single Launch model check
 * (LAUNCH_CAPTURE_BUDGET_MS) runs inside the readiness epoch, so the epoch plus a margin bounds them.
 */
export const QUEUED_SUBMIT_TIMEOUT_MS = READINESS_EPOCH_MAX_MS + QUEUED_SUBMIT_MARGIN_MS;

/**
 * A queued Launch waits for one model check per participant. The Host runs them one after another
 * (one management command per auth namespace), each within its own Launch check budget.
 */
export function queuedLaunchTimeoutMs(participants: number): number {
  return Math.max(
    QUEUED_SUBMIT_TIMEOUT_MS,
    Math.max(1, participants) * LAUNCH_CAPTURE_BUDGET_MS + QUEUED_SUBMIT_MARGIN_MS
  );
}

/** Bind queued intent to the exact account context without changing the submitted draft. */
export function scopedQueuedSubmitKey(draftKey: string, contextToken?: string | null): string {
  return JSON.stringify([draftKey, contextToken ?? null]);
}

/**
 * Pure decision for a queued submit. The queue remembers the exact draft the user clicked on; a changed
 * draft cancels it, and it submits only once the unchanged draft reports `ready`.
 */
export function nextQueuedSubmitStep(input: {
  queuedDraftKey: string | null;
  draftKey: string;
  state: QueuedSubmitState;
}): QueuedSubmitStep {
  if (input.queuedDraftKey === null) return 'wait';
  if (input.queuedDraftKey !== input.draftKey) return 'cancel-draft-changed';
  if (input.state === 'ready') return 'submit';
  if (input.state === 'blocked') return 'cancel-blocked';
  return 'wait';
}

/**
 * Lets a submit button stay clickable while checks are pending: a click on a pending draft queues the
 * submit and the dialog's own submit handler runs once the same draft is ready. The handler keeps every
 * guard it already has, this hook never submits a draft that is not `ready`.
 */
export function useQueuedSubmit(input: {
  enabled: boolean;
  draftKey: string;
  state: QueuedSubmitState;
  submit: () => void;
  onCancel: (reason: QueuedSubmitCancelReason) => void;
  timeoutMs?: number;
}): { queued: boolean; request: () => void; cancel: () => void } {
  const [queuedDraftKey, setQueuedDraftKey] = useState<string | null>(null);
  const latest = useRef(input);
  // Declared before the effects below so they always call the handlers of the latest render.
  useEffect(() => {
    latest.current = input;
  });
  const queuedKey = input.enabled ? queuedDraftKey : null;
  const step = nextQueuedSubmitStep({
    queuedDraftKey: queuedKey,
    draftKey: input.draftKey,
    state: input.state,
  });

  useEffect(() => {
    if (step === 'wait') return;
    setQueuedDraftKey(null);
    if (step === 'submit') latest.current.submit();
    else latest.current.onCancel(step === 'cancel-blocked' ? 'blocked' : 'draft-changed');
  }, [step]);

  useEffect(() => {
    if (!input.enabled) setQueuedDraftKey(null);
  }, [input.enabled]);

  const waiting = queuedKey !== null;
  const timeoutMs = input.timeoutMs ?? QUEUED_SUBMIT_TIMEOUT_MS;
  useEffect(() => {
    if (!waiting) return;
    const timer = setTimeout(() => {
      setQueuedDraftKey(null);
      latest.current.onCancel('timeout');
    }, timeoutMs);
    return () => clearTimeout(timer);
  }, [waiting, timeoutMs]);

  const request = useCallback(() => setQueuedDraftKey(latest.current.draftKey), []);
  const cancel = useCallback(() => setQueuedDraftKey(null), []);
  return { queued: waiting, request, cancel };
}
