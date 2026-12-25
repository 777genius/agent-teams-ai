import { normalizeBinding, runtimeDigest as digest } from '../runtime/identity.js';
import type { RuntimeBinding } from '../runtime/contracts.js';
import type { TeamLaunchRecord } from './contracts.js';

/**
 * Generations this launch selected after its start and durably never opened, so none has a session
 * record: a live change or Restart refused before selection, or a selection whose attempts were
 * never claimed.
 */
export function unopenedGenerations(record: TeamLaunchRecord): Set<string> {
  const key = (binding: RuntimeBinding) => digest(normalizeBinding(binding));
  const unopened = new Set<string>(), selected = new Map<string, string>();
  const select = (attemptId: string, binding: RuntimeBinding | null | undefined) => {
    if (binding) selected.set(attemptId, key(binding));
  };
  for (const row of record.liveMembership ?? []) {
    if (row.phase === 'rejected') {
      if (row.selected?.binding) unopened.add(key(row.selected.binding));
    } else select(`live-${digest(row.intent.commandId)}`, row.selected?.binding);
  }
  for (const row of record.memberActions ?? []) {
    // A Skip keeps the generation it skipped.
    if (row.input.action !== 'restart') continue;
    if (row.phase !== 'refused') select(`action-${digest(row.input.commandId)}`, row.selected.binding);
    else if (row.selected.binding) unopened.add(key(row.selected.binding));
  }
  for (const row of record.restorations ?? []) select(`restore-${digest(row.commandId)}`, row.member.binding);
  for (const member of record.members) {
    // A Retry reopens the generation selected before it.
    let current: string | undefined;
    for (const attempt of member.attempts) {
      const next = selected.get(attempt.attemptId);
      if (next) unopened.add((current = next));
      if (current && attempt.claimed !== false) unopened.delete(current);
    }
  }
  return unopened;
}
