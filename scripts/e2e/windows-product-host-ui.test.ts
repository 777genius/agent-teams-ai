import assert from 'node:assert/strict';
import test from 'node:test';

import { createDesktopUiControls } from '../legacy-agent-host/desktop-ui-controls.ts';
import { readWindowsHostMemberGeneration, readWindowsHostRestartGeneration,
  readWindowsHostTeam } from './windows-product-host-ui.ts';

test('native Windows focus observation never enables Chromium focus emulation', async () => {
  const calls: string[] = [];
  const cdp = { send: async (method: string) => { calls.push(method); },
    evaluate: async (expression: string) => expression === 'document.visibilityState' ? 'visible' : true };
  await createDesktopUiControls(cdp, {
    assertOwnedRenderer() {}, step() {}, nativeFocus: true,
  }).observeInput();
  assert.deepEqual(calls, []);
  await createDesktopUiControls(cdp, { assertOwnedRenderer() {}, step() {} }).observeInput();
  assert.deepEqual(calls, ['Emulation.setFocusEmulationEnabled'], 'Existing TEST callers retain their prior mode');
});

const team = { key: 'host-team:owned', name: 'test-opencode-owned' };
const snapshot = () => ({ data: { config: { name: team.name } },
  runtime: { teamName: team.key }, alive: true, aliveTeams: [team.key] });

test('Host generation is an opaque string while a numeric generation is refused', () => {
  assert.equal(readWindowsHostMemberGeneration({ alive: true, runtimeGeneration: 'generation:owned-v1' }),
    'generation:owned-v1');
  for (const runtimeGeneration of [1, '', 'bad\0generation', 'x'.repeat(257), undefined])
    assert.throws(() => readWindowsHostMemberGeneration({ alive: true, runtimeGeneration }));
  assert.throws(() => readWindowsHostMemberGeneration({ alive: false, runtimeGeneration: 'original' }));
});

test('canonical Host reads cannot accept a legacy destination', async () => {
  let called = false;
  await assert.rejects(readWindowsHostTeam({ evaluate: async () => { called = true; return snapshot(); } },
    { ...team, key: team.name }), /Invalid Host team/);
  assert.equal(called, false);
});

test('canonical read refuses a different Team label or runtime handle', async () => {
  const label = snapshot(); label.data.config.name = 'another-team';
  const runtime = snapshot(); runtime.runtime.teamName = 'host-team:foreign';
  for (const value of [label, runtime])
    await assert.rejects(readWindowsHostTeam({ evaluate: async () => value }, team));
});

test('ordinary Team observation uses only public read operations', async () => {
  let expression = '';
  const observed = await readWindowsHostTeam({ evaluate: async source => {
    expression = source; return snapshot();
  } }, team);
  assert.equal(observed.alive, true);
  assert(expression.includes("import('/api/index.ts')"));
  assert(!/\.(?:createTeam|addMember|sendMessage|stop)\(/.test(expression));
});

const runtime = (generation: string) => ({ teamName: team.key, runId: 'original-run', members: {
  worker: { alive: true, runtimeGeneration: generation, providerId: 'anthropic',
    runtimeModel: 'claude-sonnet-4-6', cwd: 'C:\\TEST\\original-project' },
} });

test('Restart qualifies a new native generation only for the same run, provider, model and project', () => {
  assert.equal(readWindowsHostRestartGeneration(runtime('generation:1'), runtime('generation:2'), 'worker'),
    'generation:2');
});

test('Restart cannot accept an unchanged generation, retired member or redirected Team/run', () => {
  for (const change of [
    (value: ReturnType<typeof runtime>) => { value.members.worker.runtimeGeneration = 'generation:1'; },
    (value: ReturnType<typeof runtime>) => { value.members.worker.alive = false; },
    (value: ReturnType<typeof runtime>) => { value.teamName = 'host-team:foreign'; },
    (value: ReturnType<typeof runtime>) => { value.runId = 'another-run'; },
    (value: ReturnType<typeof runtime>) => { value.members.worker.providerId = 'opencode'; },
    (value: ReturnType<typeof runtime>) => { value.members.worker.runtimeModel = 'another-model'; },
    (value: ReturnType<typeof runtime>) => { value.members.worker.cwd = 'C:\\TEST\\foreign-project'; },
  ]) {
    const after = runtime('generation:2'); change(after);
    assert.throws(() => readWindowsHostRestartGeneration(runtime('generation:1'), after, 'worker'));
  }
});
