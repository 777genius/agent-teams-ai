import { describe, expect, it, vi } from 'vitest';

import { isOpenCodeReplyOptionalDeliveryContract } from '../../opencode/delivery/OpenCodeDeliveryReplyContract';
import {
  INBOX_RELAY_IN_FLIGHT_LEASE_MS,
  INBOX_RELAY_IN_FLIGHT_TIMEOUT_MS,
} from '../TeamProvisioningInboxRelayCandidates';
import { OPENCODE_BOARD_COMPLETE_MESSAGE_ID_PREFIX } from '../TeamProvisioningOpenCodeInboxCoalescePolicy';
import {
  commitOpenCodeInboxRelayReadAfterDelivery,
  handleOpenCodeInboxAttachmentFailure,
  type OpenCodeMemberInboxRelayResult,
  type RelayOpenCodeMemberInboxMessagesPorts,
  relayOpenCodeMemberInboxMessagesWithPorts,
  resolveOpenCodeMemberInboxDeliveryDecision,
  scheduleOpenCodeMemberInboxDeliveryWakeWithPorts,
  selectOpenCodeMemberInboxRelayUnreadMessages,
} from '../TeamProvisioningOpenCodeMemberInboxRelay';
import { projectOpenCodeInboxDeliveryFailure } from '../TeamProvisioningOpenCodeMemberInboxRelayResults';

import type { OpenCodePromptDeliveryLedgerRecord } from '../../opencode/delivery/OpenCodePromptDeliveryLedger';
import type { OpenCodePromptDeliveryLedgerStore } from '../../opencode/delivery/OpenCodePromptDeliveryLedger';
import type { RelayInboxMessage } from '../TeamProvisioningInboxRelayPolicy';
import type { InboxMessage, TeamTask } from '@shared/types';

function message(overrides: Partial<RelayInboxMessage> = {}): RelayInboxMessage {
  return {
    from: 'user',
    to: 'worker',
    text: 'please check this',
    timestamp: '2026-01-01T00:00:00.000Z',
    read: false,
    messageId: 'message-1',
    ...overrides,
  };
}

/** A finished board: one completed task whose last board event is the epoch. */
function settledBoardTask(overrides: Partial<TeamTask> = {}): TeamTask {
  return {
    id: 'task-1',
    subject: 'write the section',
    status: 'completed',
    createdAt: '2026-01-01T09:00:00.000Z',
    // A comment after the completion bumped this; a comment is not a board event.
    updatedAt: '2026-01-01T10:00:20.000Z',
    historyEvents: [
      {
        id: 'event-1',
        type: 'status_changed',
        timestamp: '2026-01-01T10:00:00.000Z',
        from: 'in_progress',
        to: 'completed',
      },
    ],
    ...overrides,
  } as TeamTask;
}

/** The team's closing message to the user, written after the board completed. */
function settledFinalUserMessage(): InboxMessage {
  return {
    from: 'team-lead',
    to: 'user',
    text: 'Everything on the board is done.',
    timestamp: '2026-01-01T10:00:05.000Z',
    read: false,
    messageId: 'final-1',
  };
}

function ledgerRecord(
  overrides: Partial<OpenCodePromptDeliveryLedgerRecord> = {}
): OpenCodePromptDeliveryLedgerRecord {
  return {
    id: 'record-1',
    teamName: 'team',
    memberName: 'worker',
    laneId: 'lane-worker',
    runId: null,
    inboxMessageId: 'message-1',
    inboxTimestamp: '2026-01-01T00:00:00.000Z',
    source: 'watcher',
    replyRecipient: 'user',
    actionMode: null,
    messageKind: null,
    workSyncIntent: null,
    taskRefs: [],
    payloadHash: 'sha256:payload',
    status: 'pending',
    attempts: 0,
    diagnostics: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  } as OpenCodePromptDeliveryLedgerRecord;
}

function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
} {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

function createRelayPorts(
  overrides: Partial<RelayOpenCodeMemberInboxMessagesPorts> = {}
): RelayOpenCodeMemberInboxMessagesPorts {
  return {
    inFlight: new Map(),
    readInboxMessages: vi.fn().mockResolvedValue([]),
    scheduleOpenCodeMemberInboxDeliveryWake: vi.fn(),
    isOpenCodeRuntimeRecipient: vi.fn().mockResolvedValue(true),
    resolveOpenCodeMemberDeliveryIdentity: vi.fn().mockResolvedValue({
      ok: true,
      canonicalMemberName: 'worker',
      laneId: 'lane-worker',
      laneIdentity: { laneId: 'lane-worker', laneKind: 'secondary' },
    }),
    createOpenCodePromptDeliveryLedger: vi.fn(() => ({
      getByInboxMessage: vi.fn().mockResolvedValue(null),
    })) as unknown as RelayOpenCodeMemberInboxMessagesPorts['createOpenCodePromptDeliveryLedger'],
    requeueOpenCodeRuntimeManifestWatermarkDeliveryIfNeeded: vi
      .fn()
      .mockImplementation(({ ledgerRecord }) => Promise.resolve(ledgerRecord)),
    requeueOpenCodeNoAssistantTerminalDeliveryIfNeeded: vi
      .fn()
      .mockImplementation(({ ledgerRecord }) => Promise.resolve(ledgerRecord)),
    applyDestinationProof: vi.fn().mockRejectedValue(new Error('unused')),
    isOpenCodeDeliveryResponseReadCommitAllowed: vi.fn().mockResolvedValue(false),
    markInboxMessagesRead: vi.fn().mockResolvedValue(undefined),
    logOpenCodePromptDeliveryEvent: vi.fn(),
    readTaskRefInferenceTasks: vi.fn().mockResolvedValue([]),
    resolveOpenCodeInboxAttachmentPayloads: vi.fn().mockResolvedValue({
      ok: true,
      attachments: [],
    }),
    resolveCurrentOpenCodeRuntimeRunId: vi.fn().mockResolvedValue('run-1'),
    markOpenCodePromptLedgerFailedTerminal: vi.fn(),
    deliverOpenCodeMemberMessage: vi.fn().mockResolvedValue({ delivered: true }),
    suppressRuntimeInactiveWarning: vi.fn().mockReturnValue(false),
    logWarning: vi.fn(),
    logDiagnostic: vi.fn(),
    nowIso: () => '2026-01-01T00:00:00.000Z',
    getErrorMessage: (error) => (error instanceof Error ? error.message : String(error)),
    ...overrides,
  };
}

describe('TeamProvisioningOpenCodeMemberInboxRelay', () => {
  it('skips unledgered old group runs without blocking the fresh group', async () => {
    const ports = createRelayPorts({
      readInboxMessages: vi.fn().mockResolvedValue([
        message({ messageId: 'old', groupChatId: 'group', groupRunKey: 'old-run' }),
        message({
          messageId: 'fresh-group',
          groupChatId: 'group',
          groupRunKey: 'run-1',
          timestamp: '2026-01-01T00:01:00.000Z',
        }),
        message({ messageId: 'fresh-dm', timestamp: '2026-01-01T00:02:00.000Z' }),
      ]),
    });
    await relayOpenCodeMemberInboxMessagesWithPorts(
      { teamName: 'team', memberName: 'worker', relayKey: 'stale-group-run' },
      ports
    );
    expect(ports.deliverOpenCodeMemberMessage).toHaveBeenCalledTimes(1);
    expect(ports.deliverOpenCodeMemberMessage).toHaveBeenCalledWith(
      'team',
      expect.objectContaining({ messageId: 'fresh-group' })
    );
    expect(ports.deliverOpenCodeMemberMessage).not.toHaveBeenCalledWith(
      'team',
      expect.objectContaining({ messageId: 'old' })
    );
    expect(ports.resolveCurrentOpenCodeRuntimeRunId).toHaveBeenCalledTimes(1);
    expect(ports.logWarning).not.toHaveBeenCalled();
  });

  it.each([null, 'run-1'])(
    'skips stale group envelopes before owed read recovery with ledger run %s',
    async (runId) => {
      const old = ledgerRecord({
        inboxMessageId: 'old',
        groupChatId: 'group',
        runId,
        status: 'responded',
        responseState: 'responded_visible_message',
        inboxReadCommittedAt: null,
      });
      const markInboxReadCommitted = vi.fn().mockResolvedValue(old);
      const ensurePending = vi.fn();
      const ports = createRelayPorts({
        readInboxMessages: vi.fn().mockResolvedValue([
          message({ messageId: 'old', groupChatId: 'group', groupRunKey: 'old-run' }),
          message({
            messageId: 'fresh-group',
            groupChatId: 'group',
            groupRunKey: 'run-1',
            timestamp: '2026-01-01T00:01:00.000Z',
          }),
        ]),
        createOpenCodePromptDeliveryLedger: vi.fn(() => ({
          getByInboxMessage: vi.fn(async ({ inboxMessageId }) =>
            inboxMessageId === 'old' ? old : null
          ),
          applyDestinationProof: vi.fn(),
          markInboxReadCommitted,
          ensurePending,
        })) as unknown as RelayOpenCodeMemberInboxMessagesPorts['createOpenCodePromptDeliveryLedger'],
        applyDestinationProof: vi.fn().mockResolvedValue({ ledgerRecord: old, visibleReply: null }),
        isOpenCodeDeliveryResponseReadCommitAllowed: vi.fn().mockResolvedValue(true),
      });
      await relayOpenCodeMemberInboxMessagesWithPorts(
        { teamName: 'team', memberName: 'worker', relayKey: 'stale-group-owed-read' },
        ports
      );
      expect(ports.applyDestinationProof).not.toHaveBeenCalled();
      expect(markInboxReadCommitted).not.toHaveBeenCalled();
      expect(ensurePending).not.toHaveBeenCalled();
      expect(ports.deliverOpenCodeMemberMessage).toHaveBeenCalledTimes(1);
      expect(ports.deliverOpenCodeMemberMessage).toHaveBeenCalledWith(
        'team',
        expect.objectContaining({ messageId: 'fresh-group' })
      );
    }
  );

  it.each(['missing', 'error'])(
    'skips group delivery with %s run truth while still serving DM',
    async (reason) => {
      const ports = createRelayPorts({
        readInboxMessages: vi
          .fn()
          .mockResolvedValue([
            message({ messageId: 'group', groupChatId: 'group', groupRunKey: 'run-1' }),
            message({ messageId: 'dm', timestamp: '2026-01-01T00:01:00.000Z' }),
          ]),
        resolveCurrentOpenCodeRuntimeRunId:
          reason === 'error'
            ? vi.fn().mockRejectedValue(new Error('unavailable'))
            : vi.fn().mockResolvedValue(null),
      });
      await relayOpenCodeMemberInboxMessagesWithPorts(
        { teamName: 'team', memberName: 'worker', relayKey: 'unknown-group-run-' + reason },
        ports
      );
      expect(ports.deliverOpenCodeMemberMessage).toHaveBeenCalledTimes(1);
      expect(ports.deliverOpenCodeMemberMessage).toHaveBeenCalledWith(
        'team',
        expect.objectContaining({ messageId: 'dm' })
      );
      expect(ports.logWarning).not.toHaveBeenCalled();
    }
  );

  it('does not create an unscoped followup when a queued scoped wake is revoked during the existing-relay inbox read', async () => {
    const existing = deferred<OpenCodeMemberInboxRelayResult>();
    const reading = deferred<void>();
    const release = deferred<readonly InboxMessage[]>();
    let current = true;
    const scheduleWake = vi.fn();
    const ports = createRelayPorts({
      readInboxMessages: async () => {
        reading.resolve();
        return await release.promise;
      },
      scheduleOpenCodeMemberInboxDeliveryWake: scheduleWake,
    });
    ports.inFlight.set('team/worker', existing.promise);
    const work = relayOpenCodeMemberInboxMessagesWithPorts(
      {
        teamName: 'team',
        memberName: 'worker',
        relayKey: 'team/worker',
        options: { onlyMessageId: 'queued', source: 'watchdog', isCurrent: () => current },
      },
      ports
    );
    await reading.promise;
    current = false;
    release.resolve([message({ messageId: 'queued' })]);
    await work;
    expect(scheduleWake).not.toHaveBeenCalled();
    existing.resolve({ attempted: 0, delivered: 0, relayed: 0, failed: 0 });
    await existing.promise;
  });

  it('preserves the scoped owner when forwarding a queued existing-relay wake into the watchdog', async () => {
    const existing = deferred<OpenCodeMemberInboxRelayResult>();
    let current = true;
    const isCurrent = (): boolean => current;
    const scheduled = vi.fn();
    const ports = createRelayPorts({
      readInboxMessages: async () => [message({ messageId: 'queued' })],
      scheduleOpenCodeMemberInboxDeliveryWake: (input) => {
        scheduleOpenCodeMemberInboxDeliveryWakeWithPorts(input, {
          watchdogScheduler: { isEnabled: () => true },
          scheduleWake: scheduled,
        });
      },
    });
    ports.inFlight.set('team/worker', existing.promise);
    await relayOpenCodeMemberInboxMessagesWithPorts(
      {
        teamName: 'team',
        memberName: 'worker',
        relayKey: 'team/worker',
        options: { onlyMessageId: 'queued', source: 'watchdog', isCurrent },
      },
      ports
    );
    expect(scheduled).toHaveBeenCalledWith(expect.objectContaining({ isCurrent }));
    current = false;
    expect(isCurrent()).toBe(false);
    existing.resolve({ attempted: 0, delivered: 0, relayed: 0, failed: 0 });
    await existing.promise;
  });

  it('revokes a scoped watchdog wake while inbox reading is in flight', async () => {
    const reading = deferred<void>();
    const release = deferred<readonly InboxMessage[]>();
    let current = true;
    const deliver = vi.fn(async () => ({ delivered: true }));
    const ports = createRelayPorts({
      readInboxMessages: async () => {
        reading.resolve();
        return await release.promise;
      },
      deliverOpenCodeMemberMessage: deliver,
    });
    const work = relayOpenCodeMemberInboxMessagesWithPorts(
      {
        teamName: 'team',
        memberName: 'worker',
        relayKey: 'scoped-bootstrap',
        options: { onlyMessageId: 'queued', source: 'watchdog', isCurrent: () => current },
      },
      ports
    );
    await reading.promise;
    current = false;
    release.resolve([message({ messageId: 'queued' })]);
    await work;
    expect(deliver).not.toHaveBeenCalled();
  });

  it('returns the original terminal error when reading an already failed delivery', async () => {
    const terminal = ledgerRecord({
      status: 'failed_terminal',
      inboxMessageId: 'failed-message',
      responseState: 'session_error',
      lastReason: 'API Error: 503 provider unavailable',
    });
    const ports = createRelayPorts({
      readInboxMessages: vi.fn().mockResolvedValue([message({ messageId: 'failed-message' })]),
      createOpenCodePromptDeliveryLedger: vi.fn(() => ({
        getByInboxMessage: vi.fn().mockResolvedValue(terminal),
      })) as unknown as RelayOpenCodeMemberInboxMessagesPorts['createOpenCodePromptDeliveryLedger'],
    });
    const result = await relayOpenCodeMemberInboxMessagesWithPorts(
      {
        teamName: 'team',
        memberName: 'worker',
        relayKey: 'terminal-read',
        options: { onlyMessageId: 'failed-message', source: 'manual' },
      },
      ports
    );
    expect(result.lastDelivery).toMatchObject({
      delivered: false,
      responsePending: false,
      responseState: 'session_error',
      ledgerStatus: 'failed_terminal',
      reason: 'API Error: 503 provider unavailable',
    });
    expect(ports.deliverOpenCodeMemberMessage).not.toHaveBeenCalled();
  });

  it('keeps a group terminal handoff fenced while still delivering fresh DM', async () => {
    const terminal = ledgerRecord({
      status: 'failed_terminal',
      groupChatId: 'g',
      inboxMessageId: 'group-physical',
    });
    const ports = createRelayPorts({
      readInboxMessages: vi
        .fn()
        .mockResolvedValue([
          message({ groupChatId: 'g', messageId: 'group-physical' }),
          message({ messageId: 'fresh-dm' }),
        ]),
      createOpenCodePromptDeliveryLedger: vi.fn(() => ({
        getByInboxMessage: vi.fn(async ({ inboxMessageId }) =>
          inboxMessageId === 'group-physical' ? terminal : null
        ),
      })) as unknown as RelayOpenCodeMemberInboxMessagesPorts['createOpenCodePromptDeliveryLedger'],
    });
    await relayOpenCodeMemberInboxMessagesWithPorts(
      { teamName: 'team', memberName: 'worker', relayKey: 'group-terminal-test' },
      ports
    );
    expect(ports.requeueOpenCodeRuntimeManifestWatermarkDeliveryIfNeeded).not.toHaveBeenCalled();
    expect(ports.requeueOpenCodeNoAssistantTerminalDeliveryIfNeeded).not.toHaveBeenCalled();
    expect(ports.deliverOpenCodeMemberMessage).toHaveBeenCalledTimes(1);
    expect(ports.deliverOpenCodeMemberMessage).toHaveBeenCalledWith(
      'team',
      expect.objectContaining({ messageId: 'fresh-dm' })
    );
  });

  it('skips old accepted and recoverable terminal rows without starving a fresh message', async () => {
    const old = ledgerRecord({ runId: 'old-run', status: 'accepted' });
    const terminal = ledgerRecord({
      runId: 'old-run',
      status: 'failed_terminal',
      inboxMessageId: 'terminal',
    });
    const fresh = message({ messageId: 'fresh', timestamp: '2026-01-01T00:02:00.000Z' });
    const ports = createRelayPorts({
      readInboxMessages: vi
        .fn()
        .mockResolvedValue([
          message(),
          message({ messageId: 'terminal', timestamp: '2026-01-01T00:01:00.000Z' }),
          fresh,
        ]),
      resolveCurrentOpenCodeRuntimeRunId: vi.fn().mockResolvedValue('new-run'),
      createOpenCodePromptDeliveryLedger: vi.fn(() => ({
        ensurePending: vi.fn().mockResolvedValue(old),
        getByInboxMessage: vi
          .fn()
          .mockImplementation(async ({ inboxMessageId }) =>
            inboxMessageId === 'message-1' ? old : inboxMessageId === 'terminal' ? terminal : null
          ),
      })) as unknown as RelayOpenCodeMemberInboxMessagesPorts['createOpenCodePromptDeliveryLedger'],
      deliverOpenCodeMemberMessage: vi
        .fn()
        .mockResolvedValue({ delivered: true, accepted: true, responsePending: true }),
    });
    await relayOpenCodeMemberInboxMessagesWithPorts(
      { teamName: 'team', memberName: 'worker', relayKey: 'opencode:team:worker' },
      ports
    );
    expect(ports.deliverOpenCodeMemberMessage).toHaveBeenCalledTimes(1);
    expect(ports.deliverOpenCodeMemberMessage).toHaveBeenCalledWith(
      'team',
      expect.objectContaining({ messageId: 'fresh' })
    );
    expect(ports.markInboxMessagesRead).not.toHaveBeenCalled();
  });

  it('forwards workSyncControlRevision from the inbox row to OpenCode delivery', async () => {
    const ports = createRelayPorts({
      readInboxMessages: vi.fn().mockResolvedValue([
        message({
          messageId: 'd0-nudge',
          messageKind: 'member_work_sync_nudge',
          workSyncControlRevision: 16,
        }),
      ]),
    });
    await relayOpenCodeMemberInboxMessagesWithPorts(
      { teamName: 'team', memberName: 'worker', relayKey: 'opencode:team:worker' },
      ports
    );
    expect(ports.deliverOpenCodeMemberMessage).toHaveBeenCalledWith(
      'team',
      expect.objectContaining({
        messageId: 'd0-nudge',
        workSyncControlRevision: 16,
      })
    );
  });

  it('sanitizes and schedules OpenCode member inbox delivery wakes', () => {
    const scheduleWake = vi.fn();

    expect(
      scheduleOpenCodeMemberInboxDeliveryWakeWithPorts(
        {
          teamName: ' team ',
          memberName: ' worker ',
          messageId: ' message-1 ',
        },
        {
          watchdogScheduler: { isEnabled: () => true },
          scheduleWake,
        }
      )
    ).toBe(true);

    expect(scheduleWake).toHaveBeenCalledWith({
      teamName: 'team',
      memberName: 'worker',
      messageId: 'message-1',
      delayMs: 500,
    });
  });

  it('clamps negative OpenCode member inbox delivery wake delays', () => {
    const scheduleWake = vi.fn();

    expect(
      scheduleOpenCodeMemberInboxDeliveryWakeWithPorts(
        {
          teamName: 'team',
          memberName: 'worker',
          messageId: 'message-1',
          delayMs: -25,
        },
        {
          watchdogScheduler: { isEnabled: () => true },
          scheduleWake,
        }
      )
    ).toBe(true);

    expect(scheduleWake).toHaveBeenCalledWith({
      teamName: 'team',
      memberName: 'worker',
      messageId: 'message-1',
      delayMs: 0,
    });
  });

  it('skips OpenCode member inbox delivery wakes for empty fields or disabled scheduler', () => {
    const scheduleWake = vi.fn();
    const enabledPorts = {
      watchdogScheduler: { isEnabled: () => true },
      scheduleWake,
    };

    expect(
      scheduleOpenCodeMemberInboxDeliveryWakeWithPorts(
        {
          teamName: '',
          memberName: 'worker',
          messageId: 'message-1',
        },
        enabledPorts
      )
    ).toBe(false);
    expect(
      scheduleOpenCodeMemberInboxDeliveryWakeWithPorts(
        {
          teamName: 'team',
          memberName: ' ',
          messageId: 'message-1',
        },
        enabledPorts
      )
    ).toBe(false);
    expect(
      scheduleOpenCodeMemberInboxDeliveryWakeWithPorts(
        {
          teamName: 'team',
          memberName: 'worker',
          messageId: ' ',
        },
        enabledPorts
      )
    ).toBe(false);
    expect(
      scheduleOpenCodeMemberInboxDeliveryWakeWithPorts(
        {
          teamName: 'team',
          memberName: 'worker',
          messageId: 'message-1',
        },
        {
          watchdogScheduler: { isEnabled: () => false },
          scheduleWake,
        }
      )
    ).toBe(false);

    expect(scheduleWake).not.toHaveBeenCalled();
  });

  it('retains newly started work after caller timeout and coalesces an immediate retry', async () => {
    vi.useFakeTimers();
    try {
      const runtimeCheck = deferred<boolean>();
      const isOpenCodeRuntimeRecipient = vi.fn(() => runtimeCheck.promise);
      const ports = createRelayPorts({ isOpenCodeRuntimeRecipient });
      const input = {
        teamName: 'team',
        memberName: 'worker',
        relayKey: 'team/worker',
      };

      const first = relayOpenCodeMemberInboxMessagesWithPorts(input, ports);
      const work = ports.inFlight.get(input.relayKey);
      await vi.advanceTimersByTimeAsync(INBOX_RELAY_IN_FLIGHT_TIMEOUT_MS);

      await expect(first).resolves.toMatchObject({
        failed: 1,
        lastDelivery: { reason: 'opencode_member_inbox_relay_timed_out' },
      });
      expect(ports.inFlight.get(input.relayKey)).toBe(work);

      const retry = relayOpenCodeMemberInboxMessagesWithPorts(input, ports);
      expect(isOpenCodeRuntimeRecipient).toHaveBeenCalledTimes(1);
      runtimeCheck.resolve(false);

      await expect(retry).resolves.toMatchObject({
        lastDelivery: { reason: 'recipient_is_not_opencode' },
      });
      expect(ports.inFlight.has(input.relayKey)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('retains existing work after caller timeout and cleans it when the work resolves', async () => {
    vi.useFakeTimers();
    try {
      const existing = deferred<OpenCodeMemberInboxRelayResult>();
      const ports = createRelayPorts();
      ports.inFlight.set('team/worker', existing.promise);

      const relay = relayOpenCodeMemberInboxMessagesWithPorts(
        { teamName: 'team', memberName: 'worker', relayKey: 'team/worker' },
        ports
      );
      await vi.advanceTimersByTimeAsync(INBOX_RELAY_IN_FLIGHT_TIMEOUT_MS);

      await expect(relay).resolves.toMatchObject({
        failed: 1,
        lastDelivery: { reason: 'opencode_member_inbox_relay_timed_out' },
      });
      expect(ports.inFlight.get('team/worker')).toBe(existing.promise);

      existing.resolve({ relayed: 0, attempted: 0, delivered: 0, failed: 0 });
      await vi.advanceTimersByTimeAsync(0);
      expect(ports.inFlight.has('team/worker')).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('replaces never-settling relay work after its bounded lease', async () => {
    vi.useFakeTimers();
    try {
      const neverSettles = deferred<boolean>();
      const isOpenCodeRuntimeRecipient = vi
        .fn<RelayOpenCodeMemberInboxMessagesPorts['isOpenCodeRuntimeRecipient']>()
        .mockImplementationOnce(() => neverSettles.promise)
        .mockResolvedValueOnce(false);
      const ports = createRelayPorts({ isOpenCodeRuntimeRecipient });
      const input = {
        teamName: 'team',
        memberName: 'worker',
        relayKey: 'team/worker',
      };

      const first = relayOpenCodeMemberInboxMessagesWithPorts(input, ports);
      const staleWork = ports.inFlight.get(input.relayKey);
      await vi.advanceTimersByTimeAsync(INBOX_RELAY_IN_FLIGHT_TIMEOUT_MS);
      await first;
      await vi.advanceTimersByTimeAsync(
        INBOX_RELAY_IN_FLIGHT_LEASE_MS - INBOX_RELAY_IN_FLIGHT_TIMEOUT_MS
      );

      await expect(relayOpenCodeMemberInboxMessagesWithPorts(input, ports)).resolves.toMatchObject({
        lastDelivery: { reason: 'recipient_is_not_opencode' },
      });
      expect(isOpenCodeRuntimeRecipient).toHaveBeenCalledTimes(2);
      expect(ports.inFlight.get(input.relayKey)).not.toBe(staleWork);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not let stale settlement clear replacement relay work', async () => {
    vi.useFakeTimers();
    try {
      const staleRuntimeCheck = deferred<boolean>();
      const replacementRuntimeCheck = deferred<boolean>();
      const isOpenCodeRuntimeRecipient = vi
        .fn<RelayOpenCodeMemberInboxMessagesPorts['isOpenCodeRuntimeRecipient']>()
        .mockImplementationOnce(() => staleRuntimeCheck.promise)
        .mockImplementationOnce(() => replacementRuntimeCheck.promise);
      const ports = createRelayPorts({ isOpenCodeRuntimeRecipient });
      const input = {
        teamName: 'team',
        memberName: 'worker',
        relayKey: 'team/worker',
      };

      const staleCall = relayOpenCodeMemberInboxMessagesWithPorts(input, ports);
      await vi.advanceTimersByTimeAsync(INBOX_RELAY_IN_FLIGHT_TIMEOUT_MS);
      await staleCall;
      await vi.advanceTimersByTimeAsync(
        INBOX_RELAY_IN_FLIGHT_LEASE_MS - INBOX_RELAY_IN_FLIGHT_TIMEOUT_MS
      );

      const replacementCall = relayOpenCodeMemberInboxMessagesWithPorts(input, ports);
      const replacementWork = ports.inFlight.get(input.relayKey);
      staleRuntimeCheck.resolve(false);
      await vi.advanceTimersByTimeAsync(0);
      expect(ports.inFlight.get(input.relayKey)).toBe(replacementWork);

      replacementRuntimeCheck.resolve(false);
      await expect(replacementCall).resolves.toMatchObject({
        lastDelivery: { reason: 'recipient_is_not_opencode' },
      });
      expect(ports.inFlight.has(input.relayKey)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('fences stale relay work before it can deliver after lease replacement', async () => {
    vi.useFakeTimers();
    try {
      const staleRuntimeCheck = deferred<boolean>();
      const replacementInboxRead = deferred<readonly RelayInboxMessage[]>();
      const isOpenCodeRuntimeRecipient = vi
        .fn<RelayOpenCodeMemberInboxMessagesPorts['isOpenCodeRuntimeRecipient']>()
        .mockImplementationOnce(() => staleRuntimeCheck.promise)
        .mockResolvedValueOnce(true);
      const readInboxMessages = vi
        .fn<RelayOpenCodeMemberInboxMessagesPorts['readInboxMessages']>()
        .mockResolvedValue([message({ read: true })])
        .mockImplementationOnce(() => replacementInboxRead.promise);
      const deliverOpenCodeMemberMessage = vi.fn().mockResolvedValue({ delivered: true });
      const ports = createRelayPorts({
        isOpenCodeRuntimeRecipient,
        readInboxMessages,
        deliverOpenCodeMemberMessage,
      });
      const input = {
        teamName: 'team',
        memberName: 'worker',
        relayKey: 'team/worker',
      };

      const staleCall = relayOpenCodeMemberInboxMessagesWithPorts(input, ports);
      const staleWork = ports.inFlight.get(input.relayKey);
      await vi.advanceTimersByTimeAsync(INBOX_RELAY_IN_FLIGHT_TIMEOUT_MS);
      await staleCall;
      await vi.advanceTimersByTimeAsync(
        INBOX_RELAY_IN_FLIGHT_LEASE_MS - INBOX_RELAY_IN_FLIGHT_TIMEOUT_MS
      );

      const replacementCall = relayOpenCodeMemberInboxMessagesWithPorts(input, ports);
      await vi.advanceTimersByTimeAsync(0);
      staleRuntimeCheck.resolve(true);
      await vi.advanceTimersByTimeAsync(0);

      await expect(staleWork).resolves.toMatchObject({
        attempted: 0,
        delivered: 0,
        lastDelivery: { reason: 'opencode_member_inbox_relay_superseded' },
      });
      expect(readInboxMessages).toHaveBeenCalledTimes(1);
      expect(deliverOpenCodeMemberMessage).not.toHaveBeenCalled();

      replacementInboxRead.resolve([message()]);
      await expect(replacementCall).resolves.toMatchObject({
        attempted: 1,
        delivered: 1,
      });
      expect(deliverOpenCodeMemberMessage).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('cleans relay ownership when work rejects', async () => {
    const ports = createRelayPorts({
      isOpenCodeRuntimeRecipient: vi.fn().mockRejectedValue(new Error('runtime check failed')),
    });

    await expect(
      relayOpenCodeMemberInboxMessagesWithPorts(
        { teamName: 'team', memberName: 'worker', relayKey: 'team/worker' },
        ports
      )
    ).rejects.toThrow('runtime check failed');
    expect(ports.inFlight.has('team/worker')).toBe(false);
  });

  it('isolates only-message requests behind active work but recovers them after lease expiry', async () => {
    vi.useFakeTimers();
    try {
      const staleWork = new Promise<OpenCodeMemberInboxRelayResult>(() => undefined);
      const deliverOpenCodeMemberMessage = vi.fn().mockResolvedValue({
        delivered: true,
        responsePending: true,
        reason: 'opencode_delivery_response_pending',
      });
      const ports = createRelayPorts({
        readInboxMessages: vi.fn().mockResolvedValue([message()]),
        deliverOpenCodeMemberMessage,
      });
      ports.inFlight.set('team/worker', staleWork);
      const input = {
        teamName: 'team',
        memberName: 'worker',
        relayKey: 'team/worker',
        options: { onlyMessageId: 'message-1' },
      };

      await expect(relayOpenCodeMemberInboxMessagesWithPorts(input, ports)).resolves.toMatchObject({
        lastDelivery: { reason: 'opencode_inbox_relay_queued_behind_active_relay' },
      });
      expect(deliverOpenCodeMemberMessage).not.toHaveBeenCalled();
      expect(ports.inFlight.get(input.relayKey)).toBe(staleWork);

      await vi.advanceTimersByTimeAsync(INBOX_RELAY_IN_FLIGHT_LEASE_MS);
      await expect(relayOpenCodeMemberInboxMessagesWithPorts(input, ports)).resolves.toMatchObject({
        attempted: 1,
        lastDelivery: { reason: 'opencode_delivery_response_pending' },
      });
      expect(deliverOpenCodeMemberMessage).toHaveBeenCalledTimes(1);
      expect(ports.inFlight.has(input.relayKey)).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('projects only-message delivery while another member relay is active', async () => {
    const inFlight = new Map<string, Promise<never>>();
    inFlight.set('team/worker', new Promise(() => {}));
    const scheduleOpenCodeMemberInboxDeliveryWake = vi.fn();

    await expect(
      relayOpenCodeMemberInboxMessagesWithPorts(
        {
          teamName: 'team',
          memberName: 'worker',
          relayKey: 'team/worker',
          options: { onlyMessageId: 'work-sync' },
        },
        createRelayPorts({
          inFlight,
          readInboxMessages: vi.fn().mockResolvedValue([
            message({
              messageId: 'work-sync',
              read: true,
              messageKind: 'member_work_sync_nudge',
            }),
          ]),
          scheduleOpenCodeMemberInboxDeliveryWake,
        })
      )
    ).resolves.toMatchObject({
      attempted: 1,
      lastDelivery: {
        delivered: true,
        responsePending: true,
        reason: 'opencode_work_sync_read_commit_waiting_for_active_relay',
      },
    });
    expect(scheduleOpenCodeMemberInboxDeliveryWake).toHaveBeenCalledWith({
      teamName: 'team',
      memberName: 'worker',
      messageId: 'work-sync',
      delayMs: 500,
    });
  });

  it('recovers terminal ledger records and commits the inbox read before delivery retry', async () => {
    const terminal = ledgerRecord({
      status: 'failed_terminal',
      lastReason: 'opencode_prompt_delivery_failed_terminal',
      diagnostics: ['terminal'],
    });
    const recovered = ledgerRecord({
      id: 'recovered-record',
      status: 'responded',
      responseState: 'responded_visible_message',
    });
    const committed = ledgerRecord({
      ...recovered,
      status: 'responded',
      inboxReadCommittedAt: '2026-01-01T00:00:00.000Z',
      visibleReplyMessageId: 'reply-1',
      visibleReplyCorrelation: 'relayOfMessageId',
      diagnostics: ['committed'],
    });
    const getByInboxMessage = vi.fn().mockResolvedValue(terminal);
    const markInboxReadCommitted = vi.fn().mockResolvedValue(committed);
    const applyDestinationProof = vi.fn();
    const ledger = {
      getByInboxMessage,
      markInboxReadCommitted,
      applyDestinationProof,
    } as unknown as OpenCodePromptDeliveryLedgerStore;
    const deliverOpenCodeMemberMessage = vi.fn();
    const markInboxMessagesRead = vi.fn().mockResolvedValue(undefined);
    const logOpenCodePromptDeliveryEvent = vi.fn();

    const result = await relayOpenCodeMemberInboxMessagesWithPorts(
      {
        teamName: 'team',
        memberName: 'worker',
        relayKey: 'team/worker',
        options: { onlyMessageId: 'message-1' },
      },
      createRelayPorts({
        readInboxMessages: vi.fn().mockResolvedValue([message()]),
        createOpenCodePromptDeliveryLedger: vi.fn(() => ledger),
        applyDestinationProof: vi.fn().mockResolvedValue({
          ledgerRecord: recovered,
          visibleReply: {
            inboxName: 'user',
            message: message({ messageId: 'reply-1' }),
          },
        }),
        isOpenCodeDeliveryResponseReadCommitAllowed: vi.fn().mockResolvedValue(true),
        markInboxMessagesRead,
        logOpenCodePromptDeliveryEvent,
        deliverOpenCodeMemberMessage,
      })
    );

    expect(markInboxMessagesRead).toHaveBeenCalledWith('team', 'worker', [message()]);
    expect(markInboxReadCommitted).toHaveBeenCalledWith({
      id: 'recovered-record',
      committedAt: '2026-01-01T00:00:00.000Z',
    });
    expect(logOpenCodePromptDeliveryEvent).toHaveBeenCalledWith(
      'opencode_prompt_delivery_inbox_committed_read',
      committed,
      { recoveredTerminal: true }
    );
    expect(deliverOpenCodeMemberMessage).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      relayed: 1,
      delivered: 1,
      lastDelivery: {
        delivered: true,
        accepted: true,
        ledgerStatus: 'responded',
        ledgerRecordId: 'recovered-record',
        visibleReplyMessageId: 'reply-1',
      },
    });
  });

  it('does not let a batch-sized prefix of terminal rows starve later delivery', async () => {
    const terminalMessages = Array.from({ length: 10 }, (_, index) =>
      message({ messageId: `terminal-${String(index).padStart(2, '0')}` })
    );
    const deliverableMessage = message({ messageId: 'zz-deliverable' });
    const getByInboxMessage = vi.fn(({ inboxMessageId }: { inboxMessageId: string }) =>
      Promise.resolve(
        inboxMessageId.startsWith('terminal-')
          ? ledgerRecord({
              id: `record-${inboxMessageId}`,
              inboxMessageId,
              status: 'failed_terminal',
              lastReason: 'opencode_prompt_delivery_failed_terminal',
              diagnostics: ['terminal'],
            })
          : null
      )
    );
    const deliverOpenCodeMemberMessage = vi.fn().mockResolvedValue({ delivered: true });
    const markInboxMessagesRead = vi.fn().mockResolvedValue(undefined);

    const result = await relayOpenCodeMemberInboxMessagesWithPorts(
      {
        teamName: 'team',
        memberName: 'worker',
        relayKey: 'team/worker',
      },
      createRelayPorts({
        readInboxMessages: vi.fn().mockResolvedValue([...terminalMessages, deliverableMessage]),
        createOpenCodePromptDeliveryLedger: vi.fn(
          () => ({ getByInboxMessage }) as unknown as OpenCodePromptDeliveryLedgerStore
        ),
        deliverOpenCodeMemberMessage,
        markInboxMessagesRead,
      })
    );

    expect(getByInboxMessage).toHaveBeenCalledTimes(11);
    expect(deliverOpenCodeMemberMessage).toHaveBeenCalledOnce();
    expect(deliverOpenCodeMemberMessage).toHaveBeenCalledWith(
      'team',
      expect.objectContaining({ messageId: 'zz-deliverable' })
    );
    expect(markInboxMessagesRead).toHaveBeenCalledWith('team', 'worker', [deliverableMessage]);
    expect(result).toMatchObject({
      attempted: 1,
      delivered: 1,
      relayed: 1,
      failed: 0,
    });
  });

  it('hands a newer user message to the delivery service when a non-user delivery stays pending', async () => {
    const pendingNotification = message({
      messageId: 'task-comment-forward:1',
      from: 'system',
      source: 'system_notification',
      messageKind: 'task_comment_notification',
      text: 'Task comment: section done.',
    });
    const teammateReport = message({
      messageId: 'teammate-report',
      from: 'Scribe',
      text: 'done with section 2',
    });
    const userFollowUp = message({ messageId: 'user-2', from: 'user', text: 'wrap up please' });
    const deliverOpenCodeMemberMessage = vi.fn(
      (
        _teamName: string,
        input: { messageId?: string; replyRecipient?: string; coalescedNoticeText?: string }
      ) =>
        Promise.resolve(
          input.replyRecipient === 'user'
            ? { delivered: true, accepted: true, responsePending: false, laneId: 'primary' }
            : {
                delivered: true,
                accepted: true,
                responsePending: true,
                // The runtime accepted the prompt, riders included.
                ...(input.coalescedNoticeText ? { coalescedNoticesDelivered: true } : {}),
                reason: 'opencode_delivery_response_pending',
              }
        )
    );
    const markInboxMessagesRead = vi.fn().mockResolvedValue(undefined);

    const result = await relayOpenCodeMemberInboxMessagesWithPorts(
      { teamName: 'team', memberName: 'team-lead', relayKey: 'team/team-lead' },
      createRelayPorts({
        readInboxMessages: vi
          .fn()
          .mockResolvedValue([pendingNotification, teammateReport, userFollowUp]),
        deliverOpenCodeMemberMessage: deliverOpenCodeMemberMessage as never,
        markInboxMessagesRead,
      })
    );

    // The user keeps priority while the pending notice is observed. The peer
    // report retains its own unread row instead of riding inside a no-reply block.
    expect(deliverOpenCodeMemberMessage).toHaveBeenCalledTimes(2);
    expect(deliverOpenCodeMemberMessage.mock.calls.map(([, input]) => input.messageId)).toEqual([
      'task-comment-forward:1',
      'user-2',
    ]);
    expect(markInboxMessagesRead).not.toHaveBeenCalledWith('team', 'team-lead', [teammateReport]);
    expect(markInboxMessagesRead).toHaveBeenCalledWith('team', 'team-lead', [userFollowUp]);
    expect(result).toMatchObject({ attempted: 2, delivered: 1, relayed: 1, failed: 0 });
  });

  it('coalesces queued app notices into one delivery and stops at the first reply-required message', async () => {
    const comment = message({
      messageId: 'task-comment-forward:1',
      from: 'Scribe',
      source: 'system_notification',
      messageKind: 'task_comment_notification',
      text: 'Top 3 risks posted.',
    });
    const dependencyResolved = message({
      messageId: 'task-comment-forward:2',
      from: 'system',
      source: 'system_notification',
      messageKind: 'task_comment_notification',
      text: 'Dependency resolved for #a36889d4.',
      timestamp: '2026-01-01T00:00:01.000Z',
    });
    const drafterStarted = message({
      messageId: 'drafter-started',
      from: 'Drafter',
      source: 'system_notification',
      text: '@Drafter started task #a36889d4',
      timestamp: '2026-01-01T00:00:02.000Z',
    });
    const scribeDone = message({
      messageId: 'scribe-done',
      from: 'Scribe',
      text: '#de5126de done. Risks are on the board.',
      timestamp: '2026-01-01T00:00:03.000Z',
    });
    const userFollowUp = message({
      messageId: 'user-2',
      from: 'user',
      text: 'status?',
      timestamp: '2026-01-01T00:00:04.000Z',
    });
    const trailingNotice = message({
      messageId: 'drafter-done',
      from: 'Drafter',
      text: '#a36889d4 done.',
      timestamp: '2026-01-01T00:00:05.000Z',
    });
    const deliverOpenCodeMemberMessage = vi.fn(
      (
        _teamName: string,
        input: {
          messageId?: string;
          replyRecipient?: string;
          text: string;
          coalescedNoticeText?: string;
        }
      ) =>
        Promise.resolve(
          input.replyRecipient === 'user'
            ? { delivered: true, accepted: true, responsePending: false, laneId: 'primary' }
            : {
                delivered: true,
                accepted: true,
                responsePending: true,
                ...(input.coalescedNoticeText ? { coalescedNoticesDelivered: true } : {}),
                reason: 'opencode_delivery_response_pending',
              }
        )
    );
    const markInboxMessagesRead = vi.fn().mockResolvedValue(undefined);

    const result = await relayOpenCodeMemberInboxMessagesWithPorts(
      { teamName: 'team', memberName: 'team-lead', relayKey: 'team/team-lead' },
      createRelayPorts({
        readInboxMessages: vi
          .fn()
          .mockResolvedValue([
            comment,
            dependencyResolved,
            scribeDone,
            drafterStarted,
            userFollowUp,
            trailingNotice,
          ]),
        deliverOpenCodeMemberMessage: deliverOpenCodeMemberMessage as never,
        markInboxMessagesRead,
      })
    );

    // Relay order: system notifications first (priority), then the rest by
    // time. The first notice carries only the two app-authored rows; the peer
    // keeps its own unread row, the user is delivered alone, and the rest waits for the next
    // relay run (one committed delivery per run).
    expect(deliverOpenCodeMemberMessage.mock.calls.map(([, input]) => input.messageId)).toEqual([
      'task-comment-forward:1',
      'user-2',
    ]);
    // The anchor's own `text` stays the inbox row; the riders travel beside it.
    expect(deliverOpenCodeMemberMessage.mock.calls[0]?.[1]?.text).toBe('Top 3 risks posted.');
    const coalescedText =
      deliverOpenCodeMemberMessage.mock.calls[0]?.[1]?.coalescedNoticeText ?? '';
    expect(coalescedText).toContain('<opencode_coalesced_notices count="2">');
    expect(coalescedText).toContain('notice 1 (from system, messageId task-comment-forward:2');
    expect(coalescedText).not.toContain('#de5126de done. Risks are on the board.');
    expect(coalescedText).toContain('@Drafter started task #a36889d4');
    // The user prompt ends the run, so neither it nor the notice behind it is
    // folded into the notice prompt.
    expect(coalescedText).not.toContain('status?');
    expect(coalescedText).not.toContain('#a36889d4 done.');
    expect(deliverOpenCodeMemberMessage.mock.calls[1]?.[1]?.text).toBe('status?');
    expect(deliverOpenCodeMemberMessage.mock.calls[1]?.[1]?.coalescedNoticeText).toBeUndefined();
    expect(markInboxMessagesRead).toHaveBeenCalledWith('team', 'team-lead', [
      dependencyResolved,
      drafterStarted,
    ]);
    expect(markInboxMessagesRead).not.toHaveBeenCalledWith('team', 'team-lead', [scribeDone]);
    expect(result).toMatchObject({ attempted: 2, delivered: 1, relayed: 3, failed: 0 });
    expect(result.diagnostics).toEqual(
      expect.arrayContaining([expect.stringContaining('opencode_inbox_relay_coalesced_notices')])
    );
  });

  it('leaves riders unread when the prompt that would carry them was not dispatched', async () => {
    const anchor = message({
      messageId: 'notice-1',
      from: 'system',
      source: 'system_notification',
      text: 'Dependency resolved.',
    });
    const rider = message({
      messageId: 'notice-2',
      from: 'Scribe',
      source: 'system_notification',
      text: 'section 2 done',
      timestamp: '2026-01-01T00:00:01.000Z',
    });
    // The delivery reports success but never says the riders were dispatched -
    // an observation-only pass, or a prompt queued behind another record.
    const deliverOpenCodeMemberMessage = vi.fn(
      (_teamName: string, _input: { coalescedNoticeText?: string }) =>
        Promise.resolve({
          delivered: true,
          accepted: true,
          responsePending: true,
          reason: 'opencode_delivery_response_pending',
        })
    );
    const markInboxMessagesRead = vi.fn().mockResolvedValue(undefined);
    const scheduleOpenCodeMemberInboxDeliveryWake = vi.fn();

    const result = await relayOpenCodeMemberInboxMessagesWithPorts(
      { teamName: 'team', memberName: 'team-lead', relayKey: 'team/team-lead' },
      createRelayPorts({
        readInboxMessages: vi.fn().mockResolvedValue([anchor, rider]),
        deliverOpenCodeMemberMessage: deliverOpenCodeMemberMessage as never,
        markInboxMessagesRead,
        scheduleOpenCodeMemberInboxDeliveryWake,
      })
    );

    expect(deliverOpenCodeMemberMessage.mock.calls[0]?.[1]?.coalescedNoticeText).toContain(
      '<opencode_coalesced_notices'
    );
    expect(markInboxMessagesRead).not.toHaveBeenCalled();
    expect(result.relayed).toBe(0);
    expect(result.diagnostics).toEqual(
      expect.arrayContaining([
        expect.stringContaining('opencode_inbox_relay_coalesced_notices_not_dispatched'),
      ])
    );
    // The rider is woken so it becomes the anchor of its own delivery.
    expect(scheduleOpenCodeMemberInboxDeliveryWake).toHaveBeenCalledWith(
      expect.objectContaining({ teamName: 'team', memberName: 'team-lead', messageId: 'notice-2' })
    );
  });

  it('never folds riders into an anchor whose prompt the runtime already accepted', async () => {
    const anchor = message({
      messageId: 'notice-1',
      from: 'system',
      source: 'system_notification',
      text: 'Dependency resolved.',
    });
    const rider = message({
      messageId: 'notice-2',
      from: 'Scribe',
      source: 'system_notification',
      text: 'section 2 done',
      timestamp: '2026-01-01T00:00:01.000Z',
    });
    const acceptedAnchorRecord = ledgerRecord({
      inboxMessageId: 'notice-1',
      status: 'pending',
      replyRecipient: 'system',
      acceptedAt: '2026-01-01T00:00:00.500Z',
      runtimePromptMessageId: 'prompt-1',
    });
    const getByInboxMessage = vi.fn(({ inboxMessageId }: { inboxMessageId: string }) =>
      Promise.resolve(inboxMessageId === 'notice-1' ? acceptedAnchorRecord : null)
    );
    const deliverOpenCodeMemberMessage = vi.fn(
      (_teamName: string, _input: { coalescedNoticeText?: string }) =>
        Promise.resolve({
          delivered: true,
          accepted: true,
          responsePending: true,
          coalescedNoticesDelivered: true,
          reason: 'opencode_delivery_response_pending',
        })
    );
    const markInboxMessagesRead = vi.fn().mockResolvedValue(undefined);
    const scheduleOpenCodeMemberInboxDeliveryWake = vi.fn();

    const result = await relayOpenCodeMemberInboxMessagesWithPorts(
      { teamName: 'team', memberName: 'team-lead', relayKey: 'team/team-lead' },
      createRelayPorts({
        readInboxMessages: vi.fn().mockResolvedValue([anchor, rider]),
        createOpenCodePromptDeliveryLedger: vi.fn(() => ({
          getByInboxMessage,
        })) as unknown as RelayOpenCodeMemberInboxMessagesPorts['createOpenCodePromptDeliveryLedger'],
        deliverOpenCodeMemberMessage: deliverOpenCodeMemberMessage as never,
        markInboxMessagesRead,
        scheduleOpenCodeMemberInboxDeliveryWake,
      })
    );

    // This pass can only observe the accepted prompt, so nothing rides along -
    // even though the delivery result claims the riders were dispatched.
    expect(deliverOpenCodeMemberMessage.mock.calls[0]?.[1]?.coalescedNoticeText).toBeUndefined();
    expect(markInboxMessagesRead).not.toHaveBeenCalled();
    expect(result.diagnostics).toEqual(
      expect.arrayContaining([
        expect.stringContaining('opencode_inbox_relay_coalesce_deferred_dispatched_base'),
      ])
    );
    expect(scheduleOpenCodeMemberInboxDeliveryWake).toHaveBeenCalledWith(
      expect.objectContaining({ messageId: 'notice-2' })
    );
  });

  it('does not coalesce a reply-required message and does not coalesce through nudges', async () => {
    const notice = message({
      messageId: 'notice-1',
      from: 'system',
      source: 'system_notification',
      text: 'Dependency resolved.',
    });
    const userPrompt = message({
      messageId: 'user-1',
      from: 'user',
      text: 'plan it',
      timestamp: '2026-01-01T00:00:01.000Z',
    });
    const deliverOpenCodeMemberMessage = vi.fn(
      (_teamName: string, input: { replyRecipient?: string; text: string }) =>
        Promise.resolve(
          input.replyRecipient === 'user'
            ? { delivered: true, accepted: true, responsePending: false, laneId: 'primary' }
            : {
                delivered: true,
                accepted: true,
                responsePending: true,
                reason: 'opencode_delivery_response_pending',
              }
        )
    );
    const markInboxMessagesRead = vi.fn().mockResolvedValue(undefined);
    await relayOpenCodeMemberInboxMessagesWithPorts(
      { teamName: 'team', memberName: 'team-lead', relayKey: 'team/team-lead' },
      createRelayPorts({
        readInboxMessages: vi.fn().mockResolvedValue([notice, userPrompt]),
        deliverOpenCodeMemberMessage: deliverOpenCodeMemberMessage as never,
        markInboxMessagesRead,
      })
    );
    // The notice is delivered alone (the user prompt is never coalesced) and
    // the user prompt follows on its own.
    expect(deliverOpenCodeMemberMessage.mock.calls.map(([, input]) => input.text)).toEqual([
      'Dependency resolved.',
      'plan it',
    ]);
    // The only read commit is the user prompt's own: the notice stayed pending
    // and the user prompt was never carried by it.
    expect(
      markInboxMessagesRead.mock.calls.map((call) =>
        (call[2] as RelayInboxMessage[]).map((entry) => entry.messageId)
      )
    ).toEqual([['user-1']]);

    const nudge = message({
      messageId: 'member-work-sync:1',
      from: 'system',
      source: 'system_notification',
      messageKind: 'member_work_sync_nudge',
      text: 'Work sync check',
    });
    const laterNotice = message({
      messageId: 'notice-2',
      from: 'Scribe',
      text: '#1 done.',
      timestamp: '2026-01-01T00:00:02.000Z',
    });
    const deliverAgain = vi.fn((_teamName: string, _input: { text: string }) =>
      Promise.resolve({
        delivered: true,
        accepted: true,
        responsePending: true,
        reason: 'opencode_delivery_response_pending',
      })
    );
    const markAgain = vi.fn().mockResolvedValue(undefined);
    await relayOpenCodeMemberInboxMessagesWithPorts(
      { teamName: 'team', memberName: 'team-lead', relayKey: 'team/team-lead-2' },
      createRelayPorts({
        readInboxMessages: vi.fn().mockResolvedValue([nudge, notice, laterNotice]),
        deliverOpenCodeMemberMessage: deliverAgain as never,
        markInboxMessagesRead: markAgain,
      })
    );
    // Nudges are never coalesced (they carry their own contract) and nothing
    // is coalesced into them.
    expect(deliverAgain).toHaveBeenCalledTimes(1);
    expect(deliverAgain.mock.calls[0]?.[1]?.text).toBe('Work sync check');
    expect(markAgain).not.toHaveBeenCalled();
  });

  it('read-commits settled notices without spending a runtime turn on any of them', async () => {
    const anchor = message({
      messageId: 'task-state:de5126de',
      from: 'system',
      source: 'system_notification',
      text: '#de5126de moved to completed.',
      timestamp: '2026-01-01T10:00:10.000Z',
    });
    const follower = message({
      messageId: 'task-comment-forward:1',
      from: 'system',
      source: 'system_notification',
      messageKind: 'task_comment_notification',
      text: 'Comment on #de5126de.',
      timestamp: '2026-01-01T10:00:11.000Z',
    });
    const deliverOpenCodeMemberMessage = vi.fn().mockResolvedValue({ delivered: true });
    const markInboxMessagesRead = vi.fn().mockResolvedValue(undefined);

    const result = await relayOpenCodeMemberInboxMessagesWithPorts(
      { teamName: 'team', memberName: 'team-lead', relayKey: 'team/team-lead' },
      createRelayPorts({
        readInboxMessages: vi.fn((_teamName: string, target: string) =>
          Promise.resolve(target === 'user' ? [settledFinalUserMessage()] : [anchor, follower])
        ) as never,
        // The only thing that happened after the board completed is a comment,
        // and a comment is not a board event.
        readTaskRefInferenceTasks: vi.fn().mockResolvedValue([settledBoardTask()]),
        deliverOpenCodeMemberMessage,
        markInboxMessagesRead,
      })
    );

    expect(deliverOpenCodeMemberMessage).not.toHaveBeenCalled();
    // Both rows are app-written, so the first one anchors and the second rides
    // along; the pair is committed in one pass without a runtime turn.
    expect(markInboxMessagesRead).toHaveBeenCalledWith('team', 'team-lead', [anchor, follower]);
    expect(result).toMatchObject({ attempted: 0, delivered: 0, relayed: 2, failed: 0 });
    expect(result.diagnostics).toEqual(
      expect.arrayContaining([
        expect.stringContaining('opencode_inbox_relay_post_completion_read_commit'),
      ])
    );
  });

  it('delivers the anchor as a catch-up when the board moved during the settled read-commit', async () => {
    const anchor = message({
      messageId: 'task-state:de5126de',
      from: 'system',
      source: 'system_notification',
      text: '#de5126de moved to completed.',
      timestamp: '2026-01-01T10:00:10.000Z',
    });
    const reopenedBoard = [
      settledBoardTask(),
      settledBoardTask({
        id: 'task-2',
        status: 'pending',
        createdAt: '2026-01-01T10:00:12.000Z',
        updatedAt: '2026-01-01T10:00:12.000Z',
        historyEvents: [
          {
            id: 'event-new',
            type: 'task_created',
            timestamp: '2026-01-01T10:00:12.000Z',
            status: 'pending',
          },
        ],
      }),
    ];
    const boardReads = [[settledBoardTask()], reopenedBoard];
    const deliverOpenCodeMemberMessage = vi.fn(
      (_teamName: string, _input: { messageId?: string }) =>
        Promise.resolve({ delivered: true, accepted: true, responsePending: false })
    );

    const result = await relayOpenCodeMemberInboxMessagesWithPorts(
      { teamName: 'team', memberName: 'team-lead', relayKey: 'team/team-lead' },
      createRelayPorts({
        readInboxMessages: vi.fn((_teamName: string, target: string) =>
          Promise.resolve(target === 'user' ? [settledFinalUserMessage()] : [anchor])
        ) as never,
        readTaskRefInferenceTasks: vi.fn(() =>
          Promise.resolve(boardReads.shift() ?? reopenedBoard)
        ) as never,
        deliverOpenCodeMemberMessage,
      })
    );

    expect(deliverOpenCodeMemberMessage.mock.calls[0]?.[1]?.messageId).toBe('task-state:de5126de');
    expect(result).toMatchObject({ attempted: 1, delivered: 1 });
    expect(result.diagnostics).toEqual(
      expect.arrayContaining([
        expect.stringContaining('board moved, delivering anchor as catch-up'),
      ])
    );
  });

  it('still delivers a message a teammate wrote on a fully settled board', async () => {
    // The settled board absorbs app notices, never authored traffic: a teammate
    // that speaks up after the team finished has to reach the lead's runtime.
    const written = message({
      messageId: 'scribe-followup',
      from: 'Scribe',
      text: 'The deploy config still points at staging - somebody has to fix that.',
      timestamp: '2026-01-01T10:00:10.000Z',
    });
    const deliverOpenCodeMemberMessage = vi.fn(
      (_teamName: string, _input: { messageId?: string }) =>
        Promise.resolve({ delivered: true, accepted: true, responsePending: false })
    );

    const result = await relayOpenCodeMemberInboxMessagesWithPorts(
      { teamName: 'team', memberName: 'team-lead', relayKey: 'team/team-lead' },
      createRelayPorts({
        readInboxMessages: vi.fn((_teamName: string, target: string) =>
          Promise.resolve(target === 'user' ? [settledFinalUserMessage()] : [written])
        ) as never,
        readTaskRefInferenceTasks: vi.fn().mockResolvedValue([settledBoardTask()]),
        deliverOpenCodeMemberMessage,
      })
    );

    expect(deliverOpenCodeMemberMessage.mock.calls[0]?.[1]?.messageId).toBe('scribe-followup');
    expect(result).toMatchObject({ attempted: 1, delivered: 1 });
    expect(result.diagnostics ?? []).not.toEqual(
      expect.arrayContaining([
        expect.stringContaining('opencode_inbox_relay_post_completion_read_commit'),
      ])
    );
  });

  it('delivers normally once a board event lands after the team final message', async () => {
    const anchor = message({
      messageId: 'scribe-done',
      from: 'Scribe',
      text: '#de5126de done.',
      timestamp: '2026-01-01T10:10:00.000Z',
    });
    const deliverOpenCodeMemberMessage = vi.fn(
      (_teamName: string, _input: { messageId?: string }) =>
        Promise.resolve({ delivered: true, accepted: true, responsePending: false })
    );
    const markInboxMessagesRead = vi.fn().mockResolvedValue(undefined);

    const result = await relayOpenCodeMemberInboxMessagesWithPorts(
      { teamName: 'team', memberName: 'team-lead', relayKey: 'team/team-lead' },
      createRelayPorts({
        readInboxMessages: vi.fn((_teamName: string, target: string) =>
          Promise.resolve(target === 'user' ? [settledFinalUserMessage()] : [anchor])
        ) as never,
        // The board changed after the final user message, so that message is no
        // longer the team's word on the current board.
        readTaskRefInferenceTasks: vi.fn().mockResolvedValue([
          settledBoardTask({
            updatedAt: '2026-01-01T10:09:00.000Z',
            historyEvents: [
              {
                id: 'event-reopen',
                type: 'status_changed',
                timestamp: '2026-01-01T10:09:00.000Z',
                from: 'in_progress',
                to: 'completed',
              },
            ],
          }),
        ]),
        deliverOpenCodeMemberMessage,
        markInboxMessagesRead,
      })
    );

    expect(deliverOpenCodeMemberMessage).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ attempted: 1, delivered: 1 });
    expect(result.diagnostics ?? []).not.toEqual(
      expect.arrayContaining([
        expect.stringContaining('opencode_inbox_relay_post_completion_read_commit'),
      ])
    );
  });

  it('delivers the board completion notice to the lead even while the team is settled', async () => {
    const teammateReport = message({
      messageId: 'scribe-done',
      from: 'Scribe',
      text: '#de5126de done.',
      timestamp: '2026-01-01T10:00:10.000Z',
    });
    const boardComplete = message({
      messageId: `${OPENCODE_BOARD_COMPLETE_MESSAGE_ID_PREFIX}team:de5126de`,
      from: 'system',
      source: 'system_notification',
      text: 'Every task on the board is completed.',
      timestamp: '2026-01-01T10:00:12.000Z',
    });
    const deliverOpenCodeMemberMessage = vi.fn(
      (_teamName: string, _input: { messageId?: string }) =>
        Promise.resolve({ delivered: true, accepted: true, responsePending: false })
    );
    const markInboxMessagesRead = vi.fn().mockResolvedValue(undefined);

    const result = await relayOpenCodeMemberInboxMessagesWithPorts(
      { teamName: 'team', memberName: 'team-lead', relayKey: 'team/team-lead' },
      createRelayPorts({
        readInboxMessages: vi.fn((_teamName: string, target: string) =>
          Promise.resolve(
            target === 'user' ? [settledFinalUserMessage()] : [teammateReport, boardComplete]
          )
        ) as never,
        readTaskRefInferenceTasks: vi.fn().mockResolvedValue([settledBoardTask()]),
        deliverOpenCodeMemberMessage,
        markInboxMessagesRead,
      })
    );

    // The board notice is the trigger for the lead's closing message, so it
    // costs its own turn instead of being absorbed with the teammate report
    // queued beside it - which is what a settled read-commit would have done.
    expect(deliverOpenCodeMemberMessage.mock.calls.map(([, sent]) => sent.messageId)).toEqual([
      `${OPENCODE_BOARD_COMPLETE_MESSAGE_ID_PREFIX}team:de5126de`,
    ]);
    expect(markInboxMessagesRead).toHaveBeenCalledWith('team', 'team-lead', [boardComplete]);
    expect(markInboxMessagesRead).not.toHaveBeenCalledWith('team', 'team-lead', [
      boardComplete,
      teammateReport,
    ]);
    expect(result).toMatchObject({ attempted: 1, delivered: 1 });
    expect(result.diagnostics ?? []).not.toEqual(
      expect.arrayContaining([
        expect.stringContaining('opencode_inbox_relay_post_completion_read_commit'),
      ])
    );
  });

  it('stops at a pending non-user delivery when no unread user message follows', async () => {
    const pendingNotification = message({
      messageId: 'task-comment-forward:1',
      from: 'system',
      source: 'system_notification',
      messageKind: 'task_comment_notification',
      text: 'Task comment: section done.',
    });
    const teammateReport = message({
      messageId: 'teammate-report',
      from: 'Scribe',
      text: 'done with section 2',
    });
    const deliverOpenCodeMemberMessage = vi.fn().mockResolvedValue({
      delivered: true,
      accepted: true,
      responsePending: true,
      reason: 'opencode_delivery_response_pending',
    });

    const result = await relayOpenCodeMemberInboxMessagesWithPorts(
      { teamName: 'team', memberName: 'team-lead', relayKey: 'team/team-lead' },
      createRelayPorts({
        readInboxMessages: vi.fn().mockResolvedValue([pendingNotification, teammateReport]),
        deliverOpenCodeMemberMessage,
      })
    );

    // Only a user message earns the skip; another non-user notice would just
    // queue behind the same blocker, so the walk stops instead of looping.
    expect(deliverOpenCodeMemberMessage).toHaveBeenCalledOnce();
    expect(result).toMatchObject({ attempted: 1, delivered: 0 });
  });

  it('keeps inbox order when the pending delivery is itself a user prompt', async () => {
    const firstUserPrompt = message({ messageId: 'user-1', from: 'user', text: 'plan it' });
    const secondUserPrompt = message({ messageId: 'user-2', from: 'user', text: 'and ship it' });
    const deliverOpenCodeMemberMessage = vi.fn().mockResolvedValue({
      delivered: true,
      accepted: true,
      responsePending: true,
      reason: 'opencode_delivery_response_pending',
    });

    const result = await relayOpenCodeMemberInboxMessagesWithPorts(
      { teamName: 'team', memberName: 'team-lead', relayKey: 'team/team-lead' },
      createRelayPorts({
        readInboxMessages: vi.fn().mockResolvedValue([firstUserPrompt, secondUserPrompt]),
        deliverOpenCodeMemberMessage,
      })
    );

    expect(deliverOpenCodeMemberMessage).toHaveBeenCalledOnce();
    expect(deliverOpenCodeMemberMessage).toHaveBeenCalledWith(
      'team',
      expect.objectContaining({ messageId: 'user-1' })
    );
    expect(result).toMatchObject({ attempted: 1, delivered: 0 });
  });

  it('hands the board-completion notice to the delivery service past a stale blocker', async () => {
    const pendingNotification = message({
      messageId: 'task-comment-forward:1',
      from: 'system',
      source: 'system_notification',
      messageKind: 'task_comment_notification',
      text: 'Task comment: section done.',
    });
    const teammateReport = message({
      messageId: 'teammate-report',
      from: 'Scribe',
      text: 'done with section 2',
      timestamp: '2026-01-01T00:00:01.000Z',
    });
    const boardComplete = message({
      messageId: `${OPENCODE_BOARD_COMPLETE_MESSAGE_ID_PREFIX}team:de5126de`,
      from: 'system',
      source: 'system_notification',
      text: 'Every task on the board is completed.',
      timestamp: '2026-01-01T00:00:02.000Z',
    });
    const deliverOpenCodeMemberMessage = vi.fn(
      (_teamName: string, _input: { messageId?: string }) =>
        Promise.resolve({
          delivered: true,
          accepted: true,
          responsePending: true,
          reason: 'opencode_delivery_response_pending',
        })
    );

    const result = await relayOpenCodeMemberInboxMessagesWithPorts(
      { teamName: 'team', memberName: 'team-lead', relayKey: 'team/team-lead' },
      createRelayPorts({
        readInboxMessages: vi
          .fn()
          .mockResolvedValue([pendingNotification, teammateReport, boardComplete]),
        deliverOpenCodeMemberMessage,
      })
    );

    // The walk normally stops at a pending non-user delivery, which leaves the
    // completion notice unread behind the record that is blocking the lane -
    // the lead is never even asked for its closing message. The notice jumps the
    // queue; the delivery service still decides what happens to it, and while a
    // blocker holds the lane it is refused and queues behind it like any other
    // message until the observe loop settles that blocker.
    expect(deliverOpenCodeMemberMessage.mock.calls.map(([, sent]) => sent.messageId)).toEqual([
      'task-comment-forward:1',
      `${OPENCODE_BOARD_COMPLETE_MESSAGE_ID_PREFIX}team:de5126de`,
    ]);
    expect(result).toMatchObject({ attempted: 2, delivered: 0 });
  });

  // NEGATIVE CONTROL: the jump may skip the blocker, never an OLDER unread user
  // message. A pending user prompt makes the ordinary yield rule report "no
  // skip" (inbox order stands), and without the separate in-order bound the
  // notice would overtake a "stop, change of plan" that arrived first - the lead
  // would then compose its closing message for a mandate already withdrawn. The
  // bound is on the order the walk actually sees, so the rows here carry no
  // relay priority of their own and reach it in timestamp order.
  it('never lets the board-completion notice overtake an older unread user message', async () => {
    const firstUserPrompt = message({ messageId: 'user-1', from: 'user', text: 'plan it' });
    const secondUserPrompt = message({
      messageId: 'user-2',
      from: 'user',
      text: 'stop, change of plan',
      timestamp: '2026-01-01T00:00:01.000Z',
    });
    const boardComplete = message({
      messageId: `${OPENCODE_BOARD_COMPLETE_MESSAGE_ID_PREFIX}team:de5126de`,
      from: 'system',
      text: 'Every task on the board is completed.',
      timestamp: '2026-01-01T00:00:02.000Z',
    });
    const deliverOpenCodeMemberMessage = vi.fn(
      (_teamName: string, _input: { messageId?: string }) =>
        Promise.resolve({
          delivered: true,
          accepted: true,
          responsePending: true,
          reason: 'opencode_delivery_response_pending',
        })
    );

    const result = await relayOpenCodeMemberInboxMessagesWithPorts(
      { teamName: 'team', memberName: 'team-lead', relayKey: 'team/team-lead' },
      createRelayPorts({
        readInboxMessages: vi
          .fn()
          .mockResolvedValue([firstUserPrompt, secondUserPrompt, boardComplete]),
        deliverOpenCodeMemberMessage,
      })
    );

    expect(deliverOpenCodeMemberMessage.mock.calls.map(([, sent]) => sent.messageId)).toEqual([
      'user-1',
      'user-2',
      `${OPENCODE_BOARD_COMPLETE_MESSAGE_ID_PREFIX}team:de5126de`,
    ]);
    expect(result).toMatchObject({ attempted: 3, delivered: 0 });
  });

  it('projects already-read rows with committed ledger proof as explicit accepted delivery', async () => {
    const committed = ledgerRecord({
      id: 'committed-record',
      status: 'responded',
      responseState: 'responded_visible_message',
      inboxReadCommittedAt: '2026-01-01T00:00:01.000Z',
      visibleReplyMessageId: 'reply-1',
      visibleReplyCorrelation: 'relayOfMessageId',
    });
    const getByInboxMessage = vi.fn().mockResolvedValue(committed);
    const deliverOpenCodeMemberMessage = vi.fn();

    const result = await relayOpenCodeMemberInboxMessagesWithPorts(
      {
        teamName: 'team',
        memberName: 'worker',
        relayKey: 'team/worker',
        options: { onlyMessageId: 'message-1' },
      },
      createRelayPorts({
        readInboxMessages: vi.fn().mockResolvedValue([message({ read: true })]),
        createOpenCodePromptDeliveryLedger: vi.fn(
          () =>
            ({
              getByInboxMessage,
            }) as unknown as OpenCodePromptDeliveryLedgerStore
        ),
        deliverOpenCodeMemberMessage,
      })
    );

    expect(getByInboxMessage).toHaveBeenCalledWith({
      teamName: 'team',
      memberName: 'worker',
      laneId: 'lane-worker',
      inboxMessageId: 'message-1',
    });
    expect(deliverOpenCodeMemberMessage).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      attempted: 1,
      delivered: 1,
      failed: 0,
      lastDelivery: {
        delivered: true,
        accepted: true,
        responsePending: false,
        responseState: 'responded_visible_message',
        ledgerStatus: 'responded',
        ledgerRecordId: 'committed-record',
        laneId: 'lane-worker',
        visibleReplyMessageId: 'reply-1',
        visibleReplyCorrelation: 'relayOfMessageId',
        reason: 'opencode_inbox_read_already_committed',
      },
    });
  });

  it('selects deliverable unread rows while preserving work-sync read retry semantics', () => {
    const rows = [
      message({ messageId: 'read-normal', read: true }),
      message({
        messageId: 'read-work-sync',
        read: true,
        messageKind: 'member_work_sync_nudge',
      }),
      message({ messageId: 'blank', text: '  ' }),
      message({ messageId: '', text: 'missing stable id' }),
      message({ messageId: 'unread', timestamp: '2026-01-01T00:00:01.000Z' }),
    ];

    expect(selectOpenCodeMemberInboxRelayUnreadMessages({ inboxMessages: rows })).toEqual([
      rows[4],
    ]);
    expect(
      selectOpenCodeMemberInboxRelayUnreadMessages({
        inboxMessages: rows,
        onlyMessageId: 'read-work-sync',
      })
    ).toEqual([rows[1]]);
  });

  it('shapes delivery decisions from existing ledger, metadata, message, and inferred fallback', () => {
    const taskRef = { teamName: 'team', taskId: 'task-1', displayId: '7' };
    const existing = ledgerRecord({
      replyRecipient: 'lead',
      actionMode: 'ask',
      source: 'manual',
      taskRefs: [taskRef],
    });

    expect(
      resolveOpenCodeMemberInboxDeliveryDecision({
        memberName: 'worker',
        message: message({
          from: 'worker',
          taskRefs: [{ teamName: 'team', taskId: 'message', displayId: 'message' }],
        }),
        existingRecord: existing,
        deliveryMetadata: {
          replyRecipient: 'metadata',
          actionMode: 'do',
          taskRefs: [{ teamName: 'team', taskId: 'metadata', displayId: 'metadata' }],
        },
        inferredTaskRefs: [{ teamName: 'team', taskId: 'inferred', displayId: 'inferred' }],
        source: 'ui-send',
      })
    ).toEqual({
      replyRecipient: 'lead',
      actionMode: 'ask',
      taskRefs: [taskRef],
      source: 'manual',
    });

    expect(
      resolveOpenCodeMemberInboxDeliveryDecision({
        memberName: 'worker',
        message: message({ from: 'worker' }),
        deliveryMetadata: {
          replyRecipient: 'metadata',
          actionMode: 'do',
        },
        inferredTaskRefs: [],
      })
    ).toMatchObject({
      replyRecipient: 'metadata',
      actionMode: 'do',
      source: 'watcher',
    });

    expect(
      resolveOpenCodeMemberInboxDeliveryDecision({
        memberName: 'worker',
        message: message({ from: 'reviewer' }),
        inferredTaskRefs: [taskRef],
        source: 'watchdog',
      })
    ).toEqual({
      replyRecipient: 'reviewer',
      actionMode: null,
      taskRefs: [taskRef],
      source: 'watchdog',
    });
  });

  it('never turns an unaddressable sender into a reply contract', () => {
    const taskRef = { teamName: 'team', taskId: 'task-1', displayId: '7' };

    expect(
      resolveOpenCodeMemberInboxDeliveryDecision({
        memberName: 'worker',
        message: message({ from: 'system', taskRefs: [taskRef] }),
        inferredTaskRefs: [],
      })
    ).toMatchObject({ replyRecipient: 'system' });

    expect(
      resolveOpenCodeMemberInboxDeliveryDecision({
        memberName: 'worker',
        message: message({ from: 'system' }),
        inferredTaskRefs: [],
      })
    ).toMatchObject({ replyRecipient: 'user' });

    expect(
      resolveOpenCodeMemberInboxDeliveryDecision({
        memberName: 'worker',
        message: message({ from: '' }),
        inferredTaskRefs: [],
      })
    ).toMatchObject({ replyRecipient: 'user' });
  });

  // A task notice from an unaddressable sender that names its task only in the
  // message text carries inferred references instead of structured taskRefs. It
  // is the same notice, so it must be delivered as informational: classifying it
  // as a user reply contract made the runtime demand a visible message_send to
  // the human user for an automated notice nobody could answer.
  it('classifies an inferred task-reference notice from an unaddressable sender as informational', () => {
    const inferred = { teamName: 'team', taskId: 'task-1', displayId: '7' };

    const emptySender = resolveOpenCodeMemberInboxDeliveryDecision({
      memberName: 'worker',
      message: message({ from: '', text: 'Dependency resolved for #7.' }),
      inferredTaskRefs: [inferred],
    });
    expect(emptySender).toEqual({
      replyRecipient: 'system',
      actionMode: null,
      taskRefs: [inferred],
      source: 'watcher',
    });
    expect(isOpenCodeReplyOptionalDeliveryContract(emptySender.replyRecipient)).toBe(true);

    expect(
      resolveOpenCodeMemberInboxDeliveryDecision({
        memberName: 'worker',
        message: message({ from: 'system', text: 'Dependency resolved for #7.' }),
        inferredTaskRefs: [inferred],
      })
    ).toMatchObject({ replyRecipient: 'system', taskRefs: [inferred] });

    // Negative controls: inferred references alone never make a delivery
    // informational. An addressable sender stays the reply recipient — a lead
    // question about a task is still owed a visible answer — and an
    // unaddressable sender without any task reference still falls back to
    // "user" so the message stays answerable.
    expect(
      resolveOpenCodeMemberInboxDeliveryDecision({
        memberName: 'worker',
        message: message({ from: 'alice', text: 'Can you take #7?' }),
        inferredTaskRefs: [inferred],
      })
    ).toMatchObject({ replyRecipient: 'alice', taskRefs: [inferred] });

    const leadSender = resolveOpenCodeMemberInboxDeliveryDecision({
      memberName: 'worker',
      message: message({ from: 'team-lead', text: 'What is the state of #7?' }),
      inferredTaskRefs: [inferred],
    });
    expect(leadSender).toMatchObject({ replyRecipient: 'team-lead', taskRefs: [inferred] });
    expect(isOpenCodeReplyOptionalDeliveryContract(leadSender.replyRecipient)).toBe(false);

    expect(
      resolveOpenCodeMemberInboxDeliveryDecision({
        memberName: 'worker',
        message: message({ from: 'system' }),
        inferredTaskRefs: [],
      })
    ).toMatchObject({ replyRecipient: 'user' });
  });

  it('marks system notifications as informational deliveries regardless of sender', () => {
    expect(
      resolveOpenCodeMemberInboxDeliveryDecision({
        memberName: 'worker',
        message: message({ from: 'lead', source: 'system_notification' }),
        inferredTaskRefs: [],
      })
    ).toMatchObject({ replyRecipient: 'system' });

    expect(
      resolveOpenCodeMemberInboxDeliveryDecision({
        memberName: 'worker',
        message: message({ from: 'system', source: 'system_notification' }),
        inferredTaskRefs: [],
      })
    ).toMatchObject({ replyRecipient: 'system' });

    const existing = ledgerRecord({ replyRecipient: 'lead' });
    expect(
      resolveOpenCodeMemberInboxDeliveryDecision({
        memberName: 'worker',
        message: message({ from: 'system', source: 'system_notification' }),
        existingRecord: existing,
        inferredTaskRefs: [],
      })
    ).toMatchObject({ replyRecipient: 'lead' });
  });

  // Negative control: the taskRefs rule only makes a notice informational when
  // the sender is unaddressable. A real teammate that happens to attach task
  // references is still owed an answer, and its name must stay the recipient.
  it('keeps an addressable teammate with taskRefs on a reply contract', () => {
    const taskRef = { teamName: 'team', taskId: 'task-1', displayId: '7' };

    expect(
      resolveOpenCodeMemberInboxDeliveryDecision({
        memberName: 'worker',
        message: message({ from: 'alice', taskRefs: [taskRef] }),
        inferredTaskRefs: [],
      })
    ).toMatchObject({ replyRecipient: 'alice' });

    expect(
      resolveOpenCodeMemberInboxDeliveryDecision({
        memberName: 'worker',
        message: message({ from: 'user', taskRefs: [taskRef] }),
        inferredTaskRefs: [],
      })
    ).toMatchObject({ replyRecipient: 'user' });
  });

  // Startup inbox backfill (#534): the task watch registry replays every scoped
  // inbox file when the app starts. A row that was already read in an earlier
  // run has been answered; re-delivering it spends a full model turn on a
  // message the member has already handled.
  it('never re-delivers an already-read row replayed by the startup inbox backfill', async () => {
    const backfilled = [message({ messageId: 'backfilled-read', read: true })];
    const deliverOpenCodeMemberMessage = vi.fn();

    expect(selectOpenCodeMemberInboxRelayUnreadMessages({ inboxMessages: backfilled })).toEqual([]);

    const result = await relayOpenCodeMemberInboxMessagesWithPorts(
      {
        teamName: 'team',
        memberName: 'worker',
        relayKey: 'team/worker',
      },
      createRelayPorts({
        readInboxMessages: vi.fn().mockResolvedValue(backfilled),
        deliverOpenCodeMemberMessage,
      })
    );

    expect(deliverOpenCodeMemberMessage).not.toHaveBeenCalled();
    expect(result).toMatchObject({ attempted: 0, delivered: 0, relayed: 0, failed: 0 });
  });

  it('delivers an unread backfilled row exactly once and not again on the next startup', async () => {
    const unread = message({ messageId: 'backfilled-unread' });
    const deliverOpenCodeMemberMessage = vi.fn().mockResolvedValue({ delivered: true });
    const markInboxMessagesRead = vi.fn().mockResolvedValue(undefined);

    const firstStartup = await relayOpenCodeMemberInboxMessagesWithPorts(
      {
        teamName: 'team',
        memberName: 'worker',
        relayKey: 'team/worker',
      },
      createRelayPorts({
        readInboxMessages: vi.fn().mockResolvedValue([unread]),
        deliverOpenCodeMemberMessage,
        markInboxMessagesRead,
      })
    );

    expect(firstStartup).toMatchObject({ attempted: 1, delivered: 1, relayed: 1 });
    expect(deliverOpenCodeMemberMessage).toHaveBeenCalledTimes(1);
    expect(markInboxMessagesRead).toHaveBeenCalledWith('team', 'worker', [unread]);

    const secondStartup = await relayOpenCodeMemberInboxMessagesWithPorts(
      {
        teamName: 'team',
        memberName: 'worker',
        relayKey: 'team/worker',
      },
      createRelayPorts({
        readInboxMessages: vi.fn().mockResolvedValue([{ ...unread, read: true }]),
        deliverOpenCodeMemberMessage,
        markInboxMessagesRead,
      })
    );

    expect(secondStartup).toMatchObject({ attempted: 0, delivered: 0, relayed: 0 });
    expect(deliverOpenCodeMemberMessage).toHaveBeenCalledTimes(1);
  });

  it('turns attachment payload failures into terminal ledger records and relay results', async () => {
    const markedAt = '2026-01-01T00:00:00.000Z';
    const pending = ledgerRecord({ id: 'pending-record', createdAt: markedAt });
    const failed = ledgerRecord({ id: 'failed-record', status: 'failed_terminal' });
    const ensurePending = vi.fn().mockResolvedValue(pending);
    const markFailedTerminal = vi.fn().mockResolvedValue(failed);
    const logPromptDeliveryEvent = vi.fn();

    const result = await handleOpenCodeInboxAttachmentFailure({
      teamName: 'team',
      canonicalMemberName: 'worker',
      laneId: 'lane-worker',
      message: message({
        attachments: [
          { id: 'attachment-1', filename: 'screen.png', mimeType: 'image/png', size: 128 },
        ],
      }),
      decision: {
        replyRecipient: 'user',
        actionMode: null,
        taskRefs: [{ teamName: 'team', taskId: 'task-1', displayId: '7' }],
        source: 'watcher',
      },
      attachmentPayloads: {
        ok: false,
        reason: 'opencode_inbox_attachment_payload_unavailable: attachment-1',
        diagnostics: ['opencode_inbox_attachment_payload_unavailable: attachment-1'],
      },
      ports: {
        ledger: { ensurePending } as unknown as OpenCodePromptDeliveryLedgerStore,
        resolveCurrentOpenCodeRuntimeRunId: vi.fn().mockResolvedValue('run-1'),
        markFailedTerminal,
        logPromptDeliveryEvent,
        nowIso: () => markedAt,
        getErrorMessage: (error) => String(error),
      },
    });

    expect(ensurePending).toHaveBeenCalledWith(
      expect.objectContaining({
        teamName: 'team',
        memberName: 'worker',
        laneId: 'lane-worker',
        runId: 'run-1',
        inboxMessageId: 'message-1',
        payloadHash: expect.stringMatching(/^sha256:/),
      })
    );
    expect(markFailedTerminal).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'pending-record',
        reason: 'opencode_inbox_attachment_payload_unavailable: attachment-1',
        eventContext: { attachmentPayloadUnavailable: true },
      })
    );
    expect(logPromptDeliveryEvent).toHaveBeenCalledWith(
      'opencode_prompt_delivery_ledger_created',
      pending
    );
    expect(result).toMatchObject({
      failed: 1,
      lastDelivery: {
        delivered: false,
        accepted: false,
        ledgerStatus: 'failed_terminal',
        ledgerRecordId: 'failed-record',
      },
      diagnostics: ['opencode_inbox_attachment_payload_unavailable: attachment-1'],
    });
  });

  it('surfaces accepted terminal failures instead of projecting them as pending', () => {
    expect(
      projectOpenCodeInboxDeliveryFailure({
        delivery: {
          delivered: false,
          accepted: true,
          ledgerStatus: 'failed_terminal',
          reason: 'idle_without_required_reply',
        },
        suppressRuntimeInactiveWarning: false,
      })
    ).toMatchObject({ result: { failed: 1 }, shouldLogWarning: true });
  });

  it('projects delivery failures without warning for pending acceptance or suppressed runtime inactive', () => {
    expect(
      projectOpenCodeInboxDeliveryFailure({
        delivery: {
          delivered: false,
          accepted: true,
          reason: 'opencode_delivery_response_pending',
        },
        suppressRuntimeInactiveWarning: false,
      })
    ).toMatchObject({
      result: {
        failed: 0,
        diagnostics: ['opencode_delivery_response_pending'],
      },
      shouldLogWarning: false,
    });

    expect(
      projectOpenCodeInboxDeliveryFailure({
        delivery: {
          delivered: false,
          reason: 'opencode_runtime_not_active',
        },
        suppressRuntimeInactiveWarning: true,
      })
    ).toMatchObject({
      result: {
        failed: 1,
        diagnostics: ['opencode_runtime_not_active'],
      },
      shouldLogWarning: false,
    });

    expect(
      projectOpenCodeInboxDeliveryFailure({
        delivery: {
          delivered: false,
          reason: 'opencode_runtime_not_active',
        },
        suppressRuntimeInactiveWarning: false,
      }).shouldLogWarning
    ).toBe(true);
  });

  it('logs a delivery deferred until bootstrap check-in without a relay failure warning', async () => {
    const deferredDelivery = {
      delivered: false,
      reason: 'opencode_runtime_not_active',
      deferredUntilBootstrap: true as const,
      diagnostics: [
        'OpenCode runtime bootstrap is not confirmed for worker. Message was saved and will be retried after runtime check-in.',
      ],
    };
    const ports = createRelayPorts({
      readInboxMessages: vi.fn().mockResolvedValue([message()]),
      deliverOpenCodeMemberMessage: vi.fn().mockResolvedValue(deferredDelivery),
    });

    const result = await relayOpenCodeMemberInboxMessagesWithPorts(
      { teamName: 'team', memberName: 'worker', relayKey: 'deferred-until-bootstrap' },
      ports
    );

    expect(ports.logWarning).not.toHaveBeenCalled();
    expect(ports.logDiagnostic).toHaveBeenCalledTimes(1);
    expect(ports.logDiagnostic).toHaveBeenCalledWith(
      '[team] OpenCode inbox relay deferred until runtime check-in for worker/message-1: opencode_runtime_not_active'
    );
    expect(ports.markInboxMessagesRead).not.toHaveBeenCalled();
    expect(result).toMatchObject({ delivered: 0, failed: 1, lastDelivery: deferredDelivery });
    expect(result.diagnostics).toEqual(deferredDelivery.diagnostics);
  });

  it.each([
    ['a stopped or missing lane', undefined],
    [
      'a lane index without runtime evidence',
      [
        'OpenCode runtime bootstrap evidence is not ready for worker. Message was saved and will be retried after runtime check-in.',
      ],
    ],
  ])('still warns when OpenCode runtime is not active for %s', async (_case, diagnostics) => {
    const ports = createRelayPorts({
      readInboxMessages: vi.fn().mockResolvedValue([message()]),
      deliverOpenCodeMemberMessage: vi.fn().mockResolvedValue({
        delivered: false,
        reason: 'opencode_runtime_not_active',
        ...(diagnostics ? { diagnostics } : {}),
      }),
    });

    await relayOpenCodeMemberInboxMessagesWithPorts(
      { teamName: 'team', memberName: 'worker', relayKey: 'runtime-not-active' },
      ports
    );

    expect(ports.logWarning).toHaveBeenCalledTimes(1);
    expect(ports.logWarning).toHaveBeenCalledWith(
      '[team] OpenCode inbox relay failed for worker/message-1: opencode_runtime_not_active'
    );
    expect(ports.logDiagnostic).not.toHaveBeenCalled();
  });

  it('commits inbox reads and marks ledger commit failures when read persistence fails', async () => {
    const committed = ledgerRecord({ id: 'record-1', inboxReadCommittedAt: 'committed' });
    const failedCommit = ledgerRecord({
      id: 'record-1',
      inboxReadCommitError: 'opencode_inbox_mark_read_failed_after_delivery: disk failed',
    });
    const markInboxMessagesRead = vi.fn().mockResolvedValue(undefined);
    const markInboxReadCommitted = vi.fn().mockResolvedValue(committed);
    const markInboxReadCommitFailed = vi.fn().mockResolvedValue(failedCommit);
    const logPromptDeliveryEvent = vi.fn();
    const ledger = {
      markInboxReadCommitted,
      markInboxReadCommitFailed,
    } as unknown as OpenCodePromptDeliveryLedgerStore;
    const createOpenCodePromptDeliveryLedger = vi.fn(() => ledger);

    await expect(
      commitOpenCodeInboxRelayReadAfterDelivery({
        teamName: 'team',
        memberName: 'worker',
        message: message(),
        delivery: { delivered: true, ledgerRecordId: 'record-1', laneId: 'lane-worker' },
        ports: {
          markInboxMessagesRead,
          createOpenCodePromptDeliveryLedger,
          logPromptDeliveryEvent,
          nowIso: () => '2026-01-01T00:00:01.000Z',
          getErrorMessage: (error) => String(error),
        },
      })
    ).resolves.toEqual({ ok: true });
    expect(markInboxReadCommitted).toHaveBeenCalledWith({
      id: 'record-1',
      committedAt: '2026-01-01T00:00:01.000Z',
    });

    markInboxMessagesRead.mockRejectedValueOnce(new Error('disk failed'));
    await expect(
      commitOpenCodeInboxRelayReadAfterDelivery({
        teamName: 'team',
        memberName: 'worker',
        message: message(),
        delivery: { delivered: true, ledgerRecordId: 'record-1', laneId: 'lane-worker' },
        ports: {
          markInboxMessagesRead,
          createOpenCodePromptDeliveryLedger,
          logPromptDeliveryEvent,
          nowIso: () => '2026-01-01T00:00:02.000Z',
          getErrorMessage: (error) => (error instanceof Error ? error.message : String(error)),
        },
      })
    ).resolves.toMatchObject({
      ok: false,
      diagnostic: 'opencode_inbox_mark_read_failed_after_delivery: disk failed',
      result: {
        failed: 1,
        lastDelivery: {
          delivered: false,
          reason: 'opencode_inbox_mark_read_failed_after_delivery',
        },
      },
    });
    expect(markInboxReadCommitFailed).toHaveBeenCalledWith({
      id: 'record-1',
      error: 'opencode_inbox_mark_read_failed_after_delivery: disk failed',
      failedAt: '2026-01-01T00:00:02.000Z',
    });
  });
});
