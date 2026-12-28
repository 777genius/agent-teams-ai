import type { AppState } from '../types';

type GetState = () => AppState;
interface PinState { revision: object; pending: number; dirty: boolean; retryAttempt: number; retryTimer: ReturnType<typeof setTimeout> | null }
const statesByStore = new WeakMap<GetState, Map<string, Map<string, PinState>>>();

function pinState(get: GetState, contextId: string, projectId: string): PinState {
  let contexts = statesByStore.get(get);
  if (!contexts) { contexts = new Map(); statesByStore.set(get, contexts); }
  let projects = contexts.get(contextId);
  if (!projects) { projects = new Map(); contexts.set(contextId, projects); }
  let state = projects.get(projectId);
  if (!state) { state = { revision: {}, pending: 0, dirty: false, retryAttempt: 0, retryTimer: null }; projects.set(projectId, state); }
  return state;
}

/** A write invalidates older configuration reads for this context and project. */
export function beginPinnedMutation(get: GetState, contextId: string, projectId: string): object {
  const state = pinState(get, contextId, projectId);
  if (state.pending > 0) state.dirty = true;
  state.pending += 1;
  state.revision = {};
  return state.revision;
}

export function isUncontendedPinnedMutation(get: GetState, contextId: string, projectId: string, token: object): boolean {
  const state = pinState(get, contextId, projectId);
  return state.pending === 1 && state.revision === token && !state.dirty;
}

export function markPinnedSessionsStale(get: GetState, contextId: string, projectId: string): void {
  const state = pinState(get, contextId, projectId);
  state.dirty = true;
  state.revision = {};
}

export function finishPinnedMutation(get: GetState, contextId: string, projectId: string): void {
  const state = pinState(get, contextId, projectId);
  state.pending -= 1;
  state.revision = {};
  reconcilePinnedSessionsIfNeeded(get);
}

export function capturePinnedReconciliation(get: GetState, contextId: string, projectId: string): object {
  return pinState(get, contextId, projectId).revision;
}

export function canApplyPinnedReconciliation(get: GetState, contextId: string, projectId: string, token: object): boolean {
  const state = pinState(get, contextId, projectId);
  return state.revision === token && state.pending === 0;
}

export function finishPinnedReconciliation(get: GetState, contextId: string, projectId: string, token: object): void {
  if (canApplyPinnedReconciliation(get, contextId, projectId, token)) {
    const state = pinState(get, contextId, projectId);
    state.dirty = false;
    state.retryAttempt = 0;
    if (state.retryTimer) clearTimeout(state.retryTimer);
    state.retryTimer = null;
  }
}

export function reconcilePinnedSessionsIfNeeded(get: GetState): void {
  const { activeContextId, selectedProjectId, isContextSwitching } = get();
  if (!isContextSwitching && selectedProjectId) {
    const state = pinState(get, activeContextId, selectedProjectId);
    if (state.dirty && state.pending === 0) void get().loadPinnedSessions();
  }
}

/** Retry transient config failures while this project remains active; switching away leaves it dirty. */
export function schedulePinnedReconciliationRetry(get: GetState, contextId: string, projectId: string): void {
  const state = pinState(get, contextId, projectId);
  if (!state.dirty || state.retryTimer) return;
  const delay = Math.min(1_000 * 2 ** Math.min(state.retryAttempt, 5), 30_000);
  state.retryAttempt += 1;
  state.retryTimer = setTimeout(() => {
    state.retryTimer = null;
    const current = get();
    if (current.activeContextId === contextId && current.selectedProjectId === projectId)
      reconcilePinnedSessionsIfNeeded(get);
  }, delay);
}
