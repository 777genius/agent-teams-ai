import assert from 'node:assert/strict';

export interface FixtureCdp {
  evaluate(expression: string): Promise<unknown>;
  send(method: string, params?: Record<string, unknown>): Promise<unknown>;
  waitFor(expression: string, label: string, timeoutMs?: number): Promise<void>;
  screenshot(file: string): Promise<void>;
  close(): Promise<void>;
  on(method: string, callback: (params: unknown) => void): void;
}

/** A normal native quit can close the renderer before its IPC reply reaches CDP. */
export async function requestFixtureAppQuit(
  client: Pick<FixtureCdp, 'evaluate'>
): Promise<'acknowledged' | 'target-closed-before-reply'> {
  try {
    await client.evaluate('window.electronAPI.windowControls.close()');
    return 'acknowledged';
  } catch (error) {
    if (
      error instanceof Error &&
      [
        'CDP connection closed',
        'Execution context was destroyed.',
        'Cannot find context with specified id',
      ].includes(error.message)
    ) {
      return 'target-closed-before-reply';
    }
    throw error;
  }
}

/** Validate the public shape of the unchanged shared JavaScript CDP transport. */
export async function connectFixtureCdp(url: string): Promise<FixtureCdp> {
  const moduleUrl = new URL('../comment-notification/cdp.mjs', import.meta.url);
  const legacy: unknown = await import(moduleUrl.href);
  assert(typeof legacy === 'object' && legacy !== null && 'CdpClient' in legacy);
  const factory = legacy.CdpClient;
  assert(typeof factory === 'function' && 'connect' in factory);
  assert(typeof factory.connect === 'function');
  const client: unknown = await factory.connect(url);
  assert(isFixtureCdp(client), 'Shared CDP transport no longer matches its public interface.');
  return client;
}

function isFixtureCdp(value: unknown): value is FixtureCdp {
  return (
    typeof value === 'object' &&
    value !== null &&
    ['evaluate', 'send', 'waitFor', 'screenshot', 'close', 'on'].every(
      (method) => method in value && typeof Reflect.get(value, method) === 'function'
    )
  );
}
