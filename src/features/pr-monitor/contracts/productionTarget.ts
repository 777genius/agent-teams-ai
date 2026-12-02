/** Native production target settings, scoped to a single project grant. */
export interface ProductionTargetConfig {
  readonly version: 1;
  readonly environment: string;
  readonly registry: {
    readonly image: string;
    readonly tagMode: 'full-sha' | 'release-date-short-sha';
    /** Up to three additional images using this target's tag mapping. */
    readonly additionalImages?: readonly string[];
  } | null;
  readonly health: {
    readonly url: string;
    readonly commitField: string;
    readonly healthyField: string;
  } | null;
  /** Exact Actions workflow and job names used to split verification from deployment. */
  readonly deployment?: {
    readonly workflowId: number;
    readonly jobNames: readonly string[];
  };
}

export interface ProductionTargetSummary {
  readonly environment: string;
  readonly image: string | null;
  readonly tagMode: NonNullable<ProductionTargetConfig['registry']>['tagMode'] | null;
  readonly additionalImages?: readonly string[];
  readonly hasHealth: boolean;
  /** Validated public settings, needed to edit one source without clearing another. */
  readonly health: ProductionTargetConfig['health'];
  readonly deployment?: ProductionTargetConfig['deployment'];
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

const safeField = (value: unknown): value is string =>
  typeof value === 'string' &&
  /^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(value) &&
  !['constructor', 'prototype', '__proto__'].includes(value);

export function validRegistryImage(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= 255 &&
    /^[a-z0-9]+(?:[._-][a-z0-9]+)*(?:\/[a-z0-9]+(?:[._-][a-z0-9]+)*){1,5}$/.test(value)
  );
}

function parseHealth(value: unknown): ProductionTargetConfig['health'] | undefined {
  if (value === null) return null;
  const data = record(value);
  if (
    !data ||
    typeof data.url !== 'string' ||
    data.url.length > 2048 ||
    /[\u0000-\u0020\u007f\\]/.test(data.url) ||
    !safeField(data.commitField) ||
    !safeField(data.healthyField) ||
    data.commitField === data.healthyField
  )
    return undefined;
  try {
    const url = new URL(data.url);
    // No credentials, query secrets, IP literals, fragments or nonstandard ports.
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.port ||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(
        url.hostname
      ) ||
      url.hostname.endsWith('.local') ||
      url.hostname.endsWith('.localhost')
    )
      return undefined;
    return { url: url.href, commitField: data.commitField, healthyField: data.healthyField };
  } catch {
    return undefined;
  }
}

function parseDeployment(value: unknown): ProductionTargetConfig['deployment'] | null {
  if (value === undefined || value === null) return null;
  const data = record(value);
  if (
    !data ||
    typeof data.workflowId !== 'number' ||
    !Number.isSafeInteger(data.workflowId) ||
    data.workflowId <= 0 ||
    !Array.isArray(data.jobNames) ||
    data.jobNames.length < 1 ||
    data.jobNames.length > 25
  )
    return undefined;
  const names: string[] = [];
  for (const name of data.jobNames) {
    if (
      typeof name !== 'string' ||
      name.trim() !== name ||
      name.length < 1 ||
      name.length > 200 ||
      /[\u0000-\u001f\u007f]/.test(name) ||
      names.includes(name)
    )
      return undefined;
    names.push(name);
  }
  return { workflowId: data.workflowId, jobNames: names };
}

function parseRegistry(value: unknown): ProductionTargetConfig['registry'] | undefined {
  if (value === null) return null;
  const source = record(value);
  if (
    !source ||
    !validRegistryImage(source.image) ||
    (source.tagMode !== 'full-sha' && source.tagMode !== 'release-date-short-sha')
  )
    return undefined;
  const additional = source.additionalImages === undefined ? [] : source.additionalImages;
  if (
    !Array.isArray(additional) ||
    additional.length > 3 ||
    ![...additional].every(validRegistryImage) ||
    new Set([source.image, ...additional]).size !== additional.length + 1
  )
    return undefined;
  return {
    image: source.image,
    tagMode: source.tagMode,
    ...(additional.length ? { additionalImages: [...additional] } : {}),
  };
}

/** Return a fresh, allowlisted record; reject rather than silently coerce untrusted settings. */
export function parseProductionTarget(value: unknown): ProductionTargetConfig | null | undefined {
  if (value === null) return null;
  const data = record(value);
  if (
    !data ||
    data.version !== 1 ||
    typeof data.environment !== 'string' ||
    !data.environment.trim() ||
    data.environment !== data.environment.trim() ||
    data.environment.length > 128 ||
    /[\u0000-\u001f\u007f]/.test(data.environment)
  )
    return undefined;
  const health = parseHealth(data.health);
  if (health === undefined) return undefined;
  const deployment = parseDeployment(data.deployment);
  if (deployment === undefined) return undefined;
  const registry = parseRegistry(data.registry);
  if (registry === undefined) return undefined;
  return {
    version: 1,
    environment: data.environment,
    health,
    registry,
    ...(deployment ? { deployment } : {}),
  };
}

export function summarizeProductionTarget(config: ProductionTargetConfig): ProductionTargetSummary {
  return {
    environment: config.environment,
    image: config.registry?.image ?? null,
    tagMode: config.registry?.tagMode ?? null,
    ...(config.registry?.additionalImages?.length
      ? { additionalImages: [...config.registry.additionalImages] }
      : {}),
    hasHealth: config.health !== null,
    health: config.health
      ? {
          url: config.health.url,
          commitField: config.health.commitField,
          healthyField: config.health.healthyField,
        }
      : null,
    ...(config.deployment
      ? {
          deployment: {
            workflowId: config.deployment.workflowId,
            jobNames: [...config.deployment.jobNames],
          },
        }
      : {}),
  };
}
