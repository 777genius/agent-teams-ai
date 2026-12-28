import * as controllerModule from 'agent-teams-controller';
import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { TeamDataService } from '../../../../src/main/services/team/TeamDataService';
import { setClaudeBasePathOverride } from '../../../../src/main/utils/pathDecoder';

import {
  createOpenCodeLiveHarness,
  getRuntimeTranscript,
  waitForOpenCodeLanesStopped,
  waitForUserInboxReply,
  waitUntil,
} from './openCodeLiveTestHarness';

import type { TeamProvisioningProgress, TeamTask } from '../../../../src/shared/types';

const liveDescribe = process.env.OPENCODE_E2E_CLARIFICATION === '1' ? describe : describe.skip;

liveDescribe('clarification disagreement live handoff', () => {
  let tempDir: string;
  let claudeDir: string;
  let projectPath: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clarification-live-handoff-'));
    claudeDir = path.join(tempDir, '.claude');
    projectPath = path.join(tempDir, 'project');
    await fs.mkdir(claudeDir, { recursive: true });
    await fs.mkdir(projectPath, { recursive: true });
    setClaudeBasePathOverride(claudeDir);
  });

  afterEach(async () => {
    setClaudeBasePathOverride(null);
    if (process.env.OPENCODE_E2E_KEEP_TEMP === '1') console.info(`Preserved sandbox: ${tempDir}`);
    else await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('delivers the saved disagreement to the active lead and receives an acknowledgement', async () => {
    const teamName = `clarification-live-${Date.now()}`;
    const leadName = 'team-lead';
    const expectedReply = `clarification-ack-${Date.now()}`;
    const useCodex = process.env.CLARIFICATION_LIVE_PROVIDER === 'codex';
    const requestedModel = process.env.OPENCODE_E2E_MODEL?.trim();
    if (useCodex && !requestedModel) throw new Error('Set OPENCODE_E2E_MODEL to a model available to the connected Codex account');
    const codexAccount = useCodex
      ? (await import('../../../../src/features/codex-account/main/composition/createCodexAccountFeature')).createCodexAccountFeature({
          logger: { info: () => undefined, warn: () => undefined, error: () => undefined },
          configManager: { getConfig: () => ({ providerConnections: { codex: { preferredAuthMode: 'chatgpt' as const } } }) },
        })
      : null;
    const connectionService = useCodex
      ? (await import('../../../../src/main/services/runtime/ProviderConnectionService')).ProviderConnectionService.getInstance()
      : null;
    if (codexAccount) connectionService?.setCodexAccountFeature(codexAccount);
    let harness: Awaited<ReturnType<typeof createOpenCodeLiveHarness>> | null = null;
    try {
      harness = await createOpenCodeLiveHarness({
        tempDir,
        selectedModel: requestedModel || 'opencode/big-pickle',
        projectPath,
      });
      const { bridgeClient, selectedModel, svc } = harness;
      const progress: TeamProvisioningProgress[] = [];
      const { runId } = await svc.createTeam({
        teamName, cwd: projectPath, providerId: useCodex ? 'codex' : 'opencode', model: selectedModel,
        ...(useCodex ? { providerBackendId: 'codex-native' as const, effort: 'low' as const, fastMode: 'off' as const } : {}),
        skipPermissions: true,
        members: useCodex ? [] : [{ name: 'bob', role: 'Developer', providerId: 'opencode', model: selectedModel }],
      }, (event) => progress.push(event));
      expect(runId).toBeTruthy();
      if (useCodex) await waitUntil(async () => {
        const last = progress.at(-1);
        if (last?.state === 'failed') throw new Error(progress.map((event) => [event.state, event.message, event.error].filter(Boolean).join(': ')).join('\n'));
        return last?.state === 'ready';
      }, 240_000);
      expect(progress.some((event) => event.state === 'ready'),
        progress.map((event) => [event.state, event.message, event.error].filter(Boolean).join(': ')).join('\n')).toBe(true);
      if (!useCodex) expect((await svc.getTeamAgentRuntimeSnapshot(teamName)).members[leadName]).toMatchObject({
        alive: true, runtimeModel: selectedModel,
      });

      const board = controllerModule.createController({ teamName, claudeDir }).taskBoard;
      const actor = useCodex ? leadName : 'bob';
      // The Codex fixture has only a live lead. Add a non-running sandbox owner
      // to the fixture roster so the delivery also proves owner-independent routing.
      const owner = useCodex ? 'sandbox-worker' : actor;
      if (useCodex) {
        const configPath = path.join(claudeDir, 'teams', teamName, 'config.json');
        const config = JSON.parse(await fs.readFile(configPath, 'utf8'));
        config.members.push({ name: owner, agentId: `${owner}@${teamName}`, agentType: 'general-purpose' });
        const temporary = `${configPath}.clarification-test`;
        await fs.writeFile(temporary, `${JSON.stringify(config, null, 2)}\n`);
        await fs.rename(temporary, configPath);
      }
      const task = board.createTask({ subject: 'Sandbox clarification', owner, notifyOwner: false }) as TeamTask;
      expect(owner).not.toBe(leadName);
      const opened = board.setNeedsClarification(task.id, 'user', {
        from: leadName, questions: [{ prompt: 'Which setup?', blocksProgress: false, requiresHumanDecision: false }],
      }) as TeamTask;
      const requestId = opened.clarificationQuestionSet!.requestId;
      board.updateClarificationQuestion(task.id, {
        requestId, questionId: '1', revision: opened.clarificationQuestionSet!.revision,
        actor, action: 'resolve', text: 'Used the existing sandbox setup.',
      });

      const data = new TeamDataService();
      data.setTeamProfileOwnership(async (candidate) => candidate === teamName);
      const text = `Please use the alternative setup. Reply to the user with exactly ${expectedReply} using agent-teams_message_send.`;
      const comment = await data.disagreeTaskClarification({
        contextId: 'sandbox', teamName, taskId: task.id, requestId, questionId: '1', text,
      }, () => true);
      const inboxPath = path.join(claudeDir, 'teams', teamName, 'inboxes', `${leadName}.json`);
      const inbox = JSON.parse(await fs.readFile(inboxPath, 'utf8')) as Array<{
        commentId?: string; messageId?: string; text?: string;
      }>;
      const handoff = inbox.find((message) => message.commentId === comment.id);
      expect(handoff?.text).toContain(text);
      expect(handoff?.messageId).toBeTruthy();

      let relay: Awaited<ReturnType<typeof svc.relayInboxFileToLiveRecipient>> | null = null;
      const deadline = Date.now() + 90_000;
      while (Date.now() < deadline) {
        relay = await svc.relayInboxFileToLiveRecipient(teamName, leadName, {
          onlyMessageId: handoff!.messageId!, source: 'ui-send',
          deliveryMetadata: { replyRecipient: 'user' },
        });
        if (relay.relayed >= 1 || (relay.lastDelivery?.delivered === false && relay.lastDelivery.responsePending !== true)) break;
        await new Promise((resolve) => setTimeout(resolve, 3000));
      }
      expect(relay).toMatchObject({ kind: useCodex ? 'native_lead' : 'opencode_member', relayed: 1 });
      try {
        const reply = await waitForUserInboxReply(teamName, leadName, expectedReply, 90_000);
        expect(reply.text).toContain(expectedReply);
      } catch (error) {
        if (useCodex) throw error;
        const transcript = await getRuntimeTranscript({ bridgeClient, teamName, memberName: leadName, projectPath });
        throw new Error(`${String(error)}\nRelay: ${JSON.stringify(relay)}\nTranscript: ${JSON.stringify(transcript)}`);
      }
    } finally {
      await harness?.svc.stopTeam(teamName).catch(() => undefined);
      await harness?.dispose();
      connectionService?.setCodexAccountFeature(null);
      await codexAccount?.dispose();
      if (harness && !useCodex) await waitForOpenCodeLanesStopped(teamName);
    }
  }, 300_000);
});
