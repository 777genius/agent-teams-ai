import { createHash } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import https from 'node:https';
import { isIP } from 'node:net';

import { isPublicInternetAddress } from '@main/utils/publicNetworkAddress';

const MAX_BYTES = 1024 * 1024;
const DEADLINE_MS = 10_000;

export interface MetadataResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: unknown;
  readonly digest: string | null;
}

export interface MetadataRequest {
  readonly url: URL;
  readonly accept: string;
  readonly signal: AbortSignal;
  /** Only an anonymous GHCR pull token issued for this registry read. */
  readonly registryToken?: string;
}

export type MetadataRead = (request: MetadataRequest) => Promise<MetadataResponse>;

interface Address {
  readonly address: string;
  readonly family: number;
}
interface MetadataNetwork {
  resolve(host: string): Promise<readonly Address[]>;
  get(request: MetadataRequest, addresses: readonly Address[]): Promise<MetadataResponse>;
}

function approvedUrl(url: URL): boolean {
  return (
    url.protocol === 'https:' &&
    !url.username &&
    !url.password &&
    !url.hash &&
    !url.port &&
    url.href.length <= 2048 &&
    url.hostname.includes('.') &&
    !url.hostname.endsWith('.') &&
    !url.hostname.endsWith('.local') &&
    !isIP(url.hostname) &&
    !url.hostname.endsWith('.localhost')
  );
}

function requestHeaders(input: MetadataRequest): Record<string, string> {
  if (!input.accept || input.accept.length > 512 || /[\r\n]/.test(input.accept))
    throw new Error('Invalid metadata media type');
  const headers: Record<string, string> = {
    Accept: input.accept,
    'Accept-Encoding': 'identity',
  };
  if (input.registryToken !== undefined) {
    if (
      input.url.hostname !== 'ghcr.io' ||
      !input.url.pathname.startsWith('/v2/') ||
      !/^[A-Za-z0-9._~+/=-]{1,8192}$/.test(input.registryToken)
    )
      throw new Error('Invalid registry token scope');
    headers.Authorization = 'Bearer ' + input.registryToken;
  }
  return headers;
}

function abortable<T>(pending: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => reject(new Error('Metadata read cancelled'));
    signal.addEventListener('abort', abort, { once: true });
    pending.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
    if (signal.aborted) abort();
  });
}

function responseHeaders(response: import('node:http').IncomingMessage): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const name of ['www-authenticate', 'docker-content-digest', 'content-type', 'link']) {
    const value = response.headers[name];
    if (typeof value === 'string' && value.length <= 8192) headers[name] = value;
  }
  return headers;
}

function readResponse(response: import('node:http').IncomingMessage): Promise<MetadataResponse> {
  const status = response.statusCode ?? 0;
  const headers = responseHeaders(response);
  if (status !== 200) {
    response.destroy();
    return Promise.resolve({ status, headers, body: null, digest: null });
  }
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    const encoding = response.headers['content-encoding'];
    const lengthHeader = response.headers['content-length'];
    const declared = lengthHeader === undefined ? null : Number(lengthHeader);
    if (
      (encoding && encoding !== 'identity') ||
      (declared !== null &&
        (!Number.isSafeInteger(declared) || declared < 0 || declared > MAX_BYTES))
    ) {
      response.destroy();
      reject(new Error('Metadata response exceeds limits'));
      return;
    }
    response.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BYTES) {
        reject(new Error('Metadata response exceeds limits'));
        response.destroy();
      } else chunks.push(chunk);
    });
    response.once('error', reject);
    response.once('aborted', () => reject(new Error('Metadata response aborted')));
    response.once('end', () => {
      try {
        if (size > MAX_BYTES || (declared !== null && size !== declared))
          throw new Error('Incomplete metadata response');
        const bytes = Buffer.concat(chunks);
        const body: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
        resolve({
          status,
          headers,
          body,
          digest: 'sha256:' + createHash('sha256').update(bytes).digest('hex'),
        });
      } catch {
        reject(new Error('Invalid metadata JSON'));
      }
    });
  });
}

const pinnedNetwork: MetadataNetwork = {
  resolve: (host) => lookup(host, { all: true }),
  get: (input, addresses) =>
    new Promise((resolve, reject) => {
      const req = https.request(
        input.url,
        {
          method: 'GET',
          agent: false,
          signal: input.signal,
          timeout: DEADLINE_MS,
          headers: requestHeaders(input),
          lookup: (hostname, options, callback) => {
            if (hostname !== input.url.hostname) {
              callback(new Error('Untrusted DNS lookup host'), options.all ? [] : '');
              return;
            }
            if (options.all) {
              callback(null, [...addresses]);
              return;
            }
            const address = addresses.find(
              (item) => !options.family || options.family === item.family
            );
            if (!address) {
              callback(new Error('No approved address family'), '');
              return;
            }
            callback(null, address.address, address.family);
          },
        },
        (response) => {
          void readResponse(response).then(resolve, reject);
        }
      );
      req.once('error', reject);
      req.once('timeout', () => req.destroy(new Error('Metadata timeout')));
      req.end();
    }),
};

/** Trusted native metadata only. DNS answers are vetted once and pinned into the TLS connection.
 * No redirects, ambient credentials, proxy dispatchers, or unbounded response bodies.
 */
export function createPinnedMetadataReader(network: MetadataNetwork = pinnedNetwork): MetadataRead {
  return async (input) => {
    if (!approvedUrl(input.url)) throw new Error('Unsafe metadata endpoint');
    requestHeaders(input);
    const signal = AbortSignal.any([input.signal, AbortSignal.timeout(DEADLINE_MS)]);
    signal.throwIfAborted();
    const addresses = await abortable(network.resolve(input.url.hostname), signal);
    signal.throwIfAborted();
    if (
      !addresses.length ||
      addresses.length > 16 ||
      addresses.some(
        (item) => item.family !== isIP(item.address) || !isPublicInternetAddress(item.address)
      )
    )
      throw new Error('Unsafe metadata destination');
    const result = await abortable(network.get({ ...input, signal }, addresses), signal);
    signal.throwIfAborted();
    if (result.status >= 300 && result.status < 400) throw new Error('Metadata redirect rejected');
    return result;
  };
}
