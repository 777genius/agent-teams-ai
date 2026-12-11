import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { taskRejectionMessage } from '../dist/adapters/team/TaskEffectPlan.js';

const { TaskPolicyRefusal } = createRequire(import.meta.url)(
  'agent-teams-controller/src/internal/taskPolicyRefusal.js'
) as { TaskPolicyRefusal: new (message: string) => Error };

test('only deliberate controller refusals reach the rejected receipt', (t) => {
  const real = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-rejection-')));
  const alias = `${real}-alias`;
  symlinkSync(real, alias);
  t.after(() => {
    rmSync(alias, { force: true });
    rmSync(real, { recursive: true, force: true });
  });
  const refusal = new TaskPolicyRefusal('Task #abc must be completed before moving to REVIEW column');
  assert.equal(
    taskRejectionMessage(refusal, [alias]),
    'Task #abc must be completed before moving to REVIEW column'
  );
  const notFound = Object.assign(new Error('Task not found: TEST-missing'), { code: 'TASK_NOT_FOUND' });
  assert.equal(taskRejectionMessage(notFound, [alias]), 'Task not found: TEST-missing');

  // Anything that is not a deliberate refusal stays opaque, with or without a path.
  assert.equal(taskRejectionMessage(new TypeError(`Cannot read ${alias}/tasks/x.json`), [alias]), undefined);
  assert.equal(taskRejectionMessage(new Error('plain failure'), [alias]), undefined);
  const errno = Object.assign(new Error(`ENOENT: open '${real}/x.json'`), {
    errno: -2,
    code: 'ENOENT',
    syscall: 'open',
  });
  assert.equal(taskRejectionMessage(errno, [alias]), undefined);
  // A refusal mentioning a private root is withheld in its configured and real path forms.
  assert.equal(taskRejectionMessage(new TaskPolicyRefusal(`bad ${real}/x`), [alias]), undefined);
  assert.equal(taskRejectionMessage(new TaskPolicyRefusal(`bad ${alias}/x`), [alias]), undefined);
  assert.equal(
    taskRejectionMessage(new TaskPolicyRefusal('x'.repeat(600)), [alias])?.length,
    512
  );
});
