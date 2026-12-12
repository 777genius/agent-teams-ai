import { describe, expect, it } from 'vitest';

import { formatGetTokPlanLimitSummary, parseGetTokPlanLimitError } from '../contracts';
import { resolveGetTokPortalUrl } from '../core/domain/getTokPortalUrl';
import { buildGetTokPlanLimitNotice } from '../renderer/view-models/getTokPlanLimitNotice';

import type { MemberRuntimeAdvisory } from '@shared/types';

const UPGRADE_URL = 'https://gettok.example/subscriptions?intent=upgrade';
// eslint-disable-next-line sonarjs/code-eval -- inert untrusted-link fixture, never navigated
const SCRIPT_URL = 'javascript:alert(1)';
// Verbatim `error.message` from the GetTok contract (get-tok/get-tok#37).
const CONTRACT_MESSAGE = `Your Lite plan reached its limit: monthly usage limit exceeded. It resets at 2027-01-12 10:00 UTC. Upgrade your plan to keep working now: ${UPGRADE_URL}`;
const CONTRACT_BODY = JSON.stringify({
  error: {
    message: CONTRACT_MESSAGE,
    type: 'insufficient_quota',
    param: null,
    code: 'native_subscription_allowance_exhausted',
    gettok: {
      reason: 'monthly',
      resets_at: '2027-01-12T10:00:00Z',
      period_ends_at: '2027-01-12T10:00:00Z',
      plan: { id: '12', name: 'Lite', offer_id: 'gettok-lite' },
      upgrade_url: UPGRADE_URL,
    },
  },
});

describe('parseGetTokPlanLimitError', () => {
  it('reads the structured 402 body even when wrapped by a runtime error line', () => {
    expect(
      parseGetTokPlanLimitError(
        `Latest assistant message msg_1 failed with APIError - Payment Required: ${CONTRACT_BODY}`
      )
    ).toEqual({
      source: 'gettok',
      window: 'monthly',
      resetsAt: '2027-01-12T10:00:00.000Z',
      planName: 'Lite',
      upgradeUrl: UPGRADE_URL,
      detail: CONTRACT_MESSAGE,
    });
  });

  it('finds a body retained as a JSON string inside a diagnostic object', () => {
    const diagnostic = JSON.stringify({ statusCode: 402, responseBody: CONTRACT_BODY });
    expect(parseGetTokPlanLimitError(diagnostic)).toMatchObject({
      window: 'monthly',
      planName: 'Lite',
      upgradeUrl: UPGRADE_URL,
    });
  });

  it('recovers plan, window, reset and link when only the human message survives', () => {
    expect(
      parseGetTokPlanLimitError(
        `Latest assistant message msg_1 failed with APIError - ${CONTRACT_MESSAGE}`
      )
    ).toEqual({
      source: 'gettok',
      window: 'monthly',
      resetsAt: '2027-01-12T10:00:00.000Z',
      planName: 'Lite',
      upgradeUrl: UPGRADE_URL,
      detail: CONTRACT_MESSAGE,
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

  it('drops unsafe links and control bytes instead of passing them on', () => {
    const body = JSON.stringify({
      error: {
        code: 'native_subscription_allowance_exhausted',
        message: 'limit\u001b[31m reached\u202e',
        gettok: {
          reason: 'daily',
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
    const parsed = parseGetTokPlanLimitError(CONTRACT_BODY)!;
    const summary = formatGetTokPlanLimitSummary(parsed);
    expect(summary).toBe(
      `GetTok Lite plan: monthly usage limit exceeded. Resets at 2027-01-12 10:00 UTC. Upgrade the plan in GetTok to continue: ${UPGRADE_URL}`
    );
    expect(summary).not.toContain('{');
    // Our own wording is not GetTok's message, so it never fills "details".
    expect(parseGetTokPlanLimitError(summary)).toEqual({
      source: 'gettok',
      window: 'monthly',
      planName: 'Lite',
      resetsAt: parsed.resetsAt,
      upgradeUrl: UPGRADE_URL,
    });
    expect(formatGetTokPlanLimitSummary(parsed, { link: false })).not.toContain('https://');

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
    resetsAt: string,
    window: 'daily' | 'monthly',
    observedAt = '2026-12-12T10:00:00Z'
  ): MemberRuntimeAdvisory => ({
    kind: 'api_error',
    observedAt,
    reasonCode: 'quota_exhausted',
    planLimit: {
      source: 'gettok',
      window,
      resetsAt,
    },
  });
  const now = Date.parse('2026-12-12T12:00:00Z');

  it('collapses every blocked agent into one notice on the window that refills last', () => {
    const notice = buildGetTokPlanLimitNotice(
      [
        { name: 'bob', runtimeAdvisory: advisory('2026-12-13T00:00:00Z', 'daily') },
        { name: 'alice', runtimeAdvisory: advisory('2027-01-12T10:00:00Z', 'monthly') },
        { name: 'carol', runtimeAdvisory: advisory('2027-01-12T10:00:00Z', 'monthly') },
        {
          name: 'gone',
          removedAt: 1,
          runtimeAdvisory: advisory('2027-02-01T00:00:00Z', 'monthly'),
        },
        { name: 'dave' },
      ],
      now
    );
    expect(notice).toEqual({
      key: 'gettok:monthly:2027-01-12T10:00:00Z',
      window: 'monthly',
      resetsAt: '2027-01-12T10:00:00Z',
      memberNames: ['alice', 'bob', 'carol'],
    });
  });

  it('retires the notice once the blocking window has reset', () => {
    expect(
      buildGetTokPlanLimitNotice(
        [{ name: 'bob', runtimeAdvisory: advisory('2026-12-12T11:00:00Z', 'daily') }],
        now
      )
    ).toBeNull();
  });
});
