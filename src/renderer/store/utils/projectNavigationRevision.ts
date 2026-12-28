import type { AppState } from '../types';

type GetState = () => AppState;
const revisionByStore = new WeakMap<GetState, number>();
const sessionRevisionByStore = new WeakMap<GetState, number>();

/** Per-store ownership survives select-then-clear without relying on the final IDs. */
export function captureProjectNavigationRevision(get: GetState): number {
  return revisionByStore.get(get) ?? 0;
}

export function captureSessionProjectNavigationRevision(get: GetState): number {
  return sessionRevisionByStore.get(get) ?? 0;
}

export function supersedeProjectNavigation(
  get: GetState,
  options?: { preserveSessionRequests?: boolean }
): Partial<AppState> {
  revisionByStore.set(get, captureProjectNavigationRevision(get) + 1);
  if (!options?.preserveSessionRequests) {
    sessionRevisionByStore.set(get, captureSessionProjectNavigationRevision(get) + 1);
  }
  return { teamTabProjectNavigationIntent: null };
}
