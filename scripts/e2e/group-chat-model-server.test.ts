import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { startGroupChatModelServer } from './group-chat-model-server.ts';

test('awaits an asynchronous peer decision before returning the model response', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'TEST-peer-model-server-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const model = await startGroupChatModelServer(path.join(root, 'receipts.ndjson'), async () => {
    await Promise.resolve();
    return { id: 'TEST-decision', text: 'TEST-result' };
  });
  t.after(() => model.close());
  const response = await fetch(`${model.baseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'group-e2e', messages: [] }),
  });
  assert.equal(response.status, 200);
  const payload = (await response.json()) as { choices: { message: { content: string } }[] };
  assert.equal(payload.choices[0]?.message.content, 'TEST-result');
  assert.deepEqual(model.errors, []);
});
