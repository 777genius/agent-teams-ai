import type {
  RuntimeProviderAccountContextInput,
  RuntimeProviderAccountSelectionDto,
} from './accountSelection';
import type { RuntimeErrorDetails } from './errorDiagnostics';

export type RuntimeProviderManagementRuntimeId = 'opencode' | 'claude';
export type RuntimeProviderModelTestRuntimeId = RuntimeProviderManagementRuntimeId | 'claude';

export const RUNTIME_PROVIDER_COMPANION_IDS = ['kiro-cli', 'cursor-agent'] as const;

export type RuntimeProviderCompanionIdDto = (typeof RUNTIME_PROVIDER_COMPANION_IDS)[number];

const RUNTIME_PROVIDER_COMPANION_ID_SET = new Set<string>(RUNTIME_PROVIDER_COMPANION_IDS);

export function isRuntimeProviderCompanionId(
  value: unknown
): value is RuntimeProviderCompanionIdDto {
  return typeof value === 'string' && RUNTIME_PROVIDER_COMPANION_ID_SET.has(value);
}

export type RuntimeProviderCompanionPhaseDto =
  | 'checking'
  | 'missing'
  | 'downloading'
  | 'installing'
  | 'verifying-install'
  | 'sign-in-required'
  | 'signing-in'
  | 'verifying-auth'
  | 'verifying-model'
  | 'running-action'
  | 'connected'
  | 'needs-manual-step'
  | 'error';

export interface RuntimeProviderCompanionAccountDto {
  display: string;
  email: string | null;
  accountType: string;
  region: string | null;
}

export const RUNTIME_PROVIDER_COMPANION_ACTIONS = [
  'switch-account',
  'logout',
  'doctor',
  'update',
] as const;

export type RuntimeProviderCompanionActionDto = (typeof RUNTIME_PROVIDER_COMPANION_ACTIONS)[number];

export function isRuntimeProviderCompanionAction(
  value: unknown
): value is RuntimeProviderCompanionActionDto {
  return (
    typeof value === 'string' &&
    (RUNTIME_PROVIDER_COMPANION_ACTIONS as readonly string[]).includes(value)
  );
}

export interface RuntimeProviderCompanionStatusDto {
  companionId: RuntimeProviderCompanionIdDto;
  displayName: string;
  phase: RuntimeProviderCompanionPhaseDto;
  installed: boolean;
  authenticated: boolean;
  /** Optional while older packaged runtime bridges are still supported. */
  account?: RuntimeProviderCompanionAccountDto | null;
  supportedActions?: readonly RuntimeProviderCompanionActionDto[];
  actionOutput?: string | null;
  binaryPath: string | null;
  version: string | null;
  percent: number | null;
  message: string;
  detail: string | null;
  error: string | null;
  manualCommand: string;
  manualUrl: string;
  updatedAt: string;
}

export interface RuntimeProviderCompanionInput {
  companionId: RuntimeProviderCompanionIdDto;
  projectPath?: string | null;
}

export interface RuntimeProviderCompanionActionInput extends RuntimeProviderCompanionInput {
  action: RuntimeProviderCompanionActionDto;
}

export type RuntimeProviderStateDto = 'ready' | 'needs-auth' | 'needs-setup' | 'degraded';

export type RuntimeProviderManagedProfileStateDto = 'active' | 'missing' | 'stale';

export type RuntimeProviderLocalAuthStateDto = 'synced' | 'missing' | 'stale' | 'disabled';

export type RuntimeProviderConnectionStateDto =
  | 'connected'
  | 'available'
  | 'not-connected'
  | 'ignored'
  | 'error';

export type RuntimeProviderOwnershipDto = 'managed' | 'local' | 'env' | 'project';

export type RuntimeProviderAuthMethodDto = 'api' | 'oauth' | 'wellknown';

export type RuntimeProviderSetupMethodDto = 'api' | 'oauth' | 'manual';

export type RuntimeProviderSetupPromptTypeDto = 'text' | 'select';

export interface RuntimeProviderSetupPromptOptionDto {
  label: string;
  value: string;
  hint: string | null;
}

export interface RuntimeProviderSetupPromptConditionDto {
  key: string;
  op: string;
  value: string;
}

export interface RuntimeProviderSetupPromptDto {
  key: string;
  type: RuntimeProviderSetupPromptTypeDto;
  label: string;
  placeholder: string | null;
  required: boolean;
  secret: boolean;
  options: readonly RuntimeProviderSetupPromptOptionDto[];
  when: RuntimeProviderSetupPromptConditionDto | null;
}

export interface RuntimeProviderSetupAuthOptionDto {
  id: string;
  method: Exclude<RuntimeProviderSetupMethodDto, 'manual'>;
  methodIndex: number | null;
  label: string;
  supported: boolean;
  disabledReason: string | null;
  secret: RuntimeProviderSetupFormDto['secret'];
  prompts: readonly RuntimeProviderSetupPromptDto[];
}

export type RuntimeProviderSetupFormSourceDto = 'opencode-auth' | 'curated' | 'oauth' | 'manual';

export interface RuntimeProviderSetupFormDto {
  /** Opaque, short-lived Main capture of this exact form owner/context. */
  connectionContextToken?: string;
  runtimeId: RuntimeProviderManagementRuntimeId;
  providerId: string;
  displayName: string;
  method: RuntimeProviderSetupMethodDto;
  supported: boolean;
  title: string;
  description: string | null;
  submitLabel: string;
  disabledReason: string | null;
  source: RuntimeProviderSetupFormSourceDto;
  secret: {
    key: 'key';
    label: string;
    placeholder: string | null;
    required: boolean;
  } | null;
  prompts: readonly RuntimeProviderSetupPromptDto[];
  /** Optional while older packaged orchestrators are still supported. */
  authOptions?: readonly RuntimeProviderSetupAuthOptionDto[];
  /** Optional while older packaged orchestrators are still supported. */
  defaultAuthOptionId?: string | null;
  /** Optional while older packaged orchestrators are still supported. */
  verification?: {
    kind: 'model-request';
    freeModelPreferred: boolean;
    mayUseQuotaOrBalance: boolean;
  } | null;
}

export type RuntimeProviderOAuthCompletionMethodDto = 'auto' | 'code';

export type RuntimeProviderOAuthProgressPhaseDto =
  | 'authorizing'
  | 'waiting-for-browser'
  | 'waiting-for-code'
  | 'completing'
  | 'cancelled'
  | 'failed';

export interface RuntimeProviderOAuthProgressDto {
  operationId: string;
  runtimeId: RuntimeProviderManagementRuntimeId;
  providerId: string;
  displayName: string;
  authOptionId: string;
  methodIndex: number;
  phase: RuntimeProviderOAuthProgressPhaseDto;
  completionMethod: RuntimeProviderOAuthCompletionMethodDto | null;
  /** Safe, user-facing device-login URL. Sensitive OAuth URLs stay main-process only. */
  authorizationUrl?: string | null;
  instructions: string | null;
  message: string | null;
}

export type RuntimeProviderActionIdDto =
  | 'connect'
  | 'reconnect'
  | 'use'
  | 'test'
  | 'set-default'
  | 'forget'
  | 'configure'
  | 'unignore';

export type RuntimeProviderActionOwnershipScopeDto = RuntimeProviderOwnershipDto | 'runtime';

export interface RuntimeProviderActionDescriptorDto {
  id: RuntimeProviderActionIdDto;
  label: string;
  enabled: boolean;
  disabledReason: string | null;
  requiresSecret: boolean;
  ownershipScope: RuntimeProviderActionOwnershipScopeDto;
}

export interface RuntimeProviderManagementRuntimeDto {
  state: RuntimeProviderStateDto;
  cliPath: string | null;
  version: string | null;
  managedProfile: RuntimeProviderManagedProfileStateDto;
  localAuth: RuntimeProviderLocalAuthStateDto;
}

export interface RuntimeProviderConnectionDto {
  providerId: string;
  displayName: string;
  state: RuntimeProviderConnectionStateDto;
  ownership: readonly RuntimeProviderOwnershipDto[];
  recommended: boolean;
  modelCount: number;
  defaultModelId: string | null;
  authMethods: readonly RuntimeProviderAuthMethodDto[];
  actions: readonly RuntimeProviderActionDescriptorDto[];
  detail: string | null;
  connectedAuthHint?: RuntimeProviderAuthMethodDto | null;
  verifiedModelId?: string | null;
}

export type RuntimeProviderDirectoryFilterDto =
  | 'all'
  | 'connected'
  | 'configured'
  | 'connectable'
  | 'manual'
  | 'has-models';

export type RuntimeProviderSetupKindDto =
  | 'connected'
  | 'connect-oauth'
  | 'connect-api-key'
  | 'configure-manually'
  | 'requires-environment'
  | 'available-readonly'
  | 'unsupported';

export type RuntimeProviderDirectorySourceDto =
  | 'opencode-provider'
  | 'config-provider'
  | 'inventory'
  | 'seed';

export interface RuntimeProviderDirectoryEntryDto {
  providerId: string;
  displayName: string;
  state: RuntimeProviderConnectionStateDto;
  /** Actual saved credential type when reported by the OpenCode inventory. */
  connectedAuthHint?: string | null;
  setupKind: RuntimeProviderSetupKindDto;
  ownership: readonly RuntimeProviderOwnershipDto[];
  recommended: boolean;
  modelCount: number | null;
  authMethods: readonly RuntimeProviderAuthMethodDto[];
  defaultModelId: string | null;
  sources: readonly RuntimeProviderDirectorySourceDto[];
  sourceLabel: string | null;
  providerSource: string | null;
  detail: string | null;
  actions: readonly RuntimeProviderActionDescriptorDto[];
  metadata: {
    hasKnownModels: boolean;
    requiresManualConfig: boolean;
    supportedInlineAuth: boolean;
    configuredAuthless: boolean;
  };
}

export interface RuntimeProviderDirectoryDto extends RuntimeProviderAccountSelectionDto {
  runtimeId: RuntimeProviderManagementRuntimeId;
  totalCount: number;
  returnedCount: number;
  query: string | null;
  filter: RuntimeProviderDirectoryFilterDto;
  limit: number;
  cursor: string | null;
  nextCursor: string | null;
  entries: readonly RuntimeProviderDirectoryEntryDto[];
  diagnostics: readonly string[];
  fetchedAt: string;
}

export interface RuntimeProviderManagementViewDto extends RuntimeProviderAccountSelectionDto {
  runtimeId: RuntimeProviderManagementRuntimeId;
  title: string;
  runtime: RuntimeProviderManagementRuntimeDto;
  providers: readonly RuntimeProviderConnectionDto[];
  configuredModels?: readonly RuntimeProviderModelDto[];
  projectPath?: string | null;
  projectDefaultModel?: string | null;
  allProjectsDefaultModel?: string | null;
  defaultModelSource?: RuntimeProviderDefaultModelSourceDto | null;
  defaultModel: string | null;
  fallbackModel: string | null;
  diagnostics: readonly string[];
}

export type RuntimeProviderDefaultModelSourceDto =
  | 'project'
  | 'all_projects'
  | 'opencode_config'
  | 'fallback';

export type RuntimeProviderDefaultScopeDto = 'project' | 'all_projects';

export type RuntimeProviderManagementErrorCodeDto =
  | 'unsupported-runtime'
  | 'unsupported-action'
  | 'runtime-missing'
  | 'runtime-misconfigured'
  | 'runtime-unhealthy'
  | 'provider-missing'
  | 'auth-required'
  | 'auth-failed'
  | 'model-missing'
  | 'model-access-unavailable'
  | 'model-test-failed'
  | 'unsupported-auth-method';

export interface RuntimeProviderManagementErrorDiagnosticsDto extends RuntimeErrorDetails {
  errorCode?: RuntimeProviderManagementErrorCodeDto | null;
  summary: string | null;
  likelyCause: string | null;
  binaryPath: string | null;
  command: string | null;
  projectPath: string | null;
  exitCode: number | null;
  stderrPreview: string | null;
  stdoutPreview: string | null;
  hints: readonly string[];
}

export interface RuntimeProviderManagementErrorDto {
  code: RuntimeProviderManagementErrorCodeDto;
  message: string;
  recoverable: boolean;
  diagnostics?: RuntimeProviderManagementErrorDiagnosticsDto | null;
}

export interface RuntimeProviderManagementViewResponse {
  schemaVersion: 1;
  runtimeId: RuntimeProviderManagementRuntimeId;
  view?: RuntimeProviderManagementViewDto;
  error?: RuntimeProviderManagementErrorDto;
}

export interface RuntimeProviderManagementDirectoryResponse {
  schemaVersion: 1;
  runtimeId: RuntimeProviderManagementRuntimeId;
  directory?: RuntimeProviderDirectoryDto;
  error?: RuntimeProviderManagementErrorDto;
}

export interface RuntimeProviderManagementProviderResponse {
  schemaVersion: 1;
  runtimeId: RuntimeProviderManagementRuntimeId;
  provider?: RuntimeProviderConnectionDto;
  error?: RuntimeProviderManagementErrorDto;
}

export interface RuntimeProviderManagementSetupFormResponse {
  schemaVersion: 1;
  runtimeId: RuntimeProviderManagementRuntimeId;
  setupForm?: RuntimeProviderSetupFormDto;
  error?: RuntimeProviderManagementErrorDto;
}

export type RuntimeProviderModelAvailabilityDto =
  | 'available'
  | 'unavailable'
  | 'not-authenticated'
  | 'unknown'
  | 'untested';

export type RuntimeProviderModelAccessKindDto =
  | 'no_model'
  | 'unknown_model'
  | 'credentialed'
  | 'builtin_free'
  | 'configured_authless'
  | 'verified'
  | 'not_authenticated'
  | 'execution_failed';

export type RuntimeProviderModelRouteKindDto =
  | 'connected_provider'
  | 'builtin_free'
  | 'configured_local'
  | 'catalog_provider';

export type RuntimeProviderModelProofStateDto =
  | 'not_required'
  | 'needs_probe'
  | 'verified'
  | 'failed';

export type RuntimeProviderModelCatalogStatusDto = 'active' | 'alpha' | 'beta' | 'deprecated';

export interface RuntimeProviderModelDto {
  modelId: string;
  providerId: string;
  displayName: string;
  sourceLabel: string;
  free: boolean;
  default: boolean;
  /** Optional while older packaged orchestrators are still supported. */
  catalogStatus?: RuntimeProviderModelCatalogStatusDto;
  availability: RuntimeProviderModelAvailabilityDto;
  accessKind?: RuntimeProviderModelAccessKindDto;
  routeKind?: RuntimeProviderModelRouteKindDto;
  proofState?: RuntimeProviderModelProofStateDto;
  requiresExecutionProof?: boolean;
  accessReason?: string | null;
  catalogContextTokens?: number | null;
  catalogOutputTokens?: number | null;
  managedContextTokens?: number | null;
  managedOutputTokens?: number | null;
  managedUpdatedAt?: string | null;
  declaredInputModalities?: readonly string[] | null;
}

export interface RuntimeProviderManagementModelsDto {
  runtimeId: RuntimeProviderManagementRuntimeId;
  providerId: string;
  models: readonly RuntimeProviderModelDto[];
  defaultModelId: string | null;
  diagnostics: readonly string[];
  /** Optional while older packaged orchestrators are still supported. */
  catalogState?: 'fresh' | 'stale';
  /** App-owned catalog snapshot expiry, preserved on cache hits. */
  freshUntil?: string | null;
  totalCount?: number;
  returnedCount?: number;
  limit?: number | null;
  cursor?: string | null;
  nextCursor?: string | null;
}

export interface RuntimeProviderManagementModelsResponse {
  schemaVersion: 1;
  runtimeId: RuntimeProviderManagementRuntimeId;
  models?: RuntimeProviderManagementModelsDto;
  error?: RuntimeProviderManagementErrorDto;
}

export interface RuntimeProviderModelTestResultDto {
  providerId: string;
  modelId: string;
  ok: boolean;
  availability: RuntimeProviderModelAvailabilityDto;
  message: string;
  diagnostics: readonly string[];
  /** Optional while older packaged orchestrators are still supported. */
  failureCode?: string | null;
  /** Optional while older packaged orchestrators are still supported. */
  effectiveBaseUrl?: string | null;
  /** OpenCode registration source category: env, config, custom, or api. */
  providerSource?: string | null;
}

export interface RuntimeProviderManagementModelTestResponse {
  schemaVersion: 1;
  runtimeId: RuntimeProviderModelTestRuntimeId;
  result?: RuntimeProviderModelTestResultDto;
  error?: RuntimeProviderManagementErrorDto;
}

export interface RuntimeProviderManagementLoadViewInput extends RuntimeProviderAccountContextInput {
  runtimeId: RuntimeProviderManagementRuntimeId;
  projectPath?: string | null;
}

export interface RuntimeProviderManagementLoadDirectoryInput extends RuntimeProviderAccountContextInput {
  runtimeId: RuntimeProviderManagementRuntimeId;
  summary?: boolean | null;
  projectPath?: string | null;
  query?: string | null;
  filter?: RuntimeProviderDirectoryFilterDto | null;
  limit?: number | null;
  cursor?: string | null;
  refresh?: boolean | null;
}

export interface RuntimeProviderManagementConnectApiKeyInput extends RuntimeProviderAccountContextInput {
  runtimeId: RuntimeProviderManagementRuntimeId;
  providerId: string;
  apiKey: string;
  projectPath?: string | null;
}

export interface RuntimeProviderManagementLoadSetupFormInput extends RuntimeProviderAccountContextInput {
  runtimeId: RuntimeProviderManagementRuntimeId;
  providerId: string;
  projectPath?: string | null;
}

export interface RuntimeProviderManagementConnectInput extends RuntimeProviderAccountContextInput {
  runtimeId: RuntimeProviderManagementRuntimeId;
  providerId: string;
  method: RuntimeProviderSetupMethodDto;
  apiKey?: string | null;
  metadata?: Record<string, string> | null;
  authMethodIndex?: number | null;
  authOptionId?: string | null;
  oauthOperationId?: string | null;
  projectPath?: string | null;
}

export interface RuntimeProviderManagementSubmitOAuthCodeInput {
  operationId: string;
  code: string;
}

export interface RuntimeProviderManagementCancelOAuthInput {
  operationId: string;
}

export interface RuntimeProviderManagementOAuthControlResponse {
  ok: boolean;
  error?: string;
}

export interface RuntimeProviderManagementForgetInput extends RuntimeProviderAccountContextInput {
  runtimeId: RuntimeProviderManagementRuntimeId;
  providerId: string;
  projectPath?: string | null;
}

export interface RuntimeProviderManagementLoadModelsInput extends RuntimeProviderAccountContextInput {
  runtimeId: RuntimeProviderManagementRuntimeId;
  providerId: string;
  projectPath?: string | null;
  query?: string | null;
  limit?: number | null;
  cursor?: string | null;
  /** Bypass an app-local completed response cache. It is not forwarded to the runtime CLI. */
  refresh?: boolean | null;
  /** App-local cancellation group. It is not forwarded to the runtime CLI. */
  requestGroupId?: string | null;
}

export interface RuntimeProviderManagementTestModelInput extends RuntimeProviderAccountContextInput {
  runtimeId: RuntimeProviderModelTestRuntimeId;
  providerId: string;
  modelId: string;
  projectPath?: string | null;
  /** App-local cancellation group. It is not forwarded to the runtime CLI. */
  requestGroupId?: string | null;
}

export interface RuntimeProviderManagementCancelModelTestInput {
  requestGroupId: string;
}

export interface RuntimeProviderManagementCancelModelLoadInput {
  requestGroupId: string;
}

export interface RuntimeProviderManagementModelTestControlResponse {
  ok: boolean;
  error?: string;
}

export interface RuntimeProviderManagementSetDefaultModelInput extends RuntimeProviderAccountContextInput {
  runtimeId: RuntimeProviderManagementRuntimeId;
  providerId: string;
  modelId: string;
  probe?: boolean;
  scope?: RuntimeProviderDefaultScopeDto;
  projectPath?: string | null;
}

export interface RuntimeProviderManagementClearProjectDefaultInput extends RuntimeProviderAccountContextInput {
  runtimeId: RuntimeProviderManagementRuntimeId;
  projectPath?: string | null;
}

export interface RuntimeProviderManagementConfigureModelLimitsInput extends RuntimeProviderAccountContextInput {
  runtimeId: RuntimeProviderManagementRuntimeId;
  providerId: string;
  modelId: string;
  contextTokens: number;
  outputTokens: number;
  projectPath?: string | null;
}

export const RUNTIME_LOCAL_PROVIDER_PRESET_IDS = [
  'ollama',
  'opendesign-go',
  'lm-studio',
  'atomic-chat',
  'llama.cpp',
  'custom',
] as const;

export type RuntimeLocalProviderPresetIdDto = (typeof RUNTIME_LOCAL_PROVIDER_PRESET_IDS)[number];

export interface RuntimeLocalProviderPresetDto {
  id: RuntimeLocalProviderPresetIdDto;
  providerId: string;
  displayName: string;
  defaultBaseUrl: string;
  description: string;
  scannable: boolean;
}

export interface RuntimeLocalProviderModelDto {
  id: string;
  displayName: string;
}

export type RuntimeLocalProviderProbeStateDto = 'available' | 'unavailable';

export interface RuntimeLocalProviderProbeDto {
  preset: RuntimeLocalProviderPresetDto;
  providerId: string;
  baseUrl: string;
  state: RuntimeLocalProviderProbeStateDto;
  models: readonly RuntimeLocalProviderModelDto[];
  latencyMs: number | null;
  message: string;
}

export type RuntimeLocalProviderErrorCodeDto =
  | 'invalid-input'
  | 'endpoint-unreachable'
  | 'invalid-response'
  | 'project-required'
  | 'config-conflict'
  | 'config-invalid'
  | 'approval-write-failed'
  | 'write-failed';

export interface RuntimeLocalProviderErrorDto {
  code: RuntimeLocalProviderErrorCodeDto;
  message: string;
  recoverable: boolean;
}

export interface RuntimeLocalProviderScanInput {
  runtimeId: RuntimeProviderManagementRuntimeId;
}

export interface RuntimeLocalProviderScanResponse {
  schemaVersion: 1;
  runtimeId: RuntimeProviderManagementRuntimeId;
  probes?: readonly RuntimeLocalProviderProbeDto[];
  error?: RuntimeLocalProviderErrorDto;
}

export const RUNTIME_LOCAL_PROVIDER_SCOPES = ['global', 'project'] as const;

export type RuntimeLocalProviderScopeDto = (typeof RUNTIME_LOCAL_PROVIDER_SCOPES)[number];

export interface RuntimeLocalProviderListInput {
  runtimeId: RuntimeProviderManagementRuntimeId;
  scope: RuntimeLocalProviderScopeDto;
  projectPath?: string | null;
  providerId?: string | null;
}

export interface RuntimeLocalProviderListEntryDto {
  preset: RuntimeLocalProviderPresetDto;
  providerId: string;
  baseUrl: string;
  hasConfiguredApiKey?: boolean;
  configuredModelIds: readonly string[];
  /**
   * `options.reasoningEffort` per configured model id, when set in the config.
   * The coordination probe mirrors it so it exercises the mode OpenCode runs
   * the model in (a thinking model behaves differently with thinking off).
   */
  configuredModelReasoningEffort?: Readonly<Record<string, string>>;
  defaultModelId: string | null;
  /** Selected lightweight-task model when small_model points at this provider. */
  smallModelId?: string | null;
  isDefault: boolean;
  /** True only when Agent Teams owns an approval for this exact private-network config target. */
  privateNetworkApproved?: boolean;
  state: RuntimeLocalProviderProbeStateDto;
  liveModels: readonly RuntimeLocalProviderModelDto[];
  latencyMs: number | null;
  message: string;
}

export interface RuntimeLocalProviderListResponse {
  schemaVersion: 1;
  runtimeId: RuntimeProviderManagementRuntimeId;
  scope?: RuntimeLocalProviderScopeDto;
  projectPath?: string;
  configPath?: string;
  providers?: readonly RuntimeLocalProviderListEntryDto[];
  error?: RuntimeLocalProviderErrorDto;
}

export interface RuntimeLocalProviderProbeInput {
  runtimeId: RuntimeProviderManagementRuntimeId;
  presetId: RuntimeLocalProviderPresetIdDto;
  baseUrl?: string | null;
  providerId?: string | null;
  allowPrivateNetwork?: boolean;
  apiKey?: string | null;
}

export interface RuntimeLocalProviderProbeResponse {
  schemaVersion: 1;
  runtimeId: RuntimeProviderManagementRuntimeId;
  probe?: RuntimeLocalProviderProbeDto;
  error?: RuntimeLocalProviderErrorDto;
}

export interface RuntimeLocalProviderConfigureInput {
  runtimeId: RuntimeProviderManagementRuntimeId;
  scope: RuntimeLocalProviderScopeDto;
  projectPath?: string | null;
  presetId: RuntimeLocalProviderPresetIdDto;
  baseUrl?: string | null;
  providerId?: string | null;
  apiKey?: string | null;
  defaultModelId: string;
  /** Replaces this provider's model map with these server-reported models. Omit to merge all reported models. */
  modelIds?: readonly string[];
  /** During an add action, also retain models already configured and still reported by the server. */
  preserveAvailableConfiguredModels?: boolean;
  setAsDefault: boolean;
  /** Also route OpenCode's lightweight-task model (small_model) to this provider. Defaults to setAsDefault. */
  setAsSmallModel?: boolean;
  allowPrivateNetwork?: boolean;
}

export interface RuntimeLocalProviderConfigurationDto {
  providerId: string;
  baseUrl: string;
  modelIds: readonly string[];
  defaultModelId: string;
  modelRoute: string;
  configPath: string;
  scope: RuntimeLocalProviderScopeDto;
  setAsDefault: boolean;
  setAsSmallModel?: boolean;
}

export interface RuntimeLocalProviderConfigureResponse {
  schemaVersion: 1;
  runtimeId: RuntimeProviderManagementRuntimeId;
  configuration?: RuntimeLocalProviderConfigurationDto;
  error?: RuntimeLocalProviderErrorDto;
}

export interface RuntimeProviderModelLimitsResultDto {
  providerId: string;
  modelId: string;
  contextTokens: number;
  outputTokens: number;
  saved: boolean;
  verified: boolean;
  message: string;
  diagnostics: readonly string[];
}

export interface RuntimeProviderManagementModelLimitsResponse {
  schemaVersion: 1;
  runtimeId: RuntimeProviderManagementRuntimeId;
  result?: RuntimeProviderModelLimitsResultDto;
  error?: RuntimeProviderManagementErrorDto;
}
