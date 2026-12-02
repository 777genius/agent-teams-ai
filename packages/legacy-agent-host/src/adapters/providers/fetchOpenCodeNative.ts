/** The caller's own abort signal; a Request derived from the call follows it only weakly. */
export function openCodeCallerSignal(
  input: RequestInfo | URL,
  init?: RequestInit
): AbortSignal | undefined {
  return init?.signal ?? (input instanceof Request ? input.signal : undefined);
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
  signal: AbortSignal | undefined
): Promise<Response> {
  const body = request.body === null ? undefined : await request.arrayBuffer();
  return fetchImpl(request.url, {
    method: request.method,
    headers,
    redirect: 'error',
    ...(body === undefined ? {} : { body }),
    ...(signal ? { signal } : {}),
  });
}
