import type { RuntimeBinding } from '../runtime/contracts.js';
import type { MemberEntry } from './MemberEntry.js';
import type { RuntimeOwner } from '../runtime/RuntimeOwner.js';

/** Dispose already reports the open's hold; failing to leave evidence only keeps it held. */
export function markConfirmedDispose(runtime: RuntimeOwner, binding: RuntimeBinding): void {
  try {
    runtime.confirmedDispose.confirm(binding, true);
  } catch {
    /* The record stays held, which is the safe state. */
  }
}

/** Earlier incarnations' confirmed disposes are resolved before this open reads its siblings. */
export function recoverConfirmedDispose(
  runtime: RuntimeOwner,
  binding: RuntimeBinding,
  assertWriter?: () => void
): void {
  runtime.confirmedDispose.recover(binding, assertWriter);
}

/** Only an open still in flight when dispose began can leave the physical-only hold this resolves. */
export function pendingOpenEntries(
  runtime: RuntimeOwner,
  entries: Iterable<MemberEntry>
): ReadonlySet<MemberEntry> {
  const pending = new Set<MemberEntry>();
  for (const entry of entries) {
    try {
      if (entry.provider && runtime.readCapturedSession(entry.binding).record?.phase === 'opening')
        pending.add(entry);
    } catch {
      /* An unreadable record is never evidence. */
    }
  }
  return pending;
}
