// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';

import { BackendRoutingError } from '../../application/backendBinding';

import { observeHostLaunchHold, observeMainLaunchHold } from './observeLaunchHold';

// The launch hold observation is a privacy boundary: Host reasons and Main errors
// reach the durable log only as closed tokens and function names.
const state = vi.hoisted(() => ({ rows: [] as unknown[], fail: false }));
vi.mock('@shared/utils/logger', () => ({
  createLogger: () => ({
    diagnostic: (_message: string, row: unknown) => {
      if (state.fail) throw new Error('TEST observer unavailable');
      state.rows.push(row);
    },
  }),
}));
beforeEach(() => {
  state.rows.length = 0;
  state.fail = false;
});

it('retains only a bounded Host hold reason for launch mutations', () => {
  observeHostLaunchHold('team.launch.start', {
    ok: false,
    code: 'hold',
    outcome: 'unknown',
    reason: 'runtime-release-unproven',
  });
  observeHostLaunchHold('team.launch.capture', {
    ok: false,
    code: 'hold',
    outcome: 'unknown',
    reason: 'TEST private /value',
  });
  observeHostLaunchHold('team.launch.read', { ok: false, code: 'hold', outcome: 'unknown' });
  observeHostLaunchHold('team.launch.start', { ok: false, code: 'conflict', outcome: 'rejected' });
  expect(state.rows).toEqual([
    {
      operation: 'team.launch.start',
      source: 'host',
      reason: 'runtime-release-unproven',
      outcome: 'unknown',
    },
    { operation: 'team.launch.capture', source: 'host', reason: null, outcome: 'unknown' },
  ]);
});

it('projects a Main hold to its class, code and function names without message or paths', () => {
  const error = new BackendRoutingError('hold', 'unknown');
  error.stack = [
    'Error: TEST-private-credential-value',
    '    at BackendOwnerRouter.request (/TEST-private-path/main.cjs:1:2)',
    '    at /TEST-private-path/anonymous.cjs:3:4',
    '    at async selectHostGatewayMembers (/TEST-private-path/gateway.cjs:5:6)',
  ].join('\n');
  observeMainLaunchHold('team.launch.capture', error);
  const plain = new Error('TEST-private-credential-value');
  plain.stack = 'Error: TEST-private-credential-value\n    at file:///TEST-private-path/x.cjs:1:2';
  observeMainLaunchHold('team.launch.start', plain);
  observeMainLaunchHold('runtime.read', error);
  expect(state.rows).toEqual([
    {
      operation: 'team.launch.capture',
      source: 'routing',
      name: 'BackendRoutingError',
      code: 'hold',
      outcome: 'unknown',
      message: null,
      frames: ['BackendOwnerRouter.request', 'selectHostGatewayMembers'],
    },
    {
      operation: 'team.launch.start',
      source: 'main',
      name: 'Error',
      code: null,
      outcome: null,
      message: null,
      frames: [],
    },
  ]);
  expect(JSON.stringify(state.rows)).not.toMatch(/TEST-private/);
});

it('never turns an unavailable observer into a different refusal', () => {
  state.fail = true;
  expect(() =>
    observeHostLaunchHold('team.launch.start', { ok: false, code: 'hold', outcome: 'unknown' })
  ).not.toThrow();
  expect(() =>
    observeMainLaunchHold('team.launch.start', new BackendRoutingError('hold'))
  ).not.toThrow();
});

it('retains only a fixed Host phrase of a plain Main error', () => {
  observeMainLaunchHold('team.launch.capture', new Error('Host saved configuration unavailable'));
  observeMainLaunchHold('team.launch.capture', new Error('Host saved /TEST/path unavailable'));
  expect(state.rows.map((row) => (row as { message: unknown }).message)).toEqual([
    'Host saved configuration unavailable',
    null,
  ]);
});

it('projects a Main hold of a member open the same way as a launch mutation', () => {
  const plain = new Error('TEST-private-credential-value');
  plain.stack =
    'Error: TEST-private-credential-value\n    at prepareCapturedRuntimeTransport (/TEST-private-path/x.cjs:1:2)';
  observeMainLaunchHold('runtime.open', plain);
  observeHostLaunchHold('runtime.open', { ok: false, code: 'hold', outcome: 'unknown' });
  expect(state.rows).toEqual([
    {
      operation: 'runtime.open',
      source: 'main',
      name: 'Error',
      code: null,
      outcome: null,
      message: null,
      frames: ['prepareCapturedRuntimeTransport'],
    },
    { operation: 'runtime.open', source: 'host', reason: null, outcome: 'unknown' },
  ]);
});

it('projects a held roster read or Add, which the Add dialog shows only as unavailable', () => {
  observeMainLaunchHold('team.roster.read', new Error('Host saved configuration unavailable'));
  observeHostLaunchHold('team.roster.replace', {
    ok: false,
    code: 'hold',
    outcome: 'not-dispatched',
  });
  observeHostLaunchHold('team.lifecycle.read', { ok: false, code: 'hold', outcome: 'unknown' });
  expect(state.rows.map((row) => (row as { operation: unknown }).operation)).toEqual([
    'team.roster.read',
    'team.roster.replace',
  ]);
});
