import type { MetadataResponse } from './publicMetadata';

const INDEX = new Set([
  'application/vnd.oci.image.index.v1+json',
  'application/vnd.docker.distribution.manifest.list.v2+json',
]);
const IMAGE = new Set([
  'application/vnd.oci.image.manifest.v1+json',
  'application/vnd.docker.distribution.manifest.v2+json',
]);

export const MANIFEST_ACCEPT = [...INDEX, ...IMAGE].join(', ');
export const validDigest = (value: unknown): value is string =>
  typeof value === 'string' && /^sha256:[a-f0-9]{64}$/.test(value);

export interface ImageManifest {
  readonly digest: string;
  readonly kind: 'index' | 'image';
  readonly platformSetComplete: boolean;
  readonly revision: string | null;
  readonly platformDigests: readonly string[];
  readonly platforms: readonly string[];
  readonly sizeBytes: number | null;
  readonly createdAt: string | null;
  readonly firstPlatformDigest: string | null;
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid manifest');
  return value as Record<string, unknown>;
}

function createdAt(value: unknown): string | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const at = (value as Record<string, unknown>)['org.opencontainers.image.created'];
  return typeof at === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(at) && Number.isFinite(Date.parse(at))
    ? new Date(at).toISOString()
    : null;
}

function annotation(value: unknown, key: string): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  return (value as Record<string, unknown>)[key];
}

function revision(value: unknown): string | null {
  const candidate = annotation(value, 'org.opencontainers.image.revision');
  return typeof candidate === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(candidate)
    ? candidate
    : null;
}

function platform(value: unknown): string | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const row = record(value);
  const os = row.os;
  const arch = row.architecture;
  if (
    typeof os !== 'string' ||
    typeof arch !== 'string' ||
    os === 'unknown' ||
    arch === 'unknown' ||
    !/^[a-z0-9_-]{1,32}$/.test(os) ||
    !/^[a-z0-9_-]{1,32}$/.test(arch)
  )
    return null;
  const variant =
    typeof row.variant === 'string' && /^[a-z0-9_-]{1,32}$/.test(row.variant)
      ? '/' + row.variant
      : '';
  return os + '/' + arch + variant;
}

function layerSize(layers: unknown): number | null {
  if (!Array.isArray(layers) || layers.length > 200) return null;
  let size = 0;
  for (const value of layers) {
    const layer = record(value);
    if (
      !validDigest(layer.digest) ||
      typeof layer.size !== 'number' ||
      !Number.isSafeInteger(layer.size) ||
      layer.size < 0
    )
      return null;
    size += layer.size;
    if (!Number.isSafeInteger(size)) return null;
  }
  return size;
}

/** Validate content-addressed metadata; never follow descriptor URLs or download layers. */
export function parseRegistryManifest(
  response: MetadataResponse,
  expected?: string
): ImageManifest {
  const digest = response.digest;
  if (
    response.status !== 200 ||
    !validDigest(digest) ||
    (response.headers['docker-content-digest'] &&
      response.headers['docker-content-digest'] !== digest) ||
    (expected && digest !== expected)
  )
    throw new Error('Registry digest mismatch');
  const body = record(response.body);
  const headerType = response.headers['content-type']?.split(';')[0]?.trim();
  const type = typeof body.mediaType === 'string' ? body.mediaType : headerType;
  if (body.schemaVersion !== 2 || !type || (headerType && headerType !== type))
    throw new Error('Invalid manifest type');
  const common = {
    digest,
    createdAt: createdAt(body.annotations),
    revision: revision(body.annotations),
  };
  if (IMAGE.has(type))
    return {
      ...common,
      kind: 'image',
      platformSetComplete: true,
      platformDigests: [digest],
      platforms: [],
      sizeBytes: layerSize(body.layers),
      firstPlatformDigest: null,
    };
  if (!INDEX.has(type) || !Array.isArray(body.manifests) || body.manifests.length > 100)
    throw new Error('Unsupported manifest index');
  const platforms: string[] = [];
  const platformDigests: string[] = [];
  let platformSetComplete = true;
  for (const value of body.manifests) {
    const entry = record(value);
    const label = platform(entry.platform);
    if (!label) {
      // Only explicitly identified attestations may be excluded from identity comparison.
      if (annotation(entry.annotations, 'vnd.docker.reference.type') !== 'attestation-manifest')
        platformSetComplete = false;
      continue;
    }
    if (
      !validDigest(entry.digest) ||
      typeof entry.mediaType !== 'string' ||
      !IMAGE.has(entry.mediaType)
    )
      throw new Error('Invalid image descriptor');
    platforms.push(label);
    platformDigests.push(entry.digest);
  }
  return {
    ...common,
    kind: 'index',
    platformSetComplete: platformSetComplete && platformDigests.length > 0,
    platformDigests: [...new Set(platformDigests)].sort(),
    platforms: [...new Set(platforms)].sort(),
    sizeBytes: null,
    firstPlatformDigest: platformDigests[0] ?? null,
  };
}

/** Exact index identity, or an equal complete executable platform digest set.
 * A shared single layer/digest in an otherwise different index is not a match.
 */
export function sameRegistryIdentity(left: ImageManifest, right: ImageManifest): boolean {
  return (
    left.digest === right.digest ||
    (left.platformSetComplete &&
      right.platformSetComplete &&
      left.platformDigests.length > 0 &&
      left.platformDigests.length === right.platformDigests.length &&
      left.platformDigests.every((digest, index) => digest === right.platformDigests[index]))
  );
}
