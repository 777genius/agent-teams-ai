import { writeSync } from 'node:fs';

import { HOST_CLOSED_DIAGNOSTIC_PREFIX, HOST_FATAL_DIAGNOSTIC_PREFIX } from './contracts.js';

import type { HostCloseResult, HostTransportFailure } from './contracts.js';

export interface HostFatalDiagnostic {
  kind: 'uncaughtException' | 'unhandledRejection';
  name?: string;
  code?: string;
  /** `function@file:line:col` locations only; error messages may carry provider secrets. */
  frames: string[];
}

const SAFE_TOKEN = /^[A-Za-z0-9_.$<>-]{1,64}$/;
const STACK_FRAME = /^\s*at (?:(\S+) )?\(?(?:.*[\\/])?([^\\/():\s]+):(\d+):(\d+)\)?\s*$/;

/** Never includes the error message or arbitrary own properties. */
export function describeHostFatal(
  kind: HostFatalDiagnostic['kind'],
  error: unknown
): HostFatalDiagnostic {
  const value = error && typeof error === 'object' ? (error as Record<string, unknown>) : {};
  const name =
    typeof value.name === 'string' && SAFE_TOKEN.test(value.name) ? value.name : undefined;
  const code =
    typeof value.code === 'string' && SAFE_TOKEN.test(value.code) ? value.code : undefined;
  const frames: string[] = [];
  const stack = typeof value.stack === 'string' ? value.stack.split('\n') : [];
  for (const line of stack.slice(1)) {
    const match = STACK_FRAME.exec(line);
    if (!match) continue;
    const fn = match[1] && SAFE_TOKEN.test(match[1]) ? match[1] : '<anonymous>';
    if (!SAFE_TOKEN.test(match[2]!)) continue;
    frames.push(`${fn}@${match[2]}:${match[3]}:${match[4]}`);
    if (frames.length >= 6) break;
  }
  return { kind, ...(name ? { name } : {}), ...(code ? { code } : {}), frames };
}

/**
 * Synchronous: the process exits right after this line, and an asynchronous pipe write could be
 * lost. A full non-blocking pipe drops the line rather than delaying the exit.
 */
export function writeHostExitDiagnostic(
  line:
    | {
        kind: 'closed';
        value: HostCloseResult & { uptimeMs: number; transport?: HostTransportFailure };
      }
    | { kind: 'fatal'; value: HostFatalDiagnostic }
): void {
  try {
    const prefix =
      line.kind === 'closed' ? HOST_CLOSED_DIAGNOSTIC_PREFIX : HOST_FATAL_DIAGNOSTIC_PREFIX;
    writeSync(2, `${prefix}${JSON.stringify(line.value)}\n`);
  } catch {
    /* Diagnostics never change the exit outcome. */
  }
}

export interface ProcessHostExitDiagnostics {
  transportFailure(failure: HostTransportFailure): void;
  observe(closed: Promise<HostCloseResult>): void;
}

let fatalHandlersInstalled = false;

/**
 * Only the original process transport names why the Host process exits. The stable Host entry
 * stays byte-identical to the checkpoint donor (its digest is part of the captured owner
 * identity), so this is installed at Host construction instead of in cli.ts. The close observer
 * is attached before the entry's own `closed` handler, so the line is written before it exits.
 */
export function captureProcessHostExitDiagnostics(streams: {
  input: unknown;
  output: unknown;
}): ProcessHostExitDiagnostics | undefined {
  if (streams.input !== process.stdin || streams.output !== process.stdout) return undefined;
  if (!fatalHandlersInstalled) {
    fatalHandlersInstalled = true;
    // Same exit outcome as Node's default crash, but the owner learns why without the raw message.
    process.on('uncaughtException', (error) => {
      writeHostExitDiagnostic({
        kind: 'fatal',
        value: describeHostFatal('uncaughtException', error),
      });
      process.exit(1);
    });
    process.on('unhandledRejection', (reason) => {
      writeHostExitDiagnostic({
        kind: 'fatal',
        value: describeHostFatal('unhandledRejection', reason),
      });
      process.exit(1);
    });
  }
  let transport: HostTransportFailure | undefined;
  return {
    transportFailure: (failure) => {
      transport ??= failure;
    },
    observe: (closed) => {
      void closed.then(({ reason, cleanup }) => {
        const success =
          (reason === 'input_eof' || reason === 'disposed' || reason === 'signal') &&
          cleanup === 'completed';
        // A clean owner-requested close stays silent; any other close names its reason.
        if (!success)
          writeHostExitDiagnostic({
            kind: 'closed',
            value: {
              reason,
              cleanup,
              uptimeMs: Math.round(process.uptime() * 1000),
              ...(transport ? { transport } : {}),
            },
          });
      });
    },
  };
}
