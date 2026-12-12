import { createServer } from 'node:net';

/**
 * One loopback port the OS reports free right now. The caller binds it immediately after;
 * a concurrent bind in between is possible but makes that launch fail, never share a server.
 */
export function reserveLoopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.once('error', reject);
    server.listen({ host: '127.0.0.1', port: 0, exclusive: true }, () => {
      const address = server.address();
      const port = address && typeof address === 'object' ? address.port : 0;
      server.close((error) => {
        if (error) reject(error);
        else if (Number.isSafeInteger(port) && port > 0 && port <= 65535) resolve(port);
        else reject(new Error('Loopback port unavailable'));
      });
    });
  });
}
