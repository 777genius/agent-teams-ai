import { useCallback, useEffect, useRef, useState } from 'react';

import {
  hostLaunchRunId,
  hostTeamSelectionKey,
  isHostTeamSelectionKey,
} from '@features/agent-backend/contracts';
import { useAppTranslation } from '@features/localization/renderer';
import { api } from '@renderer/api';
import { useStore } from '@renderer/store';
import { isTeamProvisioningActive } from '@renderer/store/slices/teamSlice';

import {
  createHostTeamResume,
  hasUnresolvedHostResume,
  HostTeamResumeRefused,
  HostTeamResumeUnavailable,
  isInterruptedHostResume,
  latestHostCheckpointContinuation,
  pendingHostResume,
} from './createHostTeamResume';

import type {
  HostCheckpointContinuation,
  HostResumeMemberFailure,
  HostTeamResumeSource,
} from './createHostTeamResume';
import type { HostResumeCard } from '@renderer/store/team/pendingProvisioningRun';
import type { AppState } from '@renderer/store/types';

/**
 * How Launch proceeds for a stopped Host team. `resume` continues each member's latest saved
 * checkpoint, `fresh` is the ordinary launch path, `pending` waits for the owner read or the
 * form hydration and `blocked` keeps a failed owner read fail-closed.
 */
export type HostTeamLaunchPlan = 'pending' | 'blocked' | 'fresh' | 'resume';

/** Re-read cadence while a stopping member has not released its newest checkpoint yet. */
const HOST_CHECKPOINT_WAIT_POLL_MS = 2_000;
/** After this the stop is treated as stuck; the user may retry it or start with a clean slate. */
export const HOST_CHECKPOINT_WAIT_LIMIT_MS = 60_000;
/** How long the launch card of an accepted resume stays until the owner's own progress replaces it. */
const HOST_RESUME_CARD_KEEP_MS = 15_000;
/** Consecutive failed re-reads tolerated inside the wait limit before Launch stays blocked. */
const HOST_CHECKPOINT_WAIT_READ_ATTEMPTS = 3;

/** What one finished re-read while waiting means for the next step. */
export function nextHostCheckpointWaitStep(input: {
  elapsedMs: number;
  failures: number;
  error?: unknown;
}): 'poll' | 'expired' | 'history-gone' | 'blocked' {
  // The launch history disappeared, exactly as on the first read: an ordinary launch.
  if (input.error instanceof HostTeamResumeUnavailable) return 'history-gone';
  if (input.error !== undefined && input.failures >= HOST_CHECKPOINT_WAIT_READ_ATTEMPTS)
    return 'blocked';
  if (input.elapsedMs >= HOST_CHECKPOINT_WAIT_LIMIT_MS) return 'expired';
  return 'poll';
}

/** Translation keys (`team` namespace) of the one-line notes shown next to Launch. */
export const HOST_LAUNCH_NOTICES = {
  waiting: 'launch.hostResume.waiting',
  stuck: 'launch.hostResume.stuck',
  unavailable: 'launch.hostResume.unavailable',
  waitingEdited: 'launch.hostResume.waitingEdited',
  waitingFresh: 'launch.hostResume.waitingFresh',
  edited: 'launch.hostResume.edited',
} as const;

export type HostLaunchNotice = (typeof HOST_LAUNCH_NOTICES)[keyof typeof HOST_LAUNCH_NOTICES];

/** Translation key (`team` namespace) of a submitted launch the owner has not confirmed yet. */
export const HOST_LAUNCH_UNCONFIRMED = 'launch.hostResume.stillStarting';

/** Translation keys (`team` namespace) of a click that started nothing. */
const HOST_LAUNCH_NOT_STARTED = {
  changed: 'launch.hostResume.changed',
  inProgress: 'launch.hostResume.inProgress',
  interrupted: 'launch.hostResume.interrupted',
  refused: 'launch.hostResume.refused',
} as const;

type HostLaunchClickNotice =
  | typeof HOST_LAUNCH_UNCONFIRMED
  | (typeof HOST_LAUNCH_NOT_STARTED)[keyof typeof HOST_LAUNCH_NOT_STARTED];

/** Translation key (`team` namespace) of a resume whose restored members did not come back. */
const HOST_LAUNCH_MEMBERS_FAILED = 'launch.hostResume.membersFailed';

/** Translation keys (`team` namespace) of the member a resume stopped at, by the owner's code. */
const HOST_RESUME_MEMBER_FAILURES = {
  hold: 'launch.hostResume.memberHold',
  'lead-busy': 'launch.hostResume.memberHold',
  conflict: 'launch.hostResume.memberConflict',
  timeout: 'launch.hostResume.memberTimeout',
} as const;

/** The app context a launch belongs to; a resume in flight stops only when it changes. */
const launchContextKey = (state: AppState): string =>
  JSON.stringify([
    state.activeContextId,
    state.targetContextId,
    state.isContextSwitching,
    state.connectionMode,
    state.connectedHost,
    state.appConfig?.general?.claudeRootPath,
  ]);

/** One short line next to Launch; never a choice. */
export interface HostTeamLaunchDecision {
  plan: HostTeamLaunchPlan;
  notice: HostLaunchNotice | null;
}

/** A resume click passes the provider block only after its checks ended; an admitted restore has none. */
export function resumeAwaitsChecks(input: {
  plan: HostTeamLaunchPlan;
  committed: boolean;
  prepareState: string;
  selectionReady: boolean;
}): boolean {
  return (
    input.plan === 'resume' &&
    !input.committed &&
    (!input.selectionReady || input.prepareState === 'idle' || input.prepareState === 'loading')
  );
}

export function decideHostTeamLaunchPlan(input: {
  visible: boolean;
  settled: boolean;
  readFailed: boolean;
  continuation: HostCheckpointContinuation | undefined;
  committed: boolean;
  /** The user asked for a clean slate instead of the previous conversation. */
  startFresh: boolean;
  refused: boolean;
  /** The stop did not finish within the wait limit. */
  waitExpired: boolean;
  hydrated: boolean;
  changed: boolean;
}): HostTeamLaunchDecision {
  const decide = (plan: HostTeamLaunchPlan, notice: HostLaunchNotice | null = null) => ({
    plan,
    notice,
  });
  if (!input.visible) return decide('fresh');
  if (!input.settled) return decide('pending');
  if (input.readFailed) return decide('blocked');
  // No launch history: the ordinary launch.
  if (!input.continuation) return decide('fresh');
  if (input.committed) return decide('resume');
  // A launch of any kind needs the stopping teammate released; the Host refuses it before that.
  // After the limit the previous conversation is never dropped silently: Launch stays blocked with
  // the reason until the stop is retried, or the user chooses a clean slate.
  if (input.continuation.kind === 'wait' && !input.refused) {
    if (!input.waitExpired)
      return decide(
        'pending',
        input.startFresh
          ? HOST_LAUNCH_NOTICES.waitingFresh
          : input.changed && input.hydrated
            ? HOST_LAUNCH_NOTICES.waitingEdited
            : HOST_LAUNCH_NOTICES.waiting
      );
    if (!input.startFresh) return decide('blocked', HOST_LAUNCH_NOTICES.stuck);
  }
  if (input.startFresh) return decide('fresh');
  // The refusal itself is reported as the launch error.
  if (input.refused) return decide('fresh');
  if (input.continuation.kind === 'unavailable')
    return decide('fresh', HOST_LAUNCH_NOTICES.unavailable);
  if (!input.hydrated) return decide('pending');
  // Edited settings apply only through the ordinary launch, and the user is told so.
  if (input.changed) return decide('fresh', HOST_LAUNCH_NOTICES.edited);
  return decide('resume');
}

/**
 * Launch of a stopped Host team continues its latest saved state without user choices.
 * Dialog observations only. Admitted commands and outcomes remain owned by Team.
 */
export function useHostTeamResume(input: {
  open: boolean;
  enabled: boolean;
  teamName: string;
  projectPath?: string;
}) {
  const { t } = useAppTranslation('team');
  const context = useStore(launchContextKey);
  const visible = input.enabled && isHostTeamSelectionKey(input.teamName);
  const scope = JSON.stringify([input.open, visible, input.teamName, input.projectPath, context]);
  const latestScope = useRef(scope);
  latestScope.current = scope;
  const [observation, setObservation] = useState<{
    scope: string;
    controller: ReturnType<typeof createHostTeamResume>;
    current: () => boolean;
    /** Ties the reads of a submitted resume to its launch card. */
    attach: (card: HostResumeCard) => void;
    /** Lets the submitted resume finish after the dialog closed. */
    detach: () => void;
    source: HostTeamResumeSource;
  } | null>(null);
  const active = observation?.scope === scope ? observation : null;
  const [loading, setLoading] = useState(false);
  const [settledScope, setSettledScope] = useState<string | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [refusedScope, setRefusedScope] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [startFreshScope, setStartFreshScope] = useState<string | null>(null);
  const baseline = useRef<{ scope: string; signature: string } | null>(null);
  const busy = useRef<ReturnType<typeof createHostTeamResume> | null>(null);
  // The plan derives from the form in render; fresh preflight follows its committed value.
  const [committedPlan, setCommittedPlan] = useState<HostTeamLaunchPlan | 'admitted'>('pending');
  const commitPlan = useCallback(
    (plan: HostTeamLaunchPlan, admitted: boolean) =>
      setCommittedPlan(plan === 'resume' && admitted ? 'admitted' : plan),
    []
  );
  const waitSince = useRef<{ scope: string; at: number } | null>(null);
  const waitFailures = useRef(0);
  const [waitTick, setWaitTick] = useState(0);
  const [waitOutcome, setWaitOutcome] = useState<{
    scope: string;
    step: 'expired' | 'history-gone';
  } | null>(null);

  useEffect(() => {
    baseline.current = null;
    setObservation(null);
    setSubmitted(false);
    setRetryingScope(null);
    setReadError(null);
    setSettledScope(null);
    setRefusedScope(null);
    waitSince.current = null;
    waitFailures.current = 0;
    setWaitOutcome(null);
    setLoading(false);
    if (!input.open || !visible) return;
    let cancelled = false;
    let detached = false;
    let card: HostResumeCard | undefined;
    const attach = (next: HostResumeCard) => {
      card = next;
    };
    const current = () => !cancelled && latestScope.current === scope;
    const detach = () => {
      detached = true;
    };
    const controller = createHostTeamResume({
      backend: api.agentBackend,
      teamName: input.teamName,
      projectPath: input.projectPath,
      current: () =>
        card?.isCurrent() !== false &&
        (detached ? launchContextKey(useStore.getState()) === context : current()),
      getSavedRequest: (teamName) => api.teams.getSavedRequest(teamName),
    });
    setLoading(true);
    void controller
      .read()
      .then((source) => {
        if (!current()) return;
        setObservation({ scope, controller, current, attach, detach, source });
        const { launch } = source.configuration;
        const prepared = pendingHostResume(source.restorations, launch);
        setSubmitted(
          hasUnresolvedHostResume(source.restorations, launch) &&
            (!prepared || prepared.members.some((member) => member.requested))
        );
      })
      .catch((error: unknown) => {
        if (!current()) return;
        // No launch history is the ordinary launch; any other failed read stays fail-closed.
        if (!(error instanceof HostTeamResumeUnavailable))
          setReadError(error instanceof Error ? error.message : 'Team launch status unavailable.');
      })
      .finally(() => {
        if (!current()) return;
        setSettledScope(scope);
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [scope, context, input.open, input.teamName, input.projectPath, visible]);

  const settled = settledScope === scope;
  const unresolved = Boolean(
    active &&
    hasUnresolvedHostResume(active.source.restorations, active.source.configuration.launch)
  );
  // An admitted or prepared original map is only ever continued, never replaced by a launch.
  // A definitive refusal persisted nothing, so only then the ordinary launch applies again.
  const refused = refusedScope === scope;
  const committed =
    submitted || unresolved || (!refused && Boolean(active?.controller.hasIntent()));
  const historyGone = waitOutcome?.scope === scope && waitOutcome.step === 'history-gone';
  const waitExpired = waitOutcome?.scope === scope && waitOutcome.step === 'expired';
  const continuation: HostCheckpointContinuation | undefined = !active
    ? undefined
    : historyGone
      ? { kind: 'unavailable' }
      : latestHostCheckpointContinuation(active.source);
  const waiting = Boolean(
    active && !readError && !committed && !waitExpired && continuation?.kind === 'wait'
  );

  // A stopping member releases its newest checkpoint shortly; re-read the owner until it does,
  // tolerating a few failed reads, and never longer than the wait limit.
  useEffect(() => {
    if (!waiting || !active) return;
    if (waitSince.current?.scope !== scope) waitSince.current = { scope, at: Date.now() };
    const startedAt = waitSince.current.at;
    const settle = (error?: unknown) => {
      if (!active.current()) return;
      waitFailures.current = error === undefined ? 0 : waitFailures.current + 1;
      const step = nextHostCheckpointWaitStep({
        elapsedMs: Date.now() - startedAt,
        failures: waitFailures.current,
        error,
      });
      if (step === 'blocked')
        setReadError(error instanceof Error ? error.message : 'Team launch status unavailable.');
      else if (step !== 'poll') setWaitOutcome({ scope, step });
      else if (error !== undefined) setWaitTick((tick) => tick + 1);
    };
    const timer = setTimeout(() => {
      void active.controller
        .read()
        .then((source) => {
          if (active.current()) setObservation({ ...active, source });
          settle();
        })
        .catch((error: unknown) => settle(error));
    }, HOST_CHECKPOINT_WAIT_POLL_MS);
    return () => clearTimeout(timer);
  }, [waiting, active, scope, waitTick]);

  /** Stops the team again, then waits for the release from the start. */
  const [retryingScope, setRetryingScope] = useState<string | null>(null);
  const retrying = retryingScope === scope;
  const retryStop = useCallback(async () => {
    if (retryingScope === scope) return;
    setRetryingScope(scope);
    let failure: unknown;
    try {
      await api.teams.stop(input.teamName);
    } catch (error) {
      failure = error;
    }
    // Another team or dialog session took over meanwhile: nothing of this retry belongs to it.
    if (latestScope.current !== scope) return;
    // A failed Stop is reported, and the wait still starts over: the team may be stopping anyway.
    waitSince.current = null;
    waitFailures.current = 0;
    setWaitOutcome(null);
    setRetryingScope(null);
    if (failure !== undefined)
      throw failure instanceof Error ? failure : new Error('Team stop failed.');
  }, [input.teamName, retryingScope, scope]);

  return {
    retryStop,
    canFreshPreflight: !visible || committedPlan === 'fresh',
    /** Providers are checked for a fresh launch and for a resume that is not admitted yet. */
    canPreflight: !visible || committedPlan === 'fresh' || committedPlan === 'resume',
    /** Stable: the dialog commits each rendered plan so preflight follows it. */
    commitPlan,
    error: visible && settled ? readError : null,
    qualify(form: {
      hydrated: boolean;
      sourceRevision?: string;
      edited: boolean;
      formSignature: string;
      onReady: () => void;
    }) {
      if (
        active &&
        form.hydrated &&
        !form.edited &&
        form.sourceRevision === active.source.savedRequest.savedSettingsFingerprint &&
        baseline.current?.scope !== scope
      )
        baseline.current = { scope, signature: form.formSignature };
      const changed = form.edited || baseline.current?.signature !== form.formSignature;
      const { plan, notice } = decideHostTeamLaunchPlan({
        visible,
        settled,
        readFailed: Boolean(readError),
        continuation,
        committed,
        startFresh: startFreshScope === scope,
        refused,
        waitExpired,
        hydrated: form.hydrated,
        changed,
      });
      /** Resolves to the notice to keep in the dialog, or null when the team page took over. */
      async function submit(): Promise<HostLaunchClickNotice | null> {
        // A click that cannot start says why; it never ends without a word.
        if (plan !== 'resume' || !active || !active.current())
          return HOST_LAUNCH_NOT_STARTED.changed;
        if (loading || busy.current === active.controller)
          return HOST_LAUNCH_NOT_STARTED.inProgress;
        const { controller } = active;
        let { source } = active;
        busy.current = controller;
        setLoading(true);
        const release = () => {
          if (busy.current === controller) busy.current = null;
          if (active.current()) setLoading(false);
        };
        if (isInterruptedHostResume(source.restorations, source.configuration.launch)) {
          try {
            let next = await controller.read();
            // Nobody runs any more, so the Stop only lets the owner admit the next launch. A resume
            // still going looks the same between two members and must not be stopped.
            if (
              isInterruptedHostResume(next.restorations, next.configuration.launch) &&
              !isTeamProvisioningActive(useStore.getState(), input.teamName)
            ) {
              await api.teams.stop(hostTeamSelectionKey(next.handle.handleId));
              next = await controller.read();
            }
            if (active.current()) setObservation({ ...active, source: next });
            source = next;
          } catch (error) {
            release();
            throw error;
          }
          if (hasUnresolvedHostResume(source.restorations, source.configuration.launch)) {
            release();
            return isTeamProvisioningActive(useStore.getState(), input.teamName)
              ? HOST_LAUNCH_NOT_STARTED.inProgress
              : HOST_LAUNCH_NOT_STARTED.interrupted;
          }
          // The released team continues in this same click, unless the dialog now offers another way.
          if (
            !active.current() ||
            startFreshScope === scope ||
            changed ||
            latestHostCheckpointContinuation(source).kind !== 'resume'
          ) {
            release();
            if (active.current()) setSubmitted(false);
            return HOST_LAUNCH_NOT_STARTED.changed;
          }
        }
        // The launch card is there from the click, not from the first owner report seconds later.
        const card = useStore
          .getState()
          .beginHostResume(
            input.teamName,
            hostLaunchRunId(source.handle.handleId, source.configuration.launch)
          );
        active.attach(card);
        let keepCardMs = 0;
        let unconfirmed = false;
        let failed = false;
        let memberFailure: HostResumeMemberFailure | undefined;
        let handedOver = false;
        // The team page shows the progress and every member's status or failure from here on.
        const handOver = () => {
          if (handedOver || !active.current()) return;
          handedOver = true;
          active.detach();
          useStore
            .getState()
            .openTeamTab(input.teamName, source.executionProjectPath ?? source.savedRequest.cwd);
          form.onReady();
        };
        try {
          const result = await controller.submit(source, handOver);
          // An accepted restore reports its own progress shortly; the card bridges the gap.
          memberFailure = result.memberFailure;
          failed = result.failed && !result.ready;
          if (!failed && (result.ready || result.accepted)) keepCardMs = HOST_RESUME_CARD_KEEP_MS;
          if (result.ready || result.accepted || result.failed) handOver();
          if (result.ready) await useStore.getState().refreshTeamData(input.teamName);
          unconfirmed = !result.ready && !result.accepted && !result.failed;
          if (handedOver) return null;
          if (!active.current()) return HOST_LAUNCH_NOT_STARTED.changed;
          setObservation({ ...active, source: { ...source, restorations: result.restorations } });
          return HOST_LAUNCH_UNCONFIRMED;
        } catch (error) {
          unconfirmed = true;
          if (handedOver) return null;
          if (!active.current()) return HOST_LAUNCH_NOT_STARTED.changed;
          if (error instanceof HostTeamResumeRefused && !controller.hasSubmitted()) {
            setRefusedScope(scope);
            return HOST_LAUNCH_NOT_STARTED.refused;
          }
          throw error;
        } finally {
          // The dialog is gone after the handover, so the team page keeps the notice instead.
          card.settle(
            keepCardMs,
            handedOver && (failed || unconfirmed)
              ? {
                  error: memberFailure
                    ? t(
                        HOST_RESUME_MEMBER_FAILURES[
                          memberFailure.code as keyof typeof HOST_RESUME_MEMBER_FAILURES
                        ] ?? 'launch.hostResume.memberRefused',
                        { member: memberFailure.member }
                      )
                    : t(failed ? HOST_LAUNCH_MEMBERS_FAILED : HOST_LAUNCH_UNCONFIRMED),
                  failed,
                  ...(memberFailure ? { memberName: memberFailure.member } : {}),
                }
              : undefined
          );
          if (busy.current === controller) busy.current = null;
          if (active.current()) {
            setLoading(false);
            setSubmitted(controller.hasSubmitted());
          }
        }
      }
      return {
        submit,
        plan,
        notice,
        /** A stopping teammate has not released its checkpoint yet; a click waits for it. */
        waiting:
          plan === 'pending' &&
          (notice === HOST_LAUNCH_NOTICES.waiting ||
            notice === HOST_LAUNCH_NOTICES.waitingEdited ||
            notice === HOST_LAUNCH_NOTICES.waitingFresh),
        /**
         * A queued resume passes the same provider block as a click: only after its checks ended,
         * never before them. An admitted restore is just queried and has no checks of its own.
         */
        awaitsChecks: (prepareState: string, selectionReady: boolean) =>
          resumeAwaitsChecks({ plan, committed, prepareState, selectionReady }),
        /**
         * Why a queued click was dropped, when the dialog's own reason would mislead: a plan that
         * changed under it is explained by the note beside the button (nothing else for a stuck
         * stop), never reported as an edited form or a failed provider.
         */
        dropMessage: (reason: string): string | undefined =>
          plan === 'blocked'
            ? ''
            : reason === 'draft-changed' && plan === 'fresh' && notice !== null
              ? t('launch.hostResume.queueDropped')
              : undefined,
        /** What a click made now will do once the wait is over; a queued click is kept only while it holds. */
        continues: plan === 'resume' || notice === HOST_LAUNCH_NOTICES.waiting,
        queuedLabel:
          notice === HOST_LAUNCH_NOTICES.waiting
            ? ('launch.hostResume.queued' as const)
            : ('launch.hostResume.queuedFresh' as const),
        retryStop,
        retrying,
        /** There is a previous conversation the user may leave behind. */
        continuable: Boolean(
          active &&
          continuation &&
          continuation.kind !== 'unavailable' &&
          !committed &&
          (continuation.kind === 'wait' || !changed)
        ),
        startFresh: startFreshScope === scope,
        setStartFresh: (value: boolean) => setStartFreshScope(value ? scope : null),
        /** An admitted restore: Launch only queries its status from now on. */
        admitted: plan === 'resume' && committed,
        selected: plan === 'resume',
        loading,
        disabled: loading || !active,
      };
    },
  };
}
