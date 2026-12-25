import assert from 'node:assert/strict';
import { test } from 'node:test';
import { selectedLiveLead } from '../dist/composition/executeLiveRosterMembership.js';
import { runtimeDigest } from '../dist/runtime/identity.js';
import { TeamOwnerError } from '../dist/team/contracts.js';

// A running OpenCode-led team is edited only after a stop. The default answer must stay an uncertain hold for
// callers that did not ask otherwise, and the roster edit path must be able to turn it into a plain refusal.
function openCodeLedTeam() {
  const owner = {};
  const team: any = {
    owner,
    launchId: 'TEST-launch',
    definition: {
      binding: { teamId: 'TEST-team' },
      scope: { runId: 'TEST-run' },
      members: [{ memberId: 'TEST-lead', role: 'lead' }],
    },
  };
  const retained = {
    team,
    entries: [{ team: { owner }, binding: { runId: 'TEST-launch', memberId: 'TEST-lead' }, profile: { provider: 'opencode' } }],
  };
  const options: any = {
    capturedTeams: new Map([['TEST-team', team]]),
    retainedLaunches: new Map([[runtimeDigest({ teamId: 'TEST-team', launchId: 'TEST-launch' }), retained]]),
    runtime: { readCapturedSession: () => ({ attached: true, record: { phase: 'allocated', custody: 'owned', sealed: false } }) },
  };
  return { options, team };
}

test('an OpenCode lead is reported to the caller instead of being selected', () => {
  const { options, team } = openCodeLedTeam();
  let asked = 0;
  assert.equal(selectedLiveLead(options, team, () => { asked++; return undefined; }), undefined);
  assert.equal(asked, 1);
});

test('without a caller choice an OpenCode lead stays an uncertain hold', () => {
  const { options, team } = openCodeLedTeam();
  assert.throws(() => selectedLiveLead(options, team), (error: unknown) => error instanceof TeamOwnerError && error.code === 'hold');
});
