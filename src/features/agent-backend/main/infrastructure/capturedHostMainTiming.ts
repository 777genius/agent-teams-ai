import { performance } from 'node:perf_hooks';

import { createLogger } from '../../../../shared/utils/logger';

import { sampleMainCallSite, takeCallSites } from './capturedHostMainCallSites';

import type {
  HostCustodyCall,
  HostCustodyPort,
  HostCustodyResult,
} from '@agent-teams/legacy-agent-host/owned-process';

/**
 * Observation-only Main timing for the Windows private custody path. Every row carries closed
 * labels and numbers only; nothing here changes a request, reply, guard verdict or deadline.
 */

/** Main event-loop drift that is worth a durable row; shorter blips are expected Electron work. */
const MAIN_STALL_REPORT_MS = 1_000;
const MAIN_STALL_SAMPLE_MS = 250;
const MAX_STALL_ROWS = 32;
const MAX_OPERATION_ROWS = 64;
const MAX_STAGING_CHUNK_ROWS = 12;
const MAX_SELECTION_ROWS = 32;
const MAX_OVERDUE_ROWS = 16;
/** An admitted call still unsettled this long after its deadline is reported once. */
const OVERDUE_GRACE_MS = 1_000;
/** Operations whose Main-side timing is always reported, not only when slow. */
const ALWAYS_REPORTED = new Set<HostCustodyCall['operation']>([
  'qualify-launcher',
  'allocate',
  'prepare',
]);

const TEST_STAGING_TIMINGS = new Set<HostCustodyCall['operation']>([
  'allocate',
  'launch-chunk',
  'launch-commit',
  'prepare',
]);

const logger = createLogger('Host:MainTiming');
const active = new Map<number, HostCustodyCall['operation']>();
let nextActive = 0;
let stallRows = 0;
let operationRows = 0;
let stagingChunkRows = 0;
let stagingChunkRowsTruncated = false;
let selectionRows = 0;
let overdueRows = 0;
let stallObserver: ReturnType<typeof setInterval> | undefined;

function diagnostic(message: string, fields: Record<string, unknown>): void {
  try {
    logger.diagnostic(message, fields);
  } catch {
    /* Diagnostics never determine command outcomes. */
  }
}

/**
 * Main event-loop drift with the private custody operations that were executing meanwhile and the
 * timed Main phases (for example physical profile checks) that ran since the previous sample.
 */
export function observeMainEventLoopStalls(): void {
  if (stallObserver) return;
  let last = performance.now();
  let lastPhases = snapshot();
  stallObserver = setInterval(() => {
    const now = performance.now();
    const blockedMs = Math.round(now - last - MAIN_STALL_SAMPLE_MS);
    last = now;
    const since = lastPhases;
    lastPhases = snapshot();
    const callers = takeCallSites();
    if (blockedMs < MAIN_STALL_REPORT_MS || stallRows >= MAX_STALL_ROWS) return;
    stallRows++;
    diagnostic('Main event loop stall', {
      blockedMs,
      uptimeMs: Math.round(process.uptime() * 1000),
      custody: [...new Set(active.values())].slice(0, 8),
      phases: phaseDelta(since),
      callers,
    });
  }, MAIN_STALL_SAMPLE_MS);
  stallObserver.unref?.();
}

function outcomeOf(value: HostCustodyResult): string | undefined {
  if (value.operation === 'qualify-launcher') return value.outcome.state;
  return 'state' in value && typeof value.state === 'string' ? value.state : undefined;
}

/**
 * The same private port with Main-side timing per admitted call: the deadline budget left when
 * Main started it (small means it waited for reply capacity or arrived late), time executing
 * and whether the result was ready only after the deadline.
 */
export function timeMainCustodyPort(port: HostCustodyPort): HostCustodyPort {
  observeMainEventLoopStalls();
  return {
    ...port,
    handle: (call, admission) => {
      const startedAt = performance.now();
      const key = nextActive++;
      active.set(key, call.operation);
      const deadline = admission?.deadline;
      const transport =
        TEST_STAGING_TIMINGS.has(call.operation) ? admission?.transportTiming : undefined;
      // Unsettled after its deadline: the timed async phases still pending show where it waits.
      const overdue =
        deadline !== undefined && Number.isFinite(deadline)
          ? setTimeout(
              () => {
                if (!active.has(key) || overdueRows >= MAX_OVERDUE_ROWS) return;
                overdueRows++;
                diagnostic('Main custody operation overdue', {
                  operation: call.operation,
                  executedMs: Math.round(performance.now() - startedAt),
                  pendingPhases: [...phases]
                    .filter(([, totals]) => totals.pending > 0)
                    .map(([name]) => name)
                    .slice(0, 16),
                });
              },
              Math.max(0, deadline - startedAt) + OVERDUE_GRACE_MS
            )
          : undefined;
      overdue?.unref?.();
      const settle = (status: 'completed' | 'unknown', value?: HostCustodyResult): void => {
        active.delete(key);
        if (overdue) clearTimeout(overdue);
        const finishedAt = performance.now();
        const executedMs = Math.round(finishedAt - startedAt);
        if (
          !transport && !ALWAYS_REPORTED.has(call.operation) && executedMs < MAIN_STALL_REPORT_MS
        )
          return;
        if (transport && call.operation === 'launch-chunk') {
          // Chunk samples have their own budget so a long staging transfer cannot hide commit or prepare.
          if (stagingChunkRows >= MAX_STAGING_CHUNK_ROWS) {
            if (!stagingChunkRowsTruncated) {
              stagingChunkRowsTruncated = true;
              diagnostic('Main custody chunk timing truncated', {
                retainedSamples: stagingChunkRows,
              });
            }
            return;
          }
          stagingChunkRows++;
        } else {
          if (operationRows >= MAX_OPERATION_ROWS) return;
          operationRows++;
        }
        const outcome = value ? outcomeOf(value) : undefined;
        diagnostic('Main custody operation timing', {
          operation: call.operation,
          budgetMs:
            deadline !== undefined && Number.isFinite(deadline)
              ? Math.max(0, Math.round(deadline - startedAt))
              : null,
          executedMs,
          ...(transport
            ? {
                ...(transport.chunkRef ? { chunkRef: transport.chunkRef } : {}),
                dispatchToReceiveMs: transport.dispatchToReceiveMs,
                queueMs: Math.max(0, Math.round(startedAt - transport.receivedAt)),
              }
            : {}),
          lateForDeadline:
            deadline !== undefined && Number.isFinite(deadline) ? finishedAt >= deadline : null,
          status,
          ...(outcome ? { outcome } : {}),
        });
      };
      let result: ReturnType<HostCustodyPort['handle']>;
      try {
        result = port.handle(call, admission);
      } catch (error) {
        settle('unknown');
        throw error;
      }
      void Promise.resolve(result).then(
        (value) => settle('completed', value),
        () => settle('unknown')
      );
      return result;
    },
  };
}

interface PhaseTotals {
  count: number;
  syncMs: number;
  asyncMs: number;
  /** Started asynchronous steps that have not settled yet (not part of reported deltas). */
  pending: number;
}
/** Process-wide totals; a selection row reports the delta over its own lifetime. */
const phases = new Map<string, PhaseTotals>();
/** Physical guard phases whose callers are sampled for stall rows. */
const SAMPLED_PHASES = new Set(['assert-original', 'descriptor-check']);

/**
 * Wraps one Main preparation step. `syncMs` is the time the step held the event loop before it
 * returned; `asyncMs` is the time until its promise settled. Nested steps are counted in both.
 * The receiver is forwarded, so a wrapped method keeps its own `this`.
 */
export function timeMainPhase<T, A extends unknown[], R>(
  name: string,
  step: (this: T, ...args: A) => R
): (this: T, ...args: A) => R {
  return function (this: T, ...args: A): R {
    const startedAt = performance.now();
    const entry = phases.get(name) ?? { count: 0, syncMs: 0, asyncMs: 0, pending: 0 };
    phases.set(name, entry);
    entry.count++;
    if (SAMPLED_PHASES.has(name)) sampleMainCallSite(name);
    let result: R;
    try {
      result = step.apply(this, args);
    } finally {
      entry.syncMs += performance.now() - startedAt;
    }
    if (result instanceof Promise) {
      entry.pending++;
      const settled = (): void => {
        entry.pending--;
        entry.asyncMs += performance.now() - startedAt;
      };
      void result.then(settled, settled);
    }
    return result;
  };
}

function snapshot(): Map<string, PhaseTotals> {
  return new Map([...phases].map(([name, totals]) => [name, { ...totals }]));
}

type PhaseDelta = Omit<PhaseTotals, 'pending'>;

function phaseDelta(before: Map<string, PhaseTotals>): Record<string, PhaseDelta> {
  const delta: Record<string, PhaseDelta> = {};
  for (const [name, totals] of phases) {
    const previous = before.get(name) ?? { count: 0, syncMs: 0, asyncMs: 0, pending: 0 };
    const count = totals.count - previous.count;
    if (!count) continue;
    delta[name] = {
      count,
      syncMs: Math.round(totals.syncMs - previous.syncMs),
      asyncMs: Math.round(totals.asyncMs - previous.asyncMs),
    };
  }
  return delta;
}

/** One launcher source preparation; reports its wall time and the phase deltas meanwhile. */
export function startMainSelectionTiming(): { done(state: 'prepared' | 'failed'): void } {
  observeMainEventLoopStalls();
  const startedAt = performance.now();
  const before = snapshot();
  let reported = false;
  return {
    done(state) {
      if (reported) return;
      reported = true;
      if (selectionRows >= MAX_SELECTION_ROWS) return;
      selectionRows++;
      diagnostic('Main launcher selection timing', {
        state,
        elapsedMs: Math.round(performance.now() - startedAt),
        phases: phaseDelta(before),
      });
    },
  };
}
