import { timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';

export async function getTokLoopbackCallback(input: {
  state: string;
  issuer: string;
  signal: AbortSignal;
}) {
  let resolve!: (code: string) => void;
  let reject!: (error: Error) => void;
  let settled = false;
  let redirectUri = '';
  let rejectListening: ((error: Error) => void) | undefined;
  const result = new Promise<string>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  // A caller registers the listener before creating/opening the browser request.
  void result.catch(() => undefined);
  const server = createServer((request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
    response.setHeader('Content-Type', 'text/plain; charset=utf-8');
    let url: URL;
    try {
      url = new URL(request.url ?? '/', redirectUri);
    } catch {
      response.writeHead(400).end('Invalid sign-in response.');
      return;
    }
    const state = url.searchParams.get('state') ?? '';
    const equalState =
      Buffer.byteLength(state) === Buffer.byteLength(input.state) &&
      timingSafeEqual(Buffer.from(state), Buffer.from(input.state));
    if (
      settled ||
      request.method !== 'GET' ||
      url.origin + url.pathname !== redirectUri ||
      request.headers.host !== new URL(redirectUri).host ||
      !equalState ||
      url.searchParams.getAll('state').length !== 1 ||
      url.searchParams.getAll('iss').length !== 1 ||
      url.searchParams.get('iss') !== input.issuer ||
      input.signal.aborted
    ) {
      response.writeHead(400).end('This sign-in response is no longer valid.');
      return;
    }
    const code = url.searchParams.get('code');
    if (code !== null && url.searchParams.has('error')) {
      response.writeHead(400).end('Invalid sign-in response.');
      return;
    }
    if (
      code === null &&
      url.searchParams.getAll('error').length === 1 &&
      url.searchParams.get('error')?.trim()
    ) {
      settled = true;
      response.writeHead(200).end('Sign-in was not completed. You can return to Agent Teams.');
      reject(new Error('Agent Teams AI sign-in was declined.'));
      server.close();
      return;
    }
    if (!code || code.length > 2048 || url.searchParams.getAll('code').length !== 1) {
      response.writeHead(400).end('Sign-in was not completed.');
      return;
    }
    settled = true;
    response.writeHead(200).end('You can return to Agent Teams.');
    resolve(code);
    server.close();
  });
  const close = () => {
    const error = new Error('Agent Teams AI sign-in cancelled.');
    if (!settled) {
      settled = true;
      reject(error);
    }
    server.close();
    rejectListening?.(error);
    input.signal.removeEventListener('abort', close);
  };
  input.signal.addEventListener('abort', close, { once: true });
  if (input.signal.aborted) {
    close();
    throw new Error('Agent Teams AI sign-in cancelled.');
  }
  await new Promise<void>((yes, no) => {
    const failed = (error: Error) => {
      rejectListening = undefined;
      input.signal.removeEventListener('abort', close);
      settled = true;
      reject(error);
      no(error);
    };
    const listening = () => {
      rejectListening = undefined;
      server.removeListener('error', failed);
      yes();
    };
    rejectListening = (error) => {
      rejectListening = undefined;
      server.removeListener('error', failed);
      server.removeListener('listening', listening);
      no(error);
    };
    server.once('error', failed);
    server.listen(0, '127.0.0.1', listening);
  });
  const address = server.address();
  if (!address || typeof address === 'string') {
    close();
    throw new Error('Cannot receive Agent Teams AI sign-in.');
  }
  redirectUri = `http://127.0.0.1:${address.port}/gettok/callback`;
  return { redirectUri, result, close };
}
