import type { NativeGoalScript } from '../native-autonomous-goal/model.ts';
import { mixedSemanticText } from '../native-mixed-task-notifications.ts';
import type {
  MixedTaskNoticeReader,
  ObservedMixedTaskNotice,
} from '../native-mixed-task-notifications.ts';
import {
  nativeCrossTeamScript,
  type NativeCrossTeamScenario,
} from '../native-cross-team-script.ts';
import {
  readMixedGroupTurn,
  mixedGroupActions,
  assertMixedGroupReceipt,
  type MixedGroupTurn,
} from '../native-mixed-groups.ts';
import { nativeGroupChatScript } from './group-chat.ts';
import { assertNativeChatAttachments } from './chat-attachments.ts';
import { assertNativeMessagePdf } from '../native-message-pdf.ts';
import { contextCompactionScript } from '../native-claude-compaction/model.ts';
import type { CompactionScenario } from '../native-claude-compaction/model.ts';
import {
  nativeScheduleScript,
  type NativeScheduleScenario,
} from '../native-claude-schedules/model.ts';
import {
  nativeCommandUiScript,
  type NativeCommandUiScenario,
} from '../native-claude-commands/model.ts';
import {
  nativeExtensionUiScript,
  type NativeExtensionUiScenario,
} from '../native-claude-extensions/model.ts';
import { nativeMemberCreationScript } from './member-creation.ts';
import type { NativeMemberCreationScenario } from './member-creation.ts';
import { ordinarySubagentScript } from '../native-claude-subagent/model.ts';
// Finite Anthropic SSE oracle adapted from the archived P1 packed-host walk.
// It scripts model responses only: native Claude executes every MCP/Bash tool.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { nativePeerTurn, nativePeerActions } from '../native-peers.ts';
import type { ServerResponse } from 'node:http';

export type RecordValue = Record<string, unknown>;
export const record = (value: unknown): RecordValue =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as RecordValue)
    : {};
export const CONTEXT_MARKER = 'TEST_CAPTURED_ALICE_ROLE_CONTEXT_V1';
export const REQUIRED_TOOLS = [
  'task_create',
  'task_set_owner',
  'task_start',
  'task_add_comment',
  'task_complete',
  'message_send',
];

/** Native SDK may append reminders after structured MCP JSON in one text block. */
export function nativeToolReceipt(content: unknown): RecordValue {
  const texts =
    typeof content === 'string'
      ? [content]
      : Array.isArray(content)
        ? content
            .map(record)
            .filter((block) => block.type === 'text')
            .map((block) => block.text)
        : [];
  for (const candidate of texts) {
    if (typeof candidate !== 'string') continue;
    const text = candidate.trimStart();
    if (!text.startsWith('{') || Buffer.byteLength(text) > 256 * 1024) continue;
    let depth = 0;
    let quoted = false;
    let escaped = false;
    for (let index = 0; index < text.length; index++) {
      const char = text[index];
      if (quoted) {
        if (escaped) escaped = false;
        else if (char === '\\') escaped = true;
        else if (char === '"') quoted = false;
      } else if (char === '"') quoted = true;
      else if (char === '{' || char === '[') depth++;
      else if (char === '}' || char === ']') {
        depth--;
        if (depth === 0) {
          const value = record(JSON.parse(text.slice(0, index + 1)) as unknown);
          // Native text carries the receipt directly; structuredContent wraps it.
          // A canonical receipt also has its own business result, which is not an envelope.
          return record(typeof value.phase === 'string' ? value : (value.result ?? value));
        }
      }
    }
  }
  throw new Error('Native MCP receipt JSON missing or incomplete');
}

interface Observation {
  nativePdf?: ReturnType<typeof assertNativeMessagePdf>;
  nativeAttachments?: ReturnType<typeof assertNativeChatAttachments>;
  requestedModel?: string;
  requestedEffort?: string;
  turn: string;
  step: number;
  contextEffective: boolean;
  priorTurn: boolean;
  priorNativeToolIds?: string[];
  tools: string[];
  toolResultError: boolean;
  visibleReplyContract: boolean;
  incomingMessageId?: string;
}

function emitResponse(
  response: ServerResponse,
  sequence: number,
  block: RecordValue,
  model = 'claude-sonnet-4-6'
): void {
  const tool = block.type === 'tool_use';
  response.writeHead(200, { 'content-type': 'text/event-stream' });
  const emit = (type: string, payload: RecordValue) =>
    response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...payload })}\n\n`);
  emit('message_start', {
    message: {
      id: `msg_native_team_${sequence}`,
      type: 'message',
      role: 'assistant',
      model,
      content: [],
      stop_reason: null,
      stop_sequence: null,
      usage: { input_tokens: 20, output_tokens: 0 },
    },
  });
  emit('content_block_start', {
    index: 0,
    content_block: tool ? { ...block, input: {} } : { type: 'text', text: '' },
  });
  emit('content_block_delta', {
    index: 0,
    delta: tool
      ? { type: 'input_json_delta', partial_json: JSON.stringify(block.input) }
      : { type: 'text_delta', text: block.text },
  });
  emit('content_block_stop', { index: 0 });
  emit('message_delta', {
    delta: { stop_reason: tool ? 'tool_use' : 'end_turn', stop_sequence: null },
    usage: { output_tokens: 15 },
  });
  emit('message_stop', {});
  response.end();
}

export async function startNativeTeamModel(
  options: {
    autonomousGoal?: NativeGoalScript;
    chatAttachments?: boolean;
    pdfAttachment?: boolean;
    groupChats?: boolean;
    mixedGroups?: boolean;
    mixedTaskNotifications?: MixedTaskNoticeReader;
    crossTeam?: NativeCrossTeamScenario;
    ordinarySubagents?: { workspace: string; parentStopRequested?: () => boolean };
    contextCompaction?: CompactionScenario;
    nativeSchedules?: NativeScheduleScenario;
    nativeCommands?: NativeCommandUiScenario;
    nativeExtensions?: NativeExtensionUiScenario;
    nativeMemberCreation?: NativeMemberCreationScenario;
    requireVisibleReply?: boolean;
    /** TEST Quit proof: hold one real first-turn inference until its client is closed. */
    holdInitialTurnResponse?: boolean;
    peerMessaging?: boolean;
    uiGeneratedMessageIds?: boolean;
    /** Only the original selected Electron native-followup fixture enables this. */
    nativeNextPromptUi?: boolean;
    /** Suggestion-only mixed roles: real DM reply without assigning a task to a peer. */
    nativeNextPromptDirectUi?: boolean;
    /** TEST-only original native tool-use IDs observed in actual model request history. */
    captureHistoryMarkers?: boolean;
    allowModelProbes?: boolean;
    /** Exact old-frontend PONG checks, only until its original app epoch is closed. */
    donorSavedProbes?: boolean;
    /** One current-frontend legacy turn before its original Stop/Quit and Host import. */
    currentLegacySource?: { teamName: string; prompt: string; reply: string };
    /** Original mixed Launch may renew one cancelled check after its explicit close/reopen. */
    nativeModelProbeLimit?: 8 | 9;
    /** TEST-only boundary advanced after verified Stop/reload by the owning UI test. */
    modelProbePhase?: () => 'native' | 'cold-readback';
    /**
     * Cold-readback checks allowed. A mixed V2 preflight checks its provider groups one after
     * another, so the first Claude proof can expire while the OpenCode V2 group still runs.
     */
    coldReadbackProbeLimit?: 1 | 2;
    principalId?: () => string;
    memberName?: 'alice' | 'team-lead';
  } = {}
) {
  if (options.autonomousGoal) assert.deepEqual(Object.keys(options), ['autonomousGoal'],
    'one explicitly selected finite native goal oracle');
  if (options.nativeNextPromptUi) assert.ok(options.requireVisibleReply && options.uiGeneratedMessageIds &&
    !options.groupChats && !options.chatAttachments && !options.mixedGroups && !options.peerMessaging,
    'one isolated original native suggestion UI oracle');
  if (options.nativeNextPromptDirectUi) assert.ok(options.nativeNextPromptUi,
    'direct suggestion turns require the explicit native suggestion oracle');
  const nativeMember = options.nativeMemberCreation
    ? nativeMemberCreationScript(options.nativeMemberCreation, nativeToolReceipt)
    : undefined;
  const nativeModelProbeLimit = nativeMember ? 9 : (options.nativeModelProbeLimit ?? 8);
  assert.ok(nativeModelProbeLimit === 8 || nativeModelProbeLimit === 9);
  const crossTeam = options.crossTeam ? nativeCrossTeamScript(options.crossTeam) : undefined;
  const groupChats = options.groupChats ? nativeGroupChatScript(nativeToolReceipt) : undefined;
  const compaction = options.contextCompaction
    ? contextCompactionScript(options.contextCompaction, nativeToolReceipt)
    : undefined;
  const schedules = options.nativeSchedules
    ? nativeScheduleScript(options.nativeSchedules, nativeToolReceipt)
    : undefined;
  assert.ok(
    [options.nativeCommands, options.nativeSchedules, options.nativeExtensions].filter(Boolean)
      .length <= 1,
    'one finite native UI scenario'
  );
  const commands = options.nativeCommands
    ? nativeCommandUiScript(options.nativeCommands, nativeToolReceipt)
    : undefined;
  const extensions = options.nativeExtensions
    ? nativeExtensionUiScript(options.nativeExtensions, nativeToolReceipt)
    : undefined;
  const ordinary = options.ordinarySubagents
    ? ordinarySubagentScript(
        options.ordinarySubagents.workspace,
        options.ordinarySubagents.parentStopRequested
      )
    : undefined;
  const observations: Observation[] = [];
  const suggestionRequests: Array<{ turn: string; step: number; inheritedHumanContext: boolean }> = [];
  const notificationObservations: (Observation & { notice: ObservedMixedTaskNotice })[] = [];
  const probes: {
    requestedModel?: string;
    requestedEffort?: string;
    phase?: 'native' | 'cold-readback';
  }[] = [];
  const donorSavedProbes: { requestedModel?: string; advertisedTools: string[] }[] = [];
  let donorSavedOpen = options.donorSavedProbes === true,
    pendingDonorReads = 0;
  assert.ok(
    !(options.donorSavedProbes && options.currentLegacySource),
    'one original legacy epoch'
  );
  let currentLegacyOpen = options.currentLegacySource !== undefined,
    pendingLegacyReads = 0;
  const currentLegacyTurns: {
    prompt: string;
    reply: string;
    model: string;
    advertisedTools: string[];
  }[] = [];
  const currentLegacyProbes: string[] = [];
  const currentLegacyHostProbes: string[] = [];
  let currentLegacyTokenRequests = 0;
  let currentLegacyCatalogRequests = 0;
  let currentLegacyPreconnectRequests = 0;
  let donorSavedCatalogRequests = 0;
  let donorSavedPreconnectRequests = 0;
  const unexpectedNoToolsRequests: {
    model?: string;
    roles: unknown[];
    userContent: { blockTypes: string[]; text: string[] }[];
  }[] = [];
  const failures: string[] = [];
  const heldInitialRequests: { turn: string; step: number; disconnected: boolean }[] = [];
  const counters = new Map<string, number>();
  let taskId: string | undefined;
  let sequence = 0;
  let compactionTokenRequests = 0;
  const server = createServer((request, response) => {
    const originalDonorRead = donorSavedOpen;
    const originalLegacyRead = currentLegacyOpen;
    if (originalDonorRead) pendingDonorReads++;
    if (originalLegacyRead) pendingLegacyReads++;
    void (async () => {
      if (request.method === 'HEAD') {
        assert.equal(failures.length, 0, 'oracle is sealed after its first protocol failure');
        assert.ok(originalDonorRead || originalLegacyRead, 'preconnect belongs to the original producer epoch');
        assert.equal(request.url, '/');
        assert.equal(request.headers.authorization, undefined);
        assert.equal(request.headers['x-api-key'], undefined);
        assert.equal(request.headers['transfer-encoding'], undefined);
        assert.ok(request.headers['content-length'] === undefined || request.headers['content-length'] === '0');
        for await (const chunk of request)
          assert.equal(Buffer.from(chunk as Uint8Array).length, 0, 'bodyless original preconnect');
        const preconnectRequests = originalDonorRead
          ? ++donorSavedPreconnectRequests : ++currentLegacyPreconnectRequests;
        assert.ok(preconnectRequests <= 32, 'bounded original runtime preconnects');
        response.writeHead(204); response.end();
        return;
      }
      if (request.url?.includes('count_tokens')) {
        if (originalLegacyRead)
          assert.ok(++currentLegacyTokenRequests <= 8, 'bounded original legacy token checks');
        if (compaction || commands)
          assert.ok(++compactionTokenRequests <= 8, 'bounded native compact token-count requests');
        response.end('{"input_tokens":20}');
        return;
      }
      assert.equal(failures.length, 0, 'oracle is sealed after its first protocol failure');
      if (request.method === 'GET' &&
          (request.url === '/v1/models' || request.url === '/v1/models?limit=1000')) {
        assert.ok(originalDonorRead || originalLegacyRead,
          'catalog read belongs to its original producer epoch');
        assert.equal(request.headers['x-api-key'],
          originalDonorRead ? 'TEST-donor-saved-only-key' : 'TEST-current-legacy-only-key');
        const catalogRequests = originalDonorRead
          ? ++donorSavedCatalogRequests : ++currentLegacyCatalogRequests;
        assert.ok(catalogRequests <= 8, 'bounded original legacy catalog reads');
        const ids = ['claude-sonnet-4-6', 'claude-opus-4-6'];
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({
          data: ids.map(id => ({ id, type: 'model', display_name: id,
            created_at: '2026-01-01T00:00:00Z' })),
          has_more: false, first_id: ids[0], last_id: ids.at(-1),
        }));
        return;
      }
      assert.equal(request.method, 'POST');
      assert.ok(request.url?.startsWith('/v1/messages'));
      const chunks: Buffer[] = [];
      let bytes = 0;
      for await (const raw of request) {
        const chunk = Buffer.from(raw as Uint8Array);
        bytes += chunk.length;
        assert.ok(bytes < 2_000_000);
        chunks.push(chunk);
      }
      const body = record(JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown);
      const messages = Array.isArray(body.messages) ? body.messages.map(record) : [];
      const tools = (Array.isArray(body.tools) ? body.tools.map(record) : []).map((tool) =>
        String(tool.name)
      );
      const crossBlock = crossTeam?.respond(body, tools);
      if (crossBlock) {
        emitResponse(
          response,
          ++sequence,
          crossBlock,
          typeof body.model === 'string' ? body.model : undefined
        );
        return;
      }
      if (groupChats) {
        emitResponse(
          response,
          ++sequence,
          groupChats.respond(body, tools),
          typeof body.model === 'string' ? body.model : undefined
        );
        return;
      }
      const scheduleBlock = schedules?.respond(body, tools);
      if (scheduleBlock) {
        emitResponse(response, ++sequence, scheduleBlock, String(body.model));
        return;
      }
      const commandBlock = commands?.respond(body, tools);
      if (commandBlock) {
        emitResponse(response, ++sequence, commandBlock, String(body.model));
        return;
      }
      const extensionBlock = extensions?.respond(body, tools);
      if (extensionBlock) {
        emitResponse(response, ++sequence, extensionBlock, String(body.model));
        return;
      }
      if (compaction) {
        emitResponse(
          response,
          ++sequence,
          compaction.respond(body, tools),
          typeof body.model === 'string' ? body.model : undefined
        );
        return;
      }
      if (ordinary) {
        emitResponse(
          response,
          ++sequence,
          ordinary.respond(body, tools),
          typeof body.model === 'string' ? body.model : undefined
        );
        return;
      }
      const probeMessages = messages.filter((message) => message.role === 'user');
      const probeContent = probeMessages[0]?.content;
      const probeTexts =
        typeof probeContent === 'string'
          ? [probeContent]
          : Array.isArray(probeContent) &&
              probeContent.every(
                (block) => record(block).type === 'text' && typeof record(block).text === 'string'
              )
            ? probeContent.map((block) => String(record(block).text))
            : [];
      const textOnlySystem = (message: Record<string, unknown>) => {
        if (message.role !== 'system') return false;
        if (typeof message.content === 'string') return message.content.length <= 64 * 1024;
        return (
          Array.isArray(message.content) &&
          message.content.length > 0 &&
          message.content.length <= 8 &&
          message.content.every((raw) => {
            const block = record(raw);
            return (
              block.type === 'text' &&
              typeof block.text === 'string' &&
              block.text.length <= 64 * 1024
            );
          })
        );
      };
      // One exact SDK user input may have native reminders and text-only system transport wrappers.
      // Additional user, assistant, tool, or nontext system messages never qualify as a model probe.
      const probeText =
        messages.length <= 8 &&
        probeMessages.length === 1 &&
        messages.every((message) => message.role === 'user' || textOnlySystem(message))
          ? probeTexts
              .map((text) =>
                text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').trim()
              )
              .filter(Boolean)
              .join('\n')
          : undefined;
      if (originalLegacyRead) {
        assert.ok(tools.length <= 128, 'bounded current legacy catalog');
        if (probeText === 'Output only the single word PONG.') {
          assert.ok(currentLegacyProbes.length < 8, 'bounded current legacy model checks');
          currentLegacyProbes.push(String(body.model));
          emitResponse(response, ++sequence, { type: 'text', text: 'PONG' }, String(body.model));
          return;
        }
        if (
          options.allowModelProbes &&
          tools.length === 0 &&
          probeText === 'Reply only OK. Do not use tools, access files or run commands.'
        ) {
          // The current-frontend producer's own Create model check inside the source epoch. It is
          // never the business turn and stays apart from the consumer's probes after the boundary.
          assert.ok(currentLegacyHostProbes.length < 8, 'bounded current legacy Host model checks');
          currentLegacyHostProbes.push(String(body.model));
          emitResponse(response, ++sequence, { type: 'text', text: 'OK' }, String(body.model));
          return;
        }
        const source = options.currentLegacySource!;
        assert.equal(currentLegacyTurns.length, 0, 'one original legacy business turn');
        assert.ok(
          probeText && probeText.endsWith('\nUser instructions:\n' + source.prompt),
          'exact original Create prompt; rejected request shape: ' +
            JSON.stringify({
              messages: messages.map((message) => message.role),
              probeMessages: probeMessages.length,
              tools: tools.length,
              probeText: probeText === undefined ? null : probeText.slice(0, 300),
            })
        );
        assert.equal(probeText.split(source.prompt).length, 2, 'one deliberate source marker');
        assert.ok(
          probeText.includes('You are "team-lead", the team lead.') &&
            probeText.includes('- Your team is "' + source.teamName + '".'),
          'original solo team scope'
        );
        assert.ok(!probeText.includes('Team roster (authoritative'), 'source has no teammates');
        currentLegacyTurns.push({
          prompt: source.prompt,
          reply: source.reply,
          model: String(body.model),
          advertisedTools: [...tools],
        });
        emitResponse(
          response,
          ++sequence,
          { type: 'text', text: source.reply },
          String(body.model)
        );
        return;
      }
      if (options.currentLegacySource)
        assert.ok(
          !probeTexts.some((text) => text.includes(options.currentLegacySource!.prompt)),
          'original legacy epoch is closed'
        );
      if (originalDonorRead) {
        assert.equal(
          probeText,
          'Output only the single word PONG.',
          'only the exact donor model check'
        );
        assert.ok(
          donorSavedProbes.length < 8 && tools.length <= 128,
          'bounded donor diagnostic catalog'
        );
        donorSavedProbes.push({
          ...(typeof body.model === 'string' ? { requestedModel: body.model } : {}),
          advertisedTools: [...tools],
        });
        emitResponse(
          response,
          ++sequence,
          { type: 'text', text: 'PONG' },
          typeof body.model === 'string' ? body.model : undefined
        );
        return;
      }
      assert.notEqual(probeText, 'Output only the single word PONG.', 'donor epoch is closed');
      if (
        options.allowModelProbes &&
        probeText === 'Reply only OK. Do not use tools, access files or run commands.' &&
        tools.length === 0
      ) {
        const phase = options.modelProbePhase?.();
        if (phase === 'cold-readback') {
          // One actual new preparation after original Stop/reload, never another
          // allowance for a retry in that same cold UI phase. Create and Edit may reuse a
          // fresh verified receipt, so fewer than eight earlier probes are also valid.
          assert.ok(
            !nativeMember &&
              probes.length >= 1 &&
              probes.length <= nativeModelProbeLimit &&
              probes.filter((probe) => probe.phase === 'cold-readback').length <
                (options.coldReadbackProbeLimit ?? 1),
            'finite native cold-readback model probe budget'
          );
        } else {
          assert.ok(
            probes.length < nativeModelProbeLimit,
            'finite native model probe request budget'
          );
        }
        probes.push({
          ...(phase === undefined ? {} : { phase }),
          ...(typeof body.model === 'string' ? { requestedModel: body.model } : {}),
          ...(typeof record(body.output_config).effort === 'string'
            ? { requestedEffort: String(record(body.output_config).effort) }
            : {}),
        });
        emitResponse(
          response,
          ++sequence,
          { type: 'text', text: 'OK' },
          typeof body.model === 'string' ? body.model : undefined
        );
        return;
      }
      const memberBlock = nativeMember?.respond(body, tools);
      if (memberBlock) {
        emitResponse(
          response,
          ++sequence,
          memberBlock,
          typeof body.model === 'string' ? body.model : undefined
        );
        return;
      }
      if (options.autonomousGoal) {
        assert.ok(JSON.stringify(body.system).includes(CONTEXT_MARKER));
        assert.equal(body.model, 'claude-opus-4-6');
        assert.equal(record(body.output_config).effort, 'medium');
        const next = options.autonomousGoal.respond('claude', body);
        const action = next.action;
        const name = action && (action.name === 'Bash' ? 'Bash' : 'mcp__team__' + action.name);
        if (name) assert.ok(tools.includes(name), 'actual Claude goal tool is advertised');
        if (next.release) await next.release;
        emitResponse(response, ++sequence, action
          ? { type: 'tool_use', id: next.id, name, input: action.input }
          : { type: 'text', text: next.text }, String(body.model));
        return;
      }
      if (options.allowModelProbes && tools.length === 0 && unexpectedNoToolsRequests.length < 2) {
        unexpectedNoToolsRequests.push({
          ...(typeof body.model === 'string' ? { model: body.model.slice(0, 256) } : {}),
          roles: messages.slice(0, 8).map((message) => message.role),
          userContent: probeMessages.slice(0, 8).map((message) => {
            const blocks =
              typeof message.content === 'string'
                ? [{ type: 'text', text: message.content }]
                : Array.isArray(message.content)
                  ? message.content.map(record)
                  : [];
            return {
              blockTypes: blocks.slice(0, 8).map((block) => String(block.type).slice(0, 64)),
              text: blocks
                .filter((block) => block.type === 'text' && typeof block.text === 'string')
                .slice(0, 8)
                .map((block) =>
                  String(block.text)
                    .replace(
                      /<system-reminder>[\s\S]*?<\/system-reminder>/g,
                      '<system-reminder>[omitted]</system-reminder>'
                    )
                    .slice(0, 1024)
                ),
            };
          }),
        });
      }
      assert.ok(
        observations.length + notificationObservations.length < (options.peerMessaging ? 48 : options.nativeNextPromptDirectUi ? 5 : options.nativeNextPromptUi ? 24 : 16),
        'finite native model request budget'
      );
      let turn = '';
      let notice: ObservedMixedTaskNotice | undefined;
      let mixedGroup: MixedGroupTurn | undefined;
      let turnText = '';
      for (const message of messages.toReversed()) {
        if (message.role !== 'user') continue;
        const blocks = Array.isArray(message.content) ? message.content.map(record) : [];
        const text =
          typeof message.content === 'string'
            ? message.content
            : blocks
                .filter((block) => block.type === 'text')
                .map((block) => block.text)
                .join('\n');
        const group = options.mixedGroups ? readMixedGroupTurn(text, 'team-lead') : undefined;
        const match = (options.nativeNextPromptUi
          ? /NATIVE_TEAM_(ONE|TWO|THREE|FOUR|FIVE|SIX|SEVEN|EIGHT)/ : /NATIVE_TEAM_(ONE|TWO|THREE|FOUR)/).exec(text);
        const peer = options.peerMessaging ? nativePeerTurn(text, 'alice') : undefined;
        if (options.mixedTaskNotifications) {
          const currentText = text;
          if (!mixedSemanticText(currentText)) continue;
          notice = options.mixedTaskNotifications(currentText);
          if (notice) {
            turn = 'TEST_TASK_NOTICE:' + notice.inputId;
            break;
          }
          assert.ok(
            group || peer || match,
            'unrecognized CURRENT mixed input; no historical fallback'
          );
        }
        if (group || peer || match) {
          mixedGroup = group;
          turn = group?.turn ?? peer ?? match![0];
          turnText = text;
          break;
        }
      }
      assert.ok(turn, 'request is tied to a deliberate TEST input');
      if (options.nativeNextPromptDirectUi)
        assert.ok(turn === 'NATIVE_TEAM_ONE' || turn === 'NATIVE_TEAM_TWO',
          'two original direct human turns per mixed Claude member');
      const step = counters.get(turn) ?? 0;
      // Native SDK suggestions are separate localhost inference after the
      // original finished source turn, never another business tool or user
      // input. The counters are advanced only by real source actions.
      if (options.nativeNextPromptUi &&
          ['NATIVE_TEAM_ONE', 'NATIVE_TEAM_TWO', 'NATIVE_TEAM_THREE', 'NATIVE_TEAM_FOUR', 'NATIVE_TEAM_FIVE', 'NATIVE_TEAM_SIX', 'NATIVE_TEAM_SEVEN', 'NATIVE_TEAM_EIGHT'].includes(turn)) {
        const complete = options.nativeNextPromptDirectUi ? 2
          : turn === 'NATIVE_TEAM_ONE' ? 8 : turn === 'NATIVE_TEAM_TWO' ? 3 : 2;
        if (step >= complete) {
          assert.equal(step, complete, 'native suggestion may not replay an original business turn');
          const source = JSON.stringify(messages);
          assert.ok(source.includes('NATIVE_TEAM_ONE'), 'native followup inherits original user context');
          assert.ok(source.includes(turn), 'native followup is attached to current source turn');
          suggestionRequests.push({ turn, step, inheritedHumanContext: true });
          assert.ok(suggestionRequests.length <= (options.nativeNextPromptDirectUi ? 2 : 8),
            'at most one auxiliary sample per original native turn');
          emitResponse(response, ++sequence,
            { type: 'text', text: turn === 'NATIVE_TEAM_ONE'
              ? 'Review the latest changes and confirm the tests pass.'
              : turn === 'NATIVE_TEAM_TWO'
                ? 'Review the completed tests and open a PR'
                : turn === 'NATIVE_TEAM_THREE'
                  ? 'Summarize the changes and check for regressions.'
                  : turn === 'NATIVE_TEAM_FOUR'
                    ? 'Verify the final results and prepare a report.'
                    : turn === 'NATIVE_TEAM_FIVE'
                      ? 'Check the final report and summarize the remaining work.'
                      : turn === 'NATIVE_TEAM_SIX'
                        ? 'Review the attachment changes and verify the result.'
                        : turn === 'NATIVE_TEAM_SEVEN'
                          ? 'Review the referenced file and summarize the result.'
                          : 'Review the current action mode and verify the result.' },
            typeof body.model === 'string' ? body.model : undefined);
          return;
        }
      }
      if (options.mixedTaskNotifications && /_TEAM_(ONE|TWO)$/.test(turn))
        assert.ok(
          step <= (turn.endsWith('_ONE') ? 7 : 2),
          'finite original business input; no replay'
        );
      const groupActions = mixedGroup ? mixedGroupActions(mixedGroup) : undefined;
      if (groupActions) assert.ok(step <= groupActions.length, 'finite mixed group turn');
      const nativeAttachments =
        options.chatAttachments && turn === 'NATIVE_TEAM_TWO' && step === 0
          ? assertNativeChatAttachments(messages)
          : undefined;
      const nativePdf =
        options.pdfAttachment && turn === 'NATIVE_TEAM_TWO' && step === 0
          ? assertNativeMessagePdf(messages)
          : undefined;
      const peerActions = options.peerMessaging ? nativePeerActions(turn, 'alice') : undefined;
      const incomingMessageId = /"messageId":"([^"\n]+)"/.exec(turnText)?.[1];
      const expectedMessageId = options.uiGeneratedMessageIds
        ? typeof incomingMessageId === 'string' &&
          /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(incomingMessageId)
        : incomingMessageId === `human-native-${turn === 'NATIVE_TEAM_ONE' ? 'one' : 'two'}`;
      const visibleReplyContract =
        turnText.includes('message_send tool to="user", including commandId and text') &&
        turnText.includes('Do not reuse the incoming messageId as a reply commandId') &&
        expectedMessageId;
      if (options.requireVisibleReply)
        assert.ok(
          visibleReplyContract,
          'prepared human message reply contract reached the actual native model request'
        );
      const contextEffective = JSON.stringify(body.system).includes(CONTEXT_MARKER);
      assert.ok(contextEffective, 'fixed role/context reached the actual native request');
      const results = messages.flatMap((message) =>
        Array.isArray(message.content)
          ? message.content.map(record).filter((block) => block.type === 'tool_result')
          : []
      );
      const last = results.at(-1);
      if (mixedGroup && step > 0) {
        assert.notEqual(last?.is_error, true);
        assertMixedGroupReceipt(mixedGroup, step, last?.content, nativeToolReceipt);
      }
      if (options.nativeNextPromptDirectUi ? step === 1 : (
        (turn === 'NATIVE_TEAM_ONE' && [1, 2, 3, 5, 6, 7].includes(step)) ||
        (turn === 'NATIVE_TEAM_TWO' && step === 2) ||
        (peerActions && step > 0 && step <= peerActions.length)
      )) {
        const completed = nativeToolReceipt(last?.content);
        assert.equal(
          completed.phase,
          'completed',
          'native MCP action must succeed before scripted continuation'
        );
        assert.equal(completed.principalId, options.principalId?.() ?? 'alice-session');
      }
      if (!options.nativeNextPromptDirectUi && turn === 'NATIVE_TEAM_ONE' && step === 1) {
        const receipt = nativeToolReceipt(last?.content);
        assert.equal(receipt.phase, 'completed');
        assert.equal(receipt.principalId, options.principalId?.() ?? 'alice-session');
        taskId = String(record(receipt.effects).taskId);
        assert.ok(taskId && taskId !== 'undefined');
      }
      const observation = {
        ...(nativePdf ? { nativePdf } : {}),
        ...(nativeAttachments ? { nativeAttachments } : {}),
        ...(typeof body.model === 'string' ? { requestedModel: body.model } : {}),
        ...(typeof record(body.output_config).effort === 'string'
          ? { requestedEffort: String(record(body.output_config).effort) }
          : {}),
        turn,
        step,
        contextEffective,
        priorTurn: JSON.stringify(messages).includes('NATIVE_TEAM_ONE'),
        ...(options.captureHistoryMarkers
          ? {
              priorNativeToolIds: messages.flatMap((message) =>
                Array.isArray(message.content)
                  ? message.content
                      .map(record)
                      .filter(
                        (block) =>
                          block.type === 'tool_use' &&
                          typeof block.id === 'string' &&
                          /^native_NATIVE_TEAM_ONE_[0-6]$/.test(block.id)
                      )
                      .map((block) => String(block.id))
                  : []
              ),
            }
          : {}),
        tools,
        toolResultError: last?.is_error === true,
        visibleReplyContract,
        ...(options.uiGeneratedMessageIds && incomingMessageId !== undefined
          ? { incomingMessageId }
          : {}),
      };
      if (notice) notificationObservations.push({ ...observation, notice });
      else observations.push(observation);
      if (options.holdInitialTurnResponse) {
        assert.equal(turn, 'NATIVE_TEAM_ONE', 'queued input must never reach native inference');
        assert.equal(step, 0);
        assert.equal(
          heldInitialRequests.length,
          0,
          'one original native request, no inference retry'
        );
        for (const tool of REQUIRED_TOOLS) assert.ok(tools.includes(`mcp__team__${tool}`));
        assert.ok(tools.includes('Bash'));
        const held = { turn, step, disconnected: false };
        heldInitialRequests.push(held);
        await new Promise<void>((resolve) => {
          response.once('close', () => {
            held.disconnected = true;
            resolve();
          });
          if (response.destroyed) {
            held.disconnected = true;
            resolve();
          }
        });
        return;
      }
      const mcp = (name: string) => {
        const exact = tools.find((tool) => tool === `mcp__team__${name}`);
        assert.ok(exact, `actual native MCP catalog contains ${name}`);
        return exact;
      };
      const one: { name: string; input: RecordValue }[] = [
        {
          name: 'task_create',
          input: { commandId: 'native-task-create', subject: 'Native TEST task' },
        },
        {
          name: 'task_set_owner',
          input: { commandId: 'native-task-assign', taskId, owner: options.memberName ?? 'alice' },
        },
        { name: 'task_start', input: { commandId: 'native-task-start', taskId } },
        {
          name: 'Bash',
          input: {
            command: options.nativeNextPromptUi
              ? "printf 'ONE\\n' >> native-effect.txt"
              : "printf 'ONE\\n' >> native-effect.txt; exit 7",
            description: options.nativeNextPromptUi
              ? 'Write one TEST-owned task effect on a clean SDK suggestion turn'
              : 'Write one TEST-owned task effect and report a failed command',
          },
        },
        {
          name: 'task_add_comment',
          input: {
            commandId: 'native-task-comment',
            taskId,
            text: options.nativeNextPromptUi
              ? 'Native Bash produced the TEST file successfully.'
              : 'Native Bash produced the TEST file; command exit was seven.',
          },
        },
        { name: 'task_complete', input: { commandId: 'native-task-complete', taskId } },
        {
          name: 'message_send',
          input: { commandId: 'native-reply-one', to: 'user', text: 'REPLY_NATIVE_ONE' },
        },
      ];
      const two: { name: string; input: RecordValue }[] = [
        {
          name: 'Bash',
          input: {
            command: "printf 'TWO\\n' >> native-effect.txt",
            description: 'Append the second deliberate TEST turn',
          },
        },
        {
          name: 'message_send',
          input: { commandId: 'native-reply-two', to: 'user', text: 'REPLY_NATIVE_TWO' },
        },
      ];
      const three: { name: string; input: RecordValue }[] = [{
        name: 'message_send',
        input: { commandId: 'native-reply-three', to: 'user', text: 'REPLY_NATIVE_THREE' },
      }];
      const four: { name: string; input: RecordValue }[] = [{
        name: 'message_send',
        input: { commandId: 'native-reply-four', to: 'user', text: 'REPLY_NATIVE_FOUR' },
      }];
      const five: { name: string; input: RecordValue }[] = [{
        name: 'message_send',
        input: { commandId: 'native-reply-five', to: 'user', text: 'REPLY_NATIVE_FIVE' },
      }];
      const six: { name: string; input: RecordValue }[] = [{
        name: 'message_send',
        input: { commandId: 'native-reply-six', to: 'user', text: 'REPLY_NATIVE_SIX' },
      }];
      const seven: { name: string; input: RecordValue }[] = [{
        name: 'message_send',
        input: { commandId: 'native-reply-seven', to: 'user', text: 'REPLY_NATIVE_SEVEN' },
      }];
      const eight: { name: string; input: RecordValue }[] = [{
        name: 'message_send',
        input: { commandId: 'native-reply-eight', to: 'user', text: 'REPLY_NATIVE_EIGHT' },
      }];
      const action = notice
        ? undefined
        : (options.nativeNextPromptDirectUi ? (turn === 'NATIVE_TEAM_ONE' ? one : two).slice(-1)
          : groupActions ?? peerActions ?? (turn === 'NATIVE_TEAM_ONE' ? one :
          turn === 'NATIVE_TEAM_THREE' && options.nativeNextPromptUi ? three :
          turn === 'NATIVE_TEAM_FOUR' && options.nativeNextPromptUi ? four :
          turn === 'NATIVE_TEAM_FIVE' && options.nativeNextPromptUi ? five :
          turn === 'NATIVE_TEAM_SIX' && options.nativeNextPromptUi ? six :
          turn === 'NATIVE_TEAM_SEVEN' && options.nativeNextPromptUi ? seven :
          turn === 'NATIVE_TEAM_EIGHT' && options.nativeNextPromptUi ? eight : two))[step];
      if (!action) {
        counters.set(turn, step + 1);
        emitResponse(
          response,
          ++sequence,
          { type: 'text', text: `DONE_${turn}` },
          typeof body.model === 'string' ? body.model : undefined
        );
        return;
      }
      const name = action.name === 'Bash' ? 'Bash' : mcp(action.name);
      assert.ok(tools.includes(name));
      counters.set(turn, step + 1);
      emitResponse(
        response,
        ++sequence,
        {
          type: 'tool_use',
          id: `native_${turn}_${step}`,
          name,
          input: action.input,
        },
        typeof body.model === 'string' ? body.model : undefined
      );
    })()
      .catch((error) => {
        failures.push(error instanceof Error ? error.message : 'fixture-failed');
        if (!response.headersSent) response.writeHead(400);
        response.end('TEST model fixture rejected request');
      })
      .finally(() => {
        if (originalDonorRead) pendingDonorReads--;
        if (originalLegacyRead) pendingLegacyReads--;
      });
  });
  server.requestTimeout = 15_000;
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const model = {
    url: `http://127.0.0.1:${address.port}`,
    crossTeamRequests: crossTeam?.requests ?? [],
    ordinaryRequests: ordinary?.requests ?? [],
    compactionRequests: compaction?.requests ?? [],
    ...(schedules ? { scheduleRequests: schedules.requests } : {}),
    ...(commands ? { commandRequests: commands.requests } : {}),
    ...(extensions ? { extensionRequests: extensions.requests } : {}),
    get compactionTokenRequests() {
      return compactionTokenRequests;
    },
    observations,
    ...(options.nativeNextPromptUi ? { suggestionRequests } : {}),
    ...(options.mixedTaskNotifications ? { notificationObservations } : {}),
    ...(nativeMember ? { nativeMemberObservations: nativeMember.observations } : {}),
    ...(groupChats ? { groupRequests: groupChats.requests } : {}),
    ...(options.holdInitialTurnResponse ? { heldInitialRequests } : {}),
    probes,
    ...(options.currentLegacySource
      ? {
          currentLegacyTurns,
          currentLegacyProbes,
          currentLegacyHostProbes,
          currentLegacyCatalogRequests,
          finishCurrentLegacySource: async () => {
            assert.ok(currentLegacyOpen, 'close the original current-legacy epoch once');
            currentLegacyOpen = false;
            const deadline = Date.now() + 15_000;
            while (pendingLegacyReads && Date.now() < deadline)
              await new Promise<void>((resolve) => setTimeout(resolve, 100));
            assert.equal(pendingLegacyReads, 0, 'original legacy reads settle before consumer');
            assert.equal(currentLegacyTurns.length, 1);
            assert.deepEqual(failures, []);
            return structuredClone({
              turns: currentLegacyTurns,
              probes: currentLegacyProbes,
              tokenRequests: currentLegacyTokenRequests,
              catalogRequests: currentLegacyCatalogRequests,
              preconnectRequests: currentLegacyPreconnectRequests,
            });
          },
        }
      : {}),
    ...(options.donorSavedProbes
      ? {
          donorSavedProbes,
          finishDonorSavedProbes: async () => {
            assert.ok(
              options.donorSavedProbes && donorSavedOpen,
              'close the original donor epoch once'
            );
            donorSavedOpen = false;
            const deadline = Date.now() + 15_000;
            while (pendingDonorReads && Date.now() < deadline)
              await new Promise<void>((resolve) => setTimeout(resolve, 100));
            assert.equal(pendingDonorReads, 0, 'original donor HTTP reads settle before consumer');
            assert.deepEqual(failures, []);
            return structuredClone(donorSavedProbes);
          },
        }
      : {}),
    unexpectedNoToolsRequests,
    failures,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
  if (options.currentLegacySource) {
    Object.defineProperty(model, 'currentLegacyCatalogRequests', {
      enumerable: true,
      configurable: true,
      get: () => currentLegacyCatalogRequests,
    });
  }
  return model;
}
