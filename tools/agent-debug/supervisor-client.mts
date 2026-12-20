import type { ChildProcess } from 'node:child_process';

/** Ask the live group leader to stop its own group; never signal a retained PID. */
export async function stopOwnedSupervisor(
  child: ChildProcess,
  signal: 'SIGHUP' | 'SIGINT' | 'SIGTERM',
  timeoutMs = 25000
): Promise<void> {
  const exitError = (): Error | undefined => {
    if (child.signalCode)
      return new Error(`Owned desktop supervisor terminated by ${child.signalCode}`);
    if (child.exitCode !== null && ![0, 129, 130, 143].includes(child.exitCode))
      return new Error(`Owned desktop supervisor exited with ${child.exitCode}`);
    return undefined;
  };
  if (child.exitCode !== null || child.signalCode !== null) {
    const error = exitError();
    if (error) throw error;
    return;
  }
  await new Promise<void>((resolve, reject) => {
    let finished = false;
    const finish = (error?: Error): void => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      child.off('exit', onExit);
      if (error) reject(error);
      else resolve();
    };
    const onExit = (): void => finish(exitError());
    const timer = setTimeout(
      () => finish(new Error('Owned desktop supervisor did not exit')),
      timeoutMs
    );
    child.once('exit', onExit);
    if (child.exitCode !== null || child.signalCode !== null) return finish(exitError());
    if (!child.connected || !child.send)
      return finish(new Error('Owned desktop supervisor is disconnected'));
    try {
      child.send({ action: 'stop', signal }, (error) => {
        if (error && child.exitCode === null && child.signalCode === null) finish(error);
      });
    } catch (error) {
      finish(error instanceof Error ? error : new Error(String(error)));
    }
  });
}

/** In the isolated direct-launch smoke, signal only the supervisor's own child. */
export async function signalOwnedSupervisorChild(
  child: ChildProcess,
  signal: 'SIGHUP' | 'SIGTERM'
): Promise<void> {
  if (!child.connected || !child.send) throw new Error('Owned desktop supervisor is disconnected');
  const send = child.send.bind(child);
  await new Promise<void>((resolve, reject) => {
    send({ action: 'signal-child', signal }, (error) => (error ? reject(error) : resolve()));
  });
}
