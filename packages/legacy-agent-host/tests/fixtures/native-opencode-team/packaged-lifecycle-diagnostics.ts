import type { EventEmitter } from 'node:events';
import { createPassiveNativeDiagnosticCapture } from './passive-diagnostics.ts';
import { createHostPreparationTimingDecoder } from '../../../../../src/features/agent-backend/main/infrastructure/decodeHostPreparationTiming.ts';
import type { HostPreparationTiming } from '../../../../../src/features/agent-backend/main/infrastructure/decodeHostPreparationTiming.ts';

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
  const preparation: (HostPreparationTiming & { epoch: 1 | 2 })[] = [];
  const preparationStreams = new Map<1 | 2, {
    pending: string; dropping: boolean; decode: (line: string) => boolean;
  }>();
  let preparationLimited = false;
  const acceptPreparation = (chunk: Buffer, epoch: number) => {
    if (epoch !== 1 && epoch !== 2) return;
    let stream = preparationStreams.get(epoch);
    if (!stream) {
      let records = 0;
      stream = { pending: '', dropping: false, decode: createHostPreparationTimingDecoder(value => {
        // Reserve half of the shared budget for the original cold Host.
        if (records >= 128 || preparation.length >= 256) { preparationLimited = true; return; }
        records++;
        preparation.push({ epoch, ...value });
      }) };
      preparationStreams.set(epoch, stream);
    }
    if (chunk.length > 64 * 1024) {
      preparationLimited = true;
      stream.pending = '';
      stream.dropping = chunk[chunk.length - 1] !== 10;
      return;
    }
    const text = chunk.toString('utf8');
    for (let offset = 0; offset < text.length;) {
      const newline = text.indexOf('\n', offset);
      const part = text.slice(offset, newline === -1 ? undefined : newline);
      if (!stream.dropping) {
        // The existing decoder admits at most 256 bytes including the newline.
        if (Buffer.byteLength(stream.pending) + Buffer.byteLength(part) < 256)
          stream.pending += part;
        else { preparationLimited = true; stream.pending = ''; stream.dropping = true; }
      }
      if (newline === -1) break;
      if (!stream.dropping) stream.decode(stream.pending);
      stream.pending = ''; stream.dropping = false;
      offset = newline + 1;
    }
  };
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
      try { acceptPreparation(chunk, epoch); }
      catch { preparationLimited = true; /* Preserve the original stderr observation below. */ }
      try {
        stderr.accept(chunk, epoch);
        const count = stderr.entries.filter(entry => entry.event === 'runtime-open-failed').length;
        if (count > runtimeOpenCount) { runtimeOpenCount = count; mark('runtime-open-refused', epoch); }
      } catch { /* The original stderr stream and error remain decisive. */ }
    },
    stop() {
      stopped = true;
      preparationStreams.clear();
      for (const unsubscribe of remove.splice(0)) {
        try { unsubscribe(); } catch { /* Only this observer's listeners are removed. */ }
      }
      return { events: entries.map(entry => ({ ...entry })), overflow, clockFailures,
        preparation: { limited: preparationLimited, entries: preparation.map(entry => structuredClone(entry)) },
        stderr: { limited: stderr.limited,
          // Existing runtime-open projection removes configuration/profile hashes and raw errors.
          entries: stderr.entries.filter(entry => entry.event === 'runtime-open-failed')
            .map(entry => ({ ...entry })) } };
    },
  };
}
