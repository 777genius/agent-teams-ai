import { getRuntimeProviderCredentialUrl } from '../../core/domain';
import { runtimeProviderDirectoryInteraction } from '../view-models/runtimeProviderDirectoryInteraction';

import type {
  RuntimeProviderCompletedConnection,
  RuntimeProviderOriginalCompletion,
  UseRuntimeProviderManagementOptions,
} from './runtimeProviderManagementTypes';
import type {
  RuntimeProviderConnectionDto,
  RuntimeProviderDirectoryEntryDto,
  RuntimeProviderManagementConnectInput,
  RuntimeProviderManagementErrorDiagnosticsDto,
  RuntimeProviderManagementErrorDto,
} from '@features/runtime-provider-management/contracts';

export const completedOriginalConnectionNotice =
  'The original sign-in completed. Refresh provider settings to check the current connection and models.';

/** Exact CONNECT-only correlation; an invalid completion cannot fall through provider success. */
export function decodeCompletedProviderConnection(
  value: unknown,
  input: RuntimeProviderManagementConnectInput
): RuntimeProviderOriginalCompletion | null {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Provider connection response unavailable');
  if (!Object.hasOwn(value, 'completion')) return null;
  const exact = (object: object, fields: readonly string[]) =>
    Reflect.ownKeys(object).length === fields.length &&
    fields.every((key) => Object.hasOwn(object, key));
  const completion: unknown = Reflect.get(value, 'completion');
  if (
    !exact(value, ['schemaVersion', 'runtimeId', 'completion']) ||
    Reflect.get(value, 'schemaVersion') !== 1 ||
    Reflect.get(value, 'runtimeId') !== 'opencode' ||
    input.runtimeId !== 'opencode' ||
    input.method !== 'oauth' ||
    !input.oauthOperationId ||
    !Number.isSafeInteger(input.authMethodIndex) ||
    typeof input.authMethodIndex !== 'number' ||
    input.authMethodIndex < 0 ||
    input.authMethodIndex > 10000 ||
    !completion ||
    typeof completion !== 'object' ||
    Array.isArray(completion) ||
    !exact(completion, ['kind', 'operationId', 'providerId', 'methodIndex', 'authOptionId']) ||
    Reflect.get(completion, 'kind') !== 'completed-original' ||
    Reflect.get(completion, 'operationId') !== input.oauthOperationId ||
    Reflect.get(completion, 'providerId') !== input.providerId ||
    Reflect.get(completion, 'methodIndex') !== input.authMethodIndex ||
    Reflect.get(completion, 'authOptionId') !==
      (input.authOptionId ?? `oauth:${input.authMethodIndex}`)
  )
    throw new Error(
      'The original sign-in could not be confirmed. Refresh provider settings and try again.'
    );
  return Object.freeze({ ...(completion as RuntimeProviderOriginalCompletion) });
}

export function getProviderConnectErrorDiagnostics(
  error: RuntimeProviderManagementErrorDto
): RuntimeProviderManagementErrorDiagnosticsDto | null {
  if (error.diagnostics) return error.diagnostics;
  if (error.code !== 'model-access-unavailable') return null;
  return {
    errorCode: error.code,
    summary: 'GitHub authentication succeeded, but no tested explicit Copilot model was usable.',
    likelyCause:
      'The Copilot plan name is not reported. The account may be Auto-only, an organization policy may block the tested models, or OpenCode may not expose a compatible model for this integration.',
    binaryPath: null,
    command: null,
    projectPath: null,
    exitCode: null,
    stderrPreview: null,
    stdoutPreview: null,
    hints: [
      'Copilot Free and Student accounts use Auto model selection, which Agent Teams does not support yet.',
      'For paid or organization accounts, check Copilot model policies and update OpenCode before retrying verification.',
    ],
  };
}

export function normalizeGitHubDeviceAuthorizationUrl(value: string): string | null {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' &&
      url.hostname === 'github.com' &&
      url.pathname.replace(/\/$/, '') === '/login/device' &&
      !url.username &&
      !url.password
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

/** Resets the same mounted form setters; native cancellation remains in the caller. */
export function createProviderConnectionFormReset(ports: {
  setActiveFormProviderId(value: null): void;
  setConnectionIntent(value: null): void;
  setApiKeyValue(value: string): void;
  setSelectedAuthOptionId(value: null): void;
  setOAuthProgress(value: null): void;
  setOAuthCodeValue(value: string): void;
  setSetupMetadata(value: Record<string, string>): void;
  setSetupForm(value: null): void;
  setSetupFormLoading(value: boolean): void;
  setSetupFormError(value: null): void;
  setSetupFormErrorDiagnostics(value: null): void;
  setSetupSubmitError(value: null): void;
  setSetupSubmitErrorDiagnostics(value: null): void;
}) {
  return (keep: { provider?: boolean; intent?: boolean; loading?: boolean } = {}): void => {
    if (!keep.provider) ports.setActiveFormProviderId(null);
    if (!keep.intent) ports.setConnectionIntent(null);
    ports.setApiKeyValue('');
    ports.setSelectedAuthOptionId(null);
    ports.setOAuthProgress(null);
    ports.setOAuthCodeValue('');
    ports.setSetupMetadata({});
    ports.setSetupForm(null);
    if (!keep.loading) ports.setSetupFormLoading(false);
    ports.setSetupFormError(null);
    ports.setSetupFormErrorDiagnostics(null);
    ports.setSetupSubmitError(null);
    ports.setSetupSubmitErrorDiagnostics(null);
  };
}

export function canConnectCompletedProvider(
  enabled: boolean,
  provider: RuntimeProviderDirectoryEntryDto | RuntimeProviderConnectionDto | null | undefined
): boolean {
  return (
    enabled &&
    !!provider &&
    (runtimeProviderDirectoryInteraction(provider).canOpenConnect ||
      provider.actions.some((action) => action.id === 'reconnect' && action.enabled))
  );
}

export function createProviderCredentialPageActions(
  openExternal: (url: string) => Promise<unknown>
) {
  const openProviderCredentialPage = async (providerId: string): Promise<void> => {
    const credentialUrl = getRuntimeProviderCredentialUrl(providerId);
    if (credentialUrl) await openExternal(credentialUrl);
  };
  const openOAuthAuthorizationUrl = async (value: string): Promise<void> => {
    const url = normalizeGitHubDeviceAuthorizationUrl(value);
    if (url) await openExternal(url);
  };
  return { openProviderCredentialPage, openOAuthAuthorizationUrl };
}

export function providerConnectionScope(
  options: UseRuntimeProviderManagementOptions,
  projectPath: string | null,
  runtimeRevision: string | null
): string {
  return JSON.stringify([
    options.enabled,
    options.runtimeId,
    options.connectionContextToken,
    options.connectionUiScope,
    projectPath,
    runtimeRevision,
  ]);
}

export function canVerifyCompletedProvider(
  enabled: boolean,
  original: RuntimeProviderCompletedConnection,
  providerId: string,
  provider: RuntimeProviderDirectoryEntryDto | RuntimeProviderConnectionDto | undefined
): boolean {
  return (
    enabled &&
    original.completion.providerId === providerId &&
    !original.needsRefresh &&
    !!provider &&
    (provider.state === 'connected' ||
      ('metadata' in provider && provider.metadata.configuredAuthless === true))
  );
}

export function presentCompletedConnection(
  completedConnection: RuntimeProviderCompletedConnection | null,
  warningMessage: string | null,
  current: boolean
) {
  return {
    warningMessage: completedConnection
      ? current
        ? completedOriginalConnectionNotice
        : null
      : warningMessage,
    completedConnection: current ? completedConnection : null,
  };
}
