import {
  BackendRoutingError,
  CapturedRuntimeSourceError,
  HostClientError,
} from '@features/agent-backend/main';

import { CapturedManagementOutcomeError } from './capturedManagementCatalog';

import type * as Dto from '../../../contracts';
import type { CredentialFailureReason } from './CapturedProviderCredentials';

/** Credential action that the OpenCode V2 generation does not offer yet. */
export class CapturedCredentialActionUnsupported extends Error {
  constructor(readonly forget: boolean) {
    super('This OpenCode V2 credential action is unavailable');
  }
}

/** The submitted key or provider id failed Main's own input checks; nothing was sent to the Host. */
export class CapturedCredentialInputInvalid extends Error {}

const CREDENTIAL_FAILURE_TEXT: Record<CredentialFailureReason, string> = {
  'verification-rejected': 'The provider did not accept a model request with this key.',
  'verification-timeout': 'The provider did not respond in time.',
  'no-usable-model': 'No usable model is available for this key.',
  'runtime-unavailable': 'OpenCode could not start to check the key.',
  'provider-error': 'The key could not be verified.',
  auth: 'The provider rejected the key.',
  'rate-limited': 'The provider is rate limiting requests. Try again later.',
  network: 'The provider could not be reached.',
  'model-unavailable': 'The selected model is not available for this key.',
};

/** Fixed phrase for a settled failed save, including what happened to the earlier key. */
export function describeCredentialFailure(
  reason: CredentialFailureReason,
  previousKey: 'kept' | 'none' | undefined
): string {
  const fate =
    previousKey === 'kept'
      ? 'The previous key is unchanged.'
      : previousKey === 'none'
        ? 'The key was not saved.'
        : 'The key was saved but not verified.';
  return `${CREDENTIAL_FAILURE_TEXT[reason]} ${fate}`;
}

interface Failure {
  code: Dto.RuntimeProviderManagementErrorDto['code'];
  message: string;
}

const unhealthy = (message: string): Failure => ({ code: 'runtime-unhealthy', message });
const SHUTTING_DOWN = 'The OpenCode runtime is shutting down. Try again after it restarts.';

/**
 * Maps a typed failure to one fixed, user-safe phrase. Raw error messages, paths and child output
 * never reach the UI: only the error class and its finite code select the text.
 */
export function describeCapturedProviderFailure(error: unknown): Failure {
  if (error instanceof CapturedCredentialActionUnsupported)
    return {
      code: 'unsupported-action',
      message: error.forget
        ? 'Forgetting a saved key is not available yet for OpenCode V2 providers.'
        : 'This credential action is not available yet for OpenCode V2 providers.',
    };
  if (error instanceof CapturedCredentialInputInvalid)
    return { code: 'auth-required', message: 'Enter a valid API key and try again.' };
  if (error instanceof CapturedManagementOutcomeError) {
    if (error.code === 'busy')
      return unhealthy('Another provider action is in progress. Wait a moment and try again.');
    if (error.code === 'held')
      return unhealthy(
        'The previous provider action has not finished yet. Wait a moment, refresh provider settings and try again.'
      );
    if (error.code === 'conflict')
      return unhealthy(
        'Provider settings changed during this action. Refresh provider settings and try again.'
      );
    if (error.code === 'invalid')
      return unhealthy(
        'The provider could not accept this request. Refresh provider settings and check the selection.'
      );
  }
  if (error instanceof CapturedRuntimeSourceError) {
    if (error.reason === 'configuration-invalid')
      return {
        code: 'runtime-misconfigured',
        message:
          'OpenCode configuration could not be applied. Check the selected provider and model settings, then refresh.',
      };
    if (error.reason === 'configuration-changed')
      return {
        code: 'runtime-misconfigured',
        message:
          'OpenCode configuration changed during this action. Refresh provider settings and try again.',
      };
    return unhealthy(
      'The OpenCode runtime is not ready for this action. Refresh provider settings and try again.'
    );
  }
  if (error instanceof HostClientError) {
    if (error.code === 'request-timeout')
      return unhealthy(
        'The provider request timed out. Check your connection, then refresh provider settings and try again.'
      );
    if (error.code === 'transport-closed')
      return unhealthy(
        'The OpenCode runtime stopped responding. Refresh provider settings and try again.'
      );
    if (error.code === 'capacity-exceeded')
      return unhealthy('The OpenCode runtime is busy. Wait a moment and try again.');
    if (error.code === 'shutting-down') return unhealthy(SHUTTING_DOWN);
  }
  if (error instanceof BackendRoutingError) {
    if (error.code === 'shutting-down') return unhealthy(SHUTTING_DOWN);
    // A context switch also surfaces as `forbidden`; it must stay a retryable failure, never a
    // permanent "unsupported" verdict that the renderer would remember.
    if (error.code === 'forbidden')
      return unhealthy(
        'The provider context changed during this action. Refresh provider settings and try again.'
      );
  }
  return unhealthy(
    'Unable to confirm provider state. Refresh provider settings before repeating this action.'
  );
}
