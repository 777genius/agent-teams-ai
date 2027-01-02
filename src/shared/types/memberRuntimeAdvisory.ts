import type { RuntimePlanLimit } from './runtimePlanLimit';

export interface MemberRuntimeAdvisory {
  kind: 'sdk_retrying' | 'api_error';
  observedAt: string;
  retryUntil?: string;
  retryDelayMs?: number;
  reasonCode?:
    | 'quota_exhausted'
    | 'rate_limited'
    | 'auth_error'
    | 'codex_native_timeout'
    | 'network_error'
    | 'filesystem_error'
    | 'provider_overloaded'
    | 'protocol_proof_missing'
    | 'backend_error'
    | 'unknown';
  message?: string;
  statusCode?: number;
  failedMessageId?: string;
  planLimit?: RuntimePlanLimit;
  openCodeDelivery?: {
    groupChatId?: string;
    originalError?: string;
    model?: string;
    runtimeVersion?: string;
    toolNames?: readonly string[];
    deliveryState?: string;
  };
}
