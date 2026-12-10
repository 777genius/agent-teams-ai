// @vitest-environment node
import { resolve } from 'node:path';

import { afterEach, expect, it, vi } from 'vitest';

import { readCapturedClaudeStatus } from '../../../src/features/runtime-provider-management/main/adapters/output/capturedClaudeMetadata';
import { hasAuthoritativeProviderLaunchEvidence } from '../../../src/shared/utils/providerStatusAuthority';

import type { CapturedProviderManagement } from '../../../src/features/agent-backend/main';

afterEach(() => vi.unstubAllGlobals());
function fixture() {
  let current = true;
  const material = { version: 1 as const, mode: 'compatible' as const, projectPath: null,
    baseUrl: 'http://127.0.0.1:18439/v1', authToken: 'TEST-secret-token',
    credential: { source: 'app-vault' as const, id: 'TEST-key' },
    configFile: { state: 'absent' as const, path: resolve('TEST-settings') },
    keyFile: { state: 'absent' as const, path: resolve('TEST-vault') } };
  const request = vi.fn(async (): Promise<never> => { throw new Error('Native metadata does not describe this endpoint catalog'); });
  const target: CapturedProviderManagement = { targetId: 'a'.repeat(64),
    profileId: 'TEST-qualified-profile', configRevision: 'TEST-qualified-revision',
    isCurrent: () => current, request, readClaudeConnection: () => ({ material,
      assertCurrent() { if (!current) throw new Error('TEST stale original'); } }) };
  const fetcher = vi.fn(async () => new Response(JSON.stringify({ data: [{ id: 'TEST-custom-model', display_name: 'TEST model' }] })));
  vi.stubGlobal('fetch', fetcher);
  return { target, material, request, fetcher, rotate: () => { current = false; },
    read: () => readCapturedClaudeStatus(async () => target, null, 1800000000000) };
}

it('projects the same captured Bearer endpoint catalog without granting native model execution', async () => {
  const f = fixture(), result = await f.read();
  expect(result.target).toBe(f.target);
  expect(f.fetcher).toHaveBeenCalledWith('http://127.0.0.1:18439/v1/models', expect.objectContaining({
    redirect: 'error', method: 'GET', headers: { Authorization: 'Bearer TEST-secret-token', 'anthropic-version': '2023-06-01' },
  }));
  expect(result.status).toMatchObject({ authenticated: true, verificationState: 'verified',
    capabilities: { teamLaunch: false, oneShot: false }, models: ['TEST-custom-model'],
    modelCatalog: { source: 'anthropic-compatible-api', defaultModelId: null, defaultLaunchModel: null } });
  expect(hasAuthoritativeProviderLaunchEvidence(result.status)).toBe(false);
  expect(f.request).not.toHaveBeenCalled();
  for (const privateValue of [f.material.authToken, f.material.baseUrl, f.target.profileId])
    expect(JSON.stringify(result.status)).not.toContain(privateValue);
});

it('rotation while the request is pending cannot publish verified status for another original', async () => {
  const f = fixture();
  f.fetcher.mockImplementationOnce(async () => { f.rotate(); return new Response('{"data":[]}'); });
  await expect(f.read()).rejects.toThrow('catalog is unavailable');
});

it.each([401, 403, 404, 302])('does not convert HTTP %i into successful authentication', async status => {
  const f = fixture(); f.fetcher.mockResolvedValueOnce(new Response('{}', { status }));
  await expect(f.read()).rejects.toThrow('catalog is unavailable');
});

it('bounds bytes and rejects duplicate model rows without exposing response errors', async () => {
  for (const body of ['x'.repeat(256 * 1024 + 1), '{"data":[{"id":"TEST-same"},{"id":"TEST-same"}]}']) {
    const f = fixture(); f.fetcher.mockResolvedValueOnce(new Response(body));
    await expect(f.read()).rejects.toThrow('catalog is unavailable');
  }
});
