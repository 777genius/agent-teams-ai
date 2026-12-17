import { createLogger } from '@shared/utils/logger';

import { BackendRoutingError } from '../../application/backendBinding';
import { HostClientError } from '../../infrastructure/selectedHostProfile';

const logger = createLogger('Feature:AgentBackendLaunchHold');

/** Launch mutations whose hold provenance the closed renderer projection erases. */
const OBSERVED_OPERATIONS = new Set([
  'team.launch.capture',
  'team.launch.start',
  'team.launch.retry',
  'team.launch.probe.start',
]);
const TOKEN = /^[a-z0-9][a-z0-9-]{0,63}$/;
const ERROR_NAME = /^[A-Za-z][A-Za-z0-9]{0,63}$/;
const FRAME = /^\s*at (?:async )?([A-Za-z_$][\w.$<>]{0,95})\s*(?:\(|$)/;
const MAX_FRAMES = 6;

function token(value: unknown): string | null {
  return typeof value === 'string' && TOKEN.test(value) ? value : null;
}

function ownValue(value: unknown, key: string): unknown {
  return value && typeof value === 'object'
    ? Object.getOwnPropertyDescriptor(value, key)?.value
    : undefined;
}

/** Function names only; messages, paths and payload values never enter the logger. */
function throwSites(error: unknown): string[] {
  if (!(error instanceof Error)) return [];
  const stack = error.stack;
  if (typeof stack !== 'string') return [];
  const frames: string[] = [];
  for (const line of stack.split('\n').slice(1)) {
    const name = FRAME.exec(line)?.[1];
    if (name) frames.push(name);
    if (frames.length === MAX_FRAMES) break;
  }
  return frames;
}

/** A Host refusal carries its own bounded reason only for launch-owned refusals. */
export function observeHostLaunchHold(operation: string, raw: unknown): void {
  try {
    if (!OBSERVED_OPERATIONS.has(operation)) return;
    if (ownValue(raw, 'ok') !== false || ownValue(raw, 'code') !== 'hold') return;
    logger.diagnostic('Launch operation held', {
      operation,
      source: 'host',
      reason: token(ownValue(raw, 'reason')),
      outcome: token(ownValue(raw, 'outcome')),
    });
  } catch {
    // Diagnostics never change the original refusal.
  }
}

/** Main-side holds keep only their closed class, code and throw-site function names. */
export function observeMainLaunchHold(operation: string, error: unknown): void {
  try {
    if (!OBSERVED_OPERATIONS.has(operation)) return;
    const source =
      error instanceof BackendRoutingError
        ? 'routing'
        : error instanceof HostClientError
          ? 'client'
          : 'main';
    const name = error instanceof Error ? error.name : undefined;
    logger.diagnostic('Launch operation held', {
      operation,
      source,
      name: typeof name === 'string' && ERROR_NAME.test(name) ? name : null,
      code: token(ownValue(error, 'code')),
      outcome: token(ownValue(error, 'outcome')),
      frames: throwSites(error),
    });
  } catch {
    // Diagnostics never change the original refusal.
  }
}
