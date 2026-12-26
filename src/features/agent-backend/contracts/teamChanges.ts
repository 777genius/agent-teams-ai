import { isHostTeamSelectionKey } from './teamSelection';

/** Consumer-owned position in one captured Team's volatile product read stream. */
export interface BackendTeamPosition {
  streamId: string;
  sequence: number;
  cursor: string;
}
export const backendTeamConversationGaps = [
  'legacy-history',
  'undated',
  'retention',
  'oversized',
  'unattributed',
  'storage',
  'state-unpublished',
  'unsupported',
] as const;
/** Derived text invalidation only; never a Team product position or outcome. */
export interface BackendTeamConversation {
  revision: string;
  gaps: (typeof backendTeamConversationGaps)[number][];
}
export interface BackendTeamChanges extends BackendTeamPosition {
  events: { sequence: number; eventId: string; kind: 'invalidate' }[];
  gap?: { reason: 'initial' | 'cursor' | 'retention' };
  conversation?: BackendTeamConversation;
}

/** Details of the full-read invalidations the renderer derives from one Host Team feed. */
export const HOST_TEAM_CHANGE_DETAILS = {
  gap: 'host-product-gap',
  resync: 'host-subscription-resync',
  product: 'host-product-invalidated',
  conversation: 'host-conversation-invalidated',
} as const;

const hostTeamChangeDetails = new Set<string>(Object.values(HOST_TEAM_CHANGE_DETAILS));

/** True only for an invalidation observed on a captured Host Team's own change feed. */
export function isHostTeamChangeInvalidation(change: {
  teamName?: string;
  detail?: string;
}): boolean {
  return (
    isHostTeamSelectionKey(change.teamName) &&
    typeof change.detail === 'string' &&
    hostTeamChangeDetails.has(change.detail)
  );
}
