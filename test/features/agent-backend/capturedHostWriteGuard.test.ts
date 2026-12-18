// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { watchCapturedHostWrite } from '../../../src/features/agent-backend/main/infrastructure/capturedHostMainTiming';

const WRITE_TIMEOUT_MS = 5_000;
const TICK_MS = 250;

describe('captured Host write guard', () => {
  let clock = 0;

  beforeEach(() => {
    clock = 0;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  /** A responsive Main event loop: every timer runs on time. */
  function responsive(ms: number): void {
    for (let spent = 0; spent < ms; spent += TICK_MS) {
      clock += TICK_MS;
      vi.advanceTimersByTime(TICK_MS);
    }
  }

  /** A blocked Main event loop: time passes, then the overdue timer runs once. */
  function blocked(ms: number): void {
    clock += ms;
    vi.advanceTimersByTime(TICK_MS);
  }

  it('closes a Host whose stdin reader stays stalled while Main is responsive', () => {
    const stalled = vi.fn();
    watchCapturedHostWrite(WRITE_TIMEOUT_MS, stalled);
    responsive(WRITE_TIMEOUT_MS - TICK_MS);
    expect(stalled).not.toHaveBeenCalled();
    responsive(TICK_MS);
    expect(stalled).toHaveBeenCalledTimes(1);
  });

  it('does not charge a blocked Main event loop to the Host reader', () => {
    const stalled = vi.fn();
    const guard = watchCapturedHostWrite(WRITE_TIMEOUT_MS, stalled);
    blocked(8_700);
    expect(stalled).not.toHaveBeenCalled();
    guard.stop();
    responsive(WRITE_TIMEOUT_MS * 2);
    expect(stalled).not.toHaveBeenCalled();
  });

  it('still closes after the full budget of responsive time following a Main stall', () => {
    const stalled = vi.fn();
    watchCapturedHostWrite(WRITE_TIMEOUT_MS, stalled);
    blocked(8_700);
    responsive(WRITE_TIMEOUT_MS - 2 * TICK_MS);
    expect(stalled).not.toHaveBeenCalled();
    responsive(TICK_MS);
    expect(stalled).toHaveBeenCalledTimes(1);
  });
});
