import type { GetTokNativeApi } from './getTok';
export * from './getTok';
export { formatGetTokPlanLimitSummary, parseGetTokPlanLimitError } from './planLimit';

export const GATEWAY_PROVIDER_CHANNELS = {
  listProfiles: 'gateway-provider:listProfiles',
  saveProfile: 'gateway-provider:saveProfile',
  deleteProfile: 'gateway-provider:deleteProfile',
  probeModels: 'gateway-provider:probeModels',
  listBindings: 'gateway-provider:listBindings',
  bindMember: 'gateway-provider:bindMember',
  unbindMember: 'gateway-provider:unbindMember',
  reconcileDraftBindings: 'gateway-provider:reconcileDraftBindings',
} as const;

export interface GatewayProfileDto {
  id: string;
  displayName: string;
  /** Canonical gateway root without a trailing `/v1`. */
  baseUrl: string;
  allowPrivateNetwork: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface GatewayProfileSaveRequest {
  id?: string;
  displayName: string;
  baseUrl: string;
  allowPrivateNetwork?: boolean;
}

export type GatewayCredentialStatus = 'ready' | 'credential_changed' | 'credential_missing';

/** Non-secret server ownership receipt, created only by the native main-process client. */
export interface GetTokManagedBinding {
  kind: 'gettok';
  accountId: string;
  grantId: string;
  bindingId: string;
  keyId: string;
  revision: number;
  runtimeId: 'opencode';
  modelId: string;
  /** Exact paid group and subscription restored by the native model catalog. */
  groupId?: string;
  subscriptionId?: string;
}

export interface GatewayMemberBindingDto {
  managed?: GetTokManagedBinding;
  /** Exact managed OpenCode route for this binding; no credential is included. */
  managedModelRoute?: string;
  /** Main confirmed this managed binding belongs to a saved member. */
  managedSaved?: true;
  /** An uncommitted managed choice; Main retains the previous binding until save. */
  managedDraftChange?: 'replacement' | 'detach';
  teamName: string;
  memberName: string;
  profileId: string;
  profileDisplayName: string;
  gatewayUsageRef: string;
  boundAt: string;
  credentialStatus: GatewayCredentialStatus;
}

export interface GatewayBindMemberRequest {
  teamName: string;
  memberName: string;
  profileId: string;
  apiKey: string;
}

export interface GatewayUnbindMemberRequest {
  teamName: string;
  memberName: string;
  /** Remove only the binding allocated by this draft, if it is still current. */
  expectedBinding?: Pick<GatewayMemberBindingDto, 'gatewayUsageRef' | 'boundAt'>;
  /** Cleanup path: never create a new staged detach when no draft exists. */
  discardDraft?: boolean;
  /** Retire a previously committed managed binding after its member was removed from the saved roster. */
  retireSaved?: boolean;
}

export interface GatewayProbeModelsRequest {
  profileId: string;
  apiKey: string;
}

export interface GatewayProbeModelsResult {
  models: string[];
}

export interface GatewayProviderApi {
  /** Native client is deliberately absent in the browser-only transport. */
  nativeGetTok?: GetTokNativeApi;
  listGatewayProfiles(): Promise<GatewayProfileDto[]>;
  saveGatewayProfile(request: GatewayProfileSaveRequest): Promise<GatewayProfileDto>;
  deleteGatewayProfile(id: string): Promise<void>;
  probeGatewayModels(request: GatewayProbeModelsRequest): Promise<GatewayProbeModelsResult>;
  listGatewayBindings(teamName?: string): Promise<GatewayMemberBindingDto[]>;
  bindGatewayMember(request: GatewayBindMemberRequest): Promise<GatewayMemberBindingDto>;
  unbindGatewayMember(request: GatewayUnbindMemberRequest): Promise<void>;
  reconcileGatewayDraftBindings(teamName: string, memberNames: string[]): Promise<void>;
}
