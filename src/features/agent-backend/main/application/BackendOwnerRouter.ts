import { randomUUID } from 'node:crypto';
import { isAbsolute, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';

import { crossTeamOwnerResourceRef } from '@agent-teams/legacy-agent-host/cross-team';
import { scheduledRunInputSchema } from '@agent-teams/legacy-agent-host/scheduled-runs';
import { runtimeSourceOriginalsInputSchema } from '@agent-teams/legacy-agent-host/team-host/readiness';

import {
  readinessPreparationWire,
  readinessRemaining,
} from '../infrastructure/CapturedLocalModelReadiness';
import { HostClientError } from '../infrastructure/selectedHostProfile';

import {
  assertBackendRequestGuard,
  assertIdentity,
  BackendRoutingError,
  captureBackendPayload,
  captureOwnerBinding,
  captureScope,
  captureStoredBinding,
  ownerKey,
} from './backendBinding';
import { requestHostProjectContext } from './requestHostProjectContext';

import type {
  BackendHostRecoveryRequest,
  BackendHostRecoveryResult,
} from '../../contracts/operations';
import type {
  CapturedHostClient,
  CapturedHostShutdown,
} from '../infrastructure/CapturedHostClient';
import type {
  CapturedReadinessOrigin,
  CapturedRuntimeReadinessTarget,
  LocalModelReadinessContext,
} from '../infrastructure/CapturedLocalModelReadiness';
import type {
  BackendHandle,
  BackendOwnerBinding,
  BackendOwnerRef,
  BackendRequestGuard,
  BackendScope,
  HandleBindingStore,
  StoredBackendBinding,
} from './backendBinding';
import type { HostHandshake, JsonValue } from '@agent-teams/legacy-agent-host/contracts';
import type { RetainedWindowsCustody } from '@agent-teams/legacy-agent-host/owned-process';
import type { ScheduledRunInput } from '@agent-teams/legacy-agent-host/scheduled-runs';
import type {
  LiveRosterPrivateInput,
  LocalModelReadinessCapture,
  LocalModelReadinessTransfer,
} from '@agent-teams/legacy-agent-host/team-host';
import type { RuntimeSourceOriginalsInput } from '@agent-teams/legacy-agent-host/team-host/readiness';

interface RegisteredOwner {
  readonly binding: BackendOwnerBinding;
  readonly client: CapturedHostClient;
  readonly nativeCustody?: RetainedWindowsCustody;
  sealed: boolean;
  closing?: boolean;
  /** Its own Host process closed without an owner shutdown; only explicit recovery replaces it. */
  hostUnavailable?: boolean;
  recovery?: CapturedRecovery;
}

/** Private composition keeps both maps and the original physical owner current. */
export interface CapturedHostRecoverySource {
  readonly owner: BackendOwnerRef;
  readonly scope: BackendScope;
  /** Windows Main custody of the original owner; absent where Main retains no native custody. */
  readonly nativeCustody?: RetainedWindowsCustody;
  isCurrent(client: CapturedHostClient): boolean;
  verify(assertCurrent: () => void): Promise<void>;
  create(remainingMs: () => number): CapturedHostClient;
  install(previous: CapturedHostClient, candidate: CapturedHostClient): void;
}

interface CapturedRecovery {
  readonly key: string;
  readonly capability: string;
  readonly commandId: string;
  readonly handleId: string;
  readonly scope: BackendScope;
  readonly cutoff: number;
  readonly predecessor: CapturedHostClient;
  readonly source: CapturedHostRecoverySource;
  readonly guard: BackendRequestGuard;
  owner: RegisteredOwner;
  binding?: StoredBackendBinding;
  captured: boolean;
  failed: boolean;
  finished: boolean;
  candidate?: CapturedHostClient;
  startGuard?: BackendRequestGuard;
  captureFlight?: Promise<BackendHostRecoveryResult>;
  flight?: Promise<BackendHostRecoveryResult>;
}

/** Trusted composition inputs; renderer supplies only opaque handle IDs via validated callers. */
export interface CapturedBackendOwner extends BackendOwnerRef {
  readonly storageRoot: string;
  readonly client: CapturedHostClient;
  /** Original Main lifetime, independent of this replaceable Host client. */
  readonly nativeCustody?: RetainedWindowsCustody;
}

export interface BoundBackendCommand {
  readonly commandId: string;
  readonly method: string;
  readonly payload: JsonValue;
  readonly control?: boolean;
  readonly guard?: BackendRequestGuard;
  readonly localModelReadinessContext?: LocalModelReadinessContext;
  readonly localModelReadinessTarget?: CapturedRuntimeReadinessTarget;
  readonly localModelReadinessOrigin?: CapturedReadinessOrigin;
  readonly requestBudget?: LocalModelReadinessContext;
  readonly localModelReadinessTransfer?: Omit<LocalModelReadinessTransfer, 'remainingMs'>;
  readonly localModelReadinessCapture?: LocalModelReadinessCapture;
  readonly liveRoster?: LiveRosterPrivateInput;
  readonly runtimeSourceOriginals?: RuntimeSourceOriginalsInput;
  readonly runtimeTransportOriginal?: ScheduledRunInput;
}

/** Routing is independent of Team policy and never owns command outcomes or retries. */
export class BackendOwnerRouter {
  private readonly owners = new Map<string, RegisteredOwner>();
  private defaultKey?: string;
  private sealed = false;

  constructor(private readonly store: HandleBindingStore) {}

  registerOwner(owner: CapturedBackendOwner): void {
    this.requireAdmission();
    if (!isAbsolute(owner.storageRoot)) throw new BackendRoutingError('invalid-binding');
    const key = ownerKey(owner);
    const binding = captureOwnerBinding({
      ownerId: owner.ownerId,
      revision: owner.revision,
      storageRoot: resolve(owner.storageRoot),
      profileId: owner.client.profile.profileId,
      protocolVersion: 1,
      buildId: owner.client.profile.expectedBuildId,
      nodeSha256: owner.client.profile.nodeSha256,
      hostEntrySha256: owner.client.profile.hostEntrySha256,
    });
    if (
      this.owners.has(key) ||
      [...this.owners.values()].some(
        (registered) => registered.binding.storageRoot === binding.storageRoot
      )
    ) {
      throw new BackendRoutingError('binding-conflict');
    }
    const registered: RegisteredOwner = {
      binding,
      client: owner.client,
      sealed: false,
      ...(owner.nativeCustody ? { nativeCustody: owner.nativeCustody } : {}),
    };
    this.owners.set(key, registered);
  }

  /**
   * The registered client's own Host process closed without an owner/router shutdown: the owner
   * is sealed as `host-unavailable` until an explicit restart. Shutdowns never reach this state.
   */
  private observeHostUnavailable(registered: RegisteredOwner): boolean {
    if (this.sealed || registered.closing) return false;
    if (
      !registered.hostUnavailable &&
      registered.client.recoveryState(registered.nativeCustody) === 'closed'
    ) {
      registered.sealed = true;
      registered.hostUnavailable = true;
    }
    return registered.hostUnavailable === true;
  }

  /**
   * Display state only; it grants no admission. Recovery remains the explicit `recover` path.
   * Reading is not side-effect free: it records an observed unexpected close once (seals the owner
   * as `host-unavailable`), exactly as the next request or restart would.
   */
  ownerAvailability(owner: BackendOwnerRef): 'available' | 'host-unavailable' | 'unavailable' {
    const registered = this.owners.get(ownerKey(owner));
    if (this.sealed || !registered || registered.closing) return 'unavailable';
    if (this.observeHostUnavailable(registered)) return 'host-unavailable';
    return registered.sealed ? 'unavailable' : 'available';
  }

  setDefault(owner: BackendOwnerRef): void {
    this.requireAdmission();
    const key = ownerKey(owner);
    this.requireOwner(key);
    this.defaultKey = key;
  }

  startOwner(owner: BackendOwnerRef): Promise<HostHandshake> {
    this.requireAdmission();
    return this.requireOwner(ownerKey(owner)).client.start();
  }

  ownerBinding(owner: BackendOwnerRef): BackendOwnerBinding {
    return this.requireOwner(ownerKey(owner)).binding;
  }

  /** Opaque display metadata only; no sealed owner gains admission or recovery authority. */
  ownerDisplayRef(owner: BackendOwnerRef, requireSealed = false): string {
    this.requireAdmission();
    const registered = this.owners.get(ownerKey(owner));
    if (!registered) throw new BackendRoutingError('unavailable');
    if (requireSealed && !registered.sealed) throw new BackendRoutingError('hold');
    return crossTeamOwnerResourceRef(registered.binding);
  }

  /** One explicit continuation; ordinary owner resolution remains sealed after loss. */
  async recover(
    request: BackendHostRecoveryRequest,
    source: CapturedHostRecoverySource,
    guard?: BackendRequestGuard
  ): Promise<BackendHostRecoveryResult> {
    this.requireAdmission();
    if (!guard) throw new BackendRoutingError('forbidden');
    assertBackendRequestGuard(guard);
    assertIdentity(request.commandId);
    assertIdentity(request.handle.handleId);
    const key = ownerKey(source.owner),
      owner = this.owners.get(key);
    if (
      !owner ||
      owner.closing ||
      owner.nativeCustody !== source.nativeCustody ||
      !source.isCurrent(owner.client)
    )
      throw new BackendRoutingError('hold');
    const scope = captureScope(source.scope);
    let state = owner.recovery;
    if (
      request.operation === 'host.recovery.capture' &&
      owner.client.recoveryState(source.nativeCustody) === 'ready'
    ) {
      if (state?.flight && !state.finished) throw new BackendRoutingError('hold');
      const current = () => {
        this.requireAdmission();
        assertBackendRequestGuard(guard);
        if (
          this.owners.get(key) !== owner ||
          owner.closing ||
          !source.isCurrent(owner.client) ||
          owner.client.recoveryState(source.nativeCustody) !== 'ready'
        )
          throw new BackendRoutingError('hold');
      };
      current();
      const binding = await this.readBinding(request.handle.handleId);
      current();
      if (
        !binding ||
        JSON.stringify(binding.owner) !== JSON.stringify(owner.binding) ||
        JSON.stringify(binding.scope) !== JSON.stringify(scope)
      )
        throw new BackendRoutingError('hold');
      await source.verify(current);
      current();
      return { phase: 'ready' };
    }
    if (request.operation === 'host.recovery.capture' && state?.commandId !== request.commandId) {
      // A new restart starts only from `host-unavailable`, never from an owner shutdown.
      if (
        !this.observeHostUnavailable(owner) ||
        owner.client.recoveryState(source.nativeCustody) !== 'closed' ||
        (state &&
          !(
            state.finished ||
            (state.failed && !state.flight) ||
            (state.captured && !state.flight && state.cutoff <= performance.now())
          ))
      )
        throw new BackendRoutingError('hold');
      state = {
        key,
        capability: randomUUID(),
        commandId: request.commandId,
        handleId: request.handle.handleId,
        scope,
        cutoff: performance.now() + owner.client.profile.startupTimeoutMs,
        predecessor: owner.client,
        source,
        guard,
        owner,
        captured: false,
        failed: false,
        finished: false,
      };
      owner.recovery = state;
    }
    if (
      !state ||
      state.handleId !== request.handle.handleId ||
      state.commandId !== request.commandId ||
      JSON.stringify(state.scope) !== JSON.stringify(scope) ||
      state.failed ||
      (request.operation === 'host.recovery.start' &&
        request.payload.capability !== state.capability)
    )
      throw new BackendRoutingError('hold');
    this.remainingRecovery(state, guard);
    if (request.operation === 'host.recovery.capture') {
      if (state.flight) throw new BackendRoutingError('hold');
      state.captureFlight ??= this.captureRecovery(state);
      const result = await state.captureFlight;
      this.remainingRecovery(state, guard);
      return result;
    }
    if (!state.captured) throw new BackendRoutingError('hold');
    if (!state.flight) {
      state.startGuard = guard;
      state.flight = this.continueRecovery(state);
    }
    const result = await state.flight;
    this.remainingRecovery(state, guard, 'unknown');
    if (
      state.owner.client !== state.candidate ||
      state.owner.client.recoveryState(state.source.nativeCustody) !== 'ready'
    )
      throw new BackendRoutingError('hold', 'unknown');
    return result;
  }

  private remainingRecovery(
    state: CapturedRecovery,
    guard?: BackendRequestGuard,
    outcome: 'not-dispatched' | 'unknown' = 'not-dispatched'
  ): number {
    if (this.sealed) throw new BackendRoutingError('shutting-down', outcome);
    assertBackendRequestGuard(state.guard, outcome);
    assertBackendRequestGuard(state.startGuard, outcome);
    assertBackendRequestGuard(guard, outcome);
    if (
      this.owners.get(state.key) !== state.owner ||
      state.owner.closing ||
      state.owner.recovery !== state ||
      state.owner.nativeCustody !== state.source.nativeCustody ||
      !state.source.isCurrent(state.owner.client)
    )
      throw new BackendRoutingError('hold', outcome);
    const remaining = Math.floor(state.cutoff - performance.now());
    if (remaining <= 0) throw new BackendRoutingError('hold', outcome);
    return remaining;
  }

  private async captureRecovery(state: CapturedRecovery): Promise<BackendHostRecoveryResult> {
    try {
      this.remainingRecovery(state);
      const binding = await this.readBinding(state.handleId);
      this.remainingRecovery(state);
      if (
        !binding ||
        JSON.stringify(binding.owner) !== JSON.stringify(state.owner.binding) ||
        JSON.stringify(binding.scope) !== JSON.stringify(state.scope) ||
        state.owner.client !== state.predecessor ||
        state.predecessor.recoveryState(state.source.nativeCustody) !== 'closed'
      )
        throw new BackendRoutingError('hold');
      state.binding = binding;
      await state.source.verify(() => {
        this.remainingRecovery(state);
      });
      this.remainingRecovery(state);
      if (state.predecessor.recoveryState(state.source.nativeCustody) !== 'closed')
        throw new BackendRoutingError('hold');
      state.captured = true;
      return { phase: 'captured', capability: state.capability };
    } catch (error) {
      state.failed = true;
      throw error;
    }
  }

  private async continueRecovery(state: CapturedRecovery): Promise<BackendHostRecoveryResult> {
    const remaining = () => this.remainingRecovery(state);
    try {
      remaining();
      await state.source.verify(remaining);
      remaining();
      const binding = await this.readBinding(state.handleId);
      remaining();
      if (
        !binding ||
        JSON.stringify(binding) !== JSON.stringify(state.binding) ||
        state.owner.client !== state.predecessor ||
        state.predecessor.recoveryState(state.source.nativeCustody) !== 'closed'
      )
        throw new BackendRoutingError('hold');
      const candidate = state.source.create(remaining);
      if (
        candidate === state.predecessor ||
        JSON.stringify(candidate.profile) !== JSON.stringify(state.predecessor.profile)
      )
        throw new BackendRoutingError('hold');
      remaining();
      const successor: RegisteredOwner = {
        binding: state.owner.binding,
        client: candidate,
        nativeCustody: state.source.nativeCustody,
        sealed: true,
        recovery: state,
      };
      state.candidate = candidate;
      // Both maps change synchronously. Late catches retain their old RegisteredOwner object.
      state.source.install(state.predecessor, candidate);
      this.owners.set(state.key, successor);
      state.owner = successor;
      await candidate.start();
      remaining();
      const after = await this.readBinding(state.handleId);
      remaining();
      if (
        JSON.stringify(after) !== JSON.stringify(state.binding) ||
        candidate.recoveryState(state.source.nativeCustody) !== 'ready'
      )
        throw new BackendRoutingError('hold', 'unknown');
      successor.sealed = false;
      return { phase: 'ready' };
    } catch (error) {
      state.failed = true;
      if (state.candidate) {
        // A failed restart leaves the owner restartable; a new explicit request still needs `closed`.
        state.owner.sealed = true;
        state.owner.hostUnavailable = true;
        await state.candidate.shutdown();
        throw new BackendRoutingError('hold', 'unknown');
      }
      throw error;
    } finally {
      state.finished = true;
    }
  }

  async createHandle(
    handleId: string,
    value: BackendScope,
    capturedOwner?: BackendOwnerRef,
    guard?: BackendRequestGuard
  ): Promise<BackendHandle> {
    this.requireAdmission();
    // Capture default before storage awaits: a concurrent preference change is not a rebind.
    const selectedKey = capturedOwner ? ownerKey(capturedOwner) : this.defaultKey;
    const scope = captureScope(value);
    const existing = await this.readBinding(handleId);
    this.requireAdmission();
    if (existing) return this.retain(existing, scope, capturedOwner);
    if (!selectedKey) throw new BackendRoutingError('unavailable');
    const owner = this.requireOwner(selectedKey);
    const binding = captureStoredBinding({
      schemaVersion: 1,
      handleId,
      owner: owner.binding,
      scope,
    });
    assertBackendRequestGuard(guard);
    if (!(await this.store.create(binding))) {
      const winner = await this.readBinding(handleId);
      if (!winner) throw new BackendRoutingError('hold');
      return this.retain(winner, scope, capturedOwner);
    }
    this.requireAdmission();
    this.resolveOwner(binding);
    return Object.freeze({ handleId: binding.handleId });
  }

  async readHandle(handleId: string): Promise<BackendHandle> {
    this.requireAdmission();
    const binding = await this.readBinding(handleId);
    if (!binding) throw new BackendRoutingError('hold');
    this.resolveOwner(binding);
    return Object.freeze({ handleId: binding.handleId });
  }

  async request(handle: BackendHandle, command: BoundBackendCommand): Promise<JsonValue> {
    this.requireAdmission();
    assertIdentity(command.commandId);
    assertIdentity(command.method);
    const payload = captureBackendPayload(command.payload, command.method);
    const { commandId, method, control, guard } = command;
    const readiness = command.localModelReadinessOrigin
      ? {
          origin: structuredClone(command.localModelReadinessOrigin.origin),
          budget: command.localModelReadinessOrigin.budget,
        }
      : undefined;
    const transfer = command.localModelReadinessTransfer
      ? structuredClone(command.localModelReadinessTransfer)
      : undefined;
    const capture = command.localModelReadinessCapture
      ? structuredClone(command.localModelReadinessCapture)
      : undefined;
    const liveRoster = command.liveRoster ? structuredClone(command.liveRoster) : undefined;
    const sourceOriginals = command.runtimeSourceOriginals
      ? runtimeSourceOriginalsInputSchema.parse(structuredClone(command.runtimeSourceOriginals))
      : undefined;
    const scheduleOriginal = command.runtimeTransportOriginal
      ? scheduledRunInputSchema.parse(structuredClone(command.runtimeTransportOriginal))
      : undefined;
    const budget = command.requestBudget ?? readiness?.budget;
    if (
      (readiness &&
        ![
          'team.launch.probe.start',
          'team.launch.start',
          'runtime.open',
          'team.member.action.execute',
          'team.roster.replace',
        ].includes(method)) ||
      (transfer && (method !== 'team.launch.capture' || !budget)) ||
      (capture && method !== 'team.launch.configuration.read') ||
      (liveRoster &&
        (liveRoster.phase === 'read'
          ? method !== 'team.roster.lookup'
          : method !== 'team.roster.replace' || !budget)) ||
      (readiness && liveRoster && liveRoster.phase !== 'continue') ||
      (sourceOriginals &&
        (readiness ||
          transfer ||
          capture ||
          liveRoster ||
          scheduleOriginal ||
          (sourceOriginals.kind === 'launch'
            ? method !== 'team.launch.configuration.read'
            : method !== 'runtime.read'))) ||
      (scheduleOriginal &&
        (method !== 'schedule.run.read' ||
          readiness ||
          transfer ||
          capture ||
          liveRoster ||
          sourceOriginals))
    )
      throw new BackendRoutingError('invalid-binding');
    const binding = await this.readBinding(handle.handleId);
    if (!binding) throw new BackendRoutingError('hold');
    // Recheck after every asynchronous boundary; shutdown cannot be bypassed by a late read.
    const owner = this.resolveOwner(binding);
    const remainingMs = budget ? readinessRemaining(budget) : undefined;
    const origin = readiness
      ? { ...readinessPreparationWire(readiness), remainingMs: remainingMs! }
      : undefined;
    const privateRoster =
      liveRoster?.phase === 'read'
        ? liveRoster
        : liveRoster
          ? { ...liveRoster, remainingMs: remainingMs! }
          : undefined;
    // No await may separate this guard from the captured client's synchronous wire send.
    assertBackendRequestGuard(guard);
    try {
      const send = () =>
        owner.client.request(
          method,
          {
            commandId,
            binding: binding as unknown as JsonValue,
            payload,
            ...(origin ? { localModelReadinessOrigin: origin as unknown as JsonValue } : {}),
            ...(transfer
              ? {
                  localModelReadinessTransfer: {
                    ...transfer,
                    remainingMs: remainingMs!,
                  } as unknown as JsonValue,
                }
              : {}),
            ...(capture ? { localModelReadinessCapture: capture as unknown as JsonValue } : {}),
            ...(privateRoster ? { liveRoster: privateRoster as unknown as JsonValue } : {}),
            ...(sourceOriginals
              ? { runtimeSourceOriginals: sourceOriginals as unknown as JsonValue }
              : {}),
            ...(scheduleOriginal
              ? { runtimeTransportOriginal: scheduleOriginal as unknown as JsonValue }
              : {}),
          },
          { control, ...(budget ? { remainingMs: budget.remainingMs.bind(budget) } : {}) }
        );
      // Legacy project-context compatibility belongs to this exact captured request owner.
      // Never select another Host to interpret the original Host's rejection.
      const assertOriginal = () => {
        assertBackendRequestGuard(guard, 'unknown');
        try {
          if (this.resolveOwner(binding) !== owner) throw new BackendRoutingError('hold');
        } catch {
          throw new BackendRoutingError('hold', 'unknown');
        }
      };
      const projectContext = method === 'team.project-context.read';
      const response = projectContext
        ? await requestHostProjectContext({ handleId: binding.handleId }, send, async () => {
            assertOriginal();
            const capabilities = [...(await owner.client.start()).capabilities];
            assertOriginal();
            const current = await this.readBinding(binding.handleId);
            assertOriginal();
            if (JSON.stringify(current) !== JSON.stringify(binding))
              throw new BackendRoutingError('hold', 'unknown');
            return capabilities;
          })
        : await send();
      if (projectContext) assertOriginal();
      assertBackendRequestGuard(guard, 'unknown');
      if (budget) readinessRemaining(budget, 'unknown');
      return response;
    } catch (error) {
      assertBackendRequestGuard(guard, 'unknown');
      if (
        error instanceof HostClientError &&
        error.outcome === 'not-dispatched' &&
        (error.code === 'shutting-down' || error.code === 'transport-closed')
      ) {
        owner.sealed = true;
        throw new BackendRoutingError('unavailable');
      }
      // Response loss may follow effects. Keep the original UNKNOWN outcome untouched.
      throw error;
    }
  }

  /** Both opaque selections are captured before dispatch; the target is private wire authority. */
  async requestPair(
    source: BackendHandle,
    target: BackendHandle,
    command: BoundBackendCommand
  ): Promise<JsonValue> {
    this.requireAdmission();
    assertIdentity(command.commandId);
    assertIdentity(command.method);
    const sourceHandleId = source.handleId,
      targetHandleId = target.handleId;
    const payload = captureBackendPayload(command.payload, command.method);
    const { commandId, method, control, guard } = command;
    const [sourceBinding, targetBinding] = await Promise.all([
      this.readBinding(sourceHandleId),
      this.readBinding(targetHandleId),
    ]);
    if (!sourceBinding || !targetBinding) throw new BackendRoutingError('hold');
    const owner = this.resolveOwner(sourceBinding),
      targetOwner = this.resolveOwner(targetBinding);
    if (owner !== targetOwner || sourceBinding.scope.teamId === targetBinding.scope.teamId)
      throw new BackendRoutingError('invalid-binding');
    const assertPair = (outcome?: 'unknown') => {
      try {
        this.requireAdmission();
        if (
          this.resolveOwner(sourceBinding) !== owner ||
          this.resolveOwner(targetBinding) !== owner
        )
          throw new BackendRoutingError('unavailable');
      } catch {
        throw new BackendRoutingError('unavailable', outcome);
      }
      assertBackendRequestGuard(guard, outcome);
    };
    assertPair();
    try {
      const response = await owner.client.request(
        method,
        {
          commandId,
          binding: JSON.parse(JSON.stringify(sourceBinding)) as JsonValue,
          payload: {
            request: payload,
            targetBinding: JSON.parse(JSON.stringify(targetBinding)) as JsonValue,
          },
        },
        { control }
      );
      assertPair('unknown');
      return response;
    } catch (error) {
      assertPair('unknown');
      if (
        error instanceof HostClientError &&
        error.outcome === 'not-dispatched' &&
        (error.code === 'shutting-down' || error.code === 'transport-closed')
      ) {
        owner.sealed = true;
        throw new BackendRoutingError('unavailable');
      }
      throw error;
    }
  }

  /** Lookup uses the original owner and caller-supplied identity, with no redispatch. */
  lookup(
    handle: BackendHandle,
    commandId: string,
    lookupMethod: string,
    guard?: BackendRequestGuard
  ): Promise<JsonValue> {
    return this.request(handle, {
      commandId,
      method: lookupMethod,
      payload: null,
      control: true,
      ...(guard ? { guard } : {}),
    });
  }

  /** Synchronous owner fence includes pending client startup; no automatic recovery is installed. */
  shutdownOwner(owner: BackendOwnerRef): Promise<CapturedHostShutdown> {
    const registered = this.owners.get(ownerKey(owner));
    if (!registered) return Promise.reject(new BackendRoutingError('unavailable'));
    registered.sealed = true;
    registered.closing = true;
    return this.disposeOwner(ownerKey(owner), registered);
  }

  shutdown(): Promise<PromiseSettledResult<CapturedHostShutdown>[]> {
    this.sealed = true;
    for (const owner of this.owners.values()) {
      owner.sealed = true;
      owner.closing = true;
    }
    return Promise.allSettled(
      [...this.owners].map(([key, owner]) => this.disposeOwner(key, owner))
    );
  }

  private async disposeOwner(key: string, owner: RegisteredOwner): Promise<CapturedHostShutdown> {
    const client = owner.client;
    const stopped = client.shutdown();
    const flight = owner.recovery?.flight ?? owner.recovery?.captureFlight;
    const results = await Promise.allSettled([stopped, flight]);
    const original = results[0];
    const current = this.owners.get(key);
    const successor =
      current && current.client !== client ? await current.client.shutdown() : undefined;
    if (original.status === 'rejected') throw original.reason;
    return successor ?? original.value;
  }

  private requireAdmission(): void {
    if (this.sealed) throw new BackendRoutingError('shutting-down');
  }

  private requireOwner(key: string): RegisteredOwner {
    this.requireAdmission();
    const owner = this.owners.get(key);
    if (!owner || owner.sealed) throw new BackendRoutingError('unavailable');
    return owner;
  }

  private resolveOwner(binding: StoredBackendBinding): RegisteredOwner {
    const owner = this.requireOwner(ownerKey(binding.owner));
    if (JSON.stringify(owner.binding) !== JSON.stringify(binding.owner))
      throw new BackendRoutingError('hold');
    return owner;
  }

  private retain(
    binding: StoredBackendBinding,
    scope: BackendScope,
    capturedOwner?: BackendOwnerRef
  ): BackendHandle {
    if (JSON.stringify(binding.scope) !== JSON.stringify(scope))
      throw new BackendRoutingError('binding-conflict');
    this.resolveOwner(binding);
    if (
      capturedOwner &&
      JSON.stringify(this.requireOwner(ownerKey(capturedOwner)).binding) !==
        JSON.stringify(binding.owner)
    )
      throw new BackendRoutingError('binding-conflict');
    return Object.freeze({ handleId: binding.handleId });
  }

  private async readBinding(handleId: string): Promise<StoredBackendBinding | null> {
    try {
      const binding = await this.store.read(handleId);
      if (binding === null) return null;
      const captured = captureStoredBinding(binding);
      if (captured.handleId !== handleId) throw new BackendRoutingError('hold');
      return captured;
    } catch {
      throw new BackendRoutingError('hold');
    }
  }
}
