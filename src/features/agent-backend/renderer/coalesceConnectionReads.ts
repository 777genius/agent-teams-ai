import { isConclusiveConnectionSnapshot } from '../contracts/connections';

import type {
  AgentBackendConnectionsApi,
  BackendConnectionSnapshot,
} from '../contracts/connections';
import type { TeamsAPI } from '@shared/types/api';

type CurrentScope = () => boolean;

export interface CoalescedConnectionReads {
  /** Always a fresh read; later observers may join it while it is in flight. */
  read(scope: CurrentScope): Promise<BackendConnectionSnapshot>;
  /** Joins an in-flight read from the same context; the result is never kept after it settles. */
  observe(scope: CurrentScope): Promise<BackendConnectionSnapshot>;
  /** A write may change bindings: later observers must not join a read that started before it. */
  invalidate(): void;
}

/**
 * In-flight coalescing only, without any result cache. Only observers join: each receives its own
 * copy and never inherits another caller's failure or `hold`/`shutting-down` refusal, and a
 * settled or failed read is never reused.
 */
export function createCoalescedConnectionReads(
  readSource: () => Promise<BackendConnectionSnapshot>
): CoalescedConnectionReads {
  let shared: { promise: Promise<BackendConnectionSnapshot>; scope: CurrentScope } | undefined;
  const start = async (scope: CurrentScope): Promise<BackendConnectionSnapshot> => {
    const entry = { promise: readSource(), scope };
    shared = entry;
    try {
      // Joined observers copy the result before the starter's caller resumes.
      return await entry.promise;
    } finally {
      if (shared === entry) shared = undefined;
    }
  };
  return {
    read: start,
    async observe(scope) {
      // The starter's context still being current means the observer sees the same context.
      const joined = shared?.scope() ? shared : undefined;
      if (!joined) return start(scope);
      const value = await joined.promise.catch(() => null);
      // Another caller's failure or refusal is not this caller's outcome: read once on its own.
      if (!value || !isConclusiveConnectionSnapshot(value)) return readSource();
      return structuredClone(value);
    },
    invalidate() {
      shared = undefined;
    },
  };
}

/**
 * Read-only observation that may join a discovery already in flight. Never use it to resolve the
 * target of an action or for a check after a read; those call `getConnections` for a fresh read.
 */
export function observeConnections(
  backend: AgentBackendConnectionsApi
): Promise<BackendConnectionSnapshot> {
  return backend.observeConnections ? backend.observeConnections() : backend.getConnections();
}

/** Team operations that observe state only; every other call may change Host bindings. */
const TEAM_READ_CALL = /^(get|list|read|on|validate)([A-Z]|$)/;
const TEAM_READ_CALLS = new Set<PropertyKey>([
  'aliveList',
  'aliveStates',
  'processAlive',
  'setChangePresenceTracking',
  'setToolActivityTracking',
  'setTaskLogStreamTracking',
]);
/** Nested write surfaces whose every method is a definition edit. */
const TEAM_WRITE_GROUPS = new Set<PropertyKey>(['definitionEdits']);

function invalidateAround(
  run: (...input: unknown[]) => unknown,
  receiver: unknown,
  invalidate: () => void
): (...args: unknown[]) => unknown {
  return (...args) => {
    invalidate();
    let result: unknown;
    try {
      result = Reflect.apply(run, receiver, args);
    } catch (error) {
      invalidate();
      throw error;
    }
    if (typeof (result as PromiseLike<unknown> | null)?.then === 'function')
      return Promise.resolve(result).finally(invalidate);
    invalidate();
    return result;
  };
}

/** Invalidates coalesced connection reads around every Team write, including legacy IPC writes. */
export function invalidateConnectionReadsOnTeamWrites(
  teams: TeamsAPI,
  invalidate: () => void
): TeamsAPI {
  // Stable wrappers keep identity for callers that memoize Team API methods.
  const wrapped = new Map<PropertyKey, { original: unknown; write: unknown }>();
  const wrap = (property: PropertyKey, original: unknown, create: () => unknown): unknown => {
    const known = wrapped.get(property);
    if (known && known.original === original) return known.write;
    const write = create();
    wrapped.set(property, { original, write });
    return write;
  };
  return new Proxy(teams, {
    get(target, property, receiver) {
      const value = Reflect.get(target, property, receiver) as unknown;
      if (TEAM_WRITE_GROUPS.has(property) && typeof value === 'object' && value !== null)
        return wrap(property, value, () =>
          Object.fromEntries(
            Object.entries(value).map(([name, method]) => [
              name,
              typeof method === 'function'
                ? invalidateAround(method as (...input: unknown[]) => unknown, value, invalidate)
                : method,
            ])
          )
        );
      if (
        typeof value !== 'function' ||
        TEAM_READ_CALLS.has(property) ||
        (typeof property === 'string' && TEAM_READ_CALL.test(property))
      )
        return value;
      return wrap(property, value, () =>
        invalidateAround(value as (...input: unknown[]) => unknown, target, invalidate)
      );
    },
  });
}
