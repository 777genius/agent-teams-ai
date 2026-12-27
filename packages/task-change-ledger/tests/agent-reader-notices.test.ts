import assert from 'node:assert/strict';
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { AgentChangeLedgerReader } from '@agent-teams/task-change-ledger';

const actorId = 'TEST-actor';
const common = {
  schemaVersion: 1, artifactKind: 'agent-input', inputId: 'TEST-input', messageId: 'TEST-message',
  phase: 'work', executionSeq: 0, sessionId: 'TEST-session', agentId: actorId,
  timestamp: '2026-01-01T00:00:00.000Z',
};
const notice = (extra: Record<string, unknown> = {}) => ({
  ...common, noticeId: 'TEST-notice', severity: 'warning',
  message: 'TEST native input capture gap: overlapping-windows.', ...extra,
});
const event = (extra: Record<string, unknown> = {}) => ({
  ...common, eventId: 'TEST-event', toolUseId: 'TEST-tool', filePath: '/TEST/file.txt',
  relativePath: 'file.txt', operation: 'modify', source: 'file_edit', confidence: 'exact',
  before: null, after: null, ...extra,
});

async function recovered(kind: 'events' | 'notices', row: Record<string, unknown>) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'TEST-agent-ledger-notices-')));
  try {
    const directory = join(root, '.board-task-changes', 'agents', actorId);
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, `${kind}.jsonl`), JSON.stringify(row) + '\n');
    const changes = await new AgentChangeLedgerReader().readAgentChanges({
      teamName: 'test-team', memberName: 'worker', actorId, projectDir: root,
    });
    return changes.reviewDiagnostics!.some(row => row.code === 'ledger_integrity_recovered');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

// Native capture records whole-input window notices without a tool id. Treating them as
// malformed journal lines turned every such input into blocking "recovered" evidence.
test('agent reader accepts an input-window notice without a tool id but still refuses malformed tool ids', async () => {
  assert.equal(await recovered('notices', notice()), false);
  assert.equal(await recovered('notices', notice({ toolUseId: 'TEST-tool' })), false);
  for (const toolUseId of ['', 42, null, 'TEST\nforged'])
    assert.equal(await recovered('notices', notice({ toolUseId })), true, `notice toolUseId ${JSON.stringify(toolUseId)}`);
  assert.equal(await recovered('events', event()), false);
  const { toolUseId: _omitted, ...anonymous } = event();
  assert.equal(await recovered('events', anonymous), true, 'every captured event still names its tool');
});
