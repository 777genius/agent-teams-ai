import { RuntimeOwnerError } from '../runtime/contracts.js';
import { runtimeDigest } from '../runtime/identity.js';
import { conversationGaps } from '../runtime/runtimeConversation.js';
import { CONVERSATION_LIMITS } from '../runtime/activityContracts.js';
import { readRuntimeActivitySources } from './runtimeActivitySources.js';
import type { RuntimeActivityEntry } from './runtimeActivitySources.js';
import type { RuntimeOwner } from '../runtime/RuntimeOwner.js';
import type { RuntimeConversationGap } from '../runtime/activityContracts.js';
import type { HostedTeam } from './MemberEntry.js';
import type { RetainedNativeLaunch } from './createRuntimeNativeMemberCreation.js';
import type { TeamConversationCapture, TeamConversationView } from '../team/ownerMessageReads.js';
import type { ImmutableDelivery } from '../team/contracts.js';
import type { JsonValue } from '../contracts.js';

interface ConversationOptions {
  team: HostedTeam | undefined;
  principalId: string;
  entries: readonly RuntimeActivityEntry[];
  launches: ReadonlyMap<string, RetainedNativeLaunch>;
  runtime: Pick<RuntimeOwner, 'readConversation' | 'readCapturedSession'>;
  assertCurrent(): void;
}
/** Captured conversation members and validated retained lineage only; no scan or runnable recipe. */
export function readTeamConversation(
  options: ConversationOptions,
  captured: Readonly<TeamConversationCapture>,
  mode: 'metadata' | 'messages'
): TeamConversationView {
  options.assertCurrent();
  const team = options.team;
  if (!team || options.principalId !== captured.principalId ||
      runtimeDigest(team.definition.binding) !== runtimeDigest(captured.binding))
    throw new RuntimeOwnerError('forbidden');
  const members = captured.members ?? (captured.visible && captured.lead ? [captured.lead] : []);
  const selected = options.entries.filter(entry => entry.binding.teamId === captured.binding.teamId &&
    members.some(member => member.memberId === entry.binding.memberId));
  // Filter before lineage expansion and any member-record read, including metadata polling.
  const sources = readRuntimeActivitySources(selected, options.launches, captured.binding.teamId)
    .sort((a, b) => runtimeDigest(a.binding).localeCompare(runtimeDigest(b.binding)));
  const revisions: { binding: string; session: string; revision: string }[] = [];
  const gaps = new Set<RuntimeConversationGap>();
  const messages: { value: JsonValue; order: string }[] = [];
  for (const source of sources) {
    options.assertCurrent();
    const member = members.find(row => row.memberId === source.binding.memberId);
    if (!member ||
        source.binding.backendId !== captured.binding.backendId ||
        source.team.definition.binding.teamId !== captured.binding.teamId ||
        !source.costScope || !/^[a-f0-9]{64}$/u.test(source.costScope))
      throw new RuntimeOwnerError('hold');
    const original = source.team.definition.members.find(row => row.memberId === source.binding.memberId);
    if (!original || original.name !== member.name)
      throw new RuntimeOwnerError('hold');
    const lead = original.role === 'lead' && original.memberId === captured.lead?.memberId;
    let value: ReturnType<RuntimeOwner['readConversation']>;
    try {
      value = options.runtime.readConversation(source.binding, mode, source.recordRequired);
    } catch (error) {
      if (!lead && error instanceof RuntimeOwnerError && error.code === 'hold') {
        gaps.add('retention');
        continue;
      }
      throw error;
    }
    if (runtimeDigest(value.binding) !== runtimeDigest(source.binding)) throw new RuntimeOwnerError('hold');
    revisions.push({ binding: runtimeDigest(source.binding), session: source.costScope, revision: value.revision });
    for (const gap of value.gaps) gaps.add(gap);
    let record: ReturnType<RuntimeOwner['readCapturedSession']>['record'] | undefined;
    if (!lead && mode === 'messages' && (value.messages?.length ?? 0) > 0) {
      try {
        record = options.runtime.readCapturedSession(source.binding).record;
      } catch (error) {
        if (error instanceof RuntimeOwnerError && error.code === 'hold') {
          gaps.add('retention');
          continue;
        }
        throw error;
      }
      if (!record) {
        gaps.add('retention');
        continue;
      }
    }
    if (record && runtimeDigest(record.binding) !== runtimeDigest(source.binding))
      throw new RuntimeOwnerError('hold');
    if (mode === 'metadata') continue;
    const retainedByMessage = new Map<string, boolean | null>();
    if (!lead && record) {
      const candidates = new Map<string, { raw: ImmutableDelivery; operationRef: string }>();
      for (const message of value.messages ?? []) {
        const key = JSON.stringify([message.inputId, message.operationRef]);
        if (retainedByMessage.has(key) || candidates.has(key)) continue;
        const inputs = record.inputs.filter(input => input.intent.inputId === message.inputId &&
          input.operationRef === message.operationRef);
        if (inputs.length === 1)
          candidates.set(key, { raw: inputs[0]!.intent, operationRef: message.operationRef });
        else retainedByMessage.set(key, false);
      }
      const requests = [...candidates.values()];
      const results = source.team.owner.isRetainedHumanDirectDeliveries(requests);
      [...candidates.keys()].forEach((key, index) => retainedByMessage.set(key, results[index] ?? false));
    }
    for (const message of value.messages ?? []) {
      if (!lead) {
        const retained = retainedByMessage.get(JSON.stringify([message.inputId, message.operationRef])) ?? false;
        if (retained === null) {
          gaps.add('retention');
          continue;
        }
        if (!retained) continue;
      }
      const text = message.blocks.map(block => block.text).join('\n');
      if (!text.trim()) continue;
      messages.push({ order: message.observedAt + ':' + runtimeDigest(source.binding) + ':' +
        String(message.firstSequence).padStart(16, '0'),
      value: { from: original.name, to: 'user', text, timestamp: message.observedAt,
        read: true, source: lead ? 'lead_session' : 'runtime_delivery', messageId: message.messageId,
        ...(lead ? { leadSessionId: 'host-lead-' + source.costScope } : {}) } });
    }
    // Bound the accumulator while reading each source; never retain all source files together.
    messages.sort((a, b) => a.order.localeCompare(b.order));
    while (messages.length > CONVERSATION_LIMITS.messages ||
        Buffer.byteLength(JSON.stringify(messages)) > CONVERSATION_LIMITS.bytes) {
      messages.shift(); gaps.add('retention');
    }
  }
  options.assertCurrent();
  return {
    revision: runtimeDigest({
      binding: captured.binding,
      lead: captured.lead ?? null,
      members,
      visible: captured.visible,
      sources: revisions,
      // ACK recovery changes the Team-owned outbox, not the Runtime session file.
      deliveryRevision: team.owner.conversationRevision(),
    }),
    gaps: conversationGaps([...gaps]),
    ...(mode === 'messages' ? { messages: messages.map(row => row.value) } : {}),
  };
}
