import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { createFilesystemTeamOwner } from '../../dist/adapters/team/createFilesystemTeamOwner.js';
import { TeamOwnerStore } from '../../dist/adapters/team/TeamOwnerStore.js';
import { memberInitialInstructions } from '../../dist/composition/TeamLaunchComposition.js';
import { initialContextDigest } from '../../dist/team-launch/context.js';

import type { TestContext } from 'node:test';
import type { OwnerState } from '../../src/team/ownerState.ts';

const { agentBlocks } = createRequire(import.meta.url)('agent-teams-controller') as {
  agentBlocks: { stripAgentBlocks(text: string): string };
};
const binding = { backendId: 'TEST-A', teamId: 'TEST-team', teamName: 'test-team' };
const delivery = (memberId: string) => ({ ...binding, memberId, runId: 'TEST-run', generation: '1' });

function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-lead-roster-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = new TeamOwnerStore(root, 'test-team');
  const owner = createFilesystemTeamOwner({
    root,
    binding,
    store,
    // Imported legacy config shape: the role lives only in member settings.
    members: [
      { memberId: 'lead', name: 'team-lead', role: 'lead', delivery: delivery('lead') },
      { memberId: 'alice', name: 'alice', role: 'member', delivery: delivery('alice'),
        settings: { role: 'developer\n  frontend' } },
    ],
    grants: [
      { principalId: 'human', memberName: 'user', permissions: ['read', 'message.write', 'admin'] },
      { principalId: 'native-lead', memberName: 'team-lead', permissions: ['read', 'message.write'] },
    ],
  });
  return { owner, store, human: owner.connect('human') };
}

test('user messages to the lead carry the captured teammate roster as an agent-only block', (t) => {
  const f = fixture(t);
  f.human.execute({ commandId: 'TEST-launch-prompt', operation: 'message.send',
    payload: { to: 'team-lead', text: 'Start the work' } });
  f.human.execute({ commandId: 'TEST-delegate', operation: 'message.send',
    payload: { to: 'team-lead', text: 'Who is on the team?', messageId: 'TEST-delegate', actionMode: 'delegate' } });
  const [plain, rich] = f.human.pendingDeliveries();
  for (const intent of [plain!, rich!]) {
    assert.match(intent.content, /Persistent teammates currently configured: alice \(developer frontend\)\n/u);
    assert.match(intent.content, /You are the live team lead "team-lead"/u);
    assert.doesNotMatch(intent.content, /configured: [^\n]*team-lead/u);
    assert.equal(f.owner.authorizeDeliveryIntent(intent), true);
  }
  assert.equal(agentBlocks.stripAgentBlocks(plain!.content).trim(), 'Start the work');

  // Add bob: the next message refreshes the roster, the earlier capture still authorizes unchanged.
  const state = f.store.read<OwnerState>('state.json')!;
  state.members.push({ memberId: 'bob', name: 'bob', role: 'member', delivery: delivery('bob') });
  f.store.write('state.json', state);
  f.human.execute({ commandId: 'TEST-after-add', operation: 'message.send',
    payload: { to: 'team-lead', text: 'And now?' } });
  const refreshed = f.human.pendingDeliveries().find((intent) => intent.commandId === 'TEST-after-add')!;
  assert.match(refreshed.content, /configured: alice \(developer frontend\), bob\n/u);
  assert.equal(f.owner.authorizeDeliveryIntent(plain!), true);
  assert.equal(f.owner.authorizeDeliveryIntent({ ...plain!, content: refreshed.content }), false);
});

test('lead launch instructions and their context digest stay roster-free', () => {
  const instructions = memberInitialInstructions('team-lead', 'lead', 'test-team', '/TEST/work');
  assert.equal(
    initialContextDigest(instructions),
    initialContextDigest('You are team-lead, lead of team test-team. Work in /TEST/work. Use the team MCP tools for shared tasks and messages. Native conversation completion does not complete a shared task. Supply stable commandId values for mutations.')
  );
});
