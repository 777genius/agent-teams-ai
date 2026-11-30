import { createHash } from 'node:crypto';

import { describe, expect, it, vi } from 'vitest';

import { readGhcrImage, resolveReleaseTag } from '../../../src/features/pr-monitor/main/adapters/output/ghcrRegistry';
import { createPinnedMetadataReader, type MetadataRead, type MetadataResponse } from '../../../src/features/pr-monitor/main/adapters/output/publicMetadata';
import { parseRegistryManifest, sameRegistryIdentity } from '../../../src/features/pr-monitor/main/adapters/output/registryManifest';

const image = 'example/project';
const sha = 'a'.repeat(40);
const signal = new AbortController().signal;
const indexType = 'application/vnd.oci.image.index.v1+json';
const imageType = 'application/vnd.oci.image.manifest.v1+json';
const digest = (n: string) => 'sha256:' + n.repeat(64);

function json(body: unknown, contentType = 'application/json'): MetadataResponse {
  const hash = 'sha256:' + createHash('sha256').update(JSON.stringify(body)).digest('hex');
  return { status: 200, body, digest: hash, headers: { 'content-type': contentType, 'docker-content-digest': hash } };
}
function unauthorized(challenge: string): MetadataResponse {
  return { status: 401, body: null, digest: null, headers: { 'www-authenticate': challenge } };
}

describe('public production metadata transport', () => {
  it('rejects private and mixed DNS answers, credentials, ports and literal hosts before a request', async () => {
    const get = vi.fn(async () => json({}));
    const resolve = vi.fn(async () => [{ address: '8.8.8.8', family: 4 }, { address: '169.254.169.254', family: 4 }]);
    const read = createPinnedMetadataReader({ get, resolve });
    await expect(read({ url: new URL('https://health.example.org/status'), accept: 'application/json', signal })).rejects.toThrow();
    expect(get).not.toHaveBeenCalled();
    for (const url of ['https://127.0.0.1/status','https://[::ffff:127.0.0.1]/','https://health.example.org:8443/','https://user@health.example.org/','http://health.example.org/']) {
      await expect(read({ url: new URL(url), accept: 'application/json', signal })).rejects.toThrow();
    }
    expect(resolve).toHaveBeenCalledTimes(1);
  });
  it('passes only the approved addresses and rejects redirect or cross-host bearer', async () => {
    const addresses = [{ address: '8.8.8.8', family: 4 }];
    const get = vi.fn(async () => ({ status: 302, headers: {}, body: null, digest: null }));
    const resolve = vi.fn(async () => addresses);
    const read = createPinnedMetadataReader({ get, resolve });
    const url = new URL('https://health.example.org/status');
    await expect(read({ url, accept: 'application/json', signal })).rejects.toThrow(/redirect/);
    expect(get).toHaveBeenCalledWith(expect.objectContaining({ url }), addresses);
    await expect(read({ url, accept: 'application/json', signal, registryToken: 'TEST-token' })).rejects.toThrow();
    expect(get).toHaveBeenCalledTimes(1);
  });
});

describe('GHCR metadata evidence', () => {
  it('admits only exact anonymous pull challenge and reads multiarch metadata without image layers', async () => {
    const child = json({ schemaVersion: 2, mediaType: imageType, layers: [{ digest: digest('b'), size: 123 }] }, imageType);
    const index = json({ schemaVersion: 2, mediaType: indexType, manifests: [
      { digest: child.digest, mediaType: imageType, platform: { os: 'linux', architecture: 'amd64' } },
      { digest: digest('c'), mediaType: imageType, platform: { os: 'linux', architecture: 'arm64' } },
      { digest: digest('d'), mediaType: imageType, platform: { os: 'unknown', architecture: 'unknown' }, annotations: { 'vnd.docker.reference.type': 'attestation-manifest' } },
    ] }, indexType);
    const network: MetadataRead = vi.fn(async (request) => {
      expect(request.url.origin).toBe('https://ghcr.io');
      if (request.url.pathname === '/token') {
        expect(request.registryToken).toBeUndefined();
        expect(request.url.searchParams.get('scope')).toBe('repository:' + image + ':pull');
        return json({ token: 'TEST-pull-token' });
      }
      if (!request.registryToken) return unauthorized('Bearer realm="https://ghcr.io/token",service="ghcr.io",scope="repository:' + image + ':pull"');
      expect(request.registryToken).toBe('TEST-pull-token');
      expect(request.url.pathname).toMatch(/^\/v2\/example\/project\/manifests\//);
      return request.url.pathname.endsWith(child.digest!) ? child : index;
    });
    const result = await readGhcrImage({ image, commit: sha, tagMode: 'full-sha', signal, network });
    expect(result?.relation).toBe('same-digest');
    expect(result?.commitMatch).toBe('tag-only');
    expect(result?.candidate?.platforms).toEqual(['linux/amd64','linux/arm64']);
    expect(result?.candidate?.sizeBytes).toBe(123);
    expect(result?.candidate?.createdAt).toBeNull();
    expect(network).toHaveBeenCalledTimes(6);
  });
  it('does not follow an arbitrary token realm or accept a cross-repo scope', async () => {
    for (const challenge of [
      'Bearer realm="https://other.example.org/token",service="ghcr.io",scope="repository:' + image + ':pull"',
      'Bearer realm="https://ghcr.io/token",service="ghcr.io",scope="repository:other/image:pull"',
      'Bearer realm="https://ghcr.io/token",service="ghcr.io",scope="repository:' + image + ':push,pull"',
    ]) {
      const network = vi.fn(async () => unauthorized(challenge));
      expect((await readGhcrImage({ image, commit: sha, tagMode: 'full-sha', signal, network }))?.coverage).toBe('unavailable');
      expect(network).toHaveBeenCalledTimes(1);
    }
  });
  it('rejects digest mismatch and does not treat a single overlapping platform as identical', () => {
    const response = json({ schemaVersion: 2, mediaType: imageType, layers: [] }, imageType);
    expect(() => parseRegistryManifest(response, digest('e'))).toThrow(/digest/);
    const left = { kind: 'index' as const, platformSetComplete: true, revision: null, digest: digest('a'), platformDigests: [digest('b'), digest('c')], platforms: [], sizeBytes: null, createdAt: null, firstPlatformDigest: null };
    expect(sameRegistryIdentity(left, { ...left, digest: digest('d'), platformDigests: [digest('b'), digest('e')] })).toBe(false);
    expect(sameRegistryIdentity(left, { ...left, digest: digest('d') })).toBe(true);
    expect(sameRegistryIdentity(left, { ...left, digest: digest('d'), platformSetComplete: false })).toBe(false);
  });
  it('does not equate a mutable SHA tag with proof of the image revision', async () => {
    const network: MetadataRead = async () => json({
      schemaVersion: 2, mediaType: imageType, layers: [],
      annotations: { 'org.opencontainers.image.revision': 'b'.repeat(40) },
    }, imageType);
    expect((await readGhcrImage({ image, commit: sha, tagMode: 'full-sha', signal, network }))?.commitMatch).toBe('revision-mismatch');
  });
  it('uses only unique explicit release tags, not a guessed short-SHA substring', () => {
    expect(resolveReleaseTag(['2611.30.aaaaaaa', 'random-aaaaaaa'], sha)).toBe('2611.30.aaaaaaa');
    expect(resolveReleaseTag(['2611.30.aaaaaaa','2612.01.aaaaaaa'], sha)).toBeNull();
    expect(resolveReleaseTag(['random-aaaaaaa'], sha)).toBeNull();
  });
  it('does not admit traversal or unqualified registry names', async () => {
    const network = vi.fn(async () => json({}));
    for (const value of ['../project','example/../project','https://ghcr.io/example/project','project','example/Project'])
      expect(await readGhcrImage({ image: value, commit: sha, tagMode: 'full-sha', signal, network })).toBeNull();
    expect(network).not.toHaveBeenCalled();
  });
});
