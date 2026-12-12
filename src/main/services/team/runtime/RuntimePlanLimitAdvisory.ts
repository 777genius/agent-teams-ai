import {
  formatGetTokPlanLimitSummary,
  parseGetTokPlanLimitError,
} from '@features/gateway-provider/contracts';

import type { MemberRuntimeAdvisory } from '@shared/types';

/**
 * Returns an advisory copy with structured plan-limit facts when the provider
 * reported an exhausted subscription allowance. The provider payload is replaced
 * by a bounded summary so member cards, chats and diagnostics never show raw JSON.
 */
export function withRuntimePlanLimit(advisory: MemberRuntimeAdvisory): MemberRuntimeAdvisory {
  if (advisory.planLimit) {
    return { ...advisory, planLimit: { ...advisory.planLimit } };
  }
  const planLimit = parseGetTokPlanLimitError(advisory.message);
  if (!planLimit) {
    return { ...advisory };
  }
  return {
    ...advisory,
    reasonCode: 'quota_exhausted',
    message: formatGetTokPlanLimitSummary(planLimit),
    planLimit,
  };
}
