import type { OpenCodeRuntimeInstallOptions } from '@features/opencode-runtime-installer/contracts';
export type { OpenCodeRuntimeInstallOptions } from '@features/opencode-runtime-installer/contracts';
/**
 * CLI Installer types — shared between main, preload, and renderer processes.
 *
 * Used for detecting, downloading, verifying, and installing Claude Code CLI binary.
 */

import type {
  CodexAccountAppServerState,
  CodexAccountAuthMode,
  CodexAccountEffectiveAuthMode,
  CodexLaunchReadinessState,
  CodexLoginStateDto,
  CodexManagedAccountDto,
  CodexRateLimitSnapshotDto,
} from '@features/codex-account/contracts';
import type { RuntimeProviderManagementErrorDiagnosticsDto } from '@features/runtime-provider-management/contracts';

// =============================================================================
// Platform Detection
// =============================================================================

/**
 * Supported platform/architecture combinations for Claude CLI binary distribution.
 */
export type CliPlatform =
  | 'darwin-arm64'
  | 'darwin-x64'
  | 'linux-x64'
  | 'linux-arm64'
  | 'linux-arm64-musl'
  | 'linux-x64-musl'
  | 'win32-x64'
  | 'win32-arm64';

export type CliFlavor = 'claude' | 'agent_teams_orchestrator';

export type CliProviderId = 'anthropic' | 'codex' | 'gemini' | 'opencode';
export type CliProviderAuthMode = 'auto' | 'oauth' | 'chatgpt' | 'api_key';
export const CLI_PROVIDER_STATUS_DEFERRED_MESSAGE = 'Provider status will refresh when needed.';
export const CLI_PROVIDER_STATUS_UNAVAILABLE_MESSAGE = 'Provider status unavailable';

export interface CliProviderConnectionInfo {
  supportsOAuth: boolean;
  supportsApiKey: boolean;
  configurableAuthModes: CliProviderAuthMode[];
  configuredAuthMode: CliProviderAuthMode | null;
  apiKeyConfigured: boolean;
  apiKeySource: 'stored' | 'environment' | null;
  apiKeySourceLabel?: string | null;
  compatibleEndpoint?: {
    enabled: boolean;
    baseUrl: string;
    tokenConfigured: boolean;
    tokenSource: 'stored' | 'environment' | null;
    tokenSourceLabel?: string | null;
  } | null;
  codex?: {
    preferredAuthMode: CodexAccountAuthMode;
    effectiveAuthMode: CodexAccountEffectiveAuthMode;
    appServerState: CodexAccountAppServerState;
    appServerStatusMessage: string | null;
    managedAccount: CodexManagedAccountDto | null;
    requiresOpenaiAuth: boolean | null;
    localAccountArtifactsPresent?: boolean;
    localActiveChatgptAccountPresent?: boolean;
    login: CodexLoginStateDto;
    rateLimits: CodexRateLimitSnapshotDto | null;
    launchAllowed: boolean;
    launchIssueMessage: string | null;
    launchReadinessState: CodexLaunchReadinessState;
    customProvider?: {
      enabled: boolean;
      active: boolean;
      baseUrl: string;
      model: string;
      issueMessage: string | null;
    };
  } | null;
}

export interface CliProviderBackendOption {
  id: string;
  label: string;
  description: string;
  selectable: boolean;
  recommended: boolean;
  available: boolean;
  state?:
    | 'ready'
    | 'locked'
    | 'disabled'
    | 'authentication-required'
    | 'runtime-missing'
    | 'degraded';
  audience?: 'general' | 'internal';
  statusMessage?: string | null;
  detailMessage?: string | null;
}

export interface CliExternalRuntimeDiagnostic {
  id: string;
  label: string;
  detected: boolean;
  statusMessage?: string | null;
  detailMessage?: string | null;
}

export type CliExtensionCapabilityStatus = 'supported' | 'read-only' | 'unsupported';
export type CliExtensionOwnership = 'shared' | 'provider-scoped';

export interface CliExtensionCapability {
  status: CliExtensionCapabilityStatus;
  ownership: CliExtensionOwnership;
  reason?: string | null;
}

export interface CliExtensionCapabilities {
  plugins: CliExtensionCapability;
  mcp: CliExtensionCapability;
  skills: CliExtensionCapability;
  apiKeys: CliExtensionCapability;
}

export type CliProviderModelAvailabilityStatus =
  | 'checking'
  | 'available'
  | 'unavailable'
  | 'unknown';

export interface CliProviderModelAvailability {
  modelId: string;
  status: CliProviderModelAvailabilityStatus;
  reason?: string | null;
  checkedAt?: string | null;
}

export type CliProviderReasoningEffort =
  | 'none'
  | 'minimal'
  | 'low'
  | 'medium'
  | 'high'
  | 'xhigh'
  | 'max'
  | 'ultra';

export type CliProviderModelCatalogSource =
  | 'claude-sdk'
  | 'anthropic-models-api'
  | 'anthropic-compatible-api'
  | 'app-server'
  | 'static-fallback';
export type CliProviderModelCatalogStatus = 'ready' | 'stale' | 'degraded' | 'unavailable';

export type OpenCodeModelAccessKind =
  | 'no_model'
  | 'unknown_model'
  | 'credentialed'
  | 'builtin_free'
  | 'configured_authless'
  | 'verified'
  | 'not_authenticated'
  | 'execution_failed';

export type OpenCodeModelRouteKind =
  | 'connected_provider'
  | 'builtin_free'
  | 'configured_local'
  | 'catalog_provider';

export type OpenCodeModelProofState = 'not_required' | 'needs_probe' | 'verified' | 'failed';

/** Distinct runtime failure the missing-key hints must not describe. */
export type OpenCodeRuntimeFailureCode = 'free_tier_restricted';

export interface OpenCodeModelRouteMetadata {
  providerId: string | null;
  modelId: string | null;
  sourceLabel: string | null;
  accessKind: OpenCodeModelAccessKind;
  routeKind: OpenCodeModelRouteKind;
  proofState: OpenCodeModelProofState;
  requiresExecutionProof: boolean;
  reason: string | null;
  failureCode?: OpenCodeRuntimeFailureCode;
}

export interface CliProviderModelCatalogItem {
  id: string;
  launchModel: string;
  displayName: string;
  hidden: boolean;
  supportedReasoningEfforts: CliProviderReasoningEffort[];
  defaultReasoningEffort: CliProviderReasoningEffort | null;
  supportsFastMode?: boolean;
  inputModalities: string[];
  supportsPersonality: boolean;
  isDefault: boolean;
  upgrade: boolean;
  source: CliProviderModelCatalogSource;
  badgeLabel?: string | null;
  statusMessage?: string | null;
  metadata?: {
    cost?: unknown;
    context?: number | null;
    limits?: unknown;
    free?: boolean;
    releaseDate?: string | null;
    /** Authoritative runtime hint that the model is in its new-model announcement window. */
    recentlyReleased?: boolean;
    opencode?: OpenCodeModelRouteMetadata | null;
    /**
     * Model came from a provider-local extra catalog (for example Codex
     * `model_catalog_json`) rather than the live vendor list. Availability
     * probes that assume the vendor endpoint should skip these rows.
     */
    configuredFromLocalCatalog?: boolean;
  } | null;
}

export interface CliProviderModelCatalog {
  schemaVersion: 1;
  providerId: CliProviderId;
  source: CliProviderModelCatalogSource;
  status: CliProviderModelCatalogStatus;
  fetchedAt: string;
  staleAt: string;
  defaultModelId: string | null;
  defaultLaunchModel: string | null;
  /** User-configured Codex effort; this is not necessarily the isolated team runtime default. */
  configuredReasoningEffort?: CliProviderReasoningEffort | null;
  models: CliProviderModelCatalogItem[];
  diagnostics: {
    configReadState: 'ready' | 'unsupported' | 'failed' | 'skipped';
    appServerState: 'healthy' | 'degraded' | 'runtime-missing' | 'incompatible';
    message?: string | null;
    code?: string | null;
  };
}

export interface CliProviderRuntimeCapabilities {
  modelCatalog?: {
    dynamic: boolean;
    source?: CliProviderModelCatalogSource | 'runtime';
  };
  reasoningEffort?: {
    supported: boolean;
    values: CliProviderReasoningEffort[];
    configPassthrough?: boolean;
  };
  fastMode?: {
    supported: boolean;
    available: boolean;
    reason?: string | null;
    source: 'runtime';
  };
}

export interface CliProviderSubscriptionRateLimitWindow {
  usedPercent: number;
  windowDurationMins: number | null;
  resetsAt: number | null;
}

export interface CliProviderSubscriptionRateLimitSnapshot {
  primary: CliProviderSubscriptionRateLimitWindow | null;
  secondary: CliProviderSubscriptionRateLimitWindow | null;
}

/** Whether the provider status can safely replace previously known runtime truth. */
export type CliProviderStatusCheckOutcome =
  | 'authoritative'
  | 'pending'
  | 'transient_error'
  | 'model_only';

/** Machine-readable reason when a provider-status check is incomplete or failed. */
export type CliProviderStatusCheckErrorCode =
  | 'timeout'
  | 'unavailable'
  | 'runtime_missing'
  | 'partial_response'
  | 'project_missing';

export interface CliProviderStatus {
  /** Finite app routing capability, never an account/config selector or launch proof. */
  nativeAuthManagement?: 'claude';
  /** Opaque display provenance only. Never an account/config selector or launch authority. */
  catalogScope?: string;
  providerId: CliProviderId;
  displayName: string;
  supported: boolean;
  authenticated: boolean;
  authMethod: string | null;
  verificationState: 'verified' | 'unknown' | 'offline' | 'error';
  /** Optional for compatibility with runtimes that predate typed status-check outcomes. */
  statusCheckOutcome?: CliProviderStatusCheckOutcome;
  statusCheckErrorCode?: CliProviderStatusCheckErrorCode;
  /** App-derived from affirmative runtime support; never launch authorization. */
  teamLaunchAuthorityRestriction?: 'catalog-refresh';
  modelVerificationState?: 'idle' | 'verifying' | 'verified';
  statusMessage?: string | null;
  detailMessage?: string | null;
  models: string[];
  /** Runtime model-list default, retained separately from catalog fallbacks. */
  defaultModel?: string | null;
  /** Current runtime-resolved inherited team model; never retained as stale evidence. */
  effectiveDefaultModel?: string | null;
  modelCatalog?: CliProviderModelCatalog | null;
  modelCatalogRefreshState?: 'idle' | 'loading' | 'ready' | 'error';
  modelAvailability?: CliProviderModelAvailability[];
  runtimeCapabilities?: CliProviderRuntimeCapabilities | null;
  subscriptionRateLimits?: CliProviderSubscriptionRateLimitSnapshot | null;
  canLoginFromUi: boolean;
  capabilities: {
    teamLaunch: boolean;
    oneShot: boolean;
    extensions: CliExtensionCapabilities;
  };
  selectedBackendId?: string | null;
  resolvedBackendId?: string | null;
  availableBackends?: CliProviderBackendOption[];
  externalRuntimeDiagnostics?: CliExternalRuntimeDiagnostic[];
  backend?: {
    kind: string;
    label: string;
    endpointLabel?: string | null;
    projectId?: string | null;
    authMethodDetail?: string | null;
  } | null;
  connection?: CliProviderConnectionInfo | null;
}

export interface CliFlavorUiOptions {
  displayName: string;
  supportsSelfUpdate: boolean;
  showVersionDetails: boolean;
  showBinaryPath: boolean;
}

// =============================================================================
// Installation Status
// =============================================================================

/**
 * Current CLI installation status returned by getStatus().
 */
export interface CliInstallationStatus {
  /** Selected CLI runtime flavor */
  flavor: CliFlavor;
  /** Display label for the configured runtime */
  displayName: string;
  /** Whether this runtime should expose self-update/install actions in the UI */
  supportsSelfUpdate: boolean;
  /** Whether version text should be shown in the UI */
  showVersionDetails: boolean;
  /** Whether binary path should be shown in the UI */
  showBinaryPath: boolean;
  /** Whether the CLI is available. Lightweight startup status may defer the health check. */
  installed: boolean;
  /** Installed version string (e.g. "2.1.59"), null if unavailable or not installed */
  installedVersion: string | null;
  /** Absolute path to the resolved binary candidate, null if not found */
  binaryPath: string | null;
  /** Probe failure when a binary was found but could not be started */
  launchError?: string | null;
  /** Latest available version from GCS, null if check failed */
  latestVersion: string | null;
  /** True when installed version < latest version */
  updateAvailable: boolean;
  /** Whether user is logged in (claude auth status) */
  authLoggedIn: boolean;
  /** Whether runtime authentication status is still being checked */
  authStatusChecking: boolean;
  /** Auth method if logged in (e.g. "oauth_token", "api_key"), null otherwise */
  authMethod: string | null;
  /** Provider-level runtime status when supported by the configured runtime */
  providers: CliProviderStatus[];
}

// =============================================================================
// Installer Progress Events
// =============================================================================

/**
 * Progress event sent from main→renderer during CLI install/update.
 */
export interface CliInstallerProgress {
  /** Current phase of the installation process */
  type: 'checking' | 'downloading' | 'verifying' | 'installing' | 'completed' | 'error' | 'status';
  /** Download progress 0-100, only present for 'downloading' */
  percent?: number;
  /** Bytes downloaded so far */
  transferred?: number;
  /** Total bytes to download (may be undefined if Content-Length absent) */
  total?: number;
  /** Installed version string, only present for 'completed' */
  version?: string;
  /** Error message, only present for 'error' */
  error?: string;
  /** Status detail text (e.g. stdout lines from `claude install`) */
  detail?: string;
  /** Raw terminal output chunk (with ANSI codes), only for 'installing' */
  rawChunk?: string;
  /** Partial or full CLI status snapshot during status gathering. */
  status?: CliInstallationStatus;
}

export type CliInstallerProviderStatusMode = 'full' | 'defer';

export interface CliInstallerGetStatusOptions {
  /**
   * `defer` keeps startup lightweight by checking only the runtime binary/version.
   * Explicit refreshes should keep the default `full` mode.
   */
  providerStatusMode?: CliInstallerProviderStatusMode;
}

export interface CliProviderStatusRequestOptions {
  /**
   * Project whose runtime configuration should be resolved. OpenCode uses the
   * command cwd to merge global and project-local provider configuration.
   */
  projectPath?: string | null;
}

// =============================================================================
// Preload API
// =============================================================================

/**
 * CLI Installer API exposed via preload bridge.
 */
export interface CliInstallerAPI {
  /** Get current CLI installation status */
  getStatus: (options?: CliInstallerGetStatusOptions) => Promise<CliInstallationStatus>;
  /** Get current runtime/auth status for a single provider */
  getProviderStatus: (
    providerId: CliProviderId,
    options?: CliProviderStatusRequestOptions
  ) => Promise<CliProviderStatus | null>;
  /** Start on-demand model verification for a single runtime provider */
  verifyProviderModels: (providerId: CliProviderId) => Promise<CliProviderStatus | null>;
  /** Start install/update flow. Progress sent via onProgress events. */
  install: () => Promise<void>;
  /** Invalidate cached status (forces fresh check on next getStatus) */
  invalidateStatus: () => Promise<void>;
  /** Subscribe to progress events. Returns cleanup function. */
  onProgress: (cb: (event: unknown, data: CliInstallerProgress) => void) => () => void;
}

// =============================================================================
// OpenCode Runtime Installer
// =============================================================================

/** `captured-host` is an attested Host engine, independent of the installable CLI. */
export type OpenCodeRuntimeSource =
  | 'app-managed'
  | 'override'
  | 'path'
  | 'missing'
  | 'captured-host';

/** A binary override the app does not launch, and the reason it falls back. */
export interface OpenCodeRuntimeIgnoredOverride {
  binaryPath: string;
  envName: string;
  /** Version reported by the binary, or null when it could not be read. */
  version: string | null;
  reason: string;
}

export type OpenCodeRuntimeInstallerState =
  | 'idle'
  | 'checking'
  | 'downloading'
  | 'installing'
  | 'ready'
  | 'failed';

export interface OpenCodeRuntimeInstallProgress {
  phase: OpenCodeRuntimeInstallerState;
  downloadedBytes?: number;
  totalBytes?: number;
  percent?: number;
  detail?: string | null;
}

export interface OpenCodeRuntimeStatus {
  /** Generation reported by the original captured native catalog; not a CLI version. */
  nativeGeneration?: 'v1' | 'v2';
  /** Captured engine version is separate from the selecting native CLI version. */
  engineVersion?: string;
  /** Opaque Host selection revision; no private paths or configuration cross this boundary. */
  sourceRevision?: string;
  /** Availability of optional support; native installation identity is separate. */
  v2Support?: 'ready' | 'required';
  /** Exact newest V2 qualified by the pinned runtime for this native platform. */
  compatibleV2Version?: string | null;
  /** Display-only CLI maintenance; never replaces readiness of the captured engine. */
  cliMaintenance?:
    | { generation: 'v1'; kind: 'missing' }
    | { generation: 'v2'; kind: 'missing'; engineVersion: string }
    | {
        generation: 'v2';
        kind: 'installed';
        cliVersion: string;
        engineVersion: string;
        support: 'required' | 'ready';
      };
  installed: boolean;
  binaryPath?: string;
  version?: string;
  latestVersion?: string | null;
  updateAvailable?: boolean;
  source: OpenCodeRuntimeSource;
  state: OpenCodeRuntimeInstallerState;
  progress?: OpenCodeRuntimeInstallProgress;
  error?: string;
  diagnostics?: RuntimeProviderManagementErrorDiagnosticsDto;
  /** Set when an override exists but this status describes the fallback binary. */
  ignoredOverride?: OpenCodeRuntimeIgnoredOverride;
}

export interface OpenCodeRuntimeStatusRequestOptions {
  projectPath?: string | null;
  connectionContextToken?: string;
}

export type OpenCodeRuntimeInstallRequest = OpenCodeRuntimeInstallOptions &
  OpenCodeRuntimeStatusRequestOptions;

export interface OpenCodeRuntimeAPI {
  /** Native target supplied by preload; optional only for older API/test adapters. */
  readonly platform?: string;
  readonly arch?: string;
  getStatus: (options?: OpenCodeRuntimeStatusRequestOptions) => Promise<OpenCodeRuntimeStatus>;
  install: (options?: OpenCodeRuntimeInstallRequest) => Promise<OpenCodeRuntimeStatus>;
  invalidateStatus: (mode?: 'cache-only') => Promise<void>;
  onProgress: (cb: (event: unknown, data: OpenCodeRuntimeStatus) => void) => () => void;
}
