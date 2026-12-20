import { groupInboundText, groupTargetCommand } from '../group-chats/groupDelivery.js';
import type { CapturedGroupIntent } from '../group-chats/groupCommandRecords.js';
import { crossTeamInboundText, crossTeamTargetCommand } from '../cross-team/crossTeamInbound.js';
import { digest } from './identity.js';
import { parseNativeSessionCommand } from './nativeSessionCommand.js';
import type { CapturedCrossTeamIntent } from '../cross-team/contracts.js';
import { createRequire } from 'node:module';

import { TeamOwnerError } from './contracts.js';

import type { LeadRosterContext, TeamCommand } from './contracts.js';

const require = createRequire(import.meta.url);
const { agentBlocks, protocols } = require('agent-teams-controller') as {
  agentBlocks: { wrapAgentBlock(text: string): string };
  protocols: {
    buildActionModeProtocolText(delegateDescription: string): string;
    MEMBER_DELEGATE_DESCRIPTION: string;
    buildActionModeProtocol(): string;
    buildActionModeAgentBlock(mode: 'do' | 'ask' | 'delegate'): string;
    buildLeadRosterContextBlock(
      teamName: string,
      leadName: string,
      teammates: LeadRosterContext['teammates']
    ): string | null;
  };
};

type MessagePayload = Extract<TeamCommand, { operation: 'message.send' }>['payload'];

/** Sender attribution and the one visible reply path for an agent-authored message. */
function teammateMessageNotice(sender: string): string {
  return [
    `You received a message from your teammate "${sender}" (a team member, not the human user).`,
    `If it needs an answer or action from you, reply with the team MCP message_send tool to="${sender}" with a new unique commandId. Normal assistant text is not delivered to teammates.`,
    'Do not send acknowledgement-only replies.',
  ].join('\n');
}

/** Immutable rich-message content, shared by initial publication and recovery authorization. */
export function formatTeamMessage(
  payload: MessagePayload,
  actor: string,
  messageId: string,
  recipientRole: 'lead' | 'member' = 'member',
  crossTeam?: CapturedCrossTeamIntent,
  group?: CapturedGroupIntent,
  leadRoster?: LeadRosterContext
): string {
  if (payload.nativeCommand && (crossTeam || group)) throw new TeamOwnerError('forbidden');
  if (group) {
    if (
      crossTeam ||
      digest(payload) !== digest(groupTargetCommand(group).payload) ||
      group.message.messageId !== messageId
    )
      throw new TeamOwnerError('hold');
    return groupInboundText(group);
  }
  if (crossTeam) {
    if (
      messageId !== crossTeam.request.messageId ||
      digest(payload) !== digest(crossTeamTargetCommand(crossTeam).payload)
    )
      throw new TeamOwnerError('hold');
    return crossTeamInboundText(crossTeam);
  }
  if (payload.messageId !== undefined && payload.messageId !== messageId)
    throw new TeamOwnerError('hold');
  if (payload.nativeCommand) {
    const command = parseNativeSessionCommand(payload.text);
    if (!command || actor !== 'user' || recipientRole !== 'lead' || payload.attachments?.length)
      throw new TeamOwnerError('forbidden');
    return command.raw;
  }
  // Only a receipt that captured a roster adds it; older receipts keep their exact bytes.
  const roster = leadRoster && actor === 'user'
    ? protocols.buildLeadRosterContextBlock(leadRoster.teamName, payload.to, leadRoster.teammates)
    : null;
  // Existing durable plain-text commands must keep their original native input bytes.
  if (
    payload.messageId === undefined &&
    payload.summary === undefined &&
    payload.actionMode === undefined && payload.autonomousGoal === undefined
  ) {
    // A teammate's plain message must name its sender and say how to answer: bare text reads as
    // anonymous input and a plain assistant reply never reaches the sender.
    if (actor !== 'user') return `${agentBlocks.wrapAgentBlock(teammateMessageNotice(actor))}\n\n${payload.text}`;
    return roster ? `${agentBlocks.wrapAgentBlock(roster)}\n\n${payload.text}` : payload.text;
  }
  const metadata = {
    from: actor,
    to: payload.to,
    messageId,
    ...(payload.summary?.trim() ? { summary: payload.summary.trim() } : {}),
    ...(payload.actionMode ? { actionMode: payload.actionMode } : {}),
    ...(payload.taskRefs?.length ? { taskRefs: payload.taskRefs } : {}),
  };
  const protocol = payload.actionMode
    ? recipientRole === 'lead'
      ? protocols.buildActionModeProtocol()
      : protocols.buildActionModeProtocolText(protocols.MEMBER_DELEGATE_DESCRIPTION)
    : '';
  const visibleReply =
    actor === 'user' && !payload.autonomousGoal
      ? [
          'You received a direct message from the human user via the UI.',
          'CRITICAL: Send your human-readable reply with the exposed team MCP message_send tool to="user", including commandId and text.',
          'Use a new stable commandId for each distinct reply; retain that ID when looking up or retrying the same reply.',
          'Do not reuse the incoming messageId as a reply commandId.',
          'Normal assistant text alone does not appear in the UI message thread. If you need to consult a teammate first, send the user a brief acknowledgement, then send the final answer when ready.',
        ].join('\n')
      : '';
  return [
    agentBlocks.wrapAgentBlock(
      [protocol, visibleReply, roster ?? '', ...(payload.autonomousGoal ? [
        'The user enabled Continue until done for this objective. Read goal_status for scope and limits. Continue eligible work; respect approvals, Stop, exact task review and unresolved effects. Use member_work_sync_status/report for actionable work and bounded waits.',
        'When the objective and required verification are complete, call goal_propose with the final result and exact evidence references, then finish this turn. Host will wait for all relevant native inputs to settle and publish the accepted result once. Progress messages remain allowed; do not send a second final answer.',
      ] : []), `Message context: ${JSON.stringify(metadata)}`]
        .filter(Boolean)
        .join('\n')
    ),
    payload.actionMode ? protocols.buildActionModeAgentBlock(payload.actionMode) : '',
    payload.text,
  ]
    .filter((part) => part !== '')
    .join('\n\n');
}
