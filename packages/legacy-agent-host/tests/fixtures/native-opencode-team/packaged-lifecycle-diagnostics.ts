import type { EventEmitter } from 'node:events';
import { createPassiveNativeDiagnosticCapture } from './passive-diagnostics.ts';

type Event = 'host-started' | 'host-error' | 'host-exit' | 'host-close' | 'host-input-ended' |
  'cold-recover-started' | 'cold-recover-settled' | 'cold-restore-started' | 'cold-restore-settled' |
  'cancellation-observed' | 'cleanup-started' | 'cleanup-settled' | 'runtime-open-refused';
type Events = Pick<EventEmitter, 'once' | 'off'>;
type Host = Events & { stdin: Events | null };
type Entry = { ordinal: number; event: Event; epoch: number; elapsedMs: number | null;
  exitCode?: number | null; signalCode?: string | null };

/** TEST-only facts from original process events and existing closed stderr diagnostics. */
export function createPackagedLifecycleDiagnostics(now: () => number = () => performance.now()) {
  const stderr = createPassiveNativeDiagnosticCapture();
  const entries: Entry[] = [];
  const remove: (() => void)[] = [];
  let stopped = false, ordinal = 0, overflow = 0, clockFailures = 0, runtimeOpenCount = 0;
  const clock = (minimum = 0) => {
    try {
      const value = now();
      if (!Number.isFinite(value) || value < minimum)
        throw new Error('TEST diagnostic clock unavailable');
      return value;
    } catch { clockFailures++; return undefined; }
  };
  const started = clock();
  const mark = (event: Event, epoch: number, exit?: { exitCode: number | null; signalCode: string | null }) => {
    if (stopped) return;
    try {
      ordinal++;
      if (entries.length >= 128) { overflow++; return; }
      const observed = clock(started ?? 0);
      entries.push({ ordinal, event, epoch,
        elapsedMs: observed === undefined || started === undefined ? null : Math.round(observed - started),
        ...exit });
    } catch { /* Passive observations cannot change original process callbacks. */ }
  };
  return {
    mark,
    observe(host: Host, epoch: number) {
      if (stopped) return;
      mark('host-started', epoch);
      const ended = () => mark('host-input-ended', epoch);
      const failed = () => mark('host-error', epoch);
      const exit = (event: 'host-exit' | 'host-close', code: number | null, signal: string | null) => {
        const exitCode = typeof code === 'number' && Number.isSafeInteger(code) && code >= 0 && code <= 255 ? code : null;
        const signalCode = signal === null ? null
          : ['SIGTERM', 'SIGKILL', 'SIGINT', 'SIGABRT', 'SIGSEGV', 'SIGBUS'].includes(signal) ? signal : 'other';
        mark(event, epoch, { exitCode, signalCode });
      };
      const exited = (code: number | null, signal: string | null) => exit('host-exit', code, signal);
      const closed = (code: number | null, signal: string | null) => exit('host-close', code, signal);
      try {
        host.once('exit', exited); remove.push(() => host.off('exit', exited));
        host.once('close', closed); remove.push(() => host.off('close', closed));
        host.once('error', failed); remove.push(() => host.off('error', failed));
        const input = host.stdin;
        if (input) { input.once('finish', ended); remove.push(() => input.off('finish', ended)); }
      } catch { /* No observer failure can replace the retained Host's outcome. */ }
    },
    accept(chunk: Buffer, epoch: number) {
      if (stopped) return;
      try {
        stderr.accept(chunk, epoch);
        const count = stderr.entries.filter(entry => entry.event === 'runtime-open-failed').length;
        if (count > runtimeOpenCount) { runtimeOpenCount = count; mark('runtime-open-refused', epoch); }
      } catch { /* The original stderr stream and error remain decisive. */ }
    },
    stop() {
      stopped = true;
      for (const unsubscribe of remove.splice(0)) {
        try { unsubscribe(); } catch { /* Only this observer's listeners are removed. */ }
      }
      return { events: entries.map(entry => ({ ...entry })), overflow, clockFailures,
        stderr: { limited: stderr.limited,
          // Existing runtime-open projection removes configuration/profile hashes and raw errors.
          entries: stderr.entries.filter(entry => entry.event === 'runtime-open-failed')
            .map(entry => ({ ...entry })) } };
    },
  };
}
