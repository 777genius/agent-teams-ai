/**
 * The only SDK package a local or project provider definition may name. OpenCode installs and
 * loads `npm` dynamically, so any other value (other packages, versions, git/file/npm aliases)
 * would run foreign code.
 */
export const OPENCODE_LOCAL_PROVIDER_SDK = '@ai-sdk/openai-compatible';

/** Same hostname distinctions as the existing Main local-provider policy. No DNS expansion. */
function normalizedHost(hostname: string): string {
  const normalized = hostname.toLowerCase().replace(/(?:^\[|\]$)/g, '');
  if (!normalized.includes(':')) return normalized;
  const canonical = new URL('https://[' + normalized + ']').hostname;
  const mapped = /^\[::ffff:([a-f0-9]+):([a-f0-9]+)\]$/.exec(canonical);
  if (!mapped) return normalized;
  const high = Number.parseInt(mapped[1]!, 16), low = Number.parseInt(mapped[2]!, 16);
  return [high >>> 8, high & 255, low >>> 8, low & 255].join('.');
}
export function network(hostname: string) {
  const host = normalizedHost(hostname);
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  const octets = match?.slice(1).map(Number);
  const ipv4 = octets?.every(value => value <= 255) ? octets : undefined;
  const loopback = host === 'localhost' || host.endsWith('.localhost') || host === '::1' || ipv4?.[0] === 127;
  const privateNetwork = !loopback && (host.endsWith('.local') ||
    host.includes(':') && /^f[cd]|^fe[89ab]/.test(host) ||
    ipv4 !== undefined && (ipv4[0] === 10 || ipv4[0] === 172 && ipv4[1]! >= 16 && ipv4[1]! <= 31 ||
      ipv4[0] === 192 && ipv4[1] === 168 || ipv4[0] === 169 && ipv4[1] === 254));
  const unusable = host === '0.0.0.0' || host === '::' || host === '255.255.255.255' ||
    host.includes(':') && host.startsWith('ff') || ipv4 !== undefined && ipv4[0]! >= 224;
  return { loopback, privateNetwork, unusable };
}
/**
 * Admitted local-provider endpoint: http only on loopback/private hosts, https anywhere else.
 * `loopbackHttpOnly` narrows plain http to loopback for definitions that bypass private-network approval.
 */
export function baseUrl(value: unknown, options: { loopbackHttpOnly?: boolean } = {}): URL | undefined {
  if (typeof value !== 'string' || !value.trim() || value.length > 2048) return undefined;
  let url: URL;
  try { url = new URL(value.trim()); } catch { return undefined; }
  const host = network(url.hostname);
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash ||
      host.unusable || !host.loopback && (options.loopbackHttpOnly || !host.privateNetwork) &&
      url.protocol !== 'https:') return undefined;
  const path = url.pathname.replace(/\/+$/, '');
  url.pathname = path && path !== '/' ? path : '/v1';
  return url;
}
