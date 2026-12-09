import { SnapshotFilterValidationError } from './teamIdentity';

import type { TokenUsageFundingSource, TokenUsageSourceFilter } from './dto';

/** Historical classification is an observed fact, never inferred from today's account or URL. */
export function readTokenUsageFundingSource(value: unknown): TokenUsageFundingSource | undefined {
  return value === 'gettok' || value === 'other' ? value : undefined;
}

export function validateTokenUsageSourceFilter(value: unknown): TokenUsageSourceFilter | undefined {
  if (value === undefined) return undefined;
  if (value === 'all' || value === 'gettok' || value === 'other') return value;
  throw new SnapshotFilterValidationError('Invalid usage source filter.');
}

export function matchesTokenUsageFundingSource(
  observed: TokenUsageFundingSource | undefined,
  filter: TokenUsageSourceFilter | undefined
): boolean {
  return (
    !filter ||
    filter === 'all' ||
    (filter === 'gettok' ? observed === 'gettok' : observed !== 'gettok')
  );
}
