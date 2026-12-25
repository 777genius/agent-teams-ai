import { HostTeamOperationError } from '@features/agent-backend/renderer';

import type { TranslationNamespace } from '@features/localization';
import type { TFunction } from 'i18next';

type TeamTranslator = TFunction<TranslationNamespace, undefined>;

/** The text that explains a refused Host team operation, by the code the Host sent. */
const HOST_TEAM_OPERATION_ERROR_KEYS = {
  hold: 'editTeam.hostErrors.hold',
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
const SELF_DESCRIBING_CODES = new Set(['saved-config-changed', 'save-unresolved']);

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
  if (!(error instanceof HostTeamOperationError)) return null;
  // A hold the Host refused outright (running team, full launch history) needs a stop, not a wait.
  const key =
    (error.code === 'hold' || error.code === 'held') && error.outcome === 'rejected'
      ? 'editTeam.hostErrors.holdRejected'
      : ((HOST_TEAM_OPERATION_ERROR_KEYS as Record<string, string | undefined>)[error.code] ??
        'editTeam.hostErrors.generic');
  const text = overrides?.[error.code] ?? t(key as 'editTeam.hostErrors.generic');
  if (SELF_DESCRIBING_CODES.has(error.code)) return text;
  if (error.outcome === 'unknown') return `${text} ${t('editTeam.hostErrors.outcomeUnknown')}`;
  if (error.outcome === 'not-dispatched' || error.outcome === 'rejected')
    return `${text} ${t('editTeam.hostErrors.notApplied')}`;
  return text;
}
