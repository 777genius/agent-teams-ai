import assert from 'node:assert/strict';
import { test } from 'node:test';

import { reportGoalProposalHold } from '../dist/diagnostics/goalProposalDiagnostic.js';
import { TeamOwnerError } from '../dist/team/contracts.js';
import { GOAL_PROPOSAL_HOLD_REASONS, GoalProposalHold } from '../dist/team/goalProposalHold.js';

test('a held goal proposal reports one closed line and stays an ordinary Team hold', () => {
  const lines: string[] = [];
  reportGoalProposalHold('evidence-unavailable', line => lines.push(line));
  reportGoalProposalHold(undefined, line => lines.push(line));
  assert.deepEqual(lines, [
    'legacy-agent-host: goal-proposal {"outcome":"hold","reason":"evidence-unavailable"}\n',
    'legacy-agent-host: goal-proposal {"outcome":"hold"}\n',
  ]);
  assert.doesNotThrow(() => reportGoalProposalHold('tasks-incomplete', () => { throw new Error('TEST sink failure'); }));

  for (const reason of GOAL_PROPOSAL_HOLD_REASONS) {
    assert.match(reason, /^[a-z]+(?:-[a-z]+)*$/u, 'reasons are closed codes, never free text');
    const held = new GoalProposalHold(reason);
    assert.ok(held instanceof TeamOwnerError);
    assert.equal(held.code, 'hold');
    assert.equal(held.message, new TeamOwnerError('hold').message, 'the reason never replaces the existing Team error message');
  }
  assert.ok(Object.isFrozen(GOAL_PROPOSAL_HOLD_REASONS));
});
