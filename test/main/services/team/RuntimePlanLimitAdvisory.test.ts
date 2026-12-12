import { describe, expect, it } from 'vitest';

import { classifyRuntimeDiagnostic } from '../../../../src/main/services/team/runtime/RuntimeDiagnosticClassifier';
import { withRuntimePlanLimit } from '../../../../src/main/services/team/runtime/RuntimePlanLimitAdvisory';

const UPGRADE_URL = 'https://gettok.example/subscriptions?intent=upgrade';
const GATEWAY_MESSAGE = `Your Lite plan reached its limit: monthly usage limit exceeded. It resets at 2027-01-12 10:00 UTC. Upgrade your plan to keep working now: ${UPGRADE_URL}`;
const GATEWAY_FAILURE = `Latest assistant message msg_1 failed with APIError - Payment Required: ${JSON.stringify(
  {
    error: {
      message: GATEWAY_MESSAGE,
      type: 'insufficient_quota',
      code: 'native_subscription_allowance_exhausted',
      gettok: {
        reason: 'monthly',
        resets_at: '2027-01-12T10:00:00Z',
        plan: { id: '12', name: 'Lite' },
        upgrade_url: UPGRADE_URL,
      },
    },
  }
)}`;
const SUMMARY = `GetTok Lite plan: monthly usage limit exceeded. Resets at 2027-01-12 10:00 UTC. Upgrade the plan in GetTok to continue: ${UPGRADE_URL}`;

describe('GetTok plan-limit runtime advisories', () => {
  it('classifies the gateway refusal as action-required quota without the provider payload', () => {
    for (const failure of [
      GATEWAY_FAILURE,
      // OpenCode may keep only `error.message`.
      `Latest assistant message msg_1 failed with APIError - ${GATEWAY_MESSAGE}`,
    ]) {
      const first = classifyRuntimeDiagnostic(failure);
      expect(first).toMatchObject({
        reasonCode: 'quota_exhausted',
        actionRequired: true,
        normalizedMessage: SUMMARY,
      });
      expect(classifyRuntimeDiagnostic(first.normalizedMessage)).toMatchObject({
        reasonCode: 'quota_exhausted',
        actionRequired: true,
        normalizedMessage: SUMMARY,
      });
    }
  });

  it('attaches structured facts once and keeps them through later copies', () => {
    const advisory = withRuntimePlanLimit({
      kind: 'api_error',
      observedAt: '2026-12-12T10:00:00.000Z',
      reasonCode: 'backend_error',
      message: GATEWAY_FAILURE,
      statusCode: 402,
    });
    expect(advisory).toMatchObject({
      reasonCode: 'quota_exhausted',
      statusCode: 402,
      planLimit: {
        source: 'gettok',
        window: 'monthly',
        planName: 'Lite',
        resetsAt: '2027-01-12T10:00:00.000Z',
        upgradeUrl: 'https://gettok.example/subscriptions?intent=upgrade',
      },
    });
    expect(advisory.message).not.toContain('{');
    const copy = withRuntimePlanLimit(advisory);
    expect(copy).toEqual(advisory);
    expect(copy.planLimit).not.toBe(advisory.planLimit);
  });

  it('leaves unrelated advisories untouched', () => {
    const advisory = {
      kind: 'api_error' as const,
      observedAt: '2026-12-12T10:00:00.000Z',
      reasonCode: 'rate_limited' as const,
      message: '429 Too Many Requests',
    };
    expect(withRuntimePlanLimit(advisory)).toEqual(advisory);
  });
});
