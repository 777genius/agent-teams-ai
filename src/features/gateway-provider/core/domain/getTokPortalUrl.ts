const MAX_PORTAL_URL_CHARS = 2048;
const GETTOK_PORTAL_PATH = '/subscriptions';

/**
 * Resolves the browser page for "Manage" and "Upgrade plan" actions.
 *
 * `requested` comes from a provider error and is untrusted. It is opened only
 * when it stays on the configured GetTok origin (same scheme, host and port)
 * without embedded credentials; anything else falls back to the subscription
 * page on that origin.
 */
export function resolveGetTokPortalUrl(resource: string, requested?: string): string {
  const trusted = new URL(resource);
  const fallback = new URL(GETTOK_PORTAL_PATH, trusted.origin).toString();
  if (!requested || requested.length > MAX_PORTAL_URL_CHARS) return fallback;
  try {
    const url = new URL(requested);
    if (
      url.origin !== trusted.origin ||
      url.username ||
      url.password ||
      (url.protocol !== 'https:' && url.protocol !== 'http:')
    ) {
      return fallback;
    }
    return url.toString();
  } catch {
    return fallback;
  }
}
