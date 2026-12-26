import { normalizeShowDeletedProjects } from '../utils/recentProjectsPreferencesSchema';

import type { RecentProjectsPreferencesRepository } from './recentProjectsPreferencesRepository';

type PreferenceStorage = Pick<Storage, 'getItem' | 'setItem'>;
const SHOW_DELETED_PROJECTS_KEY = 'dashboard:recentProjects:showDeleted';

export function createBrowserRecentProjectsPreferencesRepository(
  getStorage: () => PreferenceStorage = () => window.localStorage
): RecentProjectsPreferencesRepository {
  return {
    loadShowDeleted() {
      try {
        return normalizeShowDeletedProjects(getStorage().getItem(SHOW_DELETED_PROJECTS_KEY));
      } catch {
        return false;
      }
    },
    saveShowDeleted(value) {
      try {
        getStorage().setItem(SHOW_DELETED_PROJECTS_KEY, String(value));
      } catch {
        // Keep the filter usable when browser storage is unavailable.
      }
    },
  };
}

export const browserRecentProjectsPreferencesRepository =
  createBrowserRecentProjectsPreferencesRepository();
