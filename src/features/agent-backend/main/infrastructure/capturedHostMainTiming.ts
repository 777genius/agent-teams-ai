import { performance } from 'node:perf_hooks';

import { createLogger } from '@shared/utils/logger';

import type {
  HostCustodyCall,
  HostCustodyReply,
} from '@agent-teams/legacy-agent-host/owned-process';

/** Upper bound of Main event-loop time one write check may charge to the Host stdin reader. */
const HOST_READER_STALL_TICK_MS = 250;
/** Main event-loop drift that is worth a durable row; shorter blips are expected Electron work. */
const MAIN_STALL_REPORT_MS = 1_000;
const MAIN_STALL_SAMPLE_MS = 250;
const MAX_STALL_ROWS = 32;
const MAX_OPERATION_ROWS = 64;
/** Operations whose Main-side timing is always reported, not only when slow. */
const ALWAYS_REPORTED = new Set<HostCustodyCall['operation']>([
  'qualify-launcher',
  'allocate',
  'prepare',
]);

const logger = createLogger('Host:MainTiming');
const active = new Map<number, HostCustodyCall['operation']>();
let nextActive = 0;
let stallRows = 0;
let operationRows = 0;
let stallObserver: ReturnType<typeof setInterval> | undefined;

/**
 * Durable, closed rows: Main event-loop drift with the private custody operations that were
 * executing meanwhile. Observation only; it never changes a request, reply or deadline.
 */
function observeMainEventLoopStalls(): void {
  if (stallObserver) return;
  let last = performance.now();
  stallObserver = setInterval(() => {
    const now = performance.now();
    const blockedMs = Math.round(now - last - MAIN_STALL_SAMPLE_MS);
    last = now;
    if (blockedMs < MAIN_STALL_REPORT_MS || stallRows >= MAX_STALL_ROWS) return;
    stallRows++;
    try {
      logger.diagnostic('Main event loop stall', {
        blockedMs,
        uptimeMs: Math.round(process.uptime() * 1000),
        custody: [...new Set(active.values())].slice(0, 8),
      });
    } catch {
      /* Diagnostics never determine command outcomes. */
    }
  }, MAIN_STALL_SAMPLE_MS);
  stallObserver.unref?.();
}

export interface CapturedHostWriteGuard {
  stop(): void;
}

/**
 * Same accounting as the Host output guard: a Main write to Host stdin is charged only for
 * Main's own responsive time. libuv runs expired timers before it delivers a write completion,
 * so after a blocked Main event loop a single wall-clock timer would close a healthy Host that
 * had already read the frame. A Host that really stops reading still closes after the budget.
 */
export function watchCapturedHostWrite(
  writeTimeoutMs: number,
  onStalled: () => void
): CapturedHostWriteGuard {
  observeMainEventLoopStalls();
  const tickMs = Math.max(1, Math.min(HOST_READER_STALL_TICK_MS, Math.floor(writeTimeoutMs / 4)));
  let last = performance.now();
  let stalledMs = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const check = (): void => {
    timer = undefined;
    const now = performance.now();
    stalledMs += Math.min(now - last, tickMs);
    last = now;
    if (stalledMs >= writeTimeoutMs) onStalled();
    else timer = setTimeout(check, tickMs);
  };
  timer = setTimeout(check, tickMs);
  return {
    stop(): void {
      if (timer) clearTimeout(timer);
      timer = undefined;
    },
  };
}

function outcomeOf(reply: HostCustodyReply): string | undefined {
  if (reply.status !== 'completed') return undefined;
  const value = reply.value;
  if (value.operation === 'qualify-launcher') return value.outcome.state;
  return 'state' in value && typeof value.state === 'string' ? value.state : undefined;
}

/**
 * Main-side timing of one admitted private custody call: the deadline budget left when Main
 * started executing it (small means it waited for reply capacity or arrived late), time spent
 * executing and whether the reply was ready only after the deadline. Closed labels and numbers.
 */
export function trackMainCustodyOperation(
  operation: HostCustodyCall['operation'],
  deadline: number
): (reply: HostCustodyReply) => void {
  observeMainEventLoopStalls();
  const startedAt = performance.now();
  const key = nextActive++;
  active.set(key, operation);
  return (reply) => {
    active.delete(key);
    try {
      const finishedAt = performance.now();
      const budgetMs = Math.max(0, Math.round(deadline - startedAt));
      const executedMs = Math.round(finishedAt - startedAt);
      if (
        operationRows >= MAX_OPERATION_ROWS ||
        (!ALWAYS_REPORTED.has(operation) && executedMs < MAIN_STALL_REPORT_MS)
      )
        return;
      operationRows++;
      const outcome = outcomeOf(reply);
      logger.diagnostic('Main custody operation timing', {
        operation,
        budgetMs,
        executedMs,
        lateForDeadline: finishedAt >= deadline,
        status: reply.status,
        ...(outcome ? { outcome } : {}),
      });
    } catch {
      /* Diagnostics never determine command outcomes. */
    }
  };
}
