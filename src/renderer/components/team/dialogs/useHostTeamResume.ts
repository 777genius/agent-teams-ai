import { useEffect, useRef, useState } from 'react';

import { isHostTeamSelectionKey } from '@features/agent-backend/contracts';
import { api } from '@renderer/api';
import { useStore } from '@renderer/store';

import {
  createHostTeamResume,
  hasUnresolvedHostResume,
  HostTeamResumeRefused,
  HostTeamResumeUnavailable,
  latestHostCheckpointContinuation,
  pendingHostResume,
} from './createHostTeamResume';

import type { HostCheckpointContinuation, HostTeamResumeSource } from './createHostTeamResume';

/**
 * How Launch proceeds for a stopped Host team. `resume` continues each member's latest saved
 * checkpoint, `fresh` is the ordinary launch path, `pending` waits for the owner read or the
 * form hydration and `blocked` keeps a failed owner read fail-closed.
 */
export type HostTeamLaunchPlan = 'pending' | 'blocked' | 'fresh' | 'resume';

/** Re-read cadence while a stopping member has not released its newest checkpoint yet. */
const HOST_CHECKPOINT_WAIT_POLL_MS = 2_000;

export const HOST_LAUNCH_NOTICES = {
  waiting: 'A teammate is still stopping. Launch will be ready in a moment.',
  unavailable: 'Saved history is unavailable. Launch will start the team without it.',
  edited: 'Changes apply through a regular launch. Saved history will not be continued.',
} as const;

/** One short line next to Launch; never a choice. */
export interface HostTeamLaunchDecision {
  plan: HostTeamLaunchPlan;
  notice: string | null;
}

export function decideHostTeamLaunchPlan(input: {
  visible: boolean;
  settled: boolean;
  readFailed: boolean;
  continuation: HostCheckpointContinuation | undefined;
  committed: boolean;
  refused: boolean;
  hydrated: boolean;
  changed: boolean;
}): HostTeamLaunchDecision {
  const decide = (plan: HostTeamLaunchPlan, notice: string | null = null) => ({ plan, notice });
  if (!input.visible) return decide('fresh');
  if (!input.settled) return decide('pending');
  if (input.readFailed) return decide('blocked');
  // No launch history: the ordinary launch.
  if (!input.continuation) return decide('fresh');
  if (input.committed) return decide('resume');
  // The refusal itself is reported as the launch error.
  if (input.refused) return decide('fresh');
  if (input.continuation.kind === 'wait') return decide('pending', HOST_LAUNCH_NOTICES.waiting);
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
  const context = useStore((state) =>
    JSON.stringify([
      state.activeContextId,
      state.targetContextId,
      state.isContextSwitching,
      state.connectionMode,
      state.connectedHost,
      state.appConfig?.general?.claudeRootPath,
    ])
  );
  const visible = input.enabled && isHostTeamSelectionKey(input.teamName);
  const scope = JSON.stringify([input.open, visible, input.teamName, input.projectPath, context]);
  const latestScope = useRef(scope);
  latestScope.current = scope;
  const [observation, setObservation] = useState<{
    scope: string;
    controller: ReturnType<typeof createHostTeamResume>;
    current: () => boolean;
    source: HostTeamResumeSource;
  } | null>(null);
  const active = observation?.scope === scope ? observation : null;
  const [loading, setLoading] = useState(false);
  const [settledScope, setSettledScope] = useState<string | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [refusedScope, setRefusedScope] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const baseline = useRef<{ scope: string; signature: string } | null>(null);
  const busy = useRef<ReturnType<typeof createHostTeamResume> | null>(null);
  // The plan derives from the form in render; fresh preflight follows its committed value.
  const [committedPlan, setCommittedPlan] = useState<HostTeamLaunchPlan>('pending');

  useEffect(() => {
    baseline.current = null;
    setObservation(null);
    setSubmitted(false);
    setReadError(null);
    setSettledScope(null);
    setRefusedScope(null);
    setLoading(false);
    if (!input.open || !visible) return;
    let cancelled = false;
    const current = () => !cancelled && latestScope.current === scope;
    const controller = createHostTeamResume({
      backend: api.agentBackend,
      teamName: input.teamName,
      projectPath: input.projectPath,
      current,
      getSavedRequest: (teamName) => api.teams.getSavedRequest(teamName),
    });
    setLoading(true);
    void controller
      .read()
      .then((source) => {
        if (!current()) return;
        setObservation({ scope, controller, current, source });
        const prepared = pendingHostResume(source.restorations);
        setSubmitted(
          hasUnresolvedHostResume(source.restorations) &&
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
  }, [scope, input.open, input.teamName, input.projectPath, visible]);

  const settled = settledScope === scope;
  const unresolved = Boolean(active && hasUnresolvedHostResume(active.source.restorations));
  // An admitted or prepared original map is only ever continued, never replaced by a launch.
  // A definitive refusal persisted nothing, so only then the ordinary launch applies again.
  const refused = refusedScope === scope;
  const committed =
    submitted || unresolved || (!refused && Boolean(active?.controller.hasIntent()));
  const continuation = active ? latestHostCheckpointContinuation(active.source) : undefined;
  const waiting = Boolean(active && !readError && !committed && continuation?.kind === 'wait');

  // A stopping member releases its newest checkpoint shortly; re-read the owner until it does.
  useEffect(() => {
    if (!waiting || !active) return;
    const timer = setTimeout(() => {
      void active.controller
        .read()
        .then((source) => {
          if (active.current()) setObservation({ ...active, source });
        })
        .catch((error: unknown) => {
          if (active.current())
            setReadError(
              error instanceof Error ? error.message : 'Team launch status unavailable.'
            );
        });
    }, HOST_CHECKPOINT_WAIT_POLL_MS);
    return () => clearTimeout(timer);
  }, [waiting, active]);

  return {
    canFreshPreflight: !visible || committedPlan === 'fresh',
    /** Stable: the dialog commits each rendered plan so fresh preflight follows it. */
    commitPlan: setCommittedPlan,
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
        refused,
        hydrated: form.hydrated,
        changed,
      });
      async function submit(): Promise<{ ready: boolean; message: string | null }> {
        if (
          plan !== 'resume' ||
          !active ||
          !active.current() ||
          loading ||
          busy.current === active.controller
        )
          return { ready: false, message: null };
        busy.current = active.controller;
        setLoading(true);
        try {
          const result = await active.controller.submit(active.source);
          if (!active.current()) return { ready: false, message: null };
          setObservation({
            ...active,
            source: { ...active.source, restorations: result.restorations },
          });
          if (result.ready) {
            await useStore.getState().refreshTeamData(input.teamName);
            if (active.current()) {
              useStore
                .getState()
                .openTeamTab(
                  input.teamName,
                  active.source.executionProjectPath ?? active.source.savedRequest.cwd
                );
              form.onReady();
            }
            return { ready: true, message: null };
          }
          return {
            ready: false,
            message: result.failed
              ? 'Some teammates failed to start. Review the team launch diagnostics.'
              : 'The team is still starting. Launch again to check its status.',
          };
        } catch (error) {
          if (!active.current()) return { ready: false, message: null };
          if (error instanceof HostTeamResumeRefused && !active.controller.hasSubmitted())
            setRefusedScope(scope);
          throw error;
        } finally {
          if (busy.current === active.controller) busy.current = null;
          if (active.current()) {
            setLoading(false);
            setSubmitted(active.controller.hasSubmitted());
          }
        }
      }
      return {
        submit,
        plan,
        notice,
        /** An admitted restore: Launch only queries its status from now on. */
        admitted: plan === 'resume' && committed,
        selected: plan === 'resume',
        loading,
        disabled: loading || !active,
      };
    },
  };
}
