import { Agent } from 'undici';

/**
 * Opens a new socket for every request and closes it after the reply ("connection: close"), so a
 * request never takes a pooled keep-alive socket. undici stays on the major of the fetch built
 * into Node 24 (7): loading undici sets its default Agent as the process-wide fetch dispatcher
 * when none is set yet, and an undici 8 one would change how every other fetch is validated.
 */
const freshConnection = new Agent({ pipelining: 0 });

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
 *
 * Only a GET reuses a pooled keep-alive connection. Every other method gets a socket of its own:
 * a pooled one may already be closed by the native server while this event loop was blocked,
 * and such a request then fails before it reaches the server, with no safe way to send it again.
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
  // `dispatcher` is undici's own fetch option; the DOM RequestInit type does not declare it.
  const init: RequestInit & { dispatcher?: Agent } = {
    method: request.method,
    headers,
    redirect: 'error',
    ...(body === undefined ? {} : { body }),
    ...(signal ? { signal } : {}),
    ...(request.method === 'GET' ? {} : { dispatcher: freshConnection }),
  };
  return fetchImpl(url, init);
}
