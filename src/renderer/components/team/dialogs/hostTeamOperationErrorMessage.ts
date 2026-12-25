import { HostTeamOperationError } from '@features/agent-backend/renderer';

import type { TranslationNamespace } from '@features/localization';
import type { TFunction } from 'i18next';

type TeamTranslator = TFunction<TranslationNamespace, undefined>;

/** The text that explains a refused Host team operation, by the code the Host sent. */
const HOST_TEAM_OPERATION_ERROR_KEYS = {
  hold: 'editTeam.hostErrors.hold',
  conflict: 'editTeam.hostErrors.conflict',
  invalid: 'editTeam.hostErrors.invalid',
  'invalid-saved-member-edit': 'editTeam.hostErrors.invalid',
  'invalid-roster-intent': 'editTeam.hostErrors.invalid',
  forbidden: 'editTeam.hostErrors.forbidden',
  refused: 'editTeam.hostErrors.refused',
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

/**
 * Readable text for a failed Host team operation, or null when the error is not one.
 * The raw "Host team operation hold (...)" message is an internal code and is never shown.
 */
export function describeHostTeamOperationError(t: TeamTranslator, error: unknown): string | null {
  if (!(error instanceof HostTeamOperationError)) return null;
  const key =
    (HOST_TEAM_OPERATION_ERROR_KEYS as Record<string, string | undefined>)[error.code] ??
    'editTeam.hostErrors.generic';
  return t(key as 'editTeam.hostErrors.generic');
}
