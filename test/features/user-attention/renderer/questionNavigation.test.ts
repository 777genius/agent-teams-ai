import { countOpenQuestions } from '@features/user-attention/renderer';
import { describe, expect, it } from 'vitest';
import { consumeQuestionsViewRequest, requestQuestionsView } from '@features/user-attention/renderer/hooks/questionNavigation';

import type { AttentionModel } from '@features/user-attention/core/domain/buildAttention';

function model(complete: boolean): AttentionModel {
  const task = {
    teamName: 'board-a', taskId: 'task-1', teamDisplayName: 'A', subject: 'Task', requestedAt: null,
    questionSet: { requestId: 'id', revision: 0, requestedBy: 'lead', questions: [
      { id: '1', prompt: 'Open?', required: true },
      { id: '2', prompt: 'Answered?', required: true, selection: { optionIds: ['a'], customText: '' } },
      { id: '3', prompt: 'Resolved?', required: true, agentResolution: { actor: 'a', text: 'done', resolvedAt: '2026-01-01T00:00:00Z' } },
    ] },
  };
  return { tasks: [task, task, { ...task, teamName: 'board-b' }], chats: [], taskCount: 3, chatCount: 0,
    unreadMessageCount: 0, countsByTeam: new Map(), complete };
}

describe('question indicator', () => {
  it('counts unresolved questions once per physical board and task', () => {
    expect(countOpenQuestions(model(true))).toBe(2);
    expect(countOpenQuestions(model(false))).toBe(0);
  });
});

describe('question navigation requests', () => {
  it('delivers each request only to its target tab and consumes each purpose once', () => {
    const first = requestQuestionsView('local', 'tab-b');
    expect(consumeQuestionsViewRequest(first, 'filter', 'tab-a')).toBe(false);
    expect(consumeQuestionsViewRequest(first, 'open', 'tab-a')).toBe(false);
    expect(consumeQuestionsViewRequest(first, 'filter', 'tab-b')).toBe(true);
    expect(consumeQuestionsViewRequest(first, 'open', 'tab-b')).toBe(true);
    expect(consumeQuestionsViewRequest(first, 'filter', 'tab-b')).toBe(false);
    const second = requestQuestionsView('local', 'tab-a');
    expect(consumeQuestionsViewRequest(first, 'open', 'tab-b')).toBe(false);
    expect(consumeQuestionsViewRequest(second, 'open', 'tab-a')).toBe(true);
  });
});
