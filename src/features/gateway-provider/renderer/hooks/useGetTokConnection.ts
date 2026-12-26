import { useSyncExternalStore } from 'react';

import { api } from '@renderer/api';

import type { GetTokSnapshot } from '../../contracts';

const empty: GetTokSnapshot = {
  sequence: 0,
  phase: 'unavailable',
  status: null,
  models: [],
  refreshing: false,
  stale: true,
  message: 'Agent Teams AI subscription is available in the desktop app',
};
let snapshot = empty;
let unsubscribe: (() => void) | undefined;
let subscriptionGeneration = 0;
let publication = 0;
const listeners = new Set<() => void>();
function publish(next: GetTokSnapshot) {
  if (next.sequence < snapshot.sequence) return;
  snapshot = next;
  publication++;
  for (const listener of listeners) listener();
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  if (!unsubscribe && api.gatewayProvider?.nativeGetTok) {
    const native = api.gatewayProvider.nativeGetTok;
    const generation = ++subscriptionGeneration;
    const startingPublication = publication;
    unsubscribe = native.onChanged((next) => {
      if (generation === subscriptionGeneration && listeners.size) publish(next);
    });
    void native
      .getSnapshot()
      .then((next) => {
        if (generation === subscriptionGeneration && listeners.size) publish(next);
      })
      .catch(() => {
        if (
          generation !== subscriptionGeneration ||
          startingPublication !== publication ||
          !listeners.size
        )
          return;
        publish({
          ...snapshot,
          stale: true,
          refreshing: false,
          message: 'Could not read Agent Teams AI subscription status',
        });
      });
  }
  return () => {
    listeners.delete(listener);
    if (!listeners.size) {
      subscriptionGeneration++;
      unsubscribe?.();
      unsubscribe = undefined;
    }
  };
}

/** Module-level so effects can depend on it without re-subscribing every render. */
async function refreshSnapshot(): Promise<void> {
  const native = api.gatewayProvider?.nativeGetTok;
  if (!native) return;
  const generation = subscriptionGeneration;
  await native.refresh();
  if (generation !== subscriptionGeneration || !listeners.size) return;
  const next = await native.getSnapshot();
  if (generation === subscriptionGeneration && listeners.size) publish(next);
}

/** Every card, picker and the single header indicator observes the same main-owned snapshot. */
export function useGetTokConnection() {
  const current = useSyncExternalStore(
    subscribe,
    () => snapshot,
    () => empty
  );
  const native = api.gatewayProvider?.nativeGetTok;
  return {
    snapshot: current,
    supported: Boolean(native),
    signIn: () => native?.signIn(),
    cancel: () => native?.cancelSignIn(),
    disconnect: () => native?.disconnect(current.accountId ?? ''),
    refresh: refreshSnapshot,
    openPortal: () => native?.openPortal(),
    /** Main opens the provider link only on the configured GetTok origin. */
    openUpgrade: (upgradeUrl?: string) => native?.openPortal(upgradeUrl ? { upgradeUrl } : {}),
  };
}
