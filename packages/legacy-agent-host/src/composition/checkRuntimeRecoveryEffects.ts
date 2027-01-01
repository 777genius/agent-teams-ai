import { runtimeDigest } from '../runtime/identity.js';
import type { MemberEntry, RuntimeMemberObservation } from './MemberEntry.js';
import type { RuntimeOwner } from '../runtime/RuntimeOwner.js';
import type { RuntimeSessionRecord } from '../runtime/contracts.js';

/** Read-only proof for one captured failed input. A stale, partial or unavailable proof is unknown. */
export function checkRuntimeRecoveryEffects(options: {
  entry: MemberEntry | RuntimeMemberObservation;
  record: RuntimeSessionRecord | undefined;
  runtime: Pick<RuntimeOwner, 'readSession'>;
  hostIncarnation: string;
  inputId: string;
  assertReadCurrent(): void;
}): { effects: 'answered' | 'none' | 'unknown'; sourceMessageId?: string } {
  const { entry, record } = options;
  const unknown = { effects: 'unknown' as const };
  try {
    options.assertReadCurrent();
    if (!record || entry.profile.provider !== 'opencode' ||
        record.hostIncarnation !== options.hostIncarnation ||
        runtimeDigest(record.binding) !== runtimeDigest(entry.binding) ||
        record.phase !== 'allocated' || record.custody !== 'owned' || record.sealed ||
        !record.nativeReady || record.control || record.closeClaimed ||
        record.inputs.some(input => ['claimed', 'consumed', 'unknown'].includes(input.phase)))
      return unknown;
    const inputs = record.inputs.filter(input => input.intent.inputId === options.inputId);
    if (inputs.length !== 1 || inputs[0]!.phase !== 'terminal' || inputs[0]!.terminal !== 'failed')
      return unknown;
    const before = options.runtime.readSession(entry.binding);
    if (!before.attached || runtimeDigest(before.record) !== runtimeDigest(record)) return unknown;
    const result = entry.team.owner.inspectRuntimeRecoveryEffects(entry.profile.principalId, inputs[0]!);
    const after = options.runtime.readSession(entry.binding);
    if (!after.attached || runtimeDigest(after.record) !== runtimeDigest(record)) return unknown;
    options.assertReadCurrent();
    return result === 'unknown' ? unknown : { effects: result, sourceMessageId: inputs[0]!.intent.messageId };
  } catch { return unknown; }
}
