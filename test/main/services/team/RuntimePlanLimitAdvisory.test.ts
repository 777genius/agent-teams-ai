import { describe, expect, it } from 'vitest';

import { classifyRuntimeDiagnostic } from '../../../../src/main/services/team/runtime/RuntimeDiagnosticClassifier';
import { withRuntimePlanLimit } from '../../../../src/main/services/team/runtime/RuntimePlanLimitAdvisory';
import {
  GETTOK_PAID_PERIOD_EXHAUSTED,
  GETTOK_UPGRADE_URL as UPGRADE_URL,
} from '../../../fixtures/gettok/nativeAllowanceExhausted';

const GATEWAY_MESSAGE = GETTOK_PAID_PERIOD_EXHAUSTED.error.message;
const GATEWAY_FAILURE = `Latest assistant message msg_1 failed with APIError - Payment Required: ${JSON.stringify(
  GETTOK_PAID_PERIOD_EXHAUSTED
)}`;
const SUMMARY = `GetTok Lite plan: monthly usage limit exceeded. Paid period ends at 2027-01-12 10:00 UTC. Upgrade the plan in GetTok to continue: ${UPGRADE_URL}`;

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
        window: 'paid_period',
        planName: 'Lite',
        periodEndsAt: '2027-01-12T10:00:00.000Z',
        upgradeUrl: UPGRADE_URL,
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
