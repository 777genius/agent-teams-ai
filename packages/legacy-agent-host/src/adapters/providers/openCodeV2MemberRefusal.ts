import { reportUnexpectedHostHold } from '../../composition/reportUnexpectedHostHold.js';

/** Name why a live V2 member lost its lease or readiness; the refusal itself is unchanged. */
export function reportOpenCodeV2MemberRefusal(operation: 'lease' | 'probe' | 'submit', reason: string): void {
  try {
    reportUnexpectedHostHold('opencode.member.' + operation, new Error(reason));
  } catch {
    /* A diagnostic cannot change the refusal. */
  }
}
