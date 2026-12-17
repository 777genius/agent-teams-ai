/// <reference path="./undiciAgentModule.d.ts" />
import type { Agent } from 'undici';
// The Agent module alone: undici's entry point also makes its own default Agent the process-wide
// fetch dispatcher of whichever process loads this file.
import UndiciAgent from 'undici/lib/dispatcher/agent.js';

/**
 * Opens a new socket for every request and closes it after the reply ("connection: close"), so a
 * request never takes a pooled keep-alive socket. It also bypasses a NODE_USE_ENV_PROXY proxy,
 * which is right for the local native server. undici stays on 7, the major of the fetch built
 * into Node 24: that fetch passes handlers an undici 8 Agent rejects (UND_ERR_INVALID_ARG).
 */
const freshConnection: Agent = new UndiciAgent({ pipelining: 0 });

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
