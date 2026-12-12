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

/** Bounded extra attempts for one idempotent read whose pooled socket the server already closed. */
const STALE_SOCKET_RETRIES = 2;
const STALE_SOCKET_CODES: ReadonlySet<unknown> = new Set(['UND_ERR_SOCKET', 'ECONNRESET']);

/**
 * fetch rejected before any response because the native server closed the socket it was sent
 * on (undici: TypeError "fetch failed", cause "other side closed" or a reset). This is the
 * keep-alive race on a reused pooled connection, not a refused or failed native operation.
 */
export function isOpenCodeStaleSocket(error: unknown): boolean {
  const cause: unknown = error instanceof TypeError ? error.cause : undefined;
  return (
    typeof cause === 'object' &&
    cause !== null &&
    'code' in cause &&
    STALE_SOCKET_CODES.has(cause.code)
  );
}

/**
 * Sends a captured native OpenCode request by URL with an explicit signal, never as a Request.
 * Undici makes a Request argument follow its source signal through a weak reference, so once
 * that Request is collected a timeout or close abort no longer cancels the in-flight native
 * call (nodejs/undici#4984, nodejs/node#55428).
 *
 * A read-only GET that lost its reused keep-alive socket before any response is sent again a
 * bounded number of times. Callers seal a native session on one transport failure, so a single
 * stale pooled socket would otherwise end a healthy member. Mutations are never repeated.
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
  const init: RequestInit = {
    method: request.method,
    headers,
    redirect: 'error',
    ...(body === undefined ? {} : { body }),
    ...(signal ? { signal } : {}),
  };
  for (let retries = 0; ; retries++) {
    try {
      return await fetchImpl(url, init);
    } catch (error) {
      if (
        request.method !== 'GET' ||
        retries >= STALE_SOCKET_RETRIES ||
        signal?.aborted ||
        !isOpenCodeStaleSocket(error)
      )
        throw error;
    }
  }
}

/** The pinned OpenCode client's own per-request timeout, never a caller abort or transport error. */
export function isOpenCodeRequestTimeout(error: unknown): boolean {
  return (
    error instanceof Error && /^OpenCode request timed out after \d+ms for \//u.test(error.message)
  );
}
