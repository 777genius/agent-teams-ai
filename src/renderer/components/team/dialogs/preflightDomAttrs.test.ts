import { describe, expect, it } from 'vitest';

import { getPreflightDomAttrs } from './preflightDomAttrs';
import { type ProvisioningProviderCheck, updateProviderCheck } from './provisioningProviderChecks';

describe('getPreflightDomAttrs', () => {
  it('exposes state, reason code and check duration for a failed provider', () => {
    let checks: ProvisioningProviderCheck[] = [
      { providerId: 'opencode', status: 'pending', details: [] },
    ];
    checks = updateProviderCheck(checks, 'opencode', { status: 'checking' });
    checks = updateProviderCheck(checks, 'opencode', {
      status: 'failed',
      details: [
        'Captured Host model verification did not complete successfully. Refresh the unchanged form.',
      ],
    });
    const attrs = getPreflightDomAttrs(checks[0]);
    expect(attrs['data-testid']).toBe('preflight-provider-opencode');
    expect(attrs['data-preflight-state']).toBe('failed');
    expect(attrs['data-preflight-code']).toBe('host-verification-incomplete');
    expect(Number(attrs['data-preflight-check-ms'])).toBeGreaterThanOrEqual(0);
  });

  it('carries the reason of an unavailable captured model check', () => {
    const attrs = getPreflightDomAttrs({
      providerId: 'opencode',
      status: 'failed',
      details: [
        'The captured Team model check is unavailable (settings-saved-model-runtime-history). Its original intent is retained.',
      ],
    });
    expect(attrs['data-preflight-code']).toBe(
      'model-check-unavailable:settings-saved-model-runtime-history'
    );
  });

  it('reports no code for a ready provider', () => {
    const attrs = getPreflightDomAttrs({ providerId: 'codex', status: 'ready', details: [] });
    expect(attrs['data-preflight-state']).toBe('ready');
    expect(attrs['data-preflight-code']).toBe('none');
  });
});
