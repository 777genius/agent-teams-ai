import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import test from 'node:test';

import { requestNormalShutdown } from './normal-shutdown.ts';

test('normal shutdown waits for the owned process to exit without a signal', async (t) => {
  const app = spawn(process.execPath, ['-e', "process.on('message', () => process.exit(0))"], {
    stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
  });
  t.after(() => {
    if (app.exitCode === null && app.signalCode === null) app.kill();
  });
  let requested = false;
  await requestNormalShutdown(
    app,
    {
      async evaluate(expression) {
        assert(expression.includes('windowControls?.close'));
        requested = true;
        app.send?.('quit');
        return true;
      },
    },
    5000
  );
  assert.equal(requested, true);
  assert.equal(app.exitCode, 0);
  assert.equal(app.signalCode, null);
});

test('normal shutdown rejects a signal exit instead of treating it as a clean quit', async (t) => {
  const app = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
    stdio: 'ignore',
  });
  t.after(() => {
    if (app.exitCode === null && app.signalCode === null) app.kill();
  });
  await assert.rejects(
    requestNormalShutdown(
      app,
      {
        async evaluate() {
          app.kill('SIGTERM');
          return true;
        },
      },
      5000
    ),
    /did not exit normally/
  );
});
