import { createLogger } from '@shared/utils/logger';
import { readStackFunctionNames } from '@shared/utils/stackFunctionNames';

import { BackendRoutingError } from '../../application/backendBinding';
import { HostClientError } from '../../infrastructure/selectedHostProfile';

const logger = createLogger('Feature:AgentBackendLaunchHold');

/** Launch mutations whose hold provenance the closed renderer projection erases. */
const OBSERVED_OPERATIONS = new Set([
  'team.launch.capture',
  'team.launch.start',
  'team.launch.retry',
  'team.launch.probe.start',
  // A member open is a launch too; its Main hold otherwise reaches callers only as `hold/unknown`.
  'runtime.open',
  // A roster read or Add refused by Main reaches the Add dialog only as 'Saved team settings unavailable (hold)'.
  'team.roster.read',
  'team.roster.replace',
]);
const TOKEN = /^[a-z0-9][a-z0-9-]{0,63}$/;
const ERROR_NAME = /^[A-Za-z][A-Za-z0-9]{0,63}$/;
const MAX_FRAMES = 6;
// Only fixed Host phrases (letters and spaces); ids, paths, digits and punctuation never match.
const HOST_PHRASE = /^(?:The original |Original )?Host [A-Za-z ]{1,80}$/;

function phrase(error: unknown): string | null {
  const message = error instanceof Error ? error.message : undefined;
  return typeof message === 'string' && HOST_PHRASE.test(message) ? message : null;
}

function token(value: unknown): string | null {
  return typeof value === 'string' && TOKEN.test(value) ? value : null;
}

function ownValue(value: unknown, key: string): unknown {
  return value && typeof value === 'object'
    ? Object.getOwnPropertyDescriptor(value, key)?.value
    : undefined;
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
      message: phrase(error),
      // Function names only; messages, paths and payload values never enter the logger.
      frames: readStackFunctionNames(error, MAX_FRAMES),
    });
  } catch {
    // Diagnostics never change the original refusal.
  }
}
