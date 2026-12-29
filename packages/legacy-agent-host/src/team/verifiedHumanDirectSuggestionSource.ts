import { digest } from './identity.js';
import { capturedBinding, memberBinding } from './DeliveryRecovery.js';

import type { JsonValue } from '../contracts.js';
import type {
  CommandReceipt,
  DeliveryIntent,
  TeamGrant,
  TeamMember,
} from './contracts.js';

interface RetainedHumanDirectSource {
  readonly intent: DeliveryIntent;
  readonly receipt: CommandReceipt | undefined;
  readonly grant: Pick<TeamGrant, 'principalId' | 'memberName'>;
  readonly members: readonly TeamMember[];
  readonly inbox: readonly JsonValue[];
  readonly inboxByMessageId?: ReadonlyMap<string, readonly JsonValue[]>;
}

/**
 * Original Team product facts, not current sender permissions, determine
 * whether a retained native turn was a human-authored one-to-one message.
 * This pure proof cannot grant authority. Only an already-authorized
 * historical reader may use it, after validating the exact Runtime receipt.
 */
export function verifiedRetainedHumanDirectSource(
  input: RetainedHumanDirectSource
): { readonly memberId: string; readonly messageId: string } | null {
  const { intent, receipt, grant } = input;
  if (
    !receipt ||
    receipt.command.operation !== 'message.send' ||
    receipt.phase !== 'completed' ||
    receipt.group !== undefined ||
    receipt.crossTeam !== undefined ||
    receipt.principalId !== intent.principalId ||
    receipt.effects.deliveryId !== intent.deliveryId ||
    receipt.effects.messageId !== intent.messageId ||
    receipt.deliveryBinding === undefined ||
    digest(memberBinding(receipt.deliveryBinding)) !==
      digest(memberBinding(capturedBinding(intent))) ||
    grant.principalId !== intent.principalId ||
    grant.memberName !== 'user'
  ) return null;

  const member = input.members.find(
    (candidate) =>
      candidate.delivery !== undefined &&
      digest(memberBinding(candidate.delivery)) === digest(memberBinding(intent.binding))
  );
  if (
    !member ||
    member.name !== receipt.command.payload.to ||
    member.memberId !== intent.binding.memberId
  ) return null;

  // A matching messageId is not enough: group and cross-team records also
  // carry message IDs. Require the actual saved direct human inbox row.
  const rows = input.inboxByMessageId
    ? input.inboxByMessageId.get(intent.messageId) ?? []
    : input.inbox.filter((value) => {
    if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
    const row = value as Record<string, JsonValue>;
    return row.messageId === intent.messageId;
  });
  if (rows.length !== 1) return null;
  const row = rows[0] as Record<string, JsonValue>;
  if (
    row.from !== 'user' ||
    row.to !== member.name ||
    row.text !== receipt.command.payload.text ||
    row.timestamp !== receipt.createdAt ||
    row.groupChatId !== undefined ||
    row.groupMessageId !== undefined ||
    row.crossTeamMessageId !== undefined
  ) return null;

  return Object.freeze({ memberId: member.memberId, messageId: intent.messageId });
}

/** Suggestions still require current sender authority as well as original provenance. */
export function verifiedHumanDirectSuggestionSource(
  input: RetainedHumanDirectSource & { readonly grant: TeamGrant }
): ReturnType<typeof verifiedRetainedHumanDirectSource> {
  const { grant } = input;
  if (
    grant.revoked === true ||
    !grant.permissions.includes('read') ||
    !grant.permissions.includes('message.write')
  ) return null;
  return verifiedRetainedHumanDirectSource(input);
}
