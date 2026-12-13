/**
 * GetTok's HTTP 402 `native_subscription_allowance_exhausted` bodies from the
 * server contract (get-tok/get-tok#37,
 * `backend/internal/gateway/httpapi/native_allowance_error.go`). The paid-period
 * body is the contract example verbatim; the daily one applies the contract's
 * daily example (window, reset and sentence) to it. Tests that parse them are
 * the Desktop side of that contract, so change them only with the server.
 */
export const GETTOK_UPGRADE_URL = 'https://gettok.example/subscriptions?intent=upgrade';

/** Paid-period exhaustion: no refill before the period ends, so `resets_at` is null. */
export const GETTOK_PAID_PERIOD_EXHAUSTED = {
  error: {
    message:
      'Your Lite plan reached its limit: monthly usage limit exceeded. The paid period ends at 2027-01-12 10:00 UTC. Manage your plan: https://gettok.example/subscriptions?intent=upgrade',
    type: 'insufficient_quota',
    param: null,
    code: 'native_subscription_allowance_exhausted',
    gettok: {
      window: 'paid_period',
      resets_at: null,
      period_ends_at: '2027-01-12T10:00:00Z',
      plan: { name: 'Lite' },
      upgrade_url: 'https://gettok.example/subscriptions?intent=upgrade',
    },
  },
} as const;

/** Daily exhaustion that refills inside the paid period. */
export const GETTOK_DAILY_EXHAUSTED = {
  error: {
    message:
      'Your Lite plan reached its limit: daily usage limit exceeded. It resets at 2026-12-11 00:00 UTC. Manage your plan: https://gettok.example/subscriptions?intent=upgrade',
    type: 'insufficient_quota',
    param: null,
    code: 'native_subscription_allowance_exhausted',
    gettok: {
      window: 'daily',
      resets_at: '2026-12-11T00:00:00Z',
      period_ends_at: '2027-01-12T10:00:00Z',
      plan: { name: 'Lite' },
      upgrade_url: 'https://gettok.example/subscriptions?intent=upgrade',
    },
  },
} as const;
