import { createdTeamSelectionSignature } from '@shared/utils/createdTeamReadiness';

import { prepareCreatedHostTeam } from '../application/createdHostTeam';

import type { BackendRequestGuard } from '../application/backendBinding';
import type { CapturedTeamCreationPort } from '../application/createdHostTeam';
import type { ForegroundModelChecks } from '../application/ForegroundModelChecks';
import type { CapturedCreationAccounts } from './CapturedCreationAccounts';
import type { TeamCreateRequest } from '@shared/types/team';

/** The foreground epoch includes the transient account selection, never a saved settings field. */
export function prepareCreatedAccountTeam(options: {
  checks: ForegroundModelChecks;
  accounts: CapturedCreationAccounts;
  capture(contextId: string, guard: BackendRequestGuard): Promise<CapturedTeamCreationPort>;
  contextId: string;
  preparationId: string;
  draft: TeamCreateRequest;
  guard: BackendRequestGuard;
  connectionContextToken?: string;
}) {
  const draft = structuredClone(options.draft);
  const identity = JSON.stringify([
    options.contextId,
    options.preparationId,
    options.connectionContextToken,
    createdTeamSelectionSignature(draft),
  ]);
  return options.checks.run(identity, async (isLatest) => {
    const guard = { isCurrent: () => isLatest() && options.guard.isCurrent() };
    await options.accounts.bind(
      options.contextId,
      options.preparationId,
      draft,
      guard,
      options.connectionContextToken
    );
    const target = await options.capture(options.contextId, guard);
    return prepareCreatedHostTeam({
      target,
      contextId: options.contextId,
      preparationId: options.preparationId,
      draft,
      guard,
    });
  });
}

export function createAccountTeamPreparation(
  options: Pick<Parameters<typeof prepareCreatedAccountTeam>[0], 'checks' | 'accounts' | 'capture'>
) {
  return (
    contextId: string,
    preparationId: string,
    draft: TeamCreateRequest,
    guard: BackendRequestGuard,
    connectionContextToken?: string
  ) =>
    prepareCreatedAccountTeam({
      ...options,
      contextId,
      preparationId,
      draft,
      guard,
      ...(connectionContextToken ? { connectionContextToken } : {}),
    });
}
