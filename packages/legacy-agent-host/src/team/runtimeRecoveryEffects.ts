import { listTeamCommandEntries, readProductCommand } from './commandEntries.js';
import { TeamOwnerError } from './contracts.js';
import { digest } from './identity.js';
import { deliveryFingerprint } from '../runtime/identity.js';
import type { RuntimeInput } from '../runtime/contracts.js';
import type { TeamGrant } from './contracts.js';
import type { TeamStore } from './ports.js';
import type { ToolInputCause } from './lookupEvidenceCause.js';

/** Called under the original Team read fence after the caller captured the exact Runtime input. */
export function inspectRuntimeRecoveryEffects(options: {
  store: TeamStore;
  input: RuntimeInput;
  actor: TeamGrant;
  grants: readonly TeamGrant[];
  cause: ToolInputCause | null;
}): 'answered' | 'none' | 'unknown' {
  const { input, actor, cause } = options;
  if (input.phase !== 'terminal' || input.terminal !== 'failed' ||
      input.fingerprint !== deliveryFingerprint(input.intent) ||
      !cause || !('messageCommandId' in cause) || cause.inputId !== input.intent.inputId ||
      cause.deliveryId !== input.intent.deliveryId || cause.messageId !== input.intent.messageId ||
      digest(cause.binding) !== digest(input.intent.binding)) return 'unknown';
  const original = readProductCommand(options.store, cause.messageCommandId);
  if (!original || original.phase !== 'completed' || original.command.operation !== 'message.send' ||
      original.group || original.crossTeam || original.effects.deliveryId !== input.intent.deliveryId ||
      original.effects.messageId !== input.intent.messageId) return 'unknown';
  const senders = options.grants.filter(grant => grant.principalId === original.principalId && !grant.revoked);
  if (senders.length !== 1 || !senders[0]!.memberName || actor.memberName === senders[0]!.memberName)
    return 'unknown';
  const sender = senders[0]!.memberName;
  const source = { binding: input.intent.binding, inputId: input.intent.inputId,
    operationRef: input.operationRef, inputFingerprint: input.fingerprint };
  const started = Date.parse(original.createdAt);
  if (!Number.isFinite(started)) throw new TeamOwnerError('hold');
  let unknown = false;
  for (const receipt of listTeamCommandEntries(options.store)) {
    if (!('family' in receipt) && receipt.recoverySource &&
        digest(receipt.recoverySource) === digest(source)) {
      if (receipt.phase === 'completed') return 'answered';
      if (receipt.phase !== 'rejected') unknown = true;
      continue;
    }
    if (receipt.principalId !== actor.principalId) continue;
    if ('family' in receipt) {
      if (receipt.family !== 'work-sync' || receipt.operation !== 'report' ||
          receipt.nativeInput.original.inputId !== source.inputId ||
          receipt.nativeInput.original.operationRef !== source.operationRef ||
          receipt.nativeInput.original.fingerprint !== source.inputFingerprint ||
          digest(receipt.nativeInput.team.source) !== digest(source.binding)) continue;
      if (receipt.phase !== 'completed') { unknown = true; continue; }
      const result = receipt.result;
      if (!result || typeof result !== 'object' || Array.isArray(result) || typeof result.accepted !== 'boolean') {
        unknown = true; continue;
      }
      if (result.accepted) return 'answered';
      continue;
    }
    if (receipt.command.operation !== 'message.send' || receipt.group || receipt.crossTeam ||
        receipt.command.payload.to !== sender || Date.parse(receipt.createdAt) < started ||
        receipt.phase === 'rejected') continue;
    const from = receipt.nativeInputSource ?? receipt.goal?.source;
    if (!from) { unknown = true; continue; }
    if (digest(from) !== digest(source)) continue;
    if (receipt.phase === 'completed') return 'answered';
    unknown = true;
  }
  return unknown ? 'unknown' : 'none';
}
