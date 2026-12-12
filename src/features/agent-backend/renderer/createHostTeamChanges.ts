import {
  captureHostProvisioningMemberSnapshot,
  projectHostMemberSpawnStatuses,
} from './createHostMemberSpawnStatuses';
import { captureHostProjectFamily } from './hostProjectBindings';
import {
  cloneHostProjectProgress,
  projectHostProjectProgress,
} from './hostProjectProvisioningOwner';
import { projectHostProvisioningProgress } from './projectHostProvisioningProgress';
import { readHostLaunchConfiguration } from './readHostLaunchConfiguration';

import type { AgentBackendApi } from '../contracts/operations';
import type { TeamProductReadOrder } from './TeamProductReadOrder';
import type { TeamChangeEvent, TeamProvisioningProgress } from '@shared/types/team';

type Listener = (event: unknown, change: TeamChangeEvent) => void;
type ProgressListener = (event: unknown, progress: TeamProvisioningProgress) => void;
/**
 * A handle whose launch configuration has no started launch projects no
 * progress, so its configuration is re-read less often. Local launches and an
 * observed launch clear the wait; product changes keep the normal cadence.
 */
export const HOST_PROGRESS_IDLE_READ_MS = 6000;

/** One bounded, non-overlapping read loop shared by all ordinary Team subscribers. */
export function createHostTeamChanges(options: {
  backend: AgentBackendApi;
  captureScope(): () => boolean;
  selectionKey(handleId: string): string;
  readOrder: TeamProductReadOrder;
  /** Presentation hint only: a started launch changed its observed progress. */
  onLaunchProgress?(handleId: string): void;
}) {
  const listeners = new Map<symbol, Listener>();
  const progressListeners = new Map<symbol, ProgressListener>();
  const progressSignatures = new Map<string, string>();
  // Handles whose last configuration read had no started launch, with their next read time.
  const progressIdleUntil = new Map<string, number>();
  let allProgressHints = 0;
  const progressHints = new Map<string, number>();
  const hintsFor = (handleId: string) => `${allProgressHints}:${progressHints.get(handleId) ?? 0}`;
  const conversationSignatures = new Map<string, string>();
  const hasListeners = () => listeners.size > 0 || progressListeners.size > 0;
  const cursors = new Map<string, string>();
  const resync = new Set<string>();
  const delivered = new Map<string, { streamId: string; sequence: number }>();
  let resyncAll = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let polling = false;
  let epoch = 0;
  let priorScope: (() => boolean) | undefined;
  const poll = async (): Promise<void> => {
    if (polling || !hasListeners()) return;
    polling = true;
    const capturedEpoch = epoch;
    if (priorScope && !priorScope()) {
      cursors.clear();
      resync.clear();
      delivered.clear();
      progressSignatures.clear();
      progressIdleUntil.clear();
      conversationSignatures.clear();
      resyncAll = true;
    }
    const current = options.captureScope();
    priorScope = current;
    const active = () => current() && capturedEpoch === epoch && hasListeners();
    try {
      const observedConnections = await options.backend.getConnections();
      if (!active() || observedConnections.state !== 'ready') return;
      const snapshot = structuredClone(observedConnections);
      options.readOrder.capture(current);
      if (resyncAll) {
        for (const binding of snapshot.bindings) resync.add(binding.handle.handleId);
        resyncAll = false;
      }
      const retained = new Set(snapshot.bindings.map((binding) => binding.handle.handleId));
      for (const key of cursors.keys()) if (!retained.has(key)) cursors.delete(key);
      for (const key of progressSignatures.keys())
        if (!retained.has(key)) progressSignatures.delete(key);
      for (const key of progressIdleUntil.keys())
        if (!retained.has(key)) progressIdleUntil.delete(key);
      for (const key of progressHints.keys()) if (!retained.has(key)) progressHints.delete(key);
      for (const key of conversationSignatures.keys())
        if (!retained.has(key)) conversationSignatures.delete(key);
      for (const binding of snapshot.bindings) {
        if (!active()) return;
        const handleId = binding.handle.handleId;
        let family;
        try {
          family = captureHostProjectFamily(snapshot, options.selectionKey(handleId));
        } catch {
          continue;
        }
        const destinations = new Set([
          options.selectionKey(handleId),
          options.selectionKey(family.logical.handle.handleId),
        ]);
        if (progressListeners.size && (progressIdleUntil.get(handleId) ?? 0) <= Date.now()) {
          const readFence = options.readOrder.launchReadFence(handleId);
          const hints = hintsFor(handleId);
          try {
            const configuration = await readHostLaunchConfiguration(options.backend, { handleId });
            if (!active()) return;
            readFence();
            // A hint received during this read may describe a launch the read predates.
            if (
              (!configuration || configuration.launch.startedAtMs === null) &&
              hints === hintsFor(handleId)
            )
              progressIdleUntil.set(handleId, Date.now() + HOST_PROGRESS_IDLE_READ_MS);
            else progressIdleUntil.delete(handleId);
            if (configuration && configuration.launch.startedAtMs !== null) {
              const members = projectHostMemberSpawnStatuses(handleId, configuration);
              const assertCurrent = () => {
                if (!active()) throw new Error('Host progress subscription changed');
                readFence();
              };
              const progress = projectHostProjectProgress(
                projectHostProvisioningProgress(handleId, configuration),
                snapshot,
                assertCurrent
              );
              // Observation time alone is not a product change. New subscribers
              // clear this signature and receive their own current projection.
              const signature = JSON.stringify({
                ...progress,
                updatedAt: undefined,
                launchDiagnostics: progress.launchDiagnostics?.map(
                  ({ observedAt: _time, ...item }) => item
                ),
              });
              if (progressSignatures.get(handleId) !== signature) {
                for (const [token, listener] of [...progressListeners]) {
                  if (!active()) return;
                  if (!progressListeners.has(token)) continue;
                  try {
                    listener(
                      undefined,
                      captureHostProvisioningMemberSnapshot(
                        cloneHostProjectProgress(progress),
                        structuredClone(members),
                        assertCurrent
                      )
                    );
                  } catch {
                    /* Isolate observers. */
                  }
                }
                assertCurrent();
                progressSignatures.set(handleId, signature);
                try {
                  options.onLaunchProgress?.(handleId);
                } catch {
                  /* A hint cannot change the delivered progress. */
                }
              }
            }
          } catch {
            /* An unavailable owner has no fabricated progress outcome. */
          }
        }
        if (!listeners.size) continue;
        const cursor = cursors.get(handleId) ?? options.readOrder.position(handleId)?.cursor;
        try {
          const result = await options.backend.invoke({
            handle: { handleId },
            commandId: crypto.randomUUID(),
            operation: 'team.changes.read',
            payload: cursor === undefined ? {} : { cursor },
          });
          if (!active()) return;
          if (
            !result.ok ||
            !result.value ||
            !('events' in result.value) ||
            !('cursor' in result.value) ||
            !('streamId' in result.value) ||
            typeof result.value.cursor !== 'string'
          )
            continue;
          const feed = result.value;
          if (
            !options.readOrder.observeFeed(handleId, {
              streamId: feed.streamId,
              sequence: feed.sequence,
              cursor: feed.cursor,
            })
          )
            continue;
          cursors.set(handleId, feed.cursor);
          const force = resync.delete(handleId);
          const acknowledged = delivered.get(handleId);
          const fresh = feed.events.some(
            (event) =>
              acknowledged?.streamId !== feed.streamId || event.sequence > acknowledged.sequence
          );
          delivered.set(handleId, { streamId: feed.streamId, sequence: feed.sequence });
          const signature = feed.conversation && JSON.stringify(feed.conversation);
          const conversationChanged = conversationSignatures.get(handleId) !== signature;
          if (signature === undefined) conversationSignatures.delete(handleId);
          else conversationSignatures.set(handleId, signature);
          const productChanged = fresh || !!feed.gap || force;
          if (!productChanged && !conversationChanged) continue;
          // These are full-read invalidations, not synthesized business events.
          // Existing consumers refresh roster/board/global tasks and message head.
          const types = productChanged ? (['config', 'inbox'] as const) : (['inbox'] as const);
          for (const type of types) {
            for (const [token, listener] of [...listeners]) {
              if (!listeners.has(token)) continue;
              if (!active()) return;
              try {
                for (const teamName of destinations) {
                  if (!active() || !listeners.has(token)) break;
                  listener(undefined, {
                    type,
                    teamName,
                    detail: feed.gap
                      ? 'host-product-gap'
                      : force
                        ? 'host-subscription-resync'
                        : productChanged
                          ? 'host-product-invalidated'
                          : 'host-conversation-invalidated',
                  });
                }
              } catch {
                /* One observer cannot prevent other observers from rehydrating. */
              }
            }
          }
        } catch {
          /* Preserve that owner's cursor and continue independent captured teams. */
        }
      }
    } catch {
      /* A failed discovery is unknown, never an empty authoritative Team list. */
    } finally {
      polling = false;
      if (hasListeners())
        timer = setTimeout(() => {
          timer = undefined;
          void poll();
        }, 2000);
    }
  };
  function stopIfIdle(): void {
    if (hasListeners()) return;
    epoch++;
    if (timer) clearTimeout(timer);
    timer = undefined;
    cursors.clear();
    resync.clear();
    delivered.clear();
    progressSignatures.clear();
    progressIdleUntil.clear();
    conversationSignatures.clear();
  }
  function startIfNeeded(): void {
    if (listeners.size + progressListeners.size === 1 && !polling)
      timer = setTimeout(() => {
        timer = undefined;
        void poll();
      }, 0);
  }
  return {
    /** A launch may have started: the next cycle reads its configuration without the idle wait. */
    expedite(handleId?: string): void {
      if (handleId === undefined) {
        allProgressHints++;
        progressIdleUntil.clear();
      } else {
        progressHints.set(handleId, (progressHints.get(handleId) ?? 0) + 1);
        progressIdleUntil.delete(handleId);
      }
    },
    subscribeProgress(listener: ProgressListener): () => void {
      const token = Symbol();
      progressListeners.set(token, listener);
      epoch++;
      resyncAll = true;
      progressSignatures.clear();
      progressIdleUntil.clear();
      startIfNeeded();
      return () => {
        progressListeners.delete(token);
        stopIfIdle();
      };
    },
    subscribe(listener: Listener): () => void {
      const token = Symbol();
      listeners.set(token, listener);
      // A new legacy UI subscriber needs its own initial full read even if an
      // existing observer already consumed the shared feed cursor.
      epoch++;
      resyncAll = true;
      startIfNeeded();
      let disposed = false;
      return () => {
        if (disposed) return;
        disposed = true;
        listeners.delete(token);
        stopIfIdle();
      };
    },
  };
}
