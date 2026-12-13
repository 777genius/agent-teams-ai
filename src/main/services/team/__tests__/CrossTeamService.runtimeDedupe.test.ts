import { isCrossTeamHistoryWithoutRequiredRuntimeDelivery } from '@agent-teams/legacy-agent-host/cross-team';
import { setClaudeBasePathOverride } from '@main/utils/pathDecoder';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CrossTeamService } from '../CrossTeamService';
import { TeamInboxWriter } from '../TeamInboxWriter';

import type { TeamCrossTeamMessagingApi } from '../contracts/TeamProvisioningApis';
import type { TeamConfigReader } from '../TeamConfigReader';
import type { TeamDataService } from '../TeamDataService';
import type { CrossTeamSendRequest, InboxMessage, TeamConfig } from '@shared/types';

const controllerMocks = vi.hoisted(() => ({
  appendSentMessage: vi.fn(),
  lookupMessage: vi.fn(() => {
    throw new Error('not found');
  }),
}));

vi.mock('agent-teams-controller', async (importOriginal) => ({
  ...(await importOriginal<typeof import('agent-teams-controller')>()),
  createController: vi.fn(() => ({
    messages: {
      appendSentMessage: controllerMocks.appendSentMessage,
      lookupMessage: controllerMocks.lookupMessage,
    },
  })),
}));

function teamConfig(name: string): TeamConfig {
  return {
    name,
    members: [
      { name: 'team-lead', agentType: 'team-lead' },
      { name: 'Worker', agentType: 'general-purpose' },
    ],
  };
}

function createService() {
  const sentToInbox: Array<{ teamName: string; message: InboxMessage }> = [];
  const configs = new Map<string, TeamConfig>([
    ['source-team', teamConfig('Source Team')],
    ['target-team', teamConfig('Target Team')],
  ]);
  const configReader = {
    getConfig: vi.fn(async (teamName: string) => configs.get(teamName) ?? null),
  } as unknown as TeamConfigReader;
  const dataService = {
    getLeadMemberName: vi.fn(async () => 'team-lead'),
  } as unknown as TeamDataService;
  const inboxWriter = {
    sendMessage: vi.fn(async (teamName: string, message: InboxMessage) => {
      sentToInbox.push({ teamName, message });
    }),
  } as unknown as TeamInboxWriter;
  const messaging: TeamCrossTeamMessagingApi = {
    resolveCrossTeamReplyMetadata: vi.fn(() => null),
    registerPendingCrossTeamReplyExpectation: vi.fn(),
    clearPendingCrossTeamReplyExpectation: vi.fn(),
    isTeamAlive: vi.fn(() => false),
    relayInboxFileToLiveRecipient: vi.fn<
      TeamCrossTeamMessagingApi['relayInboxFileToLiveRecipient']
    >(async (_teamName, _memberName, options) => ({
      kind: 'native_lead',
      relayed: 1,
      ...(options?.onlyMessageId ? { recentlyDeliveredMessageId: options.onlyMessageId } : {}),
    })),
    relayLeadInboxMessages: vi.fn(async () => 0),
  };

  return {
    service: new CrossTeamService(configReader, dataService, inboxWriter, messaging),
    inboxWriter,
    messaging,
    sentToInbox,
  };
}

function runtimeRequest(overrides: Partial<CrossTeamSendRequest> = {}): CrossTeamSendRequest {
  return {
    fromTeam: 'source-team',
    fromMember: 'team-lead',
    toTeam: 'target-team',
    toMember: 'team-lead',
    text: 'Ship the same payload',
    summary: 'Runtime delivery',
    taskRefs: [{ taskId: 'task-1', displayId: '#1', teamName: 'source-team' }],
    timestamp: new Date().toISOString(),
    messageId: 'runtime-message-1',
    conversationId: 'runtime-idempotency-1',
    requireRuntimeDelivery: true,
    ...overrides,
  };
}

describe('CrossTeamService runtime delivery dedupe', () => {
  let tempRoot = '';

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cross-team-service-'));
    setClaudeBasePathOverride(tempRoot);
    controllerMocks.appendSentMessage.mockClear();
    controllerMocks.lookupMessage.mockClear();
  });

  afterEach(() => {
    vi.useRealTimers();
    setClaudeBasePathOverride(null);
    if (tempRoot) {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    }
  });

  it('records an explicit inbox-only fact only after an accepted recipient inbox write and never backfills old duplicates', async () => {
    const f = createService(),
      writer = new TeamInboxWriter();
    vi.mocked(f.inboxWriter.sendMessage).mockImplementation((team, request) =>
      writer.sendMessage(team, request)
    );
    const request = runtimeRequest({ requireRuntimeDelivery: false, taskRefs: [] });
    const file = path.join(tempRoot, 'teams/source-team/sent-cross-team.json');
    await expect(f.service.send(request)).resolves.toMatchObject({ deliveredToInbox: true });
    const rows = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>[];
    expect(rows[0]).toMatchObject({ runtimeDeliveryRequired: false, messageId: request.messageId });
    expect(isCrossTeamHistoryWithoutRequiredRuntimeDelivery(rows, 'source-team')).toBe(true);
    const inbox = JSON.parse(
      fs.readFileSync(path.join(tempRoot, 'teams/target-team/inboxes/team-lead.json'), 'utf8')
    );
    expect(inbox).toEqual([expect.objectContaining({ messageId: request.messageId })]);
    expect(f.messaging.relayInboxFileToLiveRecipient).not.toHaveBeenCalled();
    delete rows[0]!.runtimeDeliveryRequired;
    fs.writeFileSync(file, JSON.stringify(rows));
    const legacy = fs.readFileSync(file);
    await expect(f.service.send(request)).resolves.toMatchObject({ deduplicated: true });
    expect(f.inboxWriter.sendMessage).toHaveBeenCalledTimes(1);
    expect(fs.readFileSync(file)).toEqual(legacy);
    expect(isCrossTeamHistoryWithoutRequiredRuntimeDelivery(rows, 'source-team')).toBe(false);
  });

  it('publishes runtime requirement before escalating an inbox-only duplicate and never downgrades it on an ordinary retry', async () => {
    const f = createService(),
      writer = new TeamInboxWriter();
    vi.mocked(f.inboxWriter.sendMessage).mockImplementation((team, request) =>
      writer.sendMessage(team, request)
    );
    const request = runtimeRequest({ requireRuntimeDelivery: false });
    const file = path.join(tempRoot, 'teams/source-team/sent-cross-team.json');
    await f.service.send(request);
    vi.mocked(f.messaging.relayInboxFileToLiveRecipient).mockImplementation(async () => {
      const persisted = JSON.parse(fs.readFileSync(file, 'utf8'));
      expect(persisted[0].runtimeDeliveryRequired).toBe(true);
      expect(isCrossTeamHistoryWithoutRequiredRuntimeDelivery(persisted, 'source-team')).toBe(
        false
      );
      throw new Error('TEST-runtime-handoff-refused');
    });
    await expect(f.service.send({ ...request, requireRuntimeDelivery: true })).rejects.toThrow(
      'TEST-runtime-handoff-refused'
    );
    expect(f.inboxWriter.sendMessage).toHaveBeenCalledTimes(1);
    const required = fs.readFileSync(file);
    await expect(f.service.send(request)).resolves.toMatchObject({ deduplicated: true });
    expect(fs.readFileSync(file)).toEqual(required);
    expect(f.messaging.relayInboxFileToLiveRecipient).toHaveBeenCalledTimes(1);
  });

  it.each(['team-lead', 'Worker'])(
    'keeps optional online relay to %s independent of sender-required runtime acknowledgement',
    async (toMember) => {
      const f = createService(),
        writer = new TeamInboxWriter();
      vi.mocked(f.inboxWriter.sendMessage).mockImplementation((team, request) =>
        writer.sendMessage(team, request)
      );
      vi.mocked(f.messaging.isTeamAlive).mockReturnValue(true);
      const request = runtimeRequest({ requireRuntimeDelivery: false, toMember });
      const file = path.join(tempRoot, 'teams/source-team/sent-cross-team.json');
      let rejectRelay!: (error: Error) => void, entered!: () => void;
      const relay = new Promise<never>((_resolve, reject) => {
        rejectRelay = reject;
      });
      const relaying = new Promise<void>((resolve) => {
        entered = resolve;
      });
      const handoff = () => {
        entered();
        return relay;
      };
      vi.mocked(f.messaging.relayLeadInboxMessages).mockImplementation(handoff);
      vi.mocked(f.messaging.relayInboxFileToLiveRecipient).mockImplementation(handoff);
      let returned = false;
      const pending = f.service.send(request).then((result) => {
        returned = true;
        return result;
      });
      try {
        await Promise.race([
          relaying,
          pending.then(() => {
            throw new Error('Optional online relay was not dispatched');
          }),
        ]);
        await Promise.resolve();
        expect(returned).toBe(true);
        await expect(pending).resolves.toMatchObject({ deliveredToInbox: true, toMember });
        if (toMember === 'team-lead') {
          expect(f.messaging.relayLeadInboxMessages).toHaveBeenCalledWith('target-team');
          expect(f.messaging.relayInboxFileToLiveRecipient).not.toHaveBeenCalled();
        } else {
          expect(f.messaging.relayInboxFileToLiveRecipient).toHaveBeenCalledWith(
            'target-team',
            toMember,
            { onlyMessageId: request.messageId }
          );
          expect(f.messaging.relayLeadInboxMessages).not.toHaveBeenCalled();
        }
        expect(f.messaging.registerPendingCrossTeamReplyExpectation).toHaveBeenCalledWith(
          'source-team',
          'target-team',
          request.conversationId
        );
        expect(f.messaging.clearPendingCrossTeamReplyExpectation).toHaveBeenCalledTimes(1);
        expect(f.messaging.clearPendingCrossTeamReplyExpectation).toHaveBeenCalledWith(
          'source-team',
          'target-team',
          request.conversationId
        );
        const before = fs.readFileSync(file),
          rows = JSON.parse(before.toString('utf8'));
        expect(rows[0]).toMatchObject({ runtimeDeliveryRequired: false });
        expect(rows[0]).not.toHaveProperty('runtimeDeliveryAcceptedAt');
        expect(isCrossTeamHistoryWithoutRequiredRuntimeDelivery(rows, 'source-team')).toBe(true);
        const inbox = JSON.parse(
          fs.readFileSync(
            path.join(tempRoot, 'teams/target-team/inboxes', `${toMember}.json`),
            'utf8'
          )
        );
        expect(inbox).toEqual([expect.objectContaining({ messageId: request.messageId })]);
        rejectRelay(new Error('TEST-optional-relay-failed'));
        await expect(relay).rejects.toThrow('TEST-optional-relay-failed');
        expect(vi.mocked(console.warn).mock.calls).toEqual([
          [
            '[CrossTeamService]',
            `Cross-team relay to target-team.${toMember}: TEST-optional-relay-failed`,
          ],
        ]);
        vi.mocked(console.warn).mockClear();
        expect(fs.readFileSync(file)).toEqual(before);
        expect(f.messaging.clearPendingCrossTeamReplyExpectation).toHaveBeenCalledTimes(1);
      } finally {
        rejectRelay(new Error('TEST-optional-relay-cleanup'));
        await pending.catch(() => undefined);
        await relay.catch(() => undefined);
      }
    }
  );

  it('re-establishes strict runtime requirement after a visible rename with failed directory sync, including after recovery', async () => {
    const first = createService(),
      writer = new TeamInboxWriter();
    vi.mocked(first.inboxWriter.sendMessage).mockImplementation((team, request) =>
      writer.sendMessage(team, request)
    );
    const request = runtimeRequest({ requireRuntimeDelivery: false });
    const requiredRequest = { ...request, requireRuntimeDelivery: true };
    const file = path.join(tempRoot, 'teams/source-team/sent-cross-team.json');
    await first.service.send(request);
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))[0].runtimeDeliveryRequired).toBe(false);
    const originalOpen = fs.promises.open.bind(fs.promises);
    let failDirectorySync = true,
      attempts = 0;
    let release!: () => void, entered!: () => void;
    const syncGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const syncing = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const open = vi.spyOn(fs.promises, 'open').mockImplementation(async (target, flags, mode) => {
      if (String(target) === path.dirname(file) && flags === 'r') {
        attempts += 1;
        if (failDirectorySync)
          throw Object.assign(new Error('TEST-directory-sync-failed'), { code: 'EIO' });
        entered();
        await syncGate;
      }
      return originalOpen(target, flags, mode);
    });
    let pending: ReturnType<CrossTeamService['send']> | undefined;
    try {
      await expect(first.service.send(requiredRequest)).rejects.toThrow(
        'TEST-directory-sync-failed'
      );
      const visible = JSON.parse(fs.readFileSync(file, 'utf8'));
      expect(visible[0]).toMatchObject({ runtimeDeliveryRequired: true });
      expect(visible[0]).not.toHaveProperty('runtimeDeliveryAcceptedAt');
      expect(first.messaging.relayInboxFileToLiveRecipient).not.toHaveBeenCalled();
      expect(first.inboxWriter.sendMessage).toHaveBeenCalledTimes(1);

      // A fresh service owns a fresh PortableOutbox; only the persisted row survives.
      const recovered = createService();
      await expect(recovered.service.send(requiredRequest)).rejects.toThrow(
        'TEST-directory-sync-failed'
      );
      expect(attempts).toBe(2);
      expect(recovered.messaging.relayInboxFileToLiveRecipient).not.toHaveBeenCalled();
      expect(recovered.inboxWriter.sendMessage).not.toHaveBeenCalled();

      failDirectorySync = false;
      pending = recovered.service.send(requiredRequest);
      await Promise.race([
        syncing,
        pending.then(() => {
          throw new Error('Runtime retry bypassed strict directory synchronization');
        }),
      ]);
      expect(recovered.messaging.relayInboxFileToLiveRecipient).not.toHaveBeenCalled();
      release();
      await expect(pending).resolves.toMatchObject({ deliveredToInbox: true, deduplicated: true });
      expect(attempts).toBe(3);
      expect(recovered.messaging.relayInboxFileToLiveRecipient).toHaveBeenCalledTimes(1);
      expect(recovered.inboxWriter.sendMessage).not.toHaveBeenCalled();
      const accepted = JSON.parse(fs.readFileSync(file, 'utf8'));
      expect(accepted[0]).toMatchObject({
        runtimeDeliveryRequired: true,
        runtimeDeliveryAcceptedAt: expect.any(String),
      });
      expect(isCrossTeamHistoryWithoutRequiredRuntimeDelivery(accepted, 'source-team')).toBe(false);
    } finally {
      release();
      await pending?.catch(() => undefined);
      open.mockRestore();
    }
  });

  it('does not publish history after a failed recipient inbox write', async () => {
    const f = createService(),
      file = path.join(tempRoot, 'teams/source-team/sent-cross-team.json');
    vi.mocked(f.inboxWriter.sendMessage).mockRejectedValueOnce(
      new Error('TEST-inbox-write-failed')
    );
    await expect(f.service.send(runtimeRequest({ requireRuntimeDelivery: false }))).rejects.toThrow(
      'TEST-inbox-write-failed'
    );
    expect(fs.existsSync(file)).toBe(false);
  });

  it('keeps an unconfirmed inbox result ineligible for history import', async () => {
    const f = createService(),
      file = path.join(tempRoot, 'teams/source-team/sent-cross-team.json');
    await f.service.send(runtimeRequest({ requireRuntimeDelivery: false }));
    expect(
      isCrossTeamHistoryWithoutRequiredRuntimeDelivery(
        JSON.parse(fs.readFileSync(file, 'utf8')),
        'source-team'
      )
    ).toBe(false);
  });

  it('keeps required runtime delivery ineligible for history import after its acknowledgement', async () => {
    const f = createService(),
      file = path.join(tempRoot, 'teams/source-team/sent-cross-team.json');
    vi.mocked(f.messaging.relayInboxFileToLiveRecipient).mockImplementation(
      async (_team, _member, options) => {
        const persisted = JSON.parse(fs.readFileSync(file, 'utf8'));
        expect(persisted.at(-1)).toMatchObject({
          messageId: 'required-row',
          runtimeDeliveryRequired: true,
        });
        return {
          kind: 'native_lead',
          relayed: 1,
          ...(options?.onlyMessageId ? { recentlyDeliveredMessageId: options.onlyMessageId } : {}),
        };
      }
    );
    await f.service.send(
      runtimeRequest({
        messageId: 'required-row',
        conversationId: 'required-conversation',
        text: 'Required runtime',
      })
    );
    const rows = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(rows.at(-1)).toMatchObject({
      runtimeDeliveryRequired: true,
      runtimeDeliveryAcceptedAt: expect.any(String),
    });
    expect(isCrossTeamHistoryWithoutRequiredRuntimeDelivery([rows.at(-1)], 'source-team')).toBe(
      false
    );
  });

  it('keeps runtime retries idempotent when the trimmed caller message id matches', async () => {
    const { service, inboxWriter, messaging, sentToInbox } = createService();
    const request = runtimeRequest();
    const retry = runtimeRequest({
      messageId: '\truntime-message-1\n',
      conversationId: 'runtime-idempotency-2',
      text: 'Retry payload changed after the caller message id was already recorded',
      summary: 'Retry summary changed',
      taskRefs: [{ taskId: 'task-2', displayId: '#2', teamName: 'source-team' }],
    });

    await expect(service.send(request)).resolves.toMatchObject({
      messageId: 'runtime-message-1',
      deliveredToInbox: true,
    });
    await expect(service.send(retry)).resolves.toMatchObject({
      messageId: 'runtime-message-1',
      deliveredToInbox: true,
      deduplicated: true,
    });

    expect(inboxWriter.sendMessage).toHaveBeenCalledTimes(1);
    expect(sentToInbox.map((entry) => entry.message.messageId)).toEqual(['runtime-message-1']);
    expect(messaging.relayInboxFileToLiveRecipient).toHaveBeenCalledTimes(1);
    expect(messaging.relayInboxFileToLiveRecipient).toHaveBeenNthCalledWith(
      1,
      'target-team',
      'team-lead',
      { onlyMessageId: 'runtime-message-1' }
    );
  });

  it('dedupes runtime retries without caller message ids by conversation identity', async () => {
    const { service, sentToInbox } = createService();
    const request = runtimeRequest({
      messageId: undefined,
      conversationId: 'runtime-idempotency-1',
    });
    const retry = runtimeRequest({
      messageId: undefined,
      conversationId: '\truntime-idempotency-1\n',
      text: 'Retry payload changed after the conversation was already recorded',
      summary: 'Retry summary changed',
      taskRefs: [{ taskId: 'task-2', displayId: '#2', teamName: 'source-team' }],
    });

    const first = await service.send(request);
    await expect(service.send(retry)).resolves.toMatchObject({
      messageId: first.messageId,
      deliveredToInbox: true,
      deduplicated: true,
    });

    expect(first.messageId).not.toBe('');
    expect(sentToInbox.map((entry) => entry.message.messageId)).toEqual([first.messageId]);
  });

  it('does not accept unrelated native-lead relay work as runtime proof', async () => {
    const { service, messaging } = createService();
    vi.mocked(messaging.relayInboxFileToLiveRecipient).mockResolvedValue({
      kind: 'native_lead',
      relayed: 1,
      recentlyDeliveredMessageId: 'unrelated-message',
      diagnostics: ['unrelated native lead relay completed for another message'],
    });

    await expect(service.send(runtimeRequest())).rejects.toThrow(
      'unrelated native lead relay completed for another message'
    );
    expect(messaging.relayInboxFileToLiveRecipient).toHaveBeenCalledWith(
      'target-team',
      'team-lead',
      { onlyMessageId: 'runtime-message-1' }
    );
    expect(controllerMocks.appendSentMessage).not.toHaveBeenCalled();
  });

  it('accepts only exact durable native member inbox proof', async () => {
    const { service, messaging } = createService();
    vi.mocked(messaging.relayInboxFileToLiveRecipient).mockResolvedValue({
      kind: 'native_member_noop',
      relayed: 0,
      durablyStoredMessageId: 'runtime-message-1',
    });

    await expect(service.send(runtimeRequest({ toMember: 'worker' }))).resolves.toMatchObject({
      messageId: 'runtime-message-1',
      deliveredToInbox: true,
      toMember: 'Worker',
    });

    const genericNoop = createService();
    vi.mocked(genericNoop.messaging.relayInboxFileToLiveRecipient).mockResolvedValue({
      kind: 'native_member_noop',
      relayed: 0,
    });
    await expect(
      genericNoop.service.send(
        runtimeRequest({
          messageId: 'runtime-message-2',
          conversationId: 'runtime-key-2',
          toMember: 'Worker',
        })
      )
    ).rejects.toThrow('relay kind native_member_noop relayed 0');

    const mismatched = createService();
    vi.mocked(mismatched.messaging.relayInboxFileToLiveRecipient).mockResolvedValue({
      kind: 'native_member_noop',
      relayed: 0,
      durablyStoredMessageId: 'another-message',
    });
    await expect(
      mismatched.service.send(
        runtimeRequest({
          messageId: 'runtime-message-3',
          conversationId: 'runtime-key-3',
          toMember: 'Worker',
        })
      )
    ).rejects.toThrow('relay kind native_member_noop relayed 0');
  });

  it('uses a durable exact acceptance receipt after restart beyond ordinary body dedupe', async () => {
    vi.useFakeTimers({ now: new Date('2026-07-09T00:00:00.000Z') });
    const firstRuntime = createService();
    await expect(firstRuntime.service.send(runtimeRequest())).resolves.toMatchObject({
      messageId: 'runtime-message-1',
      deliveredToInbox: true,
    });
    expect(firstRuntime.messaging.relayInboxFileToLiveRecipient).toHaveBeenCalledOnce();
    const outboxPath = path.join(tempRoot, 'teams', 'source-team', 'sent-cross-team.json');
    expect(JSON.parse(fs.readFileSync(outboxPath, 'utf8'))).toEqual([
      expect.objectContaining({
        messageId: 'runtime-message-1',
        runtimeDeliveryAcceptedAt: '2026-07-09T00:00:00.000Z',
      }),
    ]);

    vi.advanceTimersByTime(6 * 60 * 1000);
    const restartedRuntime = createService();
    vi.mocked(restartedRuntime.messaging.relayInboxFileToLiveRecipient).mockResolvedValue({
      kind: 'native_lead',
      relayed: 0,
      diagnostics: ['accepted inbox row was already read and cleared'],
    });
    await expect(
      restartedRuntime.service.send(
        runtimeRequest({
          messageId: 'runtime-message-after-restart',
          conversationId: 'runtime-idempotency-1',
          timestamp: '2026-07-09T00:06:00.000Z',
        })
      )
    ).resolves.toMatchObject({
      messageId: 'runtime-message-1',
      deliveredToInbox: true,
      deduplicated: true,
    });

    expect(restartedRuntime.inboxWriter.sendMessage).not.toHaveBeenCalled();
    expect(restartedRuntime.messaging.relayInboxFileToLiveRecipient).not.toHaveBeenCalled();
  });

  it('does not trust a corrupt durable acceptance receipt after restart', async () => {
    const firstRuntime = createService();
    await firstRuntime.service.send(runtimeRequest());

    const outboxPath = path.join(tempRoot, 'teams', 'source-team', 'sent-cross-team.json');
    const rows = JSON.parse(fs.readFileSync(outboxPath, 'utf8')) as Record<string, unknown>[];
    rows[0] = { ...rows[0], runtimeDeliveryAcceptedAt: 'not-an-iso-date' };
    fs.writeFileSync(outboxPath, JSON.stringify(rows, null, 2));

    const restartedRuntime = createService();
    vi.mocked(restartedRuntime.messaging.relayInboxFileToLiveRecipient).mockResolvedValue({
      kind: 'native_lead',
      relayed: 0,
      diagnostics: ['already-read row has no durable acceptance proof'],
    });
    await expect(restartedRuntime.service.send(runtimeRequest())).rejects.toThrow(
      'already-read row has no durable acceptance proof'
    );
    expect(restartedRuntime.messaging.relayInboxFileToLiveRecipient).toHaveBeenCalledOnce();
  });

  it('keeps body-based dedupe for normal callers without stable ids', async () => {
    vi.useFakeTimers({ now: new Date('2026-07-09T00:00:00.000Z') });
    const { service, inboxWriter, messaging, sentToInbox } = createService();
    const request: CrossTeamSendRequest = {
      fromTeam: 'source-team',
      fromMember: 'team-lead',
      toTeam: 'target-team',
      toMember: 'team-lead',
      text: 'Ship the same payload',
      summary: 'Runtime delivery',
      taskRefs: [{ taskId: 'task-1', displayId: '#1', teamName: 'source-team' }],
      timestamp: '2026-07-09T00:00:00.000Z',
    };

    const first = await service.send(request);
    await expect(service.send(request)).resolves.toMatchObject({
      deliveredToInbox: true,
      deduplicated: true,
      messageId: first.messageId,
    });

    expect(inboxWriter.sendMessage).toHaveBeenCalledTimes(1);
    expect(sentToInbox).toHaveLength(1);
    expect(messaging.relayInboxFileToLiveRecipient).not.toHaveBeenCalled();
  });

  it('does not runtime-dedupe normal follow-ups in the same conversation', async () => {
    vi.useFakeTimers({ now: new Date('2026-07-09T00:00:00.000Z') });
    const { service, inboxWriter, messaging, sentToInbox } = createService();
    const request: CrossTeamSendRequest = {
      fromTeam: 'source-team',
      fromMember: 'team-lead',
      toTeam: 'target-team',
      toMember: 'team-lead',
      text: 'First follow-up',
      summary: 'Conversation follow-up',
      conversationId: 'shared-conversation',
      timestamp: '2026-07-09T00:00:00.000Z',
    };

    const first = await service.send(request);
    vi.advanceTimersByTime(3_001);
    const second = await service.send({
      ...request,
      text: 'Second follow-up',
      timestamp: '2026-07-09T00:00:01.000Z',
    });

    expect(first).toMatchObject({ deliveredToInbox: true });
    expect(second).toMatchObject({ deliveredToInbox: true });
    expect(first.deduplicated).toBeUndefined();
    expect(second.deduplicated).toBeUndefined();
    expect(inboxWriter.sendMessage).toHaveBeenCalledTimes(2);
    expect(sentToInbox.map((entry) => entry.message.text)).toEqual([
      expect.stringContaining('First follow-up'),
      expect.stringContaining('Second follow-up'),
    ]);
    expect(messaging.relayInboxFileToLiveRecipient).not.toHaveBeenCalled();
  });

  it('delivers distinct runtime messages that carry distinct conversation identities', async () => {
    vi.useFakeTimers({ now: new Date('2026-07-09T00:00:00.000Z') });
    const { service, inboxWriter, messaging, sentToInbox } = createService();

    await expect(
      service.send(
        runtimeRequest({
          messageId: 'runtime-message-1',
          conversationId: 'runtime-idempotency-1',
        })
      )
    ).resolves.toMatchObject({
      messageId: 'runtime-message-1',
      deliveredToInbox: true,
    });
    vi.advanceTimersByTime(3_001);
    // A genuinely distinct logical delivery carries its own idempotencyKey, hence
    // its own conversationId. It must be delivered, not deduped.
    await expect(
      service.send(
        runtimeRequest({
          messageId: 'runtime-message-2',
          conversationId: 'runtime-idempotency-2',
        })
      )
    ).resolves.toMatchObject({
      messageId: 'runtime-message-2',
      deliveredToInbox: true,
    });

    expect(inboxWriter.sendMessage).toHaveBeenCalledTimes(2);
    expect(sentToInbox.map((entry) => entry.message.messageId)).toEqual([
      'runtime-message-1',
      'runtime-message-2',
    ]);
    expect(messaging.relayInboxFileToLiveRecipient).toHaveBeenCalledTimes(2);
    expect(messaging.relayInboxFileToLiveRecipient).toHaveBeenNthCalledWith(
      2,
      'target-team',
      'team-lead',
      { onlyMessageId: 'runtime-message-2' }
    );
  });

  it('dedupes a cross-run runtime retry that reuses the conversation identity with a new run-scoped message id', async () => {
    vi.useFakeTimers({ now: new Date('2026-07-09T00:00:00.000Z') });
    const { service, inboxWriter, messaging, sentToInbox } = createService();

    // Run R1: destinationMessageId is hash(idempotencyKey, runId, team) - run-scoped.
    await expect(
      service.send(
        runtimeRequest({
          messageId: 'runtime-delivery-run1-abc',
          conversationId: 'runtime-idempotency-1',
        })
      )
    ).resolves.toMatchObject({
      messageId: 'runtime-delivery-run1-abc',
      deliveredToInbox: true,
    });

    // Run R2 relaunch re-delivers the SAME logical message: same idempotencyKey
    // (=conversationId) but a DIFFERENT run-scoped destinationMessageId. The
    // journal does not carry cross-team entries across runs, so the outbox
    // conversationId proof must dedupe it - otherwise the target inbox receives
    // the message twice.
    vi.advanceTimersByTime(3_001);
    await expect(
      service.send(
        runtimeRequest({
          messageId: 'runtime-delivery-run2-def',
          conversationId: 'runtime-idempotency-1',
          text: 'Same logical delivery, relaunched under a new run',
        })
      )
    ).resolves.toMatchObject({
      messageId: 'runtime-delivery-run1-abc',
      deliveredToInbox: true,
      deduplicated: true,
    });

    expect(inboxWriter.sendMessage).toHaveBeenCalledTimes(1);
    expect(sentToInbox.map((entry) => entry.message.messageId)).toEqual([
      'runtime-delivery-run1-abc',
    ]);
    expect(messaging.relayInboxFileToLiveRecipient).toHaveBeenCalledTimes(1);
    expect(messaging.relayInboxFileToLiveRecipient).toHaveBeenNthCalledWith(
      1,
      'target-team',
      'team-lead',
      { onlyMessageId: 'runtime-delivery-run1-abc' }
    );
  });
});
