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
  const observed: { signature: string; preparationId: string; ready: boolean[] }[] = [];
  const Probe = ({ checks }: { checks: ProvisioningProviderCheck[] }): null => {
    const readiness = useCapturedTeamLaunchReadiness({ ...input, checks });
    useEffect(() => {
      observed.push({
        signature: readiness.draftSignature,
        preparationId: readiness.preparationId,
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
    expect(observed.at(-1)?.preparationId).toBe(preparationId);
    await act(async () => vi.advanceTimersByTimeAsync(2));
    // The first expiry renews every check under a new preparation; older proofs no longer apply.
    expect(observed.at(-1)?.preparationId).not.toBe(preparationId);
    expect(observed.at(-1)?.ready).toEqual([false, false]);
    await act(async () => vi.advanceTimersByTimeAsync(1_000));
    expect(observed.at(-1)?.ready).toEqual([false, false]);
  } finally {
    await act(async () => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

type Input = Parameters<typeof useCapturedTeamLaunchReadiness>[0];
type Readiness = ReturnType<typeof useCapturedTeamLaunchReadiness>;

it('refreshes the dialog at each matching observation expiry without extending proof validity', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.createElement('div');
  const root = createRoot(container);
  const onReadiness = vi.fn<(readiness: Readiness) => void>();
  const preparationId = '00000000-0000-4000-8000-000000000001';
  const input: Input = {
    sourceRevision: 'source',
    open: true,
    teamName: hostTeamSelectionKey('clock-owner'),
    preparationId,
    cwd: '/test',
    selectedModelChecks: [],
    limitContext: false,
    draft: null,
    checks: [],
    fence: {
      preparationId,
      busy: false,
      refreshPreparation: vi.fn(),
      acquire: vi.fn(() => true),
      runPreflight: vi.fn<Input['fence']['runPreflight']>(),
      release: vi.fn(),
    },
  };

  const Harness = ({ value }: { value: Input }): null => {
    const readiness = useCapturedTeamLaunchReadiness(value);
    useEffect(() => {
      onReadiness(readiness);
    });
    return null;
  };

  const current = (): Readiness => {
    const readiness = onReadiness.mock.lastCall?.[0];
    if (!readiness) throw new Error('Expected a committed dialog observation');
    return readiness;
  };
  try {
    await act(async () => root.render(<Harness value={input} />));
    const draftSignature = current().draftSignature;
    const makeCheck = (
      providerId: ProvisioningProviderCheck['providerId'],
      expiresAt: number
    ): ProvisioningProviderCheck => ({
      providerId,
      status: 'ready',
      details: [],
      capturedTeamDraftSignature: draftSignature,
      capturedTeamReadiness: {
        handleId: 'clock-owner',
        preparationId,
        launchId: 'launch',
        rosterRevision: 'roster',
        selectionSignature: capturedTeamSelectionSignature(input),
        expiresAt,
      },
    });
    const checks = [makeCheck('opencode', 1_100), makeCheck('codex', 1_200)];
    await act(async () => root.render(<Harness value={{ ...input, checks }} />));
    expect(current().permits('opencode', 1_099)).toBe(true);
    expect(current().permits('opencode', 1_100)).toBe(false);
    expect(current().permits('codex', 1_100)).toBe(true);

    const beforeFirstExpiry = onReadiness.mock.calls.length;
    await act(async () => vi.advanceTimersByTimeAsync(101));
    expect(onReadiness.mock.calls.length).toBeGreaterThan(beforeFirstExpiry);
    expect(current().permits('opencode', 1_101)).toBe(false);
    // The first expiry renews every check under a new preparation; older proofs no longer apply.
    expect(current().preparationId).not.toBe(preparationId);
    expect(current().permits('codex', 1_101)).toBe(false);

    const beforeSecondExpiry = onReadiness.mock.calls.length;
    await act(async () => vi.advanceTimersByTimeAsync(100));
    expect(onReadiness.mock.calls.length).toBeGreaterThan(beforeSecondExpiry);
    expect(current().permits('codex', 1_201)).toBe(false);

    const settled = onReadiness.mock.calls.length;
    await act(async () => vi.advanceTimersByTimeAsync(1_000));
    expect(onReadiness.mock.calls.length).toBe(settled);
  } finally {
    await act(async () => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
