import { useMemo, useState } from 'react';

import { tokenUsageSnapshotRequestForDateRange } from '../view-models/tokenUsageDateRange';

import type { TokenUsageSnapshotRequest, TokenUsageSourceFilter } from '../../contracts';
import type { TokenUsageDateRangeValue } from '../view-models/tokenUsageDateRange';

/** View-only filters never enter budget settings, import selection or current allowance reads. */
export function useUsageSnapshotRequest(dateRange: TokenUsageDateRangeValue, teamIds: string[]) {
  const [sourceFilter, setSourceFilter] = useState<TokenUsageSourceFilter>('all');
  const snapshotRequest = useMemo<TokenUsageSnapshotRequest>(
    () => ({
      ...tokenUsageSnapshotRequestForDateRange(dateRange),
      ...(teamIds.length ? { teamIds } : {}),
      sourceFilter,
    }),
    [dateRange, teamIds, sourceFilter]
  );
  return { snapshotRequest, sourceFilter, setSourceFilter };
}
