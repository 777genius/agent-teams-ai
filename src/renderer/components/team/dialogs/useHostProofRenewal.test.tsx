// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';

import { expect, it, vi } from 'vitest';

import { HOST_PROOF_MAX_RENEWALS, useHostProofRenewal } from './useHostProofRenewal';

const Probe = (props: {
  expiresAt: number;
  resetKey: string;
  onCount(count: number): void;
}): null => {
  props.onCount(
    useHostProofRenewal({ active: true, expiresAt: props.expiresAt, resetKey: props.resetKey })
  );
  return null;
};

it('renews a lapsed proof a bounded number of times and restarts for a changed draft', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.setSystemTime(new Date('2026-12-01T10:00:00.000Z'));
  const root = createRoot(document.createElement('div'));
  let count = -1;
  const render = (expiresAt: number, resetKey: string) =>
    act(() =>
      root.render(<Probe expiresAt={expiresAt} resetKey={resetKey} onCount={(c) => (count = c)} />)
    );
  try {
    render(Date.now() + 1_000, 'draft-a');
    expect(count).toBe(0);
    await act(async () => void vi.advanceTimersByTime(1_100));
    expect(count).toBe(1);
    for (let renewal = 2; renewal <= HOST_PROOF_MAX_RENEWALS + 2; renewal++) {
      render(Date.now() + 1_000, 'draft-a');
      await act(async () => void vi.advanceTimersByTime(1_100));
    }
    expect(count).toBe(HOST_PROOF_MAX_RENEWALS);
    render(Date.now() + 1_000, 'draft-b');
    expect(count).toBe(0);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
