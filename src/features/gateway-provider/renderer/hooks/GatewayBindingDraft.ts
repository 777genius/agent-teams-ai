import type { GatewayMemberBindingDto, GatewayUnbindMemberRequest } from '../../contracts';

type Binding = GatewayMemberBindingDto;
interface Context {
  teamName: string;
  memberNames: readonly string[];
  mode: 'roster' | 'addition';
}
const key = (binding: Pick<Binding, 'teamName' | 'memberName'>): string =>
  JSON.stringify([binding.teamName, binding.memberName]);
const receiptId = (binding: Binding): string =>
  JSON.stringify([key(binding), binding.gatewayUsageRef, binding.boundAt]);

interface CleanupState {
  pending: boolean;
  revision: number;
  error: string | null;
}

/** Own provisional sources, while repeated selection preserves the same saved source. */
export function createGatewayBindingDraft(
  unbind: (request: GatewayUnbindMemberRequest) => Promise<void>,
  reportError: (error: unknown) => void
) {
  const initial = new Map<string, Map<string, Binding | undefined>>();
  const latest = new Map<string, readonly Binding[]>();
  const owned = new Map<string, Binding>();
  // A removed saved member can also have a newer provisional receipt. Retire
  // each exact receipt without replacing its other cleanup owner.
  const rosterRetirements = new Map<string, Binding>();
  const generations = new WeakMap<Binding, number>();
  let generation = 0;
  const removing = new Map<string, Promise<void>>();
  const cleanupRequested = new Set<Binding>();
  const detachedPrevious = new Map<string, Binding | undefined>();
  let cleanupRevision = 0;
  const memberCleanupRevisions = new Map<string, number>();
  const cleanupErrors = new Map<string, string>();
  let cleanupObserver: ((state: CleanupState) => void) | undefined;
  let context: Context | null = null;
  let contextInitialized = false;
  let pendingOperations = 0;
  let pendingSaves = 0;
  let savesIdle: Promise<void> = Promise.resolve();
  let settleSaves: (() => void) | undefined;
  const retained = (binding: Binding): Binding | undefined => {
    const current = owned.get(key(binding));
    return current && receiptId(current) === receiptId(binding)
      ? current
      : rosterRetirements.get(receiptId(binding));
  };
  const retains = (binding: Binding): boolean => retained(binding) !== undefined;
  const release = (binding: Binding): void => {
    const id = receiptId(binding);
    const current = owned.get(key(binding));
    if (current && receiptId(current) === id) {
      owned.delete(key(binding));
      detachedPrevious.delete(key(binding));
    }
    rosterRetirements.delete(id);
    for (const candidate of cleanupRequested)
      if (receiptId(candidate) === id) cleanupRequested.delete(candidate);
    cleanupErrors.delete(id);
  };
  const hasRetainedCleanup = (teamName?: string): boolean =>
    [...cleanupRequested].some(
      (binding) => retains(binding) && (teamName === undefined || binding.teamName === teamName)
    );
  const getCleanupState = (teamName?: string, memberName?: string): CleanupState => {
    const matches = (binding: Binding) =>
      (teamName === undefined || binding.teamName === teamName) &&
      (memberName === undefined || binding.memberName === memberName);
    const failed = [...cleanupRequested].find(
      (binding) => retains(binding) && matches(binding) && cleanupErrors.has(receiptId(binding))
    );
    return {
      pending:
        teamName === undefined && memberName === undefined
          ? removing.size > 0
          : [...cleanupRequested].some(
              (binding) => matches(binding) && removing.has(receiptId(binding))
            ),
      revision:
        teamName !== undefined && memberName !== undefined
          ? (memberCleanupRevisions.get(key({ teamName, memberName })) ?? 0)
          : cleanupRevision,
      error: failed ? (cleanupErrors.get(receiptId(failed)) ?? null) : null,
    };
  };
  const publishCleanup = (): void => cleanupObserver?.(getCleanupState());

  const remove = (binding: Binding): Promise<void> => {
    const id = key(binding);
    const receiptKey = receiptId(binding);
    const active = removing.get(receiptKey);
    if (active) return active;
    cleanupRequested.add(binding);
    let dispatched = false;
    const operation = Promise.resolve()
      .then(async () => {
        // A save already in flight may adopt this exact receipt. Wait for its
        // commit decision before issuing an irreversible remote unbind.
        if (pendingSaves) await savesIdle;
        const current = retained(binding);
        if (!current) return;
        dispatched = true;
        return unbind({
          teamName: current.teamName,
          memberName: current.memberName,
          expectedBinding: {
            gatewayUsageRef: current.gatewayUsageRef,
            boundAt: current.boundAt,
          },
          discardDraft: true,
          // A staged detach is a rollback of the saved receipt, not permanent
          // roster retirement. Only a committed removed member sends retireSaved.
          ...(current.managedSaved === true &&
          !current.managedDraftChange &&
          !detachedPrevious.has(id)
            ? { retireSaved: true }
            : {}),
        });
      })
      .then(() => {
        release(binding);
        if (dispatched) memberCleanupRevisions.set(id, ++cleanupRevision);
      })
      .catch((error: unknown) => {
        const current = retained(binding);
        if (!current) {
          cleanupRequested.delete(binding);
          cleanupErrors.delete(receiptKey);
        } else {
          if (current !== binding) {
            cleanupRequested.delete(binding);
            cleanupRequested.add(current);
          }
          cleanupErrors.set(receiptKey, error instanceof Error ? error.message : String(error));
        }
        reportError(error);
      })
      .finally(() => {
        removing.delete(receiptKey);
        publishCleanup();
      });
    removing.set(receiptKey, operation);
    publishCleanup();
    return operation;
  };
  const flush = async (retryFailed = false): Promise<void> => {
    // An initial observation can precede the first editor context.
    if (!contextInitialized || pendingOperations) return;
    await Promise.all(
      [...owned.values(), ...rosterRetirements.values()]
        .filter(
          (binding) =>
            (retryFailed || !cleanupErrors.has(receiptId(binding))) &&
            (rosterRetirements.has(receiptId(binding)) ||
              cleanupRequested.has(binding) ||
              generations.get(binding) !== generation ||
              !context ||
              binding.teamName !== context.teamName ||
              !context.memberNames.includes(binding.memberName))
        )
        .map(remove)
    );
    if (!context && !pendingOperations && !owned.size && !rosterRetirements.size) {
      initial.clear();
      latest.clear();
    }
  };
  const mark = (
    teamName: string,
    names: readonly string[],
    replaceRoster = false,
    preserveNames: readonly string[] = []
  ): void => {
    const baseline = initial.get(teamName);
    const preserved = new Set(preserveNames);
    if (replaceRoster) {
      for (const binding of latest.get(teamName) ?? []) {
        if (
          baseline?.has(binding.memberName) &&
          !names.includes(binding.memberName) &&
          !preserved.has(binding.memberName)
        ) {
          const current = owned.get(key(binding));
          const receipt = receiptId(binding);
          if ((!current || receiptId(current) !== receipt) && !rosterRetirements.has(receipt))
            rosterRetirements.set(receipt, binding);
        }
      }
    }
    const saved = new Map(replaceRoster ? undefined : baseline);
    if (replaceRoster) {
      for (const memberName of preserved) {
        if (baseline?.has(memberName)) saved.set(memberName, baseline.get(memberName));
      }
    }
    for (const memberName of names)
      saved.set(
        memberName,
        owned.get(key({ teamName, memberName })) ??
          latest.get(teamName)?.find((binding) => binding.memberName === memberName) ??
          baseline?.get(memberName)
      );
    initial.set(teamName, saved);
    for (const binding of [...owned.values(), ...rosterRetirements.values()]) {
      if (binding.teamName === teamName && names.includes(binding.memberName)) release(binding);
    }
    publishCleanup();
  };
  const reconcileSavedRenewal = (binding: Binding): Binding => {
    // A provisional choice cannot replace the rollback baseline, even when newer.
    if (binding.managedDraftChange || (binding.managed && !binding.managedSaved)) return binding;
    const baseline = initial.get(binding.teamName);
    const saved = baseline?.get(binding.memberName);
    if (!saved) return binding;
    const savedAt = Date.parse(saved.boundAt);
    const observedAt = Date.parse(binding.boundAt);
    // A new source is a real rebind only when its exact receipt is newer.
    // Older or malformed observations must not replace Main-confirmed custody.
    if (!Number.isFinite(savedAt) || !Number.isFinite(observedAt) || observedAt < savedAt)
      return saved;
    if (binding.gatewayUsageRef !== saved.gatewayUsageRef && observedAt === savedAt) return saved;
    baseline?.set(binding.memberName, binding);
    return binding;
  };
  const register = (binding: Binding, receiptGeneration = generation): void => {
    // Main owns saved-member authority. Do not queue its committed replacement
    // for cleanup on editor close or after a failed UI acknowledgement.
    if (binding.managedDraftChange) {
      const previous = owned.get(key(binding));
      if (previous && receiptId(previous) !== receiptId(binding)) {
        cleanupRequested.delete(previous);
        cleanupErrors.delete(receiptId(previous));
      } else if (previous && cleanupRequested.delete(previous)) {
        // A list read may return a fresh DTO object for the same durable receipt.
        // Transfer cleanup ownership by receipt identity, not object identity.
        cleanupRequested.add(binding);
      }
      owned.set(key(binding), binding);
      generations.set(binding, receiptGeneration);
      return;
    }
    if (binding.managed?.kind === 'gettok' && binding.managedSaved === true) {
      const baseline = initial.get(binding.teamName) ?? new Map<string, Binding | undefined>();
      const observed = latest.get(binding.teamName) ?? [];
      const current = observed.find((item) => item.memberName === binding.memberName);
      // A delayed confirmation cannot supersede a newer authoritative receipt.
      let confirmed = binding;
      for (const candidate of [baseline.get(binding.memberName), current]) {
        if (candidate && Date.parse(candidate.boundAt) > Date.parse(confirmed.boundAt))
          confirmed = candidate;
      }
      baseline.set(binding.memberName, confirmed);
      initial.set(binding.teamName, baseline);
      latest.set(binding.teamName, [
        ...observed.filter((item) => item.memberName !== binding.memberName),
        confirmed,
      ]);
      if (receiptId(confirmed) !== receiptId(binding)) return;
      const provisional = owned.get(key(binding));
      if (
        provisional &&
        (receiptId(provisional) === receiptId(binding) ||
          Date.parse(provisional.boundAt) < Date.parse(binding.boundAt))
      )
        release(provisional);
      return;
    }
    const id = key(binding);
    const stagedDetach = owned.get(id);
    if (
      stagedDetach &&
      detachedPrevious.has(id) &&
      stagedDetach.gatewayUsageRef === binding.gatewayUsageRef &&
      stagedDetach.boundAt !== binding.boundAt
    ) {
      owned.set(id, binding);
      generations.set(binding, receiptGeneration);
      return;
    }
    const baseline = initial.get(binding.teamName);
    const saved = baseline?.get(binding.memberName);
    if (saved?.gatewayUsageRef === binding.gatewayUsageRef) {
      const renewed = reconcileSavedRenewal(binding);
      const observed = latest.get(binding.teamName) ?? [];
      const current = observed.find((item) => item.memberName === binding.memberName);
      // Do not let a stale list restore the previous receipt on the next save.
      // A different observed source is not evidence of a same-source renewal.
      if (!current || current.gatewayUsageRef === renewed.gatewayUsageRef) {
        latest.set(binding.teamName, [
          ...observed.filter((item) => item.memberName !== binding.memberName),
          renewed,
        ]);
      }
    } else if (baseline) {
      owned.set(key(binding), binding);
      generations.set(binding, receiptGeneration);
      void flush();
    }
  };
  return {
    observe(teamName: string, bindings: readonly Binding[]): void {
      if (!initial.has(teamName)) {
        const committed = bindings.filter(
          (binding) =>
            !binding.managedDraftChange && (!binding.managed || binding.managedSaved === true)
        );
        initial.set(teamName, new Map(committed.map((binding) => [binding.memberName, binding])));
      }
      const observed = bindings.map(reconcileSavedRenewal);
      latest.set(teamName, observed);
      // A managed write can commit before its final renderer receipt is returned.
      // Recover provisional ownership from the authoritative list so cancel/close
      // can still retire that exact source instead of resurrecting the model.
      for (const binding of observed) {
        if (
          binding.managedDraftChange ||
          (binding.managed?.kind === 'gettok' && !binding.managedSaved)
        )
          register(binding);
      }
      void flush();
    },
    getCleanupState,
    // A retained creation editor reconnects this one observer on remount.
    observeCleanup(observer: (state: CleanupState) => void): () => void {
      cleanupObserver = observer;
      observer(getCleanupState());
      return () => {
        if (cleanupObserver === observer) cleanupObserver = undefined;
      };
    },
    async retryCleanup(teamName?: string): Promise<void> {
      await Promise.all(
        [...cleanupRequested]
          .filter(
            (binding) =>
              retains(binding) && (teamName === undefined || binding.teamName === teamName)
          )
          .map(remove)
      );
      if (hasRetainedCleanup(teamName))
        throw new Error('The provisional gateway binding still requires cleanup.');
    },
    isDetachStaged(binding: Binding): boolean {
      const current = owned.get(key(binding));
      return (
        binding.managedDraftChange === 'detach' ||
        Boolean(
          current && receiptId(current) === receiptId(binding) && detachedPrevious.has(key(binding))
        )
      );
    },
    isManagedModelRoute(teamName: string, model: string): boolean {
      const normalized = model.trim();
      return [
        ...(latest.get(teamName) ?? []),
        ...owned.values(),
        ...(initial.get(teamName)?.values() ?? []),
      ].some(
        (binding) =>
          binding?.teamName === teamName &&
          binding.managed?.kind === 'gettok' &&
          binding.managedModelRoute === normalized
      );
    },
    markDetached(binding: Binding): void {
      // Main hides this staged detach only from the current editor. Keep an exact
      // receipt so cancel/close reconciles against the still-persisted model.
      const id = key(binding);
      const observed = latest
        .get(binding.teamName)
        ?.find((item) => item.memberName === binding.memberName);
      // A delayed detach ACK belongs to its exact receipt, never a renewal or
      // replacement that Main has already confirmed for this participant.
      if (
        [owned.get(id), initial.get(binding.teamName)?.get(binding.memberName), observed].some(
          (candidate) =>
            candidate &&
            receiptId(candidate) !== receiptId(binding) &&
            Date.parse(candidate.boundAt) >= Date.parse(binding.boundAt)
        )
      )
        return;
      if (!detachedPrevious.has(id)) detachedPrevious.set(id, owned.get(id));
      owned.set(id, binding);
      generations.set(binding, generation);
      publishCleanup();
    },
    unmarkDetached(binding: Binding): void {
      const id = key(binding);
      const current = owned.get(id);
      if (
        !current ||
        current.gatewayUsageRef !== binding.gatewayUsageRef ||
        current.boundAt !== binding.boundAt
      )
        return;
      const previous = detachedPrevious.get(id);
      if (previous) owned.set(id, previous);
      else owned.delete(id);
      detachedPrevious.delete(id);
      publishCleanup();
    },
    reconcile(teamName: string, names: readonly string[], bindings: readonly Binding[]): void {
      latest.set(teamName, bindings);
      const baseline = initial.get(teamName) ?? new Map<string, Binding | undefined>();
      for (const memberName of names) {
        const current = bindings.find((binding) => binding.memberName === memberName);
        if (current) baseline.set(memberName, current);
        else baseline.delete(memberName);
        const id = JSON.stringify([teamName, memberName]);
        const ownedBinding = owned.get(id);
        if (
          ownedBinding &&
          (!current ||
            current.gatewayUsageRef !== ownedBinding.gatewayUsageRef ||
            current.boundAt !== ownedBinding.boundAt ||
            !current.managedDraftChange)
        ) {
          owned.delete(id);
          detachedPrevious.delete(id);
          cleanupRequested.delete(ownedBinding);
          cleanupErrors.delete(receiptId(ownedBinding));
        }
      }
      initial.set(teamName, baseline);
      publishCleanup();
    },
    register,
    async discardBinding(binding: Binding): Promise<void> {
      const receipt = owned.get(key(binding));
      if (
        !receipt ||
        receipt.gatewayUsageRef !== binding.gatewayUsageRef ||
        receipt.boundAt !== binding.boundAt
      )
        return;
      await remove(receipt);
      if (retains(receipt))
        throw new Error('The provisional gateway binding still requires cleanup.');
    },
    update(next: Context | null): void {
      contextInitialized = true;
      if (context && !next) generation++;
      context = next;
      void flush();
    },
    discard(): void {
      contextInitialized = true;
      generation++;
      context = null;
      void flush(true);
    },
    markSaved: mark,
    async runBinding(operation: () => Promise<Binding>): Promise<Binding> {
      const receiptGeneration = generation;
      pendingOperations++;
      try {
        const binding = await operation();
        register(binding, receiptGeneration);
        return binding;
      } finally {
        pendingOperations--;
        await flush();
      }
    },
    async run<T>(
      operation: () => T | Promise<T>,
      confirmedNames?: readonly string[],
      onCommit?: (teamName: string, names: readonly string[]) => Promise<void>
    ): Promise<T> {
      const submission = context && { ...context, memberNames: [...context.memberNames] };
      if (
        submission &&
        [...cleanupRequested].some(
          (binding) =>
            retains(binding) &&
            binding.teamName === submission.teamName &&
            submission.memberNames.includes(binding.memberName)
        )
      )
        throw new Error('Refresh gateway funding after cleanup before saving this participant.');
      pendingOperations++;
      if (pendingSaves++ === 0)
        savesIdle = new Promise<void>((resolve) => {
          settleSaves = resolve;
        });
      try {
        const result = await operation();
        if (submission) {
          const saved = confirmedNames ?? submission.memberNames;
          await onCommit?.(submission.teamName, saved);
          mark(
            submission.teamName,
            saved,
            submission.mode === 'roster' && confirmedNames === undefined
          );
        }
        return result;
      } finally {
        pendingSaves--;
        if (pendingSaves === 0) {
          settleSaves?.();
          settleSaves = undefined;
        }
        pendingOperations--;
        await flush();
      }
    },
  };
}
