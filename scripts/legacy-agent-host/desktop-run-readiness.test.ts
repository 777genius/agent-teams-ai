import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

import { desktopExactRunReadyExpression } from './desktop-run-readiness.ts';

const runId = (launchId: string) => 'host-run:' + encodeURIComponent(JSON.stringify(['TEST-team', launchId]));
const evaluate = (launchId: string, bodyText: string, runs: Record<string, unknown>) =>
  runInNewContext(desktopExactRunReadyExpression(launchId), {
    document: { body: { innerText: bodyText } },
    window: { __agentTeamsDevStore: { getState: () => ({ provisioningRuns: runs }) } },
  });

test('exact-run readiness accepts the banner or only the ready progress of the same launch', () => {
  assert.equal(evaluate('L1', 'Team is ready.', {}), true);
  assert.equal(evaluate('L1', 'Running', { a: { state: 'ready', message: 'Team is ready.', runId: runId('L1') } }), true);
  assert.equal(evaluate('L1', 'Running', { a: { state: 'ready', message: 'Team is ready.', runId: runId('L2') } }), false);
  assert.equal(evaluate('L1', 'Running', { a: { state: 'launching', message: 'Team is ready.', runId: runId('L1') } }), false);
  assert.equal(evaluate('L1', 'Running', { a: { state: 'ready', message: 'Team is ready.', runId: 'L1' } }), false);
  assert.equal(evaluate('L1', 'Running', { a: { state: 'ready', message: 'Team is ready.', runId: 'host-run:%' } }), false);
});
