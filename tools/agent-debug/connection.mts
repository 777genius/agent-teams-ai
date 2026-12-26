import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

interface Connection {
  pid: number;
  websocket: string;
}

function connectionDirectory(root: string, home: string): string {
  const key = createHash('sha256').update(root).digest('hex').slice(0, 24);
  return path.join(home, '.agent-teams', 'debug-sessions', key);
}

function portFromWebsocket(websocket: string): string | undefined {
  const match = /^ws:\/\/127\.0\.0\.1:(\d+)\/devtools\/browser\/([\da-f-]{36})$/i.exec(websocket);
  if (!match || Number(match[1]) < 1 || Number(match[1]) > 65535) return undefined;
  return match[1];
}

/** Publish only the endpoint emitted by this launcher. */
export async function publishConnection(
  root: string,
  websocket: string,
  home = os.homedir()
): Promise<() => Promise<void>> {
  if (!portFromWebsocket(websocket)) throw new Error('Invalid local Electron debug endpoint');
  const directory = connectionDirectory(root, home);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const file = path.join(directory, `${process.pid}-${randomUUID()}.json`);
  await writeFile(file, JSON.stringify({ pid: process.pid, websocket }), {
    flag: 'wx',
    mode: 0o600,
  });
  const identity = await lstat(file);
  return async () => {
    const current = await lstat(file).catch(() => undefined);
    if (current && current.ino === identity.ino && current.dev === identity.dev) await unlink(file);
  };
}

/** Discover only a live launcher whose current CDP browser identity still matches. */
export async function discoverConnection(root: string, home = os.homedir()): Promise<string> {
  const directory = connectionDirectory(root, home);
  const names = await readdir(directory).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });
  const candidates = await Promise.all(
    names
      .filter((name) => name.endsWith('.json'))
      .map(async (name) => {
        try {
          const file = path.join(directory, name);
          if (!(await lstat(file)).isFile()) return undefined;
          const data = JSON.parse(await readFile(file, 'utf8')) as Partial<Connection>;
          if (
            !Number.isSafeInteger(data.pid) ||
            !data.pid ||
            data.pid < 1 ||
            typeof data.websocket !== 'string'
          )
            return undefined;
          const port = portFromWebsocket(data.websocket);
          if (!port) return undefined;
          process.kill(data.pid, 0);
          const response = await fetch(`http://127.0.0.1:${port}/json/version`, {
            signal: AbortSignal.timeout(1500),
            redirect: 'error',
          });
          if (!response.ok) return undefined;
          const version = (await response.json()) as { webSocketDebuggerUrl?: unknown };
          return version.webSocketDebuggerUrl === data.websocket ? port : undefined;
        } catch {
          return undefined;
        }
      })
  );
  const live = candidates.filter((port): port is string => Boolean(port));
  if (live.length === 1) return live[0];
  if (live.length > 1)
    throw new Error(
      'Multiple dev:mcp windows are running. Set AGENT_TEAMS_DEBUG_PORT to the intended port.'
    );
  throw new Error(
    'No active dev:mcp window found. Start pnpm dev:mcp first, or set AGENT_TEAMS_DEBUG_PORT explicitly.'
  );
}
