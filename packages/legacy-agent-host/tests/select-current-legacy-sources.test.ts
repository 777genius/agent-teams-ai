import assert from 'node:assert/strict';
import { test } from 'node:test';

import { selectCurrentRuntimeSourceRecord } from '../dist/composition/runtimeSourceGrantAuthority.js';

const scope = { teamId: 'team-1', projectId: 'local', workspaceId: 'local' };
const projectPath = '/work/project';

function record(revision: string, targetId: string, grant: Record<string, unknown> = {}) {
  return {
    revision,
    grant: {
      targetId,
      ownerId: 'desktop-host',
      ownerRevision: 'v1',
      contextId: 'local',
      projectPath: null,
      runtimeId: 'claude',
      profileId: 'claude-management',
      configRevision: 'claude-config',
      teamScopes: [],
      ...grant,
    },
  };
}

function indexOf(...records: ReturnType<typeof record>[]) {
  return {
    records,
    current: records.map((row) => ({
      sourceId: row.grant.targetId as string,
      revision: row.revision,
      commandId: `command-${row.revision}`,
    })),
  } as unknown as Parameters<typeof selectCurrentRuntimeSourceRecord>[0];
}

test('legacy targets of one slot select the most recently published pointer', () => {
  const older = record('rev-1', 'target-old');
  const newer = record('rev-2', 'target-new');
  const selected = selectCurrentRuntimeSourceRecord(
    indexOf(older, newer),
    scope,
    projectPath,
    'claude'
  );
  assert.equal(selected?.revision, 'rev-2');
});

test('candidates from different slots stay ambiguous', () => {
  const index = indexOf(
    record('rev-1', 'target-a'),
    record('rev-2', 'target-b', { profileId: 'other-profile' })
  );
  assert.throws(
    () => selectCurrentRuntimeSourceRecord(index, scope, projectPath, 'claude'),
    /held/
  );
});

test('a source with its own authority never loses to a newer pointer', () => {
  const index = indexOf(
    record('rev-1', 'target-a', { sourceAuthority: { version: 1, kind: 'desktop' } }),
    record('rev-2', 'target-b', { sourceAuthority: { version: 1, kind: 'desktop' } })
  );
  assert.throws(
    () => selectCurrentRuntimeSourceRecord(index, scope, projectPath, 'claude'),
    /held/
  );
});
