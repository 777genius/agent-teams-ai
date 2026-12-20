import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { createLogger } from '@shared/utils/logger';

import {
  listGatewayBindings,
  reconcileGatewayDraftBindings,
  unbindGatewayMember,
} from '../adapters/gatewayProviderApi';

import { createGatewayBindingDraft } from './GatewayBindingDraft';

import type { GatewayMemberBindingDto } from '../../contracts';

const NO_MEMBERS: ReadonlySet<string> = new Set();
// Creation has one editor per renderer. Its provisional receipts must survive
// in-tab navigation, while ordinary launch/add-member dialogs keep discard-on-close.
const retainedDraftSessions = new Map<string, ReturnType<typeof createGatewayBindingDraft>>();

/** Explicit replacement discards only receipts owned by that creation editor. */
export function discardRetainedGatewayBindingDraft(ownerKey: string): void {
  const session = retainedDraftSessions.get(ownerKey);
  if (!session) return;
  retainedDraftSessions.delete(ownerKey);
  session.discard();
}

export interface GatewayMemberBindingsState {
  teamName?: string;
  bindings?: readonly GatewayMemberBindingDto[];
  boundMemberNames: ReadonlySet<string>;
  pending: boolean;
  /** Active funding read, distinct from unresolved readiness errors. */
  refreshing?: boolean;
  error: string | null;
  refresh(binding?: GatewayMemberBindingDto): Promise<readonly GatewayMemberBindingDto[] | void>;
  onBindingPendingChange?: (pending: boolean) => void;
  runBinding?(operation: () => Promise<GatewayMemberBindingDto>): Promise<GatewayMemberBindingDto>;
  discardBinding?(binding: GatewayMemberBindingDto): Promise<void>;
  markDetached?(binding: GatewayMemberBindingDto): void;
  isDetachStaged?(binding: GatewayMemberBindingDto): boolean;
  isManagedModelRoute?(model: string): boolean;
  isMemberReady?(memberName: string): boolean;
  unmarkDetached?(binding: GatewayMemberBindingDto): void;
}

/** Dialog-local gateway facts and draft ownership; main revalidates credentials on launch. */
export function useGatewayMemberBindings(
  teamName?: string,
  draft?: {
    memberNames: readonly string[];
    mode: 'roster' | 'addition';
    retainedOwnerKey?: string;
  }
): GatewayMemberBindingsState & {
  run<T>(
    operation: () => T | Promise<T>,
    confirmedNames?: readonly string[],
    options?: { includeTeamLead?: boolean; acknowledgeSaved?: boolean }
  ): Promise<T>;
  markSaved(
    names: readonly string[],
    options?: { includeTeamLead?: boolean; teamName?: string; savedSelection?: string }
  ): Promise<void>;
  releaseRetained(): void;
  discardRetained(): void;
} {
  const name = teamName?.trim() ?? '';
  const nameRef = useRef(name);
  const retainedOwnerKey = draft?.retainedOwnerKey;
  const retainedOwnerKeyRef = useRef(retainedOwnerKey);
  retainedOwnerKeyRef.current = retainedOwnerKey;
  const draftModeRef = useRef(draft?.mode);
  const mounted = useRef(true);
  const [bindingRequests, setBindingRequests] = useState(0);
  const onBindingPendingChange = useCallback((pending: boolean) => {
    if (mounted.current) setBindingRequests((count) => Math.max(0, count + (pending ? 1 : -1)));
  }, []);
  const draftSession = useRef<ReturnType<typeof createGatewayBindingDraft> | null>(null);
  if (!draftSession.current) {
    const existing = retainedOwnerKey ? retainedDraftSessions.get(retainedOwnerKey) : undefined;
    draftSession.current =
      existing ??
      createGatewayBindingDraft(
        (request) => unbindGatewayMember({ ...request, discardDraft: true }),
        (error) => {
          createLogger('GatewayBindingDraft').warn(
            `Could not discard a draft gateway binding: ${String(error)}`
          );
        }
      );
    if (retainedOwnerKey && !existing)
      retainedDraftSessions.set(retainedOwnerKey, draftSession.current);
  }
  const session = draftSession.current;
  const [cleanupState, setCleanupState] = useState(session.getCleanupState);
  useEffect(
    () => session.observeCleanup(() => setCleanupState(session.getCleanupState(name))),
    [session, name]
  );
  const run = useCallback(
    async <T>(
      operation: () => T | Promise<T>,
      confirmedNames?: readonly string[],
      options?: { includeTeamLead?: boolean; acknowledgeSaved?: boolean }
    ): Promise<T> => {
      onBindingPendingChange(true);
      try {
        return await session.run(
          operation,
          // A multi-stage save can acknowledge each accepted write explicitly
          // while this run retains cleanup ownership until all stages settle.
          options?.acknowledgeSaved === false
            ? []
            : confirmedNames?.length &&
                draft?.mode === 'roster' &&
                options?.includeTeamLead !== false
              ? [...confirmedNames, 'team-lead']
              : confirmedNames,
          options?.acknowledgeSaved === false
            ? undefined
            : async (team, names) => {
                // Empty confirmation retains cleanup until the separate commit phases settle.
                if (names.length === 0) return;
                await reconcileGatewayDraftBindings(team, names);
                const bindings = await listGatewayBindings(team);
                session.reconcile(team, names, bindings);
              }
        );
      } finally {
        onBindingPendingChange(false);
      }
    },
    [session, onBindingPendingChange, draft?.mode]
  );
  const draftMode = draft?.mode;
  const memberNamesKey = JSON.stringify([
    ...new Set([
      ...(draft?.memberNames.map((member) => member.trim()).filter(Boolean) ?? []),
      ...(draftMode === 'roster' ? ['team-lead'] : []),
    ]),
  ]);
  useEffect(() => {
    // A retained creation form has not hydrated its name on the first render.
    // Do not retire the previous receipt before the saved draft is restored.
    if (retainedOwnerKey && !name) return;
    session.update(
      name && draftMode
        ? { teamName: name, memberNames: JSON.parse(memberNamesKey) as string[], mode: draftMode }
        : null
    );
  }, [session, name, memberNamesKey, draftMode, retainedOwnerKey]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (!retainedOwnerKey) session.discard();
    };
  }, [session, retainedOwnerKey]);
  const sequence = useRef(0);
  // A retained picker callback belongs to one committed lookup context, not a
  // later team (including a rename away and back) or an unmounted dialog.
  const lookupContext = useMemo(() => ({ name, session, draftMode }), [name, session, draftMode]);
  const activeLookup = useRef<typeof lookupContext | null>(null);
  useLayoutEffect(() => {
    nameRef.current = name;
    draftModeRef.current = draftMode;
    activeLookup.current = lookupContext;
    return () => {
      activeLookup.current = null;
      sequence.current += 1;
    };
  }, [lookupContext, name, draftMode]);
  const [state, setState] = useState<{
    lookupContext: typeof lookupContext;
    names: ReadonlySet<string>;
    bindings: GatewayMemberBindingDto[];
    error: string | null;
    cleanupRevision: number;
  } | null>(null);
  const [activeRefresh, setActiveRefresh] = useState<{
    lookupContext: typeof lookupContext;
    request: number;
  } | null>(null);
  const refreshing = activeRefresh?.lookupContext === lookupContext;
  const refresh = useCallback(async () => {
    if (activeLookup.current !== lookupContext) return;
    const request = ++sequence.current;
    if (!name) return [];
    setActiveRefresh({ lookupContext, request });
    const isCurrent = () => activeLookup.current === lookupContext && sequence.current === request;
    try {
      // Cleanup for another participant must not suppress the authoritative
      // binding read used by this picker. Member-specific readiness below still
      // blocks a participant whose own receipt is awaiting exact cleanup.
      if (draftMode) await session.retryCleanup(name).catch(() => undefined);
      if (!isCurrent()) return;
      const cleanupRevision = session.getCleanupState(name).revision;
      const bindings = await listGatewayBindings(name);
      if (isCurrent() && session.getCleanupState(name).revision === cleanupRevision) {
        if (draftMode) session.observe(name, bindings);
        setState({
          lookupContext,
          names: new Set(bindings.map((binding) => binding.memberName)),
          bindings,
          error: null,
          cleanupRevision,
        });
        return bindings;
      }
    } catch (error) {
      if (isCurrent()) {
        setState({
          lookupContext,
          names: NO_MEMBERS,
          bindings: [],
          error: error instanceof Error ? error.message : String(error),
          cleanupRevision: session.getCleanupState(name).revision,
        });
      }
      throw error;
    } finally {
      if (activeLookup.current === lookupContext) {
        setActiveRefresh((active) => (active?.request === request ? null : active));
      }
    }
  }, [name, session, draftMode, lookupContext]);
  useEffect(() => {
    if (!name) setState(null);
    void refresh().catch(() => undefined);
    return () => {
      sequence.current += 1;
    };
  }, [refresh, name, cleanupState.revision]);
  const markSaved = useCallback(
    async (
      names: readonly string[],
      options?: { includeTeamLead?: boolean; teamName?: string; savedSelection?: string }
    ): Promise<void> => {
      // A named save belongs to the team that submitted it, even if its
      // acknowledgement arrives after the editor switches teams. Only an
      // initially unnamed creation form may adopt its committed hydrated owner.
      const currentName = options?.teamName ?? (name || nameRef.current);
      if (!currentName) return;
      const currentMode = name ? draftMode : draftModeRef.current;
      const includeTeamLead = options?.includeTeamLead !== false;
      const savedNames =
        currentMode === 'roster' && includeTeamLead ? [...names, 'team-lead'] : [...names];
      // Save-only Host Create returns the canonical owner selection. The draft
      // session still owns the authored name; use the selected owner for IPC only.
      const savedSelection = options?.savedSelection ?? currentName;
      await reconcileGatewayDraftBindings(savedSelection, savedNames);
      const bindings = await listGatewayBindings(savedSelection);
      session.reconcile(
        currentName,
        savedNames,
        savedSelection === currentName
          ? bindings
          : bindings.map((binding) => ({ ...binding, teamName: currentName }))
      );
      session.markSaved(
        currentName,
        savedNames,
        currentMode === 'roster',
        currentMode === 'roster' && !includeTeamLead ? ['team-lead'] : []
      );
    },
    [session, name, draftMode]
  );
  const releaseRetained = useCallback(() => {
    const ownerKey = retainedOwnerKeyRef.current;
    if (ownerKey && retainedDraftSessions.get(ownerKey) === session)
      retainedDraftSessions.delete(ownerKey);
  }, [session]);
  const discardRetained = useCallback(() => {
    const ownerKey = retainedOwnerKeyRef.current;
    if (ownerKey && retainedDraftSessions.get(ownerKey) === session)
      retainedDraftSessions.delete(ownerKey);
    session.discard();
  }, [session]);
  const current = state?.lookupContext === lookupContext ? state : null;
  return useMemo(
    () => ({
      teamName: name,
      bindings: current?.bindings ?? [],
      boundMemberNames: current?.names ?? NO_MEMBERS,
      pending:
        Boolean(name) &&
        (!current ||
          Boolean(current.error) ||
          refreshing ||
          bindingRequests > 0 ||
          cleanupState.pending ||
          Boolean(cleanupState.error) ||
          current.cleanupRevision !== cleanupState.revision),
      refreshing,
      error: current?.error ?? cleanupState.error,
      run,
      runBinding: session.runBinding,
      discardBinding: session.discardBinding,
      markDetached: session.markDetached,
      isDetachStaged: session.isDetachStaged,
      isMemberReady: (memberName: string) => {
        const memberCleanup = session.getCleanupState(name, memberName);
        return Boolean(
          current &&
          !current.error &&
          current.bindings !== undefined &&
          bindingRequests === 0 &&
          !memberCleanup.pending &&
          !memberCleanup.error &&
          current.cleanupRevision >= memberCleanup.revision
        );
      },
      unmarkDetached: session.unmarkDetached,
      isManagedModelRoute: (model: string) => session.isManagedModelRoute(name, model),
      onBindingPendingChange,
      markSaved,
      releaseRetained,
      discardRetained,
      refresh,
    }),
    [
      current,
      name,
      refreshing,
      refresh,
      cleanupState,
      session,
      draftMode,
      retainedOwnerKey,
      markSaved,
      releaseRetained,
      discardRetained,
      bindingRequests,
      onBindingPendingChange,
      run,
    ]
  );
}
