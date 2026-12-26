import { useCallback, useEffect, useRef } from 'react';

import { useStore } from '@renderer/store';
import { isTeamProvisioningActive } from '@renderer/store/slices/teamSlice';
import { isPendingProvisioningRunId } from '@renderer/store/team/pendingProvisioningRun';

/**
 * Closes the dialog once a launch is in flight: the team page shows its progress, member statuses
 * and failure. The dialog's own submit counts only from the launch itself, so that a Stop, roster
 * save or validation that fails before it still has the dialog to report in.
 */
export function useLaunchHandover(input: {
  open: boolean;
  enabled: boolean;
  teamName: string | null | undefined;
  isSubmitting: boolean;
  handOver: () => void;
}): { launchInFlight: boolean; markSubmit: () => void } {
  const { open, enabled, isSubmitting, handOver } = input;
  const teamName = input.teamName ?? '';
  const launchInFlight = useStore((s) =>
    teamName ? isTeamProvisioningActive(s, teamName) : false
  );
  const runId = useStore((s) => s.currentProvisioningRunIdByTeam?.[teamName] ?? null);
  const latestRunId = useRef(runId);
  latestRunId.current = runId;
  const submittedOver = useRef<string | null>(null);
  const markSubmit = useCallback(() => {
    submittedOver.current = latestRunId.current;
  }, []);

  useEffect(() => {
    if (!open || !enabled || !launchInFlight) return;
    const ownLaunch =
      runId !== null && isPendingProvisioningRunId(runId) && runId !== submittedOver.current;
    if (isSubmitting && !ownLaunch) return;
    handOver();
  }, [enabled, handOver, isSubmitting, launchInFlight, open, runId]);

  return { launchInFlight, markSubmit };
}
