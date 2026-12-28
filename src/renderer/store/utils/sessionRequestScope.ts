import {
  captureContextScopedRequestEpoch,
  isContextScopedRequestEpochCurrent,
} from './contextScopedRequestEpoch';
import { captureSessionProjectNavigationRevision } from './projectNavigationRevision';

import type { AppState } from '../types';

type GetState = () => AppState;
const sessionRevisionByStore = new WeakMap<GetState, number>();

/** A fresh list supersedes outstanding list reads and pages. */
export function supersedeSessionRequests(get: GetState): void {
  sessionRevisionByStore.set(get, (sessionRevisionByStore.get(get) ?? 0) + 1);
}

/** Configuration reads and rollbacks remain valid during same-project list reloads. */
export function captureSessionNavigationGuard(get: GetState): () => boolean {
  const { activeContextId, selectedProjectId } = get();
  const contextEpoch = captureContextScopedRequestEpoch();
  const navigationRevision = captureSessionProjectNavigationRevision(get);
  return () =>
    get().activeContextId === activeContextId &&
    get().selectedProjectId === selectedProjectId &&
    isContextScopedRequestEpochCurrent(contextEpoch) &&
    captureSessionProjectNavigationRevision(get) === navigationRevision;
}

/** List reads also lose ownership on same-project reloads. */
export function captureSessionRequestGuard(get: GetState): () => boolean {
  const isNavigationCurrent = captureSessionNavigationGuard(get);
  const sessionRevision = sessionRevisionByStore.get(get);
  return () => isNavigationCurrent() && sessionRevisionByStore.get(get) === sessionRevision;
}
