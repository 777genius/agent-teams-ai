import type { GlobalTaskQuery } from '@shared/types/globalTaskQuery';

/** Validate the opt-in at both transport boundaries, without allowing arbitrary export limits. */
export function parseGlobalTaskQuery(value: unknown): GlobalTaskQuery | null {
  if (value === undefined) return {};
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const query = value as Record<string, unknown>;
  if (Object.keys(query).some((key) => key !== 'includeHistory')) return null;
  if (query.includeHistory !== undefined && typeof query.includeHistory !== 'boolean') return null;
  return query.includeHistory === true ? { includeHistory: true } : {};
}
