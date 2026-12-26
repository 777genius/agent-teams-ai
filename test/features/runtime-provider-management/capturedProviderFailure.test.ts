import {
  BackendRoutingError,
  CapturedRuntimeSourceError,
  HostClientError,
} from '@features/agent-backend/main';
import { describe, expect, it } from 'vitest';

import { CapturedManagementOutcomeError } from '../../../src/features/runtime-provider-management/main/adapters/output/capturedManagementCatalog';
import {
  CapturedCredentialActionUnsupported,
  CapturedCredentialInputInvalid,
  describeCapturedProviderFailure,
} from '../../../src/features/runtime-provider-management/main/adapters/output/capturedProviderFailure';

const GENERIC =
  'Unable to confirm provider state. Refresh provider settings before repeating this action.';

describe('describeCapturedProviderFailure', () => {
  it.each([
    [
      new CapturedCredentialActionUnsupported(true),
      'unsupported-action',
      'Forgetting a saved key is not available yet for OpenCode V2 providers.',
    ],
    [
      new CapturedCredentialActionUnsupported(false),
      'unsupported-action',
      'This credential action is not available yet for OpenCode V2 providers.',
    ],
    [
      new CapturedCredentialInputInvalid('TEST-secret-key'),
      'auth-required',
      'Enter a valid API key and try again.',
    ],
    [
      new CapturedManagementOutcomeError('busy'),
      'runtime-unhealthy',
      'Another provider action is in progress. Wait a moment and try again.',
    ],
    [
      new CapturedManagementOutcomeError('held'),
      'runtime-unhealthy',
      'The previous provider action has not finished yet. Wait a moment, refresh provider settings and try again.',
    ],
    [
      new CapturedManagementOutcomeError('conflict'),
      'runtime-unhealthy',
      'Provider settings changed during this action. Refresh provider settings and try again.',
    ],
    [
      new CapturedRuntimeSourceError('configuration-invalid'),
      'runtime-misconfigured',
      'OpenCode configuration could not be applied. Check the selected provider and model settings, then refresh.',
    ],
    [
      new CapturedRuntimeSourceError('configuration-changed'),
      'runtime-misconfigured',
      'OpenCode configuration changed during this action. Refresh provider settings and try again.',
    ],
    [
      new CapturedRuntimeSourceError('source-changed'),
      'runtime-unhealthy',
      'The OpenCode runtime is not ready for this action. Refresh provider settings and try again.',
    ],
    [
      new HostClientError('request-timeout', 'unknown'),
      'runtime-unhealthy',
      'The provider request timed out. Check your connection, then refresh provider settings and try again.',
    ],
    [
      new HostClientError('transport-closed', 'unknown'),
      'runtime-unhealthy',
      'The OpenCode runtime stopped responding. Refresh provider settings and try again.',
    ],
    [
      new HostClientError('capacity-exceeded', 'not-dispatched'),
      'runtime-unhealthy',
      'The OpenCode runtime is busy. Wait a moment and try again.',
    ],
    [
      new HostClientError('shutting-down', 'not-dispatched'),
      'runtime-unhealthy',
      'The OpenCode runtime is shutting down. Try again after it restarts.',
    ],
    [
      new BackendRoutingError('shutting-down'),
      'runtime-unhealthy',
      'The OpenCode runtime is shutting down. Try again after it restarts.',
    ],
    // A plain context switch is `forbidden`; it must never become a remembered "unsupported".
    [
      new BackendRoutingError('forbidden'),
      'runtime-unhealthy',
      'The provider context changed during this action. Refresh provider settings and try again.',
    ],
    [new Error('/Users/TEST/secret sk-TEST-123'), 'runtime-unhealthy', GENERIC],
  ])('maps %s to one exact code and phrase', (error, code, message) => {
    expect(describeCapturedProviderFailure(error)).toEqual({ code, message });
  });
});
