/** Native production target settings, scoped to a single project grant. */
export interface ProductionTargetConfig {
  readonly version: 1;
  readonly environment: string;
  readonly registry: {
    readonly image: string;
    readonly tagMode: 'full-sha' | 'release-date-short-sha';
  } | null;
  readonly health: {
    readonly url: string;
    readonly commitField: string;
    readonly healthyField: string;
  } | null;
}

export interface ProductionTargetSummary {
  readonly environment: string;
  readonly image: string | null;
  readonly hasHealth: boolean;
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
}

const safeField = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(value) &&
  !['constructor','prototype','__proto__'].includes(value);

export function validRegistryImage(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 255 &&
    /^[a-z0-9]+(?:[._-][a-z0-9]+)*(?:\/[a-z0-9]+(?:[._-][a-z0-9]+)*){1,5}$/.test(value);
}

function parseHealth(value: unknown): ProductionTargetConfig['health'] | undefined {
  if (value === null) return null;
  const data = record(value);
  if (!data || typeof data.url !== 'string' || data.url.length > 2048 ||
      /[\u0000-\u0020\u007f\\]/.test(data.url) || !safeField(data.commitField) ||
      !safeField(data.healthyField) || data.commitField === data.healthyField) return undefined;
  try {
    const url = new URL(data.url);
    // No credentials, query secrets, IP literals, fragments or nonstandard ports.
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
        url.port || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(url.hostname) ||
        url.hostname.endsWith('.local') || url.hostname.endsWith('.localhost')) return undefined;
    return { url: url.href, commitField: data.commitField, healthyField: data.healthyField };
  } catch { return undefined; }
}

/** Return a fresh, allowlisted record; reject rather than silently coerce untrusted settings. */
export function parseProductionTarget(value: unknown): ProductionTargetConfig | null | undefined {
  if (value === null) return null;
  const data = record(value);
  if (!data || data.version !== 1 || typeof data.environment !== 'string' ||
      !data.environment.trim() || data.environment !== data.environment.trim() ||
      data.environment.length > 128 || /[\u0000-\u001f\u007f]/.test(data.environment)) return undefined;
  const health = parseHealth(data.health);
  if (health === undefined) return undefined;
  let registry: ProductionTargetConfig['registry'] = null;
  if (data.registry !== null) {
    const source = record(data.registry);
    if (!source || !validRegistryImage(source.image) ||
        (source.tagMode !== 'full-sha' && source.tagMode !== 'release-date-short-sha')) return undefined;
    registry = { image: source.image, tagMode: source.tagMode };
  }
  return { version: 1, environment: data.environment, health, registry };
}

export function summarizeProductionTarget(config: ProductionTargetConfig): ProductionTargetSummary {
  return { environment: config.environment, image: config.registry?.image ?? null, hasHealth: config.health !== null };
}
