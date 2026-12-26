import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  truncateSync,
  writeFileSync,
} from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { digest } from '../dist/team/identity.js';
import { collectImportReferences } from '../dist/stopped-team-import/references.js';
import {
  exportStoppedTeam,
  STOPPED_IMPORT_LIMITS,
  validateStoppedSnapshot,
} from '../dist/stopped-team-import/snapshot.js';
import type { StoppedImportOptions } from '../dist/stopped-team-import/FileStoppedTeamImport.js';
import { TeamRegistry } from '../dist/team-registry/TeamRegistry.js';
import { FileStoppedTeamImport } from '../dist/stopped-team-import/FileStoppedTeamImport.js';
import { FileStoppedSnapshotResolver } from '../dist/stopped-team-import/FileStoppedSnapshotResolver.js';
import { stoppedTeamImportRoutes } from '../dist/stopped-team-import/stoppedTeamImportRoutes.js';
import { importCategories, stoppedImportReceiptSchema } from '../dist/stopped-team-import/contracts.js';
import { createFilesystemTeamOwner } from '../dist/adapters/team/createFilesystemTeamOwner.js';
import type {
  SnapshotHeader,
  StoppedTeamSource,
  StoppedImportContext,
  StoppedTeamSnapshot,
  StoppedTeamImportRequest,
} from '../dist/stopped-team-import/contracts.js';
import type { HostedTeamDefinition } from '../dist/team-registry/definition.js';
import type { TeamRegistryRecord } from '../dist/team-registry/contracts.js';
import type { TestContext } from 'node:test';
import { openProjectTeamFixture } from './projectTeamFixture.ts';
import { readHostProjectBoardReadiness } from '../dist/composition/readHostProjectBoardReadiness.js';

function encoded(ref: { taskId: string; displayId: string; teamName: string }) {
  const alphabet = ['\u200b', '\u200c', '\u200d', '\u2060'];
  return (
    '\u2063' +
    [...Buffer.from(JSON.stringify(ref))]
      .map((byte) => [6, 4, 2, 0].map((shift) => alphabet[(byte >> shift) & 3]).join(''))
      .join('') +
    '\u2064'
  );
}
test('reference scanning preserves qualified targets and holds malformed marker streams', () => {
  const source = 'TEST-source';
  const internal = { taskId: 'TEST-a', displayId: 'a', teamName: source };
  const missing = { taskId: 'TEST-missing', displayId: 'missing', teamName: source };
  const external = { taskId: 'TEST-external', displayId: 'external', teamName: 'TEST-other' };
  const tasks = new Set([internal.taskId]);
  const found = collectImportReferences(
    `\u2064${encoded(internal)} ${encoded(missing)} task://TEST-external?team=TEST-other&display=external`,
    source,
    tasks
  );
  assert.deepEqual(
    new Set(found.map((ref) => JSON.stringify(ref))),
    new Set([
      JSON.stringify({ ...internal, target: 'internal' }),
      JSON.stringify({ ...missing, target: 'unresolved' }),
      JSON.stringify({ ...external, target: 'source-archive' }),
    ])
  );
  for (const text of [
    '\u2063'.repeat(1_000_000),
    `${encoded(internal)}\u2063`,
    `\u2063${encoded(internal)}`,
    '\u2063x\u2064',
    `\u2063${'\u200b'.repeat(16_388)}\u2064`,
    '\u2063\u2064',
  ]) {
    assert.throws(() => collectImportReferences(text, source, tasks), { code: 'hold' });
  }
});
function fixture(t: TestContext) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'TEST-stopped-team-import-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const sourceRoot = join(root, 'source'),
    destination = join(root, 'destination');
  mkdirSync(sourceRoot);
  mkdirSync(destination);
  const roots = importCategories.map((category) => {
    const path = join(sourceRoot, category);
    mkdirSync(path);
    return { category, path };
  });
  const path = (category: (typeof importCategories)[number], name: string) =>
    join(roots.find((root) => root.category === category)!.path, name);
  mkdirSync(path('attachments', 'TEST-message'));
  writeFileSync(path('attachments', 'TEST-message/TEST-blob--diagram.png'), 'TEST-image');
  const ref = { taskId: 'TEST-b', displayId: 'b', teamName: 'TEST-old-team' };
  const external = {
    taskId: 'TEST-external',
    displayId: 'ext',
    teamName: 'TEST-colliding-host-name',
  };
  writeFileSync(
    path('tasks', 'TEST-a.json'),
    JSON.stringify({
      id: 'TEST-a',
      subject: 'A',
      status: 'in_progress',
      blockedBy: ['TEST-b'],
      description: `Known #b${encoded(ref)} and [outside](task://TEST-external?team=TEST-colliding-host-name&display=ext)`,
      descriptionTaskRefs: [ref, external],
      comments: [
        {
          id: 'TEST-comment',
          text: 'Retain comment',
          author: 'user',
          createdAt: '2026-10-23',
          taskRefs: [external],
        },
      ],
      historyEvents: [
        {
          id: 'TEST-history',
          kind: 'status_changed',
          from: 'pending',
          to: 'in_progress',
        },
      ],
      attachments: [
        {
          id: 'TEST-blob',
          filename: 'diagram.png',
          mimeType: 'image/png',
          size: 10,
          filePath: path('attachments', 'TEST-message/TEST-blob--diagram.png'),
        },
      ],
    })
  );
  writeFileSync(
    path('tasks', 'TEST-b.json'),
    JSON.stringify({
      id: 'TEST-b',
      subject: 'B',
      status: 'completed',
      blocks: ['TEST-a'],
    })
  );
  writeFileSync(
    path('team', 'config.json'),
    JSON.stringify({ name: 'TEST-old-team', members: [{ name: 'captain' }] })
  );
  writeFileSync(
    path('team', 'auth.json'),
    JSON.stringify({ accessToken: 'TEST-secret-never-copy' })
  );
  mkdirSync(path('team', 'inboxes'));
  writeFileSync(
    path('team', 'inboxes/user.json'),
    JSON.stringify([{ messageId: 'TEST-old-message', text: 'Keep reply', taskRefs: [ref] }])
  );
  writeFileSync(
    path('history', 'TEST-source.jsonl'),
    JSON.stringify({
      type: 'user',
      message: { content: 'Retain archive history' },
    }) + '\n'
  );
  writeFileSync(
    path('evidence', 'TEST-diff.patch'),
    '--- a/TEST.txt\n+++ b/TEST.txt\n+TEST-retained\n'
  );
  const header: SnapshotHeader = {
    sourceOwnerId: 'TEST-legacy-owner',
    sourceId: 'TEST-source',
    sourceTeamName: 'TEST-old-team',
    sourceRevision: 'a'.repeat(64),
    savedSettings: {
      cwd: '/TEST/workspace',
      model: 'TEST-model',
      skipPermissions: false,
      syncModelsWithLead: false,
      fastMode: 'off',
    },
    members: [
      {
        memberId: 'TEST-lead',
        name: 'captain',
        role: 'lead',
        settings: { model: 'TEST-model' },
      },
    ],
    obligations: {
      launch: 'released',
      bootstrap: 'released',
      lane: 'released',
      session: 'released',
      stop: 'released',
      command: 'released',
      delivery: 'released',
      custody: 'released',
      background: 'released',
    },
    gaps: [],
  };
  let captures = 0;
  const source: StoppedTeamSource = {
    roots,
    fenced: (fn) => fn(),
    describe: async () => {
      captures++;
      return structuredClone(header);
    },
  };
  const origins: StoppedImportContext[] = [],
    attached: HostedTeamDefinition[] = [];
  const faults = { attach: false };
  const options: StoppedImportOptions = {
    root: destination,
    ownerId: 'TEST-host-owner',
    profileId: 'TEST-profile',
    principalId: 'TEST-human',
    contextIds: ['TEST-context'],
    validateConfiguration() {},
    assertWriter() {},
    existingRecords: () => [],
    bindOrigin(_record, context) {
      origins.push(context);
    },
    attach(definition) {
      if (faults.attach) throw new Error('TEST-interrupted-before-publication');
      attached.push(definition);
    },
  };
  const importer = new FileStoppedTeamImport(options);
  return {
    root,
    sourceRoot,
    destination,
    path,
    source,
    header,
    importer,
    options,
    faults,
    origins,
    attached,
    captures: () => captures,
  };
}

test('actual saved-draft layout exports and detached-validates without manufacturing config', async (t) => {
  const f = fixture(t);
  rmSync(f.path('team', 'config.json'));
  f.header.sourceKind = 'saved-draft';
  writeFileSync(
    f.path('team', 'team.meta.json'),
    JSON.stringify({
      version: 1,
      cwd: '/TEST/workspace',
      createdAt: 1,
    })
  );
  writeFileSync(f.path('team', 'members.meta.json'), JSON.stringify({ version: 1, members: [] }));
  const snapshot = await exportStoppedTeam(f.source);
  assert.equal(
    snapshot.files.some((file) => file.path === 'config.json'),
    false
  );
  assert.deepEqual(validateStoppedSnapshot(snapshot), snapshot);
  const missingKind = structuredClone(snapshot);
  delete missingKind.header.sourceKind;
  const { digest: _digest, ...body } = missingKind;
  missingKind.digest = digest(body);
  assert.throws(() => validateStoppedSnapshot(missingKind), /hold/);
  delete f.header.sourceKind;
  await assert.rejects(exportStoppedTeam(f.source), /hold/);
});

test('a source that changes between the two reads is named as a short race', async (t) => {
  const f = fixture(t);
  const original = f.source.describe;
  let calls = 0;
  f.source.describe = async () => {
    const header = await original();
    if (++calls > 1) header.gaps = [...header.gaps, { category: 'tasks', resourceId: 'x', reason: 'already-missing' }];
    return header;
  };
  await assert.rejects(
    exportStoppedTeam(f.source),
    (error: { code?: string; reason?: string }) => error.code === 'hold' && error.reason === 'source-changed'
  );
});

test('saved project context mode survives publication and a cold import catalog read', async (t) => {
  for (const projectContextMode of [undefined, 'shared', 'per_project'] as const) {
    const f = fixture(t);
    if (projectContextMode) f.header.savedSettings.projectContextMode = projectContextMode;
    const snapshot = await exportStoppedTeam(f.source);
    const request = {
      contextId: 'TEST-context',
      sourceId: f.header.sourceId,
      snapshotDigest: snapshot.digest,
      teamName: 'TEST-imported-mode',
    };
    const published = f.importer.import('TEST-import-project-mode', request, snapshot);
    assert.equal(published.phase, 'published');
    const cold = new FileStoppedTeamImport(f.options);
    const records = cold.records('TEST-context');
    assert.equal(records.length, 1);
    assert.equal(records[0]?.projectContextMode, projectContextMode);
    assert.equal(f.attached[0]?.savedSettings?.projectContextMode, projectContextMode);
    assert.deepEqual(cold.records('TEST-context'), records);
    assert.deepEqual(f.importer.records('TEST-context'), records);
  }
});

async function projectFamilyFixture(t: TestContext, reviewFlowSettings?: SnapshotHeader['reviewFlowSettings']) {
  const logical = fixture(t), children = [fixture(t), fixture(t)];
  logical.header.savedSettings.projectContextMode = 'per_project';
  if (reviewFlowSettings !== undefined) {
    logical.header.reviewFlowSettings = structuredClone(reviewFlowSettings);
    writeFileSync(logical.path('team', 'team.meta.json'), JSON.stringify({ version: 1,
      projectContextMode: 'per_project', reviewFlowSettings }));
  }
  const contexts = children.map((child, index) => {
    const teamName = `test-copy-${index}`, created = join(logical.root, `project-${index}`);
    mkdirSync(created);
    // Host project identity is the native resolution (Windows expands short temp names).
    const projectPath = realpathSync.native(created);
    child.header.sourceId = `TEST-family-source-${index}`;
    child.header.sourceTeamName = teamName;
    child.header.savedSettings = { ...child.header.savedSettings, cwd: projectPath, projectContextMode: 'shared' };
    writeFileSync(child.path('team', 'config.json'), JSON.stringify({ name: teamName, members: [{ name: 'captain' }] }));
    return { id: `00000000-0000-0000-0000-00000000000${index}`, projectKey: projectPath,
      projectPath, executionTeamName: teamName, state: 'ready' };
  });
  writeFileSync(logical.path('team', 'project-contexts.json'), JSON.stringify({
    version: 1, logicalTeamName: logical.header.sourceTeamName, contexts,
  }));
  const snapshot = await exportStoppedTeam(logical.source);
  const snapshots = await Promise.all(children.map((child) => exportStoppedTeam(child.source)));
  const request = { contextId: 'TEST-context', sourceId: logical.header.sourceId,
    snapshotDigest: snapshot.digest, teamName: 'TEST-imported-family',
    family: snapshots.map((child, index) => ({ sourceId: child.header.sourceId, snapshotDigest: child.digest,
      teamName: child.header.sourceTeamName, workContextId: contexts[index]!.id,
      projectPath: contexts[index]!.projectPath })) };
  return { logical, children, contexts, snapshot, snapshots, request };
}

test('one stopped family preserves both original project copies and task identities on cold replay', async (t) => {
  const f = await projectFamilyFixture(t);
  const snapshots = new FileStoppedSnapshotResolver({ ...f.logical.options, assertCurrent() {} });
  snapshots.stage(f.request, f.snapshot);
  for (const child of f.snapshots) snapshots.stage({ sourceId: child.header.sourceId,
    snapshotDigest: child.digest, contextId: f.request.contextId, teamName: child.header.sourceTeamName }, child);
  const routes = stoppedTeamImportRoutes(f.logical.importer, snapshots);
  const receipt = routes.publish('TEST-family-command', f.request);
  assert.equal(receipt.phase, 'published');
  assert.equal(receipt.source.sourceTeamName, f.snapshot.header.sourceTeamName);
  assert.notEqual(receipt.source.sourceTeamName, receipt.record.teamName);
  assert.deepEqual(receipt.family!.map(child => child.source.sourceTeamName),
    f.snapshots.map(child => child.header.sourceTeamName));
  assert.deepEqual(stoppedImportReceiptSchema.parse(receipt), receipt);
  const olderReceipt = structuredClone(receipt);
  delete olderReceipt.source.sourceTeamName;
  for (const child of olderReceipt.family!) delete child.source.sourceTeamName;
  assert.deepEqual(stoppedImportReceiptSchema.parse(olderReceipt), olderReceipt);
  const records = f.logical.importer.records('TEST-context');
  assert.equal(records.length, 3, 'A logical-only publication must not discard its two saved histories');
  for (const [index, context] of f.contexts.entries()) {
    const record = records.find((row) => row.teamName === context.executionTeamName)!;
    assert.equal(record.projectContext?.logicalHandleId, receipt.record.binding.handleId);
    assert.equal(record.projectContext?.workContextId, context.id);
    assert.equal(record.projectContext?.projectPath, context.projectPath);
    const task = JSON.parse(readFileSync(join(f.logical.destination, 'tasks', context.executionTeamName, 'TEST-a.json'), 'utf8'));
    assert.equal(task.id, 'TEST-a');
    assert.equal(task.comments[0].id, 'TEST-comment');
    assert.equal(task.historyEvents[0].id, 'TEST-history');
    assert.equal(f.children[index]!.header.sourceTeamName, record.teamName);
  }
  for (const source of [f.logical, ...f.children]) rmSync(source.sourceRoot, { recursive: true });
  const cold = new FileStoppedTeamImport(f.logical.options);
  assert.deepEqual(cold.retry('TEST-family-command', 'TEST-context'), receipt);
  assert.deepEqual(cold.records('TEST-context'), records);
  assert.deepEqual(cold.lookup('TEST-family-command', 'TEST-context', f.request), receipt);
});

test('a partially installed family stays held cold until explicit replay completes the original children', async (t) => {
  const f = await projectFamilyFixture(t);
  let refuse = true;
  const importer = new FileStoppedTeamImport({ ...f.logical.options, attach(definition) {
    if (refuse && definition.binding.teamName === f.contexts[1]!.executionTeamName) throw new Error('TEST child ACK lost');
    f.logical.options.attach(definition);
  } });
  const snapshots = new FileStoppedSnapshotResolver({ ...f.logical.options, assertCurrent() {} });
  snapshots.stage(f.request, f.snapshot);
  for (const child of f.snapshots) snapshots.stage({ contextId: f.request.contextId,
    sourceId: child.header.sourceId, snapshotDigest: child.digest, teamName: child.header.sourceTeamName }, child);
  const routes = stoppedTeamImportRoutes(importer, snapshots);
  const first = routes.publish('TEST-family-held', f.request);
  assert.equal(first.phase, 'held');
  assert.equal(importer.catalog().teams.length, 0);
  assert.equal(importer.catalog().held.length, 3);
  assert.equal(importer.records('TEST-context').length, 0);
  refuse = false;
  importer.attachPublished();
  assert.equal(importer.catalog().teams.length, 0, 'Cold attachment must not finish an uncommitted family');
  for (const source of [f.logical, ...f.children]) rmSync(source.sourceRoot, { recursive: true });
  rmSync(join(f.logical.destination, '.host-team-registry', 'snapshots'), { recursive: true });
  const { family: _family, ...incomplete } = f.request;
  assert.throws(() => routes.retry('TEST-family-held', incomplete), { code: 'conflict' },
    'Retry must retain the immutable original ordered family references');
  const replay = routes.retry('TEST-family-held', f.request);
  assert.equal(replay?.phase, 'published');
  assert.equal(importer.records('TEST-context').length, 3);
  assert.equal(replay?.record.binding.handleId, first.record.binding.handleId);
  const selectedTask = join(f.logical.destination, 'tasks', f.contexts[0]!.executionTeamName, 'TEST-a.json');
  const changed = JSON.parse(readFileSync(selectedTask, 'utf8'));
  changed.subject = 'TEST user edit after publication';
  writeFileSync(selectedTask, JSON.stringify(changed));
  assert.equal(importer.retry('TEST-family-held', 'TEST-context')?.phase, 'published');
  assert.equal(JSON.parse(readFileSync(selectedTask, 'utf8')).subject, changed.subject,
    'Original replay must never overwrite a published product with its source snapshot');
});

test('cold publication reconnects surviving family children after proven partial retirement without recreating the retired copy', async (t) => {
  const f = await projectFamilyFixture(t);
  const receipt = f.logical.importer.import('TEST-family-retirement', f.request, f.snapshot, f.snapshots);
  assert.equal(receipt.phase, 'published');
  const retired = receipt.family![0]!.record, survivor = receipt.family![1]!.record;
  const originalSource = readFileSync(f.children[0]!.path('tasks', 'TEST-a.json'));
  for (const category of ['teams', 'tasks'])
    rmSync(join(f.logical.destination, category, retired.teamName), { recursive: true });
  const attached: string[] = [];
  const cold = new FileStoppedTeamImport({ ...f.logical.options,
    isRetired: definition => definition.binding.teamId === retired.teamId,
    attach: definition => { attached.push(definition.binding.teamId); f.logical.options.attach(definition); },
  });
  cold.attachPublished();
  assert.deepEqual(attached, [receipt.record.teamId, survivor.teamId]);
  assert.equal(existsSync(join(f.logical.destination, 'teams', retired.teamName)), false);
  assert.equal(existsSync(join(f.logical.destination, 'tasks', retired.teamName)), false);
  assert.deepEqual(cold.retry('TEST-family-retirement', 'TEST-context'), receipt);
  assert.deepEqual(attached, [receipt.record.teamId, survivor.teamId, receipt.record.teamId, survivor.teamId]);
  assert.equal(existsSync(join(f.logical.destination, 'teams', retired.teamName)), false);
  assert.deepEqual(readFileSync(f.children[0]!.path('tasks', 'TEST-a.json')), originalSource);
});

test('a retired single-record import retains its original held replay semantics', async (t) => {
  const f = fixture(t), snapshot = await exportStoppedTeam(f.source);
  const request = { contextId: 'TEST-context', sourceId: snapshot.header.sourceId,
    snapshotDigest: snapshot.digest, teamName: 'TEST-retired-single' };
  const original = f.importer.import('TEST-retired-single', request, snapshot);
  assert.equal(original.phase, 'published');
  rmSync(join(f.destination, 'teams', request.teamName), { recursive: true });
  const attached: string[] = [];
  const cold = new FileStoppedTeamImport({ ...f.options, isRetired: () => true,
    attach: definition => attached.push(definition.binding.teamId) });
  cold.attachPublished();
  assert.equal(cold.retry('TEST-retired-single', 'TEST-context')?.phase, 'held');
  assert.deepEqual(attached, []);
  assert.equal(existsSync(join(f.destination, 'teams', request.teamName)), false);
});

test('family relations reject changed selected identity or foreign custody before any Team product write', async (t) => {
  for (const mutation of ['context', 'project', 'owner', 'duplicate', 'namespace'] as const) {
    const f = await projectFamilyFixture(t), request = structuredClone(f.request), snapshots = structuredClone(f.snapshots);
    if (mutation === 'context') request.family[0]!.workContextId = 'TEST-other-context';
    if (mutation === 'project') request.family[0]!.projectPath = f.contexts[1]!.projectPath;
    if (mutation === 'duplicate') request.family[1] = { ...request.family[0]! };
    if (mutation === 'owner') {
      snapshots[0]!.header.sourceOwnerId = 'TEST-other-owner';
      const { digest: _digest, ...body } = snapshots[0]!;
      snapshots[0]!.digest = digest(body); request.family[0]!.snapshotDigest = snapshots[0]!.digest;
    }
    const importer = new FileStoppedTeamImport({ ...f.logical.options,
      existingRecords: () => mutation === 'namespace' ? [{ teamId: 'TEST-other-team', teamName: request.family[1]!.teamName }] : [] });
    assert.throws(() => importer.import('TEST-family-invalid', request, f.snapshot, snapshots));
    assert.equal(existsSync(join(f.logical.destination, 'teams')), false);
    assert.deepEqual(importer.records('TEST-context'), []);
  }
});

test('a published single-record import cannot be enlarged with a later family request', async (t) => {
  const f = await projectFamilyFixture(t);
  rmSync(f.logical.path('team', 'project-contexts.json'));
  const single = await exportStoppedTeam(f.logical.source);
  const singleRequest = { contextId: f.request.contextId, teamName: f.request.teamName,
    sourceId: single.header.sourceId, snapshotDigest: single.digest };
  const receipt = f.logical.importer.import('TEST-existing-single', singleRequest, single);
  assert.equal(receipt.phase, 'published');
  assert.throws(() => f.logical.importer.import('TEST-existing-single', f.request, f.snapshot, f.snapshots), { code: 'conflict' });
  assert.deepEqual(f.logical.importer.lookup('TEST-existing-single', 'TEST-context'), receipt);
  assert.equal(f.logical.importer.records('TEST-context').length, 1);
});

test('existing Host project preparation reuses the imported selected copy without creating an empty replacement', async (t) => {
  const f = await projectFamilyFixture(t);
  let importer: FileStoppedTeamImport | undefined;
  const host = openProjectTeamFixture(f.logical.destination, {
    additionalCatalog: () => importer?.catalog() ?? { teams: [], held: [] },
    readBoardReadiness: team => readHostProjectBoardReadiness({ profile: host.profile,
      assertCurrent: () => host.lease.assertCurrent(),
      importOrigin: (teamId, contextId) => importer!.readOrigin(teamId, contextId),
    }, team),
  });
  try {
  let refuse = true;
  importer = new FileStoppedTeamImport({ ...f.logical.options,
    ownerId: host.profile.owner.ownerId, profileId: host.profile.owner.profileId, principalId: host.principalId,
    assertWriter: () => host.lease.assertCurrent(), attach: definition => {
      if (refuse && definition.binding.teamName === f.contexts[1]!.executionTeamName) throw new Error('TEST interrupted child attachment');
      host.attach(definition);
    },
  });
  const held = importer.import('TEST-family-project-prepare', f.request, f.snapshot, f.snapshots);
  assert.equal(held.phase, 'held');
  assert.throws(() => host.contexts.read(host.target(held.record), {
    projectPath: f.contexts[0]!.projectPath, scheduleAdmission: true,
  }), { code: 'hold' });
  assert.throws(() => host.prepare(held.record, 'TEST-original-scheduled-project', f.contexts[0]!.projectPath), { code: 'hold' });
  assert.equal(host.registry.list('TEST-context').teams.length, 0);
  refuse = false;
  const original = importer.retry('TEST-family-project-prepare', 'TEST-context')!;
  assert.equal(original.phase, 'published');
  const selected = importer.records('TEST-context').find(row => row.teamName === f.contexts[0]!.executionTeamName)!;
  const before = host.contexts.read(host.target(original.record), { projectPath: f.contexts[0]!.projectPath, scheduleAdmission: true });
  assert.equal(before.view.state, 'ready');
  assert.equal(host.contexts.read(host.target(original.record), {
    projectPath: f.contexts[0]!.projectPath, board: true,
  }).boardReady, true, 'validated published imported history needs no invented native launch');
  assert.equal('executionHandleId' in before.view && before.view.executionHandleId, selected.binding.handleId);
  assert.equal('workContextId' in before.view && before.view.workContextId, f.contexts[0]!.id);
  const first = host.prepare(original.record, 'TEST-original-scheduled-project', f.contexts[0]!.projectPath);
  assert.equal(first.prepared?.executionHandleId, selected.binding.handleId);
  assert.deepEqual(host.prepare(original.record, 'TEST-original-scheduled-project', f.contexts[0]!.projectPath), first);
  assert.equal(host.registry.list('TEST-context').teams.length, 3, 'Preparation must not create a substitute project history');
  assert.equal(JSON.parse(readFileSync(join(f.logical.destination, 'tasks', selected.teamName, 'TEST-a.json'), 'utf8')).id, 'TEST-a');
  assert.equal(importer.records('TEST-context').find(row => row.teamName === f.contexts[1]!.executionTeamName)?.projectContext?.workContextId,
    f.contexts[1]!.id);
  } finally {
    host.close();
  }
});

const importedReviewPolicy = { reviewFlow: 'human_approval' as const, reviewFlowPrompt: 'TEST imported logical policy' };
function originalFileCensus(root: string): Map<string, string> {
  const result = new Map<string, string>();
  const visit = (directory: string) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) visit(path);
      else { assert.ok(entry.isFile()); result.set(path, createHash('sha256').update(readFileSync(path)).digest('hex')); }
    }
  };
  visit(root); return result;
}
function openImportedReviewHost(f: Awaited<ReturnType<typeof projectFamilyFixture>>) {
  let importer: FileStoppedTeamImport | undefined = undefined;
  const host = openProjectTeamFixture(f.logical.destination, {
    additionalCatalog: () => importer?.catalog() ?? { teams: [], held: [] },
    importOrigin: (teamId, contextId) => importer!.readOrigin(teamId, contextId),
  });
  importer = new FileStoppedTeamImport({ ...f.logical.options, ownerId: host.profile.owner.ownerId,
    profileId: host.profile.owner.profileId, principalId: host.principalId,
    assertWriter: () => host.lease.assertCurrent(), attach: host.attach });
  importer.attachPublished();
  return { ...host, importer };
}
function importedReviewView(host: ReturnType<typeof openImportedReviewHost>, logical: TeamRegistryRecord) {
  const view = host.review.read(host.target(logical));
  assert.ok('projectTeam' in view);
  return view;
}
for (const policy of [undefined, null, importedReviewPolicy] as const) {
  test(`published imported logical review policy ${JSON.stringify(policy)} survives cold reads, replay and future project preparation`, async t => {
    const f = await projectFamilyFixture(t, policy);
    const sources = [f.logical, ...f.children].map(source => originalFileCensus(source.sourceRoot));
    let host = openImportedReviewHost(f);
    try {
      const published = host.importer.import('TEST-import-policy', f.request, f.snapshot, f.snapshots);
      assert.equal(published.phase, 'published');
      const before = originalFileCensus(f.logical.destination);
      const view = importedReviewView(host, published.record);
      assert.equal(view.projectTeam.saved, policy !== undefined);
      assert.deepEqual(view.projectTeam.settings, policy ?? null);
      assert.equal(view.settings, null, 'A legacy logical definition has no physical board override');
      assert.deepEqual(originalFileCensus(f.logical.destination), before, 'Reading the retained import cannot write policy or command receipts');
      host.close(); host = openImportedReviewHost(f);
      assert.deepEqual(host.importer.retry('TEST-import-policy', f.request.contextId), published);
      assert.deepEqual(importedReviewView(host, published.record).projectTeam, view.projectTeam);
      const future = join(f.logical.root, 'TEST-future-project'); mkdirSync(future);
      const prepared = host.prepare(published.record, 'TEST-import-future-project', future);
      assert.deepEqual(host.prepare(published.record, 'TEST-import-future-project', future), prepared);
      const child = host.child(published.record, future);
      assert.deepEqual(host.target(child).team.connection.readQueries!.getReviewFlowSettings().settings, policy ?? null);
      assert.equal(host.registry.list(f.request.contextId).teams.length, 4);
      for (const [index, source] of [f.logical, ...f.children].entries())
        assert.deepEqual(originalFileCensus(source.sourceRoot), sources[index]);
    } finally { host.close(); }
  });
}

test('imported policy preserves first prepared recovery and never replaces later missing or corrupt command authority', async t => {
  const f = await projectFamilyFixture(t, importedReviewPolicy);
  let host = openImportedReviewHost(f);
  try {
    const published = host.importer.import('TEST-import-policy-recovery', f.request, f.snapshot, f.snapshots);
    const target = host.target(published.record), store = host.stores.get(published.record.teamId)!;
    const first = { commandId: 'TEST-first-policy', operation: 'task.board.review-flow' as const, payload: { settings: null } };
    const write = store.write.bind(store);
    const interrupt = (commandId: string) => {
      store.write = (path, value) => {
        write(path, value);
        if (path === 'project-review-flow/current.json' && (value as { commandId?: string }).commandId === commandId)
          throw new Error('TEST interrupted original policy before effects');
      };
    };
    interrupt(first.commandId);
    assert.throws(() => host.review.execute(target, first)); store.write = write;
    const before = originalFileCensus(f.logical.destination), pending = importedReviewView(host, published.record);
    assert.deepEqual(pending.projectTeam.settings, importedReviewPolicy);
    assert.equal(pending.projectTeam.saved, true);
    assert.deepEqual(pending.pending, { commandId: first.commandId, settings: null });
    assert.deepEqual(originalFileCensus(f.logical.destination), before);
    assert.throws(() => host.prepare(published.record, 'TEST-not-pending-continuation'), { code: 'hold' });
    assert.equal(host.review.execute(target, first)?.phase, 'completed');
    assert.deepEqual(importedReviewView(host, published.record).projectTeam.settings, null, 'The real later command overrides imported policy');
    const saved = store.read('project-review-flow/setting.json');
    const settingPath = join(store.directory, 'project-review-flow/setting.json');
    rmSync(settingPath);
    assert.throws(() => host.review.read(target), { code: 'hold' }, 'Completed policy with a lost setting cannot resurrect the import');
    store.write('project-review-flow/setting.json', saved);
    const second = { commandId: 'TEST-second-policy', operation: 'task.board.review-flow' as const,
      payload: { settings: { reviewFlow: 'lead_then_human' as const, reviewFlowPrompt: 'TEST real later policy' } } };
    interrupt(second.commandId);
    assert.throws(() => host.review.execute(target, second)); store.write = write;
    rmSync(settingPath);
    assert.throws(() => host.review.read(target), { code: 'hold' }, 'A later prepared sequence cannot recover an older imported baseline');
    store.write('project-review-flow/setting.json', saved);
    assert.equal(host.review.execute(target, second)?.phase, 'completed');
    const valid = store.read('project-review-flow/setting.json');
    store.write('project-review-flow/setting.json', { invalid: true });
    const corrupt = importedReviewView(host, published.record);
    assert.equal(corrupt.projectTeam.unreadable, true); assert.equal(corrupt.projectTeam.settings, null);
    store.write('project-review-flow/setting.json', valid);
    const coldSettings = importedReviewView(host, published.record).projectTeam.settings;
    host.close(); host = openImportedReviewHost(f);
    assert.deepEqual(importedReviewView(host, published.record).projectTeam.settings, coldSettings);
    assert.deepEqual(host.importer.retry('TEST-import-policy-recovery', f.request.contextId), published);
    assert.deepEqual(importedReviewView(host, published.record).projectTeam.settings, second.payload.settings);
  } finally { host.close(); }
});

test('imported logical review policy rejects a shared child tag, malformed settings and changed snapshot identity', async t => {
  const f = await projectFamilyFixture(t, importedReviewPolicy);
  for (const [index, mutate] of [
    (snapshot: StoppedTeamSnapshot) => { snapshot.header.savedSettings.projectContextMode = 'shared'; },
    (snapshot: StoppedTeamSnapshot) => { snapshot.header.reviewFlowSettings!.reviewFlowPrompt = 'x'.repeat(1001); },
    (snapshot: StoppedTeamSnapshot) => { snapshot.header.reviewFlowSettings = null; },
  ].entries()) {
    const changed = structuredClone(f.snapshot); mutate(changed);
    if (index < 2) {
      const { digest: _digest, ...body } = changed;
      changed.digest = digest(body);
    }
    assert.throws(() => validateStoppedSnapshot(changed), { code: 'hold' });
  }
  const changedChild = structuredClone(f.snapshots[0]!);
  changedChild.header.savedSettings.projectContextMode = 'per_project';
  changedChild.header.reviewFlowSettings = importedReviewPolicy;
  const { digest: _digest, ...body } = changedChild; changedChild.digest = digest(body);
  const request = structuredClone(f.request); request.family[0]!.snapshotDigest = changedChild.digest;
  assert.throws(() => f.logical.importer.import('TEST-copied-child-policy', request, f.snapshot,
    [changedChild, f.snapshots[1]!]), { code: 'hold' });
  assert.equal(existsSync(join(f.logical.destination, 'teams')), false);
  assert.equal(existsSync(join(f.logical.destination, 'tasks')), false);
  assert.deepEqual(originalFileCensus(f.logical.destination), new Map());
  assert.deepEqual(f.logical.importer.records(f.request.contextId), []);
});

test('removed import rows reject active identity conflicts and source native authority', async (t) => {
  const f = fixture(t);
  const removed = {
    memberId: 'TEST-retired',
    name: 'retired-worker',
    role: 'member' as const,
    settings: { model: 'TEST-retired-model' },
    removedAt: '2026-10-25T00:00:00.000Z',
  };
  for (const invalid of [
    { ...removed, memberId: f.header.members[0]!.memberId },
    { ...removed, name: f.header.members[0]!.name.toUpperCase() },
    { ...removed, role: 'lead' },
    { ...removed, delivery: { generation: 'TEST-old' } },
    { ...removed, principalId: 'TEST-old-principal' },
    { ...removed, removedAt: 'TEST-not-a-date' },
  ]) {
    f.header.removedMembers = [invalid as typeof removed];
    await assert.rejects(exportStoppedTeam(f.source), /hold/);
    assert.deepEqual(readdirSync(f.destination), []);
  }
});

test('saved-draft layout rejects config presence, symlink config, or missing required metadata', async (t) => {
  const f = fixture(t);
  f.header.sourceKind = 'saved-draft';
  writeFileSync(f.path('team', 'team.meta.json'), JSON.stringify({ version: 1, cwd: '/TEST' }));
  writeFileSync(f.path('team', 'members.meta.json'), JSON.stringify({ version: 1, members: [] }));
  await assert.rejects(exportStoppedTeam(f.source), /hold/);
  rmSync(f.path('team', 'config.json'));
  symlinkSync(f.path('team', 'team.meta.json'), f.path('team', 'config.json'));
  await assert.rejects(exportStoppedTeam(f.source), /hold/);
  rmSync(f.path('team', 'config.json'));
  rmSync(f.path('team', 'members.meta.json'));
  await assert.rejects(exportStoppedTeam(f.source), /hold/);
});

test('complete detached snapshot preserves policy/content/blob/archive census without native credential bytes', async (t) => {
  const f = fixture(t),
    before = readFileSync(f.path('tasks', 'TEST-a.json'));
  const snapshot = await exportStoppedTeam(f.source);
  assert.equal(f.captures(), 2);
  assert.deepEqual(readFileSync(f.path('tasks', 'TEST-a.json')), before);
  assert.equal(snapshot.files.length, 8);
  assert.deepEqual(snapshot.blobs, [
    {
      originalPath: f.path('attachments', 'TEST-message/TEST-blob--diagram.png'),
      category: 'attachments',
      path: 'TEST-message/TEST-blob--diagram.png',
    },
  ]);
  assert.equal(JSON.stringify(snapshot).includes('TEST-secret-never-copy'), false);
  assert.equal(snapshot.files.find((file) => file.path === 'auth.json')!.disposition, 'excluded');
  assert.equal(snapshot.references.find((ref) => ref.taskId === 'TEST-b')!.target, 'internal');
  assert.equal(
    snapshot.references.find((ref) => ref.taskId === 'TEST-external')!.target,
    'source-archive'
  );
  assert.deepEqual(validateStoppedSnapshot(snapshot), snapshot);
  const request = {
    contextId: 'TEST-context',
    sourceId: f.header.sourceId,
    snapshotDigest: snapshot.digest,
    teamName: 'TEST-imported',
  };
  const result = f.importer.import('TEST-original-import', request, snapshot);
  assert.equal(result.phase, 'published');
  const initialized = JSON.parse(
    readFileSync(join(f.destination, 'teams/TEST-imported/.host-owner/state.json'), 'utf8')
  ) as Record<string, unknown>;
  assert.equal(
    initialized.runtimeNeverLaunched,
    true,
    'proof belongs to the new product-only destination'
  );
  assert.equal(
    initialized.runtimeCaptures,
    undefined,
    'no source Runtime allocation or grants are adopted'
  );
  assert.equal(f.attached.length, 1);
  const task = JSON.parse(
    readFileSync(join(f.destination, 'tasks/TEST-imported/TEST-a.json'), 'utf8')
  ) as Record<string, unknown>;
  assert.equal(task.id, 'TEST-a');
  assert.deepEqual(task.blockedBy, ['TEST-b']);
  assert.equal((task.comments as { text: string }[])[0]!.text, 'Retain comment');
  assert.match(
    (task.comments as { taskRefs: { teamName: string }[] }[])[0]!.taskRefs[0]!.teamName,
    /^legacy-archive:[a-f0-9]{64}$/
  );
  assert.match(task.description as string, /legacy-archive%3A/);
  assert.equal((task.descriptionTaskRefs as { teamName: string }[])[0]!.teamName, 'TEST-imported');
  assert.equal(
    snapshot.files.find((file) => file.path === 'inboxes/user.json')!.disposition,
    'archive'
  );
  const importedInbox = JSON.parse(
    readFileSync(join(f.destination, 'teams/TEST-imported/inboxes/user.json'), 'utf8')
  ) as { messageId: string; taskRefs: { teamName: string }[] }[];
  assert.equal(importedInbox[0]!.messageId, 'TEST-old-message');
  assert.equal(importedInbox[0]!.taskRefs[0]!.teamName, 'TEST-imported');
  assert.ok(
    existsSync(
      join(f.destination, 'teams/TEST-imported/.host-owner/import/archive/team/inboxes/user.json')
    ),
    'the original inbox remains in the immutable import archive'
  );
  const importedPath = (task.attachments as { filePath: string }[])[0]!.filePath;
  assert.equal(
    importedPath,
    join(
      f.destination,
      'teams',
      'TEST-imported',
      '.host-owner',
      'import',
      'blobs',
      'attachments',
      'TEST-message',
      'TEST-blob--diagram.png'
    )
  );
  assert.equal(readFileSync(importedPath, 'utf8'), 'TEST-image');
  const reopened = new FileStoppedTeamImport(f.options);
  assert.deepEqual(
    reopened.readTaskAttachment(result.record.teamId, task, {
      taskId: 'TEST-a',
      attachmentId: 'TEST-blob',
      offset: 0,
    }),
    {
      attachment: { id: 'TEST-blob', filename: 'diagram.png', mimeType: 'image/png', size: 10 },
      sha256: createHash('sha256').update('TEST-image').digest('hex'),
      offset: 0,
      base64: Buffer.from('TEST-image').toString('base64'),
      nextOffset: null,
    }
  );
  assert.equal(
    f.origins[0]!.references.find((ref) => ref.taskId === 'TEST-external')!.target,
    'source-archive'
  );
  assert.deepEqual(f.importer.import('TEST-original-import', request, snapshot), result);
  assert.equal(f.importer.records('TEST-context').length, 1);
  const definition = f.attached[0]!,
    owner = createFilesystemTeamOwner({
      root: f.destination,
      binding: definition.binding,
      members: definition.members.map(({ memberId, name, role, settings }) => ({
        memberId,
        name,
        role,
        ...(settings === undefined ? {} : { settings }),
      })),
      savedSettings: definition.savedSettings!,
      grants: definition.grants.map(({ principalId, memberName, permissions }) => ({
        principalId,
        memberName,
        permissions,
      })),
    });
  assert.equal(owner.connect('TEST-human').readRoster().savedSettings!.skipPermissions, false);
  assert.deepEqual(readFileSync(f.path('tasks', 'TEST-a.json')), before);
});

test('stopped import retains only the empty legacy task lock anchor census', async (t) => {
  const f = fixture(t);
  const anchor = f.path('tasks', '.lock');
  writeFileSync(anchor, '');
  const originalTask = readFileSync(f.path('tasks', 'TEST-a.json'));
  const snapshot = await exportStoppedTeam(f.source);
  const metadata = { category: 'tasks', path: '.lock', size: 0, disposition: 'excluded' };
  assert.equal(snapshot.schemaVersion, 2);
  assert.deepEqual(
    snapshot.files.find((file) => file.category === 'tasks' && file.path === '.lock'),
    metadata
  );
  assert.deepEqual(validateStoppedSnapshot(snapshot), snapshot);
  const request = requestFor(snapshot);
  const staging = new FileStoppedSnapshotResolver({
    ...f.options,
    assertCurrent: f.options.assertWriter,
  });
  staging.stage(request, snapshot);
  const receipt = f.importer.import('TEST-lock-anchor', request, staging.read(request));
  assert.equal(receipt.phase, 'published');
  const source = JSON.parse(
    readFileSync(join(f.destination, 'teams/TEST-imported/.host-owner/import/source.json'), 'utf8')
  ) as { census: { category: string; path: string }[] };
  assert.deepEqual(
    source.census.find((file) => file.category === 'tasks' && file.path === '.lock'),
    metadata
  );
  assert.equal(
    existsSync(join(f.destination, 'teams/TEST-imported/.host-owner/import/archive/tasks/.lock')),
    false
  );
  assert.deepEqual(
    new FileStoppedTeamImport(f.options).lookup('TEST-lock-anchor', 'TEST-context'),
    receipt
  );
  assert.equal(f.captures(), 2);
  assert.equal(readFileSync(anchor, 'utf8'), '');
  assert.deepEqual(readFileSync(f.path('tasks', 'TEST-a.json')), originalTask);

  const malformed = structuredClone(snapshot);
  malformed.files.find((file) => file.category === 'tasks' && file.path === '.lock')!.size = 1;
  const { digest: _digest, ...body } = malformed;
  malformed.digest = digest(body);
  assert.throws(() => validateStoppedSnapshot(malformed), { code: 'hold' });
});

test('stopped import refuses nonempty anchors and actual task lock directories', async (t) => {
  for (const condition of ['nonempty', 'directory', 'active-list', 'active-task', 'late-list']) {
    const f = fixture(t);
    const anchor = f.path('tasks', '.lock');
    if (condition === 'directory') mkdirSync(anchor);
    else writeFileSync(anchor, condition === 'nonempty' ? 'TEST-unknown-owner' : '');
    if (condition === 'active-list') mkdirSync(f.path('tasks', '.lock.lock'));
    if (condition === 'active-task') mkdirSync(f.path('tasks', 'TEST-a.json.lock'));
    if (condition === 'late-list') {
      let descriptions = 0;
      f.source.describe = async () => {
        if (++descriptions === 2) mkdirSync(f.path('tasks', '.lock.lock'));
        return structuredClone(f.header);
      };
    }
    await assert.rejects(exportStoppedTeam(f.source), { code: 'hold' }, condition);
    assert.deepEqual(readdirSync(f.destination), []);
    assert.equal(existsSync(anchor), true);
  }
});

test('canonical Main source artifacts stay censused without transferring ownership or replay state', async (t) => {
  const f = fixture(t);
  const excluded = [
    '.agent-teams-owner.json',
    '.team-runtime-recovery/state.json',
    'cache/transcript-affinity/TEST%2Fworkspace.json',
  ];
  const marker = 'TEST-original-private-owner-runtime-cache';
  for (const path of excluded) {
    mkdirSync(join(f.path('team', path), '..'), { recursive: true });
    writeFileSync(f.path('team', path), JSON.stringify({ original: marker }));
  }
  const journal = 'comment-notification-journal.json.sqlite-fallback-replica';
  const journalBytes = JSON.stringify({
    schemaVersion: 1,
    state: 'clean',
    updatedAt: '2026-11-19T11:37:00.000Z',
    snapshot: { initialized: true, entries: [] },
  });
  writeFileSync(f.path('team', journal), journalBytes);
  const snapshot = await exportStoppedTeam(f.source);
  for (const path of excluded) {
    const file = snapshot.files.find((entry) => entry.category === 'team' && entry.path === path)!;
    assert.equal(file.disposition, 'excluded');
    assert.equal(file.base64, undefined);
    assert.ok(file.size > 0);
    assert.deepEqual(Object.keys(file).sort(), ['category', 'disposition', 'path', 'size']);
  }
  assert.equal(JSON.stringify(snapshot).includes(marker), false);
  const history = snapshot.files.find(
    (entry) => entry.category === 'team' && entry.path === journal
  )!;
  assert.equal(history.disposition, 'archive');
  assert.equal(Buffer.from(history.base64!, 'base64').toString(), journalBytes);
  assert.deepEqual(validateStoppedSnapshot(snapshot), snapshot);
  const result = f.importer.import('TEST-canonical-source-import', requestFor(snapshot), snapshot);
  assert.equal(result.phase, 'published');
  for (const path of [...excluded, journal])
    assert.equal(existsSync(join(f.destination, 'teams/TEST-imported', path)), false);
  assert.equal(
    readFileSync(
      join(f.destination, 'teams/TEST-imported/.host-owner/import/archive/team', journal),
      'utf8'
    ),
    journalBytes
  );
  const state = JSON.parse(
    readFileSync(join(f.destination, 'teams/TEST-imported/.host-owner/state.json'), 'utf8')
  );
  assert.equal(state.runtimeNeverLaunched, true);
  assert.equal(state.runtimeCaptures, undefined);
});

test('unknown legacy team files and derived caches stay in the source and are not transported', async (t) => {
  // Owner decision 2026-12-18: an existing Team imports as it is; unknown files are not transported.
  for (const path of [
    '.agent-teams-owner.json.extra',
    '.team-runtime-recovery/other.json',
    'cache/other.json',
    'cache/transcript-affinity/nested/TEST.json',
    'cache/transcript-affinity/raw space.json',
    'cache/transcript-affinity/%ZZ.json',
    'comment-notification-journal.json.sqlite-fallback-replica.extra',
    'comment-notification-journal.json.pre-sqlite',
    'unsupported-product.dat',
  ]) {
    const f = fixture(t);
    mkdirSync(join(f.path('team', path), '..'), { recursive: true });
    writeFileSync(f.path('team', path), '{}');
    const snapshot = await exportStoppedTeam(f.source);
    const file = snapshot.files.find((entry) => entry.category === 'team' && entry.path === path);
    assert.equal(file?.disposition, 'excluded', path);
    assert.equal(file && 'base64' in file, false, path);
  }
});

test('active/UNKNOWN closure, source changes/corrupt bytes, missing required blob and caps refuse before destination publication', async (t) => {
  for (const condition of [
    'active',
    'corrupt',
    'blob',
    'cap',
    'changed',
    'symlink',
  ] as const) {
    const f = fixture(t);
    if (condition === 'active')
      (f.header.obligations as unknown as Record<string, string>).custody = 'unknown';
    if (condition === 'corrupt') writeFileSync(f.path('tasks', 'TEST-b.json'), '{');
    if (condition === 'blob') rmSync(f.path('attachments', 'TEST-message/TEST-blob--diagram.png'));
    if (condition === 'cap')
      truncateSync(f.path('history', 'TEST-source.jsonl'), STOPPED_IMPORT_LIMITS.fileBytes + 1);
    if (condition === 'symlink')
      symlinkSync(f.path('tasks', 'TEST-a.json'), f.path('tasks', 'TEST-symlink.json'));
    if (condition === 'changed') {
      let reads = 0;
      f.source.describe = async () => {
        if (++reads === 2) writeFileSync(f.path('tasks', 'TEST-b.json'), '{}');
        return structuredClone(f.header);
      };
    }
    await assert.rejects(exportStoppedTeam(f.source), () => true, condition);
    assert.deepEqual(readdirSync(f.destination), []);
  }
});

test('changed original import conflicts; damaged detached snapshot never publishes a handle', async (t) => {
  const f = fixture(t),
    snapshot = await exportStoppedTeam(f.source);
  const corrupt = structuredClone(snapshot);
  corrupt.files.find((file) => file.category === 'tasks')!.base64 =
    Buffer.from('{}').toString('base64');
  assert.throws(() =>
    f.importer.import(
      'TEST-bad',
      {
        contextId: 'TEST-context',
        sourceId: f.header.sourceId,
        snapshotDigest: snapshot.digest,
        teamName: 'TEST-imported',
      },
      corrupt
    )
  );
  assert.deepEqual(readdirSync(f.destination), []);
  const request = {
    contextId: 'TEST-context',
    sourceId: f.header.sourceId,
    snapshotDigest: snapshot.digest,
    teamName: 'TEST-imported',
  };
  f.importer.import('TEST-id', request, snapshot);
  assert.throws(() =>
    f.importer.import('TEST-id', { ...request, teamName: 'TEST-other' }, snapshot)
  );
  const changed = structuredClone(snapshot);
  changed.header.savedSettings.model = 'TEST-changed';
  const { digest: _digest, ...body } = changed;
  changed.digest = digest(body);
  assert.throws(() =>
    f.importer.import('TEST-id', { ...request, snapshotDigest: changed.digest }, changed)
  );
});

function requestFor(snapshot: Awaited<ReturnType<typeof exportStoppedTeam>>) {
  return {
    contextId: 'TEST-context',
    sourceId: snapshot.header.sourceId,
    snapshotDigest: snapshot.digest,
    teamName: 'TEST-imported',
  };
}

test('cold retry uses only original detached bytes; no source reread or unfinished auto-publication', async (t) => {
  const f = fixture(t),
    snapshot = await exportStoppedTeam(f.source);
  f.faults.attach = true;
  const held = f.importer.import('TEST-retry', requestFor(snapshot), snapshot);
  assert.equal(held.phase, 'held');
  assert.deepEqual(f.importer.records(), []);
  rmSync(f.sourceRoot, { recursive: true });
  const cold = new FileStoppedTeamImport(f.options);
  assert.deepEqual(cold.lookup('TEST-retry', 'TEST-context'), held);
  cold.attachPublished();
  assert.equal(f.attached.length, 0);
  f.faults.attach = false;
  const published = cold.retry('TEST-retry', 'TEST-context')!;
  assert.equal(published.phase, 'published');
  assert.deepEqual(published.record, held.record);
  // Desktop hides the legacy original by this link, so the receipt and the list must agree on it.
  assert.deepEqual(published.record.importedFrom, {
    sourceOwnerId: f.header.sourceOwnerId, teamName: f.header.sourceTeamName,
  });
  assert.deepEqual(cold.catalog().teams, [published.record]);
  assert.equal(f.captures(), 2);
  assert.deepEqual(cold.retry('TEST-retry', 'TEST-context'), published);
});

test('changed partial product and missing published owner remain held without overwrite/recreation', async (t) => {
  for (const phase of ['partial', 'published'] as const) {
    const f = fixture(t),
      snapshot = await exportStoppedTeam(f.source);
    f.faults.attach = phase === 'partial';
    f.importer.import('TEST-held', requestFor(snapshot), snapshot);
    const path = join(
      f.destination,
      phase === 'partial'
        ? 'tasks/TEST-imported/TEST-a.json'
        : 'teams/TEST-imported/.host-owner/state.json'
    );
    if (phase === 'partial') writeFileSync(path, 'TEST-foreign-bytes');
    else rmSync(path);
    f.faults.attach = false;
    const cold = new FileStoppedTeamImport(f.options);
    assert.equal(cold.retry('TEST-held', 'TEST-context')!.phase, 'held');
    assert.equal(cold.lookup('TEST-held', 'TEST-context')!.phase, 'held');
    assert.deepEqual(cold.records(), []);
    assert.equal(cold.catalog().held.length, 1);
    if (phase === 'partial') assert.equal(readFileSync(path, 'utf8'), 'TEST-foreign-bytes');
    else assert.throws(() => readFileSync(path), { code: 'ENOENT' });
  }
});

test('a published verdict observes each shared parent once and refuses a loss inside it by its closing check', async (t) => {
  const f = fixture(t), snapshot = await exportStoppedTeam(f.source);
  assert.equal(f.importer.import('TEST-cost', requestFor(snapshot), snapshot).phase, 'published');
  const team = join(f.destination, 'teams/TEST-imported'), owner = join(team, '.host-owner');
  const imported = join(owner, 'import'), moved = join(owner, 'TEST-moved-import');
  const state = join(owner, 'state.json');
  const cold = new FileStoppedTeamImport(f.options);
  assert.equal(cold.catalog().teams.length, 1);
  const lstats = new Map<string, number>();
  let swap = false;
  const lstat = fs.lstatSync, open = fs.openSync;
  const mocks = [
    t.mock.method(fs, 'lstatSync', (...args: Parameters<typeof fs.lstatSync>) => {
      if (typeof args[0] === 'string') lstats.set(args[0], (lstats.get(args[0]) ?? 0) + 1);
      return lstat(...args);
    }),
    t.mock.method(fs, 'openSync', (...args: Parameters<typeof fs.openSync>) => {
      if (swap && args[0] === state) {
        // After the opening check of every parent: the origin file stays readable through the alias.
        swap = false;
        renameSync(imported, moved);
        symlinkSync(moved, imported, process.platform === 'win32' ? 'junction' : 'dir');
      }
      return open(...args);
    }),
  ];
  syncBuiltinESMExports();
  try {
    assert.equal(cold.catalog().teams.length, 1);
    for (const parent of [team, owner, imported])
      assert.equal(lstats.get(parent), 2, 'each shared parent: one opening and one closing check');
    swap = true;
    const catalog = cold.catalog();
    assert.equal(swap, false, 'the parent was replaced inside the verdict');
    assert.deepEqual(catalog.teams, [], 'the closing check refuses the replaced parent');
    assert.equal(catalog.held.length, 1);
  } finally {
    for (const mock of mocks) mock.mock.restore();
    syncBuiltinESMExports();
    if (existsSync(moved)) {
      rmSync(imported, { force: true, recursive: false });
      renameSync(moved, imported);
    }
  }
  assert.equal(cold.catalog().teams.length, 1, 'a refusal is never kept');
});

test('a broken import record is held alone, an unreadable one moves aside, and a rewritten record is verified again', async (t) => {
  const f = fixture(t),
    snapshot = await exportStoppedTeam(f.source);
  const published = f.importer.import('TEST-good', requestFor(snapshot), snapshot);
  assert.equal(published.phase, 'published');
  const imports = join(f.destination, '.host-team-registry', 'imports');
  const goodPath = join(imports, `${digest('TEST-good')}.json`);
  const good = JSON.parse(readFileSync(goodPath, 'utf8'));
  const brokenRecord = { ...good.record, teamId: 'TEST-broken-id', teamName: 'TEST-broken' };
  writeFileSync(join(imports, `${digest('TEST-broken')}.json`),
    JSON.stringify({ ...good, commandId: 'TEST-broken', record: brokenRecord }));
  const garbageName = digest('TEST-garbage'), garbageBytes = '{ TEST not json';
  writeFileSync(join(imports, `${garbageName}.json`), garbageBytes);
  const host = new FileStoppedTeamImport(f.options);
  for (let pass = 0; pass < 2; pass++) {
    const catalog = host.catalog();
    assert.deepEqual(catalog.teams.map((row) => row.teamName), ['TEST-imported']);
    assert.deepEqual(catalog.held.map((row) => row.record.teamName), ['TEST-broken']);
  }
  // A record without a readable name never blocks the others: its bytes move aside unchanged.
  const aside = join(imports, '.unreadable');
  const sha = createHash('sha256').update(garbageBytes).digest('hex');
  assert.deepEqual(readdirSync(aside), [`${garbageName}.${sha}.json`]);
  assert.equal(readFileSync(join(aside, `${garbageName}.${sha}.json`), 'utf8'), garbageBytes);
  assert.equal(existsSync(join(imports, `${garbageName}.json`)), false);
  assert.equal(host.listImports('TEST-context', 'TEST-imported').length, 1);
  assert.equal(host.import('TEST-new', { ...requestFor(snapshot), teamName: 'TEST-new' }, snapshot).phase, 'published');
  // A new name next to a broken record still sees its registry claim.
  assert.throws(
    () => host.import('TEST-claim-broken', { ...requestFor(snapshot), teamName: 'TEST-broken' }, snapshot),
    { code: 'conflict' });
  // A record rewritten in place (same inode, same size) is verified again, never served from the summary.
  const sameInode = readFileSync(goodPath, 'utf8');
  const inode = statSync(goodPath).ino;
  host.catalog();
  const tampered = sameInode.replace(/("fingerprint"\s*:\s*")(.)/, (_all, head: string, first: string) =>
    head + (first === '0' ? '1' : '0'));
  assert.notEqual(tampered, sameInode);
  assert.equal(tampered.length, sameInode.length);
  writeFileSync(goodPath, tampered);
  assert.equal(statSync(goodPath).ino, inode);
  assert.deepEqual(host.catalog().teams.map((row) => row.teamName), ['TEST-new']);
  writeFileSync(goodPath, sameInode);
  assert.deepEqual(host.catalog().teams.map((row) => row.teamName).sort(), ['TEST-imported', 'TEST-new']);
  // Rewriting a verified record replaces its file; the cached summary is never trusted for it.
  const replacement = join(f.destination, 'TEST-replacement.json');
  writeFileSync(replacement, JSON.stringify({ ...good, fingerprint: 'TEST-tampered' }));
  renameSync(replacement, goodPath);
  assert.deepEqual(host.catalog().teams.map((row) => row.teamName), ['TEST-new']);
  assert.deepEqual(host.catalog().held.map((row) => row.record.teamName).sort(), ['TEST-broken', 'TEST-imported']);
});

test('detached reference-map tampering, admission collision and capability refusal happen before intent/product writes', async (t) => {
  for (const condition of ['reference', 'collision', 'capability'] as const) {
    const f = fixture(t),
      snapshot = await exportStoppedTeam(f.source);
    if (condition === 'reference') {
      snapshot.references.find((ref) => ref.target === 'source-archive')!.target = 'internal';
      const { digest: _digest, ...body } = snapshot;
      snapshot.digest = digest(body);
    }
    if (condition === 'collision')
      f.options.existingRecords = () => [{ teamName: 'TEST-imported' } as never];
    if (condition === 'capability')
      f.options.validateConfiguration = () => {
        throw new Error('TEST-unsupported');
      };
    assert.throws(() => f.importer.import('TEST-no-intent', requestFor(snapshot), snapshot));
    assert.equal(f.importer.lookup('TEST-no-intent', 'TEST-context'), null);
    assert.deepEqual(f.importer.catalog(), { teams: [], held: [] });
    assert.throws(() => readFileSync(join(f.destination, 'teams/TEST-imported/config.json')), {
      code: 'ENOENT',
    });
  }
});

test('registry reserves published and held imports across contexts without weakening fresh create', async (t) => {
  const f = fixture(t),
    snapshot = await exportStoppedTeam(f.source);
  f.faults.attach = true;
  const imported = f.importer.import('TEST-claim', requestFor(snapshot), snapshot);
  const registry = new TeamRegistry({
    ownerId: 'TEST-host-owner',
    profileId: 'TEST-profile',
    principalId: 'TEST-human',
    contextIds: ['TEST-context', 'TEST-other-context'],
    staticTeams: [],
    store: {
      readAll: () => [],
      write: () => assert.fail('must refuse before creation intent'),
      fenced: (action) => action(),
    },
    assertWriter() {},
    admit() {
      assert.fail('fresh import collision must refuse');
    },
    attach() {
      assert.fail('no attachment');
    },
    additionalCatalog: () => f.importer.catalog(),
  });
  assert.deepEqual(registry.list('TEST-context').held, [
    { commandId: imported.commandId, phase: imported.phase, record: imported.record },
  ]);
  assert.deepEqual(registry.list('TEST-other-context'), { teams: [], held: [] });
  assert.throws(() =>
    registry.create('TEST-collision', {
      contextId: 'TEST-other-context',
      teamName: 'TEST-imported',
      savedSettings: snapshot.header.savedSettings,
      members: [],
    })
  );
});

test('private immutable snapshot transfer and finite original lookup survive loss of staging/source after publication', async (t) => {
  const f = fixture(t),
    snapshot = await exportStoppedTeam(f.source),
    request = requestFor(snapshot);
  const snapshots = new FileStoppedSnapshotResolver({
    ...f.options,
    assertCurrent: f.options.assertWriter,
  });
  assert.deepEqual(snapshots.stage(request, snapshot), {
    sourceId: request.sourceId,
    snapshotDigest: request.snapshotDigest,
  });
  assert.deepEqual(snapshots.read(request), snapshot);
  assert.deepEqual(snapshots.stage(request, snapshot), {
    sourceId: request.sourceId,
    snapshotDigest: request.snapshotDigest,
  });
  assert.throws(() => snapshots.stage({ ...request, path: '/TEST/renderer-path' }, snapshot));
  const routes = stoppedTeamImportRoutes(f.importer, snapshots);
  const result = routes.publish('TEST-finite-import', request);
  assert.equal(result.phase, 'published');
  assert.deepEqual(result.source, {
    sourceId: request.sourceId,
    snapshotDigest: request.snapshotDigest,
    sourceTeamName: snapshot.header.sourceTeamName,
  });
  assert.deepEqual(routes.lookup('TEST-finite-import', { contextId: 'TEST-context' }), result);
  rmSync(join(f.destination, '.host-team-registry/snapshots'), { recursive: true });
  rmSync(f.sourceRoot, { recursive: true });
  assert.deepEqual(routes.publish('TEST-finite-import', request), result);
  assert.throws(() =>
    routes.retry('TEST-finite-import', { ...request, sourceId: 'TEST-other-source' })
  );
  assert.equal(routes.lookup('TEST-missing', { contextId: 'TEST-context' }), null);
  const origin = f.importer.readOrigin(result.record.teamId, 'TEST-context')!;
  assert.equal(origin.sourceOwnerId, 'TEST-legacy-owner');
  assert.equal(
    origin.references.find((ref) => ref.taskId === 'TEST-b')!.canonicalTeamName,
    'TEST-imported'
  );
  assert.match(
    origin.references.find((ref) => ref.taskId === 'TEST-external')!.canonicalTeamName,
    /^legacy-archive:[a-f0-9]{64}$/
  );
});

test('staging refuses symlink custody and altered detached map before a product namespace exists', async (t) => {
  const f = fixture(t),
    snapshot = await exportStoppedTeam(f.source),
    request = requestFor(snapshot);
  symlinkSync(f.sourceRoot, join(f.destination, '.host-team-registry'));
  const snapshots = new FileStoppedSnapshotResolver({
    ...f.options,
    assertCurrent: f.options.assertWriter,
  });
  assert.throws(() => snapshots.stage(request, snapshot));
  assert.throws(() => readFileSync(join(f.destination, 'teams/TEST-imported/config.json')), {
    code: 'ENOENT',
  });
  assert.equal(readdirSync(f.sourceRoot).includes('snapshots'), false);
});

test('import publication requires the exact new-owner bootstrap proof and never repairs missing proof on retry', async (t) => {
  const f = fixture(t),
    snapshot = await exportStoppedTeam(f.source);
  const teamName = 'TEST-bootstrap-proof';
  const marker = join(f.destination, 'teams', teamName, '.host-owner/state.json');
  let corrupted = false,
    attached = false;
  const importer = new FileStoppedTeamImport({
    ...f.options,
    assertWriter() {
      if (corrupted || !existsSync(marker)) return;
      const state = JSON.parse(readFileSync(marker, 'utf8')) as Record<string, unknown>;
      if (state.ready !== true) return;
      assert.equal(
        state.runtimeNeverLaunched,
        true,
        'the newly initialized owner carries its own creation proof'
      );
      delete state.runtimeNeverLaunched;
      writeFileSync(marker, JSON.stringify(state));
      corrupted = true;
    },
    attach() {
      attached = true;
    },
  });
  const receipt = importer.import(
    'TEST-bootstrap-proof-command',
    {
      contextId: 'TEST-context',
      sourceId: snapshot.header.sourceId,
      snapshotDigest: snapshot.digest,
      teamName,
    },
    snapshot
  );
  assert.equal(corrupted, true, 'fault lands after owner initialization and before publication');
  assert.equal(receipt.phase, 'held');
  assert.equal(attached, false, 'missing creation proof never publishes or attaches');
  const originalState = readFileSync(marker, 'utf8');
  assert.deepEqual(importer.retry('TEST-bootstrap-proof-command', 'TEST-context'), receipt);
  assert.equal(
    readFileSync(marker, 'utf8'),
    originalState,
    'retry never manufactures the missing proof or resets grants'
  );
});

test('fresh excluded metadata stays private through actual staging, intent and published census', async (t) => {
  const f = fixture(t);
  const secret = readFileSync(f.path('team', 'auth.json'));
  const secretHash = createHash('sha256').update(secret).digest('hex');
  const snapshot = await exportStoppedTeam(f.source);
  const request = requestFor(snapshot);
  const snapshots = new FileStoppedSnapshotResolver({
    ...f.options,
    assertCurrent: f.options.assertWriter,
  });
  snapshots.stage(request, snapshot);
  const staging = join(f.destination, '.host-team-registry/snapshots');
  const names = readdirSync(staging);
  assert.equal(names.length, 1);
  const stagedText = readFileSync(join(staging, names[0]!), 'utf8');
  const staged = JSON.parse(stagedText) as { snapshot: { files: Record<string, unknown>[] } };
  const commandId = 'TEST-excluded-metadata';
  const receipt = f.importer.import(commandId, request, snapshots.read(request));
  assert.equal(receipt.phase, 'published');
  const intentText = readFileSync(
    join(f.destination, '.host-team-registry/imports', digest(commandId) + '.json'),
    'utf8'
  );
  const intent = JSON.parse(intentText) as { snapshot: { files: Record<string, unknown>[] } };
  const censusText = readFileSync(
    join(f.destination, 'teams/TEST-imported/.host-owner/import/source.json'),
    'utf8'
  );
  const census = JSON.parse(censusText) as { census: Record<string, unknown>[] };
  const expected = {
    category: 'team',
    path: 'auth.json',
    size: secret.length,
    disposition: 'excluded',
  };
  for (const [name, text, rows] of [
    ['staging', stagedText, staged.snapshot.files],
    ['intent', intentText, intent.snapshot.files],
    ['published census', censusText, census.census],
  ] as const) {
    // This is the meaningful original-exporter RED: real persisted metadata carried this hash.
    assert.equal(text.includes(secretHash), false, name + ' retained an excluded-content verifier');
    assert.equal(text.includes(secret.toString('utf8')), false, name + ' retained excluded bytes');
    assert.deepEqual(
      rows.find((row) => row.category === 'team' && row.path === 'auth.json'),
      expected
    );
  }
  assert.equal(snapshot.schemaVersion, 2);
  assert.deepEqual(
    snapshot.files.find((row) => row.category === 'team' && row.path === 'auth.json'),
    expected
  );
  assert.equal(existsSync(join(f.destination, 'teams/TEST-imported/auth.json')), false);
  assert.deepEqual(
    new FileStoppedSnapshotResolver({
      ...f.options,
      assertCurrent: f.options.assertWriter,
    }).read(request),
    snapshot
  );
  assert.deepEqual(new FileStoppedTeamImport(f.options).lookup(commandId, 'TEST-context'), receipt);
  assert.deepEqual(readFileSync(f.path('team', 'auth.json')), secret);
});

test('independent equal-size excluded changes do not change fresh transported snapshot identity', async (t) => {
  const f = fixture(t);
  const first = await exportStoppedTeam(f.source);
  const before = readFileSync(f.path('team', 'auth.json'));
  const after = Buffer.from(
    before.toString('utf8').replace('TEST-secret-never-copy', 'TEST-secret-never-copz')
  );
  assert.equal(after.length, before.length);
  assert.notDeepEqual(after, before);
  writeFileSync(f.path('team', 'auth.json'), after);
  const second = await exportStoppedTeam(f.source);
  assert.equal(first.schemaVersion, 2);
  assert.deepEqual(second, first);
  assert.equal(f.captures(), 4);
  assert.deepEqual(readdirSync(f.destination), []);
});

test('equal-size excluded mutation inside the original fenced export remains a refusal', async (t) => {
  const f = fixture(t);
  const before = readFileSync(f.path('team', 'auth.json'));
  const after = Buffer.from(
    before.toString('utf8').replace('TEST-secret-never-copy', 'TEST-secret-never-copz')
  );
  assert.equal(after.length, before.length);
  assert.notDeepEqual(after, before);
  let descriptions = 0;
  f.source.describe = async () => {
    if (++descriptions === 2) writeFileSync(f.path('team', 'auth.json'), after);
    return structuredClone(f.header);
  };
  await assert.rejects(exportStoppedTeam(f.source), { code: 'hold' });
  assert.equal(descriptions, 2);
  assert.deepEqual(readdirSync(f.destination), []);
});

test('strict fresh snapshot metadata rejects alternate verifiers and malformed copied authority', async (t) => {
  const f = fixture(t);
  const snapshot = await exportStoppedTeam(f.source);
  assert.equal(snapshot.schemaVersion, 2);
  const secret = readFileSync(f.path('team', 'auth.json'));
  const secretHash = createHash('sha256').update(secret).digest('hex');
  const snapshots = new FileStoppedSnapshotResolver({
    ...f.options,
    assertCurrent: f.options.assertWriter,
  });
  type Row = Record<string, unknown>;
  type Mutation = { name: string; change(raw: Row, excluded: Row, copied: Row): void };
  const cases: Mutation[] = [
    {
      name: 'real excluded verifier',
      change(_raw, file) {
        file.sha256 = secretHash;
      },
    },
    {
      name: 'synthetic excluded verifier',
      change(_raw, file) {
        file.sha256 = '0'.repeat(64);
      },
    },
    {
      name: 'own undefined verifier',
      change(_raw, file) {
        file.sha256 = undefined;
      },
    },
    {
      name: 'excluded bytes',
      change(_raw, file) {
        file.base64 = secret.toString('base64');
      },
    },
    {
      name: 'alternate excluded verifier',
      change(_raw, file) {
        file.checksum = secretHash;
      },
    },
    {
      name: 'root verifier',
      change(raw) {
        raw.checksum = secretHash;
      },
    },
    {
      name: 'root-row verifier',
      change(raw) {
        (raw.roots as Row[])[0]!.checksum = secretHash;
      },
    },
    {
      name: 'blob-row verifier',
      change(raw) {
        (raw.blobs as Row[])[0]!.checksum = secretHash;
      },
    },
    {
      name: 'reference-row verifier',
      change(raw) {
        (raw.references as Row[])[0]!.checksum = secretHash;
      },
    },
    {
      name: 'copied-row verifier',
      change(_raw, _file, copied) {
        copied.checksum = secretHash;
      },
    },
    {
      name: 'missing copied checksum',
      change(_raw, _file, copied) {
        delete copied.sha256;
      },
    },
    {
      name: 'missing copied bytes',
      change(_raw, _file, copied) {
        delete copied.base64;
      },
    },
    {
      name: 'changed copied bytes',
      change(_raw, _file, copied) {
        copied.base64 = Buffer.from('TEST-corrupt').toString('base64');
      },
    },
    {
      name: 'unknown version',
      change(raw) {
        raw.schemaVersion = 99;
      },
    },
    {
      name: 'V2 rows relabelled V1',
      change(raw) {
        raw.schemaVersion = 1;
      },
    },
    {
      name: 'excluded file relabelled archive',
      change(_raw, file) {
        file.disposition = 'archive';
        file.sha256 = secretHash;
        file.base64 = secret.toString('base64');
      },
    },
  ];
  for (const [index, mutation] of cases.entries()) {
    const raw = structuredClone(snapshot) as unknown as Row;
    const files = raw.files as Row[];
    const excluded = files.find((file) => file.category === 'team' && file.path === 'auth.json')!;
    const copied = files.find((file) => file.disposition !== 'excluded')!;
    mutation.change(raw, excluded, copied);
    const { digest: _previous, ...body } = raw;
    raw.digest = digest(body);
    const changed = raw as unknown as Awaited<ReturnType<typeof exportStoppedTeam>>;
    const request = requestFor(changed);
    assert.throws(() => validateStoppedSnapshot(changed), { code: 'hold' }, mutation.name);
    assert.throws(() => snapshots.stage(request, changed), { code: 'hold' }, mutation.name);
    assert.throws(
      () => f.importer.import('TEST-strict-v2-' + index, request, changed),
      { code: 'hold' },
      mutation.name
    );
    assert.deepEqual(readdirSync(f.destination), [], mutation.name);
  }
});

test('V2 root identity rejects a digest-valid array before staging or import', async (t) => {
  const f = fixture(t);
  const snapshot = await exportStoppedTeam(f.source);
  assert.equal(snapshot.schemaVersion, 2);
  const raw = structuredClone(snapshot) as unknown as Record<string, unknown>;
  const roots = raw.roots as Record<string, unknown>[];
  assert.equal(typeof roots[0]!.identity, 'string');
  roots[0]!.identity = [roots[0]!.identity];
  const { digest: _previous, ...body } = raw;
  raw.digest = digest(body);
  const malformed = raw as unknown as typeof snapshot;
  const request = requestFor(malformed);
  const snapshots = new FileStoppedSnapshotResolver({
    ...f.options,
    assertCurrent: f.options.assertWriter,
  });
  assert.throws(() => validateStoppedSnapshot(malformed), { code: 'hold' });
  assert.throws(() => snapshots.stage(request, malformed), { code: 'hold' });
  assert.throws(() => f.importer.import('TEST-v2-array-root-identity', request, malformed), {
    code: 'hold',
  });
  assert.deepEqual(readdirSync(f.destination), []);
});

// Genuine V1 capture: pristine 617b15d65e3d1e40d94ee3470eb5fc8399836b68, Node 24.21.0.
// Original source removed before capture output; exact exported JSON SHA256 3a85867873246991dd7de7c4f63edb3e81730c4682643626c3d77dac2d4ed106.
const stoppedSnapshotV1Original = {
  json: '{"schemaVersion":1,"header":{"sourceOwnerId":"TEST-legacy-owner","sourceId":"TEST-source","sourceTeamName":"TEST-old-team","sourceRevision":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","savedSettings":{"cwd":"/TEST/workspace","model":"TEST-model","fastMode":"off","syncModelsWithLead":false,"skipPermissions":false},"members":[{"memberId":"TEST-lead","name":"captain","role":"lead","settings":{"model":"TEST-model"}}],"obligations":{"launch":"released","bootstrap":"released","lane":"released","session":"released","stop":"released","command":"released","delivery":"released","custody":"released","background":"released"},"gaps":[]},"roots":[{"category":"team","exists":true,"identity":"94cab3a835dc52b2aa37a1df07e4fc70ff7eac7442925ce3578d1b48c27a2590"},{"category":"tasks","exists":true,"identity":"1f2b5999658c30fe3e13632b8fd303c4f39e4fbe2e843248a2d822a580e53a66"},{"category":"attachments","exists":true,"identity":"5239151f5a5dc6175d3eab2b2654415bb9652a9e5a18252d11b9da5bbbe0da1b"},{"category":"task-attachments","exists":true,"identity":"cc0753e7269f37d02ffd275612d5c78d8397a0deb07fba7169b08cb4a31cf51f"},{"category":"history","exists":true,"identity":"02576b3dae3cf2763f0dbf83ec0bc99e8b8f8a26a1a24fb3d7ecca65b9bd35dc"},{"category":"evidence","exists":true,"identity":"cabcfa005fa7fb80984881a70007520e3852596fba011effd40da705e70c2adb"}],"files":[{"category":"team","path":"auth.json","sha256":"be05e9cbeac1442d74f4b5636b4853a9de1894de365faa6ea2aeca0f2989b1c7","size":43,"disposition":"excluded"},{"category":"team","path":"config.json","sha256":"9d4634d511bbe33666e23ee91a29ff68b04518d49b359497ba5cd67f6589f301","size":55,"disposition":"archive","base64":"eyJuYW1lIjoiVEVTVC1vbGQtdGVhbSIsIm1lbWJlcnMiOlt7Im5hbWUiOiJjYXB0YWluIn1dfQ=="}],"references":[],"blobs":[],"digest":"b79259ede0bf4b3283498e02b959119fb1b6015e4597f6b7f439a4688f9e679f"}',
  digest: 'b79259ede0bf4b3283498e02b959119fb1b6015e4597f6b7f439a4688f9e679f',
} as const;

function assertRetainedStoppedV1Compatibility(
  t: TestContext,
  original: Readonly<{ json: string; digest: string }>
): void {
  const parsed = JSON.parse(original.json) as Parameters<typeof validateStoppedSnapshot>[0];
  assert.equal(parsed.schemaVersion, 1);
  const snapshot = validateStoppedSnapshot(parsed);
  assert.equal(snapshot.schemaVersion, 1);
  assert.equal(snapshot.digest, original.digest);
  assert.equal(JSON.stringify(snapshot), original.json);
  assert.deepEqual(
    snapshot.roots.map((root) => root.category),
    importCategories
  );
  assert.ok(snapshot.roots.every((root) => root.exists));
  assert.deepEqual(
    snapshot.files.map((file) => file.category + '/' + file.path),
    ['team/auth.json', 'team/config.json']
  );
  assert.deepEqual(snapshot.blobs, []);
  assert.deepEqual(snapshot.references, []);
  const excluded = snapshot.files[0]!;
  assert.equal(excluded.disposition, 'excluded');
  assert.match(excluded.sha256!, /^[a-f0-9]{64}$/);
  assert.equal(Object.hasOwn(excluded, 'base64'), false);
  const originalConfig = Buffer.from(snapshot.files[1]!.base64!, 'base64');
  assert.equal(
    originalConfig.toString('utf8'),
    '{"name":"TEST-old-team","members":[{"name":"captain"}]}'
  );

  // Existing fixture supplies destination authority and an actual attach fault.
  // Its source is a decoy: no export/describe is allowed in this compatibility test.
  // The real baseline source was already removed by the capture script.
  const f = fixture(t);
  const request = requestFor(snapshot);
  const commandId = 'TEST-retained-v1-original-import';
  const authority = { ...f.options, assertCurrent: f.options.assertWriter };
  const staged = new FileStoppedSnapshotResolver(authority);
  const sourceIdentity = {
    sourceId: request.sourceId,
    snapshotDigest: original.digest,
  };
  assert.deepEqual(staged.stage(request, snapshot), sourceIdentity);
  const stagingDirectory = join(f.destination, '.host-team-registry', 'snapshots');
  const key = {
    ownerId: f.options.ownerId,
    profileId: f.options.profileId,
    principalId: f.options.principalId,
    contextId: request.contextId,
    sourceId: request.sourceId,
    snapshotDigest: request.snapshotDigest,
  };
  const stagePath = join(stagingDirectory, digest(key) + '.json');
  const stageBytes = readFileSync(stagePath);
  assert.deepEqual(stageBytes, Buffer.from(JSON.stringify({ key, snapshot })));
  const coldStaged = new FileStoppedSnapshotResolver(authority);
  assert.equal(JSON.stringify(coldStaged.read(request)), original.json);
  assert.deepEqual(coldStaged.stage(request, snapshot), sourceIdentity);
  assert.deepEqual(readFileSync(stagePath), stageBytes);

  f.faults.attach = true;
  const initialRoutes = stoppedTeamImportRoutes(f.importer, coldStaged);
  const held = initialRoutes.publish(commandId, request);
  assert.equal(held.phase, 'held');
  assert.equal(held.commandId, commandId);
  assert.deepEqual(held.source, { ...sourceIdentity, sourceTeamName: snapshot.header.sourceTeamName });
  assert.deepEqual(f.importer.records(), []);
  assert.equal(f.attached.length, 0);
  const intentPath = join(
    f.destination,
    '.host-team-registry',
    'imports',
    digest(commandId) + '.json'
  );
  const readIntent = (): Record<string, unknown> => {
    const value: unknown = JSON.parse(readFileSync(intentPath, 'utf8'));
    assert.ok(value && typeof value === 'object' && !Array.isArray(value));
    return value as Record<string, unknown>;
  };
  const heldIntentBytes = readFileSync(intentPath);
  const heldIntent = readIntent();
  assert.equal(heldIntent.schemaVersion, 2);
  // Proves this is the deliberate real attach failure after installation,
  // rather than an unrelated earlier failure that happened to return held.
  assert.equal(heldIntent.phase, 'installed');
  assert.equal(heldIntent.commandId, commandId);
  assert.equal(JSON.stringify(heldIntent.snapshot), original.json);
  assert.deepEqual(heldIntent.request, request);
  // The link to the legacy original is added on read; stored records keep their bytes.
  const { importedFrom, ...storedRecord } = held.record;
  assert.deepEqual(heldIntent.record, storedRecord);
  assert.deepEqual(importedFrom, { sourceOwnerId: snapshot.header.sourceOwnerId,
    teamName: snapshot.header.sourceTeamName });
  assert.match(String(heldIntent.fingerprint), /^[a-f0-9]{64}$/);

  const censusPath = join(
    f.destination,
    'teams',
    request.teamName,
    '.host-owner',
    'import',
    'source.json'
  );
  const censusBytes = readFileSync(censusPath);
  const census = JSON.parse(censusBytes.toString('utf8')) as {
    schemaVersion: unknown;
    snapshotDigest: unknown;
    census: unknown;
  };
  assert.equal(census.schemaVersion, 1);
  assert.equal(census.snapshotDigest, original.digest);
  assert.deepEqual(
    census.census,
    snapshot.files.map(({ base64: _base64, ...file }) => file)
  );
  const archiveConfigPath = join(
    f.destination,
    'teams',
    request.teamName,
    '.host-owner',
    'import',
    'archive',
    'team',
    'config.json'
  );
  assert.deepEqual(readFileSync(archiveConfigPath), originalConfig);
  assert.equal(existsSync(join(f.destination, 'teams', request.teamName, 'auth.json')), false);
  assert.equal(
    existsSync(
      join(
        f.destination,
        'teams',
        request.teamName,
        '.host-owner',
        'import',
        'archive',
        'team',
        'auth.json'
      )
    ),
    false
  );

  rmSync(stagingDirectory, { recursive: true });
  rmSync(f.sourceRoot, { recursive: true });
  const cold = new FileStoppedTeamImport(f.options);
  const missingStage = new FileStoppedSnapshotResolver(authority);
  assert.throws(() => missingStage.read(request), { code: 'hold' });
  const coldRoutes = stoppedTeamImportRoutes(cold, missingStage);
  assert.deepEqual(cold.lookup(commandId, request.contextId), held);
  assert.deepEqual(coldRoutes.lookup(commandId, { contextId: request.contextId }), held);
  assert.deepEqual(coldRoutes.lookup(commandId, request), held);
  cold.attachPublished();
  assert.equal(f.attached.length, 0);
  assert.deepEqual(readFileSync(intentPath), heldIntentBytes);
  assert.deepEqual(readFileSync(censusPath), censusBytes);

  f.faults.attach = false;
  const published = coldRoutes.retry(commandId, request);
  assert.deepEqual(published, { ...held, phase: 'published' });
  assert.equal(f.attached.length, 1);
  const publishedIntent = readIntent();
  assert.equal(JSON.stringify(publishedIntent.snapshot), original.json);
  assert.deepEqual(publishedIntent, { ...heldIntent, phase: 'published' });
  assert.deepEqual(readFileSync(censusPath), censusBytes);
  assert.deepEqual(readFileSync(archiveConfigPath), originalConfig);
  assert.equal(
    cold.readOrigin(held.record.teamId, request.contextId)!.snapshotDigest,
    original.digest
  );

  const publishedIntentBytes = readFileSync(intentPath);
  const reopened = new FileStoppedTeamImport(f.options);
  const originalRoutes = stoppedTeamImportRoutes(
    reopened,
    new FileStoppedSnapshotResolver(authority)
  );
  assert.deepEqual(originalRoutes.lookup(commandId, request), published);
  assert.deepEqual(originalRoutes.publish(commandId, request), published);
  assert.deepEqual(originalRoutes.retry(commandId, request), published);
  assert.throws(
    () =>
      originalRoutes.publish(commandId, {
        ...request,
        teamName: 'TEST-changed-v1-import',
      }),
    { code: 'conflict' }
  );
  assert.deepEqual(readFileSync(intentPath), publishedIntentBytes);
  assert.deepEqual(readFileSync(censusPath), censusBytes);
  assert.equal(JSON.stringify(readIntent().snapshot), original.json);
  assert.equal(existsSync(stagingDirectory), false);
  assert.equal(existsSync(f.sourceRoot), false);
  assert.equal(existsSync(join(f.destination, 'teams', 'TEST-changed-v1-import')), false);
  assert.equal(f.captures(), 0);
}

test('retained V1 bytes survive stage/cold held retry without source or staging', (t) => {
  assertRetainedStoppedV1Compatibility(t, stoppedSnapshotV1Original);
});

// Actual manifests produced by unchanged FileStoppedTeamImport.ts from 5202db02f7062b59a204e7e15c5288a557a0d643
// (source blob d8fa3540a2e1d999aca96e04284d2876d527d991), using compatible current compiled helpers.
// Captured after an actual attach failure/retry; the original source was then removed.
// The private intent version is independent of the detached snapshot version.
const retainedImportBeforeInboxProjection = String.raw`{
  "schemaVersion": 1,
  "ownerId": "TEST-host-owner",
  "profileId": "TEST-profile",
  "principalId": "TEST-human",
  "commandId": "TEST-before-inbox-projection",
  "fingerprint": "267d493d3320895725a436b3024e5d34920bd297fd0041a05492771bb3d0f348",
  "request": {
    "contextId": "TEST-context",
    "sourceId": "TEST-source",
    "snapshotDigest": "5f8b3d298f167fe9be33559ce9e45965d60ddfd760bd30d28f45bec4d32f6b2c",
    "teamName": "TEST-imported"
  },
  "snapshot": {
    "schemaVersion": 2,
    "header": {
      "sourceOwnerId": "TEST-legacy-owner",
      "sourceId": "TEST-source",
      "sourceTeamName": "TEST-before-projection",
      "sourceRevision": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      "savedSettings": {
        "cwd": "/TEST/workspace",
        "model": "TEST-model",
        "fastMode": "off",
        "syncModelsWithLead": false,
        "skipPermissions": false
      },
      "members": [
        {
          "memberId": "TEST-lead",
          "name": "captain",
          "role": "lead",
          "settings": {
            "model": "TEST-model"
          }
        }
      ],
      "obligations": {
        "launch": "released",
        "bootstrap": "released",
        "lane": "released",
        "session": "released",
        "stop": "released",
        "command": "released",
        "delivery": "released",
        "custody": "released",
        "background": "released"
      },
      "gaps": []
    },
    "roots": [
      {
        "category": "team",
        "exists": true,
        "identity": "4e93671fe0e62c4945c91432c11d21607b1ba6f45ab1f79f80b55d5ea9aa1af2"
      },
      {
        "category": "tasks",
        "exists": true,
        "identity": "b51a10ebc25756d966896b4146d2dd29e65c66355aa3bea850bd808b6b33159a"
      },
      {
        "category": "attachments",
        "exists": true,
        "identity": "1863289a7fe514ce636d99e8bdc04988ad67afa66871e5ccf0c778f971b8fd6d"
      },
      {
        "category": "task-attachments",
        "exists": true,
        "identity": "2ce6221910195bd3ec9e9104b74da1d76cdb690d1dd2da2afdc69ed6fdcde63f"
      },
      {
        "category": "history",
        "exists": true,
        "identity": "0305fb36853b4f0ee2d323c19da0e374ed4abde0e113ac432fe570a5c7b809eb"
      },
      {
        "category": "evidence",
        "exists": true,
        "identity": "fad5e5bca52c7d180afa634fe6e599909d64a77b19b933b6eff9c0c2889ecd51"
      }
    ],
    "files": [
      {
        "category": "team",
        "path": "config.json",
        "size": 64,
        "disposition": "archive",
        "sha256": "9ae4a509521eb3bb4cbc4cb548116d18eee58a64d6f9a8e70fc2b273a1ddaf46",
        "base64": "eyJuYW1lIjoiVEVTVC1iZWZvcmUtcHJvamVjdGlvbiIsIm1lbWJlcnMiOlt7Im5hbWUiOiJjYXB0YWluIn1dfQ=="
      },
      {
        "category": "team",
        "path": "inboxes/captain.json",
        "size": 2,
        "disposition": "archive",
        "sha256": "4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945",
        "base64": "W10="
      },
      {
        "category": "team",
        "path": "inboxes/user.json",
        "size": 63,
        "disposition": "archive",
        "sha256": "26e41f7869c931e0a85c6b6c7443b00672fb5053e569b2e1c018c8553d4bc371",
        "base64": "W3sibWVzc2FnZUlkIjoiVEVTVC1vbGQtcmVwbHkiLCJ0ZXh0IjoiUmV0YWluIG9yaWdpbmFsIHJlcGx5In1d"
      },
      {
        "category": "tasks",
        "path": "TEST-task.json",
        "size": 70,
        "disposition": "product",
        "sha256": "7760e1c50a73d74670d36c714f3c7ab8705feaab43df4e64c3987e92246b28cc",
        "base64": "eyJpZCI6IlRFU1QtdGFzayIsInN1YmplY3QiOiJSZXRhaW4gb3JpZ2luYWwgVGFzayIsInN0YXR1cyI6InBlbmRpbmcifQ=="
      }
    ],
    "references": [],
    "blobs": [],
    "digest": "5f8b3d298f167fe9be33559ce9e45965d60ddfd760bd30d28f45bec4d32f6b2c"
  },
  "definition": {
    "scope": {
      "projectId": "TEST-context",
      "workspaceId": "TEST-context",
      "teamId": "c0850e8d-71a3-5980-9e5f-08cebb25376f",
      "runId": "bcd1475f-fa88-5e44-aa04-0c6ca6cc9b82",
      "memberId": "user",
      "generation": "1"
    },
    "binding": {
      "backendId": "TEST-host-owner",
      "teamId": "c0850e8d-71a3-5980-9e5f-08cebb25376f",
      "teamName": "TEST-imported"
    },
    "savedSettings": {
      "cwd": "/TEST/workspace",
      "model": "TEST-model",
      "fastMode": "off",
      "syncModelsWithLead": false,
      "skipPermissions": false
    },
    "members": [
      {
        "memberId": "TEST-lead",
        "name": "captain",
        "role": "lead",
        "settings": {
          "model": "TEST-model"
        }
      }
    ],
    "grants": [
      {
        "principalId": "TEST-human",
        "memberName": "user",
        "permissions": [
          "read",
          "task.write",
          "message.write",
          "process.write",
          "admin"
        ]
      }
    ]
  },
  "record": {
    "contextId": "TEST-context",
    "teamId": "c0850e8d-71a3-5980-9e5f-08cebb25376f",
    "teamName": "TEST-imported",
    "members": [
      {
        "memberId": "TEST-lead",
        "label": "captain"
      }
    ],
    "binding": {
      "schemaVersion": 1,
      "handleId": "5b5374f7-908c-57ab-b808-4fcf229cef2e",
      "scope": {
        "projectId": "TEST-context",
        "workspaceId": "TEST-context",
        "teamId": "c0850e8d-71a3-5980-9e5f-08cebb25376f",
        "runId": "bcd1475f-fa88-5e44-aa04-0c6ca6cc9b82",
        "memberId": "user",
        "generation": "1"
      }
    }
  },
  "files": [
    {
      "path": "teams/TEST-imported/.host-owner/import/archive/team/config.json",
      "base64": "eyJuYW1lIjoiVEVTVC1iZWZvcmUtcHJvamVjdGlvbiIsIm1lbWJlcnMiOlt7Im5hbWUiOiJjYXB0YWluIn1dfQ==",
      "sha256": "9ae4a509521eb3bb4cbc4cb548116d18eee58a64d6f9a8e70fc2b273a1ddaf46"
    },
    {
      "path": "teams/TEST-imported/.host-owner/import/archive/team/inboxes/captain.json",
      "base64": "W10=",
      "sha256": "4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945"
    },
    {
      "path": "teams/TEST-imported/.host-owner/import/archive/team/inboxes/user.json",
      "base64": "W3sibWVzc2FnZUlkIjoiVEVTVC1vbGQtcmVwbHkiLCJ0ZXh0IjoiUmV0YWluIG9yaWdpbmFsIHJlcGx5In1d",
      "sha256": "26e41f7869c931e0a85c6b6c7443b00672fb5053e569b2e1c018c8553d4bc371"
    },
    {
      "path": "tasks/TEST-imported/TEST-task.json",
      "base64": "eyJpZCI6IlRFU1QtdGFzayIsInN1YmplY3QiOiJSZXRhaW4gb3JpZ2luYWwgVGFzayIsInN0YXR1cyI6InBlbmRpbmcifQ==",
      "sha256": "7760e1c50a73d74670d36c714f3c7ab8705feaab43df4e64c3987e92246b28cc"
    },
    {
      "path": "teams/TEST-imported/.host-owner/import/source.json",
      "base64": "eyJzY2hlbWFWZXJzaW9uIjoxLCJzb3VyY2VPd25lcklkIjoiVEVTVC1sZWdhY3ktb3duZXIiLCJzb3VyY2VJZCI6IlRFU1Qtc291cmNlIiwic291cmNlVGVhbU5hbWUiOiJURVNULWJlZm9yZS1wcm9qZWN0aW9uIiwic291cmNlUmV2aXNpb24iOiJhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhYWFhIiwic25hcHNob3REaWdlc3QiOiI1ZjhiM2QyOThmMTY3ZmU5YmUzMzU1OWNlOWU0NTk2NWQ2MGRkZmQ3NjBiZDMwZDI4ZjQ1YmVjNGQzMmY2YjJjIiwiZGVzdGluYXRpb24iOnsic2NoZW1hVmVyc2lvbiI6MSwiaGFuZGxlSWQiOiI1YjUzNzRmNy05MDhjLTU3YWItYjgwOC00ZmNmMjI5Y2VmMmUiLCJzY29wZSI6eyJwcm9qZWN0SWQiOiJURVNULWNvbnRleHQiLCJ3b3Jrc3BhY2VJZCI6IlRFU1QtY29udGV4dCIsInRlYW1JZCI6ImMwODUwZThkLTcxYTMtNTk4MC05ZTVmLTA4Y2ViYjI1Mzc2ZiIsInJ1bklkIjoiYmNkMTQ3NWYtZmE4OC01ZTQ0LWFhMDQtMGM2Y2E2Y2M5YjgyIiwibWVtYmVySWQiOiJ1c2VyIiwiZ2VuZXJhdGlvbiI6IjEifX0sImdhcHMiOltdLCJyZWZlcmVuY2VzIjpbXSwiYmxvYnMiOltdLCJjZW5zdXMiOlt7ImNhdGVnb3J5IjoidGVhbSIsInBhdGgiOiJjb25maWcuanNvbiIsInNpemUiOjY0LCJkaXNwb3NpdGlvbiI6ImFyY2hpdmUiLCJzaGEyNTYiOiI5YWU0YTUwOTUyMWViM2JiNGNiYzRjYjU0ODExNmQxOGVlZTU4YTY0ZDZmOWE4ZTcwZmMyYjI3M2ExZGRhZjQ2In0seyJjYXRlZ29yeSI6InRlYW0iLCJwYXRoIjoiaW5ib3hlcy9jYXB0YWluLmpzb24iLCJzaXplIjoyLCJkaXNwb3NpdGlvbiI6ImFyY2hpdmUiLCJzaGEyNTYiOiI0ZjUzY2RhMThjMmJhYTBjMDM1NGJiNWY5YTNlY2JlNWVkMTJhYjRkOGUxMWJhODczYzJmMTExNjEyMDJiOTQ1In0seyJjYXRlZ29yeSI6InRlYW0iLCJwYXRoIjoiaW5ib3hlcy91c2VyLmpzb24iLCJzaXplIjo2MywiZGlzcG9zaXRpb24iOiJhcmNoaXZlIiwic2hhMjU2IjoiMjZlNDFmNzg2OWM5MzFlMGE4NWM2YjZjNzQ0M2IwMDY3MmZiNTA1M2U1NjliMmUxYzAxOGM4NTUzZDRiYzM3MSJ9LHsiY2F0ZWdvcnkiOiJ0YXNrcyIsInBhdGgiOiJURVNULXRhc2suanNvbiIsInNpemUiOjcwLCJkaXNwb3NpdGlvbiI6InByb2R1Y3QiLCJzaGEyNTYiOiI3NzYwZTFjNTBhNzNkNzQ2NzBkMzZjNzE0ZjNjN2FiODcwNWZlYWFiNDNkZjRlNjRjMzk4N2U5MjI0NmIyOGNjIn1dLCJyb290cyI6W3siY2F0ZWdvcnkiOiJ0ZWFtIiwiZXhpc3RzIjp0cnVlLCJpZGVudGl0eSI6IjRlOTM2NzFmZTBlNjJjNDk0NWM5MTQzMmMxMWQyMTYwN2IxYmE2ZjQ1YWIxZjc5ZjgwYjU1ZDVlYTlhYTFhZjIifSx7ImNhdGVnb3J5IjoidGFza3MiLCJleGlzdHMiOnRydWUsImlkZW50aXR5IjoiYjUxYTEwZWJjMjU3NTZkOTY2ODk2YjQxNDZkMmRkMjllNjVjNjYzNTVhYTNiZWE4NTBiZDgwOGI2YjMzMTU5YSJ9LHsiY2F0ZWdvcnkiOiJhdHRhY2htZW50cyIsImV4aXN0cyI6dHJ1ZSwiaWRlbnRpdHkiOiIxODYzMjg5YTdmZTUxNGNlNjM2ZDk5ZThiZGMwNDk4OGFkNjdhZmE2Njg3MWU1Y2NmMGM3NzhmOTcxYjhmZDZkIn0seyJjYXRlZ29yeSI6InRhc2stYXR0YWNobWVudHMiLCJleGlzdHMiOnRydWUsImlkZW50aXR5IjoiMmNlNjIyMTkxMDE5NWJkM2VjOWU5MTA0Yjc0ZGExZDc2Y2RiNjkwZDFkZDJkYTJhZmRjNjllZDZmZGNkZTYzZiJ9LHsiY2F0ZWdvcnkiOiJoaXN0b3J5IiwiZXhpc3RzIjp0cnVlLCJpZGVudGl0eSI6IjAzMDVmYjM2ODUzYjRmMGVlMmQzMjNjMTlkYTBlMzc0ZWQ0YWJkZTBlMTEzYWM0MzJmZTU3MGE1YzdiODA5ZWIifSx7ImNhdGVnb3J5IjoiZXZpZGVuY2UiLCJleGlzdHMiOnRydWUsImlkZW50aXR5IjoiZmFkNWU1YmNhNTJjN2QxODBhZmE2MzRmZTZlNTk5OTA5ZDY0YTc3YjE5YjkzM2I2ZWZmOWMwYzI4ODllY2Q1MSJ9XX0=",
      "sha256": "715cb6fd1d66f1ab3df42a6eba705f437f8cdaa24e4ec9f118463b08c1ecaf51"
    }
  ],
  "phase": "published"
}`;

const retainedInboxProjections = [
  {
    path: 'teams/TEST-imported/inboxes/captain.json',
    base64: 'W10=',
    sha256: '4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945',
  },
  {
    path: 'teams/TEST-imported/inboxes/user.json',
    base64: 'W3sibWVzc2FnZUlkIjoiVEVTVC1vbGQtcmVwbHkiLCJ0ZXh0IjoiUmV0YWluIG9yaWdpbmFsIHJlcGx5In1d',
    sha256: '26e41f7869c931e0a85c6b6c7443b00672fb5053e569b2e1c018c8553d4bc371',
  },
];

interface RetainedImportIntent {
  schemaVersion: number;
  commandId: string;
  request: StoppedTeamImportRequest;
  snapshot: StoppedTeamSnapshot;
  definition: HostedTeamDefinition;
  record: TeamRegistryRecord;
  files: { path: string; base64: string; sha256: string }[];
  phase: 'installed' | 'published';
}
function retainedImportJson(projected = false, installed = false): string {
  let json = retainedImportBeforeInboxProjection;
  if (projected) {
    const intent = JSON.parse(json) as RetainedImportIntent;
    intent.files = intent.files.flatMap((file) => {
      const projection = retainedInboxProjections.find(
        (row) => row.path === file.path.replace('/.host-owner/import/archive/team/', '/')
      );
      return projection ? [file, projection] : [file];
    });
    json = JSON.stringify(intent, null, 2);
  }
  if (installed) json = json.replace('"phase": "published"', '"phase": "installed"');
  assert.equal(
    createHash('sha256').update(json).digest('hex'),
    installed
      ? '6cafeffb3c35d771a5ce98a54d2e02af301930aa18f49f176429908aeced7723'
      : projected
        ? '2965f6c642119761951af87bb3ebb5c9729da9780dbb0116fbace5f049be95c0'
        : '727dd603b3610364658db646ee26dba3f93f9cd37d2698ac349594c26801cad0'
  );
  return json;
}
function retainedImportFixture(t: TestContext, originalJson: string) {
  const f = fixture(t);
  rmSync(f.sourceRoot, { recursive: true });
  const intent = JSON.parse(originalJson) as RetainedImportIntent;
  const { definition } = intent;
  createFilesystemTeamOwner({
    root: f.destination,
    binding: definition.binding,
    members: definition.members.map(({ memberId, name, role, settings }) => ({
      memberId,
      name,
      role,
      ...(settings === undefined ? {} : { settings }),
    })),
    savedSettings: definition.savedSettings!,
    grants: definition.grants.map(({ principalId, memberName, permissions }) => ({
      principalId,
      memberName,
      permissions,
    })),
  });
  for (const file of intent.files) {
    const path = join(f.destination, file.path);
    const bytes = Buffer.from(file.base64, 'base64');
    assert.equal(createHash('sha256').update(bytes).digest('hex'), file.sha256);
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    writeFileSync(path, bytes, { mode: 0o600 });
  }
  const intentPath = join(
    f.destination,
    '.host-team-registry',
    'imports',
    digest(intent.commandId) + '.json'
  );
  mkdirSync(dirname(intentPath), { recursive: true, mode: 0o700 });
  writeFileSync(intentPath, originalJson, { mode: 0o600 });
  const assertOriginalFiles = () => {
    for (const file of intent.files)
      assert.deepEqual(
        readFileSync(join(f.destination, file.path)),
        Buffer.from(file.base64, 'base64')
      );
    assert.equal(existsSync(f.sourceRoot), false);
    assert.equal(f.captures(), 0);
  };
  return { ...f, intent, intentPath, assertOriginalFiles };
}

for (const projected of [false, true]) {
  test(
    'retained schema1 ' +
      (projected ? 'projected' : 'pre-projection') +
      ' publication cold reopens without rewriting original bytes',
    (t) => {
      const originalJson = retainedImportJson(projected);
      const f = retainedImportFixture(t, originalJson);
      const { commandId, request, snapshot: { header } } = f.intent;
      const record = { ...f.intent.record,
        importedFrom: { sourceOwnerId: header.sourceOwnerId, teamName: header.sourceTeamName } };
      const receipt = {
        commandId,
        phase: 'published',
        record,
        source: { sourceId: request.sourceId, snapshotDigest: request.snapshotDigest,
          sourceTeamName: f.intent.snapshot.header.sourceTeamName },
      };
      const cold = new FileStoppedTeamImport(f.options);
      assert.deepEqual(cold.lookup(commandId, request.contextId), receipt);
      assert.deepEqual(cold.catalog(), { teams: [record], held: [] });
      cold.attachPublished();
      assert.equal(f.attached.length, 1);
      assert.deepEqual(f.attached[0], f.intent.definition);
      assert.equal(
        cold.readOrigin(record.teamId, request.contextId)!.snapshotDigest,
        request.snapshotDigest
      );
      assert.deepEqual(cold.retry(commandId, request.contextId), receipt);
      assert.deepEqual(cold.import(commandId, request, f.intent.snapshot), receipt);
      assert.equal(readFileSync(f.intentPath, 'utf8'), originalJson);
      for (const file of retainedInboxProjections)
        assert.equal(existsSync(join(f.destination, file.path)), projected);
      f.assertOriginalFiles();
    }
  );
}

test('retained schema1 installed import requires explicit retry and retains its pre-projection census', (t) => {
  const originalJson = retainedImportJson(false, true);
  const f = retainedImportFixture(t, originalJson);
  const { commandId, request, snapshot: { header } } = f.intent;
  const record = { ...f.intent.record,
    importedFrom: { sourceOwnerId: header.sourceOwnerId, teamName: header.sourceTeamName } };
  const held = {
    commandId,
    phase: 'held',
    record,
    source: { sourceId: request.sourceId, snapshotDigest: request.snapshotDigest,
          sourceTeamName: f.intent.snapshot.header.sourceTeamName },
  };
  const cold = new FileStoppedTeamImport(f.options);
  assert.deepEqual(cold.lookup(commandId, request.contextId), held);
  cold.attachPublished();
  assert.equal(f.attached.length, 0);
  assert.equal(readFileSync(f.intentPath, 'utf8'), originalJson);
  f.assertOriginalFiles();
  const published = { ...held, phase: 'published' };
  assert.deepEqual(cold.retry(commandId, request.contextId), published);
  assert.equal(f.attached.length, 1);
  // The actual historical published capture differs only by its phase; no migration or backfill.
  assert.equal(readFileSync(f.intentPath, 'utf8'), retainedImportJson());
  assert.deepEqual(
    new FileStoppedTeamImport(f.options).lookup(commandId, request.contextId),
    published
  );
  for (const file of retainedInboxProjections)
    assert.equal(existsSync(join(f.destination, file.path)), false);
  f.assertOriginalFiles();
});

test('retained schema1 import rejects mixed projections, missing archives and changed product bytes', (t) => {
  const changes: ((intent: RetainedImportIntent) => void)[] = [
    (intent) => {
      intent.files = intent.files.filter((file) => file.path !== retainedInboxProjections[0]!.path);
    },
    (intent) => {
      intent.files = intent.files.filter(
        (file) => !file.path.includes('/archive/team/inboxes/user.json')
      );
    },
    (intent) => {
      intent.files = intent.files.filter((file) => !file.path.startsWith('tasks/'));
    },
    (intent) => {
      const file = intent.files.find((row) => row.path.startsWith('tasks/'))!;
      const bytes = Buffer.from('{"id":"TEST-task","subject":"Changed","status":"pending"}');
      file.base64 = bytes.toString('base64');
      file.sha256 = createHash('sha256').update(bytes).digest('hex');
    },
    (intent) => {
      intent.files.push({ ...intent.files[0]!, path: 'teams/TEST-imported/TEST-unexpected.json' });
    },
  ];
  for (const change of changes) {
    const f = retainedImportFixture(t, retainedImportJson(true));
    const changed = structuredClone(f.intent);
    change(changed);
    const changedJson = JSON.stringify(changed, null, 2);
    writeFileSync(f.intentPath, changedJson);
    const cold = new FileStoppedTeamImport(f.options);
    assert.throws(() => cold.lookup(changed.commandId, changed.request.contextId), {
      code: 'hold',
    });
    // The broken record is isolated: nothing reconnects, and the catalog lists it held.
    cold.attachPublished();
    assert.deepEqual(cold.catalog().held.map((row) => row.commandId), [changed.commandId]);
    assert.throws(() => cold.retry(changed.commandId, changed.request.contextId), { code: 'hold' });
    assert.equal(readFileSync(f.intentPath, 'utf8'), changedJson);
    assert.equal(f.attached.length, 0);
    f.assertOriginalFiles();
  }
});

test('new schema2 intent requires every inbox projection and never accepts the old census', (t) => {
  const f = fixture(t);
  rmSync(f.sourceRoot, { recursive: true });
  const original = JSON.parse(retainedImportJson()) as RetainedImportIntent;
  const { commandId, request, snapshot } = original;
  const receipt = f.importer.import(commandId, request, snapshot);
  assert.equal(receipt.phase, 'published');
  const intentPath = join(
    f.destination,
    '.host-team-registry',
    'imports',
    digest(commandId) + '.json'
  );
  const originalJson = readFileSync(intentPath, 'utf8');
  const intent = JSON.parse(originalJson) as RetainedImportIntent;
  assert.equal(intent.schemaVersion, 2);
  assert.equal(intent.snapshot.digest, snapshot.digest);
  assert.deepEqual(
    intent.files,
    (JSON.parse(retainedImportJson(true)) as RetainedImportIntent).files
  );
  const cold = new FileStoppedTeamImport(f.options);
  assert.deepEqual(cold.lookup(commandId, request.contextId), receipt);
  const attachedBefore = f.attached.length;
  for (const omitAll of [false, true]) {
    const changed = structuredClone(intent);
    changed.files = changed.files.filter((file) =>
      omitAll
        ? !file.path.startsWith('teams/TEST-imported/inboxes/')
        : file.path !== retainedInboxProjections[0]!.path
    );
    const changedJson = JSON.stringify(changed, null, 2);
    writeFileSync(intentPath, changedJson);
    assert.throws(() => cold.lookup(commandId, request.contextId), { code: 'hold' });
    // The broken record is isolated: nothing reconnects, and the catalog lists it held.
    cold.attachPublished();
    assert.deepEqual(cold.catalog().held.map((row) => row.commandId), [commandId]);
    assert.throws(() => cold.retry(commandId, request.contextId), { code: 'hold' });
    assert.equal(readFileSync(intentPath, 'utf8'), changedJson);
    for (const file of intent.files)
      assert.deepEqual(
        readFileSync(join(f.destination, file.path)),
        Buffer.from(file.base64, 'base64')
      );
  }
  assert.equal(f.attached.length, attachedBefore);
  assert.equal(f.captures(), 0);
  assert.equal(existsSync(f.sourceRoot), false);
});
