/**
 * The caller's own abort signal. A Request input must carry it in `init`: the Request's own
 * signal follows its source only weakly, so passing it on could lose a timeout or close abort.
 */
export function openCodeCallerSignal(
  input: RequestInfo | URL,
  init?: RequestInit
): AbortSignal | undefined {
  if (init?.signal) return init.signal;
  if (input instanceof Request)
    throw new TypeError('A native OpenCode Request call requires an explicit caller signal');
  return undefined;
}

/**
 * Sends a captured native OpenCode request by URL with an explicit signal, never as a Request.
 * Undici makes a Request argument follow its source signal through a weak reference, so once
 * that Request is collected a timeout or close abort no longer cancels the in-flight native
 * call (nodejs/undici#4984, nodejs/node#55428).
 */
export async function fetchOpenCodeNative(
  fetchImpl: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
  request: Request,
  headers: Headers,
  signal: AbortSignal | undefined,
  /** The actual server URL when the request names a logical endpoint; defaults to the request URL. */
  url: string = request.url
): Promise<Response> {
  const body = request.body === null ? undefined : await request.arrayBuffer();
  return fetchImpl(url, {
    method: request.method,
    headers,
    redirect: 'error',
    ...(body === undefined ? {} : { body }),
    ...(signal ? { signal } : {}),
  });
}

/** The pinned OpenCode client's own per-request timeout, never a caller abort or transport error. */
export function isOpenCodeRequestTimeout(error: unknown): boolean {
  return (
    error instanceof Error && /^OpenCode request timed out after \d+ms for \//u.test(error.message)
  );
}
