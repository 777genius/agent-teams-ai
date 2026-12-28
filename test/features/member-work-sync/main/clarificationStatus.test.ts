import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { createMemberWorkSyncFeature } from '@features/member-work-sync/main';
import { expect, it, vi } from 'vitest';

import { createTestWorkSyncIdentity } from '../helpers/createTestWorkSyncIdentity';

import type { ClarificationQuestion } from '@shared/types/clarification';

it('keeps status and fingerprint stable for optional answers and resumes after the last blocker', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'clarification-status-'));
  const requestId = '6d4a9eb2-e553-4e16-a64b-567b43de431c';
  const questions: ClarificationQuestion[] = [
    { id: '1', prompt: 'Required?', required: true, blocksProgress: false, requiresHumanDecision: false },
    { id: '2', prompt: 'Optional?', required: false, blocksProgress: false },
  ];
  const task = {
    id: 'task-1', subject: 'Work', status: 'in_progress', owner: 'bob',
    needsClarification: 'user', clarificationRequestId: requestId,
    clarificationQuestionSet: { requestId, revision: 0, requestedBy: 'team-lead', questions },
  };
  const feature = createMemberWorkSyncFeature({
    isManagedByThisProfile: async () => true,
    lifecycleIdentity: createTestWorkSyncIdentity(),
    teamsBasePath: root,
    startBackground: false,
    configReader: { getConfig: vi.fn(async () => ({ name: 'team-a', members: [{ name: 'bob' }] })) } as never,
    taskReader: { getTasks: vi.fn(async () => [task]) } as never,
    kanbanManager: { getState: vi.fn(async () => ({ teamName: 'team-a', reviewers: [], tasks: {} })) } as never,
    membersMetaStore: { getMembers: vi.fn(async () => []) } as never,
    isTeamActive: async () => true,
  });
  const request = { teamName: 'team-a', memberName: 'bob' };
  try {
    await feature.refreshStatus(request);
    const initial = await feature.getStatus(request);
    expect(initial.agenda.items).toHaveLength(1);
    task.clarificationQuestionSet = { ...task.clarificationQuestionSet, revision: 1,
      questions: [questions[0], { ...questions[1], answer: 'First optional answer' }] };
    await feature.refreshStatus(request);
    const partial = await feature.getStatus(request);
    expect(partial.agenda.items).toHaveLength(1);
    expect(partial.agenda.fingerprint).toBe(initial.agenda.fingerprint);
    task.clarificationQuestionSet = { ...task.clarificationQuestionSet, revision: 2,
      questions: [questions[0], { ...questions[1], answer: 'Revised optional answer' }] };
    await feature.refreshStatus(request);
    expect((await feature.getStatus(request)).agenda.fingerprint).toBe(initial.agenda.fingerprint);
    const blockingRequestId = '6d4a9eb2-e553-4e16-a64b-567b43de431d';
    task.clarificationRequestId = blockingRequestId;
    task.clarificationQuestionSet = { ...task.clarificationQuestionSet, requestId: blockingRequestId, revision: 0,
      questions: [{ ...questions[0], blocksProgress: true }, questions[1]] };
    await feature.refreshStatus(request);
    const blocked = await feature.getStatus(request);
    expect(blocked.agenda.items).toHaveLength(0);
    task.clarificationQuestionSet = { ...task.clarificationQuestionSet, revision: 1,
      questions: [{ ...questions[0], blocksProgress: true, agentResolution: {
        actor: 'bob', text: 'Verified', resolvedAt: '2026-04-29T00:00:00.000Z',
      } }, questions[1]] };
    await feature.refreshStatus(request);
    const resumed = await feature.getStatus(request);
    expect(resumed.agenda.items).toHaveLength(1);
    expect(resumed.agenda.fingerprint).toBe(initial.agenda.fingerprint);
  } finally {
    await feature.dispose();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
