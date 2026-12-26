import type { ProvisioningProviderCheck } from './provisioningProviderChecks';

// Stable, language-independent DOM markers of the preflight state, read by agents over CDP
// (see docs/development/preflight-debugging.md). Codes come from the fixed English details,
// never from localized text.
const CODE_PATTERNS: readonly [string, string][] = [
  ['verified model catalog is unavailable', 'catalog-unavailable'],
  ['verified model catalog is being refreshed', 'catalog-refreshing'],
  ['captured host model verification timed out', 'host-verification-timed-out'],
  ['captured host model verification did not complete', 'host-verification-incomplete'],
  ['provider launch status', 'status-unverified'],
  ['authentication is required', 'auth-required'],
];

export function getPreflightCode(check: ProvisioningProviderCheck): string {
  if (check.status !== 'failed' && check.status !== 'notes') return 'none';
  const details = check.details.map((detail) => detail.toLowerCase());
  for (const detail of details) {
    const reason = /model check is unavailable \(([a-z0-9-]+)\)/.exec(detail)?.[1];
    if (reason) return `model-check-unavailable:${reason}`;
  }
  for (const [needle, code] of CODE_PATTERNS) {
    if (details.some((detail) => detail.includes(needle))) return code;
  }
  return check.status === 'failed' ? 'failed-other' : 'none';
}

export function getPreflightDomAttrs(check: ProvisioningProviderCheck): Record<string, string> {
  const attrs: Record<string, string> = {
    'data-testid': `preflight-provider-${check.providerId}`,
    'data-preflight-provider': check.providerId,
    'data-preflight-state': check.status === 'notes' ? 'ready' : check.status,
    'data-preflight-code': getPreflightCode(check),
  };
  if (check.refreshing) attrs['data-preflight-refreshing'] = 'true';
  if (check.statusSince !== undefined) attrs['data-preflight-since'] = String(check.statusSince);
  if (check.lastCheckMs !== undefined) attrs['data-preflight-check-ms'] = String(check.lastCheckMs);
  return attrs;
}
