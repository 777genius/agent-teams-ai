import { act } from 'react';
import { createRoot } from 'react-dom/client';

import { expect, it, vi } from 'vitest';

import { GetTokSubscriptionStatus } from '../GetTokSubscriptionStatus';

import type { GetTokSnapshot } from '../../../contracts';

vi.mock('@renderer/api', () => ({ api: { gatewayProvider: {} } }));

it('announces a changed paid allowance in a stable polite region without including its actions', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement('div');
  const root = createRoot(host);
  const snapshot: GetTokSnapshot = {
    sequence: 1,
    phase: 'connected',
    accountId: '1',
    status: {
      observedAt: '2026-12-06T00:00:00Z',
      available: true,
      reason: null,
      freshness: 'current',
      subscription: {
        id: '10',
        planId: '20',
        planName: 'Synthetic plan',
        status: 'active',
        startsAt: '2026-12-01T00:00:00Z',
        endsAt: '2027-01-01T00:00:00Z',
        renewalStatus: 'active',
      },
      windows: [
        {
          kind: 'paid_period',
          unit: 'USD',
          startsAt: '2026-12-01T00:00:00Z',
          endsAt: '2027-01-01T00:00:00Z',
          limit: '10',
          used: '3',
          remaining: '7',
          unlimited: false,
        },
      ],
    },
    models: [],
    refreshing: false,
    stale: false,
    message: null,
  };
  const action = vi.fn();
  const render = (value: GetTokSnapshot) =>
    act(async () => {
      root.render(
        <GetTokSubscriptionStatus
          snapshot={value}
          onSignIn={action}
          onCancel={action}
          onDisconnect={action}
          onRefresh={action}
          onPortal={action}
        />
      );
    });
  try {
    await render(snapshot);
    const live = host.querySelector('[aria-live="polite"]');
    expect(live?.getAttribute('aria-atomic')).toBe('true');
    expect(live?.textContent).toContain('7 USD remaining');
    const updated = structuredClone(snapshot);
    updated.sequence = 2;
    updated.status!.windows[0].used = '5';
    updated.status!.windows[0].remaining = '5';
    await render(updated);
    expect(host.querySelector('[aria-live="polite"]')).toBe(live);
    expect(live?.textContent).toContain('5 USD remaining');
    expect(live?.textContent).not.toContain('7 USD remaining');
    expect(live?.querySelector('button')).toBeNull();
    expect(host.querySelectorAll('button').length).toBeGreaterThan(0);
    expect(action).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
  }
});
