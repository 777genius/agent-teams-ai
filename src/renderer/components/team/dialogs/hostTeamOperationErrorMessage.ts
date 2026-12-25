import { HostTeamOperationError } from '@features/agent-backend/renderer';

import type { TranslationNamespace } from '@features/localization';
import type { TFunction } from 'i18next';

type TeamTranslator = TFunction<TranslationNamespace, undefined>;

/** The text that explains a refused Host team operation, by the code the Host sent. */
const HOST_TEAM_OPERATION_ERROR_KEYS = {
  hold: 'editTeam.hostErrors.hold',
  'stop-required': 'editTeam.hostErrors.stopRequired',
  'lead-busy': 'editTeam.hostErrors.leadBusy',
  'lead-restart-rolled-back': 'editTeam.hostErrors.leadRestartRolledBack',
  held: 'editTeam.hostErrors.hold',
  conflict: 'editTeam.hostErrors.conflict',
  invalid: 'editTeam.hostErrors.invalid',
  'invalid-saved-member-edit': 'editTeam.hostErrors.invalid',
  'invalid-roster-intent': 'editTeam.hostErrors.invalid',
  'invalid-result': 'editTeam.hostErrors.invalidResult',
  forbidden: 'editTeam.hostErrors.forbidden',
  refused: 'editTeam.hostErrors.refused',
  rejected: 'editTeam.hostErrors.refused',
  busy: 'editTeam.hostErrors.busy',
  'budget-blocked': 'editTeam.hostErrors.budgetBlocked',
  'shutting-down': 'editTeam.hostErrors.shuttingDown',
  'context-changed': 'editTeam.hostErrors.contextChanged',
  'saved-config-changed': 'editTeam.hostErrors.savedConfigChanged',
  'save-unresolved': 'editTeam.hostErrors.saveUnresolved',
  unavailable: 'editTeam.hostErrors.unavailable',
  'owner-unavailable': 'editTeam.hostErrors.unavailable',
  'runtime-unavailable': 'editTeam.hostErrors.unavailable',
  'team-unavailable': 'editTeam.hostErrors.unavailable',
  'transport-unavailable': 'editTeam.hostErrors.unavailable',
  unsupported: 'editTeam.hostErrors.unsupported',
} as const;

/** Codes whose text already says the change was not applied, so no outcome sentence follows. */
const SELF_DESCRIBING_CODES = new Set([
  'saved-config-changed',
  'save-unresolved',
  'lead-restart-rolled-back',
]);

const HOST_ERROR_MESSAGE = /Host team operation ([a-z-]+) \((not-dispatched|rejected|unknown)\)/;

/** An error that crossed IPC keeps only its message (or the original as `causeError`); both name the Host code. */
function asHostTeamOperationError(error: unknown): HostTeamOperationError | null {
  if (error instanceof HostTeamOperationError) return error;
  const cause = (error as { causeError?: unknown } | null)?.causeError;
  if (cause instanceof HostTeamOperationError) return cause;
  const match = error instanceof Error ? HOST_ERROR_MESSAGE.exec(error.message) : null;
  return match ? new HostTeamOperationError(match[1]!, match[2]!) : null;
}

/**
 * Readable text for a failed Host team operation, or null when the error is not one.
 * The raw "Host team operation hold (...)" message is an internal code and is never shown.
 * The outcome decides the closing sentence: an unknown result asks to check the team,
 * a change that was not dispatched or was refused says nothing was changed.
 */
export function describeHostTeamOperationError(
  t: TeamTranslator,
  error: unknown,
  /** Texts already translated for one flow, replacing the generic text of a code. */
  overrides?: Readonly<Record<string, string>>
): string | null {
  const refused = asHostTeamOperationError(error);
  if (!refused) return null;
  const key =
    (HOST_TEAM_OPERATION_ERROR_KEYS as Record<string, string | undefined>)[refused.code] ??
    'editTeam.hostErrors.generic';
  const text = overrides?.[refused.code] ?? t(key as 'editTeam.hostErrors.generic');
  if (SELF_DESCRIBING_CODES.has(refused.code)) return text;
  if (refused.outcome === 'unknown') return `${text} ${t('editTeam.hostErrors.outcomeUnknown')}`;
  if (refused.outcome === 'not-dispatched' || refused.outcome === 'rejected')
    return `${text} ${t('editTeam.hostErrors.notApplied')}`;
  return text;
}
