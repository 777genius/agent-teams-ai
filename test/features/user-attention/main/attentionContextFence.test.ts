import { createUserAttentionFeature } from '@features/user-attention/main/composition/createUserAttentionFeature';
import { ServiceContextRegistry } from '@main/services/infrastructure/ServiceContextRegistry';
import { TeamDataService } from '@main/services/team/TeamDataService';
import { describe, expect, it, vi } from 'vitest';

import type { ServiceContext } from '@main/services/infrastructure/ServiceContext';

function context(id: string): ServiceContext {
  return { id, type: id === 'local' ? 'local' : 'ssh', retireDetailReads: vi.fn(),
    startFileWatcher: vi.fn(), stopFileWatcher: vi.fn(), dispose: vi.fn() } as unknown as ServiceContext;
}
function registryFixture() {
  const registry = new ServiceContextRegistry();
  registry.registerContext(context('local'));
  registry.registerContext(context('remote'));
  return registry;
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

describe('Attention context activation fence', () => {
  it('changes the token on a round trip, active replacement and destruction', () => {
    const registry = registryFixture();
    const original = registry.getActivationToken();
    registry.switch('local');
    expect(registry.getActivationToken()).toBe(original);
    registry.replaceContext('remote', context('remote'));
    expect(registry.getActivationToken()).toBe(original);
    registry.switch('remote');
    const remote = registry.getActivationToken();
    expect(remote).not.toBe(original);
    registry.switch('local');
    expect(registry.getActivationToken()).not.toBe(original);
    const beforeReplacement = registry.getActivationToken();
    registry.replaceContext('local', context('local'));
    expect(registry.getActivationToken()).not.toBe(beforeReplacement);
    registry.switch('remote');
    const beforeDestroy = registry.getActivationToken();
    registry.destroy('remote');
    expect(registry.getActivationToken()).not.toBe(beforeDestroy);
    expect(registry.getActiveContextId()).toBe('local');
    registry.dispose();
  });

  it.each(['answer', 'disagreement'] as const)(
    'rejects a pending %s before board access after switching away and back', async (kind) => {
      const registry = registryFixture();
      const ownership = deferred<boolean>();
      const data = new TeamDataService();
      data.setTeamProfileOwnership(() => ownership.promise);
      const board = vi.spyOn(data as unknown as { getTaskBoard(teamName: string): unknown }, 'getTaskBoard')
        .mockImplementation(() => { throw new Error('unexpected board access'); });
      const facade = createUserAttentionFeature({
        getContextId: () => registry.getActiveContextId(),
        getContextToken: () => registry.getActivationToken(),
        getTeamDataService: () => data,
      });
      const common = { contextId: 'local', teamName: 'team', taskId: 'task', requestId: 'request' };
      try {
        const pending = kind === 'answer'
          ? facade.saveClarificationAnswers!({ ...common, revision: 0, answers: [{ questionId: '1', text: 'A' }] })
          : facade.disagreeClarification!({ ...common, questionId: '1', text: 'B' });
        registry.switch('remote');
        registry.switch('local');
        ownership.resolve(true);
        await expect(pending).rejects.toThrow('outside the active team workspace');
        expect(board).not.toHaveBeenCalled();
      } finally { board.mockRestore(); registry.dispose(); }
    }
  );

  it('rejects an in-flight snapshot after switching away and back', async () => {
    const registry = registryFixture();
    const feed = deferred<{ teamName: string; feedRevision: string; messages: [] }>();
    const started = deferred<void>();
    const facade = createUserAttentionFeature({
      getContextId: () => registry.getActiveContextId(),
      getContextToken: () => registry.getActivationToken(),
      getTeamDataService: () => ({
        listTeams: async () => [{ teamName: 'team', displayName: 'Team' }],
        getUserAttentionTasks: async () => [],
        getMessageFeed: () => { started.resolve(); return feed.promise; },
      } as never),
    });
    try {
      const pending = facade.getUserAttentionSnapshot();
      await started.promise;
      registry.switch('remote');
      registry.switch('local');
      feed.resolve({ teamName: 'team', feedRevision: '1', messages: [] });
      await expect(pending).rejects.toThrow('context changed');
    } finally { registry.dispose(); }
  });
});
