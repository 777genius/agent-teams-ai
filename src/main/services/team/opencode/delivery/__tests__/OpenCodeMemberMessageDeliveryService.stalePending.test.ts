import { mkdtemp, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  type OpenCodeMemberLaneIdentity,
  type OpenCodeMemberMessageDeliveryInput,
  type OpenCodeMemberMessageDeliveryServiceDependencies,
} from '../OpenCodeMemberMessageDeliveryPorts';
import { OpenCodeMemberMessageDeliveryService } from '../OpenCodeMemberMessageDeliveryService';
import {
  createOpenCodePromptDeliveryLedgerStore,
  hashOpenCodePromptDeliveryPayload,
  type OpenCodePromptDeliveryLedgerRecord,
  type OpenCodePromptDeliveryLedgerStore,
} from '../OpenCodePromptDeliveryLedger';
import { isOpenCodeDeliveryResponseReadCommitAllowed } from '../OpenCodePromptDeliveryReadCommitPolicy';
import {
  isOpenCodePromptDeliveryStalePending,
  OPENCODE_LEAD_PLAIN_TEXT_TURN_END_REASON,
  OPENCODE_STALE_PENDING_POLICY_CONFIG,
  OPENCODE_STALE_PENDING_TERMINAL_REASON,
  type OpenCodeStalePendingPolicyConfig,
} from '../OpenCodePromptDeliveryStalePendingPolicy';
import {
  OpenCodePromptDeliveryWatchdogCoordinator,
  type OpenCodePromptDeliveryWatchdogCoordinatorPorts,
} from '../OpenCodePromptDeliveryWatchdogCoordinator';
import { decideOpenCodeRuntimeDeliveryAdvisory } from '../OpenCodeRuntimeDeliveryAdvisoryPolicy';

import type { OpenCodeTeamRuntimeMessageResult } from '../../../runtime';
import type { OpenCodeDeliveryResponseObservation } from '../../bridge/OpenCodeBridgeCommandContract';
import type { OpenCodeMemberContextUsageProbe } from '../OpenCodeStalePendingObservationSignals';

/** The read-commit input the delivery service actually hands to this port. */
type ReadCommitPortInput = Parameters<
  OpenCodeMemberMessageDeliveryServiceDependencies['isOpenCodeDeliveryResponseReadCommitAllowed']
>[0];

const PRIMARY_LANE: OpenCodeMemberLaneIdentity = {
  laneId: 'primary',
  laneKind: 'primary',
  laneOwnerProviderId: 'opencode',
};

const TEAM = 'reportteam';
const LEAD = 'team-lead';
const BUSY = 'OpenCode session status busy';
const TREATED_IDLE =
  'OpenCode session status was busy but transcript has a completed assistant response for the latest user message; treating session as idle';

function minutesAgoIso(minutes: number): string {
  return new Date(Date.now() - minutes * 60_000).toISOString();
}

function pendingObservation(
  overrides: Partial<OpenCodeDeliveryResponseObservation> = {}
): OpenCodeDeliveryResponseObservation {
  return {
    state: 'pending',
    deliveredUserMessageId: 'msg_prompt',
    assistantMessageId: 'msg_assistant',
    toolCallNames: ['glob'],
    visibleMessageToolCallId: null,
    visibleReplyMessageId: null,
    visibleReplyCorrelation: null,
    latestAssistantPreview: null,
    reason: 'assistant_response_pending',
    ...overrides,
  };
}

function observedResult(input: {
  observation: OpenCodeDeliveryResponseObservation;
  diagnostics: string[];
}): OpenCodeTeamRuntimeMessageResult {
  return {
    ok: true,
    providerId: 'opencode',
    memberName: LEAD,
    sessionId: 'ses_1',
    runtimePromptMessageId: 'msg_prompt',
    responseObservation: input.observation,
    diagnostics: input.diagnostics,
  };
}

function acceptedSendResult(): OpenCodeTeamRuntimeMessageResult {
  return {
    ok: true,
    providerId: 'opencode',
    memberName: LEAD,
    sessionId: 'ses_1',
    runtimePromptMessageId: 'msg_prompt_new',
    responseObservation: pendingObservation({
      deliveredUserMessageId: 'msg_prompt_new',
      assistantMessageId: null,
      toolCallNames: [],
    }),
    diagnostics: [BUSY],
  };
}

const taskCommentNotification: OpenCodeMemberMessageDeliveryInput = {
  memberName: LEAD,
  text: 'Task comment: Scribe finished the report section.',
  messageId: 'task-comment-forward:reportteam:1',
  replyRecipient: 'system',
  messageKind: 'task_comment_notification',
  source: 'watcher',
  inboxTimestamp: minutesAgoIso(32),
};

const userMessage: OpenCodeMemberMessageDeliveryInput = {
  memberName: LEAD,
  text: 'Please wrap up and send ALL DONE.',
  messageId: 'user-2',
  replyRecipient: 'user',
  actionMode: 'delegate',
  messageKind: 'default',
  source: 'watcher',
  inboxTimestamp: minutesAgoIso(0),
};

/** Seed an accepted/pending record exactly like the live stuck ledger row. */
async function seedAcceptedPendingRecord(
  ledger: OpenCodePromptDeliveryLedgerStore,
  input: OpenCodeMemberMessageDeliveryInput,
  options: { ageMinutes: number; assistantMessageId?: string | null; toolCallNames?: string[] }
): Promise<OpenCodePromptDeliveryLedgerRecord> {
  const at = minutesAgoIso(options.ageMinutes);
  const created = await ledger.ensurePending({
    teamName: TEAM,
    memberName: LEAD,
    laneId: PRIMARY_LANE.laneId,
    runId: 'run-1',
    inboxMessageId: input.messageId!,
    groupChatId: input.groupChatId,
    inboxTimestamp: input.inboxTimestamp ?? at,
    source: input.source ?? 'watcher',
    replyRecipient: input.replyRecipient ?? 'user',
    actionMode: input.actionMode ?? null,
    messageKind: input.messageKind ?? null,
    workSyncIntent: input.workSyncIntent,
    taskRefs: input.taskRefs ?? [],
    payloadHash: hashOpenCodePromptDeliveryPayload({
      text: input.text,
      replyRecipient: input.replyRecipient ?? 'user',
      actionMode: input.actionMode ?? null,
      taskRefs: input.taskRefs ?? [],
      attachments: input.attachments,
      source: input.source,
      groupChatId: input.groupChatId,
      groupRunKey: input.groupRunKey,
    }),
    now: at,
  });
  return await ledger.applyDeliveryResult({
    id: created.id,
    accepted: true,
    attempted: true,
    responseObservation: pendingObservation({
      assistantMessageId:
        options.assistantMessageId === undefined ? 'msg_assistant' : options.assistantMessageId,
      toolCallNames: options.toolCallNames ?? ['glob'],
    }),
    sessionId: 'ses_1',
    runtimePromptMessageId: 'msg_prompt',
    deliveryAttemptId: `${created.id}:1`,
    diagnostics: [BUSY],
    reason: 'assistant_response_pending',
    now: at,
  });
}

interface Harness {
  service: OpenCodeMemberMessageDeliveryService;
  ledger: OpenCodePromptDeliveryLedgerStore;
  observe: ReturnType<typeof vi.fn>;
  send: ReturnType<typeof vi.fn>;
  followUpSchedule: ReturnType<typeof vi.fn>;
  scheduleWatchdog: ReturnType<typeof vi.fn>;
  notify: ReturnType<typeof vi.fn>;
  logEvent: ReturnType<typeof vi.fn>;
}

function createHarness(input: {
  ledgerDir: string;
  runtimeRunId?: () => string;
  observe?: () => Promise<OpenCodeTeamRuntimeMessageResult>;
  send?: () => Promise<OpenCodeTeamRuntimeMessageResult>;
  /** Defaults to the windows the production composition wires in. */
  stalePendingConfig?: OpenCodeStalePendingPolicyConfig;
  beforeRead?: (
    readInput: ReadCommitPortInput,
    ledger: OpenCodePromptDeliveryLedgerStore
  ) => Promise<void>;
  readOpenCodeMemberContextUsage?: OpenCodeMemberContextUsageProbe;
}): Harness {
  const ledger = createOpenCodePromptDeliveryLedgerStore({
    filePath: join(input.ledgerDir, 'primary.json'),
  });
  const observe = vi.fn(async () => {
    if (!input.observe) throw new Error('observe not expected');
    return await input.observe();
  });
  const send = vi.fn(async () => {
    if (!input.send) throw new Error('send not expected');
    return await input.send();
  });
  const passthroughProof = vi.fn(async ({ ledgerRecord }: { ledgerRecord: unknown }) => ({
    ledgerRecord,
    visibleReply: null,
  }));
  const followUpSchedule = vi.fn(
    async ({ ledgerRecord }: { ledgerRecord: OpenCodePromptDeliveryLedgerRecord }) => ledgerRecord
  );
  const scheduleWatchdog = vi.fn();
  const notify = vi.fn();
  const logEvent = vi.fn();
  const deps: OpenCodeMemberMessageDeliveryServiceDependencies = {
    getOpenCodeRuntimeMessageAdapter: vi.fn(
      () => ({ sendMessageToMember: send, observeMessageDelivery: observe }) as never
    ),
    readOpenCodeMemberDirectory: vi.fn(async () => ({
      config: { name: TEAM, projectPath: input.ledgerDir, members: [] } as never,
      teamMeta: null,
      metaMembers: [{ name: LEAD, providerId: 'opencode' as const }],
    })),
    resolveOpenCodeMemberIdentityFromDirectory: vi.fn(() => ({
      ok: true as const,
      canonicalMemberName: LEAD,
      laneId: PRIMARY_LANE.laneId,
      laneIdentity: PRIMARY_LANE,
      metaMember: { name: LEAD, providerId: 'opencode' as const },
      memberRuntimeCwd: input.ledgerDir,
    })),
    // Left undefined unless a test wires it, exactly like production today.
    readOpenCodeMemberContextUsage: input.readOpenCodeMemberContextUsage,
    isMemberLifecycleOperationActive: () => false,
    stoppingSecondaryRuntimeTeams: { has: () => false },
    readPersistedTeamProjectPath: vi.fn(() => input.ledgerDir),
    resolveDeliverableTrackedRuntimeRunId: vi.fn(() => input.runtimeRunId?.() ?? 'run-1'),
    runs: { get: vi.fn(() => ({ mixedSecondaryLanes: [] })) },
    getCurrentOpenCodeRuntimeRunId: vi.fn(() => input.runtimeRunId?.() ?? 'run-1'),
    resolveCurrentOpenCodeRuntimeRunId: vi.fn(async () => input.runtimeRunId?.() ?? 'run-1'),
    isOpenCodeRuntimeLaneIndexActive: vi.fn(async () => true),
    tryRecoverOpenCodeRuntimeLaneBeforeDelivery: vi.fn(async () => false),
    tryRecoverOpenCodeRuntimeLaneFromCommittedSessionBeforeDelivery: vi.fn(async () => false),
    deleteSecondaryRuntimeRun: vi.fn(),
    cleanupStoppedTeamOpenCodeRuntimeLanesInBackground: vi.fn(),
    findDeliverableOpenCodeRuntimeBootstrapSessionEvidence: vi.fn(
      async () => ({ appMcpTransportHash: 'hash' }) as never
    ),
    getOpenCodeAppMcpTransportMismatchDiagnostic: vi.fn(() => null),
    stampOpenCodeAppMcpTransportEvidenceIfMissing: vi.fn(async () => undefined),
    resolveControlApiBaseUrl: vi.fn(async () => null),
    sendOpenCodeMemberMessageToRuntimeSerialized: vi.fn(
      async ({ send: run }: { send: () => Promise<OpenCodeTeamRuntimeMessageResult> }) =>
        await run()
    ),
    rememberOpenCodeRuntimePidFromBridge: vi.fn(async () => undefined),
    maybeSyncOpenCodeRuntimePermissionsAfterDelivery: vi.fn(async () => undefined),
    isLegacyOpenCodeMemberWorkSyncReadCommitAllowed: vi.fn(async () => true),
    createOpenCodePromptDeliveryLedger: vi.fn(() => ledger),
    openCodeVisibleReplyProofService: {
      applyDestinationProof: passthroughProof as never,
      materializePlainTextReplyIfNeeded: passthroughProof as never,
      findByRelayOfMessageId: vi.fn(async () => null),
    },
    openCodePromptDeliveryWatchdogScheduler: { isEnabled: () => true },
    openCodePromptDeliveryFollowUpPolicy: { schedule: followUpSchedule },
    openCodeStalePendingPolicyConfig:
      input.stalePendingConfig ?? OPENCODE_STALE_PENDING_POLICY_CONFIG,
    // Real read-commit semantics: plain-text settles non-user messages only.
    isOpenCodeDeliveryResponseReadCommitAllowed: vi.fn(async (readInput: ReadCommitPortInput) => {
      await input.beforeRead?.(readInput, ledger);
      return isOpenCodeDeliveryResponseReadCommitAllowed({
        ...readInput,
        hasAcceptedMemberWorkSyncReport: async () => false,
        taskRefsIncludeAll: () => true,
      });
    }),
    getOpenCodeDeliveryPendingReason: vi.fn(() => 'assistant_response_pending'),
    markOpenCodeAcceptedDeliveryMissingPromptProofForRetry: vi.fn(
      async ({ ledgerRecord }: { ledgerRecord: OpenCodePromptDeliveryLedgerRecord }) => ledgerRecord
    ),
    scheduleOpenCodePromptDeliveryWatchdog: scheduleWatchdog,
    logOpenCodePromptDeliveryEvent: logEvent,
    requeueOpenCodeRuntimeManifestWatermarkDeliveryIfNeeded: vi.fn(
      async ({ ledgerRecord }: { ledgerRecord: OpenCodePromptDeliveryLedgerRecord }) => ledgerRecord
    ),
    emitOpenCodePromptDeliveryTaskLogChange: vi.fn(),
    notifyOpenCodeLeadTurnActivity: notify as never,
    observeOpenCodeDirectUserDeliveryInlineIfNeeded: vi.fn(
      async ({ ledgerRecord }: { ledgerRecord: OpenCodePromptDeliveryLedgerRecord }) => ({
        ledgerRecord,
        visibleReply: null,
      })
    ),
  };
  return {
    service: new OpenCodeMemberMessageDeliveryService(deps),
    ledger,
    observe,
    send,
    followUpSchedule,
    scheduleWatchdog,
    notify,
    logEvent,
  };
}

describe('OpenCodeMemberMessageDeliveryService stale-pending guard', () => {
  let ledgerDir: string;

  beforeEach(async () => {
    ledgerDir = await mkdtemp(join(tmpdir(), 'opencode-stale-pending-'));
  });

  afterEach(async () => {
    await rm(ledgerDir, { recursive: true, force: true });
  });

  it('releases a queued peer challenge after the preceding ACK has an exact completed silent child', async () => {
    const ack = {
      memberName: LEAD,
      text: 'ACK:alice-nonce',
      messageId: 'peer-ack',
      replyRecipient: 'bob',
      source: 'watcher' as const,
    };
    const challenge = { ...ack, text: 'CHALLENGE:bob-nonce', messageId: 'peer-challenge' };
    const harness = createHarness({
      ledgerDir,
      observe: async () =>
        observedResult({
          diagnostics: [],
          observation: pendingObservation({
            state: 'empty_assistant_turn',
            toolCallNames: [],
            reason: 'assistant_child_completed_without_visible_or_meaningful_response',
          }),
        }),
      send: async () => acceptedSendResult(),
    });
    const accepted = await seedAcceptedPendingRecord(harness.ledger, ack, {
      ageMinutes: 1,
      assistantMessageId: null,
      toolCallNames: [],
    });
    const queued = await harness.service.deliver(TEAM, challenge);
    expect(queued.queuedBehindMessageId).toBe(ack.messageId);
    expect(
      await harness.ledger.getByInboxMessage({
        teamName: TEAM,
        memberName: LEAD,
        laneId: PRIMARY_LANE.laneId,
        inboxMessageId: challenge.messageId,
      })
    ).toBeNull();
    expect(harness.send).not.toHaveBeenCalled();

    const consumed = await harness.service.deliver(TEAM, ack);
    expect(
      await harness.ledger.getByInboxMessage({
        teamName: TEAM,
        memberName: LEAD,
        laneId: PRIMARY_LANE.laneId,
        inboxMessageId: ack.messageId,
      })
    ).toMatchObject({
      responseState: 'empty_assistant_turn',
      lastReason: 'assistant_child_completed_without_visible_or_meaningful_response',
      deliveredUserMessageId: 'msg_prompt',
      observedAssistantMessageId: 'msg_assistant',
      observedToolCallNames: [],
    });
    expect(consumed).toMatchObject({ accepted: true, responsePending: false });
    await harness.ledger.markInboxReadCommitted({
      id: accepted.id,
      committedAt: new Date().toISOString(),
    });
    // A later watchdog pass may revisit the consumed record. Its durable proof
    // must settle it without submitting another prompt or observing the model.
    expect(await harness.service.deliver(TEAM, ack)).toMatchObject({
      accepted: true,
      responsePending: false,
    });
    expect(harness.observe).toHaveBeenCalledTimes(1);
    expect(harness.send).not.toHaveBeenCalled();
    const next = await harness.service.deliver(TEAM, challenge);
    expect(next.queuedBehindMessageId).toBeUndefined();
    expect(next).toMatchObject({ accepted: true, responsePending: true });
    expect(harness.send).toHaveBeenCalledTimes(1);
    expect(harness.observe).toHaveBeenCalledTimes(1);
    expect(
      await harness.ledger.getByInboxMessage({
        teamName: TEAM,
        memberName: LEAD,
        laneId: PRIMARY_LANE.laneId,
        inboxMessageId: challenge.messageId,
      })
    ).toMatchObject({
      inboxMessageId: challenge.messageId,
      runtimePromptMessageId: 'msg_prompt_new',
    });
  });

  it('settles a lead non-user delivery as a plain-text turn end when the bridge keeps answering pending but idle', async () => {
    const harness = createHarness({
      ledgerDir,
      observe: async () =>
        observedResult({ observation: pendingObservation(), diagnostics: [BUSY, TREATED_IDLE] }),
    });
    // Fresh record: the plain-text turn-end rule does not need the stale window.
    await seedAcceptedPendingRecord(harness.ledger, taskCommentNotification, { ageMinutes: 1 });

    const delivery = await harness.service.deliver(TEAM, taskCommentNotification);

    expect(harness.observe).toHaveBeenCalledTimes(1);
    expect(harness.send).not.toHaveBeenCalled();
    expect(delivery).toMatchObject({
      delivered: true,
      accepted: true,
      responsePending: false,
      ledgerStatus: 'responded',
      responseState: 'responded_plain_text',
    });
    const [record] = await harness.ledger.list();
    expect(record).toMatchObject({
      status: 'responded',
      responseState: 'responded_plain_text',
      lastReason: OPENCODE_LEAD_PLAIN_TEXT_TURN_END_REASON,
      observedAssistantMessageId: 'msg_assistant',
    });
    expect(harness.followUpSchedule).not.toHaveBeenCalled();
    // This observation carries the raw busy line, so the lane reports the turn
    // as live first and idle only once the record settles. Before the raw line
    // took precedence the same observation read as idle and no `active` sample
    // was reported at all; the settlement itself is unchanged, and `idle` is
    // still the last thing the lane says.
    const notifiedStates = harness.notify.mock.calls.map(
      (call) => (call[0] as { state: string }).state
    );
    expect(notifiedStates).toEqual(['active', 'idle']);
  });

  it('keeps a fresh busy non-user delivery pending (normal observe follow-up)', async () => {
    const harness = createHarness({
      ledgerDir,
      observe: async () =>
        observedResult({ observation: pendingObservation(), diagnostics: [BUSY] }),
    });
    await seedAcceptedPendingRecord(harness.ledger, taskCommentNotification, { ageMinutes: 1 });

    const delivery = await harness.service.deliver(TEAM, taskCommentNotification);

    expect(delivery).toMatchObject({ accepted: true, responsePending: true });
    expect(harness.followUpSchedule).toHaveBeenCalledTimes(1);
    expect(harness.followUpSchedule.mock.calls[0]?.[0]).toMatchObject({ retry: false });
    const [record] = await harness.ledger.list();
    expect(record?.status).toBe('accepted');
  });

  it('keeps a fresh non-user delivery pending when the bridge reports no session activity', async () => {
    // The observation says `pending` with an assistant message - the state of a
    // turn whose tool calls are still running - and the bridge said nothing
    // about the session. That is not a turn end, so nothing is settled.
    const harness = createHarness({
      ledgerDir,
      observe: async () => observedResult({ observation: pendingObservation(), diagnostics: [] }),
    });
    await seedAcceptedPendingRecord(harness.ledger, taskCommentNotification, { ageMinutes: 1 });

    const delivery = await harness.service.deliver(TEAM, taskCommentNotification);

    expect(delivery).toMatchObject({ accepted: true, responsePending: true });
    expect(harness.followUpSchedule).toHaveBeenCalledTimes(1);
    const [record] = await harness.ledger.list();
    expect(record).toMatchObject({ status: 'accepted', responseState: 'pending' });
    expect(harness.logEvent).not.toHaveBeenCalledWith(
      'opencode_prompt_delivery_response_observed',
      expect.anything(),
      expect.objectContaining({ stalePendingSettledAsPlainText: true })
    );
  });

  it('keeps observing a stale non-user delivery while the session is still busy', async () => {
    const harness = createHarness({
      ledgerDir,
      observe: async () =>
        observedResult({
          observation: pendingObservation({ assistantMessageId: null, toolCallNames: [] }),
          diagnostics: [BUSY],
        }),
    });
    await seedAcceptedPendingRecord(harness.ledger, taskCommentNotification, {
      ageMinutes: 10,
      assistantMessageId: null,
    });

    const delivery = await harness.service.deliver(TEAM, taskCommentNotification);

    expect(delivery).toMatchObject({ accepted: true, responsePending: true });
    expect(harness.followUpSchedule).toHaveBeenCalledTimes(1);
    expect(harness.followUpSchedule.mock.calls[0]?.[0]).toMatchObject({ retry: false });
    expect(harness.logEvent).not.toHaveBeenCalledWith(
      'opencode_prompt_delivery_terminal_failure',
      expect.anything(),
      expect.anything()
    );
    const [record] = await harness.ledger.list();
    expect(record?.status).toBe('accepted');
  });

  it('frees the lane when the provider was unreachable and the turn ended on that error', async () => {
    const refused = 'Cannot connect to API: ECONNREFUSED: Unable to connect.';
    const harness = createHarness({
      ledgerDir,
      observe: async () =>
        observedResult({
          observation: pendingObservation({
            state: 'session_error',
            toolCallNames: [],
            latestAssistantPreview: refused,
            reason: refused,
          }),
          diagnostics: [`Latest assistant message msg_assistant failed with APIError - ${refused}`],
        }),
    });
    await seedAcceptedPendingRecord(harness.ledger, userMessage, {
      ageMinutes: 1,
      toolCallNames: [],
    });

    // The first pass sees new output (the error itself) and only records it.
    await expect(harness.service.deliver(TEAM, userMessage)).resolves.toMatchObject({
      responsePending: true,
    });
    await expect(harness.service.deliver(TEAM, userMessage)).resolves.toMatchObject({
      delivered: false,
      responsePending: false,
      responseState: 'session_error',
      ledgerStatus: 'failed_terminal',
      reason: refused,
    });

    expect(harness.send).not.toHaveBeenCalled();
    const [failed] = await harness.ledger.list();
    expect(decideOpenCodeRuntimeDeliveryAdvisory({ record: failed })).toMatchObject({
      action: 'surface',
      reasonCode: 'network_error',
    });
    expect(
      await harness.ledger.getActiveForMember({
        teamName: TEAM,
        memberName: LEAD,
        laneId: 'primary',
      })
    ).toBeNull();
  });

  it.each([
    {
      kind: 'output_limit' as const,
      reason: 'OpenCode stopped the turn because the model reached its output limit.',
      reasonCode: 'output_limit_reached',
    },
    {
      kind: 'error' as const,
      reason: 'Cannot connect to API: ECONNREFUSED: Unable to connect.',
      reasonCode: 'network_error',
    },
  ])(
    'does not count a tool call as an answer when the turn was interrupted: $kind',
    async ({ kind, reason, reasonCode }) => {
      const harness = createHarness({
        ledgerDir,
        observe: async () =>
          observedResult({
            observation: pendingObservation({
              state: 'responded_non_visible_tool',
              toolCallNames: ['task_start'],
              reason: null,
              turnInterruption: { kind, assistantMessageId: 'msg_last', reason },
            }),
            diagnostics: [],
          }),
      });
      await seedAcceptedPendingRecord(harness.ledger, userMessage, {
        ageMinutes: 1,
        toolCallNames: ['task_start'],
      });

      // The first pass sees a new assistant message and only records it.
      await expect(harness.service.deliver(TEAM, userMessage)).resolves.toMatchObject({
        responsePending: true,
      });
      await expect(harness.service.deliver(TEAM, userMessage)).resolves.toMatchObject({
        delivered: false,
        responseState: 'session_error',
        ledgerStatus: 'failed_terminal',
        reason,
      });

      expect(harness.send).not.toHaveBeenCalled();
      const [failed] = await harness.ledger.list();
      const failedAtMs = Date.parse(failed.failedAt ?? '');
      const decide = (taskProgressAt: number) =>
        decideOpenCodeRuntimeDeliveryAdvisory({ record: failed, proof: { taskProgressAt } });
      expect(decide(failedAtMs - 1_000)).toMatchObject({ action: 'surface', reasonCode });
      expect(decide(failedAtMs + 1_000)).toMatchObject({ action: 'suppress' });
    }
  );

  it('marks a stale idle user prompt terminal instead of leaving it pending forever', async () => {
    const harness = createHarness({
      ledgerDir,
      observe: async () =>
        observedResult({ observation: pendingObservation(), diagnostics: [TREATED_IDLE] }),
    });
    // Past the hard cap: the prompt was accepted and acted on, which now holds a
    // silent record open, but only up to that bound.
    const staleUserPrompt: OpenCodeMemberMessageDeliveryInput = {
      ...userMessage,
      messageId: 'user-1',
      inboxTimestamp: minutesAgoIso(35),
    };
    await seedAcceptedPendingRecord(harness.ledger, staleUserPrompt, { ageMinutes: 35 });

    const delivery = await harness.service.deliver(TEAM, staleUserPrompt);

    expect(delivery).toMatchObject({
      delivered: false,
      accepted: true,
      responsePending: false,
      ledgerStatus: 'failed_terminal',
      reason: OPENCODE_STALE_PENDING_TERMINAL_REASON,
    });
    expect(harness.send).not.toHaveBeenCalled();
    const [record] = await harness.ledger.list();
    expect(record).toMatchObject({
      status: 'failed_terminal',
      lastReason: OPENCODE_STALE_PENDING_TERMINAL_REASON,
    });
    expect(harness.notify).toHaveBeenCalledWith(expect.objectContaining({ state: 'idle' }));
    expect(
      await harness.ledger.getActiveForMember({
        teamName: TEAM,
        memberName: LEAD,
        laneId: 'primary',
      })
    ).toBeNull();
  });

  it.each([
    userMessage,
    taskCommentNotification,
    {
      ...taskCommentNotification,
      messageId: 'task-start',
      messageKind: 'default' as const,
      text: 'Start working on task now. Use task_get and task_complete.',
      taskRefs: [{ taskId: 'task-1', displayId: '1', teamName: TEAM }],
    },
    {
      ...taskCommentNotification,
      messageId: 'work-sync',
      messageKind: 'member_work_sync_nudge' as const,
      workSyncIntent: 'agenda_sync' as const,
    },
  ])('preserves stale busy or unknown accepted work: $messageId', async (message) => {
    for (const diagnostics of [[BUSY], []]) {
      const harness = createHarness({
        ledgerDir,
        observe: async () => observedResult({ observation: pendingObservation(), diagnostics }),
      });
      await seedAcceptedPendingRecord(harness.ledger, message, { ageMinutes: 90 });
      const delivery = await harness.service.deliver(TEAM, message);
      expect(delivery).toMatchObject({ accepted: true, responsePending: true });
      expect(harness.send).not.toHaveBeenCalled();
      expect(harness.notify).not.toHaveBeenCalledWith(expect.objectContaining({ state: 'idle' }));
    }
  });
  it('keeps a busy user prompt alive on wall time alone when no usage probe is wired', async () => {
    const harness = createHarness({
      ledgerDir,
      observe: async () =>
        observedResult({ observation: pendingObservation(), diagnostics: [BUSY] }),
    });
    const busyUserPrompt: OpenCodeMemberMessageDeliveryInput = {
      ...userMessage,
      messageId: 'user-busy',
      inboxTimestamp: minutesAgoIso(20),
    };
    await seedAcceptedPendingRecord(harness.ledger, busyUserPrompt, { ageMinutes: 20 });

    const delivery = await harness.service.deliver(TEAM, busyUserPrompt);

    expect(delivery).toMatchObject({ accepted: true, responsePending: true });
    expect(harness.send).not.toHaveBeenCalled();
    const [record] = await harness.ledger.list();
    expect(record).toMatchObject({ status: 'accepted', lastTurnProgressAt: null });
    expect(harness.logEvent).not.toHaveBeenCalledWith(
      'opencode_prompt_delivery_terminal_failure',
      expect.anything(),
      expect.anything()
    );
  });

  it('keeps a stale record alive when the turn spend grows between observations', async () => {
    const samples = [96_000, 183_000];
    let sample = 0;
    const harness = createHarness({
      ledgerDir,
      observe: async () =>
        observedResult({ observation: pendingObservation(), diagnostics: [BUSY] }),
      readOpenCodeMemberContextUsage: async () => ({
        usedTokens: samples[Math.min(sample++, samples.length - 1)],
      }),
    });
    const stalePrompt: OpenCodeMemberMessageDeliveryInput = {
      ...userMessage,
      messageId: 'user-spending',
      inboxTimestamp: minutesAgoIso(8),
    };
    await seedAcceptedPendingRecord(harness.ledger, stalePrompt, { ageMinutes: 8 });

    await harness.service.deliver(TEAM, stalePrompt);
    const [afterBaseline] = await harness.ledger.list();
    // The first sample is a baseline, so the record is still eight minutes stale.
    expect(afterBaseline).toMatchObject({
      lastTurnProgressAt: null,
      observedTurnUsedTokens: 96_000,
    });
    expect(
      isOpenCodePromptDeliveryStalePending(
        afterBaseline,
        Date.now(),
        OPENCODE_STALE_PENDING_POLICY_CONFIG.staleAfterMs
      )
    ).toBe(true);

    await harness.service.deliver(TEAM, stalePrompt);
    const [afterGrowth] = await harness.ledger.list();
    expect(afterGrowth?.observedTurnUsedTokens).toBe(183_000);
    expect(afterGrowth?.lastTurnProgressAt).toBeTruthy();
    expect(
      isOpenCodePromptDeliveryStalePending(
        afterGrowth,
        Date.now(),
        OPENCODE_STALE_PENDING_POLICY_CONFIG.staleAfterMs
      )
    ).toBe(false);
    expect(afterGrowth?.status).toBe('accepted');
  });

  it('leaves the same record stale when the turn spend never grows', async () => {
    const harness = createHarness({
      ledgerDir,
      observe: async () =>
        observedResult({ observation: pendingObservation(), diagnostics: [BUSY] }),
      readOpenCodeMemberContextUsage: async () => ({ usedTokens: 96_000 }),
    });
    const stalePrompt: OpenCodeMemberMessageDeliveryInput = {
      ...userMessage,
      messageId: 'user-flat',
      inboxTimestamp: minutesAgoIso(8),
    };
    await seedAcceptedPendingRecord(harness.ledger, stalePrompt, { ageMinutes: 8 });

    await harness.service.deliver(TEAM, stalePrompt);
    await harness.service.deliver(TEAM, stalePrompt);

    const [record] = await harness.ledger.list();
    expect(record).toMatchObject({ lastTurnProgressAt: null, observedTurnUsedTokens: 96_000 });
    expect(
      isOpenCodePromptDeliveryStalePending(
        record,
        Date.now(),
        OPENCODE_STALE_PENDING_POLICY_CONFIG.staleAfterMs
      )
    ).toBe(true);
  });

  it.each([
    { kind: 'V1 idle', observation: pendingObservation(), diagnostics: [TREATED_IDLE] },
    {
      kind: 'V2 exact terminal without text',
      observation: pendingObservation({ reason: 'session.execution.succeeded', toolCallNames: [] }),
      diagnostics: [],
    },
  ])(
    'releases queued user work after $kind settles the preceding notification',
    async ({ observation, diagnostics }) => {
      const harness = createHarness({
        ledgerDir,
        send: async () => acceptedSendResult(),
        observe: async () => observedResult({ observation, diagnostics }),
      });
      await seedAcceptedPendingRecord(harness.ledger, taskCommentNotification, { ageMinutes: 90 });
      expect(await harness.service.deliver(TEAM, userMessage)).toMatchObject({
        queuedBehindMessageId: taskCommentNotification.messageId,
      });
      expect(harness.send).not.toHaveBeenCalled();
      expect(await harness.service.deliver(TEAM, taskCommentNotification)).toMatchObject({
        delivered: true,
        responsePending: false,
      });
      expect(await harness.service.deliver(TEAM, userMessage)).toMatchObject({ accepted: true });
      expect(harness.send).toHaveBeenCalledOnce();
      expect(harness.observe).toHaveBeenCalledOnce();
    }
  );

  it('releases the next DM after an exact V2 completed silent peer group turn', async () => {
    const peerGroup: OpenCodeMemberMessageDeliveryInput = {
      ...userMessage,
      messageId: 'peer-group:g:lead',
      groupChatId: 'group-1',
      groupRunKey: 'run-1',
      replyRecipient: 'alice',
    };
    const harness = createHarness({
      ledgerDir,
      send: async () => acceptedSendResult(),
      observe: async () =>
        observedResult({
          observation: pendingObservation({
            reason: 'session.execution.succeeded',
            toolCallNames: [],
          }),
          diagnostics: [],
        }),
    });
    await seedAcceptedPendingRecord(harness.ledger, peerGroup, {
      ageMinutes: 1,
      toolCallNames: [],
    });
    expect(await harness.service.deliver(TEAM, userMessage)).toMatchObject({
      queuedBehindMessageId: peerGroup.messageId,
    });
    expect(harness.send).not.toHaveBeenCalled();
    const peerResult = await harness.service.deliver(TEAM, peerGroup);
    expect(peerResult).toMatchObject({
      delivered: true,
      responsePending: false,
    });
    const [settled] = await harness.ledger.list();
    expect(settled.status).toBe('responded');
    expect(settled.visibleReplyMessageId).toBeNull();
    expect(await harness.service.deliver(TEAM, userMessage)).toMatchObject({ accepted: true });
    expect(harness.send).toHaveBeenCalledOnce();
  });

  it('still queues a user message behind a non-stale non-user record', async () => {
    const harness = createHarness({ ledgerDir, send: async () => acceptedSendResult() });
    await seedAcceptedPendingRecord(harness.ledger, taskCommentNotification, { ageMinutes: 2 });

    const delivery = await harness.service.deliver(TEAM, userMessage);

    expect(harness.send).not.toHaveBeenCalled();
    expect(delivery).toMatchObject({
      responsePending: true,
      queuedBehindMessageId: taskCommentNotification.messageId,
      reason: 'opencode_delivery_response_pending',
    });
    expect(await harness.ledger.list()).toHaveLength(1);
  });

  it('never preempts a stale user prompt with another user message', async () => {
    const harness = createHarness({ ledgerDir, send: async () => acceptedSendResult() });
    const staleUserPrompt: OpenCodeMemberMessageDeliveryInput = {
      ...userMessage,
      messageId: 'user-1',
      inboxTimestamp: minutesAgoIso(40),
    };
    await seedAcceptedPendingRecord(harness.ledger, staleUserPrompt, { ageMinutes: 40 });

    const delivery = await harness.service.deliver(TEAM, userMessage);

    expect(harness.send).not.toHaveBeenCalled();
    expect(delivery).toMatchObject({
      responsePending: true,
      queuedBehindMessageId: 'user-1',
    });
  });
  it.each(['user', 'alice'])(
    'wakes the queued %s message without requiring another inbox event',
    async (replyRecipient) => {
      const harness = createHarness({ ledgerDir, send: async () => acceptedSendResult() });
      await seedAcceptedPendingRecord(harness.ledger, taskCommentNotification, { ageMinutes: 2 });
      const queued = { ...userMessage, messageId: 'queued-peer', replyRecipient };

      expect(await harness.service.deliver(TEAM, queued)).toMatchObject({
        accepted: false,
        queuedBehindMessageId: taskCommentNotification.messageId,
      });
      expect(harness.send).not.toHaveBeenCalled();
      expect(harness.scheduleWatchdog).toHaveBeenCalledWith(
        expect.objectContaining({
          teamName: TEAM,
          memberName: LEAD,
          messageId: queued.messageId,
        })
      );
      expect(harness.scheduleWatchdog).toHaveBeenCalledWith(
        expect.objectContaining({
          messageId: taskCommentNotification.messageId,
        })
      );
    }
  );
  it.each(['pending', 'prompt_not_indexed'] as const)(
    'marks the lead active when unknown acceptance is proven busy by observe (%s)',
    async (state) => {
      const ledgerDir = await mkdtemp(join(tmpdir(), 'review565-acceptance-recovery-'));
      try {
        const harness = createHarness({
          ledgerDir,
          observe: async () =>
            observedResult({
              observation: pendingObservation({ state }),
              diagnostics: [BUSY],
            }),
        });
        const seeded = await harness.ledger.ensurePending({
          teamName: TEAM,
          memberName: LEAD,
          laneId: 'primary',
          runId: 'run-1',
          inboxMessageId: userMessage.messageId!,
          inboxTimestamp: userMessage.inboxTimestamp!,
          source: userMessage.source!,
          replyRecipient: userMessage.replyRecipient!,
          actionMode: userMessage.actionMode,
          messageKind: userMessage.messageKind,
          taskRefs: [],
          now: minutesAgoIso(1),
          payloadHash: hashOpenCodePromptDeliveryPayload({
            text: userMessage.text,
            replyRecipient: userMessage.replyRecipient!,
            actionMode: userMessage.actionMode,
            taskRefs: [],
            source: userMessage.source,
          }),
        });
        await harness.ledger.markAcceptanceUnknown({
          id: seeded.id,
          nextAttemptAt: minutesAgoIso(0),
          reason: 'opencode_prompt_acceptance_missing_runtime_prompt_id',
          diagnostics: ['send timeout; acceptance unknown'],
          markedAt: minutesAgoIso(1),
        });
        const before = (await harness.ledger.list())[0];
        expect(before.status).toBe('failed_retryable');
        expect(before.acceptanceUnknown).toBe(true);
        expect(before.acceptedAt).toBeNull();
        expect(before.runtimePromptMessageId).toBeNull();
        const delivered = await harness.service.deliver(TEAM, userMessage);
        expect(delivered).toMatchObject({ accepted: true, responsePending: true });
        expect(harness.observe).toHaveBeenCalledOnce();
        expect(harness.send).not.toHaveBeenCalled();
        expect(harness.notify).not.toHaveBeenCalledWith(expect.objectContaining({ state: 'idle' }));
        expect(harness.notify).toHaveBeenCalledWith(expect.objectContaining({ state: 'active' }));
      } finally {
        await rm(ledgerDir, { recursive: true, force: true });
      }
    }
  );
});

describe('combined stale settlement cancellation regression', () => {
  it('rejects success when force cancellation happens during final stale-settlement read proof', async () => {
    const ledgerDir = await mkdtemp(join(tmpdir(), 'combined-stale-cancel-review-'));
    try {
      let cancelled = false;
      const harness = createHarness({
        ledgerDir,
        observe: async () =>
          observedResult({ observation: pendingObservation(), diagnostics: [TREATED_IDLE] }),
        beforeRead: async (readInput, ledger) => {
          if (readInput.ledgerRecord?.responseState === 'responded_plain_text' && !cancelled) {
            cancelled = true;
            await ledger.cancelNonTerminalRecords({
              now: new Date().toISOString(),
              reason: 'force_stop_requested: independent combined review',
              ownedRunIds: ['run-1'],
            });
          }
        },
      });
      await seedAcceptedPendingRecord(harness.ledger, taskCommentNotification, { ageMinutes: 1 });
      const result = await harness.service.deliver(TEAM, taskCommentNotification);
      expect(cancelled).toBe(true);
      expect((await harness.ledger.list())[0].cancelledAt).toBeTruthy();
      expect(result).toMatchObject({ delivered: false, accepted: false, responsePending: false });
      expect(harness.notify).not.toHaveBeenCalled();
    } finally {
      await rm(ledgerDir, { recursive: true, force: true });
    }
  });
});

describe('responded delivery Force Stop and relaunch', () => {
  it('does not re-arm or observe an unread visible reply from the cancelled run', async () => {
    const ledgerDir = await mkdtemp(join(tmpdir(), 'opencode-visible-cancel-relaunch-'));
    try {
      let runId = 'run-1';
      const harness = createHarness({ ledgerDir, runtimeRunId: () => runId });
      const seeded = await seedAcceptedPendingRecord(harness.ledger, userMessage, {
        ageMinutes: 1,
      });
      await harness.ledger.applyObservation({
        id: seeded.id,
        responseObservation: pendingObservation({
          state: 'responded_visible_message',
          visibleReplyMessageId: 'vanished-destination-reply',
          visibleReplyCorrelation: 'direct_child_message_send',
          toolCallNames: ['message_send'],
        }),
        observedAt: new Date().toISOString(),
      });
      const schedule = vi.fn();
      // Both the ledger scan and the unread-inbox recovery scan run against
      // the real persisted record. The destination reply is no longer present.
      const coordinator = new OpenCodePromptDeliveryWatchdogCoordinator({
        watchdogScheduler: { isEnabled: () => true, schedule },
        schedulePromptDeliveryWatchdog: schedule,
        createLedger: () =>
          createOpenCodePromptDeliveryLedgerStore({ filePath: join(ledgerDir, 'primary.json') }),
        resolveMembersForRuntimeLane: async () => [LEAD],
        getInboxMessages: async () => [
          {
            messageId: userMessage.messageId,
            from: 'user',
            text: userMessage.text,
            timestamp: userMessage.inboxTimestamp,
            read: false,
          },
        ],
        hasStableInboxMessageId: () => true,
        warn: vi.fn(),
        getErrorMessage: String,
      } as unknown as OpenCodePromptDeliveryWatchdogCoordinatorPorts);
      expect(await coordinator.scanActiveLanes(TEAM, ['primary'])).toBe(1);
      expect(schedule).toHaveBeenCalledOnce();
      schedule.mockClear();
      await expect(
        harness.ledger.cancelNonTerminalRecords({
          now: new Date().toISOString(),
          reason: 'force_stop_requested: synthetic regression',
          ownedRunIds: ['run-1'],
          createdAtOrBeforeMs: Date.now(),
        })
      ).resolves.toEqual({ cancelled: 1, keptForLaterRun: 0 });
      runId = 'run-2';
      expect(await coordinator.scanActiveLanes(TEAM, ['primary'])).toBe(0);
      expect(schedule).not.toHaveBeenCalled();
      // A late watcher replay must also be fenced by the actual delivery path.
      expect(await harness.service.deliver(TEAM, userMessage)).toMatchObject({
        delivered: false,
        accepted: false,
        responsePending: false,
      });
      expect(harness.observe).not.toHaveBeenCalled();
      expect(harness.send).not.toHaveBeenCalled();
      expect((await harness.ledger.list())[0]).toMatchObject({
        runId: 'run-1',
        status: 'failed_terminal',
        inboxReadCommittedAt: null,
      });
    } finally {
      await rm(ledgerDir, { recursive: true, force: true });
    }
  });
});
