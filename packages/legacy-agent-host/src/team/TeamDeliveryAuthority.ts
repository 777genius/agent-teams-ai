import { assertGroupOriginal } from '../group-chats/groupDelivery.js';
import { assertTeamExecutionAllowed, teamExecutionAllowed } from './teamLifecycleAdmission.js';
import { TeamOwnerError } from './contracts.js';
import { digest, effectId, safeSegment } from './identity.js';
import { verifiedHumanDirectSuggestionSource, verifiedRetainedHumanDirectSource } from './verifiedHumanDirectSuggestionSource.js';
import { capturedBinding, deliveryIdentity, memberBinding } from './DeliveryRecovery.js';
import { readProductCommand } from './commandEntries.js';
import { formatTeamMessage } from './formatTeamMessage.js';
import { teamCommandFingerprint } from './teamCommandFingerprint.js';
import { deliveryFingerprint } from '../runtime/identity.js';
import { RuntimeOwnerError } from '../runtime/contracts.js';
import type { TeamInputPreflight, TeamStore, TeamRuntimeBindings } from './ports.js';
import type { JsonValue } from '../contracts.js';
import type { OwnerState } from './ownerState.js';
import type { TaskRecovery } from './TaskRecovery.js';
import type {
  TeamBinding,
  TeamGrant,
  CommandReceipt,
  RuntimeMemberBinding,
  ImmutableDelivery,
  DeliveryIntent,
} from './contracts.js';
import type { CapturedCrossTeamIntent } from '../cross-team/contracts.js';

/** The same grant policy for an ordinary fresh read and a closed same-state authority read. */
export function authorizeTeamGrant(
  state: OwnerState,
  store: TeamStore,
  principalId: string,
  permission: TeamGrant['permissions'][number]
): TeamGrant {
  if (permission === 'task.write' || permission === 'message.write')
    assertTeamExecutionAllowed(state, store);
  const grant = state.grants.find((entry) => entry.principalId === principalId);
  if (!grant || grant.revoked || !grant.permissions.includes(permission))
    throw new TeamOwnerError('forbidden');
  return grant;
}

/** Exact Team delivery identities: live effect gates and owned registrations for read-only history. */
export function createTeamDeliveryAuthority(options: {
  binding: TeamBinding;
  store: TeamStore;
  /** Original inbox reader remains Team-owned; no second message ledger. */
  readInbox?: (memberName: string) => JsonValue[];
  readInboxStrict?: (memberName: string) => JsonValue[];
  state(): OwnerState;
  authorize(principalId: string, permission: 'read' | 'message.write'): TeamGrant;
  runtimeBindings?: TeamRuntimeBindings | undefined;
  /** Exact retained Team registration permits history lookup, never fresh input admission. */
  hasRuntimeCapture?(principalId: string, binding: RuntimeMemberBinding): boolean;
  taskRecovery: Pick<TaskRecovery, 'authorizeRetraction' | 'retracting' | 'owns'>;
  taskAuthorityCurrent(receipt: CommandReceipt): boolean;
  inputPreflight: TeamInputPreflight;
  authorizeRetainedCancellation?(raw: ImmutableDelivery): boolean;
  retractingRetainedDelivery?(raw: ImmutableDelivery): boolean;
  crossTeamSourceAuthority?: ((intent: CapturedCrossTeamIntent) => boolean) | undefined;
}) {
  function runtimeAccess(
    principalId: string,
    binding: RuntimeMemberBinding,
    action: 'read' | 'control' | 'provider',
    beforeProviderAccess?: () => void
  ): boolean {
    if (beforeProviderAccess !== undefined && action !== 'provider') return false;
    if (action === 'provider') {
      return options.store.fenced(() => {
        beforeProviderAccess?.();
        return memberAuthorized(binding, 'admit') && runtimeAccess(principalId, binding, 'control');
      });
    }
    return options.store.fenced(() => {
      try {
        const grant = options.authorize(principalId, 'read');
        return runtimeAccessInState(options.state(), grant, binding, action);
      } catch {
        return false;
      }
    });
  }

  function runtimeAccessInState(
    state: OwnerState,
    grant: TeamGrant,
    binding: RuntimeMemberBinding,
    action: 'read' | 'control'
  ): boolean {
    const member = state.members.find(
      (candidate) =>
        candidate.delivery &&
        (digest(memberBinding(candidate.delivery)) === digest(memberBinding(binding)) ||
          (action === 'read' &&
            options.runtimeBindings?.retained(memberBinding(candidate.delivery), binding)))
    );
    if (!member) return false;
    return (
      action === 'read' ||
      grant.permissions.includes('admin') ||
      (member.name === grant.memberName &&
        (grant.permissions.includes('task.write') || grant.permissions.includes('message.write')))
    );
  }

  /** Synchronous Runtime-fence callback; callers separately authenticate user/admin control. */
  function authorizeMember(
    binding: RuntimeMemberBinding,
    action: 'read' | 'admit' | 'dispatch' | 'control'
  ): boolean {
    return options.store.fenced(() => memberAuthorized(binding, action));
  }

  /** Runtime passes the original persisted input identity, never an actor claimed by a tool.
   * Read-only history retains its owned registration; effects still require current live authority.
   */
  function authorizeIntent(
    raw: ImmutableDelivery,
    action: 'read' | 'admit' | 'dispatch' | 'control' = 'admit'
  ): boolean {
    return options.store.fenced(() => {
      // A refusal here is final for a queued input, so a pause of its member must hold it instead.
      if (action === 'dispatch' && (memberPaused(raw.binding) || leadRestarting(raw.binding))) throw new RuntimeOwnerError('hold');
      try {
        if (
          (action === 'control' || action === 'read') &&
          (options.taskRecovery.authorizeRetraction(raw) ||
            options.authorizeRetainedCancellation?.(raw))
        )
          return true;
        if (
          (action === 'admit' || action === 'dispatch') &&
          (options.taskRecovery.retracting(raw) || options.retractingRetainedDelivery?.(raw))
        )
          return false;
        safeSegment(raw.deliveryId);
        const intent = options.store.read<DeliveryIntent>(`outbox/${raw.deliveryId}.json`);
        return (
          !!intent &&
          digest(deliveryIdentity(raw)) === digest(deliveryIdentity(intent)) &&
          deliveryAuthorized(intent, action === 'read' ? 'read' : 'admit')
        );
      } catch {
        return false;
      }
    });
  }

  /** The lead takes no input between its restart's checkpoint and the published or rejected result. */
  function leadRestarting(binding: RuntimeMemberBinding): boolean {
    return !!options.state().rosterCommands?.some((row) =>
      row.leadRuntime?.phase === 'pending' && row.leadRuntime.source.memberId === binding.memberId);
  }

  /** A live edit, Restart or Skip in progress; an unreadable launch says no more than that either. */
  function memberPaused(binding: RuntimeMemberBinding): boolean {
    const delivery = options.state().members.find((member) => member.memberId === binding.memberId)?.delivery;
    if (!delivery || digest(memberBinding(delivery)) !== digest(memberBinding(binding))) return false;
    try {
      return options.runtimeBindings?.current(memberBinding(delivery))?.workAllowed === false;
    } catch {
      return true;
    }
  }

  function memberAuthorized(
    binding: RuntimeMemberBinding,
    action: 'read' | 'admit' | 'dispatch' | 'control'
  ): boolean {
    try {
      return memberAuthorizedInState(options.state(), binding, action);
    } catch {
      return false;
    }
  }

  function memberAuthorizedInState(
    state: OwnerState,
    binding: RuntimeMemberBinding,
    action: 'read' | 'admit' | 'dispatch' | 'control'
  ): boolean {
    try {
      if (
        (action === 'admit' || action === 'dispatch') &&
        !teamExecutionAllowed(state, options.store)
      )
        return false;
      const member = state.members.find(
        (candidate) =>
          candidate.delivery &&
          digest(memberBinding(candidate.delivery)) === digest(memberBinding(binding))
      );
      if (!member) return false;
      if (
        (action === 'admit' || action === 'dispatch') &&
        options.runtimeBindings?.current(memberBinding(member.delivery!))?.workAllowed === false
      )
        return false;
      return state.grants.some(
        (grant) =>
          grant.memberName === member.name &&
          !grant.revoked &&
          grant.permissions.includes('read') &&
          (action === 'read' ||
            action === 'control' ||
            grant.permissions.includes('message.write') ||
            grant.permissions.includes('task.write'))
      );
    } catch {
      return false;
    }
  }

  /** Called under the same Team fence as mutations/revoke and outbox publication. */
  function deliveryAuthorized(intent: DeliveryIntent, action: 'read' | 'admit' = 'admit'): boolean {
    try {
      if (intent.schemaVersion !== 1) return false;
      // Stopped/replaced cohorts retain their exact delivery receipts. Read their original
      // registration under the current read grant; effects still require the live admit gate.
      const memberAvailable = action === 'read'
        ? runtimeAccess(intent.principalId, memberBinding(intent.binding), 'read') ||
          options.hasRuntimeCapture?.(intent.principalId, memberBinding(intent.binding)) === true
        : !leadRestarting(intent.binding) && memberAuthorized(intent.binding, 'admit');
      if (!memberAvailable) return false;
      const receipt = readProductCommand(options.store, intent.commandId);
      if (receipt?.group) assertGroupOriginal(options.store, options.binding, receipt.group);
      if (receipt?.crossTeam && !crossTeamOriginalAuthorized(receipt.crossTeam)) return false;
      if (receipt && receipt.command.operation !== 'message.send')
        return options.taskAuthorityCurrent(receipt) && options.taskRecovery.owns(intent, receipt);
      const grant = options.authorize(intent.principalId, 'message.write');
      if ((grant.revision ?? 1) !== intent.authorityRevision) return false;
      if (
        !receipt ||
        receipt.command.operation !== 'message.send' ||
        receipt.phase === 'rejected' ||
        receipt.principalId !== intent.principalId ||
        receipt.effects.messageId !== intent.messageId ||
        receipt.effects.deliveryId !== intent.deliveryId ||
        intent.inputId !== intent.deliveryId ||
        formatTeamMessage(
          receipt.command.payload,
          grant.memberName,
          receipt.effects.messageId,
          receipt.messageRecipientRole,
          receipt.crossTeam,
          receipt.group,
          receipt.leadRoster
        ) !== intent.content ||
        digest(intent.attachments ?? []) !== digest(receipt.command.payload.attachments ?? []) ||
        !receipt.deliveryBinding ||
        digest(receipt.deliveryBinding) !== digest(capturedBinding(intent)) ||
        receipt.authorityRevision !== intent.authorityRevision ||
        receipt.fingerprint !== teamCommandFingerprint(receipt)
      )
        return false;
      const member = options
        .state()
        .members.find((candidate) => candidate.memberId === intent.binding.memberId);
      return (
        !!member &&
        member.name === receipt.command.payload.to &&
        (receipt.messageRecipientRole === undefined ||
          member.role === receipt.messageRecipientRole) &&
        (grant.memberName !== 'user' ||
          receipt.command.payload.actionMode !== 'delegate' ||
          member.role === 'lead')
      );
    } catch {
      return false;
    }
  }

  /** Same input addressed to its member's current generation of this launch, or nothing.
   * An explicit cancellation keeps its own durable record, also when Runtime had already dropped the input; goal inputs and self-nudges have their own continuation. */
  function transferredDelivery(intent: DeliveryIntent): DeliveryIntent | undefined {
    const delivery = options.state().members
      .find((member) => member.memberId === intent.binding.memberId)?.delivery;
    if (!delivery || delivery.runId !== intent.binding.runId ||
        delivery.generation === intent.binding.generation) return undefined;
    const receipt = readProductCommand(options.store, intent.commandId);
    if (receipt?.phase !== 'completed' || receipt.goal || receipt.workSyncNudge ||
        options.taskRecovery.retracting(intent) || options.authorizeRetainedCancellation?.(intent)) return undefined;
    const { runtimeReceipt: _receipt, ...original } = intent;
    const moved: DeliveryIntent = { ...original, phase: 'pending', binding: structuredClone(delivery),
      transferredFrom: capturedBinding(intent) };
    return deliveryAuthorized(moved) && options.inputPreflight(moved) ? moved : undefined;
  }

  /** The user alone decides whether an interrupted message is worth sending again; Host never repeats it. */
  function noteUnconfirmed(intent: DeliveryIntent): void {
    const receipt = readProductCommand(options.store, intent.commandId);
    if (receipt?.command.operation !== 'message.send' || receipt.group || receipt.crossTeam ||
        options.state().grants.find((grant) => grant.principalId === receipt.principalId)?.memberName !== 'user')
      return;
    const { to, text } = receipt.command.payload, inbox = options.readInbox?.('user') ?? [];
    const messageId = effectId('delivery-unconfirmed', intent.deliveryId);
    if (inbox.some((row) => (row as { messageId?: string } | null)?.messageId === messageId)) return;
    const excerpt = text.length > 200 ? text.slice(0, 200) + '...' : text;
    options.store.write('../inboxes/user.json', [...inbox, {
      from: 'system', to: 'user', messageId, timestamp: new Date().toISOString(), read: false,
      source: 'system_notification', summary: `Delivery to ${to} not confirmed`,
      text: `${to} restarted before confirming this message. Send it again if it is still needed:\n\n${excerpt}`,
    }]);
  }

  /** Trusted Host-only read, fully fenced on original saved Team/Runtime delivery facts. */
  function isOriginalHumanDirect(raw: ImmutableDelivery): boolean {
    return options.store.fenced(() => {
      try {
        if (!options.readInbox) return false;
        safeSegment(raw.deliveryId);
        const intent = options.store.read<DeliveryIntent>(`outbox/${raw.deliveryId}.json`);
        if (
          !intent ||
          digest(deliveryIdentity(raw)) !== digest(deliveryIdentity(intent)) ||
          !deliveryAuthorized(intent)
        ) return false;
        const members = options.state().members;
        const member = members.find((item) => item.memberId === intent.binding.memberId);
        if (!member) return false;
        return verifiedHumanDirectSuggestionSource({
          intent,
          receipt: readProductCommand(options.store, intent.commandId),
          grant: options.authorize(intent.principalId, 'read'),
          members,
          inbox: (options.readInboxStrict ?? options.readInbox)(member.name),
        }) !== null;
      } catch {
        return false;
      }
    });
  }

  function crossTeamOriginalAuthorized(intent: CapturedCrossTeamIntent): boolean {
    try {
      return options.crossTeamSourceAuthority?.(intent) === true;
    } catch {
      return false;
    }
  }
  /** Historical display proof only; never authorizes admission, suggestions or provider work. */
  function isRetainedHumanDirectWithinFence(
    raw: ImmutableDelivery,
    operationRef: string,
    inboxes: Map<string, JsonValue[]>,
    inboxIndexes: Map<string, ReadonlyMap<string, readonly JsonValue[]>>
  ): boolean {
    try {
      safeSegment(raw.deliveryId);
      const intent = options.store.read<DeliveryIntent>(`outbox/${raw.deliveryId}.json`);
      if (!intent || intent.phase === 'not_admitted' ||
          digest(deliveryIdentity(raw)) !== digest(deliveryIdentity(intent))) return false;
      const proof = intent.runtimeReceipt;
      if (!proof || typeof proof !== 'object' || Array.isArray(proof) ||
          proof.schemaVersion !== 1 || proof.inputId !== intent.inputId ||
          proof.operationRef !== operationRef || proof.fingerprint !== deliveryFingerprint(raw) ||
          !proof.binding || typeof proof.binding !== 'object' || Array.isArray(proof.binding) ||
          digest(memberBinding(proof.binding as unknown as RuntimeMemberBinding)) !==
            digest(memberBinding(intent.binding))) return false;
      const state = options.state();
      const member = state.members.find(row => row.memberId === intent.binding.memberId) ??
        state.removedMembers?.find(row => row.memberId === intent.binding.memberId);
      const grant = state.grants.find(row => row.principalId === intent.principalId);
      if (!member || !grant) return false;
      const receipt = readProductCommand(options.store, intent.commandId);
      if (!receipt || digest(receipt.binding) !== digest(options.binding) ||
          receipt.fingerprint !== teamCommandFingerprint(receipt) ||
          receipt.authorityRevision !== intent.authorityRevision ||
          receipt.goal !== undefined || receipt.hostCommand !== undefined || receipt.workSyncNudge !== undefined ||
          receipt.command.operation !== 'message.send' ||
          formatTeamMessage(receipt.command.payload, 'user', intent.messageId,
            receipt.messageRecipientRole, undefined, undefined, receipt.leadRoster) !== intent.content ||
          digest(intent.attachments ?? []) !== digest(receipt.command.payload.attachments ?? [])) return false;
      let inbox = inboxes.get(member.name);
      if (!inbox) {
        const readInbox = options.readInboxStrict;
        if (!readInbox) return false;
        inbox = readInbox(member.name);
        inboxes.set(member.name, inbox);
      }
      let inboxByMessageId = inboxIndexes.get(member.name);
      if (!inboxByMessageId) {
        const index = new Map<string, JsonValue[]>();
        for (const value of inbox) {
          if (value === null || typeof value !== 'object' || Array.isArray(value)) continue;
          const messageId = (value as Record<string, JsonValue>).messageId;
          if (typeof messageId !== 'string') continue;
          const rows = index.get(messageId) ?? [];
          rows.push(value);
          index.set(messageId, rows);
        }
        inboxByMessageId = index;
        inboxIndexes.set(member.name, inboxByMessageId);
      }
      return verifiedRetainedHumanDirectSource({ intent, receipt, grant,
        // Composition has validated this exact original Runtime lineage before this read.
        // Keep its delivery coordinate local; never replace or authorize the live roster.
        members: [{ ...member, delivery: { ...memberBinding(intent.binding), teamName: options.binding.teamName } }],
        inbox,
        inboxByMessageId,
      }) !== null;
    } catch (error) {
      if (error instanceof RuntimeOwnerError && error.code === 'hold') throw error;
      return false;
    }
  }
  function isRetainedHumanDirect(raw: ImmutableDelivery, operationRef: string): boolean {
    return options.store.fenced(() =>
      isRetainedHumanDirectWithinFence(raw, operationRef, new Map(), new Map())
    );
  }
  /** One fresh Team fence and one inbox snapshot per recipient for a whole conversation projection. */
  function isRetainedHumanDirectBatch(
    rows: readonly { raw: ImmutableDelivery; operationRef: string }[]
  ): (boolean | null)[] {
    return options.store.fenced(() => {
      const inboxes = new Map<string, JsonValue[]>();
      const inboxIndexes = new Map<string, ReadonlyMap<string, readonly JsonValue[]>>();
      return rows.map(row => {
        try {
          return isRetainedHumanDirectWithinFence(row.raw, row.operationRef, inboxes, inboxIndexes);
        } catch (error) {
          if (error instanceof RuntimeOwnerError && error.code === 'hold') return null;
          return false;
        }
      });
    });
  }
  return {
    runtimeAccess,
    authorizeMember,
    authorizeIntent,
    isOriginalHumanDirect,
    isRetainedHumanDirect,
    isRetainedHumanDirectBatch,
    /** Only TeamOwner's closed synchronous operation supplies this fresh full state. */
    providerAuthorized: (state: OwnerState, grant: TeamGrant, binding: RuntimeMemberBinding) =>
      memberAuthorizedInState(state, binding, 'dispatch') &&
      memberAuthorizedInState(state, binding, 'admit') &&
      runtimeAccessInState(state, grant, binding, 'control'),
    crossTeamOriginalAuthorized,
    admissible: (intent: DeliveryIntent) =>
      !options.taskRecovery.retracting(intent) && deliveryAuthorized(intent),
    transfers: {
      current: () => options.state().members.flatMap(({ delivery }) => delivery ?? []),
      transferred: transferredDelivery,
      unconfirmed: noteUnconfirmed,
    },
    deliveryAuthorized: (intent: DeliveryIntent) =>
      options.store.fenced(() => deliveryAuthorized(intent)),
  };
}
