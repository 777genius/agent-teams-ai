import { useId, useRef, useState } from 'react';

import {
  AUTONOMOUS_GOAL_MAX_ATTEMPTS,
  AUTONOMOUS_GOAL_MAX_HOURS,
  DEFAULT_AUTONOMOUS_GOAL_OPTIONS,
  HostTeamOperationError,
  isAutonomousGoalOptions,
} from '@features/agent-backend/contracts';
import { controlAutonomousGoal } from '@features/agent-backend/renderer';
import { useAppTranslation } from '@features/localization/renderer';
import { api } from '@renderer/api';
import { Button } from '@renderer/components/ui/button';
import { Checkbox } from '@renderer/components/ui/checkbox';
import { Input } from '@renderer/components/ui/input';
import { Label } from '@renderer/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@renderer/components/ui/popover';
import { useStore } from '@renderer/store';
import {
  captureContextScopedRequestEpoch,
  isContextScopedRequestEpochCurrent,
} from '@renderer/store/utils/contextScopedRequestEpoch';

import { ActionModeSelector } from './ActionModeSelector';
import {
  defaultGoalExtension,
  describeGoal,
  goalExtensionRequest,
  goalLimitBounds,
} from './autonomousGoalView';

import type {
  AutonomousGoalControl,
  AutonomousGoalOptions,
  AutonomousGoalStatus,
} from '@features/agent-backend/contracts';
import type { UseComposerDraftResult } from '@renderer/hooks/useComposerDraft';
import type { AgentActionMode } from '@shared/types';

const Limits = ({
  value,
  onChange,
  disabled,
  extending = false,
}: {
  value: AutonomousGoalOptions;
  onChange(value: AutonomousGoalOptions): void;
  disabled?: boolean;
  extending?: boolean;
}) => {
  const id = useId();
  const { t } = useAppTranslation('team');
  return (
    <div className="grid grid-cols-2 gap-3">
      {(
        [
          ['hours', t('autonomousGoal.fields.hours'), t('autonomousGoal.fields.hoursFromNow')],
          [
            'attempts',
            t('autonomousGoal.fields.attempts'),
            t('autonomousGoal.fields.totalAttempts'),
          ],
        ] as const
      ).map(([name, label, extensionLabel]) => {
        const field = name === 'hours' ? 'durationHours' : 'maxAttempts';
        return (
          <div key={name} className="space-y-1">
            <Label htmlFor={`${id}-${name}`}>{extending ? extensionLabel : label}</Label>
            <Input
              id={`${id}-${name}`}
              type="number"
              min={1}
              max={name === 'hours' ? AUTONOMOUS_GOAL_MAX_HOURS : AUTONOMOUS_GOAL_MAX_ATTEMPTS}
              step={1}
              value={value[field]}
              disabled={disabled}
              onChange={(event) => onChange({ ...value, [field]: Number(event.target.value) })}
            />
          </div>
        );
      })}
    </div>
  );
};

/** Explicit per-message selection; persistence belongs to the original composer draft. */
export const ContinueUntilDoneControl = ({
  value,
  onChange,
  disabled,
}: {
  value: AutonomousGoalOptions | undefined;
  onChange(value: AutonomousGoalOptions | undefined): void;
  disabled: boolean;
}) => {
  const id = useId();
  const { t, resolvedLanguage } = useAppTranslation('team');
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant={value ? 'secondary' : 'ghost'}
          size="sm"
          disabled={disabled}
          className="h-6 shrink-0 gap-1 whitespace-nowrap px-2 text-xs"
        >
          {value ? t('autonomousGoal.toggleOn') : t('autonomousGoal.toggle')}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="space-y-3 p-3 text-xs leading-snug">
        <div className="flex items-center gap-2">
          <Checkbox
            id={id}
            checked={!!value}
            disabled={disabled}
            onCheckedChange={(checked) =>
              onChange(checked === true ? { ...DEFAULT_AUTONOMOUS_GOAL_OPTIONS } : undefined)
            }
          />
          <Label htmlFor={id} className="cursor-pointer leading-none">
            {t('autonomousGoal.title')}
          </Label>
        </div>
        <p>{t('autonomousGoal.description')}</p>
        {value ? (
          <>
            <Limits value={value} onChange={onChange} disabled={disabled} />
            {!isAutonomousGoalOptions(value) ? (
              <p role="alert">
                {t('autonomousGoal.limitsInvalid', goalLimitBounds(resolvedLanguage))}
              </p>
            ) : null}
          </>
        ) : null}
        <p className="text-[var(--color-text-muted)]">{t('autonomousGoal.sharedNote')}</p>
      </PopoverContent>
    </Popover>
  );
};

/** Existing Team surface only; every control captures the displayed goal and revision. */
export const AutonomousGoalStatusNotice = ({
  teamName,
  goal,
}: {
  teamName: string;
  goal: AutonomousGoalStatus;
}) => {
  const { t, resolvedLanguage } = useAppTranslation('team');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [extendOpen, setExtendOpen] = useState(false);
  const [limits, setLimits] = useState<AutonomousGoalOptions>(() => defaultGoalExtension(goal));
  const active = useRef(false);
  const original = useRef<{ commandId: string; request: AutonomousGoalControl } | null>(null);
  // A Close the Host holds keeps its own original command, so a later Stop or Extend never loses
  // it: clicking Close again or "Check original request" re-sends exactly that command.
  const heldClose = useRef<{ commandId: string; request: AutonomousGoalControl } | null>(null);
  const slot = (action: AutonomousGoalControl['action']) =>
    action === 'close' ? heldClose : original;
  const currentGoal = useRef(goal);
  currentGoal.current = goal;
  // A held Close belongs to the goal it was sent for; a replaced goal starts clean.
  if (heldClose.current && heldClose.current.request.goalId !== goal.goalId)
    heldClose.current = null;
  const view = describeGoal(goal);
  // An unconfirmed Stop, Resume or Extend must be checked before another change. A held Close
  // is only waiting for the original request, so the other controls stay usable meanwhile.
  const blocking = () => original.current !== null;
  const openExtend = (open: boolean) => {
    // Recompute from the displayed goal so an earlier extension never leaves stale defaults.
    if (open) setLimits(defaultGoalExtension(currentGoal.current));
    setExtendOpen(open);
  };
  const extension = isAutonomousGoalOptions(limits) ? goalExtensionRequest(goal, limits) : null;
  const refreshTeamStatus = async (current: () => boolean, changeApplied = false) => {
    const message = changeApplied
      ? t('autonomousGoal.errors.appliedRefreshFailed')
      : t('autonomousGoal.errors.refreshFailed');
    try {
      await useStore.getState().refreshTeamData(teamName);
      if (current() && (!changeApplied || useStore.getState().selectedTeamError))
        setError(useStore.getState().selectedTeamError ? message : null);
    } catch {
      if (current()) setError(message);
    }
  };
  const refresh = async () => {
    if (active.current) return;
    active.current = true;
    setPending(true);
    try {
      await refreshTeamStatus(() => useStore.getState().selectedTeamName === teamName);
    } finally {
      active.current = false;
      setPending(false);
    }
  };
  const run = async (action: AutonomousGoalControl['action'], again = false) => {
    if (active.current || (!again && blocking())) return;
    const held = slot(action);
    const retry = again || held.current !== null;
    const captured = goal;
    const store = useStore.getState();
    const contextId = store.activeContextId;
    const epoch = captureContextScopedRequestEpoch();
    const current = () => {
      const state = useStore.getState();
      return (
        !state.isContextSwitching &&
        state.activeContextId === contextId &&
        state.selectedTeamName === teamName &&
        isContextScopedRequestEpochCurrent(epoch) &&
        currentGoal.current.goalId === captured.goalId
      );
    };
    if (!current()) return;
    let request: AutonomousGoalControl;
    if (retry && held.current) request = held.current.request;
    else if (action === 'extend') {
      const next = isAutonomousGoalOptions(limits) ? goalExtensionRequest(captured, limits) : null;
      if (!next) return;
      request = next;
    } else request = { goalId: captured.goalId, expectedRevision: captured.revision, action };
    held.current ??= { commandId: crypto.randomUUID(), request };
    const commandId = held.current.commandId;
    active.current = true;
    setPending(true);
    setError(null);
    try {
      await controlAutonomousGoal({
        backend: api.agentBackend,
        teamName,
        commandId,
        request,
        isCurrent: current,
      });
      held.current = null;
      if (request.action === 'extend') setExtendOpen(false);
      if (current()) {
        await refreshTeamStatus(current, true);
      }
    } catch (failure) {
      const refused = failure instanceof HostTeamOperationError && failure.outcome !== 'unknown';
      if (refused) held.current = null;
      if (current() || !refused)
        setError(
          refused
            ? t('autonomousGoal.errors.refused')
            : request.action === 'close'
              ? // The Host holds Close until the original request is delivered and finished.
                t('autonomousGoal.errors.closeWaiting')
              : t('autonomousGoal.errors.unconfirmed')
        );
    } finally {
      active.current = false;
      setPending(false);
    }
  };
  const locked = pending || blocking();
  const unresolved = original.current ?? heldClose.current;
  // Another action clears its own error, but a still-held Close keeps its notice and check.
  const notice = error ?? (heldClose.current ? t('autonomousGoal.errors.closeWaiting') : null);
  const actions = [
    ['stop', view.canStop, t('autonomousGoal.actions.stop')],
    ['resume', view.canResume, t('autonomousGoal.actions.resume')],
    ['close', view.canClose, t('autonomousGoal.actions.close')],
  ] as const;
  return (
    <div
      className="space-y-2 rounded-md border border-[var(--color-border)] p-2 text-xs"
      role="status"
      aria-busy={pending}
    >
      <p>
        {t(`autonomousGoal.state.${view.state}`)} ·{' '}
        {t('autonomousGoal.attempts', { used: goal.attemptsUsed, limit: goal.attemptLimit })}
      </p>
      <p className="text-[var(--color-text-muted)]">
        {t('autonomousGoal.until', { time: new Date(goal.deadlineAt).toLocaleString() })}
      </p>
      {view.reason ? (
        <p>{view.detail ?? t(`autonomousGoal.reason.${view.reason}`)}</p>
      ) : null}
      {pending ? <p>{t('autonomousGoal.updating')}</p> : null}
      {view.canStop || view.canResume || view.canExtend || view.canClose ? (
        <div className="flex flex-wrap gap-2">
          {actions.map(([action, visible, label]) =>
            visible ? (
              <Button
                key={action}
                type="button"
                variant="outline"
                size="sm"
                disabled={locked}
                onClick={() => void run(action)}
              >
                {label}
              </Button>
            ) : null
          )}
          {view.canExtend ? (
            <Popover open={extendOpen} onOpenChange={openExtend}>
              <PopoverTrigger asChild>
                <Button type="button" variant="outline" size="sm" disabled={locked}>
                  {t('autonomousGoal.actions.extend')}
                </Button>
              </PopoverTrigger>
              <PopoverContent className="space-y-3 text-xs">
                <p>{t('autonomousGoal.extendHint')}</p>
                <Limits value={limits} onChange={setLimits} disabled={locked} extending />
                {!isAutonomousGoalOptions(limits) ? (
                  <p role="alert">
                    {t('autonomousGoal.limitsInvalid', goalLimitBounds(resolvedLanguage))}
                  </p>
                ) : !extension ? (
                  <p>{t('autonomousGoal.extendNoChange')}</p>
                ) : null}
                <Button
                  type="button"
                  size="sm"
                  disabled={locked || !extension}
                  onClick={() => void run('extend')}
                >
                  {t('autonomousGoal.actions.applyExtension')}
                </Button>
              </PopoverContent>
            </Popover>
          ) : null}
        </div>
      ) : null}
      {notice ? (
        <div role="alert" className="space-y-2">
          <p>{notice}</p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={pending}
            onClick={
              unresolved ? () => void run(unresolved.request.action, true) : () => void refresh()
            }
          >
            {unresolved
              ? t('autonomousGoal.actions.checkOriginal')
              : t('autonomousGoal.actions.refreshStatus')}
          </Button>
        </div>
      ) : null}
    </div>
  );
};

/** Existing execution modes and the one optional continuation selection share one toolbar slot. */
export const ComposerExecutionControls = ({
  actionMode,
  onModeChange,
  canDelegate,
  sending,
  goalEligible,
  draft,
}: {
  actionMode: AgentActionMode;
  onModeChange(value: AgentActionMode): void;
  canDelegate: boolean;
  sending: boolean;
  goalEligible: boolean;
  draft: Pick<
    UseComposerDraftResult,
    'autonomousGoal' | 'setAutonomousGoal' | 'isLoaded' | 'snapshot'
  >;
}) => {
  return (
    <div className="flex flex-wrap items-center gap-1">
      <ActionModeSelector
        value={actionMode}
        onChange={onModeChange}
        showDelegate={canDelegate}
        disabled={sending}
      />
      {goalEligible ||
      draft.autonomousGoal ||
      draft.snapshot().restoredOrigin?.autonomousGoalRequest ? (
        <ContinueUntilDoneControl
          value={draft.autonomousGoal}
          onChange={draft.setAutonomousGoal}
          disabled={sending || !draft.isLoaded}
        />
      ) : null}
    </div>
  );
};
