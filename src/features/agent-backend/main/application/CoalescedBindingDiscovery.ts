import { isConclusiveConnectionSnapshot } from '../../contracts/connections';

import { assertBackendRequestGuard } from './backendBinding';

import type { BackendConnectionSnapshot } from '../../contracts/connections';
import type { BackendRequestGuard } from './backendBinding';

interface BindingDiscovery {
  discoverBindings(
    contextId: string,
    guard?: BackendRequestGuard
  ): Promise<BackendConnectionSnapshot>;
}

interface SharedDiscovery {
  promise: Promise<BackendConnectionSnapshot>;
  guards: Set<BackendRequestGuard | undefined>;
}

function isGuardCurrent(guard: BackendRequestGuard | undefined): boolean {
  if (!guard) return true;
  try {
    return guard.isCurrent() === true;
  } catch {
    return false;
  }
}

/**
 * In-flight coalescing of binding discovery per context, without keeping any result. Only
 * read-only observers join. A shared discovery stays current while any of its callers is current,
 * so one caller's cancellation never cancels it for the others; every caller then applies its own
 * guard. A joined observer inherits only a `ready` or `unconfigured` snapshot: another caller's
 * failure, `hold` or `shutting-down` result is never inherited, the joiner discovers on its own.
 */
export class CoalescedBindingDiscovery {
  private readonly inFlight = new Map<string, SharedDiscovery>();

  constructor(private readonly source: BindingDiscovery) {}

  /** Always a fresh discovery; observers that arrive while it runs may join it. */
  discover(contextId: string, guard?: BackendRequestGuard): Promise<BackendConnectionSnapshot> {
    assertBackendRequestGuard(guard);
    return this.start(contextId, guard);
  }

  /**
   * Read-only observation that may join a discovery already in flight. Never use it to resolve
   * the target of an action or for a check after a read; those call `discover` or the feature.
   */
  async observe(
    contextId: string,
    guard?: BackendRequestGuard
  ): Promise<BackendConnectionSnapshot> {
    assertBackendRequestGuard(guard);
    const shared = this.inFlight.get(contextId);
    if (!shared) return this.start(contextId, guard);
    shared.guards.add(guard);
    const value = await shared.promise.catch(() => null);
    // Another caller's refusal or failure is not this caller's outcome: discover on its own.
    if (!value || !isConclusiveConnectionSnapshot(value))
      return this.source.discoverBindings(contextId, guard);
    assertBackendRequestGuard(guard);
    return structuredClone(value);
  }

  /** A write may change bindings: later observers start a fresh discovery instead of joining. */
  invalidate(): void {
    this.inFlight.clear();
  }

  private async start(
    contextId: string,
    guard: BackendRequestGuard | undefined
  ): Promise<BackendConnectionSnapshot> {
    const guards = new Set<BackendRequestGuard | undefined>([guard]);
    const entry: SharedDiscovery = {
      guards,
      promise: this.source.discoverBindings(contextId, {
        isCurrent: () => [...guards].some(isGuardCurrent),
      }),
    };
    this.inFlight.set(contextId, entry);
    try {
      // Joined observers copy the result before this caller resumes.
      const value = await entry.promise;
      assertBackendRequestGuard(guard);
      return value;
    } finally {
      if (this.inFlight.get(contextId) === entry) this.inFlight.delete(contextId);
    }
  }
}
