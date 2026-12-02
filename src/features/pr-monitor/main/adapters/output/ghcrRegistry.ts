import { validRegistryImage } from '../../../contracts/productionTarget';
import {
  createPinnedMetadataReader,
  type MetadataRead,
  type MetadataResponse,
} from './publicMetadata';
import {
  MANIFEST_ACCEPT,
  parseRegistryManifest,
  sameRegistryIdentity,
  validDigest,
  type ImageManifest,
} from './registryManifest';

const ORIGIN = 'https://ghcr.io';
const MAX_CALLS = 12;
const MAX_TAGS = 2000;
const TAG_PAGE = 1000;

export type RegistryTagMode = 'full-sha' | 'release-date-short-sha';
export interface RegistryImageEvidence {
  readonly image: string;
  readonly commit: string;
  readonly tag: string | null;
  /** Tags are mutable; only the exact manifest revision corroborates the requested commit. */
  readonly commitMatch: 'revision-matched' | 'revision-mismatch' | 'tag-only' | 'unknown';
  readonly candidate: ImageManifest | null;
  readonly latest: ImageManifest | null;
  /** Registry identity only; never claims current live production. */
  readonly relation: 'same-digest' | 'different-digest' | 'unknown';
  readonly coverage: 'complete' | 'partial' | 'unavailable';
}

const validTag = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/.test(value);

function challengeTokenUrl(value: string | undefined, image: string): URL {
  if (!value || !/^Bearer\s/i.test(value)) throw new Error('Unsupported registry challenge');
  const attributes = new Map<string, string>();
  const rest = value.replace(/^Bearer\s+/i, '');
  const pieces = rest.split(',');
  for (const piece of pieces) {
    const match = /^\s*([a-z]+)="([^"\r\n]+)"\s*$/i.exec(piece);
    if (!match || attributes.has(match[1]!.toLowerCase()))
      throw new Error('Invalid registry challenge');
    attributes.set(match[1]!.toLowerCase(), match[2]!);
  }
  const scope = 'repository:' + image + ':pull';
  if (
    attributes.size !== 3 ||
    attributes.get('realm') !== ORIGIN + '/token' ||
    attributes.get('service') !== 'ghcr.io' ||
    attributes.get('scope') !== scope
  )
    throw new Error('Untrusted registry challenge');
  const url = new URL(ORIGIN + '/token');
  url.search = new URLSearchParams({ service: 'ghcr.io', scope }).toString();
  return url;
}

function readToken(response: MetadataResponse): string {
  if (response.status !== 200 || !response.body || typeof response.body !== 'object')
    throw new Error('Registry token unavailable');
  const body = response.body as Record<string, unknown>;
  const token = body.token ?? body.access_token;
  if (typeof token !== 'string' || !/^[A-Za-z0-9._~+/=-]{1,8192}$/.test(token))
    throw new Error('Invalid registry token');
  return token;
}

function createImageReader(image: string, signal: AbortSignal, network: MetadataRead) {
  let calls = 0;
  let token: string | undefined;
  const prefix = ORIGIN + '/v2/' + image;
  const request = async (url: URL, accept: string, registryToken?: string) => {
    signal.throwIfAborted();
    if (++calls > MAX_CALLS) throw new Error('Registry budget reached');
    return network({ url, accept, signal, ...(registryToken ? { registryToken } : {}) });
  };
  return async (resource: '/tags/list' | '/manifests/', value: string, accept: string) => {
    const url =
      resource === '/tags/list' ? new URL(prefix + resource) : new URL(prefix + resource + value);
    if (resource === '/tags/list') url.search = value;
    let response = await request(url, accept, token);
    if (response.status === 401 && !token) {
      const tokenUrl = challengeTokenUrl(response.headers['www-authenticate'], image);
      token = readToken(await request(tokenUrl, 'application/json'));
      response = await request(url, accept, token);
    }
    return response;
  };
}
type ImageRead = ReturnType<typeof createImageReader>;

function nextTagCursor(link: string | undefined, image: string): string | null {
  if (!link) return null;
  const match = /^<([^>]+)>;\s*rel="next"$/.exec(link.trim());
  if (!match) throw new Error('Invalid registry pagination');
  const url = new URL(match[1]!, ORIGIN);
  if (
    url.origin !== ORIGIN ||
    url.pathname !== '/v2/' + image + '/tags/list' ||
    url.username ||
    url.password ||
    url.hash ||
    url.searchParams.get('n') !== String(TAG_PAGE) ||
    [...url.searchParams.keys()].some((key) => key !== 'n' && key !== 'last') ||
    url.searchParams.getAll('n').length !== 1 ||
    url.searchParams.getAll('last').length !== 1
  )
    throw new Error('Untrusted registry pagination');
  const cursor = url.searchParams.get('last');
  if (!validTag(cursor)) throw new Error('Invalid registry cursor');
  return cursor;
}

async function listReleaseTags(
  image: string,
  read: ImageRead
): Promise<{ tags: string[]; complete: boolean }> {
  const tags = new Set<string>();
  const seen = new Set<string>();
  let cursor: string | null = null;
  for (let page = 0; page < 2; page++) {
    const query = new URLSearchParams({ n: String(TAG_PAGE), ...(cursor ? { last: cursor } : {}) });
    const response = await read('/tags/list', query.toString(), 'application/json');
    if (response.status !== 200 || !response.body || typeof response.body !== 'object')
      return { tags: [...tags], complete: false };
    const body = response.body as Record<string, unknown>;
    if (
      body.name !== image ||
      !Array.isArray(body.tags) ||
      body.tags.length > TAG_PAGE ||
      body.tags.some((tag) => !validTag(tag))
    )
      return { tags: [...tags], complete: false };
    for (const tag of body.tags as string[]) tags.add(tag);
    if (tags.size > MAX_TAGS) return { tags: [...tags], complete: false };
    const next = nextTagCursor(response.headers.link, image);
    if (!next) return { tags: [...tags], complete: body.tags.length < TAG_PAGE };
    if (seen.has(next)) return { tags: [...tags], complete: false };
    seen.add(next);
    cursor = next;
  }
  return { tags: [...tags], complete: false };
}

export function resolveReleaseTag(tags: readonly string[], commit: string): string | null {
  if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit)) return null;
  const pattern = new RegExp('^\\d{4}\\.\\d{2}\\.' + commit.slice(0, 7) + '$');
  const matches = [...new Set(tags.filter((tag) => pattern.test(tag)))];
  return matches.length === 1 ? matches[0]! : null;
}

async function readManifest(read: ImageRead, ref: string): Promise<ImageManifest | null> {
  if (!validTag(ref) && !validDigest(ref)) throw new Error('Invalid manifest ref');
  const response = await read('/manifests/', ref, MANIFEST_ACCEPT);
  if (response.status !== 200) return null;
  const index = parseRegistryManifest(response, validDigest(ref) ? ref : undefined);
  if (!index.firstPlatformDigest) return index;
  const child = await read('/manifests/', index.firstPlatformDigest, MANIFEST_ACCEPT);
  if (child.status !== 200) return index;
  const platform = parseRegistryManifest(child, index.firstPlatformDigest);
  if (platform.kind !== 'image') throw new Error('Unexpected nested image index');
  return {
    ...index,
    sizeBytes: platform.sizeBytes,
    createdAt: index.createdAt ?? platform.createdAt,
  };
}

/** Read only an explicitly configured public GHCR image, scoped to the requested commit.
 * Both mutable tags are resolved to verified content digests, not treated as live state.
 */
export async function readGhcrImage(input: {
  image: string;
  commit: string;
  tagMode: RegistryTagMode;
  signal: AbortSignal;
  network?: MetadataRead;
}): Promise<RegistryImageEvidence | null> {
  if (
    !validRegistryImage(input.image) ||
    !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(input.commit) ||
    !['full-sha', 'release-date-short-sha'].includes(input.tagMode)
  )
    return null;
  const signal = AbortSignal.any([input.signal, AbortSignal.timeout(12_000)]);
  const read = createImageReader(
    input.image,
    signal,
    input.network ?? createPinnedMetadataReader()
  );
  let tag: string | null = null;
  let candidate: ImageManifest | null = null;
  let latest: ImageManifest | null = null;
  try {
    if (input.tagMode === 'full-sha') tag = input.commit;
    else {
      const tags = await listReleaseTags(input.image, read);
      if (tags.complete) tag = resolveReleaseTag(tags.tags, input.commit);
    }
    if (tag) candidate = await readManifest(read, tag);
    latest = await readManifest(read, 'latest');
    signal.throwIfAborted();
  } catch {
    if (signal.aborted) return null;
  }
  return {
    image: input.image,
    commit: input.commit,
    tag,
    candidate,
    latest,
    commitMatch: !candidate
      ? 'unknown'
      : candidate.revision === null
        ? 'tag-only'
        : candidate.revision === input.commit
          ? 'revision-matched'
          : 'revision-mismatch',
    relation:
      candidate && latest
        ? sameRegistryIdentity(candidate, latest)
          ? 'same-digest'
          : candidate.platformSetComplete && latest.platformSetComplete
            ? 'different-digest'
            : 'unknown'
        : 'unknown',
    coverage: candidate && latest ? 'complete' : candidate || latest ? 'partial' : 'unavailable',
  };
}
