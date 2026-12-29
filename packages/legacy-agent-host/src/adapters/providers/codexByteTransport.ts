import type { ObservableNativeProcess } from '../../owned-process/processFacade.js';
import type { CodexAppServerTransport } from '@agent-teams/provider-implementations/codex';

const EXIT_OUTPUT_GRACE_MS = 1_000;

/** Byte IO only; do not parse, correlate, inspect or dispatch native frames here. */
export function codexByteTransport(
  child: Pick<ObservableNativeProcess, 'stdin' | 'stdout' | 'once'>,
  /** Called once when the process is gone: stdout ended on its own, or the process exited. */
  onEnded?: () => void
): CodexAppServerTransport {
  // Writes report errors through their callback; a late pipe error must not crash the Host.
  child.stdin.on('error', () => {});
  let ended = false;
  const end = (): void => {
    if (ended) return;
    ended = true;
    // Close our end so the native reader sees the end of the stream instead of waiting on a held pipe.
    child.stdout.destroy();
    onEnded?.();
  };
  // A killed process may leave stdout open (an inherited pipe held by another process),
  // so EOF alone is not a reliable signal. Give buffered output a moment, then end.
  child.once('exit', () => {
    setTimeout(end, EXIT_OUTPUT_GRACE_MS).unref();
  });
  return {
    async *read(signal) {
      const abort = () => {
        child.stdin.end();
        child.stdout.destroy();
      };
      signal.addEventListener('abort', abort, { once: true });
      try {
        if (signal.aborted) return;
        for await (const chunk of child.stdout) {
          signal.throwIfAborted();
          yield Buffer.from(chunk as Uint8Array);
        }
        if (!signal.aborted) end();
      } finally {
        signal.removeEventListener('abort', abort);
      }
    },
    write(frame, signal) {
      signal.throwIfAborted();
      return new Promise<void>((resolve, reject) => {
        const abort = () => {
          finish(new Error('Native write unavailable'));
        };
        const finish = (error?: Error | null) => {
          signal.removeEventListener('abort', abort);
          if (error) reject(error);
          else resolve();
        };
        signal.addEventListener('abort', abort, { once: true });
        if (signal.aborted) {
          abort();
          return;
        }
        child.stdin.write(frame, finish);
      });
    },
  };
}
