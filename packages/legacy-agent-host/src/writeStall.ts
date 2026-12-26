import type { Writable } from 'node:stream';

/** Upper bound of writer event-loop time that one stall check may charge to the reader. */
const STALL_CHECK_MS = 250;

export interface WriteStallWatch {
  /**
   * Re-reads the pending bytes after the owner queued or completed a write. `completed` is a
   * write callback, which always counts as reader progress.
   */
  observe(completed: boolean): void;
  stop(): void;
}

/** Bytes not yet taken by the reader: the stream buffer plus the libuv handle remainder. */
function pendingBytes(stream: Writable): number {
  // A large accepted write drains in pieces long before its callback. Only the libuv handle sees
  // that progress, and Node exposes it on the private handle (absent → callback-only progress).
  const handle = (stream as { _handle?: { writeQueueSize?: unknown } })._handle;
  const queued = typeof handle?.writeQueueSize === 'number' ? handle.writeQueueSize : 0;
  return stream.writableLength + queued;
}

/**
 * The single rule both ends of a captured Host pipe use to call the reader dead: the pending
 * writes make no progress for `timeoutMs` of the writer's own responsive time.
 *
 * - Progress is a write callback or any drop in pending bytes, so a slow reader that keeps
 *   draining a large frame is never stalled, however long the frame takes.
 * - Every check runs after a poll phase (timer → setImmediate). A writer whose event loop was
 *   blocked lets libuv flush to the reader first and sees that progress before judging.
 * - One check charges at most a quarter of the budget, so neither one long writer block nor a
 *   series of short ones can close a live pipe, while a reader that takes nothing is still closed
 *   after `timeoutMs` of checks.
 */
export function watchWriteStall(
  stream: Writable,
  timeoutMs: number,
  onStall: (stalledMs: number) => void
): WriteStallWatch {
  const checkMs = Math.max(1, Math.min(STALL_CHECK_MS, Math.floor(timeoutMs / 4)));
  let baseline = pendingBytes(stream);
  let checkedAt = performance.now();
  let stalledMs = 0;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let immediate: ReturnType<typeof setImmediate> | undefined;
  const progressed = (): boolean => {
    const pending = pendingBytes(stream);
    const drained = pending < baseline;
    baseline = pending;
    return drained;
  };
  const evaluate = (): void => {
    immediate = undefined;
    if (stopped) return;
    const now = performance.now();
    stalledMs = progressed() ? 0 : stalledMs + Math.min(now - checkedAt, checkMs);
    checkedAt = now;
    if (stalledMs < timeoutMs) {
      timer = setTimeout(check, checkMs);
      return;
    }
    stopped = true;
    onStall(Math.round(stalledMs));
  };
  const check = (): void => {
    timer = undefined;
    if (!stopped) immediate = setImmediate(evaluate);
  };
  timer = setTimeout(check, checkMs);
  return {
    observe(completed: boolean): void {
      if (stopped) return;
      if (progressed() || completed) stalledMs = 0;
    },
    stop(): void {
      stopped = true;
      if (timer) clearTimeout(timer);
      if (immediate) clearImmediate(immediate);
      timer = immediate = undefined;
    },
  };
}
