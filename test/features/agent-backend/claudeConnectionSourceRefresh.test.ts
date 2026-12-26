// @vitest-environment node
import { resolve } from 'node:path';

import { expect, it, vi } from 'vitest';

import { BackendOwnerRouter } from '../../../src/features/agent-backend/main/application/BackendOwnerRouter';
import { capturedTeamModelRequestProviders } from '../../../src/features/agent-backend/main/application/prepareCapturedTeamModels';
import { refreshRequestedRuntimeSources } from '../../../src/features/agent-backend/main/application/refreshRequestedRuntimeSources';
import { captureCreatedTeamConversation } from '../../../src/features/agent-backend/main/infrastructure/CapturedLocalModelReadiness';
import { CapturedTeamRegistry } from '../../../src/features/agent-backend/main/infrastructure/CapturedTeamRegistry';

import type { CapturedRuntimeSources } from '../../../src/features/agent-backend/main/infrastructure/CapturedRuntimeSources';

const owner = { ownerId: 'TEST-owner', revision: 'TEST-v1' };
const projectPath = resolve('TEST-selected-project');
const management: Parameters<typeof refreshRequestedRuntimeSources>[0]['management'] = ['claude', 'opencode'].map(runtimeId => ({
  owner, contextId: 'TEST-context', projectPath: null, runtimeId: runtimeId as 'claude' | 'opencode',
  profileId: `TEST-${runtimeId}`, configRevision: 'TEST-base',
}));
const summary = { sourceId: 'a'.repeat(64), revision: 'b'.repeat(64), profileId: 'TEST-profile',
  configRevision: 'TEST-base', sourceKind: 'captured' as const };
function sources() {
  const current = vi.fn(async () => summary);
  const unexpected = async (): Promise<never> => { throw new Error('TEST unexpected mutation'); };
  const port: CapturedRuntimeSources = { current, retained: async () => [],
    publish: unexpected, refreshConfiguration: unexpected, lookup: async () => null,
    recover: async () => null, managementOriginal: unexpected };
  return { port, current };
}

it('Claude-only preflight refreshes the actual project through its original Claude row', async () => {
  const f = sources(), capture = vi.fn(async () => f.port);
  await refreshRequestedRuntimeSources({ owner, management, contextId: 'TEST-context', projectPath,
    providerIds: ['anthropic'], capture });
  expect(capture).toHaveBeenCalledExactlyOnceWith(management[0], projectPath);
  expect(f.current).toHaveBeenCalledOnce();
});

it('OpenCode-only preflight never captures a broken or rotating unrelated Claude credential', async () => {
  const f = sources();
  const capture = vi.fn<Parameters<typeof refreshRequestedRuntimeSources>[0]['capture']>(async row => {
    if (row.runtimeId === 'claude') throw new Error('TEST rotating Claude credential');
    return f.port;
  });
  await refreshRequestedRuntimeSources({ owner, management, contextId: 'TEST-context', projectPath,
    providerIds: ['opencode'], capture });
  expect(capture).toHaveBeenCalledExactlyOnceWith(management[1], projectPath);
});

it('Codex-only and unselected provider requests have no Claude/OpenCode refresh effect', async () => {
  const capture = vi.fn(async (): Promise<never> => { throw new Error('Unrelated source'); });
  for (const providerIds of [['codex'], []])
    await refreshRequestedRuntimeSources({ owner, management, contextId: 'TEST-context', projectPath,
      providerIds, capture });
  expect(capture).not.toHaveBeenCalled();
});

it('request-derived provider IDs include original member selections and preserve no unrelated default', () => {
  expect(capturedTeamModelRequestProviders({ providerId: 'codex', providerIds: ['codex'],
    modelChecks: [{ providerId: 'anthropic', model: 'TEST-custom' }],
    selectedModelChecks: [{ providerId: 'opencode', model: 'TEST-provider/model' }],
  })).toEqual(['codex', 'anthropic', 'opencode']);
  expect(capturedTeamModelRequestProviders({})).toEqual([]);
});

it.each(['anthropic', 'opencode'] as const)(
  'actual Create prepare refreshes only %s before its original readiness/registry boundary', async providerId => {
    const binding = { ...owner, protocolVersion: 1 as const, profileId: 'TEST-owner-profile',
      buildId: 'TEST-build', nodeSha256: 'a'.repeat(64), hostEntrySha256: 'b'.repeat(64),
      storageRoot: resolve('TEST-owner-storage-not-read') };
    const router = new BackendOwnerRouter({ read: async () => null, create: async () => true });
    vi.spyOn(router, 'ownerBinding').mockReturnValue(binding);
    const client = new CapturedTeamRegistry({ owner: binding, available: () => true,
      start: async () => {}, client: { request: async () => { throw new Error('TEST unexpected registry dispatch'); } } });
    const registry = vi.spyOn(client, 'prepareCreation').mockRejectedValue(new Error('TEST registry reached without refresh'));
    const f = sources();
    const capture = vi.fn<Parameters<typeof refreshRequestedRuntimeSources>[0]['capture']>(async row => {
      if (providerId === 'opencode' && row.runtimeId === 'claude') throw new Error('TEST unrelated rotating Claude credential');
      return f.port;
    });
    const refreshSources = vi.fn(async (cwd: string, _profile: string | undefined, providerIds: readonly string[]) => {
      await refreshRequestedRuntimeSources({ owner, management, contextId: 'TEST-context',
        projectPath: cwd, providerIds, capture });
      // Stop after the production refresh boundary; no synthetic native/readiness success is returned.
      throw new Error('TEST selected refresh completed');
    });
    const conversation = captureCreatedTeamConversation({ client, router, owner,
      contextId: 'TEST-context', guard: { isCurrent: () => true }, requestTimeoutMs: 1000,
      refreshSources, register: async () => {} });
    const deadline = performance.now() + 1000;
    await expect(conversation.prepare('prepare', { preparationId: 'TEST-original-prepare',
      draft: { contextId: 'TEST-context', teamName: 'TEST-create',
        savedSettings: { cwd: projectPath, providerId }, members: [] } },
      { remainingMs: () => deadline - performance.now() })).rejects.toThrow('TEST selected refresh completed');
    expect(refreshSources).toHaveBeenCalledExactlyOnceWith(projectPath, undefined, [providerId]);
    expect(capture).toHaveBeenCalledExactlyOnceWith(management[providerId === 'anthropic' ? 0 : 1], projectPath);
    expect(registry).not.toHaveBeenCalled();
  }
);


it('Codex refresh selects only its exact owner/project and ignores the OpenCode-only management selector', async () => {
  const f = sources();
  const codex = { ...management[0]!, runtimeId: 'codex' as const, profileId: 'TEST-codex', projectPath };
  const rows = [...management, codex, { ...codex, owner: { ...owner, revision: 'TEST-foreign' } },
    { ...codex, projectPath: resolve('TEST-other-project') }];
  const capture = vi.fn(async () => f.port);
  await refreshRequestedRuntimeSources({ owner, management: rows, contextId: 'TEST-context', projectPath,
    providerIds: ['codex'], managementProfileId: 'TEST-opencode-choice', capture });
  expect(capture).toHaveBeenCalledExactlyOnceWith(codex, projectPath);
});

it('actual Codex Create reaches its source preparation before the original registry admission', async () => {
  const binding = { ...owner, protocolVersion: 1 as const, profileId: 'TEST-owner-profile',
    buildId: 'TEST-build', nodeSha256: 'a'.repeat(64), hostEntrySha256: 'b'.repeat(64), storageRoot: projectPath };
  const router = new BackendOwnerRouter({ read: async () => null, create: async () => true });
  vi.spyOn(router, 'ownerBinding').mockReturnValue(binding);
  const client = new CapturedTeamRegistry({ owner: binding, available: () => true, start: async () => {},
    client: { request: async () => { throw new Error('TEST premature registry dispatch'); } } });
  const refreshSources = vi.fn(async () => { throw new Error('TEST Codex source preparation reached'); });
  const registry = vi.spyOn(client, 'prepareCreation');
  const conversation = captureCreatedTeamConversation({ client, router, owner, contextId: 'TEST-context',
    guard: { isCurrent: () => true }, requestTimeoutMs: 1000, refreshSources, register: async () => {} });
  await expect(conversation.prepare('prepare', { preparationId: 'TEST-codex-prepare',
    draft: { contextId: 'TEST-context', teamName: 'TEST-codex-create',
      savedSettings: { cwd: projectPath, providerId: 'codex' }, members: [] } }, { remainingMs: () => 1000 }))
    .rejects.toThrow('TEST Codex source preparation reached');
  expect(refreshSources).toHaveBeenCalledExactlyOnceWith(projectPath, undefined, ['codex']);
  expect(registry).not.toHaveBeenCalled();
});
