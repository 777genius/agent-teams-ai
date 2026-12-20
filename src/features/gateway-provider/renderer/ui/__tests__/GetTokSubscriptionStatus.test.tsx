import { act } from 'react';
import { I18nextProvider } from 'react-i18next';
import { createRoot } from 'react-dom/client';

import { createI18nextInstance } from '@features/localization/renderer/composition/createI18nextInstance';
import { TooltipProvider } from '@renderer/components/ui/tooltip';
import { expect, it, vi } from 'vitest';

import { GetTokSubscriptionStatus } from '../GetTokSubscriptionStatus';

import type { GetTokSnapshot } from '../../../contracts';

vi.mock('@renderer/api', () => ({ api: { gatewayProvider: {} } }));

it.each(['card', 'compact'] as const)(
  'announces allowance, restrictions and connection changes in a stable %s polite region',
  async (variant) => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const instance = createI18nextInstance('en');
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
          ...(['daily', 'weekly'] as const).map((kind) => ({
            kind,
            unit: 'USD',
            startsAt: '2026-12-06T00:00:00Z',
            endsAt: '2026-12-07T00:00:00Z',
            limit: '2',
            used: '0',
            remaining: '2',
            unlimited: false,
          })),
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
          <I18nextProvider i18n={instance}>
            <TooltipProvider>
              <GetTokSubscriptionStatus
                variant={variant}
                snapshot={value}
                onSignIn={action}
                onCancel={action}
                onDisconnect={action}
                onRefresh={action}
                onPortal={action}
              />
            </TooltipProvider>
          </I18nextProvider>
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
      for (const restriction of updated.status!.windows.slice(1)) {
        restriction.used = '2';
        restriction.remaining = '0';
      }
      await render(updated);
      expect(host.querySelector('[aria-live="polite"]')).toBe(live);
      expect(live?.textContent).toContain('5 USD remaining');
      expect(live?.textContent).not.toContain('7 USD remaining');
      expect(live?.textContent).toContain('Daily: 0 USD');
      expect(live?.textContent).toContain('Weekly: 0 USD');
      expect(live?.querySelector('button')).toBeNull();
      expect(host.querySelectorAll('button').length).toBeGreaterThan(0);
      expect(action).not.toHaveBeenCalled();
      await act(async () => instance.changeLanguage('ru'));
      expect(live?.textContent).toContain('Осталось 5 USD');
      expect(live?.textContent).not.toContain('5 USD remaining');
      updated.status!.windows[0].unlimited = true;
      await render(updated);
      expect(live?.textContent).toContain('Без ограничений: USD');
      updated.phase = 'reauth_required';
      await render(updated);
      expect(host.querySelector('[aria-live="polite"]')).toBe(live);
      expect(live?.textContent).toContain(
        'Sign in again to continue using your Agent Teams AI subscription'
      );
    } finally {
      await act(async () => root.unmount());
    }
  }
);

it('shows the card under the app name without a heading or the upstream brand', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const instance = createI18nextInstance('en');
  const host = document.createElement('div');
  const root = createRoot(host);
  const action = vi.fn();
  const base: GetTokSnapshot = {
    sequence: 1,
    phase: 'disconnected',
    status: null,
    models: [],
    refreshing: false,
    stale: false,
    message: null,
  };
  const render = (value: GetTokSnapshot) =>
    act(async () => {
      root.render(
        <I18nextProvider i18n={instance}>
          <TooltipProvider>
            <GetTokSubscriptionStatus
              snapshot={value}
              onSignIn={action}
              onCancel={action}
              onDisconnect={action}
              onRefresh={action}
              onPortal={action}
            />
          </TooltipProvider>
        </I18nextProvider>
      );
    });
  const headline = () =>
    host.querySelector('[data-testid="gettok-subscription-headline"]')?.textContent;
  try {
    await render(base);
    expect(host.querySelector('h1, h2, h3, h4')).toBeNull();
    expect(headline()).toBe('Use your Agent Teams AI subscription');
    expect(Array.from(host.querySelectorAll('button')).map((button) => button.textContent)).toEqual(
      ['Sign in']
    );
    for (const phase of ['authorizing', 'reauth_required', 'unavailable'] as const) {
      await render({ ...base, phase });
      expect(host.textContent).not.toMatch(/gettok/i);
    }
    await render({ ...base, phase: 'connected', accountId: '1' });
    expect(headline()).toMatch(/^Connected to Agent Teams AI/);
    expect(host.textContent).not.toMatch(/gettok/i);
    await act(async () => instance.changeLanguage('ru'));
    await render(base);
    expect(headline()).toBe('Используйте подписку Agent Teams AI');
    expect(host.querySelector('button')?.textContent).toBe('Войти');
  } finally {
    await act(async () => root.unmount());
  }
});
