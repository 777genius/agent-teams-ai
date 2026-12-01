// @vitest-environment happy-dom
import { act, useEffect } from 'react';
import { createRoot } from 'react-dom/client';

import { hostTeamSelectionKey } from '@features/agent-backend/contracts';
import { capturedTeamSelectionSignature } from '@shared/utils/capturedTeamReadiness';
import { expect, it, vi } from 'vitest';

import { createProviderSubmissionFence } from './optionalProviderPreflight';
import { useCapturedTeamLaunchReadiness } from './useCapturedTeamLaunchReadiness';

import type { ProvisioningProviderCheck } from './provisioningProviderChecks';
import type { TeamProvisioningModelCheckRequest } from '@shared/types';

vi.mock('@renderer/store', () => ({
  useStore: (select: (state: Record<string, unknown>) => unknown) => select({}),
}));

it('refreshes each captured model readiness deadline without another provider update', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.setSystemTime(new Date('2026-12-01T10:00:00.000Z'));
  const initialTime = Date.now();
  const root = createRoot(document.createElement('div'));
  const handleId = 'test-owner';
  const preparationId = 'test-preparation';
  const selectedModelChecks: TeamProvisioningModelCheckRequest[] = [
    { providerId: 'codex', model: 'test-codex' },
    { providerId: 'opencode', model: 'test-opencode' },
  ];
  const input = {
    sourceRevision: 'test-revision',
    open: true,
    teamName: hostTeamSelectionKey(handleId),
    preparationId,
    cwd: '/test-project',
    selectedModelChecks,
    limitContext: false,
    draft: {},
    fence: createProviderSubmissionFence(),
  };
  const observed: { signature: string; ready: boolean[] }[] = [];
  const Probe = ({ checks }: { checks: ProvisioningProviderCheck[] }): null => {
    const readiness = useCapturedTeamLaunchReadiness({ ...input, checks });
    useEffect(() => {
      observed.push({
        signature: readiness.draftSignature,
        ready: selectedModelChecks.map((check) => readiness.permits(check.providerId, Date.now())),
      });
    });
    return null;
  };
  try {
    await act(async () => root.render(<Probe checks={[]} />));
    const signature = observed.at(-1)!.signature;
    expect(signature).not.toBe('');
    expect(observed.at(-1)?.ready).toEqual([false, false]);

    const checks: ProvisioningProviderCheck[] = selectedModelChecks.map((check, index) => ({
      providerId: check.providerId,
      status: 'ready',
      details: [],
      capturedTeamDraftSignature: signature,
      capturedTeamReadiness: {
        handleId,
        preparationId,
        launchId: 'test-launch',
        rosterRevision: 'test-roster',
        selectionSignature: capturedTeamSelectionSignature({
          ...input,
          selectedModelChecks: [check],
        }),
        expiresAt: initialTime + (index + 1) * 1_000,
      },
    }));
    await act(async () => root.render(<Probe checks={checks} />));
    expect(observed.at(-1)?.ready).toEqual([true, true]);

    await act(async () => vi.advanceTimersByTimeAsync(999));
    expect(observed.at(-1)?.ready).toEqual([true, true]);
    await act(async () => vi.advanceTimersByTimeAsync(2));
    expect(observed.at(-1)?.ready).toEqual([false, true]);
    await act(async () => vi.advanceTimersByTimeAsync(1_000));
    expect(observed.at(-1)?.ready).toEqual([false, false]);
  } finally {
    await act(async () => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
