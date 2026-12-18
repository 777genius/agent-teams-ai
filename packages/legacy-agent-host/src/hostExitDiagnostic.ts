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
