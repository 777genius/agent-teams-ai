import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';

import { api } from '@renderer/api';

import { DEFAULT_TEAM_GROUP_CHAT_ID } from '../../contracts';

import {
  getTeamGroupCatalog,
  refreshTeamGroupCatalog,
  subscribeTeamGroupCatalog,
  teamGroupCatalogKey,
  upsertTeamGroupCatalog,
} from './teamGroupCatalogStore';

import type { GroupChatCreateRequest, TeamGroupChatDTO } from '../../contracts';

export function useTeamGroupChats(teamName: string, contextId: string, rosterKey: string) {
  const key = teamGroupCatalogKey(contextId, teamName);
  const subscribe = useCallback(
    (listener: () => void) => subscribeTeamGroupCatalog(key, teamName, listener),
    [key, teamName]
  );
  const catalog = useSyncExternalStore(subscribe, () => getTeamGroupCatalog(key));
  const refresh = useCallback(
    (refreshAfterPending = false): Promise<void> =>
      refreshTeamGroupCatalog(key, refreshAfterPending),
    [key]
  );
  // The shared catalog loads when first subscribed; a roster change reads it again.
  const roster = useRef<{ key: string; rosterKey: string } | null>(null);
  useEffect(() => {
    const previous = roster.current;
    roster.current = { key, rosterKey };
    if (previous?.key === key && previous.rosterKey !== rosterKey) void refresh(true);
  }, [key, rosterKey, refresh]);
  const upsert = useCallback(
    (group: TeamGroupChatDTO) => upsertTeamGroupCatalog(key, group),
    [key]
  );
  const create = useCallback(
    async (request: GroupChatCreateRequest) => {
      const group = await api.teamGroupChats.create(request);
      upsert(group);
      return group;
    },
    [upsert]
  );
  const setArchived = useCallback(
    async (groupChatId: string, archived: boolean) => {
      const group = await api.teamGroupChats.setArchived({ teamName, groupChatId, archived });
      upsert(group);
    },
    [teamName, upsert]
  );
  const groups = catalog.groups;
  return {
    allGroups: groups,
    loading: !catalog.loaded,
    groups: groups.filter((group) => group.id !== DEFAULT_TEAM_GROUP_CHAT_ID),
    defaultGroup: groups.find((group) => group.id === DEFAULT_TEAM_GROUP_CHAT_ID),
    error: catalog.error,
    refresh,
    create,
    setArchived,
  };
}
