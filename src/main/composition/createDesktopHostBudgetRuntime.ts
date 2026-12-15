import { captureHostBudgetRuntime } from '@features/agent-backend/main';

import type { CapturedHostReadScope } from '@features/agent-backend/main';

interface DesktopBudgetScope {
  feature: CapturedHostReadScope['feature'];
  selected: boolean;
}

/** The existing local usage ledger is independent of the currently visible tab. */
export function createDesktopHostBudgetRuntime(current: () => DesktopBudgetScope | undefined) {
  return async (logicalTeamName: string) => {
    const original = current();
    if (!original) throw new Error('Captured local budget owner unavailable');
    if (!original.selected) return undefined;
    return captureHostBudgetRuntime(
      {
        feature: original.feature,
        contextId: 'local',
        isCurrent: () => current() === original && original.selected,
      },
      logicalTeamName
    );
  };
}
