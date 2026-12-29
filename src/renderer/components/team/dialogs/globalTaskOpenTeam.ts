const SAFE_CODE = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** Refusal code of a failed project-context read; free text and user data never leave the error. */
export function openTeamFailureCode(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? (error as { code: unknown }).code
      : undefined;
  return typeof code === 'string' && SAFE_CODE.test(code) ? code : 'unknown';
}

export type OpenTeamRead<T> =
  | { kind: 'stale' }
  | { kind: 'failed'; code: string }
  | { kind: 'destination'; destination: T };

/**
 * One project-context read for "Open team". A result for a task that is no longer the open one is
 * ignored; a refusal or an empty answer is reported with a short code instead of being dropped.
 */
export async function readOpenTeamDestination<T extends object>(
  read: () => Promise<T | null | undefined>,
  isCurrent: () => boolean
): Promise<OpenTeamRead<T>> {
  let destination: T | null | undefined;
  let failure: { error: unknown } | undefined;
  try {
    destination = await read();
  } catch (error) {
    failure = { error };
  }
  if (!isCurrent()) return { kind: 'stale' };
  if (failure) return { kind: 'failed', code: openTeamFailureCode(failure.error) };
  return destination ? { kind: 'destination', destination } : { kind: 'failed', code: 'empty' };
}
