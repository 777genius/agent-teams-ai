import { isHostTeamSelectionKey } from '@features/agent-backend/contracts';
import { api } from '@renderer/api';

import type { TeamGroupChatDTO } from '../../contracts';

/** Local Teams have no change feed for group catalogs, so a visible one is re-read this often. */
export const LOCAL_GROUP_CATALOG_POLL_MS = 5000;

export interface TeamGroupCatalogSnapshot {
  groups: TeamGroupChatDTO[];
  loaded: boolean;
  error: string | null;
}

interface CatalogEntry {
  teamName: string;
  snapshot: TeamGroupCatalogSnapshot;
  listeners: Set<() => void>;
  pending: { promise: Promise<void>; refreshAgain: boolean } | null;
  stop: () => void;
}

const EMPTY_CATALOG: TeamGroupCatalogSnapshot = { groups: [], loaded: false, error: null };
const entries = new Map<string, CatalogEntry>();

export function teamGroupCatalogKey(contextId: string, teamName: string): string {
  return JSON.stringify([contextId, teamName]);
}

function publish(entry: CatalogEntry, patch: Partial<TeamGroupCatalogSnapshot>): void {
  entry.snapshot = { ...entry.snapshot, ...patch };
  for (const listener of [...entry.listeners]) listener();
}

/**
 * One read per catalog at a time. `refreshAfterPending` marks a change observed after the read in
 * flight started, so exactly one trailing read follows it; a removed catalog never publishes.
 */
export function refreshTeamGroupCatalog(key: string, refreshAfterPending = false): Promise<void> {
  const entry = entries.get(key);
  if (!entry) return Promise.resolve();
  if (entry.pending) {
    if (refreshAfterPending) entry.pending.refreshAgain = true;
    return entry.pending.promise;
  }
  const pending = { promise: Promise.resolve(), refreshAgain: false };
  pending.promise = (async () => {
    do {
      pending.refreshAgain = false;
      try {
        const groups = await api.teamGroupChats.list({ teamName: entry.teamName });
        if (entries.get(key) === entry) publish(entry, { groups, loaded: true, error: null });
      } catch (cause) {
        if (entries.get(key) === entry)
          publish(entry, { error: cause instanceof Error ? cause.message : String(cause) });
      }
    } while (pending.refreshAgain && entries.get(key) === entry);
  })().finally(() => {
    if (entry.pending === pending) entry.pending = null;
  });
  entry.pending = pending;
  return pending.promise;
}

function connect(key: string, teamName: string): () => void {
  const stopChanges = api.teams.onTeamChange?.((_event, change) => {
    if (change.teamName === teamName && (change.type === 'config' || change.type === 'inbox'))
      void refreshTeamGroupCatalog(key, true);
  });
  // Host Teams refresh from their change feed, which resumes from its cursor after an outage.
  const timer = isHostTeamSelectionKey(teamName)
    ? null
    : window.setInterval(() => {
        if (document.visibilityState === 'visible') void refreshTeamGroupCatalog(key);
      }, LOCAL_GROUP_CATALOG_POLL_MS);
  return () => {
    stopChanges?.();
    if (timer !== null) window.clearInterval(timer);
  };
}

/** Every view of one Team shares a catalog, its change subscription and its poll. */
export function subscribeTeamGroupCatalog(
  key: string,
  teamName: string,
  listener: () => void
): () => void {
  let entry = entries.get(key);
  if (!entry) {
    const created: CatalogEntry = {
      teamName,
      snapshot: EMPTY_CATALOG,
      listeners: new Set(),
      pending: null,
      stop: () => undefined,
    };
    entries.set(key, created);
    created.stop = connect(key, teamName);
    entry = created;
    void refreshTeamGroupCatalog(key);
  }
  const subscribed = entry;
  subscribed.listeners.add(listener);
  return () => {
    subscribed.listeners.delete(listener);
    if (subscribed.listeners.size || entries.get(key) !== subscribed) return;
    entries.delete(key);
    subscribed.stop();
  };
}

export function getTeamGroupCatalog(key: string): TeamGroupCatalogSnapshot {
  return entries.get(key)?.snapshot ?? EMPTY_CATALOG;
}

/** A confirmed create or archive result is visible to every view without another read. */
export function upsertTeamGroupCatalog(key: string, group: TeamGroupChatDTO): void {
  const entry = entries.get(key);
  if (!entry) return;
  // A read in flight may predate this result; read once more after it.
  if (entry.pending) entry.pending.refreshAgain = true;
  const { groups } = entry.snapshot;
  publish(entry, {
    loaded: true,
    groups: groups.some((item) => item.id === group.id)
      ? groups.map((item) => (item.id === group.id ? group : item))
      : [...groups, group],
  });
}
