import { createLogger } from '../../shared/utils/logger';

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
/** Only V8's original stack accessor may format an error; foreign property getters remain untouched. */
const nativeStackGetter = Object.getOwnPropertyDescriptor(new Error(), 'stack')?.get;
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
    const descriptor = Object.getOwnPropertyDescriptor(error ?? {}, 'stack');
    const stack =
      typeof descriptor?.value === 'string'
        ? descriptor.value
        : descriptor?.get && descriptor.get === nativeStackGetter
          ? Reflect.apply(descriptor.get, error, [])
          : undefined;
    const frames =
      typeof stack === 'string' && stack.length <= 16_384
        ? stack
            .split('\n')
            .slice(1, 33)
            .map(
              (line) => /^\s*at (?:async )?([A-Za-z_$][\w.$<>]*)\s*(?:\(|$)/.exec(line)?.[1] ?? ''
            )
        : [];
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

/** Report a refused check without invoking code getters or replacing the caller's result. */
export function reportCreateCheckRefusal(stage: CreateCheckStage, error: unknown): void {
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
    });
  } catch {
    // A failed diagnostic sink cannot change the original denied result or authorize a retry.
  }
}
