import {
  getRuntimeProviderDirectoryCacheSnapshot,
  getRuntimeProviderDirectoryReadToken,
  observeRuntimeProviderDirectoryRevision,
  publishRuntimeProviderDirectoryCache,
  type RuntimeProviderDirectoryCacheSnapshot,
} from '../runtimeProviderDirectoryCache';

import type {
  RuntimeProviderDirectoryEntryDto,
  RuntimeProviderDirectoryFilterDto,
  RuntimeProviderManagementRuntimeId,
} from '@features/runtime-provider-management/contracts';

/** This shared display cache contains OpenCode sources, never native Claude accounts. */
export function observeDirectoryRevision(
  runtimeId: RuntimeProviderManagementRuntimeId,
  revision: string | null,
  connectionContextToken?: string
): void {
  if (runtimeId === 'opencode' && !connectionContextToken)
    observeRuntimeProviderDirectoryRevision(revision);
}

export function readDirectoryToken(
  runtimeId: RuntimeProviderManagementRuntimeId,
  projectPath: string | null
): string | undefined {
  return runtimeId === 'opencode' ? getRuntimeProviderDirectoryReadToken(projectPath) : undefined;
}

/** A confirmed mutation retires earlier local reads before any awaited refresh. */
export function retireDirectoryRead(
  sequence: { current: number },
  setLoading: (value: boolean) => void,
  setRefreshing: (value: boolean) => void
): void {
  sequence.current += 1;
  setLoading(false);
  setRefreshing(false);
}

export const DEFAULT_DIRECTORY_FILTER: RuntimeProviderDirectoryFilterDto = 'all';
export const EMPTY_FULL_CATALOG_WARNING =
  'The full OpenCode catalog came back empty. Showing the providers already loaded.';

export function shouldKeepVisibleDirectoryRows(input: {
  append: boolean;
  directorySummary: boolean;
  requestedSummary: boolean;
  refreshDirectoryData: boolean;
  visibleEntryCount: number;
}): boolean {
  if (input.append) {
    return false;
  }
  // Revalidating a cached summary must keep its already useful rows visible.
  return (
    input.visibleEntryCount > 0 &&
    (input.directorySummary || input.refreshDirectoryData || input.requestedSummary === false)
  );
}

export function shouldRetainVisibleDirectoryEntries(input: {
  append: boolean;
  visibleEntryCount: number;
  nextEntryCount: number;
}): boolean {
  return !input.append && input.visibleEntryCount > 0 && input.nextEntryCount === 0;
}

export function isDefaultFullCatalogPage(input: {
  summary: boolean;
  append: boolean;
  query: string;
  filter: RuntimeProviderDirectoryFilterDto | null | undefined;
  cursor: string | null;
}): boolean {
  return (
    !input.summary &&
    !input.append &&
    !input.query.trim() &&
    (input.filter === DEFAULT_DIRECTORY_FILTER || input.filter == null) &&
    !input.cursor
  );
}

export function publishDefaultFullCatalogPage(input: {
  summary: boolean;
  append: boolean;
  query: string;
  filter: RuntimeProviderDirectoryFilterDto | null | undefined;
  cursor: string | null;
  projectPath: string | null;
  entries: readonly RuntimeProviderDirectoryEntryDto[];
  fetchedAt: string;
  totalCount: number | null;
  nextCursor: string | null;
  runtimeRevision?: string | null;
  readToken?: string;
}): void {
  if (input.entries.length === 0 || !isDefaultFullCatalogPage(input)) {
    return;
  }
  publishRuntimeProviderDirectoryCache({
    projectPath: input.projectPath,
    entries: input.entries,
    fetchedAt: input.fetchedAt,
    authoritative: true,
    totalCount: input.totalCount,
    nextCursor: input.nextCursor,
    runtimeRevision: input.runtimeRevision,
    readToken: input.readToken,
  });
}

export function commitDirectoryPageLoad(input: {
  connectionContextToken?: string;
  runtimeId: RuntimeProviderManagementRuntimeId;
  append: boolean;
  summary: boolean;
  query: string;
  filter: RuntimeProviderDirectoryFilterDto | null | undefined;
  cursor: string | null;
  projectPath: string | null;
  visibleEntryCount: number;
  directory: {
    entries: readonly RuntimeProviderDirectoryEntryDto[];
    totalCount: number | null;
    nextCursor: string | null;
    fetchedAt: string;
  };
  presentEntry: (entry: RuntimeProviderDirectoryEntryDto) => RuntimeProviderDirectoryEntryDto;
  runtimeRevision?: string | null;
  readToken?: string;
}):
  | { action: 'retain' }
  | {
      action: 'replace';
      summary: boolean;
      totalCount: number | null;
      nextCursor: string | null;
      nextEntries: readonly RuntimeProviderDirectoryEntryDto[];
    } {
  const nextEntries = input.directory.entries.map(input.presentEntry);
  if (
    shouldRetainVisibleDirectoryEntries({
      append: input.append,
      visibleEntryCount: input.visibleEntryCount,
      nextEntryCount: nextEntries.length,
    })
  ) {
    return { action: 'retain' };
  }
  if (input.runtimeId === 'opencode' && !input.connectionContextToken)
    publishDefaultFullCatalogPage({
      summary: input.summary,
      append: input.append,
      query: input.query,
      filter: input.filter,
      cursor: input.cursor,
      projectPath: input.projectPath,
      entries: nextEntries,
      fetchedAt: input.directory.fetchedAt,
      totalCount: input.directory.totalCount,
      nextCursor: input.directory.nextCursor,
      runtimeRevision: input.runtimeRevision,
      readToken: input.readToken,
    });
  return {
    action: 'replace',
    summary: input.summary,
    totalCount: input.directory.totalCount,
    nextCursor: input.directory.nextCursor,
    nextEntries,
  };
}

export function getCachedDirectoryForInitialPaint(input: {
  connectionContextToken?: string;
  runtimeId: RuntimeProviderManagementRuntimeId;
  reuseCachedFullDirectory?: boolean;
  directoryQuery: string;
  projectPath: string | null;
  runtimeRevision?: string | null;
}): RuntimeProviderDirectoryCacheSnapshot | null {
  if (
    input.runtimeId !== 'opencode' ||
    Boolean(input.connectionContextToken) ||
    input.reuseCachedFullDirectory !== true ||
    input.directoryQuery.trim()
  )
    return null;
  const cached = getRuntimeProviderDirectoryCacheSnapshot(input.projectPath, input.runtimeRevision);
  // A cached versioned directory is not safe to display while native identity is unknown.
  if (!input.runtimeRevision && cached?.runtimeRevision) return null;
  return cached?.entries.length ? cached : null;
}

export function getAuthoritativeCachedFullDirectory(input: {
  reuseCachedFullDirectory?: boolean;
  directoryQuery: string;
  projectPath: string | null;
}): RuntimeProviderDirectoryCacheSnapshot | null {
  if (input.reuseCachedFullDirectory !== true || input.directoryQuery) {
    return null;
  }
  const cached = getRuntimeProviderDirectoryCacheSnapshot(input.projectPath);
  if (!cached?.authoritative || cached.entries.length === 0) {
    return null;
  }
  return cached;
}
