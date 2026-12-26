export type TokenUsageRuntimeKind = 'anthropic' | 'codex' | 'gemini' | 'opencode' | 'unknown';

export type TokenUsageSourceKind =
  | 'sdk_exact'
  | 'gateway_exact'
  | 'log_parsed'
  | 'tokenizer_estimated'
  | 'cost_estimated';

export type TokenUsageCostSource = 'provider' | 'gateway' | 'pricing_table' | 'unknown';
export type TokenUsageBillingMode = 'api' | 'subscription' | 'free' | 'unknown';

export type TokenUsageRunStatus = 'running' | 'completed' | 'failed' | 'unknown';

export type TokenUsageFundingSource = 'gettok' | 'other';
export type TokenUsageSourceFilter = 'all' | TokenUsageFundingSource;

export interface TokenUsageSnapshotRequest {
  sourceFilter?: TokenUsageSourceFilter;
  /** Canonical identities take priority over legacy raw-name filters. */
  teamIds?: string[];
  teamName?: string;
  teamNames?: string[];
  agentId?: string;
  commandId?: string;
  commandInvocationId?: string;
  nativeSessionId?: string;
  from?: string;
  to?: string;
}

export type TokenUsageBudgetExceededAction = 'notify' | 'block_launch' | 'stop_team';

export interface TokenUsageBudgetLimitDto {
  thresholds: number[];
  notificationsEnabled: boolean;
  monthlyTokenLimit?: number;
  monthlyApiEquivalentCostLimitUsd?: number;
  /** Team-only opt-in runtime policy; absence preserves notification-only behaviour. */
  onExceeded?: TokenUsageBudgetExceededAction;
}

export interface TokenUsageBudgetSettingsDto {
  global?: TokenUsageBudgetLimitDto;
  teams?: Record<string, TokenUsageBudgetLimitDto>;
  projects?: Record<string, TokenUsageBudgetLimitDto>;
  updatedAt?: string;
}

export type TokenUsageBudgetScope = 'global' | 'team' | 'project';
export type TokenUsageBudgetMetric = 'tokens' | 'apiEquivalentCostUsd';
export interface TokenUsageBudgetMetricStatusDto {
  metric: TokenUsageBudgetMetric;
  value: number | null;
  limit: number;
  percent: number | null;
  remaining: number | null;
  nextThreshold?: number;
  incomplete: boolean;
}
export interface TokenUsageBudgetTargetStatusDto {
  scope: TokenUsageBudgetScope;
  id: string;
  label: string;
  thresholds: number[];
  notificationsEnabled: boolean;
  onExceeded?: TokenUsageBudgetExceededAction;
  metrics: TokenUsageBudgetMetricStatusDto[];
}
export interface TokenUsageBudgetStatusDto {
  /** Orders projections independently of wall-clock changes and transport delay. */
  statusOrder?: { epoch: string; sequence: number };
  period: { key: string; from: string; to: string; timeZone: 'UTC' };
  computedAt: string;
  usageUpdatedAt?: string;
  settingsUpdatedAt?: string;
  stale: boolean;
  degraded: boolean;
  notificationPolicy: { enabled: boolean; nativeToasts: boolean };
  targets: TokenUsageBudgetTargetStatusDto[];
  options: { scope: TokenUsageBudgetScope; id: string; label: string }[];
}
export interface TokenUsageBudgetSettingsUpdateRequestDto {
  /** Reject raw-name drafts from clients predating canonical team identities. */
  teamIdentityVersion: 1;
  settings: Omit<TokenUsageBudgetSettingsDto, 'updatedAt'>;
  expectedUpdatedAt: string | null;
}

export interface TokenUsageTokenBreakdownDto {
  inputTokens: number;
  outputTokens: number;
  cacheCreationTokens: number;
  cacheReadTokens: number;
  reasoningTokens: number;
  audioTokens: number;
  imageTokens: number;
  totalTokens: number;
}

export interface TokenUsageCostBreakdownDto {
  /**
   * Backward-compatible API-equivalent cost field.
   * This is not necessarily a provider invoice amount.
   */
  estimatedUsd: number;
  /** Actual billable provider/gateway cost when the source reports it. */
  billableUsd: number;
  /** Shadow API pricing estimate for subscription/free/unknown usage. */
  apiEquivalentUsd: number;
  source: TokenUsageCostSource;
  billingMode: TokenUsageBillingMode;
}

export interface TokenUsageKiroCreditUsageDto {
  /** Exact credits consumed by one completed Kiro assistant turn. */
  credits: number;
  creditsUnit: string;
}

export interface TokenUsageProviderUsageDto {
  kiro?: TokenUsageKiroCreditUsageDto;
}

export interface TokenUsageRunSourceDto {
  id: string;
  appRunId: string;
  sourceType: 'cli_log' | 'runtime_trace' | 'gateway' | 'sdk' | 'manual_import';
  nativeSessionId?: string;
  nativeLogPath?: string;
  nativeProjectKey?: string;
  parserName?: string;
  parserVersion?: string;
  discoveredAt: string;
}

export interface TokenUsageRunDto {
  /** Immutable launch-time source; absent legacy evidence belongs to Other. */
  fundingSource?: TokenUsageFundingSource;
  appRunId: string;
  parentAppRunId?: string;
  teamName?: string;
  agentId?: string;
  agentName?: string;
  /** Gateway usage source snapshot captured when the run started. */
  gatewayUsageRef?: string;
  /** Runtime evidence confirms the consumer stopped; inactivity alone is insufficient. */
  terminationConfirmed?: boolean;
  commandId?: string;
  commandInvocationId?: string;
  runtimeKind: TokenUsageRuntimeKind;
  providerId?: string;
  providerBackendId?: string;
  billingMode?: TokenUsageBillingMode;
  model?: string;
  workspacePathHash?: string;
  workspaceLabel?: string;
  commandHash?: string;
  startedAt: string;
  endedAt?: string;
  status: TokenUsageRunStatus;
  source: 'app_launcher' | 'team_launch_state' | 'manual_import';
  sources: TokenUsageRunSourceDto[];
}

export interface TokenUsageEventDto {
  /** Source captured at ingestion, including gateway aggregates without a real run. */
  fundingSource?: TokenUsageFundingSource;
  id: string;
  appRunId: string;
  requestId?: string;
  spanId?: string;
  stepIndex?: number;
  teamName?: string;
  agentId?: string;
  agentName?: string;
  commandId?: string;
  commandInvocationId?: string;
  runtimeKind: TokenUsageRuntimeKind;
  providerId?: string;
  providerBackendId?: string;
  billingMode?: TokenUsageBillingMode;
  model?: string;
  nativeSessionId?: string;
  nativeLogPath?: string;
  tokens: TokenUsageTokenBreakdownDto;
  cost: TokenUsageCostBreakdownDto;
  /** Provider-native metering that must not be converted to tokens or USD. */
  providerUsage?: TokenUsageProviderUsageDto;
  usageSourceKind: TokenUsageSourceKind;
  /** Gateway source snapshot; only set for gateway aggregate events. */
  gatewayUsageRef?: string;
  /** UTC day covered by a gateway aggregate event. */
  gatewayDay?: string;
  /** Requests represented by one event; older events default to 1. */
  requestCount?: number;
  rawUsageJson?: unknown;
  occurredAt: string;
  createdAt: string;
}

export type TokenUsageGatewayDegradedReason =
  | 'http_unavailable'
  | 'history_incomplete'
  | 'credential_changed'
  | 'credential_missing';

export interface TokenUsageGatewaySourceStateDto {
  gatewayUsageRef: string;
  teamName: string;
  agentName: string;
  agentId?: string;
  /** Last continuously imported and stabilized UTC day. */
  watermarkDay?: string;
  /** Next retained GetTok day to re-read for delayed settlement corrections. */
  getTokRepairDay?: string;
  /** Inclusive fixed end of the current retained GetTok repair sweep. */
  getTokRepairThroughDay?: string;
  /** Failed retained reads remain degraded independently of the rotating repair cursor. */
  getTokUnresolvedDays?: Record<string, TokenUsageGatewayDegradedReason>;
  lastUsedAt?: string;
  finalUsageDay?: string;
  degraded: boolean;
  degradedReason?: TokenUsageGatewayDegradedReason;
  lastSuccessfulAt?: string;
  /** Binding receipt covered by the last fully successful usage import. */
  lastSuccessfulBindingReceipt?: string;
}

export interface TokenUsageSummaryDto {
  requestCount: number;
  runCount: number;
  runningRunCount: number;
  totalTokens: number;
  inputTokens: number;
  outputTokens: number;
  cacheCreationTokens: number;
  cacheReadTokens: number;
  reasoningTokens: number;
  estimatedCostUsd: number;
  billableCostUsd: number;
  apiEquivalentCostUsd: number;
  costKnownEventCount: number;
  billableEventCount: number;
  apiBillingRequestCount: number;
  subscriptionRequestCount: number;
  freeRequestCount: number;
  unknownBillingRequestCount: number;
  apiBillingTokens: number;
  subscriptionTokens: number;
  freeTokens: number;
  unknownBillingTokens: number;
  exactEventCount: number;
  estimatedEventCount: number;
  /** Exact Kiro credits observed in provider metadata for completed turns. */
  kiroCredits?: number;
  kiroCreditEventCount?: number;
  lastKiroCredits?: number;
  lastKiroCreditsAt?: string;
  kiroCreditsUnit?: string;
}

export interface TokenUsageBreakdownItemDto {
  id: string;
  label: string;
  teamName?: string;
  agentName?: string;
  summary: TokenUsageSummaryDto;
  lastActivityAt?: string;
}

export interface TokenUsageTaskWorkIntervalDto {
  startedAt: string;
  completedAt?: string;
}

export interface TokenUsageTaskAttributionDto {
  id: string;
  displayId?: string;
  teamName: string;
  owner?: string;
  subject: string;
  status?: string;
  workIntervals: TokenUsageTaskWorkIntervalDto[];
}

export interface TokenUsageTaskBreakdownItemDto extends TokenUsageBreakdownItemDto {
  taskId: string;
  displayId?: string;
  subject: string;
  owner?: string;
  status?: string;
}

export interface TokenUsageRecentRunDto {
  appRunId: string;
  teamName?: string;
  agentName?: string;
  runtimeKind: TokenUsageRuntimeKind;
  providerId?: string;
  providerBackendId?: string;
  billingMode?: TokenUsageBillingMode;
  model?: string;
  status: TokenUsageRunStatus;
  startedAt: string;
  endedAt?: string;
  summary: TokenUsageSummaryDto;
  sources: TokenUsageRunSourceDto[];
}

export interface TokenUsageSessionRunDto {
  id: string;
  label: string;
  appRunId: string;
  teamName?: string;
  agentId?: string;
  agentName?: string;
  runtimeKind: TokenUsageRuntimeKind;
  providerId?: string;
  providerBackendId?: string;
  billingMode?: TokenUsageBillingMode;
  model?: string;
  nativeSessionId?: string;
  nativeLogPath?: string;
  startedAt: string;
  endedAt?: string;
  durationMs?: number;
  status: TokenUsageRunStatus;
  summary: TokenUsageSummaryDto;
  sources: TokenUsageRunSourceDto[];
}

export interface TokenUsageCommandRunDto {
  id: string;
  label: string;
  commandId?: string;
  commandInvocationId?: string;
  teamName?: string;
  agentNames: string[];
  runtimeKinds: TokenUsageRuntimeKind[];
  models: string[];
  runCount: number;
  startedAt: string;
  endedAt?: string;
  durationMs?: number;
  status: TokenUsageRunStatus;
  summary: TokenUsageSummaryDto;
}

export interface TokenUsageTimeSeriesPointDto {
  id: string;
  label: string;
  startedAt: string;
  endedAt: string;
  summary: TokenUsageSummaryDto;
}

export interface TokenUsageAnalyticsSnapshotDto {
  updatedAt: string;
  stale: boolean;
  degraded: boolean;
  /** Earliest last-successful gateway load across active sources. */
  gatewayLastSuccessfulAt?: string;
  /** Number of known gateway sources, including sources awaiting their first import. */
  gatewaySourceCount?: number;
  summary: TokenUsageSummaryDto;
  byTeam: TokenUsageBreakdownItemDto[];
  byAgent: TokenUsageBreakdownItemDto[];
  byCommand: TokenUsageBreakdownItemDto[];
  bySession: TokenUsageBreakdownItemDto[];
  byProject: TokenUsageBreakdownItemDto[];
  byRuntime: TokenUsageBreakdownItemDto[];
  byModel: TokenUsageBreakdownItemDto[];
  byTask: TokenUsageTaskBreakdownItemDto[];
  commandRuns: TokenUsageCommandRunDto[];
  sessionRuns: TokenUsageSessionRunDto[];
  tokenTrend: TokenUsageTimeSeriesPointDto[];
  usageHeatmap: TokenUsageTimeSeriesPointDto[];
  recentRuns: TokenUsageRecentRunDto[];
  expensiveRuns: TokenUsageRecentRunDto[];
  unmappedEventCount: number;
  sourceCounts: Record<TokenUsageSourceKind, number>;
}
