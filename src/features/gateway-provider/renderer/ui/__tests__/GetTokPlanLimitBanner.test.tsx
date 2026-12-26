import { act } from 'react';
import { createRoot } from 'react-dom/client';

import { appI18n } from '@features/localization/renderer/composition/createI18nextInstance';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { GetTokPlanLimitBanner } from '../GetTokPlanLimitBanner';

import type { GetTokNativeApi, GetTokSnapshot } from '../../../contracts';
import type { PlanLimitNoticeMember } from '../../view-models/getTokPlanLimitNotice';
import type { MemberRuntimeAdvisory } from '@shared/types';

const native = vi.hoisted(() => ({
  openPortal: vi.fn(async () => undefined),
  refresh: vi.fn(async () => undefined),
  getSnapshot: vi.fn(),
  onChanged: vi.fn(() => () => undefined),
}));
vi.mock('@renderer/api', () => ({
  api: { gatewayProvider: { nativeGetTok: native as unknown as GetTokNativeApi } },
}));

const UPGRADE_URL = 'https://gettok.example/subscriptions?intent=upgrade';
const limited = (periodEndsAt: string): MemberRuntimeAdvisory => ({
  kind: 'api_error',
  observedAt: '2026-12-12T10:00:00.000Z',
  reasonCode: 'quota_exhausted',
  message: 'GetTok Lite plan: monthly usage limit exceeded.',
  planLimit: {
    source: 'gettok',
    window: 'paid_period',
    periodEndsAt,
    planName: 'Lite',
    upgradeUrl: UPGRADE_URL,
    detail: 'GetTok Lite plan: monthly usage limit exceeded.',
  },
});
// Notice state is keyed by window + block end and outlives mounts, so each test uses its own end.
const membersFor = (periodEndsAt: string): PlanLimitNoticeMember[] => [
  { name: 'alice', runtimeAdvisory: limited(periodEndsAt) },
  { name: 'bob', runtimeAdvisory: limited(periodEndsAt) },
  { name: 'carol' },
];
const connected = (sequence: number, status: GetTokSnapshot['status'] = null): GetTokSnapshot => ({
  sequence,
  phase: 'connected',
  status,
  models: [],
  refreshing: false,
  stale: false,
  message: null,
});

const PAID_PERIOD = {
  kind: 'paid_period',
  unit: 'usd',
  startsAt: '2026-12-12T10:00:00.000Z',
  endsAt: '2027-01-12T10:00:00.000Z',
  limit: '20',
  used: '15',
  remaining: '5',
  unlimited: false,
} as const;
const STATUS: NonNullable<GetTokSnapshot['status']> = {
  observedAt: '2026-12-12T10:00:00.000Z',
  available: true,
  reason: null,
  subscription: null,
  windows: [],
  freshness: 'current',
};

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  native.getSnapshot.mockResolvedValue(connected(1));
  await appI18n.changeLanguage('en');
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.clearAllMocks();
});

const button = (label: string): HTMLButtonElement =>
  [...host.querySelectorAll('button')].find((item) => item.textContent?.includes(label))!;

it('shows one deduplicated notice and opens the reported upgrade page through main', async () => {
  await act(async () =>
    root.render(<GetTokPlanLimitBanner members={membersFor('2099-01-12T10:00:00.000Z')} />)
  );

  expect(host.querySelectorAll('[data-testid="gettok-plan-limit-banner"]')).toHaveLength(1);
  const text = host.textContent ?? '';
  expect(text).toContain('Agent Teams AI subscription limit reached (paid period)');
  expect(text).toContain('Lite plan');
  // A paid-period limit has no reset inside the period, only its end.
  expect(text).toContain('Paid period ends:');
  expect(text).toContain('comes back when the paid period renews');
  expect(text).not.toContain('Reset time unknown');
  expect(text).toContain('Agents paused: 2');
  expect(text).not.toContain('{');

  await act(async () => button('Upgrade plan').click());
  expect(native.openPortal).toHaveBeenCalledExactlyOnceWith({ upgradeUrl: UPGRADE_URL });

  await act(async () => button('Details').click());
  expect(host.textContent).toContain('alice, bob');
  expect(host.textContent).toContain('Period ends');
  expect(host.textContent).toContain('Agent Teams AI says');
});

it('localizes the notice and keeps a dismissal across remounts', async () => {
  await appI18n.changeLanguage('ru');
  const members = membersFor('2099-02-12T10:00:00.000Z');
  await act(async () => root.render(<GetTokPlanLimitBanner members={members} />));

  expect(host.textContent).toContain('Достигнут лимит подписки Agent Teams AI (оплаченный период)');
  expect(host.textContent).toContain('Оплаченный период закончится:');
  expect(host.textContent).toContain('Улучшить план');
  expect(host.textContent).toContain('Подробнее');

  const dismiss = host.querySelector('button[aria-label="Скрыть уведомление о лимите"]');
  await act(async () => (dismiss as HTMLButtonElement).click());
  expect(host.querySelector('[data-testid="gettok-plan-limit-banner"]')).toBeNull();

  act(() => root.unmount());
  root = createRoot(host);
  await act(async () => root.render(<GetTokPlanLimitBanner members={members} />));
  expect(host.querySelector('[data-testid="gettok-plan-limit-banner"]')).toBeNull();
});

it('refreshes GetTok on return and hides once a later status shows allowance again', async () => {
  await act(async () =>
    root.render(<GetTokPlanLimitBanner members={membersFor('2099-03-12T10:00:00.000Z')} />)
  );
  await act(async () => button('Upgrade plan').click());
  const banner = (): Element | null =>
    host.querySelector('[data-testid="gettok-plan-limit-banner"]');

  // Still exhausted after the first return: the notice stays.
  native.getSnapshot.mockResolvedValue(
    connected(2, { ...STATUS, windows: [{ ...PAID_PERIOD, remaining: '0' }] })
  );
  await act(async () => window.dispatchEvent(new Event('focus')));
  expect(native.refresh).toHaveBeenCalledTimes(1);
  expect(banner()).not.toBeNull();

  native.getSnapshot.mockResolvedValue(connected(3, { ...STATUS, windows: [PAID_PERIOD] }));
  await act(async () => window.dispatchEvent(new Event('focus')));
  expect(native.refresh).toHaveBeenCalledTimes(2);
  expect(banner()).toBeNull();

  // Restored: returning again no longer polls GetTok.
  await act(async () => window.dispatchEvent(new Event('focus')));
  expect(native.refresh).toHaveBeenCalledTimes(2);
});
