import { getAppTranslator } from '@features/localization/renderer';

import { isHostLaunchStartingError } from '../contracts/connections';

import { HostTeamOperationError } from './createHostTeamMutations';

/** The Stop that ran out of wait while a member was still starting tells the user to Stop again. */
export function withLaunchStartingText(error: unknown): unknown {
  return isHostLaunchStartingError(error) && error instanceof HostTeamOperationError
    ? new HostTeamOperationError(
        error.code,
        error.outcome,
        error.commandId,
        getAppTranslator('team')('detail.launchStarting.message')
      )
    : error;
}
