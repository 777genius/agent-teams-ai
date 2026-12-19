import { useEffect, useLayoutEffect, useRef, useState } from 'react';

import { api } from '@renderer/api';

import { unbindGatewayMember } from '../adapters/gatewayProviderApi';

import { useGetTokConnection } from './useGetTokConnection';

import type { GatewayMemberBindingDto, GetTokModelOption, GetTokSnapshot } from '../../contracts';
import type { GatewayMemberBindingsState } from './useGatewayMemberBindings';
import type { TeamProviderId } from '@shared/types';

export interface GetTokPickerTarget {
  memberName: string;
  bindings: GatewayMemberBindingsState;
}

const authorityError =
  'Reconnect the Agent Teams AI account that funds this participant or choose a different funding source.';

function hasManagedAuthority(snapshot: GetTokSnapshot, receipt?: GatewayMemberBindingDto): boolean {
  return (
    snapshot.phase === 'connected' &&
    Boolean(snapshot.accountId) &&
    receipt?.managed?.kind === 'gettok' &&
    snapshot.accountId === receipt.managed.accountId
  );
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
      item.managed?.kind === 'gettok' &&
      item.managed.accountId === receipt.managed?.accountId &&
      item.managed.groupId === receipt.managed?.groupId &&
      item.managed.subscriptionId === receipt.managed?.subscriptionId &&
      item.managedDraftChange !== 'detach'
  );
}

/** Source selection and execution runtime are separate; ordinary same-runtime clicks clear funding. */
export function useGetTokModelPicker(input: {
  target?: GetTokPickerTarget;
  initiallyInspectGetTok?: boolean;
  onSelectionChange?(providerId: TeamProviderId, model: string): void;
  isRuntimeSelectable?(): boolean;
  isProviderSelectable?(provider: TeamProviderId): boolean;
  selectionDisabledReason?: string | null;
  selectedModel?: string;
}) {
  const connection = useGetTokConnection();
  const target = input.target;
  const binding = target?.bindings.bindings?.find(
    (item) => item.memberName === target.memberName.trim()
  );
  const managed = binding?.managed?.kind === 'gettok' && binding.managedDraftChange !== 'detach';
  const bindingsReady =
    !target ||
    (target.bindings.isMemberReady
      ? target.bindings.isMemberReady(target.memberName.trim())
      : !target.bindings.pending &&
        !target.bindings.error &&
        target.bindings.bindings !== undefined);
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
    destination?: TeamProviderId;
    detached: boolean;
  } | null>(null);
  const pendingManaged = useRef<{
    context: string;
    authorityVersion: number;
    receipt: GatewayMemberBindingDto;
    route: string;
    discard?: () => Promise<void>;
  } | null>(null);
  const context = `${target?.bindings.teamName ?? ''}\n${target?.memberName ?? ''}`;
  const contextEpoch = useRef({ context, value: 0 });
  const inputRef = useRef(input);
  const snapshotRef = useRef(connection.snapshot);
  const authorityEpoch = useRef({
    phase: connection.snapshot.phase,
    accountId: connection.snapshot.accountId,
    value: 0,
  });
  // Concurrent renders can suspend or be discarded. Only the committed editor
  // may change eligibility or invalidate an in-flight selection's epoch.
  useLayoutEffect(() => {
    if (contextEpoch.current.context !== context) {
      contextEpoch.current = { context, value: contextEpoch.current.value + 1 };
    }
    inputRef.current = input;
    snapshotRef.current = connection.snapshot;
    if (
      authorityEpoch.current.phase !== connection.snapshot.phase ||
      authorityEpoch.current.accountId !== connection.snapshot.accountId
    ) {
      authorityEpoch.current = {
        phase: connection.snapshot.phase,
        accountId: connection.snapshot.accountId,
        value: authorityEpoch.current.value + 1,
      };
    }
  }, [context, input, connection.snapshot]);
  const appliedReconciliation = useRef<string | null>(null);
  const ownedRoute = managed ? binding?.managedModelRoute : undefined;
  const managedGroupId = managed ? binding?.managed?.groupId : undefined;
  const managedSubscriptionId = managed ? binding?.managed?.subscriptionId : undefined;
  const managedModelId = managed ? binding?.managed?.modelId : undefined;
  const detachStaged =
    binding?.managedDraftChange === 'detach' ||
    Boolean(binding && target?.bindings.isDetachStaged?.(binding));
  useEffect(() => {
    // Restore the authored model from Main's accepted managed source on cold
    // reopen; never resurrect the replaced credential from Renderer.
    if (
      ownedRoute &&
      !detachStaged &&
      bindingsReady &&
      hasManagedAuthority(connection.snapshot, binding) &&
      input.selectedModel !== undefined &&
      !busy &&
      !operation.current &&
      input.onSelectionChange &&
      !input.selectionDisabledReason &&
      input.isRuntimeSelectable?.() !== false
    ) {
      const pending = pendingManaged.current;
      const matchesPending =
        pending?.context === context && binding && hasManagedReceipt([binding], pending.receipt);
      // A list may expose a superseding provisional receipt while this picker
      // is still reconciling its own accepted operation. Never apply a route
      // that does not match the exact receipt the user selected.
      if (
        pending?.context === context &&
        (!matchesPending || pending.authorityVersion !== authorityEpoch.current.value)
      )
        return;
      if (input.selectedModel === ownedRoute) {
        if (matchesPending) {
          pendingManaged.current = null;
        }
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
    detachStaged,
    binding,
    bindingsReady,
    connection.snapshot,
    busy,
    input.selectedModel,
    input.onSelectionChange,
    input.selectionDisabledReason,
    input.isRuntimeSelectable,
  ]);
  useEffect(() => {
    pendingOrdinary.current = null;
    setError(null);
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
  const isCurrent = (version: number) => mounted.current && contextEpoch.current.value === version;
  const ordinaryDisabledReason = (destination?: TeamProviderId) =>
    inputRef.current.selectionDisabledReason ??
    (destination && inputRef.current.isProviderSelectable?.(destination) === false
      ? 'The selected provider is no longer available. Restore it and refresh to apply the choice.'
      : null);
  const run = async (action: () => Promise<void>) => {
    const contextVersion = contextEpoch.current.value;
    if (operation.current) return;
    operation.current = true;
    setBusy(true);
    setError(null);
    target?.bindings.onBindingPendingChange?.(true);
    try {
      await action();
    } catch {
      if (isCurrent(contextVersion))
        setError(
          'Agent Teams AI subscription could not update this participant. Retry to recover the same operation.'
        );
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
    destination?: TeamProviderId
  ) => {
    const contextVersion = contextEpoch.current.value;
    if (operation.current) return;
    if (next === 'gettok') {
      setInspected(true);
      return;
    }
    const managedChoice = pendingManaged.current;
    const canReplaceRefusedSavedChoice =
      managedChoice?.context === context &&
      !managedChoice.discard &&
      binding &&
      hasManagedReceipt([binding], managedChoice.receipt) &&
      (managedChoice.authorityVersion !== authorityEpoch.current.value ||
        !hasManagedAuthority(snapshotRef.current, managedChoice.receipt));
    if (commitOrdinary && managedChoice?.context === context && !canReplaceRefusedSavedChoice) {
      setError(
        'Agent Teams AI subscription model setup needs recovery. Refresh participant funding first.'
      );
      return;
    }
    const disabled = commitOrdinary ? ordinaryDisabledReason(destination) : null;
    if (disabled) {
      setError(disabled);
      return;
    }
    if (commitOrdinary && !bindingsReady) {
      setError(
        'Agent Teams AI subscription funding must be checked before changing this participant. Refresh and retry.'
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
    pendingManaged.current = null;
    await run(async () => {
      if (managed && binding && target) {
        // Main stages the detach locally; the saved roster decides whether it commits.
        // Keep the exact receipt until an authoritative refresh proves the outcome.
        const pending = {
          context,
          receipt: binding,
          apply: selectOrdinary,
          destination,
          detached: false,
        };
        pendingOrdinary.current = pending;
        const retainDetach = () => {
          if (pending.detached) return;
          target.bindings.markDetached?.(binding);
          pending.detached = true;
        };
        try {
          await unbindGatewayMember({
            teamName: binding.teamName,
            memberName: binding.memberName,
            expectedBinding: { gatewayUsageRef: binding.gatewayUsageRef, boundAt: binding.boundAt },
          });
          // The follow-up refresh normally retries provisional draft cleanup.
          // This exact receipt is now an explicit detach, so disarm that rollback first.
          retainDetach();
        } catch (error) {
          // The stage may have committed even if its acknowledgement was lost.
          retainDetach();
          throw error;
        }
        // The staged receipt already retains rollback ownership if this read fails.
        const fresh = await target.bindings.refresh();
        if (!fresh) {
          throw new Error('Agent Teams AI subscription funding read did not confirm detachment.');
        }
        if (fresh.some((item) => item.memberName === binding.memberName)) {
          target.bindings.unmarkDetached?.(binding);
          pendingOrdinary.current = null;
          throw new Error(
            'Agent Teams AI subscription funding changed during detachment; refresh before retrying.'
          );
        }
        if (!isCurrent(contextVersion)) return;
        const disabled = ordinaryDisabledReason(destination);
        if (disabled) {
          setError(disabled);
          return;
        }
        pendingOrdinary.current = null;
      }
      if (!isCurrent(contextVersion)) return;
      setInspected(false);
      selectOrdinary();
    });
  };
  const choose = async (model: GetTokModelOption) => {
    const contextVersion = contextEpoch.current.value;
    const authorityVersion = authorityEpoch.current.value;
    if (operation.current) return;
    if (inputRef.current.selectionDisabledReason) {
      setError(inputRef.current.selectionDisabledReason);
      return;
    }
    if (!bindingsReady || input.isRuntimeSelectable?.() === false) {
      setError(
        'Agent Teams AI subscription selection is unavailable until this participant and OpenCode are ready.'
      );
      return;
    }
    if (!input.onSelectionChange) return;
    if (snapshotRef.current.phase !== 'connected' || !snapshotRef.current.accountId) {
      setError(authorityError);
      return;
    }
    if (pendingManaged.current?.context === context) {
      setError(
        'Agent Teams AI subscription model setup needs recovery. Refresh participant funding first.'
      );
      return;
    }
    const detachedChoice = pendingOrdinary.current;
    if (
      detachedChoice?.context === context &&
      !detachedChoice.detached &&
      bindingsReady &&
      target?.bindings.bindings !== undefined &&
      !target.bindings.bindings.some(
        (item) =>
          item.teamName === detachedChoice.receipt.teamName &&
          item.memberName === detachedChoice.receipt.memberName &&
          item.gatewayUsageRef === detachedChoice.receipt.gatewayUsageRef &&
          item.boundAt === detachedChoice.receipt.boundAt
      )
    ) {
      // A later shared read has authoritatively confirmed this exact receipt is
      // gone. Acknowledge the committed detach, but retain the ordinary UI
      // choice until Main accepts a replacement managed receipt.
      target.bindings.markDetached?.(detachedChoice.receipt);
      detachedChoice.detached = true;
    }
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
      // Main retains the previous saved source while this exact draft receipt
      // awaits roster persistence. Cleanup reconciles against that saved model.
      const ensured = target.bindings.runBinding
        ? await target.bindings.runBinding(ensure)
        : await ensure();
      const committedSaved = ensured.managedSaved === true && !ensured.managedDraftChange;
      if (!ensured.managedModelRoute) {
        if (!committedSaved) await target.bindings.discardBinding?.(ensured);
        throw new Error(
          'Agent Teams AI subscription did not return the selected participant model route.'
        );
      }
      // Main accepted the replacement; recovery now belongs to its exact
      // managed receipt, not the previously pending ordinary UI choice.
      if (pendingOrdinary.current === detachedChoice) pendingOrdinary.current = null;
      // An accepted Main-side binding can outlive a failed follow-up UI read.
      // Retain only this exact model choice until the next fresh binding read.
      let cleanup: Promise<void> | undefined;
      const discard = committedSaved
        ? undefined
        : () =>
            (cleanup ??= Promise.resolve().then(() => target.bindings.discardBinding?.(ensured)));
      pendingManaged.current = {
        context,
        authorityVersion,
        receipt: ensured,
        route: ensured.managedModelRoute,
        discard,
      };
      let eligibilityLost = false;
      let fresh: readonly GatewayMemberBindingDto[] | void;
      try {
        fresh = await target.bindings.refresh();
      } catch {
        // Check current eligibility before reporting a failed funding read.
        fresh = undefined;
      } finally {
        const current = inputRef.current;
        const authorityLost =
          authorityEpoch.current.value !== authorityVersion ||
          !hasManagedAuthority(snapshotRef.current, ensured);
        if (!isCurrent(contextVersion)) {
          // Closing or changing the editing epoch does not commit its pending model choice.
          // The existing draft owner protects saved or superseding receipts.
          eligibilityLost = true;
          pendingManaged.current = null;
          if (!committedSaved) await discard?.();
        } else if (
          authorityLost ||
          current.selectionDisabledReason ||
          current.isRuntimeSelectable?.() === false ||
          !current.onSelectionChange
        ) {
          eligibilityLost = true;
          if (!committedSaved) {
            pendingManaged.current = null;
            // The existing draft owner protects saved and replaced receipts.
            await discard?.();
          }
          await current.target?.bindings.refresh();
          if (isCurrent(contextVersion)) {
            setInspected(true);
            setError(
              (authorityLost ? authorityError : null) ??
                current.selectionDisabledReason ??
                (committedSaved
                  ? 'Agent Teams AI subscription funding changed. Restore OpenCode readiness and refresh to reconcile its model.'
                  : 'OpenCode is no longer available for this participant. Agent Teams AI subscription selection was canceled.')
            );
          }
        }
      }
      if (eligibilityLost || !isCurrent(contextVersion)) return;
      if (!fresh)
        throw new Error(
          'Agent Teams AI subscription funding read did not confirm the selected recipient.'
        );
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
        const contextVersion = contextEpoch.current.value;
        const authorityVersion = authorityEpoch.current.value;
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
          isCurrent(contextVersion) &&
          target &&
          fresh
        ) {
          if (!hasManagedReceipt(fresh, managedChoice.receipt)) {
            pendingManaged.current = null;
            throw new Error('Managed recipient changed during model recovery.');
          }
          if (
            authorityEpoch.current.value !== authorityVersion ||
            !hasManagedAuthority(snapshotRef.current, managedChoice.receipt)
          ) {
            if (managedChoice.discard) {
              pendingManaged.current = null;
              await managedChoice.discard();
              await target.bindings.refresh();
            }
            if (isCurrent(contextVersion)) {
              setInspected(true);
              setError(authorityError);
            }
          } else if (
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
        if (pending && pending.context === context && isCurrent(contextVersion) && target) {
          if (!fresh) {
            setInspected(true);
            throw new Error('Agent Teams AI subscription funding read did not confirm detachment.');
          }
          if (fresh.some((item) => item.memberName === pending.receipt.memberName)) {
            target.bindings.unmarkDetached?.(pending.receipt);
            pendingOrdinary.current = null;
            throw new Error('The participant funding changed during recovery.');
          }
          if (!pending.detached) {
            target.bindings.markDetached?.(pending.receipt);
            pending.detached = true;
          }
          const disabled = ordinaryDisabledReason(pending.destination);
          if (!disabled) {
            pendingOrdinary.current = null;
            setInspected(false);
            pending.apply();
          } else {
            setError(disabled);
          }
        }
        if (!(await subscription) && isCurrent(contextVersion))
          setError(
            'Agent Teams AI subscription status could not refresh. Retry to check subscription status.'
          );
      }),
    signIn: () =>
      run(async () => {
        await connection.signIn();
      }),
    // Cancellation must remain available while the initial sign-in call is pending.
    cancel: connection.cancel,
    active: inspected ?? managed,
    participantKey: context,
    managed,
    managedGroupId,
    managedSubscriptionId,
    managedModelId,
    managedGatewayUsageRef: managed ? binding?.gatewayUsageRef : undefined,
    managedBoundAt: managed ? binding?.boundAt : undefined,
    busy,
    error:
      ownedRoute && bindingsReady && !hasManagedAuthority(connection.snapshot, binding)
        ? authorityError
        : error,
    navigate,
    choose,
    canChoose: Boolean(
      bindingsReady &&
      connection.snapshot.phase === 'connected' &&
      connection.snapshot.accountId &&
      !input.selectionDisabledReason &&
      input.onSelectionChange &&
      target?.bindings.teamName &&
      target.memberName.trim()
    ),
    bindingsReady,
  };
}
export type GetTokModelPicker = ReturnType<typeof useGetTokModelPicker>;
