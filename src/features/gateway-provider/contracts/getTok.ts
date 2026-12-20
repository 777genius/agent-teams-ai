import type { GatewayMemberBindingDto } from './index';

export interface GetTokAllowanceWindow {
  kind: 'paid_period' | 'daily' | 'weekly';
  unit: string;
  startsAt: string;
  endsAt: string;
  limit: string | null;
  used: string | null;
  remaining: string | null;
  unlimited: boolean;
}

/** Public presentation only: no token, credential, verifier, transport or payment command. */
export interface GetTokSubscriptionStatusDto {
  observedAt: string;
  available: boolean;
  reason: string | null;
  subscription: null | {
    id: string;
    planId: string;
    planName: string;
    status: string;
    startsAt: string;
    endsAt: string;
    renewalStatus: string;
    cancellationEffectiveAt?: string | null;
  };
  windows: GetTokAllowanceWindow[];
  freshness: 'current' | 'partial';
}

export interface GetTokModelOption {
  id: string;
  displayName: string;
  groupId: string;
  /** Backend-owned display label for the permitted routing group. */
  groupName?: string;
  subscriptionId: string;
  runtimeId: 'opencode';
  available: boolean;
  reason: string | null;
}

export interface GetTokSnapshot {
  sequence: number;
  phase:
    | 'unavailable'
    | 'disconnected'
    | 'authorizing'
    | 'connected'
    | 'reauth_required'
    | 'revocation_pending';
  accountId?: string;
  status: GetTokSubscriptionStatusDto | null;
  models: GetTokModelOption[];
  refreshing: boolean;
  stale: boolean;
  message: string | null;
}

export interface GetTokRecipientRequest {
  teamName: string;
  memberName: string;
  modelId: string;
  groupId: string;
  subscriptionId: string;
  runtimeId: 'opencode';
}

export interface GetTokPortalRequest {
  /** Untrusted hint from a plan-limit error; main opens it only on the configured GetTok origin. */
  upgradeUrl?: string;
}

export interface GetTokNativeApi {
  getSnapshot(): Promise<GetTokSnapshot>;
  signIn(): Promise<void>;
  cancelSignIn(): Promise<void>;
  disconnect(expectedAccountId: string): Promise<void>;
  refresh(): Promise<void>;
  openPortal(request?: GetTokPortalRequest): Promise<void>;
  ensureRecipient(request: GetTokRecipientRequest): Promise<GatewayMemberBindingDto>;
  onChanged(listener: (snapshot: GetTokSnapshot) => void): () => void;
}

export const GETTOK_CHANNELS = {
  snapshot: 'gettok:snapshot',
  changed: 'gettok:changed',
  signIn: 'gettok:signIn',
  cancel: 'gettok:cancel',
  disconnect: 'gettok:disconnect',
  refresh: 'gettok:refresh',
  portal: 'gettok:portal',
  recipient: 'gettok:recipient',
} as const;
