/** TEST-only bounded projection of the already-read execution-owner publication. */
import { types } from 'node:util';

type Observation = { status: 'unavailable' | 'invalid' | 'available'; count: number | null;
  phase: string | null; kind: string | null };
const phases = new Set(['pending', 'captured', 'preparing', 'published', 'compensating', 'held', 'completed', 'rejected']);
const kinds = new Set(['add', 'remove', 'restore']);
const field = (value: unknown, key: string): unknown => {
  if (!value || typeof value !== 'object') return undefined;
  if (types.isProxy(value)) throw new Error('proxy');
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  if (descriptor && !('value' in descriptor)) throw new Error('non-data field');
  return descriptor?.value;
};
const choice = (value: unknown, choices: Set<string>): string =>
  value === undefined ? 'missing' : typeof value === 'string' && Set.prototype.has.call(choices, value) ? value : 'unknown';

/** prior is the private Set made once from the exact IDs captured before the action. */
export function observeDesktopMembershipPoll(value: unknown, prior: Set<unknown>): Observation {
  const invalid: Observation = { status: 'invalid', count: null, phase: null, kind: null };
  if (value === undefined) return { ...invalid, status: 'unavailable' };
  try {
    if (!value || typeof value !== 'object' || types.isProxy(value) || Array.isArray(value)) return invalid;
    const commands = field(value, 'rosterCommands') ?? [];
    if (!commands || typeof commands !== 'object' || types.isProxy(commands) || !Array.isArray(commands)) return invalid;
    const length = field(commands, 'length');
    if (typeof length !== 'number' || !Number.isInteger(length) || length < 0 || length > 1024) return invalid;
    let count = 0, single: unknown;
    for (let i = 0; i < length; i++) {
      const row = field(commands, String(i));
      if (!row || typeof row !== 'object' || types.isProxy(row) || Array.isArray(row)) return invalid;
      if (!Set.prototype.has.call(prior, field(row, 'commandId'))) { count++; single = row; }
    }
    if (count !== 1) return { status: 'available', count, phase: null, kind: null };
    const live = field(single, 'liveMembership');
    const phase = choice(field(live, 'phase'), phases);
    const kind = choice(field(field(live, 'delta'), 'kind'), kinds);
    return { status: 'available', count: 1, phase, kind };
  } catch { return invalid; }
}
