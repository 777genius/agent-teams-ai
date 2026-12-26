import { performance } from 'node:perf_hooks';
import { writeHostDiagnosticLine } from './writeHostDiagnosticLine.js';

export type RuntimeSourceTimingPhase = 'preparation' | 'predecessor' | 'publication-preparation'
  | 'candidate-identity' | 'qualification' | 'final-publication'
  | 'candidate-verification' | 'publication-recheck';
type Edge = 'entered' | 'completed' | 'failed';
type Span = { ordinal: number; started: number };
const spans = new WeakMap<object, Span>();
const prefix = 'legacy-agent-host: runtime-source-timing/v1 ';
let ordinal = 0, records = 0, truncated = false;

function truncate(): void {
  if (truncated) return;
  truncated = true;
  try { writeHostDiagnosticLine(prefix + '[0,"truncated"]\n'); }
  catch { /* Observation cannot change the original operation. */ }
}

/** TEST opt-in only. Existing custody objects correlate observations, never authority values. */
export function beginRuntimeSourceTiming(owner: object): (() => void) | undefined {
  try {
    if (process.env.LEGACY_DESKTOP_STARTUP_DIAGNOSTICS !== '1' || truncated) return;
    if (ordinal >= 32 || spans.has(owner)) { spans.delete(owner); truncate(); return; }
    const started = Math.round(performance.now());
    if (!Number.isSafeInteger(started) || started < 0) { truncate(); return; }
    const span = { ordinal: ++ordinal, started };
    spans.set(owner, span);
    return () => {
      try { if (spans.get(owner) === span) spans.delete(owner); }
      catch { /* Cleanup owns only this diagnostic span. */ }
    };
  } catch { /* Flag, clock and allocation failures grant no authority. */ }
  return undefined;
}

/** Inclusive stage clocks; no original callback, payload or error is passed to this sink. */
export function markRuntimeSourceTiming(owner: object, phase: RuntimeSourceTimingPhase, edge: Edge): void {
  try {
    const span = spans.get(owner);
    if (!span || truncated) return;
    if (records >= 255) { truncate(); return; }
    const elapsed = Math.round(performance.now()) - span.started;
    if (!Number.isSafeInteger(elapsed) || elapsed < 0) { truncate(); return; }
    const line = prefix + JSON.stringify([span.ordinal, phase, edge, elapsed]) + '\n';
    if (Buffer.byteLength(line, 'utf8') > 512) { truncate(); return; }
    records++;
    writeHostDiagnosticLine(line);
  } catch { /* A failed observation cannot replace any original result or refusal. */ }
}

/** Observe settlement separately and return the exact original Promise. */
export function completeRuntimeSourceTiming<T extends Promise<unknown>>(
  owner: object, phase: RuntimeSourceTimingPhase, original: T
): T {
  try {
    if (spans.has(owner))
      void original.then(() => markRuntimeSourceTiming(owner, phase, 'completed'),
        () => markRuntimeSourceTiming(owner, phase, 'failed')).catch(() => {});
  } catch { /* Preserve the original Promise even when observation cannot attach. */ }
  return original;
}
