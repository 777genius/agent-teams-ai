import assert from 'node:assert/strict';
import type { ChildProcess } from 'node:child_process';

import type { FixtureCdp } from './cdp.ts';

/** Ask the owned app to quit normally and require its root process to exit cleanly. */
export async function requestNormalShutdown(
  app: ChildProcess,
  cdp: Pick<FixtureCdp, 'evaluate'>,
  timeoutMs = 60_000
): Promise<void> {
  assert(app.pid && app.exitCode === null && app.signalCode === null, 'Owned app is not running');
  let timer: NodeJS.Timeout | undefined;
  let onClose: ((code: number | null, signal: NodeJS.Signals | null) => void) | undefined;
  let onError: ((error: Error) => void) | undefined;
  const closed = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(
    (resolve, reject) => {
      onClose = (code, signal) => resolve({ code, signal });
      onError = reject;
      app.once('close', onClose);
      app.once('error', onError);
    }
  );
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('Owned app did not quit normally')), timeoutMs);
  });
  try {
    // Do not await the IPC response: the app may close the renderer before
    // sending it. Require the owned process's normal exit as the actual proof.
    const requested = await Promise.race([
      cdp.evaluate(`(()=>{
        const close=window.electronAPI?.windowControls?.close;
        if(typeof close!=='function')return false;
        Promise.resolve(close()).catch(()=>{});
        return true;
      })()`),
      deadline,
    ]);
    assert.equal(requested, true, 'Normal app quit was unavailable');
    const result = await Promise.race([closed, deadline]);
    assert.deepEqual(result, { code: 0, signal: null }, 'Owned app did not exit normally');
  } finally {
    clearTimeout(timer);
    if (onClose) app.removeListener('close', onClose);
    if (onError) app.removeListener('error', onError);
  }
}
