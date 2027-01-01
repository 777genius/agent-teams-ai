/** Pure values the OpenCode probe account reads; no account, file or network authority. */
export function openCodeModelId(providerId: string, modelId: string): string {
  return modelId.startsWith(providerId + '/') ? modelId.slice(providerId.length + 1) : modelId;
}

/** The original URL classifier's loopback branch only; no DNS, metadata or network observation. */
export function loopback(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return false;
  }
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    return false;
  let hostname = url.hostname.toLowerCase().replace(/(?:^\[|\]$)/g, '');
  if (hostname.includes(':')) {
    const mapped = /^\[::ffff:([a-f0-9]+):([a-f0-9]+)\]$/.exec(
      new URL('https://[' + hostname + ']').hostname
    );
    if (mapped) {
      const high = Number.parseInt(mapped[1]!, 16),
        low = Number.parseInt(mapped[2]!, 16);
      hostname = [high >>> 8, high & 255, low >>> 8, low & 255].join('.');
    }
  }
  const octets = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/
    .exec(hostname)
    ?.slice(1)
    .map(Number);
  return (
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname === '::1' ||
    (!!octets?.every((value) => value <= 255) && octets[0] === 127)
  );
}
