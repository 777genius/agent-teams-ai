import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { api } from '@renderer/api';

import { unbindGatewayMember } from '../adapters/gatewayProviderApi';

import { useGetTokConnection } from './useGetTokConnection';

import type { GatewayMemberBindingDto, GetTokModelOption } from '../../contracts';
import type { GatewayMemberBindingsState } from './useGatewayMemberBindings';
import type { TeamProviderId } from '@shared/types';

export interface GetTokPickerTarget {
  memberName: string;
  bindings: GatewayMemberBindingsState;
}

function hasManagedReceipt(
  bindings: readonly GatewayMemberBindingDto[],
  receipt: GatewayMemberBindingDto
): boolean {
  return bindings.some(
    (item) =>
      item.teamName === receipt.teamName &&
      item.memberName === receipt.memberName &&
      item.gatewayUsageRef === receipt.gatewayUsageRef &&
      item.boundAt === receipt.boundAt &&
      item.managedModelRoute === receipt.managedModelRoute &&
      item.managed?.kind === 'gettok'
  );
}

/** Source selection and execution runtime are separate; ordinary same-runtime clicks clear funding. */
export function useGetTokModelPicker(input: {
  target?: GetTokPickerTarget;
  initiallyInspectGetTok?: boolean;
  onSelectionChange?(providerId: TeamProviderId, model: string): void;
  isRuntimeSelectable?(): boolean;
  isProviderSelectable?(providerId: TeamProviderId): boolean;
  selectionDisabledReason?: string | null;
  selectedModel?: string;
}) {
  const connection = useGetTokConnection();
  const target = input.target;
  const binding = target?.bindings.bindings?.find(
    (item) => item.memberName === target.memberName.trim()
  );
  const managed = binding?.managed?.kind === 'gettok';
  const bindingsReady =
    !target ||
    (!target.bindings.pending && !target.bindings.error && target.bindings.bindings !== undefined);
  const [inspected, setInspected] = useState<boolean | null>(
    input.initiallyInspectGetTok ? true : null
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);
  const operation = useRef(false);
  // A verified unbind may commit before its follow-up read succeeds. Retain only
  // the pending UI choice, never a second funding or billing receipt.
  const pendingOrdinary = useRef<{
    context: string;
    receipt: GatewayMemberBindingDto;
    apply: () => void;
    detached: boolean;
    providerId?: TeamProviderId;
  } | null>(null);
  const pendingManaged = useRef<{
    context: string;
    epoch: number;
    receipt: GatewayMemberBindingDto;
    route: string;
    discard?: () => Promise<void>;
  } | null>(null);
  const context = `${target?.bindings.teamName ?? ''}\n${target?.memberName ?? ''}`;
  const contextRef = useRef(context);
  const contextEpoch = useRef({ context, value: 0 });
  const inputRef = useRef(input);
  // Publish identity only after commit; an abandoned/suspended render must not
  // invalidate an operation belonging to the currently visible participant.
  useLayoutEffect(() => {
    if (contextEpoch.current.context !== context)
      contextEpoch.current = { context, value: contextEpoch.current.value + 1 };
    contextRef.current = context;
    inputRef.current = input;
  });
  const appliedReconciliation = useRef<string | null>(null);
  const ownedRoute = binding?.managed?.kind === 'gettok' ? binding.managedModelRoute : undefined;
  useEffect(() => {
    // Restore the authored model from Main's accepted managed source on cold
    // reopen; never resurrect the replaced credential from Renderer.
    if (
      ownedRoute &&
      bindingsReady &&
      input.selectedModel !== undefined &&
      !busy &&
      !operation.current &&
      input.onSelectionChange &&
      !input.selectionDisabledReason &&
      input.isRuntimeSelectable?.() !== false
    ) {
      const pending = pendingManaged.current;
      const matchesPending =
        pending?.context === context &&
        pending.epoch === contextEpoch.current.value &&
        binding &&
        hasManagedReceipt([binding], pending.receipt);
      if (input.selectedModel === ownedRoute) {
        if (matchesPending) pendingManaged.current = null;
        appliedReconciliation.current = null;
        return;
      }
      const identity = JSON.stringify([context, ownedRoute, input.selectedModel]);
      if (appliedReconciliation.current !== identity) {
        // Main has now confirmed the exact receipt. Disarm only its pending
        // cleanup before the recovered model becomes part of the editor draft.
        if (matchesPending) pendingManaged.current = null;
        appliedReconciliation.current = identity;
        input.onSelectionChange('opencode', ownedRoute);
      }
    } else if (input.selectedModel === ownedRoute) {
      appliedReconciliation.current = null;
    }
  }, [
    context,
    ownedRoute,
    binding,
    bindingsReady,
    busy,
    input.selectedModel,
    input.onSelectionChange,
    input.selectionDisabledReason,
    input.isRuntimeSelectable,
  ]);
  useEffect(() => {
    pendingOrdinary.current = null;
    setError(null);
    const pending = pendingManaged.current;
    if (
      pending &&
      (pending.context !== context || pending.epoch !== contextEpoch.current.value)
    ) {
      pendingManaged.current = null;
      void pending.discard?.().catch(() => undefined);
    }
    return () => {
      const pending = pendingManaged.current;
      if (pending?.context !== context) return;
      pendingManaged.current = null;
      // An unapplied provisional receipt still belongs to the draft owner.
      // Its exact cleanup is retained there even if the picker is gone.
      void pending.discard?.().catch(() => undefined);
    };
  }, [context]);
  useEffect(() => {
    setInspected(input.initiallyInspectGetTok ? true : null);
  }, [context, input.initiallyInspectGetTok]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const run = async (action: () => Promise<void>) => {
    if (operation.current) return;
    operation.current = true;
    setBusy(true);
    setError(null);
    target?.bindings.onBindingPendingChange?.(true);
    try {
      await action();
    } catch {
      if (mounted.current && contextRef.current === context)
        setError('GetTok could not update this participant. Retry to recover the same operation.');
    } finally {
      target?.bindings.onBindingPendingChange?.(false);
      operation.current = false;
      if (mounted.current) setBusy(false);
    }
  };
  const navigate = async (
    next: string,
    selectOrdinary: () => void,
    commitOrdinary = true,
    destinationProviderId?: TeamProviderId
  ) => {
    const contextVersion = contextEpoch.current.value;
    if (operation.current) return;
    if (next === 'gettok') {
      setInspected(true);
      return;
    }
    if (commitOrdinary && pendingManaged.current?.context === context) {
      setError('GetTok model setup needs recovery. Refresh participant funding first.');
      return;
    }
    if (commitOrdinary && inputRef.current.selectionDisabledReason) {
      setError(inputRef.current.selectionDisabledReason);
      return;
    }
    if (
      commitOrdinary &&
      destinationProviderId &&
      inputRef.current.isProviderSelectable?.(destinationProviderId) === false
    ) {
      setError('The selected provider is no longer available. Restore it and retry.');
      return;
    }
    if (commitOrdinary && !bindingsReady) {
      setError(
        'GetTok funding must be checked before changing this participant. Refresh and retry.'
      );
      return;
    }
    if (!managed || !commitOrdinary) {
      // Inspection is not a new choice and must not cancel a committed detach.
      if (commitOrdinary) pendingOrdinary.current = null;
      setInspected(false);
      selectOrdinary();
      return;
    }
    pendingOrdinary.current = null;
    await run(async () => {
      if (managed && binding && target) {
        // The remote detach may commit even if its acknowledgement or read fails.
        // Keep the exact choice until an authoritative refresh proves the outcome.
        const pending = {
          context,
          receipt: binding,
          apply: selectOrdinary,
          detached: false,
          providerId: destinationProviderId,
        };
        pendingOrdinary.current = pending;
        await unbindGatewayMember({
          teamName: binding.teamName,
          memberName: binding.memberName,
          expectedBinding: { gatewayUsageRef: binding.gatewayUsageRef, boundAt: binding.boundAt },
        });
        const fresh = await target.bindings.refresh();
        if (!fresh) throw new Error('GetTok funding read did not confirm detachment.');
        if (fresh.some((item) => item.memberName === binding.memberName)) {
          pendingOrdinary.current = null;
          throw new Error('GetTok funding changed during detachment; refresh before retrying.');
        }
        target.bindings.markDetached?.(binding);
        pending.detached = true;
        if (!mounted.current || contextRef.current !== context || contextEpoch.current.value !== contextVersion) return;
        if (
          inputRef.current.selectionDisabledReason ||
          (destinationProviderId &&
            inputRef.current.isProviderSelectable?.(destinationProviderId) === false)
        ) {
          setError(
            inputRef.current.selectionDisabledReason ??
              'The selected provider is no longer available. Restore it and refresh to apply the choice.'
          );
          return;
        }
        pendingOrdinary.current = null;
      }
      if (!mounted.current || contextRef.current !== context || contextEpoch.current.value !== contextVersion) return;
      setInspected(false);
      selectOrdinary();
    });
  };
  const choose = async (model: GetTokModelOption) => {
    const contextVersion = contextEpoch.current.value;
    if (operation.current) return;
    if (inputRef.current.selectionDisabledReason) {
      setError(inputRef.current.selectionDisabledReason);
      return;
    }
    if (!bindingsReady || input.isRuntimeSelectable?.() === false) {
      setError('GetTok selection is unavailable until this participant and OpenCode are ready.');
      return;
    }
    if (!input.onSelectionChange) return;
    if (pendingManaged.current?.context === context) {
      setError('GetTok model setup needs recovery. Refresh participant funding first.');
      return;
    }
    pendingOrdinary.current = null;
    pendingManaged.current = null;
    await run(async () => {
      const native = api.gatewayProvider?.nativeGetTok;
      if (!native || !target?.bindings.teamName || !target.memberName.trim() || !model.available)
        return;
      const ensure = () =>
        native.ensureRecipient({
          teamName: target.bindings.teamName!,
          memberName: target.memberName.trim(),
          modelId: model.id,
          groupId: model.groupId,
          subscriptionId: model.subscriptionId,
          runtimeId: 'opencode',
        });
      // Main commits replacement of an existing managed source. Once accepted,
      // Renderer cannot safely "cancel" by deleting the only active binding.
      const ensured = target.bindings.runBinding
        ? await target.bindings.runBinding(ensure)
        : await ensure();
      const committedSaved = ensured.managedSaved === true;
      if (
        !mounted.current ||
        contextRef.current !== context ||
        contextEpoch.current.value !== contextVersion
      ) {
        // A round-trip to the same participant is a new editing epoch. Preserve
        // Main-confirmed saved funding, but retire only this exact provisional receipt.
        if (!committedSaved) await target.bindings.discardBinding?.(ensured);
        return;
      }
      if (!ensured.managedModelRoute) {
        if (!committedSaved) await target.bindings.discardBinding?.(ensured);
        throw new Error('GetTok did not return the selected participant model route.');
      }
      // An accepted Main-side binding can outlive a failed follow-up UI read.
      // Retain only this exact model choice until the next fresh binding read.
      let cleanup: Promise<void> | undefined;
      const discard = committedSaved
        ? undefined
        : () =>
            (cleanup ??= Promise.resolve().then(() => target.bindings.discardBinding?.(ensured)));
      pendingManaged.current = {
        context,
        epoch: contextVersion,
        receipt: ensured,
        route: ensured.managedModelRoute,
        discard,
      };
      let eligibilityLost = false;
      let fresh: readonly GatewayMemberBindingDto[] | void;
      try {
        fresh = await target.bindings.refresh();
      } finally {
        const current = inputRef.current;
        if (
          !mounted.current ||
          contextRef.current !== context ||
          contextEpoch.current.value !== contextVersion
        ) {
          // Closing or changing the participant epoch does not commit this picker choice.
          // The existing draft owner protects saved or superseding receipts.
          eligibilityLost = true;
          if (!committedSaved) {
            if (pendingManaged.current?.receipt === ensured) pendingManaged.current = null;
            await discard?.();
          }
        } else if (
          current.selectionDisabledReason ||
          current.isRuntimeSelectable?.() === false ||
          !current.onSelectionChange
        ) {
          eligibilityLost = true;
          if (!committedSaved) {
            if (pendingManaged.current?.receipt === ensured) pendingManaged.current = null;
            // The existing draft owner protects saved and replaced receipts.
            await discard?.();
          }
          await current.target?.bindings.refresh();
          if (mounted.current && contextRef.current === context) {
            setInspected(true);
            setError(
              current.selectionDisabledReason ??
                (committedSaved
                  ? 'GetTok funding changed. Restore OpenCode readiness and refresh to reconcile its model.'
                  : 'OpenCode is no longer available for this participant. GetTok selection was canceled.')
            );
          }
        }
      }
      if (
        eligibilityLost ||
        !mounted.current ||
        contextRef.current !== context ||
        contextEpoch.current.value !== contextVersion
      ) return;
      if (!fresh) throw new Error('GetTok funding read did not confirm the selected recipient.');
      if (!hasManagedReceipt(fresh, ensured)) {
        pendingManaged.current = null;
        throw new Error('Managed recipient changed during model setup.');
      }
      pendingManaged.current = null;
      inputRef.current.onSelectionChange?.('opencode', ensured.managedModelRoute);
      setInspected(true);
    });
  };
  return {
    ...connection,
    refresh: () =>
      run(async () => {
        // Funding authority must be reconciled as soon as its read completes,
        // rather than holding a stale receipt while subscription refresh runs.
        const subscription = connection.refresh().then(
          () => true,
          () => false
        );
        const fresh = await target?.bindings.refresh();
        const managedChoice = pendingManaged.current;
        if (
          managedChoice &&
          managedChoice.context === context &&
          managedChoice.epoch === contextEpoch.current.value &&
          mounted.current &&
          contextRef.current === context &&
          target &&
          fresh
        ) {
          if (!hasManagedReceipt(fresh, managedChoice.receipt)) {
            pendingManaged.current = null;
            throw new Error('Managed recipient changed during model recovery.');
          }
          if (
            !inputRef.current.selectionDisabledReason &&
            inputRef.current.isRuntimeSelectable?.() !== false &&
            inputRef.current.onSelectionChange
          ) {
            pendingManaged.current = null;
            inputRef.current.onSelectionChange('opencode', managedChoice.route);
            setInspected(true);
          }
        }
        const pending = pendingOrdinary.current;
        if (
          pending &&
          pending.context === context &&
          mounted.current &&
          contextRef.current === context &&
          target &&
          fresh
        ) {
          if (fresh.some((item) => item.memberName === pending.receipt.memberName)) {
            pendingOrdinary.current = null;
            throw new Error('The participant funding changed during recovery.');
          }
          if (!pending.detached) {
            target.bindings.markDetached?.(pending.receipt);
            pending.detached = true;
          }
          if (
            !inputRef.current.selectionDisabledReason &&
            (!pending.providerId ||
              inputRef.current.isProviderSelectable?.(pending.providerId) !== false)
          ) {
            pendingOrdinary.current = null;
            setInspected(false);
            pending.apply();
          } else {
            setError(inputRef.current.selectionDisabledReason);
          }
        }
        if (
          !(await subscription) &&
          mounted.current &&
          contextRef.current === context
        )
          setError('GetTok subscription status could not refresh. Retry to check subscription status.');
      }),
    signIn: () =>
      run(async () => {
        await connection.signIn();
      }),
    // Cancellation must remain available while the initial sign-in call is pending.
    cancel: connection.cancel,
    active: inspected ?? managed,
    managed,
    busy,
    error,
    navigate,
    choose,
    canChoose: Boolean(
      bindingsReady &&
      !input.selectionDisabledReason &&
      input.onSelectionChange &&
      target?.bindings.teamName &&
      target.memberName.trim()
    ),
    bindingsReady,
  };
}
export type GetTokModelPicker = ReturnType<typeof useGetTokModelPicker>;
