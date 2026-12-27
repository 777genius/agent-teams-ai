// @vitest-environment node
import { afterAll, expect, it } from 'vitest';

import { addLogSink } from '../../shared/utils/logger';

import { reportCreateCheckRefusal } from './reportCreateCheckRefusal';

import type { LogSinkEntry } from '../../shared/utils/logger';

// These tests exercise refusal observations only. No prepared source, native
// effect or caller result can be manufactured by the diagnostic reporter.
const rows: LogSinkEntry[] = [];
const removeSink = addLogSink((entry) => rows.push(entry));
afterAll(removeSink);

it('preserves coarse refusal rows and distinguishes a forbidden registry without private frames', () => {
  const error = Object.assign(new Error('TEST-private-error'), { code: 'forbidden' });
  error.stack =
    'TEST-private-error\n    at DesktopBackendFeature.registry$2 (C:/TEST-private-root/token:1:2)';
  reportCreateCheckRefusal('prepare', error);
  expect(rows.at(-2)?.args).toEqual(['Create check', { stage: 'prepare', reason: 'unavailable' }]);
  expect(rows.at(-1)?.args).toEqual([
    'Create check detail',
    {
      stage: 'prepare',
      reason: 'forbidden',
      site: 'registry',
      elapsedMs: null,
      frames: expect.any(Array),
    },
  ]);
  expect(JSON.stringify(rows)).not.toContain('TEST-private');
});

it('classifies the original native Error stack without a caller-provided formatter', () => {
  function registry() {
    return Object.assign(new Error('TEST-private-native-error'), { code: 'forbidden' });
  }
  reportCreateCheckRefusal('prepare', registry());
  expect(rows.at(-1)?.args).toEqual([
    'Create check detail',
    {
      stage: 'prepare',
      reason: 'forbidden',
      site: 'registry',
      elapsedMs: null,
      frames: expect.any(Array),
    },
  ]);
});

it('projects only closed sender and source-refresh sites', () => {
  for (const [frame, site] of [
    ['assertBackendRequestGuard', 'sender-current'],
    // A source refresh refused inside its Host client names the inner site.
    [
      'CapturedHostClient.start (TEST-private-path:1:1)\n    at DesktopBackendFeature.refreshLaunchConfiguration',
      'host-client',
    ],
  ] as const) {
    const error = Object.assign(new Error('TEST-private'), { code: 'hold' });
    error.stack = 'TEST-private\n    at ' + frame + ' (TEST-private-path:1:2)';
    reportCreateCheckRefusal('prepare', error);
    expect(rows.at(-1)?.args).toEqual([
      'Create check detail',
      { stage: 'prepare', reason: 'hold', site, elapsedMs: null, frames: expect.any(Array) },
    ]);
  }
});

it('retains preparation elapsed time only as a bounded whole millisecond count', () => {
  const error = Object.assign(new Error('TEST-private'), { code: 'shutting-down' });
  error.stack = 'TEST-private\n    at DesktopBackendFeature.refreshLaunchConfiguration (x:1:2)';
  reportCreateCheckRefusal('prepare', error, 123_456.6);
  expect(rows.at(-1)?.args).toEqual([
    'Create check detail',
    {
      stage: 'prepare',
      reason: 'shutting-down',
      site: 'source-refresh',
      elapsedMs: 123_457,
      frames: expect.any(Array),
    },
  ]);
  reportCreateCheckRefusal('prepare', error, 86_400_001);
  expect(rows.at(-1)?.args[1]).toMatchObject({ elapsedMs: null });
});

it('keeps Create action details on their own bound with closed Host client codes', () => {
  for (const [stage, code, frame, site] of [
    ['create', 'invalid-binding', 'createLaunchedHostTeam', 'create-request'],
    ['create', 'TEST-private-code', 'captureCreationScope$1', 'creation-scope'],
    ['submit', 'request-timeout', 'CapturedHostClient.request', 'host-client'],
  ] as const) {
    const error = Object.assign(new Error('TEST-private'), { code });
    error.stack = 'TEST-private\n    at ' + frame + ' (TEST-private-path:1:2)';
    reportCreateCheckRefusal(stage, error);
    expect(rows.at(-1)?.args).toEqual([
      'Create check detail',
      {
        stage,
        reason: code === 'TEST-private-code' ? 'unavailable' : code,
        site,
        elapsedMs: null,
        frames: expect.any(Array),
      },
    ]);
  }
  expect(JSON.stringify(rows)).not.toContain('TEST-private');
});

it('does not invoke a code getter or retain a failed stack formatter', () => {
  let getters = 0;
  let stackGetters = 0;
  const error = new Error('TEST-private');
  Object.defineProperty(error, 'code', {
    get() {
      getters++;
      throw new Error('TEST-private');
    },
  });
  Object.defineProperty(error, 'stack', {
    get() {
      stackGetters++;
      throw new Error('TEST-private');
    },
  });
  expect(() => reportCreateCheckRefusal('draft', error)).not.toThrow();
  expect(getters).toBe(0);
  expect(stackGetters).toBe(0);
  expect(rows.at(-1)?.args).toEqual([
    'Create check detail',
    {
      stage: 'draft',
      reason: 'unavailable',
      site: 'unknown',
      elapsedMs: null,
      frames: expect.any(Array),
    },
  ]);
});

it('contains sink failures and bounds details without changing ordinary refusal rows', () => {
  const removeBrokenSink = addLogSink(() => {
    throw new Error('TEST-private-sink');
  });
  try {
    for (let i = 0; i < 32; i++)
      expect(() => reportCreateCheckRefusal('capture', new Error('TEST-private'))).not.toThrow();
  } finally {
    removeBrokenSink();
  }
  const details = rows.filter((row) => row.args[0] === 'Create check detail');
  const checkDetails = details.filter(
    (row) => !['create', 'submit'].includes((row.args[1] as { stage: string }).stage)
  );
  expect(checkDetails).toHaveLength(8);
  expect(rows.filter((row) => row.args[0] === 'Create check')).toHaveLength(42);
  expect(JSON.stringify(details)).not.toContain('TEST-private');
});
