import { MAX_CATALOG_PROVIDER_MODELS } from './capturedManagementCatalog';

interface PageBounds<L extends number | null> {
  /** Page size when the caller sends no limit; `null` returns every matching row. */
  fallback: L;
  maximum: number;
}

/** Provider directory pages stay small: the UI pages through many providers. */
export const DIRECTORY_PAGE_BOUNDS: PageBounds<number> = { fallback: 100, maximum: 500 };

/**
 * One provider's models come from a single native catalog read that is already bounded by the
 * Host. A missing limit asks for that whole snapshot, so launch authority never spans pages that
 * were read separately (a large gateway such as OpenRouter lists several hundred models).
 */
export const MODEL_PAGE_BOUNDS: PageBounds<null> = {
  fallback: null,
  maximum: MAX_CATALOG_PROVIDER_MODELS,
};

export function pageManagementRows<T, L extends number | null>(
  rows: readonly T[],
  input: { query?: string | null; limit?: number | null; cursor?: string | null },
  label: (row: T) => string,
  bounds: PageBounds<L>
): { entries: T[]; total: number; limit: number | L; next: string | null } {
  const query = input.query?.trim().toLowerCase() ?? '';
  const limit: number | L = input.limit ?? bounds.fallback;
  const offset = input.cursor ? Number(input.cursor) : 0;
  if (
    (limit !== null && (!Number.isSafeInteger(limit) || limit < 1 || limit > bounds.maximum)) ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    (input.cursor && String(offset) !== input.cursor)
  )
    throw new Error('Invalid management page');
  const matched = rows.filter((entry) => label(entry).toLowerCase().includes(query));
  const end = limit === null ? matched.length : offset + limit;
  return {
    entries: matched.slice(offset, end),
    total: matched.length,
    limit,
    next: end < matched.length ? String(end) : null,
  };
}
