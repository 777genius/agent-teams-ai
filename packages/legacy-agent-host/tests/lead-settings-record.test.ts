import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertCapturedRosterCurrent } from '../dist/composition/teamRoster.js';
import { eventually, goalHost, success } from './fixtures/autonomous-goal-host.ts';
import { leadOwners, recordLeadRuntime } from './fixtures/lead-owners.ts';

interface Launch { launchId: string; rosterRevision: string }

test('a launch whose lead changed model stays the current launch of a new Host', async t => {
  const owners = leadOwners(t), f = await goalHost(t, { timeoutMs: 30000, savedSettings: true });
  const saved = success<{ revision: string; members: { name: string; role: string; settings: object }[] }>(
    await f.rpc('team.roster.read', {}));
  success(await f.rpc('team.roster.replace', { expectedRevision: saved.revision, members: saved.members
    .filter(row => row.role !== 'lead').map(row => ({ name: row.name, ...row.settings })) }, 'TEST-lead-record-roster'));
  success(await f.rpc('team.launch.capture', { rosterCommandId: 'TEST-lead-record-roster' },
    'TEST-lead-record-capture', undefined, 30000));
  const launch = success<Launch>(await f.rpc('team.launch.read', {}));
  success(await f.rpc('team.launch.start', { launchId: launch.launchId, rosterRevision: launch.rosterRevision },
    'TEST-lead-record-start'));
  await eventually(() => f.opens() === 2 && f.session().ready && f.session('worker').ready, 'the team is ready', 30000);
  success(await f.rpc('runtime.read', { memberId: 'lead-id' }));
  recordLeadRuntime(owners.lead().team, owners.lead().binding, 'TEST-lead-record', { model: 'TEST-next-model', effort: 'high' });
  const current = async (when: string) => {
    assert.equal(success<Launch | null>(await f.rpc('team.launch.read', {}))?.launchId, launch.launchId, when);
    success(await f.rpc('runtime.read', { memberId: 'lead-id' }));
    for (const { team } of owners.entries()) assert.doesNotThrow(() => assertCapturedRosterCurrent(team), when);
  };
  await current('the running Host');
  await f.restart();
  await current('a new Host');
  assert.equal(success<{ savedSettings: { model: string } }>(await f.rpc('team.roster.read', {})).savedSettings.model,
    'TEST-next-model');
});
