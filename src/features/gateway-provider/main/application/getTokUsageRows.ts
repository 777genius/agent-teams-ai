import type { createNativeClient } from '@get-tok/native-client';

import type { GatewayModelUsage } from '../../core/application/usage';

type GetTokUsage = Awaited<ReturnType<ReturnType<typeof createNativeClient>['usage']>>;

export function mapGetTokUsageRows(usage: GetTokUsage): GatewayModelUsage[] {
  return usage.model_stats.map((row) => ({
    model: row.model,
    requests: row.requests,
    inputTokens: row.input_tokens,
    outputTokens: row.output_tokens,
    cacheCreationTokens: row.cache_creation_tokens,
    cacheReadTokens: row.cache_read_tokens,
    totalTokens:
      row.input_tokens + row.output_tokens + row.cache_creation_tokens + row.cache_read_tokens,
    apiEquivalentUsd: row.cost,
    billableUsd: row.actual_cost,
  }));
}
