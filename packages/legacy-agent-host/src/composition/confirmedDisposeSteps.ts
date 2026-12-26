import type { RuntimeBinding } from '../runtime/contracts.js';
import type { MemberEntry } from './MemberEntry.js';
import type { RuntimeTeamCaptures } from './RuntimeTeamCaptures.js';
import type { RuntimeOwner } from '../runtime/RuntimeOwner.js';

/** Dispose already reports the open's hold; failing to leave evidence only keeps it held. */
export function markConfirmedDispose(runtime: RuntimeOwner, binding: RuntimeBinding): void {
  try {
    runtime.confirmedDispose.confirm(binding, true);
  } catch {
    /* The record stays held, which is the safe state. */
  }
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

/** At Host start, before any Team projection reads them, resolve every original member once. */
export function recoverStopped(
  runtime: RuntimeOwner,
  captures: Pick<RuntimeTeamCaptures, 'readOriginalRuntimeBindings'>,
  assertWriter: () => void
): void {
  const members = new Set<string>();
  for (const binding of captures.readOriginalRuntimeBindings().bindings) {
    const member = JSON.stringify([binding.backendId, binding.teamId, binding.memberId]);
    if (members.has(member)) continue;
    members.add(member);
    try {
      runtime.confirmedDispose.recover(binding, assertWriter);
    } catch {
      /* A record that cannot be resolved stays held and is reported by its own read. */
    }
  }
}
