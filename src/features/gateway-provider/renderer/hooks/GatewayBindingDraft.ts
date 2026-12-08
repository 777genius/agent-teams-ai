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
  // A confirmed roster removal may have both an owned provisional receipt and
  // a distinct, observed saved receipt. Each needs its own exact retirement.
  const rosterRetirements = new Map<string, Binding>();
  const stagedDetaches = new Map<string, Binding>();
  const committedDetachIds = new Set<string>();
  const generations = new WeakMap<Binding, number>();
  let generation = 0;
  const removing = new Map<string, Promise<void>>();
  const cleanupRequested = new Set<Binding>();
  let cleanupRevision = 0;
  const memberCleanupRevisions = new Map<string, number>();
  const cleanupErrors = new Map<string, string>();
  let cleanupObserver: ((state: CleanupState) => void) | undefined;
  let context: Context | null = null;
  let pendingOperations = 0;
  let pendingSaves = 0;
  let savesIdle: Promise<void> = Promise.resolve();
  let settleSaves: (() => void) | undefined;
  const retains = (binding: Binding): boolean =>
    owned.get(key(binding)) === binding ||
    rosterRetirements.get(receiptId(binding)) === binding ||
    stagedDetaches.get(receiptId(binding)) === binding || committedDetachIds.has(receiptId(binding));
  const release = (binding: Binding): void => {
    if (owned.get(key(binding)) === binding) owned.delete(key(binding));
    if (rosterRetirements.get(receiptId(binding)) === binding)
      rosterRetirements.delete(receiptId(binding));
    if (stagedDetaches.get(receiptId(binding)) === binding)
      stagedDetaches.delete(receiptId(binding));
    committedDetachIds.delete(receiptId(binding));
    cleanupRequested.delete(binding);
    cleanupErrors.delete(receiptId(binding));
  };
  const hasRetainedCleanup = (teamName?: string): boolean =>
    [...cleanupRequested].some(
      (binding) =>
        retains(binding) && (teamName === undefined || binding.teamName === teamName)
    );
  const getCleanupState = (teamName?: string, memberName?: string): CleanupState => {
    const matches = (binding: Binding) =>
      (teamName === undefined || binding.teamName === teamName) &&
      (memberName === undefined || binding.memberName === memberName);
    const pending = [...cleanupRequested].filter(
      (binding) =>
        matches(binding) &&
        removing.has(JSON.stringify([key(binding), binding.gatewayUsageRef, binding.boundAt]))
    );
    const failed = [...cleanupRequested].find(
      (binding) => retains(binding) && matches(binding) && cleanupErrors.has(receiptId(binding))
    );
    return {
      pending: teamName === undefined && memberName === undefined ? removing.size > 0 : pending.length > 0,
      revision:
        teamName !== undefined && memberName !== undefined
          ? (memberCleanupRevisions.get(key({ teamName, memberName })) ?? 0)
          : cleanupRevision,
      error: failed ? cleanupErrors.get(receiptId(failed)) ?? null : null,
    };
  };
  const publishCleanup = (): void => cleanupObserver?.(getCleanupState());

  const remove = (binding: Binding): Promise<void> => {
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
        if (!retains(binding)) return;
        dispatched = true;
        return unbind({
          teamName: binding.teamName,
          memberName: binding.memberName,
          expectedBinding: { gatewayUsageRef: binding.gatewayUsageRef, boundAt: binding.boundAt },
        });
      })
      .then(() => {
        release(binding);
        if (dispatched) memberCleanupRevisions.set(key(binding), ++cleanupRevision);
      })
      .catch((error: unknown) => {
        if (!retains(binding)) {
          cleanupRequested.delete(binding);
          cleanupErrors.delete(receiptKey);
        } else {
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
  const flush = async (): Promise<void> => {
    if (pendingOperations) return;
    await Promise.all(
      [...owned.values(), ...rosterRetirements.values()]
        .filter(
          (binding) =>
            rosterRetirements.get(receiptId(binding)) === binding ||
            cleanupRequested.has(binding) ||
            generations.get(binding) !== generation ||
            !context ||
            binding.teamName !== context.teamName ||
            !context.memberNames.includes(binding.memberName)
        )
        .map(remove)
    );
    if (!context && !pendingOperations && !owned.size && !rosterRetirements.size) {
      initial.clear();
      latest.clear();
    }
  };
  const mark = (teamName: string, names: readonly string[], replaceRoster = false): void => {
    const baseline = initial.get(teamName);
    if (replaceRoster) {
      for (const binding of latest.get(teamName) ?? []) {
        if (baseline?.has(binding.memberName) && !names.includes(binding.memberName)) {
          const existing = owned.get(key(binding));
          // Keep the provisional owner and any already queued exact cleanup.
          // A list may lag a just-issued binding; retiring both is safe because
          // Main compares the exact receipt before deleting either one.
          const receipt = receiptId(binding);
          if ((!existing || receiptId(existing) !== receipt) && !rosterRetirements.has(receipt))
            rosterRetirements.set(receipt, binding);
        }
      }
    }
    const committedDetaches = [...stagedDetaches.values()].filter(
      (binding) =>
        binding.teamName === teamName &&
        (replaceRoster || names.includes(binding.memberName))
    );
    const stagedMembers = new Set(committedDetaches.map((binding) => binding.memberName));
    const saved = new Map(replaceRoster ? undefined : baseline);
    for (const memberName of names)
      saved.set(
        memberName,
        stagedMembers.has(memberName)
          ? undefined
          : owned.get(key({ teamName, memberName })) ??
              latest.get(teamName)?.find((binding) => binding.memberName === memberName) ??
              baseline?.get(memberName)
      );
    initial.set(teamName, saved);
    for (const binding of [...owned.values(), ...rosterRetirements.values()]) {
      if (
        binding.teamName === teamName &&
        names.includes(binding.memberName) &&
        !stagedDetaches.has(receiptId(binding))
      )
        release(binding);
    }
    // The roster mutation has now committed. Only now may its exact old
    // funding receipt be detached; retain cleanup ownership even if the editor
    // closes before an unbind acknowledgement is confirmed.
    for (const binding of committedDetaches) {
      const id = receiptId(binding);
      committedDetachIds.add(id);
      void remove(binding);
    }
    publishCleanup();
  };
  const reconcileSavedRenewal = (binding: Binding): Binding => {
    const baseline = initial.get(binding.teamName);
    const saved = baseline?.get(binding.memberName);
    if (!saved) return binding;
    const savedAt = Date.parse(saved.boundAt);
    const observedAt = Date.parse(binding.boundAt);
    // A new source is a real rebind only when its exact receipt is newer.
    // Older or malformed observations must not replace Main-confirmed custody.
    if (!Number.isFinite(savedAt) || !Number.isFinite(observedAt) || observedAt < savedAt)
      return saved;
    if (binding.gatewayUsageRef !== saved.gatewayUsageRef && observedAt === savedAt)
      return saved;
    baseline?.set(binding.memberName, binding);
    return binding;
  };
  const register = (binding: Binding, receiptGeneration = generation): void => {
    // Main owns saved-member authority. Do not queue its committed replacement
    // for cleanup on editor close or after a failed UI acknowledgement.
    if (binding.managed?.kind === 'gettok' && binding.managedSaved === true) {
      const baseline = initial.get(binding.teamName) ?? new Map<string, Binding | undefined>();
      const observed = latest.get(binding.teamName) ?? [];
      const current = observed.find((item) => item.memberName === binding.memberName);
      // A delayed Main response does not supersede a newer authoritative list.
      // Retain the newest known exact receipt in both owner snapshots.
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
      if (!initial.has(teamName))
        initial.set(teamName, new Map(bindings.map((binding) => [binding.memberName, binding])));
      latest.set(teamName, bindings.map(reconcileSavedRenewal));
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
    markDetached(binding: Binding): void {
      const sameReceipt = (candidate: Binding): boolean =>
        key(candidate) === key(binding) &&
        candidate.gatewayUsageRef === binding.gatewayUsageRef &&
        candidate.boundAt === binding.boundAt;
      const baseline = initial.get(binding.teamName);
      const saved = baseline?.get(binding.memberName);
      if (saved && sameReceipt(saved)) baseline?.delete(binding.memberName);
      const receipt = owned.get(key(binding));
      if (receipt && sameReceipt(receipt)) release(receipt);
      const retired = rosterRetirements.get(receiptId(binding));
      if (retired) release(retired);
      latest.set(
        binding.teamName,
        (latest.get(binding.teamName) ?? []).filter((candidate) => !sameReceipt(candidate))
      );
      publishCleanup();
    },
    register,
    isDetachStaged(binding: Binding): boolean {
      return stagedDetaches.has(receiptId(binding));
    },
    stageDetach(binding: Binding): void {
      stagedDetaches.set(receiptId(binding), binding);
      publishCleanup();
    },
    cancelStagedDetach(binding: Binding): void {
      const id = receiptId(binding);
      const staged = stagedDetaches.get(id);
      if (!staged || receiptId(staged) !== id) return;
      stagedDetaches.delete(id);
      publishCleanup();
    },
    async discardBinding(binding: Binding): Promise<void> {
      const receipt = owned.get(key(binding));
      if (
        !receipt ||
        receipt.gatewayUsageRef !== binding.gatewayUsageRef ||
        receipt.boundAt !== binding.boundAt
      )
        return;
      await remove(receipt);
      if (owned.get(key(binding)) === receipt)
        throw new Error('The provisional gateway binding still requires cleanup.');
    },
    update(next: Context | null): void {
      if (context && !next) generation++;
      context = next;
      void flush();
    },
    discard(): void {
      generation++;
      context = null;
      // A saved receipt is untouched when the dialog is canceled. Provisional
      // receipts remain in owned and are still removed by the normal flush.
      for (const id of stagedDetaches.keys())
        if (!committedDetachIds.has(id)) stagedDetaches.delete(id);
      void flush();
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
    async run<T>(operation: () => T | Promise<T>, confirmedNames?: readonly string[]): Promise<T> {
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
