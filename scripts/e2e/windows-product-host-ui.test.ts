import assert from 'node:assert/strict';
import test from 'node:test';

import { createDesktopUiControls } from '../legacy-agent-host/desktop-ui-controls.ts';
import { readWindowsHostMemberGeneration, readWindowsHostTeam } from './windows-product-host-ui.ts';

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
