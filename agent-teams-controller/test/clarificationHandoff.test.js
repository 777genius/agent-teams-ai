const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { createController } = require('../src/index.js');

describe('atomic human clarification answers', () => {
  let claudeDir;
  let controller;

  beforeEach(() => {
    claudeDir = fs.mkdtempSync(path.join(os.tmpdir(), 'attention-answer-'));
    fs.mkdirSync(path.join(claudeDir, 'teams', 'test-team'), { recursive: true });
    fs.mkdirSync(path.join(claudeDir, 'tasks', 'test-team'), { recursive: true });
    fs.writeFileSync(
      path.join(claudeDir, 'teams', 'test-team', 'config.json'),
      JSON.stringify({
        name: 'test-team',
        leadSessionId: 'lead-session',
        members: [
          { name: 'alice', role: 'team-lead' },
          { name: 'bob', role: 'developer' },
        ],
      })
    );
    controller = createController({ teamName: 'test-team', claudeDir });
  });

  afterEach(() => {
    fs.rmSync(claudeDir, { recursive: true, force: true });
  });

  function readTask(taskId) {
    return JSON.parse(
      fs.readFileSync(path.join(claudeDir, 'tasks', 'test-team', taskId + '.json'), 'utf8')
    );
  }

  function commentNotices() {
    const file = path.join(claudeDir, 'teams', 'test-team', 'inboxes', 'bob.json');
    if (!fs.existsSync(file)) return [];
    return JSON.parse(fs.readFileSync(file, 'utf8')).filter(
      (item) =>
        item.source === 'system_notification' && String(item.text).includes('Use PostgreSQL')
    );
  }

  it('instructs members to avoid disputed decisions while keeping independent work actionable', async () => {
    const briefing = await controller.tasks.memberBriefing('bob');
    expect(briefing).toContain('otherwise continue independent work');
    expect(briefing).toContain('do not rely on the disputed decision');
    expect(briefing).toContain('Do NOT start work from Awareness');
  });

  it('persists partial answers across controllers and completes with one durable handoff', () => {
    const task = controller.taskBoard.createTask({
      subject: 'Scope',
      owner: 'bob',
      notifyOwner: false,
    });
    const input = {
      from: 'alice',
      purpose: 'Decide the scope',
      questions: [
        { prompt: 'Region?' },
        { prompt: 'Database?' },
        { prompt: 'Nice to have?', required: false },
      ],
    };
    const opened = controller.taskBoard.setNeedsClarification(task.id, 'user', input);
    const { requestId } = opened.clarificationQuestionSet;
    const first = { requestId, revision: 0, answers: [{ questionId: '1', text: 'EU' }] };
    expect(controller.taskBoard.saveClarificationAnswers(task.id, first)).toMatchObject({
      revision: 1,
    });
    const persisted = readTask(task.id);
    expect(persisted.needsClarification).toBe('user');
    expect(persisted.comments ?? []).toHaveLength(0);
    expect(persisted.clarificationQuestionSet.questions[0].answer).toBe('EU');
    const reopened = createController({ teamName: 'test-team', claudeDir });
    expect(reopened.taskBoard.saveClarificationAnswers(task.id, first)).toMatchObject({
      revision: 1,
    });
    expect(readTask(task.id)).toEqual(persisted);
    expect(() =>
      reopened.taskBoard.saveClarificationAnswers(task.id, {
        ...first,
        answers: [{ questionId: '1', text: 'US' }],
      })
    ).toThrow('changed');
    expect(() =>
      reopened.taskBoard.addTaskComment(task.id, {
        from: 'user',
        text: 'A regular reply',
        answerClarificationRequestId: requestId,
      })
    ).toThrow('changed');

    const second = { requestId, revision: 1, answers: [{ questionId: '2', text: 'PostgreSQL' }] };
    expect(reopened.taskBoard.saveClarificationAnswers(task.id, second)).toMatchObject({
      resolvedAt: expect.any(String),
      revision: 2,
    });
    const resolved = readTask(task.id);
    expect(resolved.needsClarification).toBeUndefined();
    expect(resolved.comments).toEqual([
      expect.objectContaining({
        id: 'clarification-questions-answer-' + requestId,
        author: 'user',
        text: 'Region?\nUser: EU\n\nDatabase?\nUser: PostgreSQL',
      }),
    ]);
    reopened.taskBoard.saveClarificationAnswers(task.id, second);
    reopened.taskBoard.setNeedsClarification(task.id, 'user', input);
    expect(readTask(task.id)).toEqual(resolved);
    const replacement = reopened.taskBoard.setNeedsClarification(task.id, 'user', {
      ...input,
      replaceRequestId: requestId,
    });
    expect(replacement.clarificationQuestionSet.requestId).not.toBe(requestId);
    expect(() => reopened.taskBoard.saveClarificationAnswers(task.id, second)).toThrow('changed');
  });

  it('rejects a stale structured replacement token after a new plain request opens', () => {
    const task = controller.taskBoard.createTask({ subject: 'Scope', notifyOwner: false });
    const input = { from: 'alice', questions: [{ prompt: 'Region?' }] };
    const first = controller.taskBoard.setNeedsClarification(task.id, 'user', input);
    controller.taskBoard.setNeedsClarification(task.id, null, undefined, { requestId: first.clarificationRequestId, revision: first.clarificationQuestionSet.revision });
    const current = controller.taskBoard.setNeedsClarification(task.id, 'user');
    expect(current.clarificationRequestId).not.toBe(first.clarificationRequestId);
    expect(() => controller.taskBoard.setNeedsClarification(task.id, null, undefined, {
      requestId: first.clarificationRequestId, revision: first.clarificationQuestionSet.revision,
    })).toThrow('changed');
    expect(() =>
      controller.taskBoard.setNeedsClarification(task.id, 'user', {
        ...input,
        replaceRequestId: first.clarificationRequestId,
      })
    ).toThrow('changed');
    expect(readTask(task.id)).toEqual(current);
    const replacement = controller.taskBoard.setNeedsClarification(task.id, 'user', {
      ...input,
      replaceRequestId: current.clarificationRequestId,
    });
    expect(replacement.clarificationQuestionSet.requestId).not.toBe(current.clarificationRequestId);
  });

  it('rejects question sets from teammates and user answers submitted by agent tools', () => {
    const task = controller.taskBoard.createTask({
      subject: 'Scope',
      owner: 'bob',
      notifyOwner: false,
    });
    const agent = createController({
      teamName: 'test-team',
      claudeDir,
      allowUserMessageSender: false,
    });
    const input = { from: 'bob', questions: [{ prompt: 'Region?' }] };
    expect(() => agent.taskBoard.setNeedsClarification(task.id, 'user', input)).toThrow(
      'team lead'
    );
    const started = agent.taskBoard.setNeedsClarification(task.id, 'user', {
      ...input,
      from: 'alice',
    });
    expect(() =>
      agent.taskBoard.saveClarificationAnswers(task.id, {
        requestId: started.clarificationRequestId,
        revision: 0,
        answers: [{ questionId: '1', text: 'EU' }],
      })
    ).toThrow('Only the user');
  });

  it('writes a user comment and clears only the matching request in one task update', () => {
    const task = controller.tasks.createTask({
      subject: 'Choose database',
      owner: 'bob',
      status: 'pending',
      notifyOwner: false,
      needsClarification: 'user',
    });
    const initial = readTask(task.id);
    expect(initial.clarificationRequestId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
    );
    const answer = {
      from: 'user',
      text: 'Use PostgreSQL',
      answerClarificationRequestId: initial.clarificationRequestId,
    };
    const first = controller.tasks.addTaskComment(task.id, answer);
    const persisted = readTask(task.id);
    expect(persisted.comments).toHaveLength(1);
    expect(persisted.comments[0]).toMatchObject({
      id: 'clarification-answer-' + initial.clarificationRequestId,
      author: 'user',
      text: answer.text,
    });
    expect(persisted.needsClarification).toBeUndefined();
    expect(persisted.clarificationRequestedAt).toBeUndefined();
    expect(persisted.clarificationRequestId).toBeUndefined();
    expect(persisted.status).toBe('pending');
    expect(first.commentId).toBe(persisted.comments[0].id);

    const noticesBefore = commentNotices().length;
    const second = controller.tasks.addTaskComment(task.id, answer);
    expect(second.commentId).toBe(first.commentId);
    expect(readTask(task.id)).toEqual(persisted);
    expect(commentNotices()).toHaveLength(noticesBefore);
    expect(() =>
      controller.tasks.addTaskComment(task.id, {
        ...answer,
        text: 'Use SQLite instead',
      })
    ).toThrow('different content');
  });

  it('retries normalized answer references and attachments without accepting changed content', () => {
    const task = controller.tasks.createTask({
      subject: 'Choose database',
      owner: 'bob',
      notifyOwner: false,
      needsClarification: 'user',
    });
    const taskRef = { taskId: 'related-task', displayId: 'related', teamName: 'test-team' };
    const attachment = {
      id: 'answer-evidence',
      filename: 'evidence.txt',
      mimeType: 'text/plain',
      size: 42,
      createdAt: '2026-11-24T00:00:00.000Z',
    };
    const answer = {
      from: 'user',
      text: 'Use PostgreSQL',
      answerClarificationRequestId: readTask(task.id).clarificationRequestId,
      taskRefs: [{ ...taskRef, taskId: ' related-task ', teamName: ' test-team ' }],
      attachments: [attachment],
    };
    const first = controller.tasks.addTaskComment(task.id, answer);
    const persisted = readTask(task.id);
    expect(persisted.comments[0].taskRefs).toEqual([taskRef]);

    const retried = controller.tasks.addTaskComment(task.id, {
      ...answer,
      taskRefs: [taskRef],
      attachments: [{ ...attachment, createdAt: '2026-11-25T00:00:00.000Z' }],
    });
    expect(retried.commentId).toBe(first.commentId);
    expect(readTask(task.id)).toEqual(persisted);

    for (const changedContent of [
      { taskRefs: [{ ...taskRef, taskId: 'another-task' }] },
      { attachments: [{ ...attachment, size: 43 }] },
    ]) {
      expect(() =>
        controller.tasks.addTaskComment(task.id, {
          ...answer,
          ...changedContent,
        })
      ).toThrow('Clarification already answered with different content');
      expect(readTask(task.id)).toEqual(persisted);
    }
  });

  it('does not let an old answer close a new clarification cycle', () => {
    const task = controller.tasks.createTask({
      subject: 'Pick option',
      owner: 'bob',
      notifyOwner: false,
    });
    controller.tasks.setNeedsClarification(task.id, 'user');
    const first = readTask(task.id).clarificationRequestId;
    controller.tasks.setNeedsClarification(task.id, 'user');
    expect(readTask(task.id).clarificationRequestId).toBe(first);
    controller.tasks.addTaskComment(task.id, {
      from: 'user',
      text: 'Use PostgreSQL',
      answerClarificationRequestId: first,
    });
    controller.tasks.setNeedsClarification(task.id, 'user');
    const second = readTask(task.id).clarificationRequestId;
    expect(second).not.toBe(first);
    const before = readTask(task.id);
    expect(() =>
      controller.tasks.addTaskComment(task.id, {
        from: 'user',
        text: 'Use PostgreSQL',
        answerClarificationRequestId: first,
      })
    ).toThrow('request changed');
    expect(readTask(task.id)).toEqual(before);
    controller.tasks.addTaskComment(task.id, {
      from: 'user',
      text: 'Choose PostgreSQL again',
      answerClarificationRequestId: second,
    });
    expect(readTask(task.id).needsClarification).toBeUndefined();
  });

  it('rejects forged, wrong-task and malformed answers, but leaves ordinary comments alone', () => {
    const task = controller.tasks.createTask({
      subject: 'Review',
      owner: 'bob',
      notifyOwner: false,
    });
    const another = controller.tasks.createTask({
      subject: 'Other',
      owner: 'bob',
      notifyOwner: false,
    });
    controller.tasks.setNeedsClarification(task.id, 'user');
    controller.tasks.setNeedsClarification(another.id, 'user');
    const requestId = readTask(task.id).clarificationRequestId;
    controller.tasks.addTaskComment(task.id, { from: 'user', text: 'A normal note' });
    expect(readTask(task.id).needsClarification).toBe('user');
    const beforeOther = readTask(another.id);

    expect(() =>
      controller.tasks.addTaskComment(another.id, {
        from: 'user',
        text: 'Wrong task',
        answerClarificationRequestId: requestId,
      })
    ).toThrow('request changed');
    expect(readTask(another.id)).toEqual(beforeOther);
    expect(() =>
      controller.tasks.addTaskComment(task.id, {
        from: 'user',
        text: 'Malformed',
        answerClarificationRequestId: 'not-a-uuid',
      })
    ).toThrow('Invalid task clarification answer identity');
    expect(() =>
      controller.tasks.addTaskComment(task.id, {
        from: 'bob',
        text: 'Agent cannot impersonate user',
        answerClarificationRequestId: requestId,
      })
    ).toThrow('Only the user');

    const agentController = createController({
      teamName: 'test-team',
      claudeDir,
      allowUserMessageSender: false,
    });
    expect(() =>
      agentController.tasks.addTaskComment(task.id, {
        from: 'user',
        text: 'Forged agent answer',
        answerClarificationRequestId: requestId,
      })
    ).toThrow();
    expect(readTask(task.id).needsClarification).toBe('user');
  });

  it('allows investigation but reserves human decisions for the user by default', () => {
    const task = controller.taskBoard.createTask({ subject: 'Consent', owner: 'bob', notifyOwner: false });
    const opened = controller.taskBoard.setNeedsClarification(task.id, 'user', {
      from: 'alice', questions: [{ prompt: 'May we proceed?' }],
    });
    const requestId = opened.clarificationQuestionSet.requestId;
    expect(opened.clarificationQuestionSet.questions[0].requiresHumanDecision).toBe(true);
    controller.taskBoard.updateClarificationQuestion(task.id, {
      requestId, questionId: '1', revision: 0, actor: 'bob', action: 'investigate',
    });
    expect(() => controller.taskBoard.updateClarificationQuestion(task.id, {
      requestId, questionId: '1', revision: 1, actor: 'bob', action: 'resolve', text: 'Yes',
    })).toThrow('Only the user');
    expect(readTask(task.id).needsClarification).toBe('user');
    controller.taskBoard.saveClarificationAnswers(task.id, {
      requestId, revision: 1, answers: [{ questionId: '1', text: 'Yes' }],
    });
    expect(readTask(task.id).clarificationQuestionSet.resolvedAt).toBeTruthy();
  });

  it('lets the owner investigate and resolve without overriding a human answer', () => {
    const task = controller.taskBoard.createTask({ subject: 'Decision', owner: 'bob', notifyOwner: false });
    const opened = controller.taskBoard.setNeedsClarification(task.id, 'user', {
      from: 'alice', questions: [{ prompt: 'Choose?', blocksProgress: true, requiresHumanDecision: false }, { prompt: 'Other?' }],
    });
    const requestId = opened.clarificationQuestionSet.requestId;
    expect(() => controller.taskBoard.updateClarificationQuestion(task.id, {
      requestId, questionId: '1', revision: 0, actor: 'unknown', action: 'investigate',
    })).toThrow();
    const started = controller.taskBoard.updateClarificationQuestion(task.id, {
      requestId, questionId: '1', revision: 0, actor: 'bob', action: 'investigate',
    });
    expect(started.clarificationQuestionSet.questions[0].investigatingBy).toBe('bob');
    const resolved = controller.taskBoard.updateClarificationQuestion(task.id, {
      requestId, questionId: '1', revision: 1, actor: 'bob', action: 'resolve', text: 'Already configured',
    });
    expect(resolved.clarificationQuestionSet.questions[0].agentResolution).toEqual({
      actor: 'bob', text: 'Already configured', resolvedAt: expect.any(String),
    });
    expect(() => controller.taskBoard.saveClarificationAnswers(task.id, {
      requestId, revision: 2, answers: [{ questionId: '1', text: 'Prefer another' }],
    })).toThrow('resolved by an agent');
    controller.taskBoard.saveClarificationAnswers(task.id, {
      requestId, revision: 2, answers: [{ questionId: '2', text: 'Human answer' }],
    });
    const finished = readTask(task.id);
    expect(finished.clarificationQuestionSet.resolvedAt).toBeTruthy();
    expect(finished.comments[0].text).toBe('Choose?\nAgent bob: Already configured\n\nOther?\nUser: Human answer');
  });

  it('never replaces a human answer and retries an agent resolution without duplication', () => {
    const task = controller.taskBoard.createTask({ subject: 'Race', owner: 'bob', notifyOwner: false });
    const opened = controller.taskBoard.setNeedsClarification(task.id, 'user', {
      from: 'alice', questions: [{ prompt: 'Human?', requiresHumanDecision: false }, { prompt: 'Agent?', requiresHumanDecision: false }],
    });
    const requestId = opened.clarificationQuestionSet.requestId;
    controller.taskBoard.saveClarificationAnswers(task.id, {
      requestId, revision: 0, answers: [{ questionId: '1', text: 'Human choice' }],
    });
    expect(() => controller.taskBoard.updateClarificationQuestion(task.id, {
      requestId, questionId: '1', revision: 1, actor: 'bob', action: 'resolve', text: 'Different',
    })).toThrow('changed');
    const resolution = { requestId, questionId: '2', revision: 1, actor: 'bob', action: 'resolve', text: 'Done' };
    controller.taskBoard.updateClarificationQuestion(task.id, resolution);
    const saved = readTask(task.id);
    expect(saved.clarificationQuestionSet.resolvedAt).toBeTruthy();
    expect(saved.comments).toHaveLength(1);
    expect(saved.comments[0].author).toBe('bob');
    expect(saved.comments[0].text).toBe('Human?\nUser: Human choice\n\nAgent?\nAgent bob: Done');
    expect(saved.comments[0].clarificationQuestionSet.questions[0].answer).toBe('Human choice');
    controller.taskBoard.updateClarificationQuestion(task.id, resolution);
    expect(readTask(task.id)).toEqual(saved);
  });

  it('preserves a replaced round and refuses oversized history without changing the task', () => {
    const task = controller.taskBoard.createTask({ subject: 'History', owner: 'bob', notifyOwner: false });
    const first = controller.taskBoard.setNeedsClarification(task.id, 'user', {
      from: 'alice', questions: [{ prompt: 'First?' }],
    }).clarificationQuestionSet;
    controller.taskBoard.setNeedsClarification(task.id, 'user', {
      from: 'alice', replaceRequestId: first.requestId, expectedRevision: first.revision, questions: [{ prompt: 'Second?' }],
    });
    const saved = readTask(task.id);
    expect(saved.comments[0].clarificationQuestionSet.requestId).toBe(first.requestId);
    expect(saved.comments[0].clarificationCancelled).toBe(true);
    const file = path.join(claudeDir, 'tasks', 'test-team', task.id + '.json');
    saved.description = 'x'.repeat(2 * 1024 * 1024);
    fs.writeFileSync(file, JSON.stringify(saved));
    const before = fs.readFileSync(file, 'utf8');
    expect(() => controller.taskBoard.updateClarificationQuestion(task.id, {
      requestId: saved.clarificationQuestionSet.requestId, questionId: '1', revision: 0,
      actor: 'bob', action: 'investigate',
    })).toThrow('too large');
    expect(fs.readFileSync(file, 'utf8')).toBe(before);
  });

  it('persists structured choices and rejects stale text-only clients', () => {
    const task = controller.taskBoard.createTask({ subject: 'Choice', owner: 'bob', notifyOwner: false });
    const { requestId } = controller.taskBoard.setNeedsClarification(task.id, 'user', {
      from: 'alice', questions: [{ prompt: 'Pick?', mode: 'multiple', options: [
        { id: 'a', label: 'Alpha, beta' }, { id: 'b', label: 'Gamma' },
      ] }, { prompt: 'Other?' }],
    }).clarificationQuestionSet;
    expect(() => controller.taskBoard.saveClarificationAnswers(task.id, {
      requestId, revision: 0, answers: [{ questionId: '1', text: 'Alpha, beta' }],
    })).toThrow('Invalid choice answer');
    const answer = { requestId, revision: 0, answers: [{ questionId: '1', selection: { optionIds: ['a'], customText: 'Custom' } }] };
    controller.taskBoard.saveClarificationAnswers(task.id, answer);
    expect(readTask(task.id).clarificationQuestionSet.questions[0].selection).toEqual({ optionIds: ['a'], customText: 'Custom' });
    controller.taskBoard.saveClarificationAnswers(task.id, answer);
    expect(() => controller.taskBoard.saveClarificationAnswers(task.id, {
      requestId, revision: 1, answers: [{ questionId: '1', selection: { optionIds: ['a', 'a'], customText: '' } }],
    })).toThrow('Invalid choice answer');
    controller.taskBoard.saveClarificationAnswers(task.id, {
      requestId, revision: 1, answers: [{ questionId: '2', text: 'done' }],
    });
    expect(readTask(task.id).comments[0].text).toContain('User: Alpha, beta, Custom');
  });

  it('keeps identical option labels distinct across questions and rejects ambiguous single selections atomically', () => {
    const task = controller.taskBoard.createTask({ subject: 'Two choices', owner: 'bob', notifyOwner: false });
    const { requestId } = controller.taskBoard.setNeedsClarification(task.id, 'user', {
      from: 'alice', questions: [
        { prompt: 'First?', mode: 'single', options: [{ id: 'one', label: 'A; B' }, { id: 'one-other', label: 'Other' }] },
        { prompt: 'Second?', mode: 'single', options: [{ id: 'two', label: 'A; B' }, { id: 'two-other', label: 'Other' }] },
      ],
    }).clarificationQuestionSet;
    expect(() => controller.taskBoard.saveClarificationAnswers(task.id, {
      requestId, revision: 0, answers: [
        { questionId: '1', selection: { optionIds: ['one'], customText: '' } },
        { questionId: '2', selection: { optionIds: ['two'], customText: 'Another' } },
      ],
    })).toThrow('Invalid choice answer');
    expect(readTask(task.id).clarificationQuestionSet.revision).toBe(0);
    expect(readTask(task.id).clarificationQuestionSet.questions[0].selection).toBeUndefined();
    controller.taskBoard.saveClarificationAnswers(task.id, { requestId, revision: 0, answers: [
      { questionId: '1', selection: { optionIds: ['one'], customText: '' } },
      { questionId: '2', selection: { optionIds: ['two'], customText: '' } },
    ] });
    expect(readTask(task.id).clarificationQuestionSet.questions.map((question) => question.selection.optionIds))
      .toEqual([['one'], ['two']]);
  });

  it('keeps disagreement tied to the old resolution across new rounds', () => {
    const task = controller.taskBoard.createTask({ subject: 'Disagreement', owner: 'bob', notifyOwner: false });
    const first = controller.taskBoard.setNeedsClarification(task.id, 'user', {
      from: 'alice', questions: [{ prompt: 'Decision?', requiresHumanDecision: false }],
    }).clarificationQuestionSet;
    controller.taskBoard.updateClarificationQuestion(task.id, {
      requestId: first.requestId, questionId: '1', revision: 0, actor: 'bob', action: 'resolve', text: 'Agent decision',
    });
    controller.taskBoard.setNeedsClarification(task.id, 'user', {
      from: 'alice', replaceRequestId: first.requestId, questions: [{ prompt: 'Next?' }],
    });
    const disagreement = { requestId: first.requestId, questionId: '1', text: 'I prefer another solution' };
    const comment = controller.taskBoard.disagreeWithClarification(task.id, disagreement);
    expect(comment.clarificationDisagreement).toEqual({ requestId: first.requestId, questionId: '1' });
    expect(controller.taskBoard.disagreeWithClarification(task.id, disagreement)).toEqual(comment);
    expect(() => controller.taskBoard.disagreeWithClarification(task.id, { ...disagreement, text: 'Different' })).toThrow('already saved');
    expect(readTask(task.id).clarificationQuestionSet.questions[0].prompt).toBe('Next?');
    const agent = createController({ teamName: 'test-team', claudeDir, allowUserMessageSender: false });
    expect(() => agent.taskBoard.disagreeWithClarification(task.id, disagreement)).toThrow('Only the user');
  });

  it('retains the unfinished round when clarification is cleared', () => {
    const task = controller.taskBoard.createTask({ subject: 'Cancelled', owner: 'bob', notifyOwner: false });
    const opened = controller.taskBoard.setNeedsClarification(task.id, 'user', {
      from: 'alice', questions: [{ prompt: 'Still needed?' }],
    }).clarificationQuestionSet;
    expect(() => controller.taskBoard.setNeedsClarification(task.id, null)).toThrow('changed');
    expect(() => controller.taskBoard.setNeedsClarification(task.id, null, undefined, { requestId: opened.requestId, revision: 1 })).toThrow('changed');
    controller.taskBoard.setNeedsClarification(task.id, null, undefined, { requestId: opened.requestId, revision: opened.revision });
    const saved = readTask(task.id);
    expect(saved.needsClarification).toBeUndefined();
    expect(saved.comments[0].clarificationCancelled).toBe(true);
    expect(saved.comments[0].clarificationQuestionSet.requestId).toBe(opened.requestId);
  });

  it('requires the current version and lead identity when an agent clears a structured round', () => {
    const task = controller.taskBoard.createTask({ subject: 'Guarded clear', owner: 'bob', notifyOwner: false });
    const opened = controller.taskBoard.setNeedsClarification(task.id, 'user', {
      from: 'alice', questions: [{ prompt: 'Decision?', requiresHumanDecision: false }],
    }).clarificationQuestionSet;
    const agent = createController({ teamName: 'test-team', claudeDir, allowUserMessageSender: false });
    expect(() => agent.taskBoard.setNeedsClarification(task.id, null)).toThrow('changed');
    expect(() => agent.taskBoard.setNeedsClarification(task.id, null, undefined, {
      requestId: opened.requestId, revision: opened.revision, actor: 'bob',
    })).toThrow('team lead');
    agent.taskBoard.setNeedsClarification(task.id, null, undefined, {
      requestId: opened.requestId, revision: opened.revision, actor: 'alice',
    });
    expect(readTask(task.id).needsClarification).toBeUndefined();
  });

  it('never binds legacy unversioned requests by guessing a timestamp', () => {
    const task = controller.tasks.createTask({ subject: 'Legacy', notifyOwner: false });
    controller.tasks.setNeedsClarification(task.id, 'user');
    const file = path.join(claudeDir, 'tasks', 'test-team', task.id + '.json');
    const legacy = readTask(task.id);
    delete legacy.clarificationRequestId;
    fs.writeFileSync(file, JSON.stringify(legacy));
    controller.tasks.setNeedsClarification(task.id, 'user');
    expect(readTask(task.id).clarificationRequestId).toBeUndefined();
    expect(() =>
      controller.tasks.addTaskComment(task.id, {
        from: 'user',
        text: 'Guessing not permitted',
        answerClarificationRequestId: crypto.randomUUID(),
      })
    ).toThrow('request changed');
    expect(readTask(task.id).needsClarification).toBe('user');
  });
});

describe('clarification progress dependency', () => {
  const { openQuestionSet, isWaitingForUser } = require('../src/internal/taskClarificationQuestions');
  const now = '2026-01-01T00:00:00.000Z';
  const input = { requestedBy: 'alice', questions: [{ prompt: 'Which approach?' }] };

  it('makes new questions nonblocking while preserving legacy retries and waits', () => {
    const task = openQuestionSet({}, input, now);
    expect(task.clarificationQuestionSet.questions[0].blocksProgress).toBe(false);
    expect(isWaitingForUser(task)).toBe(false);
    const legacy = structuredClone(task);
    delete legacy.clarificationQuestionSet.questions[0].blocksProgress;
    expect(isWaitingForUser(legacy)).toBe(true);
    expect(openQuestionSet(legacy, input, now)).toBe(legacy);
  });

  it('waits only until the blocking question is answered', () => {
    const task = openQuestionSet({}, { ...input, questions: [
      { prompt: 'Decision?', blocksProgress: true },
      { prompt: 'Context?', blocksProgress: false },
    ] }, now);
    expect(isWaitingForUser(task)).toBe(true);
    task.clarificationQuestionSet.questions[0].answer = 'Decision';
    expect(isWaitingForUser(task)).toBe(false);
    expect(isWaitingForUser({ needsClarification: 'user' })).toBe(true);
  });

  it('rejects optional questions that claim to block progress', () => {
    expect(() => openQuestionSet({}, { ...input, questions: [
      { prompt: 'Optional?', required: false, blocksProgress: true },
    ] }, now)).toThrow('must be required');
  });
});
