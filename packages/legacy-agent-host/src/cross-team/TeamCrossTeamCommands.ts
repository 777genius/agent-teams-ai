import { crossTeamSenderCopy } from './crossTeamRecords.js';
import { validateCrossTeamIntent } from './validateCrossTeamIntent.js';
import { digest } from '../team/identity.js';
import { TeamOwnerError } from '../team/contracts.js';
import { teamCommandPath, listTeamCommandEntries } from '../team/commandEntries.js';

import type { TeamBinding } from '../team/contracts.js';
import type { TeamPolicyPort, TeamStore } from '../team/ports.js';
import type { CapturedCrossTeamIntent, BackendCrossTeamReceipt } from './contracts.js';

export interface CrossTeamCommandReceipt {
  schemaVersion: 1;
  family: 'cross-team';
  binding: TeamBinding;
  commandId: string;
  principalId: string;
  requestDigest: string;
  fingerprint: string;
  authorityRevision: number;
  intent: CapturedCrossTeamIntent;
  phase: 'prepared' | 'completed';
  result?: BackendCrossTeamReceipt;
}

export function crossTeamReceiptFingerprint(
  receipt: Omit<CrossTeamCommandReceipt, 'fingerprint' | 'phase' | 'result'>
): string {
  return digest({
    family: receipt.family,
    binding: receipt.binding,
    commandId: receipt.commandId,
    principalId: receipt.principalId,
    requestDigest: receipt.requestDigest,
    authorityRevision: receipt.authorityRevision,
    intent: receipt.intent,
  });
}
export function crossTeamIntentFingerprint(
  intent: Omit<CapturedCrossTeamIntent, 'authorityFingerprint'>
): string {
  return digest({
    commandId: intent.commandId,
    pair: intent.pair,
    request: intent.request,
    timestamp: intent.timestamp,
    targetCommandId: intent.targetCommandId,
  });
}
export function validateCrossTeamCommandReceipt(
  receipt: CrossTeamCommandReceipt
): CrossTeamCommandReceipt {
  validateCrossTeamIntent(receipt.intent);
  if (
    receipt.family !== 'cross-team' ||
    receipt.schemaVersion !== 1 ||
    !['prepared', 'completed'].includes(receipt.phase) ||
    !/^[a-f0-9]{64}$/.test(receipt.requestDigest) ||
    receipt.fingerprint !== crossTeamReceiptFingerprint(receipt) ||
    !Number.isSafeInteger(receipt.authorityRevision) ||
    receipt.authorityRevision < 1 ||
    receipt.intent.commandId !== receipt.commandId ||
    receipt.intent.authorityFingerprint !== crossTeamIntentFingerprint(receipt.intent) ||
    (receipt.phase === 'prepared' && Object.hasOwn(receipt, 'result')) ||
    (receipt.phase === 'completed' &&
      (!receipt.result ||
        receipt.result.kind !== 'cross-team-receipt' ||
        typeof receipt.result.deduplicated !== 'boolean' ||
        Object.keys(receipt.result).some(key => !['kind', 'commandId', 'messageId',
          'conversationId', 'toMember', 'phase', 'deduplicated'].includes(key)) ||
        receipt.result.phase !== 'completed' ||
        receipt.result.commandId !== receipt.commandId ||
        receipt.result.messageId !== receipt.intent.request.messageId ||
        receipt.result.conversationId !== receipt.intent.request.conversationId ||
        receipt.result.toMember !== receipt.intent.pair.target.recipient.name))
  )
    throw new TeamOwnerError('hold');
  return receipt;
}

/** Original pair admission shares the existing Team command namespace; it is not a delivery queue. */
export function createTeamCrossTeamCommands(options: {
  store: TeamStore;
  binding: TeamBinding;
  principalId: string;
  authorize(action: 'read' | 'write'): number;
  reserved(commandId: string): boolean;
  policy?: Pick<TeamPolicyPort, 'readSentMessages' | 'appendSentMessage'>;
  invalidate?(): void;
  canReadAll?(): boolean;
}) {
  const { store, binding, principalId } = options;
  function read(commandId: string, history = false): CrossTeamCommandReceipt | undefined {
    const receipt = store.read<CrossTeamCommandReceipt>(teamCommandPath(commandId));
    if (!receipt) return undefined;
    validateCrossTeamIntent(receipt.intent);
    if (receipt.family !== 'cross-team') throw new TeamOwnerError('conflict');
    validateCrossTeamCommandReceipt(receipt);
    if (receipt.commandId !== commandId || digest(receipt.binding) !== digest(binding))
      throw new TeamOwnerError('hold');
    if (receipt.principalId !== principalId && !(history && options.canReadAll?.()))
      throw new TeamOwnerError('forbidden');
    return receipt;
  }
  function assertWritable(receipt: CrossTeamCommandReceipt): void {
    options.authorize('read');
    if (options.authorize('write') !== receipt.authorityRevision) throw new TeamOwnerError('hold');
    const current = read(receipt.commandId);
    if (!current || current.fingerprint !== receipt.fingerprint) throw new TeamOwnerError('hold');
  }
  function prospective(commandId: string, requestDigest: string, authorityRevision: number,
    createOriginalIntent: () => CapturedCrossTeamIntent): CrossTeamCommandReceipt {
    const intent = structuredClone(createOriginalIntent());
    validateCrossTeamIntent(intent);
    if (intent.commandId !== commandId || intent.pair.ownerId !== binding.backendId ||
        intent.pair.source.teamId !== binding.teamId || intent.pair.source.teamName !== binding.teamName ||
        intent.pair.source.principalId !== principalId || intent.pair.source.grantRevision !== authorityRevision)
      throw new TeamOwnerError('invalid');
    const value = { schemaVersion: 1 as const, family: 'cross-team' as const,
      binding: structuredClone(binding), commandId, principalId, requestDigest, authorityRevision, intent };
    return { ...value, fingerprint: crossTeamReceiptFingerprint(value), phase: 'prepared' };
  }
  function sameCompletedOriginal(current: CrossTeamCommandReceipt, original: CrossTeamCommandReceipt): boolean {
    if (original.phase !== 'prepared' || current.phase !== 'completed') return false;
    // The full immutable original includes generated conversation/time, not only the request hash.
    const { phase: _currentPhase, result: _currentResult, ...currentBody } = current;
    const { phase: _originalPhase, result: _originalResult, ...originalBody } = original;
    return digest(currentBody) === digest(originalBody);
  }
  return Object.freeze({
    lookup(commandId: string) {
      // Revoked write authority never forces a new grant identity merely to inspect original history.
      return store.fenced(() => {
        options.authorize('read');
        return structuredClone(read(commandId, true));
      });
    },
    history(): CrossTeamCommandReceipt[] {
      return store.fenced(() => {
        options.authorize('read');
        return listTeamCommandEntries(store)
          .filter((entry): entry is CrossTeamCommandReceipt =>
            'family' in entry && entry.family === 'cross-team')
          .map((entry) => {
            if (digest(entry.binding) !== digest(binding)) throw new TeamOwnerError('hold');
            return structuredClone(entry);
          });
      });
    },
    /** Capture under the actual Team fence; asynchronous preparation never publishes an intent. */
    capture(commandId: string, requestDigest: string, createOriginalIntent: () => CapturedCrossTeamIntent) {
      return store.fenced(() => {
        if (!/^[a-f0-9]{64}$/.test(requestDigest)) throw new TeamOwnerError('invalid');
        options.authorize('read');
        const authorityRevision = options.authorize('write');
        if (options.reserved(commandId)) throw new TeamOwnerError('conflict');
        const existing = read(commandId);
        if (existing) {
          if (existing.requestDigest !== requestDigest) throw new TeamOwnerError('conflict');
          assertWritable(existing);
        }
        const capturedBinding = structuredClone(binding);
        const candidate = structuredClone(existing ?? prospective(commandId, requestDigest,
          authorityRevision, createOriginalIntent));
        let expected = structuredClone(existing), terminal: CrossTeamCommandReceipt | undefined;
        let lost = false;
        const current = () => {
          if (lost) throw new TeamOwnerError('hold');
          try {
            options.authorize('read');
            if (options.authorize('write') !== authorityRevision ||
                digest(binding) !== digest(capturedBinding) || options.reserved(commandId))
              throw new TeamOwnerError('hold');
            const value = read(commandId);
            if (terminal) {
              if (!value || digest(value) !== digest(terminal)) throw new TeamOwnerError('hold');
            } else if (expected && value && digest(value) === digest(expected)) {
              return value;
            } else if (value && sameCompletedOriginal(value, candidate)) {
              terminal = structuredClone(value);
            } else if (expected || value) {
              // Another prepared candidate cannot donate its identity to this suspended operation.
              throw new TeamOwnerError('hold');
            }
            return value;
          } catch (error) { lost = true; throw error; }
        };
        const withOriginalFence = <T>(action: () => T): T => {
          if (lost) throw new TeamOwnerError('hold');
          try { return store.fenced(action); }
          catch (error) { lost = true; throw error; }
        };
        current();
        return Object.freeze({
          original: structuredClone(candidate),
          assertCurrent: () => withOriginalFence(() => structuredClone(current())),
          publish(assertOriginal: () => void): CrossTeamCommandReceipt {
            return withOriginalFence(() => {
              try {
                current();
                assertOriginal();
                const saved = current();
                if (saved) return structuredClone(saved);
                store.write(teamCommandPath(commandId), candidate);
                const written = read(commandId);
                if (!written || digest(written) !== digest(candidate)) throw new TeamOwnerError('hold');
                // Advance only this operation's own confirmed transition, never an uncertain write.
                expected = structuredClone(written);
                current();
                assertOriginal();
                const confirmed = current();
                if (!confirmed) throw new TeamOwnerError('hold');
                return structuredClone(confirmed);
              } catch (error) { lost = true; throw error; }
            });
          },
        });
      });
    },
    prepare(
      commandId: string,
      requestDigest: string,
      createOriginalIntent: () => CapturedCrossTeamIntent
    ) {
      return store.fenced(() => {
        if (!/^[a-f0-9]{64}$/.test(requestDigest)) throw new TeamOwnerError('invalid');
        options.authorize('read');
        const authorityRevision = options.authorize('write');
        if (options.reserved(commandId)) throw new TeamOwnerError('conflict');
        const existing = read(commandId);
        if (existing) {
          if (existing.requestDigest !== requestDigest) throw new TeamOwnerError('conflict');
          assertWritable(existing);
          return structuredClone(existing);
        }
        // Resolve recipient/run exactly once, only for a genuinely new source command.
        const receipt = prospective(commandId, requestDigest, authorityRevision, createOriginalIntent);
        store.write(teamCommandPath(commandId), receipt);
        return structuredClone(receipt);
      });
    },
    assertCurrent(receipt: CrossTeamCommandReceipt) {
      store.fenced(() => assertWritable(receipt));
    },
    appendSenderCopy(receipt: CrossTeamCommandReceipt): void {
      store.fenced(() => {
        assertWritable(receipt);
        const { intent } = receipt,
          request = intent.request;
        const row = crossTeamSenderCopy(intent);
        if (!options.policy?.readSentMessages || !options.policy.appendSentMessage)
          throw new TeamOwnerError('hold');
        const rows = options.policy
          .readSentMessages()
          .filter(
            (entry) =>
              entry &&
              typeof entry === 'object' &&
              !Array.isArray(entry) &&
              entry.messageId === request.messageId
          );
        if (rows.length > 1 || (rows[0] && digest(rows[0]) !== digest(row)))
          throw new TeamOwnerError('hold');
        if (!rows.length) {
          const result = options.policy.appendSentMessage(row);
          if (digest(result) !== digest(row)) throw new TeamOwnerError('hold');
          options.invalidate?.();
        }
      });
    },
    complete(receipt: CrossTeamCommandReceipt, result: BackendCrossTeamReceipt) {
      return store.fenced(() => {
        assertWritable(receipt);
        const current = read(receipt.commandId)!;
        if (
          result.commandId !== current.commandId ||
          result.messageId !== current.intent.request.messageId ||
          result.conversationId !== current.intent.request.conversationId ||
          result.phase !== 'completed'
        )
          throw new TeamOwnerError('hold');
        if (current.phase === 'completed') {
          if (digest(current.result) !== digest(result)) throw new TeamOwnerError('conflict');
          return structuredClone(current);
        }
        current.phase = 'completed';
        current.result = structuredClone(result);
        store.write(teamCommandPath(current.commandId), current);
        return structuredClone(current);
      });
    },
  });
}
