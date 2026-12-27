import { api } from '@renderer/api';
import { confirm } from '@renderer/components/common/ConfirmDialog';

import type { useAppTranslation } from '@features/localization/renderer';
import type { OrganizationPlacementSelection } from '@features/organizations/contracts';

/** Capture the accepted team's placement and navigation for a funding-read retry. */
export function createTeamSetupCompletion(input: {
  placement: OrganizationPlacementSelection | null | undefined;
  request: { teamName: string; displayName?: string };
  cwd?: string;
  t: ReturnType<typeof useAppTranslation>['t'];
  onComplete: (name: string, cwd?: string) => Promise<void>;
  assertCurrent(): void;
}): () => Promise<void> {
  return async () => {
    input.assertCurrent();
    await assignCreatedTeamToOrganization({
      placement: input.placement,
      teamName: input.request.teamName,
      label: input.request.displayName || input.request.teamName,
      failureTitle: input.t('create.placementFailure.title', {
        defaultValue: 'Team created, not placed',
      }),
      failureMessage: input.t('create.placementFailure.message', {
        teamName: input.request.teamName,
        defaultValue: 'Assign this team from the Organization Map; do not create it again.',
      }),
      acknowledgeLabel: input.t('create.placementFailure.acknowledge', { defaultValue: 'Got it' }),
    });
    input.assertCurrent();
    await input.onComplete(input.request.teamName, input.cwd);
  };
}

/**
 * Organization placement is a separate post-create operation.
 * Never throw a placement failure back to the create operation: the team already
 * exists, and retrying creation would risk a duplicate team.
 */
export async function assignCreatedTeamToOrganization({
  placement,
  teamName,
  label,
  failureTitle,
  failureMessage,
  acknowledgeLabel,
}: {
  placement: OrganizationPlacementSelection | null | undefined;
  teamName: string;
  label: string;
  failureTitle: string;
  failureMessage: string;
  acknowledgeLabel: string;
}): Promise<void> {
  if (!placement) return;
  try {
    await api.organizations.assignTeamToUnit({
      ...placement,
      teamName,
      label,
    });
  } catch (error) {
    console.warn('[Organizations] Failed to place created team in organization', error);
    await confirm({
      mode: 'info',
      title: failureTitle,
      message: failureMessage,
      confirmLabel: acknowledgeLabel,
    });
  }
}
