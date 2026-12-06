import type {
  RuntimeProviderManagementRuntimeId,
  RuntimeProviderConnectionDto,
  RuntimeProviderDefaultScopeDto,
  RuntimeProviderDirectoryEntryDto,
  RuntimeProviderManagementErrorDiagnosticsDto,
  RuntimeProviderManagementViewDto,
  RuntimeProviderModelDto,
  RuntimeProviderModelTestResultDto,
  RuntimeProviderOAuthProgressDto,
  RuntimeProviderSetupFormDto,
  RuntimeProviderManagementConnectResponse,
} from '../../contracts';
import type { RuntimeProviderConnectionIntent } from '../../core/domain';

export interface UseRuntimeProviderManagementOptions {
  runtimeId: RuntimeProviderManagementRuntimeId;
  enabled: boolean;
  directoryPageSize?: number;
  directorySummaryOnEnable?: boolean;
  reuseCachedFullDirectory?: boolean;
  runtimeRevision?: string | null;
  loadViewOnEnable?: boolean;
  preserveViewRequestOnDisable?: boolean;
  searchDirectoryOnQueryChange?: boolean;
  projectPath?: string | null;
  connectionContextToken?: string;
  /** Renderer-only generation/route lifetime; never forwarded as routing authority. */
  connectionUiScope?: string;
  initialProviderId?: string | null;
  initialProviderAction?: RuntimeProviderConnectionIntent | 'select' | null;
  bundledRuntimeVersion?: string;
  onProviderChanged?: (
    changeKind: RuntimeProviderChangeKind
  ) => Promise<boolean | void> | boolean | void;
}
export type RuntimeProviderModelPickerMode = 'use' | 'runtime-default';
export type RuntimeProviderChangeKind =
  | 'connection'
  | 'credential_removed'
  | 'configuration'
  | 'model_tested'
  | 'oauth_cancelled';

export type RuntimeProviderOriginalCompletion = Extract<
  RuntimeProviderManagementConnectResponse,
  { completion: { kind: 'completed-original' } }
>['completion'];
export interface RuntimeProviderCompletedConnection {
  readonly completion: RuntimeProviderOriginalCompletion;
  readonly needsRefresh: boolean;
}

export interface RuntimeProviderManagementState {
  view: RuntimeProviderManagementViewDto | null;
  providers: readonly RuntimeProviderConnectionDto[];
  selectedProviderId: string | null;
  providerQuery: string;
  directoryLoading: boolean;
  directoryRefreshing: boolean;
  directoryError: string | null;
  directoryErrorDiagnostics: RuntimeProviderManagementErrorDiagnosticsDto | null;
  directoryEntries: readonly RuntimeProviderDirectoryEntryDto[];
  directoryTotalCount: number | null;
  directoryNextCursor: string | null;
  directoryLoaded: boolean;
  directorySummary: boolean;
  directorySelectedProviderId: string | null;
  directorySupported: boolean;
  activeFormProviderId: string | null;
  connectionIntent: RuntimeProviderConnectionIntent | null;
  setupForm: RuntimeProviderSetupFormDto | null;
  setupFormLoading: boolean;
  setupFormError: string | null;
  setupFormErrorDiagnostics: RuntimeProviderManagementErrorDiagnosticsDto | null;
  setupSubmitError: string | null;
  setupSubmitErrorDiagnostics: RuntimeProviderManagementErrorDiagnosticsDto | null;
  setupMetadata: Readonly<Record<string, string>>;
  apiKeyValue: string;
  selectedAuthOptionId: string | null;
  oauthProgress: RuntimeProviderOAuthProgressDto | null;
  oauthCodeValue: string;
  modelPickerProviderId: string | null;
  modelPickerMode: RuntimeProviderModelPickerMode | null;
  modelQuery: string;
  models: readonly RuntimeProviderModelDto[];
  modelsLoading: boolean;
  modelsLoadingMore: boolean;
  modelsTotalCount: number | null;
  modelsNextCursor: string | null;
  modelsError: string | null;
  modelsErrorDiagnostics: RuntimeProviderManagementErrorDiagnosticsDto | null;
  selectedModelId: string | null;
  testingModelIds: readonly string[];
  cancelledModelTestIds?: readonly string[];
  modelTestStartedAt?: Readonly<Record<string, number>>;
  savingDefaultModelId: string | null;
  clearingProjectDefault: boolean;
  modelResults: Readonly<Record<string, RuntimeProviderModelTestResultDto>>;
  loading: boolean;
  savingProviderId: string | null;
  error: string | null;
  errorDiagnostics: RuntimeProviderManagementErrorDiagnosticsDto | null;
  successMessage: string | null;
  warningMessage: string | null;
  completedConnection: RuntimeProviderCompletedConnection | null;
}

export interface RuntimeProviderManagementActions {
  refresh: () => Promise<boolean>;
  selectProvider: (providerId: string) => void;
  setProviderQuery: (value: string) => void;
  loadMoreDirectory: () => Promise<void>;
  refreshDirectory: () => Promise<void>;
  acknowledgeCompletedConnection: (providerId: string) => boolean;
  hydrateDirectory: () => Promise<boolean>;
  selectDirectoryProvider: (providerId: string) => void;
  searchAllProviders: (query: string) => void;
  startConnect: (providerId: string) => void;
  startReconnect: (providerId: string) => void;
  cancelConnect: () => void;
  setApiKeyValue: (value: string) => void;
  setAuthOption: (authOptionId: string) => void;
  setSetupMetadataValue: (key: string, value: string) => void;
  setOAuthCodeValue: (value: string) => void;
  submitOAuthCode: () => Promise<void>;
  submitConnect: (providerId: string) => Promise<RuntimeProviderConnectOutcome | null>;
  forgetProvider: (providerId: string) => Promise<void>;
  openProviderCredentialPage: (providerId: string) => Promise<void>;
  openOAuthAuthorizationUrl: (url: string) => Promise<void>;
  openModelPicker: (providerId: string, mode: RuntimeProviderModelPickerMode) => void;
  closeModelPicker: () => void;
  setModelQuery: (value: string) => void;
  loadMoreModels: () => Promise<void>;
  selectModel: (modelId: string) => void;
  useModelForNewTeams: (modelId: string) => void;
  stopModelTest?: (providerId: string, modelId: string) => Promise<boolean>;
  testModel: (providerId: string, modelId: string) => Promise<RuntimeProviderModelTestResultDto>;
  setDefaultModel: (
    providerId: string,
    modelId: string,
    scope?: RuntimeProviderDefaultScopeDto,
    intendedProjectPath?: string | null
  ) => Promise<boolean>;
  clearProjectDefault: (projectPath: string) => Promise<void>;
}

export interface RuntimeProviderConnectOutcome {
  readonly status: 'connected' | 'cancelled' | 'completed-needs-refresh';
  readonly verifiedModelId: string | null;
}
