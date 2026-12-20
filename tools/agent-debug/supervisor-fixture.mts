// Disposable child tree used to verify unexpected wrapper death.
import { spawn } from 'node:child_process';

const child = spawn(process.execPath, ['-e', 'setTimeout(() => process.exit(0), 15000)'], {
  stdio: 'ignore',
});
if (!child.pid) throw new Error('Fixture child did not start');
console.log(`fixture-child:${child.pid}`);
setTimeout(() => process.kill(process.pid, 'SIGKILL'), 100);
