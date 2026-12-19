import { describe, expect, it } from 'vitest';

import {
  GETTOK_DAILY_EXHAUSTED,
  GETTOK_PAID_PERIOD_EXHAUSTED,
  GETTOK_UPGRADE_URL as UPGRADE_URL,
} from '../../../../test/fixtures/gettok/nativeAllowanceExhausted';
import { formatGetTokPlanLimitSummary, parseGetTokPlanLimitError } from '../contracts';
import { resolveGetTokPortalUrl } from '../core/domain/getTokPortalUrl';
import { buildGetTokPlanLimitNotice } from '../renderer/view-models/getTokPlanLimitNotice';

import type { MemberRuntimeAdvisory, RuntimePlanLimit } from '@shared/types';

// eslint-disable-next-line sonarjs/code-eval -- inert untrusted-link fixture, never navigated
const SCRIPT_URL = 'javascript:alert(1)';
const PERIOD_MESSAGE = GETTOK_PAID_PERIOD_EXHAUSTED.error.message;
const PERIOD_BODY = JSON.stringify(GETTOK_PAID_PERIOD_EXHAUSTED);
const PERIOD_LIMIT: RuntimePlanLimit = {
  source: 'gettok',
  window: 'paid_period',
  periodEndsAt: '2027-01-12T10:00:00.000Z',
  planName: 'Lite',
  upgradeUrl: UPGRADE_URL,
  detail: PERIOD_MESSAGE,
};
const DAILY_MESSAGE = GETTOK_DAILY_EXHAUSTED.error.message;
const DAILY_LIMIT: RuntimePlanLimit = {
  source: 'gettok',
  window: 'daily',
  resetsAt: '2026-12-11T00:00:00.000Z',
  periodEndsAt: '2027-01-12T10:00:00.000Z',
  planName: 'Lite',
  upgradeUrl: UPGRADE_URL,
  detail: DAILY_MESSAGE,
};

describe('parseGetTokPlanLimitError', () => {
  it('reads the structured 402 body even when wrapped by a runtime error line', () => {
    expect(
      parseGetTokPlanLimitError(
        `Latest assistant message msg_1 failed with APIError - Payment Required: ${PERIOD_BODY}`
      )
    ).toEqual(PERIOD_LIMIT);
    expect(parseGetTokPlanLimitError(JSON.stringify(GETTOK_DAILY_EXHAUSTED))).toEqual(DAILY_LIMIT);
  });

  it('finds a body retained as a JSON string inside a diagnostic object', () => {
    const diagnostic = JSON.stringify({ statusCode: 402, responseBody: PERIOD_BODY });
    expect(parseGetTokPlanLimitError(diagnostic)).toEqual(PERIOD_LIMIT);
  });

  it('recovers plan, window, block end and link when only the human message survives', () => {
    expect(
      parseGetTokPlanLimitError(
        `Latest assistant message msg_1 failed with APIError - ${PERIOD_MESSAGE}`
      )
    ).toEqual(PERIOD_LIMIT);
    // The daily message names only the reset; the period end is not in its text.
    expect(parseGetTokPlanLimitError(DAILY_MESSAGE)).toEqual({
      ...DAILY_LIMIT,
      periodEndsAt: undefined,
    });
  });

  it('ignores transient capacity refusals and other providers quota errors', () => {
    for (const unrelated of [
      '{"error":{"message":"allowance temporarily unavailable","type":"rate_limit_error","code":"NATIVE_ALLOWANCE_UNAVAILABLE"}}',
      // A 429 capacity refusal stays a capacity refusal even with window wording and the link.
      `API Error: 429 {"error":{"message":"daily usage limit exceeded ${UPGRADE_URL}","code":"NATIVE_ALLOWANCE_UNAVAILABLE"}}`,
      // Older servers: generic code, nothing that ties it to GetTok.
      '{"error":{"message":"monthly usage limit exceeded","type":"insufficient_quota","code":"USAGE_LIMIT_EXCEEDED"}}',
      'provider gettok/gpt-5: upstream weekly usage limit exceeded',
      'openrouter: daily usage limit exceeded (config get-tok.json)',
      'Your Pro plan reached its limit: monthly usage limit exceeded. Upgrade at https://other.example/billing',
      'You exceeded your current quota',
    ]) {
      expect(parseGetTokPlanLimitError(unrelated)).toBeNull();
    }
    expect(parseGetTokPlanLimitError(undefined)).toBeNull();
  });

  it('stays linear on long whitespace runs', () => {
    const started = performance.now();
    parseGetTokPlanLimitError(`Your${' '.repeat(60_000)}x usage limit exceeded ${UPGRADE_URL}`);
    parseGetTokPlanLimitError(`GetTok${' '.repeat(60_000)}plan: usage limit exceeded`);
    // Takes ~10 ms; the old backtracking pattern needed seconds for only 8k spaces.
    expect(performance.now() - started).toBeLessThan(2_000);
  });

  it('takes the cabinet link, never another URL from the same error line', () => {
    const endpoint = 'https://gettok.example/v1/chat/completions';
    // A wrapper that names the request URL first still yields the cabinet link.
    expect(
      parseGetTokPlanLimitError(`Request to ${endpoint} failed: ${PERIOD_MESSAGE}`)
    ).toMatchObject({ window: 'paid_period', planName: 'Lite', upgradeUrl: UPGRADE_URL });
    // Without a cabinet link, an API endpoint is not an upgrade page: main falls back.
    const parsed = parseGetTokPlanLimitError(
      `402 native_subscription_allowance_exhausted url=${endpoint} monthly usage limit exceeded`
    );
    expect(parsed).toMatchObject({ source: 'gettok', window: 'paid_period' });
    expect(parsed?.upgradeUrl).toBeUndefined();
  });

  it('drops unsafe links and control bytes instead of passing them on', () => {
    const body = JSON.stringify({
      error: {
        code: 'native_subscription_allowance_exhausted',
        message: 'limit\u001b[31m reached\u202e',
        gettok: {
          window: 'daily',
          plan: { name: 'Pro\u0007\u200b' },
          upgrade_url: SCRIPT_URL,
        },
      },
    });
    const parsed = parseGetTokPlanLimitError(body);
    expect(parsed).toMatchObject({
      window: 'daily',
      planName: 'Pro',
      detail: 'limit [31m reached',
    });
    expect(parsed?.upgradeUrl).toBeUndefined();
    expect(
      parseGetTokPlanLimitError(
        `native_subscription_allowance_exhausted upgrade at https://user:pass@gettok.example/x`
      )?.upgradeUrl
    ).toBeUndefined();
  });

  it('round-trips its own summary, link included, because diagnostics travel as text', () => {
    const summary = formatGetTokPlanLimitSummary(PERIOD_LIMIT);
    expect(summary).toBe(
      `Agent Teams AI Lite plan: monthly usage limit exceeded. Paid period ends at 2027-01-12 10:00 UTC. Upgrade the plan to continue: ${UPGRADE_URL}`
    );
    // Our own wording is not GetTok's message, so it never fills "details".
    expect(parseGetTokPlanLimitError(summary)).toEqual({ ...PERIOD_LIMIT, detail: undefined });
    // Diagnostics saved by earlier builds still carry the previous product name.
    expect(
      parseGetTokPlanLimitError(
        `GetTok Lite plan: monthly usage limit exceeded. Paid period ends at 2027-01-12 10:00 UTC. Upgrade the plan in GetTok to continue: ${UPGRADE_URL}`
      )
    ).toEqual({ ...PERIOD_LIMIT, detail: undefined });
    // A refill inside the period is the earlier block end, so it replaces the period end.
    expect(parseGetTokPlanLimitError(formatGetTokPlanLimitSummary(DAILY_LIMIT))).toEqual({
      ...DAILY_LIMIT,
      periodEndsAt: undefined,
      detail: undefined,
    });
    expect(formatGetTokPlanLimitSummary(PERIOD_LIMIT, { link: false })).not.toContain('https://');

    // The longest summary still fits the 500-char diagnostic bound with its link.
    const longest = formatGetTokPlanLimitSummary({
      ...PERIOD_LIMIT,
      planName: 'P'.repeat(80),
      upgradeUrl: `https://gettok.example/${'a'.repeat(280 - 23)}`,
    });
    expect(longest).toContain('https://');
    expect(longest.length).toBeLessThanOrEqual(500);

    const punctuated = { source: 'gettok', planName: 'Pro 2.0, annual: EU' } as const;
    expect(parseGetTokPlanLimitError(formatGetTokPlanLimitSummary(punctuated))).toEqual(punctuated);
  });
});

describe('resolveGetTokPortalUrl', () => {
  const resource = 'https://gettok.example';

  it('opens provider upgrade links only on the configured GetTok origin', () => {
    expect(resolveGetTokPortalUrl(resource, UPGRADE_URL)).toBe(UPGRADE_URL);
    for (const untrusted of [
      'https://gettok.example.attacker.test/subscriptions',
      'http://gettok.example/subscriptions',
      'https://user:pass@gettok.example/subscriptions',
      SCRIPT_URL,
      'file:///etc/passwd',
      'not a url',
      `https://gettok.example/${'a'.repeat(2050)}`,
    ]) {
      expect(resolveGetTokPortalUrl(resource, untrusted)).toBe(
        'https://gettok.example/subscriptions'
      );
    }
    expect(resolveGetTokPortalUrl(`${resource}/api`)).toBe('https://gettok.example/subscriptions');
  });
});

describe('buildGetTokPlanLimitNotice', () => {
  const advisory = (
    planLimit: Omit<RuntimePlanLimit, 'source'>,
    observedAt = '2026-12-12T10:00:00Z'
  ): MemberRuntimeAdvisory => ({
    kind: 'api_error',
    observedAt,
    reasonCode: 'quota_exhausted',
    planLimit: { source: 'gettok', ...planLimit },
  });
  const periodEndsAt = '2027-01-12T10:00:00Z';
  const now = Date.parse('2026-12-12T12:00:00Z');

  it('collapses every blocked agent into one notice on the window that refills last', () => {
    const notice = buildGetTokPlanLimitNotice(
      [
        {
          name: 'bob',
          runtimeAdvisory: advisory({
            window: 'daily',
            resetsAt: '2026-12-13T00:00:00Z',
            periodEndsAt,
          }),
        },
        { name: 'alice', runtimeAdvisory: advisory({ window: 'paid_period', periodEndsAt }) },
        { name: 'carol', runtimeAdvisory: advisory({ window: 'paid_period', periodEndsAt }) },
        {
          name: 'gone',
          removedAt: 1,
          runtimeAdvisory: advisory({
            window: 'paid_period',
            periodEndsAt: '2027-02-01T00:00:00Z',
          }),
        },
        { name: 'dave' },
      ],
      now
    );
    expect(notice).toEqual({
      key: `gettok:paid_period:${periodEndsAt}`,
      window: 'paid_period',
      periodEndsAt,
      memberNames: ['alice', 'bob', 'carol'],
    });
  });

  it('retires the notice once the blocking window has reset or the period has ended', () => {
    for (const planLimit of [
      { window: 'daily', resetsAt: '2026-12-12T11:00:00Z', periodEndsAt },
      { window: 'paid_period', periodEndsAt: '2026-12-12T11:00:00Z' },
    ] as const) {
      expect(
        buildGetTokPlanLimitNotice([{ name: 'bob', runtimeAdvisory: advisory(planLimit) }], now)
      ).toBeNull();
    }
    // An expired advisory neither hides nor joins a limit that still blocks.
    expect(
      buildGetTokPlanLimitNotice(
        [
          {
            name: 'bob',
            runtimeAdvisory: advisory({ window: 'daily', resetsAt: '2026-12-12T11:00:00Z' }),
          },
          { name: 'alice', runtimeAdvisory: advisory({ window: 'weekly' }) },
        ],
        now
      )
    ).toEqual({ key: 'gettok:weekly:unknown', window: 'weekly', memberNames: ['alice'] });
  });
});
