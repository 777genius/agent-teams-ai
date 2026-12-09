import { describe, expect, it } from 'vitest';

import { getTokSubscriptionView } from '../../renderer/view-models/getTokSubscriptionView';

import { status } from './fixtures';

import type { GetTokSnapshot } from '../../contracts';

function snapshot(): GetTokSnapshot {
  const value = status();
  return {
    sequence: 1,
    phase: 'connected',
    accountId: '1',
    status: value,
    models: [],
    refreshing: false,
    stale: false,
    message: null,
  };
}
describe('GetTok subscription presentations', () => {
  it('keeps the paid-period fraction while showing an exhausted daily restriction', () => {
    const value = snapshot();
    value.status!.available = false;
    value.status!.reason = 'daily_limit_reached';
    value.status!.windows.push({
      kind: 'daily',
      unit: 'USD',
      startsAt: '2026-12-06T00:00:00Z',
      endsAt: '2026-12-07T00:00:00Z',
      limit: '5',
      used: '5',
      remaining: '0',
      unlimited: false,
    });
    const view = getTokSubscriptionView(value, 'en-US');
    expect(view.fraction).toBe(0.75);
    expect(view.available).toBe(false);
    expect(view.tooltip).toContain('daily limit reached');
    expect(view.tooltip).toContain('Daily: 0 USD');
    expect(view.tooltip).toContain('75 / 100 USD');
  });
  it.each([
    { limit: '0', used: '0', remaining: '0' },
    { limit: '100', used: '25', remaining: '95' },
    { limit: '100', used: 'NaN', remaining: '75' },
    { limit: '100', used: '25', remaining: null },
    { limit: '-1', used: '0', remaining: '1' },
  ])(
    'rejects invalid financial values without manufacturing a zero or denominator: %j',
    (values) => {
      const value = snapshot();
      Object.assign(value.status!.windows[0], values);
      const view = getTokSubscriptionView(value);
      expect(view.fraction).toBeNull();
      expect(view.detail).toContain('unavailable');
      expect(view.available).toBe(false);
    }
  );
  it('shows unlimited explicitly and makes auth/reauth states neutral', () => {
    const value = snapshot();
    value.status!.windows[0].unlimited = true;
    expect(getTokSubscriptionView(value).fraction).toBeNull();
    expect(getTokSubscriptionView(value).detail).toContain('Unlimited');
    value.status!.windows[0].unlimited = false;
    value.phase = 'authorizing';
    expect(getTokSubscriptionView(value).fraction).toBeNull();
    value.phase = 'reauth_required';
    expect(getTokSubscriptionView(value).fraction).toBeNull();
  });
  it('marks stale observations without asserting current spend availability', () => {
    const value = snapshot();
    value.stale = true;
    const view = getTokSubscriptionView(value);
    expect(view.fraction).toBe(0.75);
    expect(view.stale).toBe(true);
    expect(view.available).toBe(false);
    expect(view.tooltip).toContain('last known status');
  });
  it('requires the same paid interval and its actual subscription for a ratio', () => {
    const value = snapshot();
    value.status!.windows[0].endsAt = '2027-02-01T00:00:00Z';
    expect(getTokSubscriptionView(value).fraction).toBeNull();
    expect(getTokSubscriptionView(value).available).toBe(false);
    value.status!.subscription = null;
    expect(getTokSubscriptionView(value).fraction).toBeNull();
  });
  it('keeps confirmed cancellation separate from the still-paid allowance', () => {
    const value = snapshot();
    value.status!.subscription!.cancellationEffectiveAt = '2027-01-01T00:00:00Z';
    const view = getTokSubscriptionView(value, 'en-US');
    expect(view.fraction).toBe(0.75);
    expect(view.cancellationDetail).toContain('Cancellation takes effect');
    expect(view.tooltip).toContain(view.cancellationDetail);
  });
  it('uses precise decimal amounts rather than the purchase price', () => {
    const value = snapshot();
    Object.assign(value.status!.windows[0], {
      limit: '0.000000000000000100',
      used: '0.000000000000000065',
      remaining: '0.000000000000000035',
    });
    expect(getTokSubscriptionView(value).fraction).toBe(0.35);
  });
});
