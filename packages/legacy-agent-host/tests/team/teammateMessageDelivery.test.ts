import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { createFilesystemTeamOwner } from '../../dist/adapters/team/createFilesystemTeamOwner.js';
import { TeamOwnerStore } from '../../dist/adapters/team/TeamOwnerStore.js';

import type { TestContext } from 'node:test';

const { agentBlocks } = createRequire(import.meta.url)('agent-teams-controller') as {
  agentBlocks: { stripAgentBlocks(text: string): string };
};
const binding = { backendId: 'TEST-A', teamId: 'TEST-team', teamName: 'test-team' };
const delivery = (memberId: string) => ({ ...binding, memberId, runId: 'TEST-run', generation: '1' });

function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-teammate-message-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const owner = createFilesystemTeamOwner({
    root,
    binding,
    store: new TeamOwnerStore(root, 'test-team'),
    members: [
      { memberId: 'lead', name: 'team-lead', role: 'lead', delivery: delivery('lead') },
      { memberId: 'carol', name: 'carol', role: 'member', delivery: delivery('carol') },
    ],
    grants: [
      { principalId: 'human', memberName: 'user', permissions: ['read', 'message.write', 'admin'] },
      { principalId: 'native-lead', memberName: 'team-lead', permissions: ['read', 'message.write'] },
      { principalId: 'native-carol', memberName: 'carol', permissions: ['read', 'message.write'] },
    ],
  });
  return { owner, human: owner.connect('human'), lead: owner.connect('native-lead'), carol: owner.connect('native-carol') };
}

// Mixed Claude lead + Codex teammate: the runtime input is the only thing a recipient sees,
// so a teammate's message must carry its sender and the visible reply path in both directions.
test('teammate to lead and lead to teammate messages carry sender and reply path', (t) => {
  const f = fixture(t);
  f.carol.execute({ commandId: 'TEST-up', operation: 'message.send', payload: { to: 'team-lead', text: 'PINEAPPLE' } });
  f.lead.execute({ commandId: 'TEST-down', operation: 'message.send', payload: { to: 'carol', text: 'Report status' } });
  f.human.execute({ commandId: 'TEST-user', operation: 'message.send', payload: { to: 'carol', text: 'Hello' } });
  // Pending deliveries are listed per sending principal.
  const intents = new Map([f.carol, f.lead, f.human].flatMap((connection) => connection.pendingDeliveries())
    .map((intent) => [intent.commandId, intent]));

  for (const [commandId, sender, text] of [['TEST-up', 'carol', 'PINEAPPLE'], ['TEST-down', 'team-lead', 'Report status']] as const) {
    const intent = intents.get(commandId)!;
    assert.match(intent.content, new RegExp(`from your teammate "${sender}"`, 'u'));
    assert.match(intent.content, new RegExp(`message_send tool to="${sender}"`, 'u'));
    assert.equal(agentBlocks.stripAgentBlocks(intent.content).trim(), text);
    assert.equal(f.owner.authorizeDeliveryIntent(intent), true);
  }
  // Human messages keep their exact bytes.
  assert.equal(intents.get('TEST-user')!.content, 'Hello');
});
