import { spawnSync, type ChildProcess } from 'node:child_process';
import { hasOtherLiveGroupMembers } from './group-members.mts';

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
    let escalated = false;
    const finish = (error?: Error): void => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      child.off('exit', onExit);
      child.off('message', onMessage);
      if (error) reject(error);
      else resolve();
    };
    const onMessage = (message: unknown): void => {
      if (
        typeof message === 'object' &&
        message !== null &&
        'action' in message &&
        message.action === 'escalating-shutdown'
      )
        escalated = true;
    };
    const onExit = (): void => {
      if (child.signalCode !== 'SIGKILL' || !escalated || !child.pid) return finish(exitError());
      const group = child.pid;
      const verify = async (): Promise<void> => {
        const deadline = Date.now() + 5000;
        while (Date.now() < deadline) {
          const ps = spawnSync('ps', ['-axo', 'pid=,pgid=,stat='], {
            encoding: 'utf8',
            timeout: 2000,
          });
          if (ps.status !== 0) return finish(new Error('Could not verify forced desktop shutdown'));
          if (!hasOtherLiveGroupMembers(ps.stdout, group, new Set())) {
            console.warn('Owned desktop required forced shutdown; its process group is stopped.');
            return finish();
          }
          await new Promise((done) => setTimeout(done, 100));
        }
        finish(new Error('Owned desktop process group survived forced shutdown'));
      };
      void verify();
    };
    const timer = setTimeout(
      () => finish(new Error('Owned desktop supervisor did not exit')),
      timeoutMs
    );
    child.once('exit', onExit);
    child.on('message', onMessage);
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
