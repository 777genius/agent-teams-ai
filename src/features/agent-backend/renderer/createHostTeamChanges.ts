import { HOST_TEAM_CHANGE_DETAILS } from '../contracts/teamChanges';

import { observeConnections } from './coalesceConnectionReads';
import {
  captureHostProvisioningMemberSnapshot,
  projectHostMemberSpawnStatuses,
} from './createHostMemberSpawnStatuses';
import { captureHostProjectFamily } from './hostProjectBindings';
import {
  cloneHostProjectProgress,
  projectHostProjectProgress,
} from './hostProjectProvisioningOwner';
import { hostTeamFeedHealth } from './hostTeamFeedHealth';
import { projectHostProvisioningProgress } from './projectHostProvisioningProgress';
import { readHostLaunchConfiguration } from './readHostLaunchConfiguration';

import type { AgentBackendApi } from '../contracts/operations';
import type { HostTeamFeedHealth } from './hostTeamFeedHealth';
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
  /** Records successful feed reads so fallback polling can tell a healthy feed from a stale one. */
  feedHealth?: HostTeamFeedHealth;
}) {
  const feedHealth = options.feedHealth ?? hostTeamFeedHealth;
  const listeners = new Map<symbol, Listener>();
  const progressListeners = new Map<symbol, ProgressListener>();
  const progressSignatures = new Map<string, string>();
  // Handles whose last configuration read had no started launch, with their next read time.
  const progressIdleUntil = new Map<string, number>();
  let allProgressHints = 0;
  const progressHints = new Map<string, number>();
  const hintsFor = (handleId: string) => `${allProgressHints}:${progressHints.get(handleId) ?? 0}`;
  // A read already in flight sees the changed hints and does not start a new idle wait.
  const expediteAll = (): void => {
    allProgressHints++;
    progressIdleUntil.clear();
  };
  const conversationSignatures = new Map<string, string>();
  const hasListeners = () => listeners.size > 0 || progressListeners.size > 0;
  const cursors = new Map<string, string>();
  const resync = new Set<string>();
  // A new subscriber is rehydrated alone; existing ones keep their running cycle and cursors.
  const joining = new Set<symbol>();
  const listenerResync = new Map<string, Set<symbol>>();
  const progressJoining = new Set<symbol>();
  const progressResync = new Map<string, Set<symbol>>();
  /** Assigns the subscribers that joined before this cycle to every handle it reads. */
  const assignJoined = (
    joined: Set<symbol>,
    live: Map<symbol, unknown>,
    pending: Map<string, Set<symbol>>,
    handleIds: readonly string[]
  ): void => {
    for (const token of joined) {
      if (!live.has(token)) continue;
      for (const handleId of handleIds) {
        const tokens = pending.get(handleId) ?? new Set<symbol>();
        pending.set(handleId, tokens.add(token));
      }
    }
    joined.clear();
  };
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
      joining.clear();
      listenerResync.clear();
      progressJoining.clear();
      progressResync.clear();
      delivered.clear();
      progressSignatures.clear();
      progressIdleUntil.clear();
      conversationSignatures.clear();
      feedHealth.forget();
      resyncAll = true;
    }
    const current = options.captureScope();
    priorScope = current;
    const active = () => current() && capturedEpoch === epoch && hasListeners();
    try {
      const observedConnections = await observeConnections(options.backend);
      if (!active() || observedConnections.state !== 'ready') return;
      const snapshot = structuredClone(observedConnections);
      options.readOrder.capture(current);
      if (resyncAll) {
        for (const binding of snapshot.bindings) resync.add(binding.handle.handleId);
        resyncAll = false;
      }
      const handleIds = snapshot.bindings.map((binding) => binding.handle.handleId);
      assignJoined(joining, listeners, listenerResync, handleIds);
      assignJoined(progressJoining, progressListeners, progressResync, handleIds);
      const retained = new Set(handleIds);
      for (const key of cursors.keys()) if (!retained.has(key)) cursors.delete(key);
      for (const key of listenerResync.keys()) if (!retained.has(key)) listenerResync.delete(key);
      for (const key of progressResync.keys()) if (!retained.has(key)) progressResync.delete(key);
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
            const joined = progressResync.get(handleId);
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
              // Observation time alone is not a product change. A new subscriber
              // receives its own current projection; the others are not re-notified.
              const signature = JSON.stringify({
                ...progress,
                updatedAt: undefined,
                launchDiagnostics: progress.launchDiagnostics?.map(
                  ({ observedAt: _time, ...item }) => item
                ),
              });
              const changed = progressSignatures.get(handleId) !== signature;
              if (changed || joined?.size) {
                for (const [token, listener] of [...progressListeners]) {
                  if (!active()) return;
                  if (!progressListeners.has(token) || (!changed && !joined?.has(token))) continue;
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
                  if (changed) options.onLaunchProgress?.(handleId);
                } catch {
                  /* A hint cannot change the delivered progress. */
                }
              }
            }
            // Joined subscribers now hold this handle's current projection, or it has none.
            progressResync.delete(handleId);
          } catch {
            /* An unavailable owner has no fabricated progress outcome. */
          }
        }
        if (!listeners.size) continue;
        const cursor = cursors.get(handleId) ?? options.readOrder.position(handleId)?.cursor;
        const feedKey = options.selectionKey(handleId);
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
          ) {
            feedHealth.forget(feedKey);
            continue;
          }
          const feed = result.value;
          if (
            !options.readOrder.observeFeed(handleId, {
              streamId: feed.streamId,
              sequence: feed.sequence,
              cursor: feed.cursor,
            })
          ) {
            feedHealth.forget(feedKey);
            continue;
          }
          cursors.set(handleId, feed.cursor);
          feedHealth.observe(feedKey);
          const force = resync.delete(handleId);
          const rehydrating = listenerResync.get(handleId);
          listenerResync.delete(handleId);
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
          if (!productChanged && !conversationChanged && !rehydrating?.size) continue;
          // These are full-read invalidations, not synthesized business events.
          // Existing consumers refresh roster/board/global tasks and message head.
          for (const type of ['config', 'inbox'] as const) {
            for (const [token, listener] of [...listeners]) {
              if (!listeners.has(token)) continue;
              if (!active()) return;
              const forced = force || !!rehydrating?.has(token);
              if (!productChanged && !forced && (type === 'config' || !conversationChanged))
                continue;
              try {
                for (const teamName of destinations) {
                  if (!active() || !listeners.has(token)) break;
                  listener(undefined, {
                    type,
                    teamName,
                    detail: feed.gap
                      ? HOST_TEAM_CHANGE_DETAILS.gap
                      : forced
                        ? HOST_TEAM_CHANGE_DETAILS.resync
                        : productChanged
                          ? HOST_TEAM_CHANGE_DETAILS.product
                          : HOST_TEAM_CHANGE_DETAILS.conversation,
                  });
                }
              } catch {
                /* One observer cannot prevent other observers from rehydrating. */
              }
            }
          }
        } catch {
          // Preserve that owner's cursor and continue independent captured teams.
          feedHealth.forget(feedKey);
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
    joining.clear();
    listenerResync.clear();
    progressJoining.clear();
    progressResync.clear();
    delivered.clear();
    progressSignatures.clear();
    progressIdleUntil.clear();
    conversationSignatures.clear();
    feedHealth.forget();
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
      if (handleId === undefined) expediteAll();
      else {
        progressHints.set(handleId, (progressHints.get(handleId) ?? 0) + 1);
        progressIdleUntil.delete(handleId);
      }
    },
    subscribeProgress(listener: ProgressListener): () => void {
      const token = Symbol();
      progressListeners.set(token, listener);
      // Only this subscriber is rehydrated: the running cycle, Team change subscribers and the
      // other progress subscribers are untouched. Idle handles are read again for its first view,
      // including a handle whose configuration read was already running when it joined.
      progressJoining.add(token);
      expediteAll();
      startIfNeeded();
      let disposed = false;
      return () => {
        if (disposed) return;
        disposed = true;
        progressListeners.delete(token);
        progressJoining.delete(token);
        for (const tokens of progressResync.values()) tokens.delete(token);
        stopIfIdle();
      };
    },
    subscribe(listener: Listener): () => void {
      const token = Symbol();
      listeners.set(token, listener);
      // A new legacy UI subscriber needs its own initial full read even if an
      // existing observer already consumed the shared feed cursor. Only it is
      // rehydrated, and the running cycle keeps serving existing subscribers.
      joining.add(token);
      startIfNeeded();
      let disposed = false;
      return () => {
        if (disposed) return;
        disposed = true;
        listeners.delete(token);
        joining.delete(token);
        for (const tokens of listenerResync.values()) tokens.delete(token);
        stopIfIdle();
      };
    },
  };
}
