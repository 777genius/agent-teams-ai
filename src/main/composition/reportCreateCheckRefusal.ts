import { createLogger } from '../../shared/utils/logger';
import { readStackFunctionNames } from '../../shared/utils/stackFunctionNames';

// reportCreateCheckRefusal.ts preserves the existing coarse Create check row and
// adds bounded refusal detail. Only closed codes and function categories reach
// the sink; errors, stacks, source identities and paths are never retained.

/** CreateCheckStage identifies the existing foreground preparation boundary. */
export type CreateCheckStage = 'capture' | 'draft' | 'prepare';
/** CreateCheckSite identifies one allowlisted caller in a refused preparation. */
type CreateCheckSite =
  | 'unknown'
  | 'sender-current'
  | 'registry'
  | 'capture-target'
  | 'source-refresh'
  | 'runtime-transport'
  | 'configured-draft'
  | 'model-preparation';
/** Process-local detail observations are bounded independently of ordinary refusal rows. */
let detailObservations = 0;
/** Stack frames inspected for one refusal site. */
const MAX_SITE_FRAMES = 32;
/** Closed routing codes contain no user or source values. */
const detailReasons = new Set([
  'invalid',
  'conflict',
  'busy',
  'held',
  'hold',
  'unavailable',
  'invalid-binding',
  'binding-conflict',
  'budget-blocked',
  'shutting-down',
  'forbidden',
]);

/** Classify only native stack function tokens; unrecognized frames remain unknown. */
function refusalSite(error: unknown): CreateCheckSite {
  try {
    const frames = readStackFunctionNames(error, MAX_SITE_FRAMES);
    const matches = (name: string) =>
      frames.some((frame) => new RegExp('(?:^|[.$])' + name + '(?:[$\\d_]+)?$').test(frame));
    if (matches('assertBackendRequestGuard')) return 'sender-current';
    if (matches('registry')) return 'registry';
    if (matches('captureTeamCreation')) return 'capture-target';
    if (matches('refreshLaunchConfiguration')) return 'source-refresh';
    if (matches('prepareCapturedRuntimeTransport') || matches('prepareRetainedRuntimeTransport'))
      return 'runtime-transport';
    if (matches('captureConfiguredHostTeamDraft')) return 'configured-draft';
    if (matches('prepareCreatedHostTeam')) return 'model-preparation';
  } catch {
    // A stack formatter cannot replace the original refusal or affect admission.
  }
  return 'unknown';
}

/** Whole milliseconds since the refused preparation started; unmeasured or out-of-range is null. */
function boundedElapsedMs(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const rounded = Math.round(value);
  return rounded >= 0 && rounded <= 86_400_000 ? rounded : null;
}

/**
 * Report a refused check without invoking code getters or replacing the caller's result.
 * `elapsedMs` separates a refusal at the start of preparation from one observed only
 * when a stalled preparation was later torn down.
 */
export function reportCreateCheckRefusal(
  stage: CreateCheckStage,
  error: unknown,
  elapsedMs?: number
): void {
  let code: unknown;
  let logger: ReturnType<typeof createLogger>;
  try {
    code = Object.getOwnPropertyDescriptor(error ?? {}, 'code')?.value;
    const reason = ['invalid', 'conflict', 'busy', 'held', 'hold'].includes(code as string)
      ? code
      : 'unavailable';
    logger = createLogger('IPC:AgentBackend');
    logger.diagnostic('Create check', { stage, reason });
  } catch {
    // An unavailable coarse sink cannot supply detail or replace the original refusal.
    return;
  }
  try {
    if (detailObservations++ >= 8) return;
    logger.diagnostic('Create check detail', {
      stage,
      reason: typeof code === 'string' && detailReasons.has(code) ? code : 'unavailable',
      site: refusalSite(error),
      elapsedMs: boundedElapsedMs(elapsedMs),
    });
  } catch {
    // A failed diagnostic sink cannot change the original denied result or authorize a retry.
  }
}
