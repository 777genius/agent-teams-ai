import {
  BackendRoutingError,
  CapturedRuntimeSourceError,
  HostClientError,
} from '@features/agent-backend/main';
import { describe, expect, it } from 'vitest';

import {
  CapturedCredentialActionUnsupported,
  CapturedCredentialInputInvalid,
  describeCapturedProviderFailure,
} from '../../../src/features/runtime-provider-management/main/adapters/output/capturedProviderFailure';

describe('describeCapturedProviderFailure', () => {
  it('names the V2 forget limitation honestly', () => {
    const forget = describeCapturedProviderFailure(new CapturedCredentialActionUnsupported(true));
    expect(forget.code).toBe('unsupported-action');
    expect(forget.message).toMatch(/Forgetting a saved key/);
    expect(
      describeCapturedProviderFailure(new CapturedCredentialActionUnsupported(false)).message
    ).not.toMatch(/Forgetting/);
  });

  it('distinguishes timeout, closed transport, busy runtime and invalid input', () => {
    const texts = [
      describeCapturedProviderFailure(new HostClientError('request-timeout', 'unknown')),
      describeCapturedProviderFailure(new HostClientError('transport-closed', 'unknown')),
      describeCapturedProviderFailure(new HostClientError('capacity-exceeded', 'not-dispatched')),
      describeCapturedProviderFailure(new CapturedCredentialInputInvalid('TEST-secret-key')),
    ].map((failure) => failure.message);
    expect(new Set(texts).size).toBe(4);
  });

  it('keeps configuration reasons and never echoes raw error text', () => {
    expect(
      describeCapturedProviderFailure(new CapturedRuntimeSourceError('configuration-invalid')).code
    ).toBe('runtime-misconfigured');
    const raw = describeCapturedProviderFailure(new Error('/Users/TEST/secret sk-TEST-123'));
    expect(raw.message).not.toMatch(/Users|sk-TEST/);
    expect(describeCapturedProviderFailure(new BackendRoutingError('forbidden')).code).toBe(
      'unsupported-action'
    );
  });
});
