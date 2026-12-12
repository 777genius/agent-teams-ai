import { act } from 'react';
import { createRoot } from 'react-dom/client';

import { appI18n } from '@features/localization/renderer/composition/createI18nextInstance';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { GetTokPlanLimitBanner } from '../GetTokPlanLimitBanner';

import type { GetTokNativeApi, GetTokSnapshot } from '../../../contracts';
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
const limited = (resetsAt: string): MemberRuntimeAdvisory => ({
  kind: 'api_error',
  observedAt: '2026-12-12T10:00:00.000Z',
  reasonCode: 'quota_exhausted',
  message: 'GetTok Lite plan: monthly usage limit exceeded.',
  planLimit: {
    source: 'gettok',
    code: 'native_subscription_allowance_exhausted',
    window: 'monthly',
    resetsAt,
    planName: 'Lite',
    upgradeUrl: UPGRADE_URL,
    detail: 'GetTok Lite plan: monthly usage limit exceeded.',
  },
});
const members = [
  { name: 'alice', runtimeAdvisory: limited('2099-01-12T10:00:00.000Z') },
  { name: 'bob', runtimeAdvisory: limited('2099-01-12T10:00:00.000Z') },
  { name: 'carol' },
];

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  native.getSnapshot.mockResolvedValue({
    sequence: 1,
    phase: 'connected',
    status: null,
    models: [],
    refreshing: false,
    stale: false,
    message: null,
  } satisfies GetTokSnapshot);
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
  await act(async () => root.render(<GetTokPlanLimitBanner members={members} />));

  expect(host.querySelectorAll('[data-testid="gettok-plan-limit-banner"]')).toHaveLength(1);
  const text = host.textContent ?? '';
  expect(text).toContain('GetTok plan limit reached (monthly)');
  expect(text).toContain('Lite plan');
  expect(text).toContain('Resets:');
  expect(text).toContain('Agents paused: 2');
  expect(text).not.toContain('{');

  await act(async () => button('Upgrade plan').click());
  expect(native.openPortal).toHaveBeenCalledExactlyOnceWith({ upgradeUrl: UPGRADE_URL });

  await act(async () => button('Details').click());
  expect(host.textContent).toContain('alice, bob');
  expect(host.textContent).toContain('GetTok says');
});

it('localizes the notice and hides it after dismissal', async () => {
  await appI18n.changeLanguage('ru');
  await act(async () => root.render(<GetTokPlanLimitBanner members={members} />));

  expect(host.textContent).toContain('Достигнут лимит плана GetTok (месячный)');
  expect(host.textContent).toContain('Улучшить план');
  expect(host.textContent).toContain('Подробнее');

  const dismiss = host.querySelector('button[aria-label="Скрыть уведомление о лимите"]');
  await act(async () => (dismiss as HTMLButtonElement).click());
  expect(host.querySelector('[data-testid="gettok-plan-limit-banner"]')).toBeNull();
});
