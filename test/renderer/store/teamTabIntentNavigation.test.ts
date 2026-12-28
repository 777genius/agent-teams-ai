import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { installMockElectronAPI } from '../../mocks/electronAPI';

import { createTestStore, type TestStore } from './storeTestUtils';

import type { TeamSummary } from '../../../src/shared/types';

const target = '/TEST/not-loaded';

describe('pending team tab intent navigation', () => {
  let store: TestStore;
  beforeEach(() => {
    installMockElectronAPI();
    store = createTestStore();
    store.setState({
      projects: [],
      repositoryGroups: [],
      selectedProjectId: 'previous',
      teamByName: { builders: { teamName: 'builders', displayName: 'Builders' } as TeamSummary },
    });
  });
  afterEach(() => vi.restoreAllMocks());

  const publishTarget = () =>
    store.setState({
      projects: [
        {
          id: 'target',
          path: target,
          name: 'target',
          createdAt: 0,
          mostRecentSession: 0,
          totalSessions: 0,
          sessions: [],
        },
      ],
    });

  it.each(['new', 'existing'] as const)(
    'preserves the matching shared team intent when opening a %s real tab',
    (kind) => {
      if (kind === 'existing') store.getState().openTeamTab('builders');
      store.getState().openTeamTab('builders', target);
      expect(store.getState().getActiveTab()?.teamProjectPath).toBeUndefined();
      expect(store.getState().teamTabProjectNavigationIntent).toEqual({
        teamName: 'builders',
        projectPath: target,
      });
      publishTarget();
      store.getState().resolveTeamTabProjectNavigationIntent();
      expect(store.getState().selectedProjectId).toBe('target');
      expect(store.getState().teamTabProjectNavigationIntent).toBeNull();
    }
  );

  it.each(['new', 'reordered'] as const)(
    'cancels the old team intent when opening a %s Dashboard',
    (kind) => {
      if (kind === 'reordered') store.getState().openDashboard();
      store.getState().openTeamTab('builders', target);
      // Isolate Dashboard ownership even before matching-shared-tab preservation is fixed.
      store.setState({
        teamTabProjectNavigationIntent: { teamName: 'builders', projectPath: target },
      });
      store.getState().openDashboard();
      expect(store.getState().getActiveTab()?.type).toBe('dashboard');
      expect(store.getState().teamTabProjectNavigationIntent).toBeNull();
      publishTarget();
      store.getState().resolveTeamTabProjectNavigationIntent();
      expect(store.getState().selectedProjectId).toBe('previous');
    }
  );

  it('cancels a pending intent when the active project is explicitly cleared', () => {
    store.getState().openTeamTab('builders', target);
    store.setState({
      teamTabProjectNavigationIntent: { teamName: 'builders', projectPath: target },
    });
    store.getState().clearActiveProject();
    publishTarget();
    store.getState().resolveTeamTabProjectNavigationIntent();
    expect(store.getState().teamTabProjectNavigationIntent).toBeNull();
    expect(store.getState().selectedProjectId).toBeNull();
  });

  it('still cancels an intent when opening another team', () => {
    store.setState({
      teamTabProjectNavigationIntent: { teamName: 'builders', projectPath: target },
    });
    store.getState().openTab({ type: 'team', teamName: 'another', label: 'Another' });
    expect(store.getState().teamTabProjectNavigationIntent).toBeNull();
  });
});
