// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

import { createCapturedHostExitObserver } from '../../../src/features/agent-backend/main/infrastructure/observeCapturedHostExit';

function observer() {
  const logger = { diagnostic: vi.fn() };
  return { logger, exit: createCapturedHostExitObserver(logger) };
}

describe('captured Host exit observer', () => {
  it('logs an unexpected Host exit with its close reason and a redacted, bounded stderr tail', () => {
    const { logger, exit } = observer();
    const teamId = '2f1c7a52-1d0b-4a5e-9a51-6f9b7c3d2e10';
    for (let index = 0; index < 20; index++)
      exit.stderr(Buffer.from(`legacy-agent-host: policy diagnostic ${index}\n`));
    exit.stderr(
      Buffer.from(`provider said --api-key sk-TESTsecretvalue0123456789 for ${teamId}\n`)
    );
    exit.stderr(Buffer.from('at read (/Users/TESTperson/work/app/main.js:1:2)\n'));
    exit.stderr(Buffer.from('open C:\\Users\\TESTperson\\AppData\\x.json failed\n'));
    exit.stderr(
      Buffer.from('legacy-agent-host: host-closed {"reason":"write_timeout","cleanup":"comp')
    );
    exit.stderr(
      Buffer.from(
        'leted","uptimeMs":1200,"transport":{"reason":"write_timeout","cause":"reader-stalled","stalledMs":5000}}\n'
      )
    );
    exit.failed('transport-closed');
    exit.shutdownRequested();
    exit.closed(1, null, 4242);
    exit.closed(1, null, 4242);

    expect(logger.diagnostic).toHaveBeenCalledTimes(1);
    const [message, fields] = logger.diagnostic.mock.calls[0];
    expect(message).toBe('Captured Host exited unexpectedly');
    expect(fields).toMatchObject({
      pid: 4242,
      code: 1,
      signal: null,
      desktopFailure: 'transport-closed',
      hostClose: {
        reason: 'write_timeout',
        cleanup: 'completed',
        uptimeMs: 1200,
        transport: { reason: 'write_timeout', cause: 'reader-stalled', stalledMs: 5000 },
      },
    });
    expect(fields.stderrTail).toHaveLength(8);
    const serialized = JSON.stringify(fields);
    expect(serialized).not.toContain('sk-TESTsecret');
    expect(serialized).not.toContain(teamId);
    expect(serialized).not.toContain('TESTperson');
  });

  it('records a Desktop-escalated kill after a requested shutdown as expected', () => {
    const { logger, exit } = observer();
    exit.shutdownRequested();
    exit.failed('transport-closed');
    exit.closed(null, 'SIGKILL', 7);
    expect(logger.diagnostic).toHaveBeenCalledWith(
      'Captured Host exited',
      expect.objectContaining({ code: null, signal: 'SIGKILL' })
    );
  });

  it('records a requested clean shutdown as expected even after its stream closure', () => {
    const { logger, exit } = observer();
    exit.shutdownRequested();
    exit.stderr(
      Buffer.from('legacy-agent-host: host-closed {"reason":"input_eof","cleanup":"completed"}\n')
    );
    exit.failed('transport-closed');
    exit.closed(0, null, 7);
    expect(logger.diagnostic).toHaveBeenCalledWith(
      'Captured Host exited',
      expect.objectContaining({ code: 0, hostClose: { reason: 'input_eof', cleanup: 'completed' } })
    );
  });
});
