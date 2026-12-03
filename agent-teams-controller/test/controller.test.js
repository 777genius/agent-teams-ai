const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const { createController } = require('../src/index.js');

describe('agent-teams-controller API', () => {
  const tempDirs = [];

  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  function makeClaudeDir() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-teams-controller-'));
    tempDirs.push(dir);
    fs.mkdirSync(path.join(dir, 'teams', 'my-team'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'tasks', 'my-team'), { recursive: true });
    fs.writeFileSync(
      path.join(dir, 'teams', 'my-team', 'config.json'),
      JSON.stringify(
        {
          name: 'my-team',
          leadSessionId: 'lead-session-1',
          members: [
            { name: 'alice', role: 'team-lead' },
            { name: 'bob', role: 'developer' },
          ],
        },
        null,
        2
      )
    );
    return dir;
  }

  function readTaskFile(claudeDir, taskId) {
    return JSON.parse(
      fs.readFileSync(path.join(claudeDir, 'tasks', 'my-team', `${taskId}.json`), 'utf8')
    );
  }

  function readKanbanFile(claudeDir) {
    return JSON.parse(
      fs.readFileSync(path.join(claudeDir, 'teams', 'my-team', 'kanban-state.json'), 'utf8')
    );
  }

  it('validates strict kanban safety before reading the effective review-flow policy', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const kanbanPath = path.join(claudeDir, 'teams', 'my-team', 'kanban-state.json');
    const defaultsPath = path.join(claudeDir, 'review-flow-defaults.json');
    const defaults = JSON.stringify({ reviewFlow: 'human_approval' });
    fs.writeFileSync(defaultsPath, defaults);

    expect(controller.taskBoard.getKanbanState({ strict: true })).toMatchObject({
      teamName: 'my-team',
      tasks: {},
      reviewFlow: 'human_approval',
      reviewFlowSource: 'default',
    });
    const valid = JSON.stringify({
      teamName: 'my-team',
      tasks: {},
      reviewFlow: 'lead_then_human',
    });
    fs.writeFileSync(kanbanPath, valid);
    expect(controller.taskBoard.getKanbanState({ strict: true })).toMatchObject({
      reviewFlow: 'lead_then_human',
      reviewFlowSource: 'team',
    });
    expect(fs.readFileSync(kanbanPath, 'utf8')).toBe(valid);

    for (const corrupt of ['TEST retained invalid kanban\n', '{"tasks":[]}']) {
      fs.writeFileSync(kanbanPath, corrupt);
      expect(() => controller.taskBoard.getKanbanState({ strict: true })).toThrow(
        'Kanban safety state is corrupt'
      );
      expect(fs.readFileSync(kanbanPath, 'utf8')).toBe(corrupt);
      expect(fs.readFileSync(defaultsPath, 'utf8')).toBe(defaults);
    }
  });

  async function startControlServer(handler) {
    const server = http.createServer(async (req, res) => {
      const chunks = [];
      req.on('data', (chunk) => chunks.push(chunk));
      req.on('end', async () => {
        try {
          const bodyText = Buffer.concat(chunks).toString('utf8');
          const body = bodyText ? JSON.parse(bodyText) : undefined;
          const result = await handler({
            method: req.method,
            url: req.url,
            body,
          });
          res.writeHead(result.statusCode || 200, { 'content-type': 'application/json' });
          res.end(JSON.stringify(result.body));
        } catch (error) {
          res.writeHead(500, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ error: error.message }));
        }
      });
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    return {
      baseUrl: `http://127.0.0.1:${address.port}`,
      close: async () =>
        await new Promise((resolve, reject) =>
          server.close((error) => (error ? reject(error) : resolve()))
        ),
    };
  }

  function writeControlApiState(claudeDir, baseUrl) {
    fs.writeFileSync(
      path.join(claudeDir, 'team-control-api.json'),
      JSON.stringify({ baseUrl, updatedAt: new Date().toISOString() }, null, 2)
    );
  }

  function runControllerMessageProcess(env) {
    const script = `
const fs = require('fs');
const path = require('path');
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const inboxPath = path.resolve(process.env.INBOX_PATH);
const originalReadFileSync = fs.readFileSync;
fs.readFileSync = function patchedReadFileSync(filePath, ...args) {
  const resolved = path.resolve(String(filePath));
  try {
    const result = originalReadFileSync.call(this, filePath, ...args);
    if (resolved === inboxPath) sleep(250);
    return result;
  } catch (error) {
    if (resolved === inboxPath) sleep(250);
    throw error;
  }
};
const { createController } = require(process.env.CONTROLLER_ENTRY);
const controller = createController({ teamName: 'my-team', claudeDir: process.env.CLAUDE_DIR });
controller.messages.sendMessage({
  to: 'bob',
  from: 'alice',
  text: process.env.MESSAGE_TEXT,
  messageId: process.env.MESSAGE_ID,
});
`;

    return new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['-e', script], {
        cwd: path.join(__dirname, '..'),
        env: { ...process.env, ...env },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk) => {
        stdout += chunk;
      });
      child.stderr.on('data', (chunk) => {
        stderr += chunk;
      });
      child.on('error', reject);
      child.on('exit', (code) => {
        if (code === 0) {
          resolve();
          return;
        }
        reject(new Error(`child exited ${code}\nstdout:\n${stdout}\nstderr:\n${stderr}`));
      });
    });
  }

  it('creates tasks and exposes grouped controller modules', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });

    const base = controller.tasks.createTask({ subject: 'Base task', owner: 'bob' });
    const dependency = controller.tasks.createTask({ subject: 'Dependency task', owner: 'bob' });
    const created = controller.tasks.createTask({
      subject: 'Blocked task',
      owner: 'bob',
      'blocked-by': `${base.displayId},${dependency.displayId}`,
      related: base.displayId,
    });

    expect(created.id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
    );
    expect(created.displayId).toHaveLength(8);
    expect(created.status).toBe('pending');
    expect(created.reviewState).toBe('none');
    expect(controller.tasks.getTask(base.id).blocks).toEqual([created.id]);
    expect(controller.tasks.getTask(created.displayId).blockedBy).toEqual([base.id, dependency.id]);

    controller.kanban.addReviewer('alice');
    controller.tasks.completeTask(base.id, 'bob');
    controller.tasks.completeTask(dependency.id, 'bob');
    controller.tasks.completeTask(created.id, 'bob');
    controller.review.requestReview(created.id, { from: 'alice' });
    controller.review.approveReview(created.id, { 'notify-owner': true, from: 'alice' });

    const kanbanState = controller.kanban.getKanbanState();
    expect(kanbanState.reviewers).toEqual(['alice']);
    expect(kanbanState.tasks[created.id].column).toBe('approved');
    expect(controller.tasks.getTask(created.id).reviewState).toBe('approved');

    const sent = controller.messages.appendSentMessage({
      from: 'team-lead',
      to: 'user',
      text: 'All good',
      leadSessionId: 'session-1',
      source: 'lead_process',
      attachments: [{ id: 'a1', filename: 'diff.txt', mimeType: 'text/plain', size: 12 }],
    });
    expect(sent.leadSessionId).toBe('session-1');

    const ownerInboxPath = path.join(claudeDir, 'teams', 'my-team', 'inboxes', 'bob.json');
    const ownerInbox = JSON.parse(fs.readFileSync(ownerInboxPath, 'utf8'));
    expect(ownerInbox.at(-1).summary).toContain('Approved');
    expect(ownerInbox.at(-1).leadSessionId).toBe('lead-session-1');

    const proc = controller.processes.registerProcess({
      pid: process.pid,
      label: 'dev-server',
      port: '3000',
    });
    expect(proc.port).toBe(3000);
    expect(controller.processes.listProcesses()).toHaveLength(1);
    const stopped = controller.processes.stopProcess({ pid: process.pid });
    expect(typeof stopped.stoppedAt).toBe('string');
  });

  it('deduplicates only an identical keyless task creation payload', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const firstBlocker = controller.tasks.createTask({ subject: 'First blocker' });
    const secondBlocker = controller.tasks.createTask({ subject: 'Second blocker' });
    const base = {
      subject: 'Prepare the report',
      owner: 'bob',
      createdBy: 'alice',
      prompt: 'Check the source data before writing.',
      notifyOwner: false,
    };

    const first = controller.tasks.createTask({
      ...base,
      description: 'Use the first data set.',
      blockedBy: [firstBlocker.id],
    });
    const distinct = controller.tasks.createTask({
      ...base,
      description: 'Use the second data set.',
      blockedBy: [secondBlocker.id],
    });
    const replay = controller.tasks.createTask({
      ...base,
      description: 'Use the first data set.',
      blockedBy: [firstBlocker.id],
    });

    expect(distinct.id).not.toBe(first.id);
    expect(replay.id).toBe(first.id);
    expect(controller.tasks.listTasks()).toHaveLength(4);
  });

  it('routes task and review lifecycle through taskBoard without changing persisted state', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });

    const task = controller.taskBoard.createTask({ subject: 'Facade task', owner: 'bob' });
    expect(task.status).toBe('pending');
    expect(task.reviewState).toBe('none');

    expect(controller.taskBoard.startTask(task.id, 'bob').status).toBe('in_progress');
    expect(controller.taskBoard.completeTask(task.id, 'bob').status).toBe('completed');
    expect(
      controller.taskBoard.requestReview(task.id, { from: 'alice', reviewer: 'alice' }).reviewState
    ).toBe('review');
    expect(controller.taskBoard.startReview(task.id, { from: 'alice' }).column).toBe('review');

    const approved = controller.taskBoard.approveReview(task.id, {
      from: 'alice',
      note: 'Looks good',
      'notify-owner': true,
    });

    expect(approved.status).toBe('completed');
    expect(approved.reviewState).toBe('approved');
    expect(readTaskFile(claudeDir, task.id).reviewState).toBe('approved');
    expect(readKanbanFile(claudeDir).tasks[task.id].column).toBe('approved');
    expect(() => controller.taskBoard.clearKanban(task.id)).toThrow('reviewState=approved');

    const ownerInboxPath = path.join(claudeDir, 'teams', 'my-team', 'inboxes', 'bob.json');
    const ownerInbox = JSON.parse(fs.readFileSync(ownerInboxPath, 'utf8'));
    expect(ownerInbox.at(-1).summary).toContain('Approved');

    const reopened = controller.taskBoard.setTaskStatus(task.id, 'pending', 'alice');
    expect(reopened.status).toBe('pending');
    expect(reopened.reviewState).toBe('none');
    expect(readKanbanFile(claudeDir).tasks[task.id]).toBeUndefined();
  });

  it('reconciles command task provenance and repairs missing relationship backlinks', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const dependency = controller.taskBoard.createTask({ subject: 'Dependency' });
    const related = controller.taskBoard.createTask({ subject: 'Related' });
    const commandId = '11111111-1111-4111-8111-111111111111';
    const input = {
      id: commandId,
      subject: 'Command task',
      blockedBy: [dependency.id],
      related: [related.id],
      createdBy: 'user',
      creationCommand: {
        namespace: 'task-board',
        scopeKey: 'my-team',
        operation: 'task.create',
        commandId,
        payloadHash: 'sha256:payload',
      },
    };
    controller.taskBoard.createTask(input);

    const dependencyRow = readTaskFile(claudeDir, dependency.id);
    dependencyRow.blocks = 'legacy-block-value';
    dependencyRow.status = 'deleted';
    dependencyRow.deletedAt = new Date().toISOString();
    fs.writeFileSync(
      path.join(claudeDir, 'tasks', 'my-team', `${dependency.id}.json`),
      JSON.stringify(dependencyRow, null, 2)
    );
    const relatedRow = readTaskFile(claudeDir, related.id);
    relatedRow.related = 'legacy-related-value';
    fs.writeFileSync(
      path.join(claudeDir, 'tasks', 'my-team', `${related.id}.json`),
      JSON.stringify(relatedRow, null, 2)
    );

    const reconciled = controller.taskBoard.reconcileTaskCreation(input);

    expect(reconciled.creationCommand).toEqual(input.creationCommand);
    expect(readTaskFile(claudeDir, dependency.id).blocks).toEqual([commandId]);
    expect(readTaskFile(claudeDir, related.id).related).toEqual([commandId]);
    expect(() =>
      controller.taskBoard.reconcileTaskCreation({
        ...input,
        creationCommand: { ...input.creationCommand, payloadHash: 'sha256:other' },
      })
    ).toThrow(`Task creation command conflict: ${commandId}`);
  });

  it('backfills logical creation idempotency provenance on same-command reconciliation', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const commandId = '12121212-1212-4212-8212-121212121212';
    const creationCommand = {
      namespace: 'task-board',
      scopeKey: 'my-team',
      operation: 'task.create',
      commandId,
      payloadHash: 'sha256:payload',
    };
    controller.taskBoard.createTask({
      id: commandId,
      subject: 'Pre-idempotency provenance',
      createdBy: 'user',
      creationCommand,
    });

    const reconciled = controller.taskBoard.reconcileTaskCreation({
      id: commandId,
      subject: 'Pre-idempotency provenance',
      createdBy: 'user',
      creationCommand: { ...creationCommand, idempotencyKey: 'logical-create-key' },
    });

    expect(reconciled.creationCommand).toEqual({
      ...creationCommand,
      idempotencyKey: 'logical-create-key',
    });
    expect(readTaskFile(claudeDir, commandId).creationCommand).toEqual(reconciled.creationCommand);
    expect(() =>
      controller.taskBoard.reconcileTaskCreation({
        id: commandId,
        subject: 'Pre-idempotency provenance',
        createdBy: 'user',
        creationCommand: { ...creationCommand, idempotencyKey: 'different-logical-key' },
      })
    ).toThrow(`Task creation command conflict: ${commandId}`);
  });

  it('adopts matching legacy command tasks before completing reconciliation', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const commandId = '22222222-2222-4222-8222-222222222222';
    controller.taskBoard.createTask({
      id: commandId,
      subject: 'Legacy command task',
      description: 'Original description',
      createdBy: 'user',
    });
    const legacyRow = readTaskFile(claudeDir, commandId);
    legacyRow.subject = 'Edited subject after the original create';
    legacyRow.description = 'Edited after the original create';
    legacyRow.owner = 'new-owner';
    fs.writeFileSync(
      path.join(claudeDir, 'tasks', 'my-team', `${commandId}.json`),
      JSON.stringify(legacyRow, null, 2)
    );
    const input = {
      id: commandId,
      subject: 'Legacy command task',
      description: 'Original description',
      createdBy: 'user',
      creationCommand: {
        namespace: 'task-board',
        scopeKey: 'my-team',
        operation: 'task.create',
        commandId,
        payloadHash: 'sha256:legacy',
      },
    };

    const reconciled = controller.taskBoard.reconcileTaskCreation(input);

    expect(reconciled.creationCommand).toEqual(input.creationCommand);
    expect(reconciled.subject).toBe('Edited subject after the original create');
    expect(readTaskFile(claudeDir, commandId).creationCommand).toEqual(input.creationCommand);
  });

  it('rejects legacy command adoption when the stable creator does not match', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const commandId = '55555555-5555-4555-8555-555555555555';
    controller.taskBoard.createTask({
      id: commandId,
      subject: 'Different legacy command',
      createdBy: 'agent',
    });

    expect(() =>
      controller.taskBoard.reconcileTaskCreation({
        id: commandId,
        subject: 'Requested command',
        createdBy: 'user',
        creationCommand: {
          namespace: 'task-board',
          scopeKey: 'my-team',
          operation: 'task.create',
          commandId,
          payloadHash: 'sha256:legacy',
        },
      })
    ).toThrow(`Task creation command conflict: legacy task ${commandId} does not match payload`);
  });

  it('rejects mismatched creation provenance before writing a task row', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const taskId = '33333333-3333-4333-8333-333333333333';

    expect(() =>
      controller.taskBoard.createTask({
        id: taskId,
        subject: 'Invalid provenance',
        creationCommand: {
          namespace: 'task-board',
          scopeKey: 'my-team',
          operation: 'task.create',
          commandId: '44444444-4444-4444-8444-444444444444',
          payloadHash: 'sha256:payload',
        },
      })
    ).toThrow('Task creation command conflict: command id does not match task id');

    expect(() =>
      controller.taskBoard.createTask({
        id: taskId,
        subject: 'Wrong scope',
        creationCommand: {
          namespace: 'task-board',
          scopeKey: 'another-team',
          operation: 'task.create',
          commandId: taskId,
          payloadHash: 'sha256:payload',
        },
      })
    ).toThrow('Task creation command conflict: scope does not match team');
    expect(controller.taskBoard.listTasks()).toHaveLength(0);
  });

  it('permits only trusted user review authority without replacing the recorded actor', () => {
    const claudeDir = makeClaudeDir();
    const trusted = createController({
      teamName: 'my-team',
      claudeDir,
      allowUserMessageSender: true,
    });
    const member = createController({
      teamName: 'my-team',
      claudeDir,
      allowUserMessageSender: false,
    });
    const task = trusted.taskBoard.createTask({ subject: 'Trusted review', owner: 'bob' });
    trusted.taskBoard.completeTask(task.id, 'bob');
    expect(() => member.taskBoard.requestReview(task.id, { from: 'user' })).toThrow(
      'Unknown review requester'
    );
    trusted.taskBoard.requestReview(task.id, { from: 'user', reviewer: 'alice' });
    const legacyReviewInbox = JSON.parse(
      fs.readFileSync(path.join(claudeDir, 'teams', 'my-team', 'inboxes', 'alice.json'), 'utf8')
    );
    expect(legacyReviewInbox.at(-1).text).toContain('teamName: "my-team"');
    expect(legacyReviewInbox.at(-1).text).toContain('from: "<your-name>"');
    expect(legacyReviewInbox.at(-1).text).not.toContain('commandId:');

    expect(() => member.taskBoard.startReview(task.id, { from: 'bob' })).toThrow(
      'assigned to reviewer'
    );
    expect(() => member.taskBoard.approveReview(task.id, { from: 'user' })).toThrow(
      'Unknown review actor'
    );
    expect(() =>
      member.taskBoard.requestChanges(task.id, { from: 'bob', comment: 'Forged decision' })
    ).toThrow('assigned to reviewer');
    trusted.taskBoard.startReview(task.id, { from: 'user' });
    trusted.taskBoard.startReview(task.id, { from: 'user' });
    const changed = trusted.taskBoard.requestChanges(task.id, { from: 'user', comment: 'Fix it' });
    expect(changed.status).toBe('pending');
    expect(changed.reviewState).toBe('needsFix');
    trusted.taskBoard.startTask(task.id, 'bob');
    trusted.taskBoard.completeTask(task.id, 'bob');
    trusted.taskBoard.requestReview(task.id, { from: 'user', reviewer: 'alice' });
    const approved = trusted.taskBoard.approveReview(task.id, {
      from: 'user',
      'notify-owner': true,
    });
    expect(approved.reviewState).toBe('approved');
    expect(approved.historyEvents.filter((e) => e.type === 'review_started')).toHaveLength(1);
    expect(
      approved.historyEvents
        .filter((e) => e.type.startsWith('review_'))
        .every((e) => e.actor === 'user')
    ).toBe(true);
    expect(() =>
      trusted.taskBoard.requestReview(task.id, { from: 'user', reviewer: 'user' })
    ).toThrow();
  });

  it('keeps request-changes and restart semantics behind taskBoard', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });

    const task = controller.taskBoard.createTask({ subject: 'Needs review', owner: 'bob' });
    controller.taskBoard.startTask(task.id, 'bob');
    controller.taskBoard.completeTask(task.id, 'bob');
    controller.taskBoard.requestReview(task.id, { from: 'alice', reviewer: 'alice' });
    controller.taskBoard.startReview(task.id, { from: 'alice' });

    const changed = controller.taskBoard.requestChanges(task.id, {
      from: 'alice',
      comment: 'Fix the edge case',
    });

    expect(changed.status).toBe('pending');
    expect(changed.reviewState).toBe('needsFix');
    expect(readKanbanFile(claudeDir).tasks[task.id]).toBeUndefined();
    expect(changed.comments.at(-1).type).toBe('review_request');

    const ownerInboxPath = path.join(claudeDir, 'teams', 'my-team', 'inboxes', 'bob.json');
    const ownerInbox = JSON.parse(fs.readFileSync(ownerInboxPath, 'utf8'));
    expect(ownerInbox.at(-1).summary).toContain('Fix request');

    const restarted = controller.taskBoard.startTask(task.id, 'bob');
    expect(restarted.status).toBe('in_progress');
    expect(restarted.reviewState).toBe('none');
    expect(readKanbanFile(claudeDir).tasks[task.id]).toBeUndefined();
  });

  it('keeps delete, restore, and dependency unblock idempotency behind taskBoard', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });

    const dependency = controller.taskBoard.createTask({ subject: 'Dependency', owner: 'alice' });
    const blocked = controller.taskBoard.createTask({
      subject: 'Blocked implementation',
      owner: 'bob',
      'blocked-by': dependency.id,
    });

    controller.taskBoard.startTask(dependency.id, 'alice');
    controller.taskBoard.completeTask(dependency.id, 'alice');
    controller.taskBoard.completeTask(dependency.id, 'alice');

    const blockedAfterDependency = controller.taskBoard.getTask(blocked.id);
    const unblockCommentId = `dep-resolved-${dependency.id}-${blocked.id}`;
    expect(
      blockedAfterDependency.comments.filter((entry) => entry.id === unblockCommentId)
    ).toHaveLength(1);

    controller.taskBoard.startTask(blocked.id, 'bob');
    controller.taskBoard.completeTask(blocked.id, 'bob');
    controller.taskBoard.requestReview(blocked.id, { from: 'alice', reviewer: 'alice' });
    controller.taskBoard.approveReview(blocked.id, { from: 'alice' });
    expect(readKanbanFile(claudeDir).tasks[blocked.id].column).toBe('approved');

    const deleted = controller.taskBoard.softDeleteTask(blocked.id, 'alice');
    expect(deleted.status).toBe('deleted');
    expect(deleted.reviewState).toBe('none');
    expect(readKanbanFile(claudeDir).tasks[blocked.id]).toBeUndefined();

    const restored = controller.taskBoard.restoreTask(blocked.id, 'alice');
    expect(restored.status).toBe('pending');
    expect(restored.reviewState).toBe('none');
    expect(readKanbanFile(claudeDir).tasks[blocked.id]).toBeUndefined();
  });

  it('does not notify the owner of a task whose blockers are still open, and notifies once the last blocker completes', () => {
    const claudeDir = makeClaudeDir();
    const configPath = path.join(claudeDir, 'teams', 'my-team', 'config.json');
    const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    config.members = [
      { name: 'alice', role: 'team-lead' },
      { name: 'bob', role: 'developer' },
      { name: 'carol', role: 'reviewer' },
    ];
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2));
    const controller = createController({ teamName: 'my-team', claudeDir });
    const carolInboxPath = path.join(claudeDir, 'teams', 'my-team', 'inboxes', 'carol.json');
    const readCarolInbox = () =>
      fs.existsSync(carolInboxPath) ? JSON.parse(fs.readFileSync(carolInboxPath, 'utf8')) : [];

    const blocker = controller.taskBoard.createTask({ subject: 'Write the parser', owner: 'bob' });
    const blocked = controller.taskBoard.createTask({
      subject: 'Review the parser',
      owner: 'carol',
      blockedBy: [blocker.id],
    });
    expect(readCarolInbox()).toEqual([]);

    // Negative control A: the same assignment without blockers is announced at
    // once, so the guard is not swallowing assignment notices in general.
    const unblocked = controller.taskBoard.createTask({
      subject: 'Write the release notes',
      owner: 'carol',
    });
    expect(readCarolInbox().map((row) => row.summary)).toEqual([
      `New task #${unblocked.displayId} assigned`,
    ]);

    // Negative control B: the owner is woken exactly once, and at the moment
    // the work can actually begin.
    controller.taskBoard.completeTask(blocker.id, 'bob');
    const afterBlockerCompleted = readCarolInbox();
    expect(afterBlockerCompleted).toHaveLength(2);
    expect(afterBlockerCompleted.at(-1).summary).toBe(`Comment on #${blocked.displayId}`);
    expect(afterBlockerCompleted.at(-1).text).toContain('Dependency resolved');

    // Negative control C: a deleted blocker is not an open blocker.
    const droppedBlocker = controller.taskBoard.createTask({
      subject: 'Dropped spike',
      owner: 'bob',
    });
    const dependsOnDropped = controller.taskBoard.createTask({
      subject: 'Ship the parser',
      owner: 'bob',
      blockedBy: [droppedBlocker.id],
    });
    controller.taskBoard.softDeleteTask(droppedBlocker.id, 'alice');
    controller.taskBoard.setTaskOwner(dependsOnDropped.id, 'carol', 'alice');
    expect(readCarolInbox().at(-1).summary).toBe(`Task #${dependsOnDropped.displayId} assigned`);

    // Negative control D: a blockedBy id that no longer resolves is not an open
    // blocker either, so a purged row cannot freeze a task forever.
    const purgedBlocker = controller.taskBoard.createTask({
      subject: 'Purged spike',
      owner: 'bob',
    });
    const dependsOnPurged = controller.taskBoard.createTask({
      subject: 'Publish the parser',
      owner: 'bob',
      blockedBy: [purgedBlocker.id],
    });
    fs.rmSync(path.join(claudeDir, 'tasks', 'my-team', `${purgedBlocker.id}.json`));
    controller.taskBoard.setTaskOwner(dependsOnPurged.id, 'carol', 'alice');
    expect(readCarolInbox().at(-1).summary).toBe(`Task #${dependsOnPurged.displayId} assigned`);
    expect(readCarolInbox()).toHaveLength(4);
  });

  it('wakes the owner of an assigned task whose last blocker is deleted', () => {
    const claudeDir = makeClaudeDir();
    const configPath = path.join(claudeDir, 'teams', 'my-team', 'config.json');
    const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    config.members = [
      { name: 'alice', role: 'team-lead' },
      { name: 'bob', role: 'developer' },
      { name: 'carol', role: 'reviewer' },
    ];
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2));
    const controller = createController({ teamName: 'my-team', claudeDir });
    const carolInboxPath = path.join(claudeDir, 'teams', 'my-team', 'inboxes', 'carol.json');
    const readCarolInbox = () =>
      fs.existsSync(carolInboxPath) ? JSON.parse(fs.readFileSync(carolInboxPath, 'utf8')) : [];

    const blocker = controller.taskBoard.createTask({ subject: 'Spike the parser', owner: 'bob' });
    const blocked = controller.taskBoard.createTask({
      subject: 'Review the parser',
      owner: 'carol',
      blockedBy: [blocker.id],
    });
    expect(readCarolInbox()).toEqual([]);

    controller.taskBoard.softDeleteTask(blocker.id, 'alice');
    const woken = readCarolInbox();
    expect(woken).toHaveLength(1);
    expect(woken[0].summary).toBe(`Comment on #${blocked.displayId}`);
    expect(woken[0].text).toContain(`#${blocker.displayId} _Spike the parser_ deleted.`);
    expect(woken[0].text).toContain('ready to start');
    expect(controller.taskBoard.getTask(blocked.id).status).toBe('pending');

    // Negative control A: deleting the same task again changes nothing, so the
    // owner is woken on the transition rather than on every delete call.
    controller.taskBoard.setTaskStatus(blocker.id, 'deleted', 'alice');
    expect(readCarolInbox()).toHaveLength(1);

    // Negative control B: with another blocker still open the owner is told
    // what is left instead of being told to start.
    const openBlocker = controller.taskBoard.createTask({
      subject: 'Draft the schema',
      owner: 'bob',
    });
    const droppedBlocker = controller.taskBoard.createTask({
      subject: 'Pick the format',
      owner: 'bob',
    });
    controller.taskBoard.createTask({
      subject: 'Write the migration',
      owner: 'carol',
      blockedBy: [openBlocker.id, droppedBlocker.id],
    });
    controller.taskBoard.softDeleteTask(droppedBlocker.id, 'alice');
    expect(readCarolInbox()).toHaveLength(2);
    expect(readCarolInbox().at(-1).text).toContain('Still waiting on');
    expect(readCarolInbox().at(-1).text).not.toContain('ready to start');

    // Negative control C: a dependent that is already finished is not woken.
    const lateBlocker = controller.taskBoard.createTask({
      subject: 'Check the fixtures',
      owner: 'bob',
    });
    const finished = controller.taskBoard.createTask({
      subject: 'Archive the fixtures',
      owner: 'carol',
      blockedBy: [lateBlocker.id],
    });
    // Model a legacy inconsistent row; execution APIs now reject open blockers.
    const finishedPath = path.join(claudeDir, 'tasks', 'my-team', `${finished.id}.json`);
    const finishedRow = JSON.parse(fs.readFileSync(finishedPath, 'utf8'));
    fs.writeFileSync(finishedPath, JSON.stringify({ ...finishedRow, status: 'completed' }));
    controller.taskBoard.softDeleteTask(lateBlocker.id, 'alice');
    expect(readCarolInbox()).toHaveLength(2);
  });

  it('builds member briefing from team config language and known member metadata', async () => {
    const claudeDir = makeClaudeDir();
    const configPath = path.join(claudeDir, 'teams', 'my-team', 'config.json');
    const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    config.language = 'en';
    config.projectPath = '/tmp/project-x';
    config.members = [
      { name: 'alice', role: 'team-lead' },
      { name: 'bob', role: 'developer', workflow: 'Implement carefully', cwd: '/tmp/project-x' },
    ];
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2));

    const controller = createController({ teamName: 'my-team', claudeDir });
    controller.tasks.createTask({ subject: 'Queued task', owner: 'bob' });
    const briefing = await controller.tasks.memberBriefing('bob');

    expect(briefing).toContain('Member briefing for bob on team "my-team" (my-team).');
    expect(briefing).toContain('IMPORTANT: Communicate in English.');
    expect(briefing).toContain('TURN ACTION MODE PROTOCOL (HIGHEST PRIORITY FOR EACH USER TURN):');
    expect(briefing).toContain('Workflow:');
    expect(briefing).toContain('Implement carefully');
    expect(briefing).toContain('Working directory: /tmp/project-x');
    expect(briefing).toContain(
      'If an assigned task requires implementation, fixes, review follow-up, or concrete investigation, you may inspect, read/search, and edit files in this working directory as needed.'
    );
    expect(briefing).toContain('Task briefing for bob:');
    expect(briefing).toContain(
      'Use task_briefing as your primary working queue whenever you need to see assigned work.'
    );
    expect(briefing).toContain(
      'Use task_list only to search/browse inventory rows, not as your working queue.'
    );
    expect(briefing).toContain('member_work_sync_status and member_work_sync_report');
    expect(briefing).toContain(
      'Awareness items are watch-only context and do not authorize you to start work unless the lead reroutes the task or you become the actionOwner.'
    );
    expect(briefing).toContain('After task_complete, notify your team lead via SendMessage.');
    // Observed on a live run: an 8B teammate copied the example's `e5f6a7b8` and `#efgh5678`
    // verbatim into a real message to the lead, and the renderer turned the fake
    // ref into a dead `task://` link. Example ids must not look like board ids.
    expect(briefing).toContain('Full details in task comment <comment-id>');
    expect(briefing).not.toContain('e5f6a7b8');
    expect(briefing).not.toContain('efgh5678');
    expect(briefing).not.toContain('task_get_comment {');
  });

  describe('member briefing language "system"', () => {
    afterEach(() => {
      vi.unstubAllEnvs();
      vi.restoreAllMocks();
    });

    async function systemLanguageBriefing(locale, lang) {
      const claudeDir = makeClaudeDir();
      const configPath = path.join(claudeDir, 'teams', 'my-team', 'config.json');
      const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      config.language = 'system';
      fs.writeFileSync(configPath, JSON.stringify(config, null, 2));
      const controller = createController({ teamName: 'my-team', claudeDir });
      vi.stubEnv('LANG', lang ?? '');
      const RealDateTimeFormat = Intl.DateTimeFormat;
      vi.spyOn(Intl, 'DateTimeFormat').mockImplementation((...args) => {
        if (locale instanceof Error) throw locale;
        const resolved = new RealDateTimeFormat(...args).resolvedOptions();
        return { resolvedOptions: () => ({ ...resolved, locale }) };
      });
      return controller.tasks.memberBriefing('bob');
    }

    it('uses the system locale the app uses, not LANG', async () => {
      // LANG=C.UTF-8 and POSIX name no language, and LANG is unset on Windows.
      for (const lang of ['C.UTF-8', 'POSIX', 'en_US.UTF-8', undefined]) {
        const briefing = await systemLanguageBriefing('de-DE', lang);
        expect(briefing).toContain('IMPORTANT: Communicate in Deutsch.');
      }
    });

    it('falls back to LANG when the system locale cannot be read', async () => {
      const briefing = await systemLanguageBriefing(new Error('no Intl'), 'fr_FR.UTF-8');
      expect(briefing).toContain('IMPORTANT: Communicate in Français.');
    });
  });

  it('uses OpenCode-native visible-message wording for OpenCode member briefing', async () => {
    const claudeDir = makeClaudeDir();
    const configPath = path.join(claudeDir, 'teams', 'my-team', 'config.json');
    const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    config.members = [
      { name: 'alice', role: 'team-lead' },
      { name: 'bob', role: 'developer', providerId: 'opencode', model: 'openrouter/test-model' },
    ];
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2));

    const controller = createController({ teamName: 'my-team', claudeDir });
    const briefing = await controller.tasks.memberBriefing('bob');

    expect(briefing).toContain(
      'After task_complete, notify your team lead via MCP tool agent-teams_message_send.'
    );
    expect(briefing).toContain('OpenCode visible messaging rule: call agent-teams_message_send');
    expect(briefing).toContain('OpenCode bootstrap silence rule');
    expect(briefing).toContain(
      'During bootstrap or reconnect, if it shows no actionable tasks and there is no new actionable app message, stop and wait silently.'
    );
    expect(briefing).toContain(
      'agent-teams_message_send { teamName: "my-team", to: "alice", from: "bob"'
    );
    expect(briefing).toContain('Full details in task comment <comment-id>');
    expect(briefing).not.toContain('e5f6a7b8');
    expect(briefing).not.toContain('efgh5678');
    expect(briefing).toContain('Never invent placeholder task refs such as #00000000');
    expect(briefing).toContain('never copy an id straight out of an example');
    expect(briefing).not.toContain('task_get_comment {');
    expect(briefing).not.toContain('notify your team lead via SendMessage');
  });

  it('uses Codex-native visible-message and prefixed task tool wording for Codex member briefing', async () => {
    const claudeDir = makeClaudeDir();
    const configPath = path.join(claudeDir, 'teams', 'my-team', 'config.json');
    const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    config.members = [
      { name: 'alice', role: 'team-lead' },
      { name: 'bob', role: 'developer', providerId: 'codex', model: 'gpt-5.4-mini' },
    ];
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2));

    const controller = createController({ teamName: 'my-team', claudeDir });
    const briefing = await controller.tasks.memberBriefing('bob');

    expect(briefing).toContain(
      'After task_complete, notify your team lead via MCP tool agent-teams_message_send.'
    );
    expect(briefing).toContain('Codex Native visible messaging rule');
    expect(briefing).toContain('Codex Native task tool rule');
    expect(briefing).toContain('mcp__agent-teams__task_get');
    expect(briefing).not.toContain('notify your team lead via SendMessage');
  });

  it.each(['opencode', 'codex'])(
    'keeps an empty-board %s visualization refresh actionable without removing bootstrap silence',
    async (providerId) => {
      const claudeDir = makeClaudeDir();
      const configPath = path.join(claudeDir, 'teams', 'my-team', 'config.json');
      const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      config.members = [
        { name: 'alice', role: 'team-lead' },
        { name: 'bob', role: 'developer', providerId },
      ];
      fs.writeFileSync(configPath, JSON.stringify(config, null, 2));

      const controller = createController({ teamName: 'my-team', claudeDir });
      const briefing = await controller.taskBoard.memberBriefing('bob', {
        includeActiveProcesses: false,
      });

      expect(briefing).toContain('No actionable or awareness tasks for bob.');
      expect(briefing).toContain('CHAT VISUALIZATION PROTOCOL v1');
      expect(briefing).toContain(
        'During bootstrap or reconnect, if it shows no actionable tasks and there is no new actionable app message, stop and wait silently.'
      );
      expect(briefing).toContain(
        'If you refreshed this briefing to handle a current app request (including a chat visualization), continue that request under its existing reply and visibility rules even when the task queue is empty.'
      );
      expect(briefing).toContain(
        'A briefing refresh does not require a reply to an informational notice.'
      );
      expect(briefing).toContain(
        'do not send readiness, understood, idle, or no-task acknowledgements to the user, lead, or teammates.'
      );
      expect(briefing).toContain('Never send a group reply through message_send or private user DM.');
      expect(briefing).not.toContain('If it shows no actionable tasks, stop and wait silently.');
    }
  );

  it('rejects OpenCode idle acknowledgements without explicit delivery context', () => {
    const claudeDir = makeClaudeDir();
    const configPath = path.join(claudeDir, 'teams', 'my-team', 'config.json');
    const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    config.members = [
      { name: 'alice', role: 'team-lead' },
      { name: 'bob', role: 'developer', providerId: 'opencode', model: 'opencode/test-model' },
    ];
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2));

    const controller = createController({ teamName: 'my-team', claudeDir });

    expect(() =>
      controller.messages.sendMessage({
        to: 'user',
        from: 'bob',
        text: 'Понял.',
      })
    ).toThrow('OpenCode idle/ack-only message_send was not delivered');

    expect(() =>
      controller.messages.sendMessage({
        to: 'team-lead',
        from: 'bob',
        text: 'Нет назначенных задач.',
      })
    ).toThrow('OpenCode idle/ack-only message_send was not delivered');

    expect(() =>
      controller.messages.sendMessage({
        to: 'user',
        from: 'bob',
        text: 'Понял.',
        source: 'runtime_delivery',
      })
    ).toThrow('OpenCode idle/ack-only message_send was not delivered');

    const delivered = controller.messages.sendMessage({
      to: 'user',
      from: 'bob',
      text: 'Понял.',
      source: 'runtime_delivery',
      relayOfMessageId: 'msg-inbound-1',
    });

    expect(delivered.deliveredToInbox).toBe(true);
  });

  it('deduplicates repeated runtime_delivery replies to the same inbound message', () => {
    const claudeDir = makeClaudeDir();
    const configPath = path.join(claudeDir, 'teams', 'my-team', 'config.json');
    const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    config.members = [
      { name: 'alice', role: 'team-lead' },
      { name: 'bob', role: 'developer', providerId: 'opencode', model: 'opencode/test-model' },
    ];
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2));

    const controller = createController({ teamName: 'my-team', claudeDir });
    const first = controller.messages.sendMessage({
      to: 'user',
      from: 'bob',
      text: 'Да, я здесь!',
      source: 'runtime_delivery',
      relayOfMessageId: 'msg-inbound-1',
    });
    const second = controller.messages.sendMessage({
      to: 'user',
      from: 'bob',
      text: ' Да,   я здесь! ',
      source: 'runtime_delivery',
      relayOfMessageId: 'msg-inbound-1',
    });

    const userInboxPath = path.join(claudeDir, 'teams', 'my-team', 'inboxes', 'user.json');
    const rows = JSON.parse(fs.readFileSync(userInboxPath, 'utf8'));
    expect(rows).toHaveLength(1);
    expect(second).toMatchObject({
      deliveredToInbox: true,
      deduplicated: true,
      messageId: first.messageId,
      duplicateOfMessageId: first.messageId,
      deduplicationNotice: expect.stringContaining('do not call agent-teams_message_send again'),
    });
  });

  it('strips hallucinated zero task placeholder prefixes from visible messages', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });

    controller.messages.sendMessage({
      to: 'user',
      from: 'bob',
      text: '#00000000 bootstrap check-in and briefing retrieved. No actionable tasks.',
      summary: '#00000000 ready',
    });

    const userInboxPath = path.join(claudeDir, 'teams', 'my-team', 'inboxes', 'user.json');
    const rows = JSON.parse(fs.readFileSync(userInboxPath, 'utf8'));
    expect(rows[0].text).toBe('bootstrap check-in and briefing retrieved. No actionable tasks.');
    expect(rows[0].summary).toBe('ready');
  });

  it('infers Codex-native briefing from a generic provider-scoped GPT model', async () => {
    const claudeDir = makeClaudeDir();
    const configPath = path.join(claudeDir, 'teams', 'my-team', 'config.json');
    const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    config.members = [
      { name: 'alice', role: 'team-lead' },
      { name: 'bob', role: 'developer', model: 'openai/gpt-5.4-mini' },
    ];
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2));

    const controller = createController({ teamName: 'my-team', claudeDir });
    const briefing = await controller.tasks.memberBriefing('bob');

    expect(briefing).toContain(
      'After task_complete, notify your team lead via MCP tool agent-teams_message_send.'
    );
    expect(briefing).toContain('Codex Native visible messaging rule');
  });

  it('keeps explicit native provider metadata stronger than OpenCode-looking model labels', async () => {
    const claudeDir = makeClaudeDir();
    const configPath = path.join(claudeDir, 'teams', 'my-team', 'config.json');
    const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    config.members = [
      { name: 'alice', role: 'team-lead' },
      {
        name: 'bob',
        role: 'developer',
        providerId: 'anthropic',
        model: 'opencode/minimax-m2.5-free',
      },
    ];
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2));

    const controller = createController({ teamName: 'my-team', claudeDir });
    const briefing = await controller.tasks.memberBriefing('bob');

    expect(briefing).toContain('After task_complete, notify your team lead via SendMessage.');
    expect(briefing).not.toContain('agent-teams_message_send');
  });

  it('resolves member briefing from members.meta.json when config members are missing', async () => {
    const claudeDir = makeClaudeDir();
    const configPath = path.join(claudeDir, 'teams', 'my-team', 'config.json');
    const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    config.language = 'en';
    delete config.members;
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2));
    fs.writeFileSync(
      path.join(claudeDir, 'teams', 'my-team', 'members.meta.json'),
      JSON.stringify(
        {
          version: 1,
          members: [{ name: 'bob', role: 'developer', workflow: 'Meta workflow' }],
        },
        null,
        2
      )
    );

    const controller = createController({ teamName: 'my-team', claudeDir });
    const briefing = await controller.tasks.memberBriefing('bob');

    expect(briefing).toContain('Role: developer.');
    expect(briefing).toContain('Meta workflow');
  });

  it('resolves member briefing from inbox presence when member metadata is not persisted yet', async () => {
    const claudeDir = makeClaudeDir();
    const configPath = path.join(claudeDir, 'teams', 'my-team', 'config.json');
    const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    delete config.members;
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2));
    fs.mkdirSync(path.join(claudeDir, 'teams', 'my-team', 'inboxes'), { recursive: true });
    fs.writeFileSync(path.join(claudeDir, 'teams', 'my-team', 'inboxes', 'carol.json'), '[]');

    const controller = createController({ teamName: 'my-team', claudeDir });
    const fromInboxBriefing = await controller.tasks.memberBriefing('carol');

    expect(fromInboxBriefing).toContain('Member briefing for carol on team "my-team" (my-team).');
    expect(fromInboxBriefing).toContain('Role: team member.');
  });

  it('rejects member briefing when member is unknown to config, members.meta, and inboxes', async () => {
    const claudeDir = makeClaudeDir();
    const configPath = path.join(claudeDir, 'teams', 'my-team', 'config.json');
    const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    delete config.members;
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2));

    const controller = createController({ teamName: 'my-team', claudeDir });
    await expect(controller.tasks.memberBriefing('dave')).rejects.toThrow(
      'Member not found in team metadata or inboxes: dave'
    );
  });

  it('ignores pseudo-recipient inbox files when resolving members', async () => {
    const claudeDir = makeClaudeDir();
    const configPath = path.join(claudeDir, 'teams', 'my-team', 'config.json');
    const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    delete config.members;
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2));
    const inboxDir = path.join(claudeDir, 'teams', 'my-team', 'inboxes');
    fs.mkdirSync(inboxDir, { recursive: true });
    fs.writeFileSync(path.join(inboxDir, 'cross-team:other-team.json'), '[]');
    fs.writeFileSync(path.join(inboxDir, 'other-team.alice.json'), '[]');
    fs.writeFileSync(path.join(inboxDir, 'cross_team_send.json'), '[]');

    const controller = createController({ teamName: 'my-team', claudeDir });
    await expect(controller.tasks.memberBriefing('cross-team:other-team')).rejects.toThrow(
      'Member not found in team metadata or inboxes: cross-team:other-team'
    );
    await expect(controller.tasks.memberBriefing('other-team.alice')).rejects.toThrow(
      'Member not found in team metadata or inboxes: other-team.alice'
    );
    await expect(controller.tasks.memberBriefing('cross_team_send')).rejects.toThrow(
      'Member not found in team metadata or inboxes: cross_team_send'
    );
  });

  it('rejects member briefing for explicitly removed members', async () => {
    const claudeDir = makeClaudeDir();
    fs.writeFileSync(
      path.join(claudeDir, 'teams', 'my-team', 'members.meta.json'),
      JSON.stringify(
        {
          version: 1,
          members: [{ name: 'carol', role: 'developer', removedAt: Date.now() }],
        },
        null,
        2
      )
    );

    const controller = createController({ teamName: 'my-team', claudeDir });
    await expect(controller.tasks.memberBriefing('carol')).rejects.toThrow(
      'Member is removed from the team: carol'
    );
  });

  it('creates a fresh registry entry when an old pid was recycled without stoppedAt', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const processesPath = path.join(claudeDir, 'teams', 'my-team', 'processes.json');

    fs.writeFileSync(
      processesPath,
      JSON.stringify(
        [
          {
            id: 'old-entry',
            pid: 999999,
            label: 'stale',
            registeredAt: '2024-01-01T00:00:00.000Z',
          },
        ],
        null,
        2
      )
    );

    const registered = controller.processes.registerProcess({
      pid: 999999,
      label: 'fresh',
    });

    expect(registered.id).not.toBe('old-entry');
    const rows = JSON.parse(fs.readFileSync(processesPath, 'utf8'));
    expect(rows).toHaveLength(2);
    expect(rows[0].stoppedAt).toBeTruthy();
    expect(rows[1].id).toBe(registered.id);
  });

  it('keeps assigned tasks pending by default, supports explicit immediate start, notifies owners, and groups briefing into actionable and awareness queues', async () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });

    const pendingTask = controller.tasks.createTask({
      subject: 'Queued task',
      description: 'Do this later',
      owner: 'bob',
      prompt: 'Check the migration plan first.',
    });
    const activeTask = controller.tasks.createTask({
      subject: 'Active task',
      description: 'Resume immediately',
      owner: 'bob',
      startImmediately: true,
    });
    const completedTask = controller.tasks.createTask({
      subject: 'Already done',
      description: 'Completed task description should stay out of compact rows',
      owner: 'bob',
    });
    controller.tasks.completeTask(completedTask.id, 'bob');
    controller.tasks.addTaskComment(activeTask.id, {
      from: 'bob',
      text: 'Resumed work with latest context.',
    });
    const needsFixTask = controller.tasks.createTask({
      subject: 'Fix after review',
      owner: 'bob',
      status: 'pending',
      reviewState: 'needsFix',
      createdAt: '2026-01-02T00:00:00.000Z',
      notifyOwner: false,
    });
    const reviewTask = controller.tasks.createTask({
      subject: 'Waiting for review',
      owner: 'bob',
      status: 'completed',
      reviewState: 'review',
      createdAt: '2026-01-03T00:00:00.000Z',
      notifyOwner: false,
    });
    const approvedTask = controller.tasks.createTask({
      subject: 'Approved work',
      owner: 'bob',
      status: 'completed',
      reviewState: 'approved',
      createdAt: '2026-01-04T00:00:00.000Z',
      notifyOwner: false,
    });

    const reassignedTask = controller.tasks.createTask({ subject: 'Reassigned later' });
    controller.tasks.setTaskOwner(reassignedTask.id, 'bob');

    expect(pendingTask.status).toBe('pending');
    expect(activeTask.status).toBe('in_progress');

    const ownerInboxPath = path.join(claudeDir, 'teams', 'my-team', 'inboxes', 'bob.json');
    const ownerInbox = JSON.parse(fs.readFileSync(ownerInboxPath, 'utf8'));
    expect(ownerInbox).toHaveLength(4);
    expect(ownerInbox[0].summary).toContain(`#${pendingTask.displayId}`);
    expect(ownerInbox[0].text).toContain('task_get');
    expect(ownerInbox[0].text).toContain(
      'Assignment notifications can become stale after a reassignment or completion.'
    );
    expect(ownerInbox[0].text).toContain(
      'or task.status is completed or deleted, do not start or reopen the task'
    );
    expect(ownerInbox[0].text).toContain('task_start');
    expect(ownerInbox[0].text).toContain('task_add_comment');
    expect(ownerInbox[0].text).toContain(
      'If you are idle and this task is ready to start, start it now.'
    );
    expect(ownerInbox[0].text).toContain(
      'If you are busy, blocked, or still need more context, immediately add a short task comment'
    );
    expect(ownerInbox[0].text).toContain('Description:');
    expect(ownerInbox[0].text).toContain('Do this later');
    expect(ownerInbox[0].text).toContain('Instructions:');
    expect(ownerInbox[0].text).toContain('Check the migration plan first.');
    expect(ownerInbox[0].leadSessionId).toBe('lead-session-1');
    expect(ownerInbox[3].summary).toContain(`#${reassignedTask.displayId}`);
    expect(ownerInbox[3].text).toContain(
      'If you are idle and this task is ready to start, start it now.'
    );
    expect(ownerInbox[3].text).toContain('task_add_comment');

    const briefing = await controller.tasks.taskBriefing('bob');
    expect(briefing).toContain(
      'Primary queue for bob. Act only on Actionable items. Awareness items are watch-only context unless the lead reroutes the task or you become the actionOwner.'
    );
    expect(briefing).toContain(
      'Use task_list only to search/browse inventory rows, not as your working queue.'
    );
    expect(briefing).toContain('Actionable:');
    expect(briefing).toContain(`#${activeTask.displayId}`);
    expect(briefing).toContain('Description: Resume immediately');
    expect(briefing).toContain('Resumed work with latest context.');
    expect(briefing).toContain(`#${needsFixTask.displayId}`);
    expect(briefing).toContain('reason=needs_fix');
    expect(briefing).toContain(`#${pendingTask.displayId}`);
    expect(briefing).not.toContain('Description: Do this later');
    expect(briefing).toContain('Awareness:');
    expect(briefing).toContain(`#${reviewTask.displayId}`);
    expect(briefing).toContain('reason=review_reviewer_missing');
    expect(briefing).toContain(`#${completedTask.displayId}`);
    expect(briefing).not.toContain('Completed task description should stay out of compact rows');
    expect(briefing).toContain(`#${approvedTask.displayId}`);
    expect(briefing).toContain('Counters: actionable=4, awareness=3');
  });

  it('revokes the previous owner notification when a live task is reassigned', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });

    const task = controller.tasks.createTask({
      subject: 'Move before work starts',
      owner: 'alice',
      createdBy: 'user',
    });
    controller.tasks.setTaskOwner(task.id, 'bob', 'user');

    const aliceInbox = JSON.parse(
      fs.readFileSync(path.join(claudeDir, 'teams', 'my-team', 'inboxes', 'alice.json'), 'utf8')
    );
    const bobInbox = JSON.parse(
      fs.readFileSync(path.join(claudeDir, 'teams', 'my-team', 'inboxes', 'bob.json'), 'utf8')
    );

    expect(aliceInbox).toHaveLength(2);
    expect(aliceInbox[0].text).toContain('New task assigned to you:');
    expect(aliceInbox[1]).toMatchObject({
      from: 'user',
      summary: `Task #${task.displayId} reassigned away from you`,
      source: 'system_notification',
    });
    expect(aliceInbox[1].text).toContain('was reassigned away from you to @bob');
    expect(aliceInbox[1].text).toContain('This supersedes any earlier assignment notification');
    expect(aliceInbox[1].text).toContain('Stop work on it');

    expect(bobInbox).toHaveLength(1);
    expect(bobInbox[0].text).toContain('New task assigned to you:');
    expect(bobInbox[0].text).toContain(
      'Assignment notifications can become stale after a reassignment or completion.'
    );
  });

  it('treats stale legacy terminal reviewState on pending tasks as owner-ready work', async () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });

    const staleTask = controller.tasks.createTask({
      subject: 'Legacy stale approved task',
      owner: 'bob',
      status: 'pending',
      reviewState: 'approved',
      notifyOwner: false,
    });

    const briefing = await controller.tasks.taskBriefing('bob');
    const staleLine = briefing.split('\n').find((line) => line.includes(`#${staleTask.displayId}`));
    expect(staleLine).toContain('[status=pending]');
    expect(staleLine).not.toContain('review=');
    expect(staleLine).toContain('reason=owner_ready');

    const rows = controller.tasks.listTaskInventory({ owner: 'bob' });
    expect(rows.find((row) => row.id === staleTask.id)).toMatchObject({
      status: 'pending',
      reviewState: 'none',
    });
  });

  it('reconciles stale kanban rows and linked inbox comments idempotently', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const task = controller.tasks.createTask({
      subject: 'Ship migration',
      owner: 'bob',
    });

    const kanbanPath = path.join(claudeDir, 'teams', 'my-team', 'kanban-state.json');
    fs.writeFileSync(
      kanbanPath,
      JSON.stringify(
        {
          teamName: 'my-team',
          reviewers: [],
          tasks: {
            [task.id]: { column: 'review', movedAt: '2026-01-01T00:00:00.000Z', reviewer: null },
            staleTask: { column: 'approved', movedAt: '2026-01-01T00:00:00.000Z' },
          },
          columnOrder: {
            review: [task.id, 'staleTask'],
            approved: ['staleTask'],
          },
        },
        null,
        2
      )
    );

    const inboxDir = path.join(claudeDir, 'teams', 'my-team', 'inboxes');
    fs.mkdirSync(inboxDir, { recursive: true });
    fs.writeFileSync(
      path.join(inboxDir, 'bob.json'),
      JSON.stringify(
        [
          {
            from: 'alice',
            to: 'bob',
            summary: `Please revisit #${task.displayId}`,
            messageId: 'm-1',
            timestamp: '2026-02-23T10:00:00.000Z',
            read: false,
            text: 'Need one more verification pass.',
          },
          {
            from: 'team-lead',
            to: 'bob',
            summary: `Comment on #${task.displayId}`,
            messageId: 'm-2',
            timestamp: '2026-02-23T11:00:00.000Z',
            read: false,
            text:
              `**Comment on task #${task.displayId}**\n> Ship migration\n\n> Heads up\n\n` +
              '<agent-block>\nReply to this comment using:\nnode "tool.js" --team my-team task comment 1 --text "..." --from "bob"\n</agent-block>',
          },
        ],
        null,
        2
      )
    );

    const first = controller.maintenance.reconcileArtifacts({ reason: 'manual' });
    expect(first.staleKanbanEntriesRemoved).toBe(1);
    expect(first.staleColumnOrderRefsRemoved).toBe(2);
    expect(first.linkedCommentsCreated).toBe(1);

    const reloaded = controller.tasks.getTask(task.id);
    expect(reloaded.comments).toHaveLength(1);
    expect(reloaded.comments[0].id).toBe('msg-m-1');
    expect(reloaded.comments[0].text).toBe('Need one more verification pass.');

    const cleanedKanban = JSON.parse(fs.readFileSync(kanbanPath, 'utf8'));
    expect(cleanedKanban.tasks.staleTask).toBeUndefined();
    expect(cleanedKanban.columnOrder.review).toEqual([task.id]);
    expect(cleanedKanban.columnOrder.approved).toBeUndefined();

    const second = controller.maintenance.reconcileArtifacts({ reason: 'manual' });
    expect(second.staleKanbanEntriesRemoved).toBe(0);
    expect(second.staleColumnOrderRefsRemoved).toBe(0);
    expect(second.linkedCommentsCreated).toBe(0);
  });

  it('holds the board lock while reconcileArtifacts syncs linked comments', () => {
    const taskStore = require('../src/internal/taskStore.js');
    const { getTeamBoardLockContext } = require('../src/internal/boardLock.js');

    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const task = controller.tasks.createTask({ subject: 'Locked reconcile', owner: 'bob' });
    const paths = { teamDir: path.join(claudeDir, 'teams', 'my-team') };

    const inboxDir = path.join(claudeDir, 'teams', 'my-team', 'inboxes');
    fs.mkdirSync(inboxDir, { recursive: true });
    fs.writeFileSync(
      path.join(inboxDir, 'bob.json'),
      JSON.stringify(
        [
          {
            from: 'alice',
            to: 'bob',
            summary: `Please revisit #${task.displayId}`,
            messageId: 'lock-m-1',
            timestamp: '2026-02-23T10:00:00.000Z',
            read: false,
            text: 'Sync this comment under the lock.',
          },
        ],
        null,
        2
      )
    );

    const original = taskStore.addTaskComment;
    let lockHeldDuringWrite = null;
    const spy = vi.spyOn(taskStore, 'addTaskComment').mockImplementation((...args) => {
      // The write must run under the board lock so a concurrent cross-process
      // mutation cannot be clobbered by reconcile's read-modify-write.
      lockHeldDuringWrite = getTeamBoardLockContext(paths) !== undefined;
      return original(...args);
    });

    try {
      const result = controller.maintenance.reconcileArtifacts({ reason: 'manual' });
      expect(result.linkedCommentsCreated).toBe(1);
      expect(lockHeldDuringWrite).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });

  it('tracks lifecycle history and intervals without duplicate same-status transitions', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const task = controller.tasks.createTask({ subject: 'Lifecycle task' });

    expect(task.status).toBe('pending');
    expect(task.historyEvents).toHaveLength(1);
    expect(task.workIntervals).toBeUndefined();

    const started = controller.tasks.startTask(task.id, 'bob');
    const startedAgain = controller.tasks.startTask(task.id, 'bob');
    const completed = controller.tasks.completeTask(task.id, 'bob');
    const completedAgain = controller.tasks.completeTask(task.id, 'bob');
    const deleted = controller.tasks.softDeleteTask(task.id, 'bob');
    const restored = controller.tasks.restoreTask(task.id, 'bob');

    expect(started.status).toBe('in_progress');
    expect(startedAgain.historyEvents).toHaveLength(2);
    expect(startedAgain.workIntervals).toHaveLength(1);
    expect(startedAgain.workIntervals[0].startedAt).toBeTruthy();

    expect(completed.status).toBe('completed');
    expect(completedAgain.historyEvents).toHaveLength(3);
    expect(completedAgain.workIntervals).toHaveLength(1);
    expect(completedAgain.workIntervals[0].completedAt).toBeTruthy();

    expect(deleted.status).toBe('deleted');
    expect(deleted.deletedAt).toBeTruthy();
    expect(restored.status).toBe('pending');
    expect(restored.deletedAt).toBeUndefined();
    expect(restored.historyEvents).toHaveLength(5);

    // Verify the event sequence: task_created, then 4 status_changed events
    const types = restored.historyEvents.map((e) => e.type);
    expect(types).toEqual([
      'task_created',
      'status_changed',
      'status_changed',
      'status_changed',
      'status_changed',
    ]);

    // Verify the status flow: pending -> in_progress -> completed -> deleted -> pending
    const firstEvent = restored.historyEvents[0];
    expect(firstEvent.status).toBe('pending');
    const statusChanges = restored.historyEvents.slice(1).map((e) => e.to);
    expect(statusChanges).toEqual(['in_progress', 'completed', 'deleted', 'pending']);
  });

  it('does not treat malformed empty completedAt work intervals as already open', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const task = controller.tasks.createTask({ subject: 'Malformed work interval' });
    const taskPath = path.join(claudeDir, 'tasks', 'my-team', `${task.id}.json`);
    const rawTask = JSON.parse(fs.readFileSync(taskPath, 'utf8'));
    rawTask.workIntervals = [{ startedAt: '2026-01-01T00:00:00.000Z', completedAt: '' }];
    fs.writeFileSync(taskPath, JSON.stringify(rawTask, null, 2));

    controller.tasks.startTask(task.id, 'bob');
    const reloaded = controller.tasks.getTask(task.id);

    expect(reloaded.workIntervals).toHaveLength(2);
    expect(reloaded.workIntervals[0].completedAt).toBe('');
    expect(reloaded.workIntervals[1].completedAt).toBeUndefined();
  });

  it('tracks owner assignment history without duplicate same-owner events', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const task = controller.tasks.createTask({ subject: 'Owner history' });

    controller.tasks.setTaskOwner(task.id, 'bob', 'team-lead');
    controller.tasks.setTaskOwner(task.id, 'bob', 'team-lead');
    controller.tasks.setTaskOwner(task.id, 'alice', 'team-lead');
    controller.tasks.setTaskOwner(task.id, null, 'team-lead');

    const ownerEvents = controller.tasks
      .getTask(task.id)
      .historyEvents.filter((event) => event.type === 'owner_changed');

    expect(ownerEvents).toHaveLength(3);
    expect(ownerEvents[0]).toMatchObject({ to: 'bob', actor: 'team-lead' });
    expect(ownerEvents[1]).toMatchObject({ from: 'bob', to: 'alice', actor: 'team-lead' });
    expect(ownerEvents[2]).toMatchObject({ from: 'alice', actor: 'team-lead' });
    expect(ownerEvents[2].to).toBeUndefined();
  });

  it('wraps review instructions in the canonical agent block format used by the UI', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const task = controller.tasks.createTask({ subject: 'Review me', owner: 'bob' });

    controller.kanban.addReviewer('alice');
    controller.tasks.completeTask(task.id, 'bob');
    controller.review.requestReview(task.id, { from: 'team-lead' });

    const reviewerInboxPath = path.join(claudeDir, 'teams', 'my-team', 'inboxes', 'alice.json');
    // The reviewer here is also the lead, so the board's completion notice
    // lands in the same inbox; this case is about the review request.
    const inbox = JSON.parse(fs.readFileSync(reviewerInboxPath, 'utf8')).filter(
      (row) => !String(row.messageId || '').startsWith('board-complete:')
    );

    expect(inbox).toHaveLength(1);
    expect(inbox[0].text).toContain('<info_for_agent>');
    expect(inbox[0].text).toContain('CURRENT review cycle');
    expect(inbox[0].text).toContain('Before declaring it duplicate, call task_get');
    expect(inbox[0].text).toContain('reviewState/status');
    expect(inbox[0].text).toContain('review_approve');
    expect(inbox[0].text).not.toContain('<agent-block>');
    expect(inbox[0].leadSessionId).toBe('lead-session-1');
  });

  it('ignores mismatched leadSessionId placeholders on review_request and uses canonical config session', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const task = controller.tasks.createTask({ subject: 'Review me', owner: 'bob' });

    controller.kanban.addReviewer('alice');
    controller.tasks.completeTask(task.id, 'bob');
    controller.review.requestReview(task.id, {
      from: 'team-lead',
      leadSessionId: 'team-lead',
    });

    const reviewerInboxPath = path.join(claudeDir, 'teams', 'my-team', 'inboxes', 'alice.json');
    // The reviewer here is also the lead, so the board's completion notice
    // lands in the same inbox; this case is about the review request.
    const inbox = JSON.parse(fs.readFileSync(reviewerInboxPath, 'utf8')).filter(
      (row) => !String(row.messageId || '').startsWith('board-complete:')
    );

    expect(inbox).toHaveLength(1);
    expect(inbox[0].leadSessionId).toBe('lead-session-1');
  });

  it('starts review idempotently after review_request', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const task = controller.tasks.createTask({ subject: 'Review me', owner: 'bob' });

    controller.tasks.completeTask(task.id, 'bob');
    controller.review.requestReview(task.id, { from: 'team-lead', reviewer: 'alice' });

    const result = controller.review.startReview(task.id, { from: 'alice' });
    expect(result.ok).toBe(true);
    expect(result.taskId).toBe(task.id);
    expect(result.displayId).toBe(task.displayId);
    expect(result.column).toBe('review');

    // Verify kanban state
    const kanbanState = controller.kanban.getKanbanState();
    expect(kanbanState.tasks[task.id].column).toBe('review');

    // Verify task reviewState
    const updatedTask = controller.tasks.getTask(task.id);
    expect(updatedTask.reviewState).toBe('review');

    // Verify history event
    const reviewEvent = updatedTask.historyEvents.find((e) => e.type === 'review_started');
    expect(reviewEvent).toBeDefined();
    expect(reviewEvent.from).toBe('review');
    expect(reviewEvent.to).toBe('review');
    expect(reviewEvent.actor).toBe('alice');
    expect(updatedTask.reviewIntervals).toHaveLength(1);
    expect(updatedTask.reviewIntervals[0].reviewer).toBe('alice');
    expect(updatedTask.reviewIntervals[0].startedAt).toBeTruthy();
    expect(updatedTask.reviewIntervals[0].completedAt).toBeUndefined();

    // Idempotent: calling again should also succeed without duplicate events
    const again = controller.review.startReview(task.id, { from: 'alice' });
    expect(again.ok).toBe(true);
    const reloaded = controller.tasks.getTask(task.id);
    const startedEvents = reloaded.historyEvents.filter((e) => e.type === 'review_started');
    expect(startedEvents).toHaveLength(1);
    expect(reloaded.reviewIntervals).toHaveLength(1);
  });

  it('closes review intervals when review is approved or changes are requested', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const approvedTask = controller.tasks.createTask({ subject: 'Approve review', owner: 'bob' });

    controller.tasks.completeTask(approvedTask.id, 'bob');
    controller.review.requestReview(approvedTask.id, { from: 'team-lead', reviewer: 'alice' });
    controller.review.startReview(approvedTask.id, { from: 'alice' });
    const approved = controller.review.approveReview(approvedTask.id, { from: 'alice' });

    expect(approved.reviewIntervals).toHaveLength(1);
    expect(approved.reviewIntervals[0].reviewer).toBe('alice');
    expect(approved.reviewIntervals[0].completedAt).toBeTruthy();

    const changesTask = controller.tasks.createTask({ subject: 'Request changes', owner: 'bob' });
    controller.tasks.completeTask(changesTask.id, 'bob');
    controller.review.requestReview(changesTask.id, { from: 'team-lead', reviewer: 'alice' });
    controller.review.startReview(changesTask.id, { from: 'alice' });
    const changed = controller.review.requestChanges(changesTask.id, {
      from: 'alice',
      comment: 'Needs a fix.',
    });

    expect(changed.reviewIntervals).toHaveLength(1);
    expect(changed.reviewIntervals[0].reviewer).toBe('alice');
    expect(changed.reviewIntervals[0].completedAt).toBeTruthy();
  });

  it('does not treat malformed empty completedAt review intervals as already open', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const task = controller.tasks.createTask({ subject: 'Review me', owner: 'bob' });

    controller.tasks.completeTask(task.id, 'bob');
    controller.review.requestReview(task.id, { from: 'team-lead', reviewer: 'alice' });

    const taskPath = path.join(claudeDir, 'tasks', 'my-team', `${task.id}.json`);
    const rawTask = JSON.parse(fs.readFileSync(taskPath, 'utf8'));
    rawTask.reviewIntervals = [
      { reviewer: 'alice', startedAt: '2026-01-01T00:00:00.000Z', completedAt: '' },
    ];
    fs.writeFileSync(taskPath, JSON.stringify(rawTask, null, 2));

    controller.review.startReview(task.id, { from: 'alice' });
    const reloaded = controller.tasks.getTask(task.id);

    expect(reloaded.reviewIntervals).toHaveLength(2);
    expect(reloaded.reviewIntervals[0].completedAt).toBe('');
    expect(reloaded.reviewIntervals[1].reviewer).toBe('alice');
    expect(reloaded.reviewIntervals[1].completedAt).toBeUndefined();
  });

  it('records review_start after review_request and surfaces review_in_progress for the reviewer', async () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const task = controller.tasks.createTask({ subject: 'Queued for review', owner: 'bob' });

    controller.tasks.completeTask(task.id, 'bob');
    controller.review.requestReview(task.id, { from: 'team-lead', reviewer: 'alice' });
    const started = controller.review.startReview(task.id, { from: 'alice' });

    expect(started.ok).toBe(true);
    const reloaded = controller.tasks.getTask(task.id);
    const requestedEvents = reloaded.historyEvents.filter((e) => e.type === 'review_requested');
    const startedEvents = reloaded.historyEvents.filter((e) => e.type === 'review_started');
    expect(requestedEvents).toHaveLength(1);
    expect(startedEvents).toHaveLength(1);
    expect(startedEvents[0].from).toBe('review');
    expect(startedEvents[0].to).toBe('review');
    expect(startedEvents[0].actor).toBe('alice');

    const reviewerBriefing = await controller.tasks.taskBriefing('alice');
    expect(reviewerBriefing).toContain(`#${task.displayId}`);
    expect(reviewerBriefing).toContain('reason=review_in_progress');
    expect(reviewerBriefing).toContain('reviewer=alice');
  });

  it('uses the assigned reviewer when review_start omits from', async () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const task = controller.tasks.createTask({
      subject: 'Queued for implicit reviewer',
      owner: 'bob',
    });

    controller.tasks.completeTask(task.id, 'bob');
    controller.review.requestReview(task.id, { from: 'team-lead', reviewer: 'alice' });
    controller.review.startReview(task.id);

    const reloaded = controller.tasks.getTask(task.id);
    const startedEvent = reloaded.historyEvents.find((event) => event.type === 'review_started');
    expect(startedEvent.actor).toBe('alice');

    const reviewerBriefing = await controller.tasks.taskBriefing('alice');
    expect(reviewerBriefing).toContain(`#${task.displayId}`);
    expect(reviewerBriefing).toContain('reason=review_in_progress');
    expect(reviewerBriefing).toContain('reviewer=alice');
  });

  it('rejects review terminal transitions outside active completed review tasks', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });

    const pendingTask = controller.tasks.createTask({ subject: 'Pending task', owner: 'bob' });
    expect(() => controller.review.approveReview(pendingTask.id, { from: 'alice' })).toThrow(
      'must be completed before approval'
    );

    const completedTask = controller.tasks.createTask({
      subject: 'Completed but not review',
      owner: 'bob',
    });
    controller.tasks.completeTask(completedTask.id, 'bob');
    expect(() =>
      controller.review.requestChanges(completedTask.id, { from: 'alice', comment: 'Fix it' })
    ).toThrow('must be in review before requesting changes');

    const deletedTask = controller.tasks.createTask({
      subject: 'Deleted review task',
      owner: 'bob',
    });
    controller.tasks.softDeleteTask(deletedTask.id, 'bob');
    expect(() => controller.review.approveReview(deletedTask.id, { from: 'alice' })).toThrow(
      'is deleted'
    );
    expect(() =>
      controller.review.requestChanges(deletedTask.id, { from: 'alice', comment: 'Fix it' })
    ).toThrow('is deleted');
    expect(controller.tasks.getTask(deletedTask.id).status).toBe('deleted');
  });

  it('allows direct manual approval kanban shortcut for completed tasks outside review', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const task = controller.tasks.createTask({
      subject: 'Completed manual shortcut',
      owner: 'bob',
    });

    controller.tasks.completeTask(task.id, 'bob');

    expect(() => controller.review.approveReview(task.id, { from: 'alice' })).toThrow(
      'must be in review before approval'
    );
    expect(() => controller.kanban.setKanbanColumn(task.id, 'approved')).toThrow(
      'must already be approved'
    );

    const state = controller.kanban.setKanbanColumn(task.id, 'approved', {
      transition: 'manual_approve',
    });
    expect(state.tasks[task.id].column).toBe('approved');
    const approvedTask = controller.tasks.getTask(task.id);
    expect(approvedTask.reviewState).toBe('approved');
    expect(
      (approvedTask.historyEvents || []).filter((event) => event.type === 'review_approved')
    ).toHaveLength(0);
  });

  it('rejects review_start outside active review and keeps owner routing intact', async () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });

    const pendingTask = controller.tasks.createTask({
      subject: 'Pending implementation',
      owner: 'bob',
    });
    expect(() => controller.review.startReview(pendingTask.id, { from: 'alice' })).toThrow(
      'must be completed before starting review'
    );
    expect(controller.tasks.getTask(pendingTask.id).reviewState).toBe('none');

    const completedTask = controller.tasks.createTask({
      subject: 'Completed without review request',
      owner: 'bob',
    });
    controller.tasks.completeTask(completedTask.id, 'bob');
    expect(() => controller.review.startReview(completedTask.id, { from: 'alice' })).toThrow(
      'must be in review before starting review'
    );

    const bobBriefing = await controller.tasks.taskBriefing('bob');
    expect(bobBriefing).toContain(`#${pendingTask.displayId}`);
    expect(bobBriefing).toContain('actionOwner=@bob');
    expect(bobBriefing).not.toContain('reason=review_in_progress');
  });

  it('rejects direct kanban lifecycle bypasses while allowing repair of matching review state', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });

    const pendingTask = controller.tasks.createTask({
      subject: 'Kanban bypass pending',
      owner: 'bob',
    });
    expect(() => controller.kanban.setKanbanColumn(pendingTask.id, 'approved')).toThrow(
      'must be completed before moving to APPROVED column'
    );

    const completedTask = controller.tasks.createTask({
      subject: 'Kanban bypass completed',
      owner: 'bob',
    });
    controller.tasks.completeTask(completedTask.id, 'bob');
    expect(() => controller.kanban.setKanbanColumn(completedTask.id, 'review')).toThrow(
      'must be in review before moving to REVIEW column'
    );

    controller.review.requestReview(completedTask.id, { from: 'team-lead', reviewer: 'alice' });
    const kanbanPath = path.join(claudeDir, 'teams', 'my-team', 'kanban-state.json');
    const state = JSON.parse(fs.readFileSync(kanbanPath, 'utf8'));
    delete state.tasks[completedTask.id];
    fs.writeFileSync(kanbanPath, JSON.stringify(state, null, 2));

    controller.kanban.setKanbanColumn(completedTask.id, 'review');
    expect(controller.kanban.getKanbanState().tasks[completedTask.id].column).toBe('review');
  });

  it('rejects review_request for already approved tasks until work is reopened', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const task = controller.tasks.createTask({ subject: 'Approved terminal task', owner: 'bob' });

    controller.tasks.completeTask(task.id, 'bob');
    controller.review.requestReview(task.id, { from: 'team-lead', reviewer: 'alice' });
    controller.review.startReview(task.id, { from: 'alice' });
    controller.review.approveReview(task.id, { from: 'alice' });

    expect(() =>
      controller.review.requestReview(task.id, { from: 'team-lead', reviewer: 'alice' })
    ).toThrow('is already approved');
    expect(controller.tasks.getTask(task.id).reviewState).toBe('approved');
    expect(controller.kanban.getKanbanState().tasks[task.id].column).toBe('approved');
  });

  it('repairs kanban on idempotent review transitions without duplicate history', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const task = controller.tasks.createTask({ subject: 'Repair review column', owner: 'bob' });

    controller.tasks.completeTask(task.id, 'bob');
    controller.review.requestReview(task.id, { from: 'team-lead', reviewer: 'alice' });
    controller.review.startReview(task.id, { from: 'alice' });

    const kanbanPath = path.join(claudeDir, 'teams', 'my-team', 'kanban-state.json');
    const reviewState = JSON.parse(fs.readFileSync(kanbanPath, 'utf8'));
    delete reviewState.tasks[task.id];
    reviewState.columnOrder = { review: [] };
    fs.writeFileSync(kanbanPath, JSON.stringify(reviewState, null, 2));

    controller.review.startReview(task.id, { from: 'alice' });
    expect(controller.kanban.getKanbanState().tasks[task.id].column).toBe('review');
    expect(
      controller.tasks
        .getTask(task.id)
        .historyEvents.filter((event) => event.type === 'review_started')
    ).toHaveLength(1);

    controller.review.approveReview(task.id, { from: 'alice' });
    const approvedState = JSON.parse(fs.readFileSync(kanbanPath, 'utf8'));
    delete approvedState.tasks[task.id];
    approvedState.columnOrder = { approved: [] };
    fs.writeFileSync(kanbanPath, JSON.stringify(approvedState, null, 2));

    const approvedAgain = controller.review.approveReview(task.id, { from: 'alice' });
    expect(approvedAgain.alreadyApproved).toBe(true);
    expect(controller.kanban.getKanbanState().tasks[task.id].column).toBe('approved');
    expect(
      controller.tasks
        .getTask(task.id)
        .historyEvents.filter((event) => event.type === 'review_approved')
    ).toHaveLength(1);
  });

  it('throws when starting review on a deleted task', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const task = controller.tasks.createTask({ subject: 'Deleted task', owner: 'bob' });
    controller.tasks.softDeleteTask(task.id, 'bob');

    expect(() => controller.review.startReview(task.id, { from: 'alice' })).toThrow('is deleted');
  });

  it('clears stale needsFix reviewState when owner restarts work', async () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const task = controller.tasks.createTask({ subject: 'Needs fix restart', owner: 'bob' });

    controller.tasks.completeTask(task.id, 'bob');
    controller.review.requestReview(task.id, { from: 'team-lead', reviewer: 'alice' });
    controller.review.requestChanges(task.id, { from: 'alice', comment: 'Please fix.' });
    const started = controller.tasks.startTask(task.id, 'bob');

    expect(started.status).toBe('in_progress');
    expect(started.reviewState).toBe('none');
    expect(controller.tasks.getTask(task.id).reviewState).toBe('none');
    expect(controller.tasks.listTaskInventory({ owner: 'bob' })[0].reviewState).toBe('none');

    const briefing = await controller.tasks.taskBriefing('bob');
    expect(briefing).toContain('reason=owner_executing');
    expect(briefing).not.toContain('reason=needs_fix');
  });

  it('persists full inbox metadata through controller messages.sendMessage', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });

    const sent = controller.messages.sendMessage({
      to: 'bob',
      from: 'team-lead',
      text: 'Need your review',
      summary: 'Review request',
      commentId: 'comment-123',
      relayOfMessageId: 'm-original-1',
      source: 'system_notification',
      messageKind: 'member_work_sync_nudge',
      workSyncIntent: 'review_pickup',
      workSyncIntentKey: 'review-pickup:evt-1',
      workSyncReviewRequestEventIds: ['evt-1'],
      leadSessionId: 'session-42',
      attachments: [{ id: 'a1', filename: 'note.txt', mimeType: 'text/plain', size: 7 }],
    });

    expect(sent.deliveredToInbox).toBe(true);
    expect(sent.messageId).toBeTruthy();

    const inboxPath = path.join(claudeDir, 'teams', 'my-team', 'inboxes', 'bob.json');
    const rows = JSON.parse(fs.readFileSync(inboxPath, 'utf8'));
    expect(rows).toHaveLength(1);
    expect(rows[0].source).toBe('system_notification');
    expect(rows[0].messageKind).toBe('member_work_sync_nudge');
    expect(rows[0].workSyncIntent).toBe('review_pickup');
    expect(rows[0].workSyncIntentKey).toBe('review-pickup:evt-1');
    expect(rows[0].workSyncReviewRequestEventIds).toEqual(['evt-1']);
    expect(rows[0].commentId).toBe('comment-123');
    expect(rows[0].relayOfMessageId).toBe('m-original-1');
    expect(rows[0].leadSessionId).toBe('session-42');
    expect(rows[0].attachments[0].filename).toBe('note.txt');
  });

  it('rejects unsafe configured member names before inbox path construction', () => {
    const claudeDir = makeClaudeDir();
    const configPath = path.join(claudeDir, 'teams', 'my-team', 'config.json');
    fs.writeFileSync(
      configPath,
      JSON.stringify(
        {
          name: 'my-team',
          members: [
            { name: '../config', role: 'developer' },
            { name: 'alice', role: 'team-lead' },
          ],
        },
        null,
        2
      )
    );
    const originalConfig = fs.readFileSync(configPath, 'utf8');
    const controller = createController({ teamName: 'my-team', claudeDir });

    expect(() =>
      controller.messages.sendMessage({
        to: '../config',
        from: 'alice',
        text: 'should not overwrite config',
      })
    ).toThrow('Unknown to: ../config');
    expect(fs.readFileSync(configPath, 'utf8')).toBe(originalConfig);
  });

  it('does not overwrite a corrupt inbox JSON file when appending a message', () => {
    const claudeDir = makeClaudeDir();
    const inboxDir = path.join(claudeDir, 'teams', 'my-team', 'inboxes');
    const inboxPath = path.join(inboxDir, 'bob.json');
    fs.mkdirSync(inboxDir, { recursive: true });
    fs.writeFileSync(inboxPath, '{not json', 'utf8');
    const controller = createController({ teamName: 'my-team', claudeDir });

    expect(() =>
      controller.messages.sendMessage({
        to: 'bob',
        from: 'alice',
        text: 'after corruption',
      })
    ).toThrow();
    expect(fs.readFileSync(inboxPath, 'utf8')).toBe('{not json');
  });

  it('keeps concurrent controller message appends from separate processes', async () => {
    const claudeDir = makeClaudeDir();
    const inboxPath = path.join(claudeDir, 'teams', 'my-team', 'inboxes', 'bob.json');
    const controllerEntry = path.join(__dirname, '..', 'src', 'index.js');

    await Promise.all(
      ['one', 'two', 'three', 'four'].map((label) =>
        runControllerMessageProcess({
          CLAUDE_DIR: claudeDir,
          CONTROLLER_ENTRY: controllerEntry,
          INBOX_PATH: inboxPath,
          MESSAGE_ID: `msg-${label}`,
          MESSAGE_TEXT: `parallel ${label}`,
        })
      )
    );

    const rows = JSON.parse(fs.readFileSync(inboxPath, 'utf8'));
    expect(rows).toHaveLength(4);
    expect(rows.map((row) => row.messageId).sort()).toEqual([
      'msg-four',
      'msg-one',
      'msg-three',
      'msg-two',
    ]);
  });

  it('persists slash command metadata through controller messages.appendSentMessage', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });

    controller.messages.appendSentMessage({
      from: 'user',
      to: 'alice',
      text: '/compact keep only kanban context',
      messageKind: 'slash_command',
      slashCommand: {
        name: 'compact',
        command: '/compact',
        args: 'keep only kanban context',
        knownDescription: 'Compact the active context',
      },
    });

    controller.messages.appendSentMessage({
      from: 'alice',
      to: 'user',
      text: 'Compacted context.',
      messageKind: 'slash_command_result',
      commandOutput: {
        stream: 'stdout',
        commandLabel: '/compact',
      },
    });

    const sentPath = path.join(claudeDir, 'teams', 'my-team', 'sentMessages.json');
    const rows = JSON.parse(fs.readFileSync(sentPath, 'utf8'));
    expect(rows).toHaveLength(2);
    expect(rows[0].messageKind).toBe('slash_command');
    expect(rows[0].slashCommand).toMatchObject({
      name: 'compact',
      command: '/compact',
      args: 'keep only kanban context',
    });
    expect(rows[1].messageKind).toBe('slash_command_result');
    expect(rows[1].commandOutput).toEqual({
      stream: 'stdout',
      commandLabel: '/compact',
    });
  });

  it('canonicalizes local message recipients and guards user-directed sender identity', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });

    controller.messages.sendMessage({
      to: 'team-lead',
      from: 'bob',
      text: 'Need lead input',
      summary: 'Lead input',
      actionMode: 'ask',
    });

    const leadInboxPath = path.join(claudeDir, 'teams', 'my-team', 'inboxes', 'alice.json');
    const leadRows = JSON.parse(fs.readFileSync(leadInboxPath, 'utf8'));
    expect(leadRows).toHaveLength(1);
    expect(leadRows[0].to).toBe('alice');
    expect(leadRows[0].from).toBe('bob');
    expect(leadRows[0].actionMode).toBe('ask');

    controller.messages.sendMessage({
      to: 'user',
      from: 'lead',
      text: 'Visible user reply',
      summary: 'Reply',
    });

    const userInboxPath = path.join(claudeDir, 'teams', 'my-team', 'inboxes', 'user.json');
    const userRows = JSON.parse(fs.readFileSync(userInboxPath, 'utf8'));
    expect(userRows).toHaveLength(1);
    expect(userRows[0].to).toBe('user');
    expect(userRows[0].from).toBe('alice');

    expect(() =>
      controller.messages.sendMessage({
        to: 'user',
        text: 'Missing sender',
      })
    ).toThrow('message_send to user requires from to be the responding team member name');

    expect(() =>
      controller.messages.sendMessage({
        to: 'other-team.alice',
        from: 'bob',
        text: 'Wrong transport',
      })
    ).toThrow('message_send cannot target another team. Use cross_team_send with toTeam.');

    expect(() =>
      controller.messages.sendMessage({
        to: 'cross_team_send',
        from: 'bob',
        text: 'Wrong transport',
      })
    ).toThrow('message_send cannot target cross_team_send. Use cross_team_send with toTeam.');
  });

  it('prevents agent-facing message_send from impersonating the human user', () => {
    const claudeDir = makeClaudeDir();
    const appController = createController({ teamName: 'my-team', claudeDir });
    const agentController = createController({
      teamName: 'my-team',
      claudeDir,
      allowUserMessageSender: false,
    });

    const appMessage = appController.messages.sendMessage({
      to: 'team-lead',
      from: 'user',
      text: 'Real user question.',
      summary: 'User question',
    });
    expect(appMessage.deliveredToInbox).toBe(true);

    expect(() =>
      agentController.messages.sendMessage({
        to: 'team-lead',
        from: 'user',
        text: 'Forged user message.',
        summary: 'Forged',
      })
    ).toThrow('message_send from user is reserved for the human user');

    expect(() =>
      agentController.messages.sendMessage({
        to: 'team-lead',
        text: 'Missing sender should not default to user.',
      })
    ).toThrow('message_send requires from to be your configured teammate name');

    const agentMessage = agentController.messages.sendMessage({
      to: 'team-lead',
      from: 'bob',
      text: 'Legitimate teammate message.',
      summary: 'Teammate update',
    });
    expect(agentMessage.deliveredToInbox).toBe(true);

    const leadInboxPath = path.join(claudeDir, 'teams', 'my-team', 'inboxes', 'alice.json');
    const leadRows = JSON.parse(fs.readFileSync(leadInboxPath, 'utf8'));
    expect(leadRows.map((row) => row.from)).toEqual(['user', 'bob']);
  });

  it('wakes task owner on regular comment from another member', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const task = controller.tasks.createTask({
      subject: 'Investigate',
      owner: 'bob',
      notifyOwner: false,
    });

    const commented = controller.tasks.addTaskComment(task.id, {
      from: 'alice',
      text: 'I found the root cause.',
    });

    expect(commented.task.comments.at(-1).text).toBe('I found the root cause.');
    const inboxPath = path.join(claudeDir, 'teams', 'my-team', 'inboxes', 'bob.json');
    const rows = JSON.parse(fs.readFileSync(inboxPath, 'utf8'));
    expect(rows).toHaveLength(1);
    expect(rows[0].summary).toContain(`#${task.displayId}`);
    expect(rows[0].text).toContain('I found the root cause.');
    expect(rows[0].leadSessionId).toBe('lead-session-1');
  });

  it('keeps an owned pending task pending until task_start is called', () => {
    const claudeDir = makeClaudeDir();
    const appController = createController({ teamName: 'my-team', claudeDir });
    const agentController = createController({
      teamName: 'my-team',
      claudeDir,
      allowUserMessageSender: false,
    });
    const task = appController.tasks.createTask({
      subject: 'Local model workflow',
      owner: 'bob',
      notifyOwner: false,
    });
    expect(task.status).toBe('pending');

    const commented = agentController.tasks.addTaskComment(task.id, {
      from: 'bob',
      text: 'Checked runtime paths, findings attached below.',
    });

    expect(commented.task.status).toBe('pending');
    const persisted = readTaskFile(claudeDir, task.id);
    expect(persisted.status).toBe('pending');
    expect(persisted.workIntervals).toBeUndefined();
    const statusEvents = (persisted.historyEvents || []).filter(
      (event) => event.type === 'status_changed'
    );
    expect(statusEvents).toEqual([]);

    const again = agentController.tasks.addTaskComment(task.id, {
      from: 'bob',
      text: 'More findings.',
    });
    expect(again.task.status).toBe('pending');
    const persistedAgain = readTaskFile(claudeDir, task.id);
    expect(
      (persistedAgain.historyEvents || []).filter((event) => event.type === 'status_changed')
    ).toHaveLength(0);
  });

  it('does not auto-advance pending tasks on non-owner, lead, user, system, or replayed comments', () => {
    const claudeDir = makeClaudeDir();
    fs.writeFileSync(
      path.join(claudeDir, 'teams', 'my-team', 'config.json'),
      JSON.stringify(
        {
          name: 'my-team',
          leadSessionId: 'lead-session-1',
          members: [
            { name: 'alice', role: 'team-lead' },
            { name: 'bob', role: 'developer' },
            { name: 'carol', role: 'developer' },
          ],
        },
        null,
        2
      )
    );
    const controller = createController({ teamName: 'my-team', claudeDir });

    const bobTask = controller.tasks.createTask({
      subject: 'Stays pending',
      owner: 'bob',
      notifyOwner: false,
    });

    controller.tasks.addTaskComment(bobTask.id, { from: 'carol', text: 'Non-owner note.' });
    expect(controller.tasks.getTask(bobTask.id).status).toBe('pending');

    controller.tasks.addTaskComment(bobTask.id, { from: 'user', text: 'User note.' });
    expect(controller.tasks.getTask(bobTask.id).status).toBe('pending');

    controller.tasks.addTaskComment(bobTask.id, { from: 'system', text: 'System note.' });
    expect(controller.tasks.getTask(bobTask.id).status).toBe('pending');

    const leadTask = controller.tasks.createTask({
      subject: 'Lead-owned stays pending',
      owner: 'alice',
      notifyOwner: false,
    });
    controller.tasks.addTaskComment(leadTask.id, { from: 'alice', text: 'Lead planning note.' });
    expect(controller.tasks.getTask(leadTask.id).status).toBe('pending');

    controller.tasks.addTaskComment(bobTask.id, {
      id: 'replayed-comment',
      from: 'bob',
      text: 'Working on it.',
    });
    expect(controller.tasks.getTask(bobTask.id).status).toBe('pending');
    controller.tasks.addTaskComment(bobTask.id, {
      id: 'replayed-comment',
      from: 'bob',
      text: 'Working on it.',
    });
    expect(controller.tasks.getTask(bobTask.id).status).toBe('pending');
  });

  it('normalizes task comment authors at the write boundary', () => {
    const claudeDir = makeClaudeDir();
    fs.writeFileSync(
      path.join(claudeDir, 'teams', 'my-team', 'config.json'),
      JSON.stringify(
        {
          name: 'my-team',
          leadSessionId: 'lead-session-1',
          members: [
            { name: 'team-lead', role: 'team-lead', providerId: 'codex', provider: 'codex' },
            { name: 'bob', role: 'developer' },
          ],
        },
        null,
        2
      )
    );

    const controller = createController({ teamName: 'my-team', claudeDir });
    const task = controller.tasks.createTask({ subject: 'Review result', notifyOwner: false });

    const fromProvider = controller.tasks.addTaskComment(task.id, {
      from: 'codex',
      text: 'Lead runtime finished review.',
    });
    const fromAlias = controller.tasks.addTaskComment(task.id, {
      from: 'lead',
      text: 'Lead alias finished review.',
    });
    const fromUser = controller.tasks.addTaskComment(task.id, {
      from: 'User',
      text: 'User follow-up.',
    });
    const fromSystem = controller.tasks.addTaskComment(task.id, {
      from: 'System',
      text: 'System note.',
    });

    expect(fromProvider.comment.author).toBe('team-lead');
    expect(fromAlias.comment.author).toBe('team-lead');
    expect(fromUser.comment.author).toBe('user');
    expect(fromSystem.comment.author).toBe('system');
  });

  it('rejects provider and lead aliases for agent-facing task comments', () => {
    const claudeDir = makeClaudeDir();
    fs.writeFileSync(
      path.join(claudeDir, 'teams', 'my-team', 'config.json'),
      JSON.stringify(
        {
          name: 'my-team',
          leadSessionId: 'lead-session-1',
          members: [
            { name: 'team-lead', role: 'team-lead', providerId: 'codex', provider: 'codex' },
            { name: 'bob', role: 'developer' },
          ],
        },
        null,
        2
      )
    );

    const appController = createController({ teamName: 'my-team', claudeDir });
    const agentController = createController({
      teamName: 'my-team',
      claudeDir,
      allowUserMessageSender: false,
    });
    const task = appController.tasks.createTask({
      subject: 'Reject agent aliases',
      owner: 'bob',
      notifyOwner: false,
    });

    expect(() =>
      agentController.tasks.addTaskComment(task.id, {
        from: 'codex',
        text: 'Provider alias should not be accepted from MCP.',
      })
    ).toThrow('Unknown task comment author: codex');

    expect(() =>
      agentController.tasks.addTaskComment(task.id, {
        from: 'lead',
        text: 'Lead alias should not be accepted from MCP.',
      })
    ).toThrow('Unknown task comment author: lead');

    let unknownAuthorError;
    try {
      agentController.tasks.addTaskComment(task.id, {
        from: 'Codex',
        text: 'Provider alias case should not be accepted from MCP.',
      });
    } catch (error) {
      unknownAuthorError = error;
    }
    expect(unknownAuthorError.message).toContain('Unknown task comment author: Codex');
    expect(unknownAuthorError.message).toContain('Use one of: bob, team-lead');
    expect(unknownAuthorError.message).not.toContain('user');
    expect(unknownAuthorError.message).not.toContain('system');

    expect(appController.tasks.getTask(task.id).comments || []).toEqual([]);
  });

  it('does not map a real teammate named like the lead provider id to the lead', () => {
    const claudeDir = makeClaudeDir();
    fs.writeFileSync(
      path.join(claudeDir, 'teams', 'my-team', 'config.json'),
      JSON.stringify(
        {
          name: 'my-team',
          leadSessionId: 'lead-session-1',
          members: [
            { name: 'team-lead', role: 'team-lead', providerId: 'codex', provider: 'codex' },
            { name: 'codex', role: 'developer' },
          ],
        },
        null,
        2
      )
    );

    const controller = createController({ teamName: 'my-team', claudeDir });
    const task = controller.tasks.createTask({ subject: 'Member named codex', notifyOwner: false });

    const commented = controller.tasks.addTaskComment(task.id, {
      from: 'codex',
      text: 'Real teammate comment.',
    });

    expect(commented.comment.author).toBe('codex');

    const agentController = createController({
      teamName: 'my-team',
      claudeDir,
      allowUserMessageSender: false,
    });
    const agentCommented = agentController.tasks.addTaskComment(task.id, {
      from: 'codex',
      text: 'Agent-facing real teammate comment.',
    });

    expect(agentCommented.comment.author).toBe('codex');
  });

  it('rejects task comments from unknown authors', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const task = controller.tasks.createTask({
      subject: 'Reject unknown author',
      notifyOwner: false,
    });

    expect(() =>
      controller.tasks.addTaskComment(task.id, {
        from: 'ghost',
        text: 'This should not be persisted.',
      })
    ).toThrow('Unknown task comment author: ghost');

    expect(controller.tasks.getTask(task.id).comments || []).toEqual([]);
  });

  it('prevents agent-facing task_add_comment from impersonating app-owned authors', () => {
    const claudeDir = makeClaudeDir();
    const appController = createController({ teamName: 'my-team', claudeDir });
    const agentController = createController({
      teamName: 'my-team',
      claudeDir,
      allowUserMessageSender: false,
    });
    const task = appController.tasks.createTask({
      subject: 'Reserved comment authors',
      notifyOwner: false,
    });

    const appComment = appController.tasks.addTaskComment(task.id, {
      from: 'user',
      text: 'Real user comment.',
    });
    expect(appComment.comment.author).toBe('user');

    expect(() =>
      agentController.tasks.addTaskComment(task.id, {
        from: 'user',
        text: 'Forged user comment.',
      })
    ).toThrow('task comment author "user" is reserved for app-owned writes');

    expect(() =>
      agentController.tasks.addTaskComment(task.id, {
        text: 'Missing sender should not default to lead.',
      })
    ).toThrow('task_add_comment requires from to be your configured teammate name');

    let unknownAuthorError;
    try {
      agentController.tasks.addTaskComment(task.id, {
        from: 'ghost',
        text: 'Unknown teammate should get a useful recovery error.',
      });
    } catch (error) {
      unknownAuthorError = error;
    }
    expect(unknownAuthorError.message).toContain('Unknown task comment author: ghost');
    expect(unknownAuthorError.message).not.toContain('user');
    expect(unknownAuthorError.message).not.toContain('system');

    const agentComment = agentController.tasks.addTaskComment(task.id, {
      from: 'bob',
      text: 'Legitimate teammate comment.',
    });
    expect(agentComment.comment.author).toBe('bob');

    const comments = agentController.tasks.getTask(task.id).comments || [];
    expect(comments.map((comment) => comment.author)).toEqual(['user', 'bob']);
  });

  it('rejects stale owner lifecycle and ownership writes after reassignment', () => {
    const claudeDir = makeClaudeDir();
    fs.writeFileSync(
      path.join(claudeDir, 'teams', 'my-team', 'config.json'),
      JSON.stringify(
        {
          name: 'my-team',
          leadSessionId: 'lead-session-1',
          members: [
            { name: 'team-lead', agentType: 'team-lead' },
            { name: 'alice', role: 'developer' },
            { name: 'bob', role: 'developer' },
          ],
        },
        null,
        2
      )
    );

    const appController = createController({ teamName: 'my-team', claudeDir });
    const agentController = createController({
      teamName: 'my-team',
      claudeDir,
      allowUserMessageSender: false,
    });
    const task = appController.taskBoard.createTask({
      subject: 'Ownership handoff',
      owner: 'alice',
      notifyOwner: false,
    });

    agentController.taskBoard.setTaskOwner(task.id, 'bob', 'team-lead');

    expect(() => agentController.taskBoard.startTask(task.id, 'alice')).toThrow(
      `Task #${task.displayId} is owned by bob; alice cannot start it`
    );
    expect(() => agentController.taskBoard.completeTask(task.id, 'alice')).toThrow(
      `Task #${task.displayId} is owned by bob; alice cannot set its status to completed`
    );
    expect(() => agentController.taskBoard.setTaskStatus(task.id, 'in_progress', 'alice')).toThrow(
      `Task #${task.displayId} is owned by bob`
    );
    expect(() => agentController.taskBoard.setTaskStatus(task.id, 'pending', 'alice')).toThrow(
      `Task #${task.displayId} is owned by bob`
    );
    expect(() => agentController.taskBoard.softDeleteTask(task.id, 'alice')).toThrow(
      `Task #${task.displayId} is owned by bob`
    );
    expect(() => agentController.taskBoard.setTaskOwner(task.id, 'alice', 'alice')).toThrow(
      `Task #${task.displayId} is owned by bob; alice cannot reassign it`
    );

    const unchanged = appController.taskBoard.getTask(task.id);
    expect(unchanged).toMatchObject({ owner: 'bob', status: 'pending' });
    expect(unchanged.historyEvents.at(-1)).toMatchObject({
      type: 'owner_changed',
      from: 'alice',
      to: 'bob',
      actor: 'team-lead',
    });

    expect(agentController.taskBoard.startTask(task.id, 'bob').status).toBe('in_progress');
    expect(agentController.taskBoard.completeTask(task.id, 'bob').status).toBe('completed');
  });

  it('keeps lead administration explicit while preventing collaborator task theft', () => {
    const claudeDir = makeClaudeDir();
    fs.writeFileSync(
      path.join(claudeDir, 'teams', 'my-team', 'config.json'),
      JSON.stringify(
        {
          name: 'my-team',
          leadSessionId: 'lead-session-1',
          members: [
            { name: 'team-lead', agentType: 'team-lead' },
            { name: 'alice', role: 'developer' },
            { name: 'bob', role: 'developer' },
          ],
        },
        null,
        2
      )
    );

    const appController = createController({ teamName: 'my-team', claudeDir });
    const agentController = createController({
      teamName: 'my-team',
      claudeDir,
      allowUserMessageSender: false,
    });
    const owned = appController.taskBoard.createTask({
      subject: 'Lead-managed task',
      owner: 'bob',
      notifyOwner: false,
    });
    const unassigned = appController.taskBoard.createTask({
      subject: 'Self-claim task',
      notifyOwner: false,
    });

    expect(() => agentController.taskBoard.startTask(owned.id)).toThrow(
      'start it requires actor to be your configured teammate name'
    );
    expect(() => agentController.taskBoard.setTaskOwner(owned.id, 'alice', 'alice')).toThrow(
      `Task #${owned.displayId} is owned by bob`
    );
    expect(() => agentController.taskBoard.setTaskOwner(unassigned.id, 'bob', 'alice')).toThrow(
      `Task #${unassigned.displayId} is unassigned; alice may only assign it to themselves`
    );

    expect(agentController.taskBoard.setTaskOwner(unassigned.id, 'alice', 'alice').owner).toBe(
      'alice'
    );
    expect(agentController.taskBoard.setTaskStatus(owned.id, 'deleted', 'team-lead').status).toBe(
      'deleted'
    );
    expect(agentController.taskBoard.restoreTask(owned.id, 'team-lead').status).toBe('pending');
    expect(agentController.taskBoard.setTaskOwner(owned.id, 'team-lead', 'team-lead').owner).toBe(
      'team-lead'
    );
    expect(agentController.taskBoard.startTask(owned.id, 'team-lead').status).toBe('in_progress');
  });

  it('keeps internal dependency comments when agent-facing task_complete unblocks a task', () => {
    const claudeDir = makeClaudeDir();
    const appController = createController({ teamName: 'my-team', claudeDir });
    const agentController = createController({
      teamName: 'my-team',
      claudeDir,
      allowUserMessageSender: false,
    });
    const dependency = appController.tasks.createTask({
      subject: 'Prepare calculator API',
      owner: 'bob',
      notifyOwner: false,
    });
    const blocked = appController.tasks.createTask({
      subject: 'Build calculator UI',
      owner: 'bob',
      'blocked-by': dependency.displayId,
      notifyOwner: false,
    });

    expect(() => agentController.tasks.completeTask(dependency.id, 'bob')).not.toThrow();

    const comments = appController.tasks.getTask(blocked.id).comments || [];
    expect(comments).toHaveLength(1);
    expect(comments[0].author).toBe('system');
    expect(comments[0].id).toBe(`dep-resolved-${dependency.id}-${blocked.id}`);
    expect(comments[0].text).toContain('Dependency resolved');

    const inboxPath = path.join(claudeDir, 'teams', 'my-team', 'inboxes', 'bob.json');
    const rows = JSON.parse(fs.readFileSync(inboxPath, 'utf8'));
    expect(rows).toHaveLength(1);
    expect(rows[0].from).toBe('alice');
    expect(rows[0].text).toContain('Dependency resolved');
  });

  it('includes the assigned task ref in owner assignment notifications', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });

    const task = controller.tasks.createTask({
      subject: 'Implement runtime handoff',
      owner: 'bob',
      descriptionTaskRefs: [{ taskId: 'related-task', displayId: 'rel12345', teamName: 'my-team' }],
    });

    const inboxPath = path.join(claudeDir, 'teams', 'my-team', 'inboxes', 'bob.json');
    const rows = JSON.parse(fs.readFileSync(inboxPath, 'utf8'));
    expect(rows).toHaveLength(1);
    expect(rows[0].summary).toBe(`New task #${task.displayId} assigned`);
    expect(rows[0].taskRefs).toEqual([
      { taskId: task.id, displayId: task.displayId, teamName: 'my-team' },
      { taskId: 'related-task', displayId: 'rel12345', teamName: 'my-team' },
    ]);
  });

  it('notifies the lead when a user-created task starts immediately through the agent controller', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({
      teamName: 'my-team',
      claudeDir,
      allowUserMessageSender: false,
    });

    const task = controller.tasks.createTask({
      subject: 'Lead-owned runtime task',
      owner: 'alice',
      createdBy: 'user',
      startImmediately: true,
    });

    const inboxPath = path.join(claudeDir, 'teams', 'my-team', 'inboxes', 'alice.json');
    const rows = JSON.parse(fs.readFileSync(inboxPath, 'utf8'));
    expect(rows).toHaveLength(1);
    expect(rows[0].from).toBe('user');
    expect(rows[0].summary).toBe(`New task #${task.displayId} assigned`);
  });

  it('uses Codex-native MCP wording in owner assignment notifications for Codex members', () => {
    const claudeDir = makeClaudeDir();
    const configPath = path.join(claudeDir, 'teams', 'my-team', 'config.json');
    const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    config.members = [
      { name: 'alice', role: 'team-lead' },
      { name: 'bob', role: 'developer', providerId: 'codex', model: 'gpt-5.4-mini' },
    ];
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2));
    const controller = createController({ teamName: 'my-team', claudeDir });

    controller.tasks.createTask({
      subject: 'Implement Codex handoff',
      owner: 'bob',
    });

    const inboxPath = path.join(claudeDir, 'teams', 'my-team', 'inboxes', 'bob.json');
    const rows = JSON.parse(fs.readFileSync(inboxPath, 'utf8'));
    expect(rows[0].text).toContain('MCP tool agent-teams_message_send');
    expect(rows[0].text).toContain('Codex Native visible messaging rule');
    expect(rows[0].text).toContain('mcp__agent-teams__task_get');
    expect(rows[0].text).not.toContain('notify your lead via SendMessage');
  });

  it('does not wake owner for self-comments and keeps user clarification sticky until explicitly cleared', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const task = controller.tasks.createTask({
      subject: 'Need product input',
      owner: 'bob',
      needsClarification: 'user',
      notifyOwner: false,
    });

    controller.tasks.addTaskComment(task.id, {
      from: 'bob',
      text: 'Starting to investigate.',
    });

    const ownerInboxPath = path.join(claudeDir, 'teams', 'my-team', 'inboxes', 'bob.json');
    expect(fs.existsSync(ownerInboxPath)).toBe(false);

    const replied = controller.tasks.addTaskComment(task.id, {
      from: 'user',
      text: 'Please use the safer option.',
    });

    expect(replied.task.needsClarification).toBe('user');
    const reloaded = controller.tasks.getTask(task.id);
    expect(reloaded.needsClarification).toBe('user');
    const rows = JSON.parse(fs.readFileSync(ownerInboxPath, 'utf8'));
    expect(rows).toHaveLength(1);
    expect(rows[0].text).toContain('Please use the safer option.');

    const cleared = controller.tasks.setNeedsClarification(task.id, 'clear');
    expect(cleared.needsClarification).toBeUndefined();
    expect(controller.tasks.getTask(task.id).needsClarification).toBeUndefined();
  });

  it('wakes lead owner on comment from another member', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const task = controller.tasks.createTask({
      subject: 'Lead-owned task',
      owner: 'team-lead',
      notifyOwner: false,
    });

    controller.tasks.addTaskComment(task.id, {
      from: 'bob',
      text: 'Need your decision here.',
    });

    const inboxPath = path.join(claudeDir, 'teams', 'my-team', 'inboxes', 'alice.json');
    const rows = JSON.parse(fs.readFileSync(inboxPath, 'utf8'));
    expect(rows).toHaveLength(1);
    expect(rows[0].from).toBe('bob');
    expect(rows[0].to).toBe('alice');
    expect(rows[0].text).toContain('Need your decision here.');
  });

  it('moves review back to pending+needsFix and notifies owner on requestChanges', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const task = controller.tasks.createTask({ subject: 'Needs revision', owner: 'bob' });

    controller.tasks.completeTask(task.id, 'bob');
    controller.review.requestReview(task.id, { from: 'alice', reviewer: 'alice' });
    const updated = controller.review.requestChanges(task.id, {
      from: 'alice',
      comment: 'Please address review feedback.',
    });

    expect(updated.status).toBe('pending');
    expect(updated.reviewState).toBe('needsFix');
    expect(updated.comments.at(-1).type).toBe('review_request');

    const inboxPath = path.join(claudeDir, 'teams', 'my-team', 'inboxes', 'bob.json');
    const rows = JSON.parse(fs.readFileSync(inboxPath, 'utf8'));
    expect(rows.at(-1).source).toBe('system_notification');
    expect(rows.at(-1).summary).toContain('Fix request');
    expect(rows.at(-1).text).toContain('moved back to pending');
    expect(rows.at(-1).text).toContain('request review again');
    expect(rows.at(-1).leadSessionId).toBe('lead-session-1');
  });

  it('ignores mismatched leadSessionId placeholders on review_approve owner notifications', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const task = controller.tasks.createTask({ subject: 'Approve me', owner: 'bob' });

    controller.kanban.addReviewer('alice');
    controller.tasks.completeTask(task.id, 'bob');
    controller.review.requestReview(task.id, { from: 'team-lead', reviewer: 'alice' });
    controller.review.approveReview(task.id, {
      from: 'team-lead',
      note: 'Looks good.',
      'notify-owner': true,
      leadSessionId: 'team-lead',
    });

    const inboxPath = path.join(claudeDir, 'teams', 'my-team', 'inboxes', 'bob.json');
    const rows = JSON.parse(fs.readFileSync(inboxPath, 'utf8'));
    expect(rows.at(-1).summary).toContain('Approved');
    expect(rows.at(-1).leadSessionId).toBe('lead-session-1');
  });

  it('ignores mismatched leadSessionId placeholders on review_request_changes owner notifications', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const task = controller.tasks.createTask({ subject: 'Needs revision', owner: 'bob' });

    controller.kanban.addReviewer('alice');
    controller.tasks.completeTask(task.id, 'bob');
    controller.review.requestReview(task.id, { from: 'team-lead', reviewer: 'alice' });
    controller.review.requestChanges(task.id, {
      from: 'alice',
      comment: 'Please address review feedback.',
      leadSessionId: 'team-lead',
    });

    const inboxPath = path.join(claudeDir, 'teams', 'my-team', 'inboxes', 'bob.json');
    const rows = JSON.parse(fs.readFileSync(inboxPath, 'utf8'));
    expect(rows.at(-1).summary).toContain('Fix request');
    expect(rows.at(-1).leadSessionId).toBe('lead-session-1');
  });

  it('keeps approved tasks in awareness ordered by freshness', async () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });

    const approvedTasks = Array.from({ length: 12 }, (_, index) =>
      controller.tasks.createTask({
        subject: `Approved ${index + 1}`,
        owner: 'bob',
        status: 'completed',
        reviewState: 'approved',
        createdAt: `2026-01-${String(index + 1).padStart(2, '0')}T00:00:00.000Z`,
      })
    );

    const briefing = await controller.tasks.taskBriefing('bob');
    expect(briefing).toContain('Awareness:');
    expect(briefing).toContain(`#${approvedTasks[11].displayId}`);
    expect(briefing).toContain(`#${approvedTasks[2].displayId}`);
    expect(briefing).toContain(`#${approvedTasks[1].displayId}`);
    expect(briefing).toContain(`#${approvedTasks[0].displayId}`);
    expect(briefing.indexOf(`#${approvedTasks[11].displayId}`)).toBeLessThan(
      briefing.indexOf(`#${approvedTasks[0].displayId}`)
    );
  });

  it('builds derived lead briefing and filtered task inventory', async () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });

    const queuedTask = controller.tasks.createTask({
      subject: 'Queued implementation',
      owner: 'bob',
      notifyOwner: false,
    });
    const unassignedTask = controller.tasks.createTask({
      subject: 'Needs owner',
      notifyOwner: false,
    });
    const reviewTask = controller.tasks.createTask({
      subject: 'Needs review pickup',
      owner: 'bob',
      notifyOwner: false,
    });

    controller.tasks.completeTask(reviewTask.id, 'bob');
    controller.review.requestReview(reviewTask.id, { from: 'alice', reviewer: 'alice' });

    const leadBriefing = await controller.tasks.leadBriefing();
    expect(leadBriefing).toContain('Lead queue for alice on team "my-team":');
    expect(leadBriefing).toContain(
      'Primary lead queue. Sections below already represent lead-owned actions or watch-only context.'
    );
    expect(leadBriefing).toContain(
      'Use task_list only for search, filtering, and drill-down inventory lookups.'
    );
    expect(leadBriefing).toContain('Needs owner assignment:');
    expect(leadBriefing).toContain(`#${unassignedTask.displayId}`);
    expect(leadBriefing).toContain('Lead-owned follow-up:');
    expect(leadBriefing).toContain(`#${reviewTask.displayId}`);

    const reviewInventory = controller.tasks.listTaskInventory({ reviewState: 'review' });
    expect(reviewInventory).toHaveLength(1);
    expect(reviewInventory[0].id).toBe(reviewTask.id);

    const ownerPendingInventory = controller.tasks.listTaskInventory({
      owner: 'bob',
      status: 'pending',
    });
    expect(ownerPendingInventory.map((task) => task.id)).toEqual([queuedTask.id]);
  });

  it('uses legacy kanban reviewer as a migration fallback for active review tasks', async () => {
    const claudeDir = makeClaudeDir();
    const configPath = path.join(claudeDir, 'teams', 'my-team', 'config.json');
    const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    config.members.push({ name: 'carol', role: 'reviewer' });
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2));

    const controller = createController({ teamName: 'my-team', claudeDir });
    const reviewTask = controller.tasks.createTask({
      subject: 'Legacy review assignment',
      owner: 'bob',
      status: 'completed',
      reviewState: 'review',
      notifyOwner: false,
    });

    fs.writeFileSync(
      path.join(claudeDir, 'teams', 'my-team', 'kanban-state.json'),
      JSON.stringify(
        {
          teamName: 'my-team',
          reviewers: [],
          tasks: {
            [reviewTask.id]: {
              column: 'review',
              reviewer: 'carol',
              movedAt: '2026-01-01T00:00:00.000Z',
            },
          },
        },
        null,
        2
      )
    );

    const reviewerBriefing = await controller.tasks.taskBriefing('carol');
    expect(reviewerBriefing).toContain(
      'Primary queue for carol. Act only on Actionable items. Awareness items are watch-only context unless the lead reroutes the task or you become the actionOwner.'
    );
    expect(reviewerBriefing).toContain('Actionable:');
    expect(reviewerBriefing).toContain(`#${reviewTask.displayId}`);
    expect(reviewerBriefing).toContain('reviewer=carol');

    const leadBriefing = await controller.tasks.leadBriefing();
    expect(leadBriefing).toContain(
      'Use task_list only for search, filtering, and drill-down inventory lookups.'
    );
    expect(leadBriefing).toContain('Watching:');
    expect(leadBriefing).toContain(`#${reviewTask.displayId}`);
    expect(leadBriefing).not.toContain('review_reviewer_missing');
  });

  it('does not treat role names containing lead as canonical team lead', async () => {
    const claudeDir = makeClaudeDir();
    const configPath = path.join(claudeDir, 'teams', 'my-team', 'config.json');
    fs.writeFileSync(
      configPath,
      JSON.stringify(
        {
          name: 'my-team',
          leadSessionId: 'lead-session-1',
          members: [
            { name: 'team-lead', agentType: 'team-lead' },
            { name: 'alice', role: 'tech lead' },
            { name: 'bob', role: 'developer' },
          ],
        },
        null,
        2
      )
    );

    const controller = createController({ teamName: 'my-team', claudeDir });
    const task = controller.tasks.createTask({ subject: 'Alice owns this', owner: 'alice' });
    const aliceBriefing = await controller.tasks.taskBriefing('alice');
    const leadBriefing = await controller.tasks.leadBriefing();

    expect(aliceBriefing).toContain('Actionable:');
    expect(aliceBriefing).toContain(`#${task.displayId}`);
    expect(aliceBriefing).toContain('actionOwner=@alice');
    expect(leadBriefing).not.toContain(`#${task.displayId}`);
  });

  it('recognizes lead and orchestrator agent types as canonical team leads', async () => {
    const claudeDir = makeClaudeDir();
    const configPath = path.join(claudeDir, 'teams', 'my-team', 'config.json');
    fs.writeFileSync(
      configPath,
      JSON.stringify(
        {
          name: 'my-team',
          leadSessionId: 'lead-session-1',
          members: [
            { name: 'alice', role: 'developer' },
            { name: 'leadbot', agentType: 'lead' },
            { name: 'opsbot', agentType: 'orchestrator' },
          ],
        },
        null,
        2
      )
    );

    const controller = createController({ teamName: 'my-team', claudeDir });
    const aliceTask = controller.tasks.createTask({ subject: 'Alice owns this', owner: 'alice' });
    const leadTask = controller.tasks.createTask({ subject: 'Lead owns this', owner: 'leadbot' });
    const aliceBriefing = await controller.tasks.taskBriefing('alice');
    const leadBriefing = await controller.tasks.leadBriefing();

    expect(aliceBriefing).toContain(`#${aliceTask.displayId}`);
    expect(aliceBriefing).toContain('actionOwner=@alice');
    expect(aliceBriefing).not.toContain(`#${leadTask.displayId}`);
    expect(leadBriefing).toContain(`#${leadTask.displayId}`);
    expect(leadBriefing).not.toContain(`#${aliceTask.displayId}`);
  });

  it('stores canonical member names for lead aliases in owners, reviewers, and reviewer config', () => {
    const claudeDir = makeClaudeDir();
    const configPath = path.join(claudeDir, 'teams', 'my-team', 'config.json');
    fs.writeFileSync(
      configPath,
      JSON.stringify(
        {
          name: 'my-team',
          members: [
            { name: 'leadbot', agentType: 'lead' },
            { name: 'alice', role: 'reviewer' },
            { name: 'bob', role: 'developer' },
          ],
        },
        null,
        2
      )
    );

    const controller = createController({ teamName: 'my-team', claudeDir });
    const leadOwnedTask = controller.tasks.createTask({
      subject: 'Lead alias owner',
      owner: 'lead',
    });
    expect(leadOwnedTask.owner).toBe('leadbot');
    expect(fs.existsSync(path.join(claudeDir, 'teams', 'my-team', 'inboxes', 'lead.json'))).toBe(
      false
    );

    const reassignedTask = controller.tasks.createTask({
      subject: 'Reassign alias owner',
      owner: 'bob',
    });
    expect(controller.tasks.setTaskOwner(reassignedTask.id, 'team-lead').owner).toBe('leadbot');

    controller.kanban.addReviewer('lead');
    expect(controller.kanban.listReviewers()).toEqual(['leadbot']);

    const reviewTask = controller.tasks.createTask({ subject: 'Review alias', owner: 'bob' });
    controller.tasks.completeTask(reviewTask.id, 'bob');
    controller.review.requestReview(reviewTask.id, { from: 'alice', reviewer: 'lead' });

    const requested = controller.tasks
      .getTask(reviewTask.id)
      .historyEvents.filter((event) => event.type === 'review_requested')
      .at(-1);
    expect(requested.reviewer).toBe('leadbot');
    expect(fs.existsSync(path.join(claudeDir, 'teams', 'my-team', 'inboxes', 'leadbot.json'))).toBe(
      true
    );
    expect(fs.existsSync(path.join(claudeDir, 'teams', 'my-team', 'inboxes', 'lead.json'))).toBe(
      false
    );
  });

  it('rejects task_briefing for unknown members', async () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });

    await expect(controller.tasks.taskBriefing('bbo')).rejects.toThrow(
      'Member not found in team metadata or inboxes: bbo'
    );
  });

  it('warns when task_briefing member exists only because of inbox state', async () => {
    const claudeDir = makeClaudeDir();
    const inboxDir = path.join(claudeDir, 'teams', 'my-team', 'inboxes');
    fs.mkdirSync(inboxDir, { recursive: true });
    fs.writeFileSync(path.join(inboxDir, 'bbo.json'), '[]', 'utf8');
    const controller = createController({ teamName: 'my-team', claudeDir });

    const briefing = await controller.tasks.taskBriefing('bbo');

    expect(briefing).toContain('Board warnings:');
    expect(briefing).toContain(
      'Member identity warning: bbo is known only from inbox state, not team config/member metadata. Verify the member name before acting.'
    );
  });

  it('clears kanban tasks and column order when review tasks leave review', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const task = controller.tasks.createTask({ subject: 'Column cleanup', owner: 'bob' });

    controller.tasks.completeTask(task.id, 'bob');
    controller.review.requestReview(task.id, { from: 'team-lead', reviewer: 'alice' });
    controller.kanban.updateColumnOrder('review', [task.id]);
    controller.review.requestChanges(task.id, { from: 'alice', comment: 'Needs work.' });

    let kanbanState = controller.kanban.getKanbanState();
    expect(kanbanState.tasks[task.id]).toBeUndefined();
    expect(kanbanState.columnOrder).toBeUndefined();

    controller.tasks.completeTask(task.id, 'bob');
    controller.review.requestReview(task.id, { from: 'team-lead', reviewer: 'alice' });
    controller.kanban.updateColumnOrder('review', [task.id]);
    const deleted = controller.tasks.softDeleteTask(task.id, 'bob');

    expect(deleted.status).toBe('deleted');
    expect(deleted.reviewState).toBe('none');
    kanbanState = controller.kanban.getKanbanState();
    expect(kanbanState.tasks[task.id]).toBeUndefined();
    expect(kanbanState.columnOrder).toBeUndefined();
  });

  it('clears kanban tasks and column order when task_set_status deletes a review task', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const task = controller.tasks.createTask({
      subject: 'Generic status delete cleanup',
      owner: 'bob',
    });

    controller.tasks.completeTask(task.id, 'bob');
    controller.review.requestReview(task.id, { from: 'team-lead', reviewer: 'alice' });
    controller.kanban.updateColumnOrder('review', [task.id]);
    const deleted = controller.tasks.setTaskStatus(task.id, 'deleted', 'bob');

    expect(deleted.status).toBe('deleted');
    expect(deleted.reviewState).toBe('none');
    const kanbanState = controller.kanban.getKanbanState();
    expect(kanbanState.tasks[task.id]).toBeUndefined();
    expect(kanbanState.columnOrder).toBeUndefined();
  });

  it('surfaces unreadable task rows as board anomalies', async () => {
    const claudeDir = makeClaudeDir();
    fs.writeFileSync(path.join(claudeDir, 'tasks', 'my-team', 'broken.json'), '{ bad json', 'utf8');
    const controller = createController({ teamName: 'my-team', claudeDir });

    const leadBriefing = await controller.tasks.leadBriefing();
    expect(leadBriefing).toContain('Board anomalies:');
    expect(leadBriefing).toContain('unreadable_task (broken)');
    expect(leadBriefing).toContain('anomalies=1');
  });

  it('keeps a mismatched legacy task listable, gettable, and mutable by its file id', async () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const task = controller.taskBoard.createTask({ subject: 'Legacy mismatch' });
    const taskPath = path.join(claudeDir, 'tasks', 'my-team', `${task.id}.json`);
    const foreignTaskId = '11111111-1111-4111-8111-111111111111';
    const persistedTask = readTaskFile(claudeDir, task.id);
    persistedTask.id = foreignTaskId;
    fs.writeFileSync(taskPath, JSON.stringify(persistedTask, null, 2), 'utf8');

    expect(controller.taskBoard.listTasks().map((listedTask) => listedTask.id)).toContain(task.id);
    expect(controller.taskBoard.getTask(task.id)).toMatchObject({
      id: task.id,
      subject: 'Legacy mismatch',
    });
    expect(() => controller.taskBoard.getTask(foreignTaskId)).toThrow(
      `Non-canonical task reference "${foreignTaskId}"`
    );

    const updated = controller.taskBoard.updateTaskFields(task.id, {
      description: 'Updated without forking the row',
    });
    expect(updated).toMatchObject({
      id: task.id,
      description: 'Updated without forking the row',
    });
    expect(controller.taskBoard.startTask(task.id, 'bob')).toMatchObject({
      id: task.id,
      status: 'in_progress',
    });

    expect(readTaskFile(claudeDir, task.id)).toMatchObject({
      id: foreignTaskId,
      description: 'Updated without forking the row',
      status: 'in_progress',
    });
    expect(fs.existsSync(path.join(claudeDir, 'tasks', 'my-team', `${foreignTaskId}.json`))).toBe(
      false
    );
    expect(() =>
      controller.taskBoard.createTask({ id: foreignTaskId, subject: 'Duplicate identity' })
    ).toThrow(`Task id collision: "${foreignTaskId}"`);

    const leadBriefing = await controller.taskBoard.leadBriefing();
    expect(leadBriefing).toContain('Board anomalies:');
    expect(leadBriefing).toContain(`task_id_mismatch (${task.id})`);
    expect(leadBriefing).toContain(`contains id "${foreignTaskId}"`);
    expect(leadBriefing).toContain(`use canonical task id "${task.id}"`);
  });

  it('fails closed when a mismatched payload id collides with another task file', async () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const mismatched = controller.taskBoard.createTask({ subject: 'Mismatched collision' });
    const canonical = controller.taskBoard.createTask({ subject: 'Canonical collision target' });
    const mismatchedPath = path.join(claudeDir, 'tasks', 'my-team', `${mismatched.id}.json`);
    const mismatchedPayload = readTaskFile(claudeDir, mismatched.id);
    mismatchedPayload.id = canonical.id;
    fs.writeFileSync(mismatchedPath, JSON.stringify(mismatchedPayload, null, 2), 'utf8');
    const beforeMismatched = fs.readFileSync(mismatchedPath, 'utf8');
    const canonicalPath = path.join(claudeDir, 'tasks', 'my-team', `${canonical.id}.json`);
    const beforeCanonical = fs.readFileSync(canonicalPath, 'utf8');

    expect(controller.taskBoard.listTasks().map((taskRow) => taskRow.id)).toEqual(
      expect.arrayContaining([mismatched.id, canonical.id])
    );
    expect(() => controller.taskBoard.getTask(mismatched.id)).toThrow('Task identity collision');
    expect(() =>
      controller.taskBoard.updateTaskFields(mismatched.id, { description: 'wrong row' })
    ).toThrow('Task identity collision');
    expect(() =>
      controller.taskBoard.updateTaskFields(canonical.id, { description: 'also unsafe' })
    ).toThrow('Task identity collision');
    expect(fs.readFileSync(mismatchedPath, 'utf8')).toBe(beforeMismatched);
    expect(fs.readFileSync(canonicalPath, 'utf8')).toBe(beforeCanonical);

    const leadBriefing = await controller.taskBoard.leadBriefing();
    expect(leadBriefing).toContain(`task_id_mismatch (${mismatched.id})`);
    expect(leadBriefing).toContain(`task_id_collision (${canonical.id})`);
    expect(leadBriefing).toContain(`"${mismatched.id}.json"`);
    expect(leadBriefing).toContain(`"${canonical.id}.json"`);
  });

  it('rejects ambiguous display-id mutations without changing either task file', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const first = controller.taskBoard.createTask({ subject: 'First ambiguous task' });
    const second = controller.taskBoard.createTask({ subject: 'Second ambiguous task' });
    const taskPaths = [first.id, second.id].map((taskId) =>
      path.join(claudeDir, 'tasks', 'my-team', `${taskId}.json`)
    );

    for (const taskPath of taskPaths) {
      const payload = JSON.parse(fs.readFileSync(taskPath, 'utf8'));
      payload.displayId = 'legacy-shared';
      fs.writeFileSync(taskPath, JSON.stringify(payload, null, 2), 'utf8');
    }
    const before = taskPaths.map((taskPath) => fs.readFileSync(taskPath, 'utf8'));

    expect(() => controller.taskBoard.getTask('legacy-shared')).toThrow(
      'Ambiguous task reference "legacy-shared"'
    );
    expect(() =>
      controller.taskBoard.updateTaskFields('legacy-shared', { description: 'wrong row' })
    ).toThrow('Ambiguous task reference "legacy-shared"');
    expect(taskPaths.map((taskPath) => fs.readFileSync(taskPath, 'utf8'))).toEqual(before);
  });

  it('caps large member briefings and points agents to drill-down tools', async () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });

    for (let i = 0; i < 60; i += 1) {
      controller.tasks.createTask({
        subject: `Large queue task ${i}`,
        description: 'x'.repeat(3000),
        owner: 'bob',
        status: 'in_progress',
        comments: Array.from({ length: 8 }, (_, index) => ({
          id: `comment-${i}-${index}`,
          author: 'bob',
          text: 'y'.repeat(1000),
          createdAt: new Date(Date.UTC(2026, 0, 1, 0, i, index)).toISOString(),
        })),
        notifyOwner: false,
      });
    }

    const briefing = await controller.tasks.taskBriefing('bob');
    const renderedTaskLines = briefing.split('\n').filter((line) => line.startsWith('- #'));
    expect(renderedTaskLines.length).toBe(50);
    expect(briefing).toContain('10 more Actionable item(s) omitted');
    expect(briefing).toContain('Use task_list filters and task_get for drill-down.');
    expect(briefing.length).toBeLessThan(100_000);
  });

  it('resets approved review state when work is reopened to pending', async () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const task = controller.tasks.createTask({ subject: 'Approved then reopened', owner: 'bob' });

    controller.tasks.completeTask(task.id, 'bob');
    controller.review.requestReview(task.id, { from: 'alice', reviewer: 'alice' });
    controller.review.approveReview(task.id, { from: 'alice' });
    const reopened = controller.tasks.setTaskStatus(task.id, 'pending', 'alice');

    expect(reopened.status).toBe('pending');
    expect(reopened.reviewState).toBe('none');
    expect(controller.tasks.listTaskInventory({ reviewState: 'approved' })).toHaveLength(0);
    expect(controller.tasks.listTaskInventory({ owner: 'bob' })[0].reviewState).toBe('none');

    const bobBriefing = await controller.tasks.taskBriefing('bob');
    expect(bobBriefing).toContain(`#${task.displayId}`);
    expect(bobBriefing).toContain('reason=owner_ready');
    expect(bobBriefing).toContain('actionOwner=@bob');
  });

  it('removes approval only through the explicit trusted-user action without reopening work', () => {
    const claudeDir = makeClaudeDir();
    const member = createController({ teamName: 'my-team', claudeDir, allowUserMessageSender: false });
    const human = createController({ teamName: 'my-team', claudeDir, allowUserMessageSender: true });
    const task = member.taskBoard.createTask({ subject: 'Disapprove original task', owner: 'bob' });
    member.taskBoard.completeTask(task.id, 'bob');
    member.taskBoard.requestReview(task.id, { from: 'alice', reviewer: 'alice' });
    member.taskBoard.approveReview(task.id, { from: 'alice' });
    const before = member.taskBoard.getTask(task.id);
    expect(() => member.taskBoard.clearKanban(task.id)).toThrow('reviewState=approved');
    expect(() => member.taskBoard.disapproveReview(task.id, { from: 'user' })).toThrow();
    expect(() => human.taskBoard.disapproveReview(task.id, { from: 'alice' })).toThrow();
    expect(member.taskBoard.getTask(task.id)).toEqual(before);
    const after = human.taskBoard.disapproveReview(task.id, { from: 'user' });
    expect(after.status).toBe('completed');
    expect(after.reviewState).toBe('none');
    expect(after.id).toBe(task.id);
    expect(after.owner).toBe(before.owner);
    expect(after.workIntervals).toEqual(before.workIntervals);
    expect(after.historyEvents.slice(0, -1)).toEqual(before.historyEvents);
    expect(after.historyEvents.at(-1)).toMatchObject({ type: 'review_disapproved', from: 'approved', to: 'none', actor: 'user' });
    expect(human.taskBoard.getKanbanState().tasks[task.id]).toBeUndefined();
    expect(() => human.taskBoard.disapproveReview(task.id, { from: 'user' })).toThrow('must be completed and approved');
    expect(human.taskBoard.getTask(task.id)).toEqual(after);
    expect(human.taskBoard.requestReview(task.id, { from: 'user' }).reviewState).toBe('review');
  });

  it.each(['history append', 'final Task write'])(
    'restores exact approval preimages after synchronous Disapprove failure at %s',
    (failurePoint) => {
      const claudeDir = makeClaudeDir();
      const human = createController({ teamName: 'my-team', claudeDir, allowUserMessageSender: true });
      const task = human.taskBoard.createTask({ subject: 'Rollback original approval', owner: 'bob' });
      const neighbor = human.taskBoard.createTask({ subject: 'Unrelated original task', owner: 'bob' });
      human.taskBoard.completeTask(task.id, 'bob');
      human.taskBoard.requestReview(task.id, { from: 'alice', reviewer: 'alice' });
      human.taskBoard.approveReview(task.id, { from: 'alice' });
      human.taskBoard.updateColumnOrder('approved', [task.id]);
      human.taskBoard.updateColumnOrder('todo', [neighbor.id]);
      const taskPath = path.join(human.context.paths.tasksDir, `${task.id}.json`);
      const neighborPath = path.join(human.context.paths.tasksDir, `${neighbor.id}.json`);
      const boardPath = human.context.paths.kanbanPath;
      // Raw formatting and timestamps are part of the original preimages.
      for (const file of [taskPath, boardPath]) {
        fs.writeFileSync(file, `\n${JSON.stringify(JSON.parse(fs.readFileSync(file, 'utf8')), null, 4)}\n\n`);
      }
      const beforeTask = fs.readFileSync(taskPath), beforeBoard = fs.readFileSync(boardPath);
      const beforeNeighbor = fs.readFileSync(neighborPath);
      const before = human.taskBoard.getTask(task.id);
      const failure = Object.assign(new Error(`TEST Disapprove ${failurePoint} failed`), { code: 'EIO' });
      let injected = 0, taskWrites = 0;
      const originalRename = fs.renameSync;
      const spy = failurePoint === 'history append'
        ? vi.spyOn(require('../src/internal/tasks.js'), 'appendHistoryEvent').mockImplementationOnce(() => {
            injected++;
            throw failure;
          })
        : vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
            if (to === taskPath && ++taskWrites === 2) {
              injected++;
              throw failure;
            }
            return originalRename(from, to);
          });
      try {
        expect(() => human.taskBoard.disapproveReview(task.id, { from: 'user' })).toThrow(failure);
      } finally {
        spy.mockRestore();
      }
      expect(injected).toBe(1);
      expect(fs.readFileSync(taskPath)).toEqual(beforeTask);
      expect(fs.readFileSync(boardPath)).toEqual(beforeBoard);
      expect(fs.readFileSync(neighborPath)).toEqual(beforeNeighbor);
      expect(human.taskBoard.getTask(task.id)).toEqual(before);
      expect(() => human.taskBoard.clearKanban(task.id)).toThrow('reviewState=approved');
      const retried = human.taskBoard.disapproveReview(task.id, { from: 'user' });
      expect(retried.status).toBe('completed');
      expect(retried.reviewState).toBe('none');
      expect(retried.workIntervals).toEqual(before.workIntervals);
      expect(retried.historyEvents.filter((event) => event.type === 'review_disapproved')).toHaveLength(1);
      expect(human.taskBoard.getKanbanState().tasks[task.id]).toBeUndefined();
      expect(human.taskBoard.getKanbanState().columnOrder.todo).toEqual([neighbor.id]);
      expect(fs.readFileSync(neighborPath)).toEqual(beforeNeighbor);
    }
  );

  it('guards direct kanban_clear against active review state while keeping no-op clears safe', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const task = controller.tasks.createTask({
      subject: 'Do not unapprove directly',
      owner: 'bob',
    });

    controller.tasks.completeTask(task.id, 'bob');
    controller.review.requestReview(task.id, { from: 'alice', reviewer: 'alice' });
    controller.review.approveReview(task.id, { from: 'alice' });

    expect(() => controller.kanban.clearKanban(task.id)).toThrow('reviewState=approved');
    expect(controller.tasks.getTask(task.id).reviewState).toBe('approved');
    expect(controller.kanban.getKanbanState().tasks[task.id].column).toBe('approved');

    controller.tasks.setTaskStatus(task.id, 'pending', 'alice');
    const noOpState = controller.kanban.clearKanban(task.id);
    expect(noOpState.tasks[task.id]).toBeUndefined();
    expect(controller.tasks.getTask(task.id).reviewState).toBe('none');
  });

  it('does not let inbox-only names become real owners or reviewers', async () => {
    const claudeDir = makeClaudeDir();
    const inboxDir = path.join(claudeDir, 'teams', 'my-team', 'inboxes');
    fs.mkdirSync(inboxDir, { recursive: true });
    fs.writeFileSync(path.join(inboxDir, 'boob.json'), '[]', 'utf8');
    const controller = createController({ teamName: 'my-team', claudeDir });
    const task = controller.tasks.createTask({ subject: 'Typo owner guard', owner: 'bob' });

    expect(() => controller.tasks.setTaskOwner(task.id, 'boob')).toThrow(
      'Unknown task owner: boob'
    );
    controller.tasks.completeTask(task.id, 'bob');
    expect(() =>
      controller.review.requestReview(task.id, { from: 'alice', reviewer: 'boob' })
    ).toThrow('Unknown reviewer: boob');

    const taskPath = path.join(claudeDir, 'tasks', 'my-team', `${task.id}.json`);
    const rawTask = JSON.parse(fs.readFileSync(taskPath, 'utf8'));
    rawTask.owner = 'boob';
    rawTask.status = 'pending';
    rawTask.reviewState = 'none';
    fs.writeFileSync(taskPath, JSON.stringify(rawTask, null, 2));

    const leadBriefing = await controller.tasks.leadBriefing();
    expect(leadBriefing).toContain(`#${task.displayId}`);
    expect(leadBriefing).toContain('reason=owner_invalid');
    expect(leadBriefing).toContain('Needs owner assignment:');
  });

  it('prevents deleted tasks from being resurrected by normal work tools', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const task = controller.tasks.createTask({ subject: 'Deleted work guard', owner: 'bob' });

    controller.tasks.softDeleteTask(task.id, 'bob');
    const deletedBefore = controller.tasks.getTask(task.id);

    expect(() => controller.tasks.startTask(task.id, 'bob')).toThrow(
      'use task_restore before starting work'
    );
    expect(() => controller.tasks.completeTask(task.id, 'bob')).toThrow(
      'use task_restore before changing status'
    );
    expect(() => controller.tasks.setTaskStatus(task.id, 'pending', 'bob')).toThrow(
      'use task_restore before changing status'
    );
    expect(() => controller.tasks.setTaskOwner(task.id, 'alice', 'alice')).toThrow(
      'use task_restore before changing owner'
    );
    expect(() => controller.tasks.updateTaskFields(task.id, { description: 'mutated' })).toThrow(
      'use task_restore before updating task fields'
    );
    expect(() =>
      controller.tasks.addTaskComment(task.id, {
        from: 'alice',
        text: 'still writing',
      })
    ).toThrow('use task_restore before adding a comment');
    expect(() => controller.tasks.setNeedsClarification(task.id, 'lead')).toThrow(
      'use task_restore before changing clarification'
    );

    const stillDeleted = controller.tasks.getTask(task.id);
    expect(stillDeleted.status).toBe('deleted');
    expect(stillDeleted.owner).toBe('bob');
    expect(stillDeleted.subject).toBe(deletedBefore.subject);
    expect(stillDeleted.description).toBe(deletedBefore.description);
    expect(stillDeleted.comments || []).toEqual([]);
    expect(stillDeleted.needsClarification).toBeUndefined();

    const restored = controller.tasks.restoreTask(task.id, 'alice');
    expect(restored.status).toBe('pending');
    expect(restored.reviewState).toBe('none');
  });

  it('rejects task_restore for non-deleted tasks', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const task = controller.tasks.createTask({
      subject: 'Approved task must stay approved',
      owner: 'bob',
    });

    controller.tasks.completeTask(task.id, 'bob');
    controller.review.requestReview(task.id, { from: 'alice', reviewer: 'alice' });
    controller.review.approveReview(task.id, { from: 'alice' });

    expect(() => controller.tasks.restoreTask(task.id, 'alice')).toThrow(
      'task_restore only restores deleted tasks'
    );
    expect(controller.tasks.getTask(task.id).status).toBe('completed');
    expect(controller.tasks.getTask(task.id).reviewState).toBe('approved');
  });

  it('uses actual kanban overlay for kanbanColumn inventory filters', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const task = controller.tasks.createTask({ subject: 'Approved without overlay', owner: 'bob' });

    controller.tasks.completeTask(task.id, 'bob');
    controller.review.requestReview(task.id, { from: 'alice', reviewer: 'alice' });
    controller.review.approveReview(task.id, { from: 'alice' });

    const kanbanPath = path.join(claudeDir, 'teams', 'my-team', 'kanban-state.json');
    const state = JSON.parse(fs.readFileSync(kanbanPath, 'utf8'));
    delete state.tasks[task.id];
    fs.writeFileSync(kanbanPath, JSON.stringify(state, null, 2));

    expect(
      controller.tasks.listTaskInventory({ reviewState: 'approved' }).map((row) => row.id)
    ).toContain(task.id);
    expect(controller.tasks.listTaskInventory({ kanbanColumn: 'approved' })).toHaveLength(0);
  });

  it('repairs an invalid review_started actor without losing the assigned reviewer', async () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const task = controller.tasks.createTask({ subject: 'Repair reviewer actor', owner: 'bob' });

    controller.tasks.completeTask(task.id, 'bob');
    controller.review.requestReview(task.id, { from: 'alice', reviewer: 'alice' });

    const taskPath = path.join(claudeDir, 'tasks', 'my-team', `${task.id}.json`);
    const rawTask = JSON.parse(fs.readFileSync(taskPath, 'utf8'));
    rawTask.historyEvents.push({
      id: 'bad-review-start',
      timestamp: '2026-01-01T00:00:00.000Z',
      type: 'review_started',
      from: 'review',
      to: 'review',
      actor: 'alicce',
    });
    fs.writeFileSync(taskPath, JSON.stringify(rawTask, null, 2));

    controller.review.startReview(task.id, { from: 'alice' });
    const startedEvents = controller.tasks
      .getTask(task.id)
      .historyEvents.filter((event) => event.type === 'review_started');
    expect(startedEvents.at(-1).actor).toBe('alice');

    const reviewerBriefing = await controller.tasks.taskBriefing('alice');
    expect(reviewerBriefing).toContain(`#${task.displayId}`);
    expect(reviewerBriefing).toContain('reviewer=alice');
    expect(reviewerBriefing).not.toContain('review_reviewer_missing');
  });

  it('repairs a valid but mismatched review_started actor back to the assigned reviewer', async () => {
    const claudeDir = makeClaudeDir();
    const configPath = path.join(claudeDir, 'teams', 'my-team', 'config.json');
    const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    config.members.push({ name: 'carol', role: 'reviewer' });
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2));
    const controller = createController({ teamName: 'my-team', claudeDir });
    const task = controller.tasks.createTask({
      subject: 'Repair mismatched reviewer actor',
      owner: 'bob',
    });

    controller.tasks.completeTask(task.id, 'bob');
    controller.review.requestReview(task.id, { from: 'alice', reviewer: 'alice' });

    const taskPath = path.join(claudeDir, 'tasks', 'my-team', `${task.id}.json`);
    const rawTask = JSON.parse(fs.readFileSync(taskPath, 'utf8'));
    rawTask.historyEvents.push({
      id: 'wrong-review-start',
      timestamp: '2026-01-01T00:00:00.000Z',
      type: 'review_started',
      from: 'review',
      to: 'review',
      actor: 'carol',
    });
    rawTask.reviewIntervals = [{ reviewer: 'carol', startedAt: '2026-01-01T00:00:00.000Z' }];
    fs.writeFileSync(taskPath, JSON.stringify(rawTask, null, 2));

    controller.review.startReview(task.id);
    const repairedTask = controller.tasks.getTask(task.id);
    const startedEvents = repairedTask.historyEvents.filter(
      (event) => event.type === 'review_started'
    );
    expect(startedEvents.at(-1).actor).toBe('alice');
    expect(repairedTask.reviewIntervals).toHaveLength(2);
    expect(repairedTask.reviewIntervals[0]).toMatchObject({
      reviewer: 'carol',
      completedAt: expect.any(String),
    });
    expect(repairedTask.reviewIntervals[1].reviewer).toBe('alice');
    expect(repairedTask.reviewIntervals[1].completedAt).toBeUndefined();

    const aliceBriefing = await controller.tasks.taskBriefing('alice');
    const carolBriefing = await controller.tasks.taskBriefing('carol');
    expect(aliceBriefing).toContain(`#${task.displayId}`);
    expect(aliceBriefing).toContain('reviewer=alice');
    expect(carolBriefing).not.toContain('reason=review_in_progress');
  });

  it('bounds anomaly and subject rendering on primary queue surfaces', async () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const longSubject = `Long subject ${'x'.repeat(5000)}`;
    const task = controller.tasks.createTask({
      subject: longSubject,
      owner: 'bob',
      notifyOwner: false,
    });
    const kanbanPath = path.join(claudeDir, 'teams', 'my-team', 'kanban-state.json');
    fs.writeFileSync(
      kanbanPath,
      JSON.stringify(
        {
          teamName: 'my-team',
          reviewers: [],
          tasks: {
            missing: { column: 'review', movedAt: '2026-01-01T00:00:00.000Z' },
          },
          columnOrder: { review: ['missing', task.id] },
        },
        null,
        2
      )
    );
    fs.writeFileSync(
      path.join(claudeDir, 'tasks', 'my-team', 'bad-status.json'),
      JSON.stringify({ id: 'bad-status', subject: 'Bad status', status: 'inprogress' }, null, 2),
      'utf8'
    );
    for (let index = 0; index < 30; index += 1) {
      fs.writeFileSync(
        path.join(claudeDir, 'tasks', 'my-team', `broken-${index}.json`),
        '{ bad json',
        'utf8'
      );
    }

    const briefing = await controller.tasks.leadBriefing();
    expect(briefing).toContain('Board anomalies:');
    expect(briefing).toContain('Invalid task status "inprogress"');
    expect(briefing).toContain('stale_kanban_task (missing)');
    expect(briefing).toContain('more board anomaly item(s) omitted');
    expect(briefing).not.toContain('x'.repeat(1000));

    const inventoryRow = controller.tasks.listTaskInventory({ owner: 'bob' })[0];
    expect(inventoryRow.subject).toContain('[truncated]');
    expect(inventoryRow.subject.length).toBeLessThan(300);
  });

  it('marks stale processes stopped during listing and supports unregister', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const processesPath = path.join(claudeDir, 'teams', 'my-team', 'processes.json');

    fs.writeFileSync(
      processesPath,
      JSON.stringify(
        [
          {
            id: 'stale-entry',
            pid: 999999,
            label: 'stale',
            registeredAt: '2024-01-01T00:00:00.000Z',
          },
        ],
        null,
        2
      )
    );

    const listed = controller.processes.listProcesses();
    expect(listed).toHaveLength(1);
    expect(listed[0].alive).toBe(false);
    expect(listed[0].stoppedAt).toBeTruthy();

    const persisted = JSON.parse(fs.readFileSync(processesPath, 'utf8'));
    expect(persisted[0].stoppedAt).toBeTruthy();

    controller.processes.unregisterProcess({ id: 'stale-entry' });
    expect(controller.processes.listProcesses()).toEqual([]);
  });

  it('reports stale processes stopped without writing processes.json on a read-only listing', async () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const processesPath = path.join(claudeDir, 'teams', 'my-team', 'processes.json');
    const original = `${JSON.stringify(
      [
        {
          id: 'live-entry',
          pid: process.pid,
          label: 'live',
          registeredAt: '2024-01-01T00:00:00.000Z',
        },
        {
          id: 'stale-entry',
          pid: 999999,
          label: 'stale',
          registeredAt: '2024-01-02T00:00:00.000Z',
        },
        {
          id: 'stale-unregistered-entry',
          pid: 999998,
          label: 'stale without registeredAt',
        },
      ],
      null,
      2
    )}\n`;
    fs.writeFileSync(processesPath, original);
    const fileMtime = fs.statSync(processesPath).mtime.toISOString();

    const listed = controller.processes.listProcesses({ readOnly: true });
    await new Promise((resolve) => setTimeout(resolve, 5));
    const listedAgain = controller.processes.listProcesses({ readOnly: true });

    expect(listed.map((entry) => [entry.id, entry.alive, entry.stoppedAt])).toEqual([
      ['live-entry', true, undefined],
      ['stale-entry', false, '2024-01-02T00:00:00.000Z'],
      ['stale-unregistered-entry', false, fileMtime],
    ]);
    expect(listedAgain).toEqual(listed);
    expect(fs.readFileSync(processesPath, 'utf8')).toBe(original);
  });

  it('keeps the code and outcome of an incomplete stop on the error', async () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const outcome = { team: 'my-team', complete: false, contexts: [{ executionTeamName: 'ptc-a' }] };
    const server = await startControlServer(async ({ method, url }) => {
      if (method === 'POST' && url === '/api/teams/my-team/stop') {
        return {
          statusCode: 409,
          body: {
            error: 'Stop of team "my-team" did not complete: /p/a (ptc-a): still running after the stop',
            code: 'LOGICAL_STOP_INCOMPLETE',
            outcome,
          },
        };
      }
      return { statusCode: 404, body: { error: `Unhandled ${method} ${url}` } };
    });

    try {
      const failure = await controller.runtime
        .stopTeam({ controlUrl: server.baseUrl })
        .then(
          () => null,
          (error) => error
        );
      expect(failure).toBeInstanceOf(Error);
      expect(failure.message).toContain('did not complete');
      expect(failure.code).toBe('LOGICAL_STOP_INCOMPLETE');
      expect(failure.outcome).toEqual(outcome);
    } finally {
      await server.close();
    }
  });

  it('does not ask another address to stop a team after a stop request timed out', async () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    let releaseSlow = () => {};
    const slowCalls = [];
    const otherCalls = [];
    const slow = await startControlServer(async ({ method, url }) => {
      slowCalls.push(`${method} ${url}`);
      await new Promise((resolve) => {
        releaseSlow = resolve;
      });
      return { body: { teamName: 'my-team', isAlive: false, runId: null, progress: null } };
    });
    const other = await startControlServer(async ({ method, url }) => {
      otherCalls.push(`${method} ${url}`);
      return { body: { teamName: 'my-team', isAlive: false, runId: null, progress: null } };
    });
    const previousEnv = process.env.CLAUDE_TEAM_CONTROL_URL;
    process.env.CLAUDE_TEAM_CONTROL_URL = other.baseUrl;

    try {
      await expect(
        controller.runtime.stopTeam({
          controlUrl: slow.baseUrl,
          stopRequestTimeoutMs: 1000,
          waitForStop: false,
        })
      ).rejects.toThrow(/Timed out calling team control API/);
      // The first server may still be stopping: a second stop elsewhere would compete with it.
      expect(slowCalls).toEqual(['POST /api/teams/my-team/stop']);
      expect(otherCalls).toEqual([]);
    } finally {
      if (previousEnv === undefined) delete process.env.CLAUDE_TEAM_CONTROL_URL;
      else process.env.CLAUDE_TEAM_CONTROL_URL = previousEnv;
      releaseSlow();
      await slow.close();
      await other.close();
    }
  });

  it('task_add_comment succeeds even when owner notification write fails', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const task = controller.tasks.createTask({
      subject: 'Comment resilience',
      owner: 'bob',
      notifyOwner: false,
    });

    // Make inboxes directory read-only to force notification write failure
    const inboxDir = path.join(claudeDir, 'teams', 'my-team', 'inboxes');
    fs.mkdirSync(inboxDir, { recursive: true });
    // Write a broken file that will cause JSON parse failure on append
    fs.writeFileSync(path.join(inboxDir, 'bob.json'), 'NOT VALID JSON');

    // Comment should still succeed despite notification failure
    const commented = controller.tasks.addTaskComment(task.id, {
      from: 'alice',
      text: 'This should persist despite notification failure.',
    });

    expect(commented.commentId).toBeTruthy();
    expect(commented.task.comments).toHaveLength(1);
    expect(commented.task.comments[0].text).toBe(
      'This should persist despite notification failure.'
    );
  });

  it('launches and stops a team through the runtime control API bridge', async () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const calls = [];

    const server = await startControlServer(async ({ method, url, body }) => {
      calls.push({ method, url, body });

      if (method === 'POST' && url === '/api/teams/my-team/launch') {
        return { body: { runId: 'run-123' } };
      }
      if (method === 'GET' && url === '/api/teams/provisioning/run-123') {
        return {
          body: {
            runId: 'run-123',
            teamName: 'my-team',
            state: 'ready',
            message: 'Ready',
            startedAt: '2026-03-12T00:00:00.000Z',
            updatedAt: '2026-03-12T00:00:01.000Z',
          },
        };
      }
      if (method === 'POST' && url === '/api/teams/my-team/stop') {
        return {
          body: {
            teamName: 'my-team',
            isAlive: false,
            runId: null,
            progress: null,
          },
        };
      }
      if (method === 'GET' && url === '/api/teams/my-team/runtime') {
        return {
          body: {
            teamName: 'my-team',
            isAlive: false,
            runId: null,
            progress: null,
          },
        };
      }

      return { statusCode: 404, body: { error: `Unhandled ${method} ${url}` } };
    });

    try {
      const launched = await controller.runtime.launchTeam({
        cwd: '/tmp/project',
        controlUrl: server.baseUrl,
        allowExperimentalLocalModels: true,
      });
      expect(launched.runId).toBe('run-123');
      expect(launched.isAlive).toBe(true);
      expect(launched.progress.state).toBe('ready');

      const stopped = await controller.runtime.stopTeam({
        controlUrl: server.baseUrl,
      });
      expect(stopped.isAlive).toBe(false);
      expect(stopped.runId).toBeNull();

      expect(calls).toEqual([
        {
          method: 'POST',
          url: '/api/teams/my-team/launch',
          body: { cwd: '/tmp/project', allowExperimentalLocalModels: true },
        },
        {
          method: 'GET',
          url: '/api/teams/provisioning/run-123',
          body: undefined,
        },
        {
          method: 'POST',
          url: '/api/teams/my-team/stop',
          body: undefined,
        },
        {
          method: 'GET',
          url: '/api/teams/my-team/runtime',
          body: undefined,
        },
      ]);
    } finally {
      await server.close();
    }
  });

  it('clamps waitTimeoutMs 0 for the initial launch request before readiness polling', async () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const calls = [];

    const server = await startControlServer(async ({ method, url, body }) => {
      calls.push({ method, url, body });
      await new Promise((resolve) => setTimeout(resolve, 1200));
      return { body: { runId: 'run-too-late' } };
    });

    try {
      await expect(
        controller.runtime.launchTeam({
          cwd: '/tmp/project',
          controlUrl: server.baseUrl,
          waitForReady: false,
          waitTimeoutMs: 0,
        })
      ).rejects.toThrow('Timed out calling team control API: /api/teams/my-team/launch');
      expect(calls).toEqual([
        {
          method: 'POST',
          url: '/api/teams/my-team/launch',
          body: { cwd: '/tmp/project' },
        },
      ]);
    } finally {
      await server.close();
    }
  });

  it('forwards OpenCode runtime MCP calls to the app control API', async () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const calls = [];

    const server = await startControlServer(async ({ method, url, body }) => {
      calls.push({ method, url, body });
      if (method === 'POST' && url === '/api/teams/my-team/opencode/runtime/bootstrap-checkin') {
        return { body: { ok: true, state: 'accepted' } };
      }
      if (method === 'POST' && url === '/api/teams/my-team/opencode/runtime/deliver-message') {
        return { body: { ok: true, state: 'delivered' } };
      }
      if (method === 'POST' && url === '/api/teams/my-team/opencode/runtime/task-event') {
        return { body: { ok: true, state: 'recorded' } };
      }
      if (method === 'POST' && url === '/api/teams/my-team/opencode/runtime/heartbeat') {
        return { body: { ok: true, state: 'accepted' } };
      }
      return { statusCode: 404, body: { error: `Unhandled ${method} ${url}` } };
    });

    try {
      await controller.runtime.runtimeBootstrapCheckin({
        controlUrl: server.baseUrl,
        runId: 'run-oc',
        memberName: 'bob',
        runtimeSessionId: 'ses-1',
      });
      await controller.runtime.runtimeDeliverMessage({
        controlUrl: server.baseUrl,
        idempotencyKey: 'idem-1',
        runId: 'run-oc',
        fromMemberName: 'bob',
        runtimeSessionId: 'ses-1',
        to: 'user',
        text: 'hello',
      });
      await controller.runtime.runtimeTaskEvent({
        controlUrl: server.baseUrl,
        idempotencyKey: 'idem-task-1',
        runId: 'run-oc',
        memberName: 'bob',
        runtimeSessionId: 'ses-1',
        taskId: 'task-1',
        event: 'started',
      });
      await controller.runtime.runtimeHeartbeat({
        controlUrl: server.baseUrl,
        runId: 'run-oc',
        memberName: 'bob',
        runtimeSessionId: 'ses-1',
      });

      expect(calls.map((call) => call.url)).toEqual([
        '/api/teams/my-team/opencode/runtime/bootstrap-checkin',
        '/api/teams/my-team/opencode/runtime/deliver-message',
        '/api/teams/my-team/opencode/runtime/task-event',
        '/api/teams/my-team/opencode/runtime/heartbeat',
      ]);
      expect(calls[0].body).toEqual({
        teamName: 'my-team',
        runId: 'run-oc',
        memberName: 'bob',
        runtimeSessionId: 'ses-1',
      });
    } finally {
      await server.close();
    }
  });

  it('retries OpenCode bootstrap check-in on retryable control API failures', async () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const calls = [];

    const server = await startControlServer(async ({ method, url, body }) => {
      calls.push({ method, url, body });
      if (calls.length < 3) {
        return { statusCode: 500, body: { error: 'temporary bootstrap failure' } };
      }
      return { body: { ok: true, state: 'accepted', diagnostics: [] } };
    });

    try {
      const result = await controller.runtime.runtimeBootstrapCheckin({
        controlUrl: server.baseUrl,
        runId: 'run-oc',
        memberName: 'bob',
        runtimeSessionId: 'ses-1',
      });

      expect(result).toMatchObject({
        ok: true,
        state: 'accepted',
        diagnostics: expect.arrayContaining(['opencode_bootstrap_checkin_retry']),
      });
      expect(calls).toHaveLength(3);
      expect(calls.map((call) => call.body)).toEqual([
        {
          teamName: 'my-team',
          runId: 'run-oc',
          memberName: 'bob',
          runtimeSessionId: 'ses-1',
        },
        {
          teamName: 'my-team',
          runId: 'run-oc',
          memberName: 'bob',
          runtimeSessionId: 'ses-1',
        },
        {
          teamName: 'my-team',
          runId: 'run-oc',
          memberName: 'bob',
          runtimeSessionId: 'ses-1',
        },
      ]);
    } finally {
      await server.close();
    }
  });

  it('accepts idempotent OpenCode bootstrap check-in after a timed-out committed request', async () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const calls = [];
    let committed = false;

    const server = await startControlServer(async ({ method, url, body }) => {
      calls.push({ method, url, body });
      if (!committed) {
        committed = true;
        await new Promise((resolve) => setTimeout(resolve, 1200));
        return { body: { ok: true, state: 'accepted', diagnostics: [] } };
      }
      return {
        body: {
          ok: true,
          state: 'accepted',
          diagnostics: ['opencode_bootstrap_checkin_duplicate_accepted'],
        },
      };
    });

    try {
      const result = await controller.runtime.runtimeBootstrapCheckin({
        controlUrl: server.baseUrl,
        waitTimeoutMs: 1000,
        runId: 'run-oc',
        memberName: 'bob',
        runtimeSessionId: 'ses-1',
      });

      expect(result).toMatchObject({
        ok: true,
        state: 'accepted',
        diagnostics: expect.arrayContaining([
          'opencode_bootstrap_checkin_duplicate_accepted',
          'opencode_bootstrap_checkin_retry',
        ]),
      });
      expect(calls).toHaveLength(2);
    } finally {
      await server.close();
    }
  });

  it('does not retry OpenCode bootstrap check-in on validation failures', async () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const calls = [];

    const server = await startControlServer(async ({ method, url, body }) => {
      calls.push({ method, url, body });
      return { statusCode: 400, body: { error: 'invalid bootstrap payload' } };
    });

    try {
      await expect(
        controller.runtime.runtimeBootstrapCheckin({
          controlUrl: server.baseUrl,
          runId: 'run-oc',
          memberName: 'bob',
          runtimeSessionId: 'ses-1',
        })
      ).rejects.toThrow('invalid bootstrap payload');
      expect(calls).toHaveLength(1);
    } finally {
      await server.close();
    }
  });

  it('fails OpenCode bootstrap check-in clearly after bounded timeout retries', async () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const calls = [];

    const server = await startControlServer(async ({ method, url, body }) => {
      calls.push({ method, url, body });
      await new Promise((resolve) => setTimeout(resolve, 1200));
      return { body: { ok: true, state: 'accepted' } };
    });

    try {
      await expect(
        controller.runtime.runtimeBootstrapCheckin({
          controlUrl: server.baseUrl,
          waitTimeoutMs: 1000,
          runId: 'run-oc',
          memberName: 'bob',
          runtimeSessionId: 'ses-1',
        })
      ).rejects.toThrow('Timed out calling team control API');
      expect(calls).toHaveLength(3);
    } finally {
      await server.close();
    }
  });

  it('forwards member work sync status and reports to the app validator', async () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const calls = [];

    const server = await startControlServer(async ({ method, url, body }) => {
      calls.push({ method, url, body });
      if (method === 'POST' && url === '/api/teams/my-team/member-work-sync/bob/refresh') {
        return {
          body: {
            teamName: 'my-team',
            memberName: 'bob',
            state: 'needs_sync',
            agenda: {
              teamName: 'my-team',
              memberName: 'bob',
              generatedAt: '2026-04-29T00:00:00.000Z',
              fingerprint: 'agenda:v1:abc',
              items: [],
              diagnostics: [],
            },
            reportToken: 'wrs:v1.test.token',
            reportTokenExpiresAt: '2026-04-29T00:15:00.000Z',
            evaluatedAt: '2026-04-29T00:00:00.000Z',
            diagnostics: ['no_current_report'],
          },
        };
      }
      if (method === 'POST' && url === '/api/teams/my-team/member-work-sync/report') {
        return { body: { accepted: true, code: 'accepted', status: body } };
      }
      return { statusCode: 404, body: { error: `Unhandled ${method} ${url}` } };
    });

    try {
      const status = await controller.workSync.memberWorkSyncStatus({
        controlUrl: server.baseUrl,
        from: 'bob',
      });
      const report = await controller.workSync.memberWorkSyncReport({
        controlUrl: server.baseUrl,
        memberName: 'bob',
        state: 'still_working',
        agendaFingerprint: 'agenda:v1:abc',
        reportToken: 'wrs:v1.test.token',
        taskIds: [' task-1 ', '', 'task-1'],
        note: 'Continuing work',
        leaseTtlMs: 120000,
      });

      expect(status.state).toBe('needs_sync');
      expect(report.accepted).toBe(true);
      expect(calls).toEqual([
        {
          method: 'POST',
          url: '/api/teams/my-team/member-work-sync/bob/refresh',
          body: {},
        },
        {
          method: 'POST',
          url: '/api/teams/my-team/member-work-sync/report',
          body: {
            teamName: 'my-team',
            memberName: 'bob',
            state: 'still_working',
            agendaFingerprint: 'agenda:v1:abc',
            reportToken: 'wrs:v1.test.token',
            taskIds: ['task-1'],
            note: 'Continuing work',
            leaseTtlMs: 120000,
          },
        },
      ]);
    } finally {
      await server.close();
    }
  });

  it('records member work sync report intents only when the app validator is unavailable', async () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });

    const pending = await controller.workSync.memberWorkSyncReport({
      memberName: 'bob',
      state: 'still_working',
      agendaFingerprint: 'agenda:v1:abc',
      reportToken: 'wrs:v1.test.token',
      taskIds: ['task-1'],
    });

    expect(pending.pendingValidation).toBe(true);
    expect(pending.accepted).toBe(false);

    const intentFile = path.join(
      claudeDir,
      'teams',
      'my-team',
      '.member-work-sync',
      'pending-reports.json'
    );
    const intents = JSON.parse(fs.readFileSync(intentFile, 'utf8'));
    expect(Object.values(intents.intents)).toEqual([
      expect.objectContaining({
        teamName: 'my-team',
        memberName: 'bob',
        reason: 'control_api_unavailable',
        status: 'pending',
        request: expect.objectContaining({
          memberName: 'bob',
          source: 'mcp',
          reportToken: 'wrs:v1.test.token',
        }),
      }),
    ]);
  });

  it('suppresses rephrased final messages to the user once the board is complete', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const readUserInbox = () =>
      JSON.parse(
        fs.readFileSync(path.join(claudeDir, 'teams', 'my-team', 'inboxes', 'user.json'), 'utf8')
      ).map((row) => row.text);
    const clock = { now: Date.parse('2026-08-23T10:00:00.000Z') };
    vi.useFakeTimers({ now: clock.now, toFake: ['Date'] });
    const advance = (minutes) => {
      clock.now += minutes * 60 * 1000;
      vi.setSystemTime(clock.now);
    };

    try {
      // Board not complete: nothing is guarded.
      const task = controller.tasks.createTask({ subject: 'Write summary', owner: 'alice' });
      controller.tasks.startTask(task.id, 'alice');
      advance(1);
      const progress = controller.messages.sendMessage({
        to: 'user',
        from: 'alice',
        text: 'Delegated; working on it.',
      });
      expect(progress.deduplicated).toBeUndefined();

      advance(1);
      controller.tasks.completeTask(task.id, 'alice');
      advance(1);
      const final = controller.messages.sendMessage({
        to: 'user',
        from: 'alice',
        text: 'ALL DONE',
      });
      expect(final.deduplicated).toBeUndefined();

      // A paraphrase from a later memoryless turn is suppressed with a success-shaped result.
      advance(2);
      const recap = controller.messages.sendMessage({
        to: 'user',
        from: 'alice',
        text: 'ALL DONE - docs/PROJECT_SUMMARY.md is written and all tasks are complete.',
      });
      expect(recap.deduplicated).toBe(true);
      expect(recap.duplicateOfMessageId).toBe(final.messageId);
      expect(recap.deduplicationNotice).toContain('Duplicate message ignored');
      expect(recap.deduplicationNotice).toContain('Final message already delivered');

      // Comments are not board events: they must not reopen the window.
      advance(1);
      controller.tasks.addTaskComment(task.id, { text: 'extra detail', from: 'alice' });
      advance(1);
      const afterComment = controller.messages.sendMessage({
        to: 'user',
        from: 'alice',
        text: 'Status recap: everything is finished.',
      });
      expect(afterComment.deduplicated).toBe(true);
      expect(readUserInbox()).toEqual(['Delegated; working on it.', 'ALL DONE']);

      // The human wrote again: the answer is delivered.
      advance(1);
      controller.messages.sendMessage({
        to: 'alice',
        from: 'user',
        text: 'thanks, anything else?',
      });
      advance(1);
      const answer = controller.messages.sendMessage({
        to: 'user',
        from: 'alice',
        text: 'Nothing else; all work is complete.',
      });
      expect(answer.deduplicated).toBeUndefined();
      advance(1);
      const answerRecap = controller.messages.sendMessage({
        to: 'user',
        from: 'alice',
        text: 'To recap: nothing else is pending.',
      });
      expect(answerRecap.deduplicated).toBe(true);

      // A real board change (new task) opens a new completion epoch.
      advance(1);
      const followUp = controller.tasks.createTask({ subject: 'Follow-up', owner: 'alice' });
      controller.tasks.startTask(followUp.id, 'alice');
      controller.tasks.completeTask(followUp.id, 'alice');
      advance(1);
      const secondFinal = controller.messages.sendMessage({
        to: 'user',
        from: 'alice',
        text: 'Follow-up done too.',
      });
      expect(secondFinal.deduplicated).toBeUndefined();
      advance(1);
      const secondRecap = controller.messages.sendMessage({
        to: 'user',
        from: 'alice',
        text: 'Everything including the follow-up is complete.',
      });
      expect(secondRecap.deduplicated).toBe(true);

      // Window expiry: a message half an hour later is delivered again.
      advance(31);
      const late = controller.messages.sendMessage({
        to: 'user',
        from: 'alice',
        text: 'Late status note.',
      });
      expect(late.deduplicated).toBeUndefined();
      expect(readUserInbox()).toEqual([
        'Delegated; working on it.',
        'ALL DONE',
        'Nothing else; all work is complete.',
        'Follow-up done too.',
        'Late status note.',
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('never guards user-directed messages while the board is empty or has open work', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const first = controller.messages.sendMessage({ to: 'user', from: 'alice', text: 'Hello' });
    const second = controller.messages.sendMessage({
      to: 'user',
      from: 'alice',
      text: 'Hello again',
    });
    expect(first.deduplicated).toBeUndefined();
    expect(second.deduplicated).toBeUndefined();

    const done = controller.tasks.createTask({ subject: 'Done task', owner: 'alice' });
    controller.tasks.startTask(done.id, 'alice');
    controller.tasks.completeTask(done.id, 'alice');
    controller.tasks.createTask({ subject: 'Still open', owner: 'bob' });
    const third = controller.messages.sendMessage({ to: 'user', from: 'alice', text: 'One done' });
    const fourth = controller.messages.sendMessage({
      to: 'user',
      from: 'alice',
      text: 'Still one open',
    });
    expect(third.deduplicated).toBeUndefined();
    expect(fourth.deduplicated).toBeUndefined();
  });

  it('suppresses an identical message from the same sender to the same recipient within 30 minutes', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const first = controller.messages.sendMessage({
      to: 'user',
      from: 'alice',
      text: 'ALL DONE',
      leadSessionId: 'lead-session-1',
    });
    expect(first.deduplicated).toBeUndefined();

    const repeat = controller.messages.sendMessage({
      to: 'user',
      from: 'alice',
      text: 'ALL DONE',
      leadSessionId: 'lead-session-1',
    });
    expect(repeat.deduplicated).toBe(true);
    expect(repeat.duplicateOfMessageId).toBe(first.messageId);
    expect(repeat.deduplicationNotice).toContain('Duplicate message ignored');

    const rephrased = controller.messages.sendMessage({
      to: 'user',
      from: 'alice',
      text: 'ALL DONE - docs/PROJECT_SUMMARY.md is written.',
    });
    expect(rephrased.deduplicated).toBeUndefined();

    const inbox = JSON.parse(
      fs.readFileSync(path.join(claudeDir, 'teams', 'my-team', 'inboxes', 'user.json'), 'utf8')
    );
    expect(inbox.map((row) => row.text)).toEqual([
      'ALL DONE',
      'ALL DONE - docs/PROJECT_SUMMARY.md is written.',
    ]);

    const old = controller.messages.sendMessage({
      to: 'bob',
      from: 'alice',
      text: 'ping',
      timestamp: new Date(Date.now() - 31 * 60 * 1000).toISOString(),
    });
    expect(old.deduplicated).toBeUndefined();
    const fresh = controller.messages.sendMessage({ to: 'bob', from: 'alice', text: 'ping' });
    expect(fresh.deduplicated).toBeUndefined();
  });

  it('scopes repeated-message dedup to delivery context and resets it after user input', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const taskA = controller.tasks.createTask({ subject: 'Task A', notifyOwner: false });
    const taskB = controller.tasks.createTask({ subject: 'Task B', notifyOwner: false });
    const taskRef = (task) => [{ taskId: task.id, displayId: task.displayId, teamName: 'my-team' }];
    const baseTime = Date.parse('2026-08-23T10:00:00.000Z');

    const first = controller.messages.sendMessage({
      to: 'user',
      from: 'alice',
      text: 'The task status is complete.',
      leadSessionId: 'lead-session-1',
      taskRefs: taskRef(taskA),
      timestamp: new Date(baseTime).toISOString(),
    });
    const otherTask = controller.messages.sendMessage({
      to: 'user',
      from: 'alice',
      text: 'The task status is complete.',
      leadSessionId: 'lead-session-1',
      taskRefs: taskRef(taskB),
      timestamp: new Date(baseTime + 60_000).toISOString(),
    });
    expect(first.deduplicated).toBeUndefined();
    expect(otherTask.deduplicated).toBeUndefined();
    expect(otherTask.message.taskRefs).toEqual(taskRef(taskB));

    controller.messages.sendMessage({
      to: 'alice',
      from: 'user',
      text: 'Please clarify the result.',
      timestamp: new Date(baseTime + 120_000).toISOString(),
    });
    const answer = controller.messages.sendMessage({
      to: 'user',
      from: 'alice',
      text: 'The task status is complete.',
      leadSessionId: 'lead-session-1',
      taskRefs: taskRef(taskA),
      timestamp: new Date(baseTime + 180_000).toISOString(),
    });

    expect(answer.deduplicated).toBeUndefined();
    expect(
      JSON.parse(
        fs.readFileSync(path.join(claudeDir, 'teams', 'my-team', 'inboxes', 'user.json'), 'utf8')
      )
    ).toHaveLength(3);
  });

  it('delivers a message the human user repeats to a teammate', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const readBobInbox = () => {
      const file = path.join(claudeDir, 'teams', 'my-team', 'inboxes', 'bob.json');
      return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [];
    };

    const first = controller.messages.sendMessage({ to: 'bob', from: 'user', text: 'continue' });
    const nudge = controller.messages.sendMessage({ to: 'bob', from: 'user', text: 'continue' });
    expect(first.deduplicated).toBeUndefined();
    expect(nudge.deduplicated).toBeUndefined();
    expect(nudge.messageId).not.toBe(first.messageId);
    expect(readBobInbox().map((row) => row.text)).toEqual(['continue', 'continue']);

    // The same inbox still collapses the agent's own repeat.
    const agentFirst = controller.messages.sendMessage({
      to: 'bob',
      from: 'alice',
      text: 'Status on the review?',
      leadSessionId: 'lead-session-1',
    });
    const agentRepeat = controller.messages.sendMessage({
      to: 'bob',
      from: 'alice',
      text: 'Status on the review?',
      leadSessionId: 'lead-session-1',
    });
    expect(agentFirst.deduplicated).toBeUndefined();
    expect(agentRepeat.deduplicated).toBe(true);
    expect(readBobInbox()).toHaveLength(3);
  });

  it('suppresses a user-directed restatement that only changes punctuation, case or emphasis', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const first = controller.messages.sendMessage({
      to: 'user',
      from: 'alice',
      text: 'Created and assigned two tasks: PROJECT_SUMMARY to Scribe, review to Scout.',
      leadSessionId: 'lead-session-1',
    });
    expect(first.deduplicated).toBeUndefined();

    const restated = controller.messages.sendMessage({
      to: 'user',
      from: 'alice',
      text: '**Created and assigned two tasks** - PROJECT_SUMMARY to Scribe, review to Scout!',
      leadSessionId: 'lead-session-1',
    });
    expect(restated.deduplicated).toBe(true);
    expect(restated.duplicateOfMessageId).toBe(first.messageId);

    const withNewInformation = controller.messages.sendMessage({
      to: 'user',
      from: 'alice',
      text: 'Created and assigned two tasks: PROJECT_SUMMARY to Scribe, review to Scout. Scribe has started.',
      leadSessionId: 'lead-session-1',
    });
    expect(withNewInformation.deduplicated).toBeUndefined();

    const inbox = JSON.parse(
      fs.readFileSync(path.join(claudeDir, 'teams', 'my-team', 'inboxes', 'user.json'), 'utf8')
    );
    expect(inbox).toHaveLength(2);
  });

  it('keeps short repeated acknowledgements and teammate messages out of the restatement guard', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const first = controller.messages.sendMessage({ to: 'user', from: 'alice', text: 'Done.' });
    const second = controller.messages.sendMessage({ to: 'user', from: 'alice', text: 'Done!' });
    expect(first.deduplicated).toBeUndefined();
    expect(second.deduplicated).toBeUndefined();

    const toTeammate = controller.messages.sendMessage({
      to: 'bob',
      from: 'alice',
      text: 'Handing over the review of docs/PROJECT_SUMMARY.md to you now.',
    });
    const restatedToTeammate = controller.messages.sendMessage({
      to: 'bob',
      from: 'alice',
      text: 'Handing over the review of docs/PROJECT_SUMMARY.md to you now!',
    });
    expect(toTeammate.deduplicated).toBeUndefined();
    expect(restatedToTeammate.deduplicated).toBeUndefined();
  });

  it('tells the lead when the last open task completes, exactly once', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const readLeadInbox = () => {
      const file = path.join(claudeDir, 'teams', 'my-team', 'inboxes', 'alice.json');
      return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [];
    };
    const boardNotices = () =>
      readLeadInbox().filter((row) => String(row.messageId || '').startsWith('board-complete:'));

    const first = controller.tasks.createTask({ subject: 'Write the note', owner: 'bob' });
    const second = controller.tasks.createTask({ subject: 'Review the note', owner: 'bob' });

    controller.tasks.completeTask(first.id, 'bob');
    expect(boardNotices()).toHaveLength(0);

    controller.tasks.completeTask(second.id, 'bob');
    const notices = boardNotices();
    expect(notices).toHaveLength(1);
    expect(notices[0].from).toBe('system');
    expect(notices[0].text).toContain('Board complete');
    expect(notices[0].text).toContain(`#${second.displayId || second.id}`);

    // A repeated task_complete for the same task must not produce a second one.
    controller.tasks.completeTask(second.id, 'bob');
    expect(boardNotices()).toHaveLength(1);
  });

  it('does not tell the lead about a board it finished itself', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const own = controller.tasks.createTask({ subject: 'Lead handles it', owner: 'alice' });

    controller.tasks.completeTask(own.id, 'alice');

    const file = path.join(claudeDir, 'teams', 'my-team', 'inboxes', 'alice.json');
    const rows = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [];
    expect(rows.filter((row) => String(row.messageId || '').startsWith('board-complete:'))).toEqual(
      []
    );
  });

  it('refuses a second inbox row that reuses a messageId the inbox already holds', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const readBobInbox = () => {
      const file = path.join(claudeDir, 'teams', 'my-team', 'inboxes', 'bob.json');
      return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : [];
    };

    const first = controller.messages.sendMessage({
      to: 'bob',
      from: 'user',
      messageId: 'app-write-1',
      text: 'Please pick up the review.',
    });
    expect(first.deduplicated).toBeUndefined();

    // Different words, same identity: the id decides, not the text.
    const replay = controller.messages.sendMessage({
      to: 'bob',
      from: 'user',
      messageId: 'app-write-1',
      text: 'Please pick up the review, notes attached.',
    });
    expect(replay.deduplicated).toBe(true);
    expect(replay.messageId).toBe('app-write-1');
    expect(replay.deduplicationNotice).toContain('Duplicate messageId ignored');
    expect(readBobInbox()).toHaveLength(1);

    // A distinct identity still lands, and the first id stays resolvable.
    const distinct = controller.messages.sendMessage({
      to: 'bob',
      from: 'user',
      messageId: 'app-write-2',
      text: 'Ping me once the review is out.',
    });
    expect(distinct.deduplicated).toBeUndefined();
    expect(readBobInbox()).toHaveLength(2);
    expect(controller.messages.lookupMessage('app-write-1').message.text).toBe(
      'Please pick up the review.'
    );
  });

  it('does not repeat the board-completion notice once the repeat window has passed', () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const leadInboxPath = path.join(claudeDir, 'teams', 'my-team', 'inboxes', 'alice.json');
    const readLeadInbox = () =>
      fs.existsSync(leadInboxPath) ? JSON.parse(fs.readFileSync(leadInboxPath, 'utf8')) : [];
    const boardNotices = () =>
      readLeadInbox().filter((row) => String(row.messageId || '').startsWith('board-complete:'));

    const task = controller.tasks.createTask({ subject: 'Write the note', owner: 'bob' });
    controller.tasks.completeTask(task.id, 'bob');
    expect(boardNotices()).toHaveLength(1);

    // Age the lead inbox past the repeated-message window: identical text is
    // what held the second notice back, and it only holds for 30 minutes.
    fs.writeFileSync(
      leadInboxPath,
      JSON.stringify(
        readLeadInbox().map((row) => ({
          ...row,
          timestamp: new Date(Date.now() - 31 * 60 * 1000).toISOString(),
        })),
        null,
        2
      )
    );

    controller.tasks.completeTask(task.id, 'bob');
    expect(boardNotices()).toHaveLength(1);
    expect(controller.messages.lookupMessage(boardNotices()[0].messageId).store).toBe(
      'inbox:alice'
    );

    // The next task to finish the board still gets its own notice.
    const second = controller.tasks.createTask({ subject: 'Review the note', owner: 'bob' });
    controller.tasks.completeTask(second.id, 'bob');
    expect(boardNotices()).toHaveLength(2);
  });

  function reportToken(payload) {
    return `wrs:v1.${Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')}.signature`;
  }

  function readReportIntents(claudeDir) {
    const intentFile = path.join(
      claudeDir,
      'teams',
      'my-team',
      '.member-work-sync',
      'pending-reports.json'
    );
    return Object.values(JSON.parse(fs.readFileSync(intentFile, 'utf8')).intents);
  }

  it('derives the report member from the report token when the caller omits memberName', async () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const token = reportToken({
      version: 1,
      teamName: 'my-team',
      memberName: 'bob',
      agendaFingerprint: 'agenda:v1:abc',
      expiresAt: '2026-01-01T00:15:00.000Z',
    });

    const pending = await controller.workSync.memberWorkSyncReport({
      state: 'still_working',
      agendaFingerprint: 'agenda:v1:abc',
      reportToken: token,
    });

    expect(pending.pendingValidation).toBe(true);
    expect(readReportIntents(claudeDir)).toEqual([
      expect.objectContaining({
        memberName: 'bob',
        request: expect.objectContaining({ memberName: 'bob', reportToken: token }),
      }),
    ]);
  });

  it('never lets a report token stand in for another member or another agenda', async () => {
    const bobToken = reportToken({
      version: 1,
      teamName: 'my-team',
      memberName: 'bob',
      agendaFingerprint: 'agenda:v1:abc',
      expiresAt: '2026-01-01T00:15:00.000Z',
    });

    // An explicit caller identity wins: the token is a fallback hint, never an
    // override, so a token cannot silently retarget a report at its own member.
    const explicitDir = makeClaudeDir();
    await createController({
      teamName: 'my-team',
      claudeDir: explicitDir,
    }).workSync.memberWorkSyncReport({
      memberName: 'alice',
      state: 'still_working',
      agendaFingerprint: 'agenda:v1:abc',
      reportToken: bobToken,
    });
    expect(readReportIntents(explicitDir)).toEqual([
      expect.objectContaining({
        memberName: 'alice',
        request: expect.objectContaining({ memberName: 'alice', reportToken: bobToken }),
      }),
    ]);

    // The token's own agenda is never substituted for the one the caller
    // reported: the app still receives both and verifies the binding itself.
    const agendaDir = makeClaudeDir();
    await createController({
      teamName: 'my-team',
      claudeDir: agendaDir,
    }).workSync.memberWorkSyncReport({
      state: 'still_working',
      agendaFingerprint: 'agenda:v1:other',
      reportToken: bobToken,
    });
    expect(readReportIntents(agendaDir)).toEqual([
      expect.objectContaining({
        memberName: 'bob',
        request: expect.objectContaining({
          memberName: 'bob',
          agendaFingerprint: 'agenda:v1:other',
          reportToken: bobToken,
        }),
      }),
    ]);
  });

  it.each([
    ['a payload that is not base64url JSON', 'wrs:v1.not-a-payload.signature'],
    [
      'a payload with no member name',
      `wrs:v1.${Buffer.from(JSON.stringify({ version: 1, teamName: 'my-team' }), 'utf8').toString(
        'base64url'
      )}.signature`,
    ],
    [
      'a token of a different version prefix',
      `wrs:v2.${Buffer.from(JSON.stringify({ memberName: 'bob' }), 'utf8').toString(
        'base64url'
      )}.signature`,
    ],
    ['a token with no payload segment at all', 'wrs:v1'],
    ['a value that is not a token', 'bob'],
    // The two below carry a payload that does name a configured member, so
    // only the segment count can refuse them. The app's verifier requires
    // exactly three non-empty segments, so a token of any other arity names
    // nobody here either, instead of queueing a report for app validation that
    // the app can only ever reject.
    [
      'an unsigned two-segment token',
      `wrs:v1.${Buffer.from(JSON.stringify({ version: 1, teamName: 'my-team', memberName: 'bob' }), 'utf8').toString('base64url')}`,
    ],
    [
      'a token with a trailing extra segment',
      `wrs:v1.${Buffer.from(JSON.stringify({ version: 1, teamName: 'my-team', memberName: 'bob' }), 'utf8').toString('base64url')}.signature.extra`,
    ],
  ])('refuses a report identified only by %s', async (_label, token) => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });

    await expect(
      controller.workSync.memberWorkSyncReport({
        state: 'still_working',
        agendaFingerprint: 'agenda:v1:abc',
        reportToken: token,
      })
    ).rejects.toThrow('Unknown member work sync report member');
    // Refused before anything is written: no pending intent is queued for a
    // report that never had a usable identity.
    expect(
      fs.existsSync(
        path.join(claudeDir, 'teams', 'my-team', '.member-work-sync', 'pending-reports.json')
      )
    ).toBe(false);
  });

  it('does not record pending work sync intents for app-side validation rejections', async () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });

    const server = await startControlServer(async () => ({
      statusCode: 400,
      body: { error: 'stale_fingerprint' },
    }));

    try {
      await expect(
        controller.workSync.memberWorkSyncReport({
          controlUrl: server.baseUrl,
          memberName: 'bob',
          state: 'still_working',
          agendaFingerprint: 'agenda:v1:stale',
          reportToken: 'wrs:v1.test.token',
        })
      ).rejects.toThrow('stale_fingerprint');

      expect(
        fs.existsSync(
          path.join(claudeDir, 'teams', 'my-team', '.member-work-sync', 'pending-reports.json')
        )
      ).toBe(false);
    } finally {
      await server.close();
    }
  });

  it('prefers the published control endpoint over a stale env URL', async () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const previousUrl = process.env.CLAUDE_TEAM_CONTROL_URL;

    const server = await startControlServer(async ({ method, url }) => {
      if (method === 'POST' && url === '/api/teams/my-team/launch') {
        return { body: { runId: 'run-fresh' } };
      }
      if (method === 'GET' && url === '/api/teams/provisioning/run-fresh') {
        return {
          body: {
            runId: 'run-fresh',
            teamName: 'my-team',
            state: 'ready',
            message: 'Ready',
            startedAt: '2026-03-12T00:00:00.000Z',
            updatedAt: '2026-03-12T00:00:01.000Z',
          },
        };
      }
      return { statusCode: 404, body: { error: `Unhandled ${method} ${url}` } };
    });

    try {
      process.env.CLAUDE_TEAM_CONTROL_URL = 'http://127.0.0.1:1';
      writeControlApiState(claudeDir, server.baseUrl);

      const launched = await controller.runtime.launchTeam({
        cwd: '/tmp/project',
      });

      expect(launched.runId).toBe('run-fresh');
      expect(launched.progress.state).toBe('ready');
    } finally {
      if (previousUrl === undefined) {
        delete process.env.CLAUDE_TEAM_CONTROL_URL;
      } else {
        process.env.CLAUDE_TEAM_CONTROL_URL = previousUrl;
      }
      await server.close();
    }
  });

  it('falls back to the env endpoint when the published control file is stale', async () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const previousUrl = process.env.CLAUDE_TEAM_CONTROL_URL;

    const server = await startControlServer(async ({ method, url }) => {
      if (method === 'POST' && url === '/api/teams/my-team/launch') {
        return { body: { runId: 'run-env' } };
      }
      if (method === 'GET' && url === '/api/teams/provisioning/run-env') {
        return {
          body: {
            runId: 'run-env',
            teamName: 'my-team',
            state: 'ready',
            message: 'Ready',
            startedAt: '2026-03-12T00:00:00.000Z',
            updatedAt: '2026-03-12T00:00:01.000Z',
          },
        };
      }
      return { statusCode: 404, body: { error: `Unhandled ${method} ${url}` } };
    });

    try {
      process.env.CLAUDE_TEAM_CONTROL_URL = server.baseUrl;
      writeControlApiState(claudeDir, 'http://127.0.0.1:1');

      const launched = await controller.runtime.launchTeam({
        cwd: '/tmp/project',
      });

      expect(launched.runId).toBe('run-env');
      expect(launched.progress.state).toBe('ready');
    } finally {
      if (previousUrl === undefined) {
        delete process.env.CLAUDE_TEAM_CONTROL_URL;
      } else {
        process.env.CLAUDE_TEAM_CONTROL_URL = previousUrl;
      }
      await server.close();
    }
  });

  it('falls back to the next control endpoint when the first one responds with 404', async () => {
    const claudeDir = makeClaudeDir();
    const controller = createController({ teamName: 'my-team', claudeDir });
    const previousUrl = process.env.CLAUDE_TEAM_CONTROL_URL;

    const staleServer = await startControlServer(async () => {
      return { statusCode: 404, body: { error: 'Not found' } };
    });
    const liveServer = await startControlServer(async ({ method, url }) => {
      if (method === 'POST' && url === '/api/teams/my-team/launch') {
        return { body: { runId: 'run-live' } };
      }
      if (method === 'GET' && url === '/api/teams/provisioning/run-live') {
        return {
          body: {
            runId: 'run-live',
            teamName: 'my-team',
            state: 'ready',
            message: 'Ready',
            startedAt: '2026-03-12T00:00:00.000Z',
            updatedAt: '2026-03-12T00:00:01.000Z',
          },
        };
      }
      return { statusCode: 404, body: { error: `Unhandled ${method} ${url}` } };
    });

    try {
      writeControlApiState(claudeDir, staleServer.baseUrl);
      process.env.CLAUDE_TEAM_CONTROL_URL = liveServer.baseUrl;

      const launched = await controller.runtime.launchTeam({
        cwd: '/tmp/project',
      });

      expect(launched.runId).toBe('run-live');
      expect(launched.progress.state).toBe('ready');
    } finally {
      if (previousUrl === undefined) {
        delete process.env.CLAUDE_TEAM_CONTROL_URL;
      } else {
        process.env.CLAUDE_TEAM_CONTROL_URL = previousUrl;
      }
      await staleServer.close();
      await liveServer.close();
    }
  });

  describe('lookupMessage', () => {
    it('finds a message by exact messageId from sentMessages', () => {
      const claudeDir = makeClaudeDir();
      const controller = createController({ teamName: 'my-team', claudeDir });

      const sent = controller.messages.appendSentMessage({
        from: 'team-lead',
        to: 'bob',
        text: 'Please check the logs',
        source: 'user_sent',
      });

      const result = controller.messages.lookupMessage(sent.messageId);

      expect(result.message.messageId).toBe(sent.messageId);
      expect(result.message.text).toBe('Please check the logs');
      expect(result.store).toBe('sent');
    });

    it('finds a message by exact messageId from inbox', () => {
      const claudeDir = makeClaudeDir();
      const controller = createController({ teamName: 'my-team', claudeDir });

      const delivered = controller.messages.sendMessage({
        to: 'bob',
        from: 'user',
        text: 'Deploy to staging',
        source: 'inbox',
      });

      const result = controller.messages.lookupMessage(delivered.messageId);

      expect(result.message.messageId).toBe(delivered.messageId);
      expect(result.message.text).toBe('Deploy to staging');
      expect(result.store).toBe('inbox:bob');
    });

    it('skips corrupt inbox files while looking up valid inbox messages', () => {
      const claudeDir = makeClaudeDir();
      const controller = createController({ teamName: 'my-team', claudeDir });

      const delivered = controller.messages.sendMessage({
        to: 'bob',
        from: 'user',
        text: 'Deploy to staging',
        source: 'inbox',
      });
      const inboxDir = path.join(claudeDir, 'teams', 'my-team', 'inboxes');
      const corruptPath = path.join(inboxDir, 'alice.json');
      fs.writeFileSync(corruptPath, '{not json', 'utf8');

      const result = controller.messages.lookupMessage(delivered.messageId);

      expect(result.message.messageId).toBe(delivered.messageId);
      expect(result.store).toBe('inbox:bob');
      expect(fs.readFileSync(corruptPath, 'utf8')).toBe('{not json');
    });

    it('throws on unknown messageId', () => {
      const claudeDir = makeClaudeDir();
      const controller = createController({ teamName: 'my-team', claudeDir });

      expect(() => controller.messages.lookupMessage('nonexistent-id')).toThrow(
        'Message not found: nonexistent-id'
      );
    });

    it('throws on missing messageId', () => {
      const claudeDir = makeClaudeDir();
      const controller = createController({ teamName: 'my-team', claudeDir });

      expect(() => controller.messages.lookupMessage('')).toThrow('Missing messageId');
    });

    it('does not match by relayOfMessageId', () => {
      const claudeDir = makeClaudeDir();
      const controller = createController({ teamName: 'my-team', claudeDir });

      controller.messages.sendMessage({
        to: 'bob',
        from: 'team-lead',
        text: 'Relayed message',
        relayOfMessageId: 'original-msg-123',
        source: 'system_notification',
      });

      // The relayOfMessageId should NOT be found as a direct messageId match
      expect(() => controller.messages.lookupMessage('original-msg-123')).toThrow(
        'Message not found: original-msg-123'
      );
    });

    it('rejects ambiguous messageId found in multiple stores', () => {
      const claudeDir = makeClaudeDir();
      const controller = createController({ teamName: 'my-team', claudeDir });

      // Manually write same messageId to both sent and inbox
      const sentPath = path.join(claudeDir, 'teams', 'my-team', 'sentMessages.json');
      const inboxDir = path.join(claudeDir, 'teams', 'my-team', 'inboxes');
      fs.mkdirSync(inboxDir, { recursive: true });
      const inboxPath = path.join(inboxDir, 'bob.json');

      const dupeId = 'dupe-message-id';
      fs.writeFileSync(sentPath, JSON.stringify([{ messageId: dupeId, text: 'copy-1' }]));
      fs.writeFileSync(inboxPath, JSON.stringify([{ messageId: dupeId, text: 'copy-2' }]));

      expect(() => controller.messages.lookupMessage(dupeId)).toThrow(
        'Ambiguous messageId: dupe-message-id found in multiple stores'
      );
    });
  });
});
