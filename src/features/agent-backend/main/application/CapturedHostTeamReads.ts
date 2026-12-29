import { createHash, randomUUID } from 'node:crypto';

import { hostTeamSelectionKey, parseHostTeamSelectionKey } from '../../contracts/teamSelection';
import { readHostGroupCatalog } from '../../core/application/readHostGroupCatalog';
import { readHostPagedSnapshot } from '../../core/application/readHostPagedSnapshot';
import { TeamProductReadOrder } from '../../core/application/TeamProductReadOrder';

import type { BackendConnectionSnapshot } from '../../contracts/connections';
import type { AgentBackendApi, BackendOperationRequest } from '../../contracts/operations';
import type { BackendRosterConfiguration } from '../../contracts/roster';
import type { BackendTeamLifecycle } from '../../contracts/teamLifecycle';
import type { DesktopBackendFeature } from '../composition/DesktopBackendFeature';

type Connection = BackendConnectionSnapshot['bindings'][number];
export interface CapturedHostReadScope {
  feature: Pick<
    DesktopBackendFeature,
    'initialize' | 'discoverBindings' | 'listBindings' | 'authorizeHandle' | 'facade'
  > &
    Partial<Pick<DesktopBackendFeature, 'bindingReads'>> & {
      originalTeamOperations: Pick<
        DesktopBackendFeature['originalTeamOperations'],
        'matchesNativeTeam'
      >;
    };
  contextId: string;
  isCurrent(): boolean;
}

const fingerprint = (snapshot: Pick<BackendConnectionSnapshot, 'state' | 'bindings'>): string =>
  JSON.stringify({
    state: snapshot.state,
    bindings: snapshot.bindings,
  });

/** One original catalog capture for owner identities, complete products and fenced configuration reads. */
export class CapturedHostTeamReads {
  readonly contextId: string;
  readonly bindings: readonly Connection[];
  readonly unavailableOwners: NonNullable<BackendConnectionSnapshot['unavailableOwners']>;
  /** Legacy Team name to the selection of its Host copy, which represents it in every list. */
  readonly importedSelections: ReadonlyMap<string, string>;
  private readonly signature: string;
  private readonly state: BackendConnectionSnapshot['state'];
  private readonly order = new TeamProductReadOrder();
  /** Immutable binding identities are shared only inside this original catalog capture. */
  private readonly identities = new Map<
    string,
    Promise<{ kind: 'team_identity'; teamName: string }>
  >();
  private readonly products = new Map<string, ReturnType<typeof readHostPagedSnapshot>>();
  private readonly configurations = new Map<
    string,
    ReturnType<CapturedHostTeamReads['readConfiguration']>
  >();
  private readonly groups = new Map<string, Promise<Record<string, string>>>();

  constructor(
    private readonly scope: CapturedHostReadScope,
    snapshot: BackendConnectionSnapshot
  ) {
    if (!scope.isCurrent() || snapshot.state !== 'ready')
      throw new Error('Host source unavailable');
    this.contextId = scope.contextId;
    this.bindings = structuredClone(snapshot.bindings);
    this.unavailableOwners = structuredClone(snapshot.unavailableOwners ?? []);
    this.importedSelections = new Map(
      snapshot.importedTeams?.map((team) => [team.teamName, hostTeamSelectionKey(team.handleId)])
    );
    this.signature = fingerprint(snapshot);
    this.state = snapshot.state;
    if (new Set(this.bindings.map((row) => row.handle.handleId)).size !== this.bindings.length)
      throw new Error('Ambiguous Host catalog');
    this.assertCurrent();
  }

  /**
   * `created` names only the bindings the original Create itself published (its logical and
   * project execution handles from the Host creation result). Those are left out on both sides,
   * so they may appear (or already be present after a lost reply); every other binding must still
   * equal the original capture.
   */
  assertCurrent(created: readonly string[] = []): void {
    if (!this.scope.isCurrent()) throw new Error('Host source context changed');
    const current = this.scope.feature.listBindings(this.contextId);
    const others = (rows: readonly Connection[]) =>
      rows.filter((row) => !created.includes(row.handle.handleId));
    if (
      created.length
        ? fingerprint({ state: current.state, bindings: others(current.bindings) }) !==
          fingerprint({ state: this.state, bindings: others(this.bindings) })
        : fingerprint(current) !== this.signature
    )
      throw new Error('Host source context changed');
    for (const binding of this.bindings)
      if (!this.scope.feature.authorizeHandle(this.contextId, binding.handle))
        throw new Error('Host source binding revoked');
  }

  connection(selection: string): Connection {
    this.assertCurrent();
    const handleId = parseHostTeamSelectionKey(selection);
    const binding = this.bindings.find((row) => row.handle.handleId === handleId);
    if (!binding?.ownerResourceRef || !binding.teamResourceRef)
      throw new Error('Original Host owner unavailable');
    return binding;
  }

  matchesNativeTeam(binding: Connection, nativeTeamId: string): boolean {
    const selected = this.connection(hostTeamSelectionKey(binding.handle.handleId));
    const matches = this.scope.feature.originalTeamOperations.matchesNativeTeam({
      contextId: this.contextId,
      handle: selected.handle,
      ownerResourceRef: selected.ownerResourceRef!,
      teamResourceRef: selected.teamResourceRef!,
      nativeTeamId,
    });
    this.assertCurrent();
    return matches;
  }

  logicalConnection(binding: Connection): Connection {
    const selected = this.connection(hostTeamSelectionKey(binding.handle.handleId));
    if (!selected.projectContext) return selected;
    const parent = this.bindings.find(
      (row) => row.handle.handleId === selected.projectContext?.logicalHandleId
    );
    if (
      !parent ||
      parent.projectContext ||
      parent.ownerResourceRef !== selected.ownerResourceRef ||
      parent.teamResourceRef === selected.teamResourceRef
    )
      throw new Error('Host project owner changed');
    return this.connection(hostTeamSelectionKey(parent.handle.handleId));
  }

  /**
   * teamIdentity reads the selected immutable binding under its current Host owner.
   * It validates the original capture again after the reply; callers keep the
   * returned assertion through uniqueness checks and later admission.
   */
  async teamIdentity(selection: string) {
    const binding = this.connection(selection);
    const pending = this.shared(this.identities, selection, async () => {
      const result = await this.invoke({
        handle: binding.handle,
        commandId: randomUUID(),
        operation: 'team.identity.read',
        payload: {},
      });
      this.assertCurrent();
      if (
        !result.ok ||
        !result.value ||
        !('kind' in result.value) ||
        result.value.kind !== 'team_identity'
      )
        throw new Error(
          `Host team identity unavailable${result.ok ? '' : ` (${result.code}/${result.outcome})`}`
        );
      return Object.freeze({ ...result.value });
    });
    const value = await pending;
    this.assertCurrent();
    return { data: value, assertCurrent: () => this.assertCurrent() };
  }

  product(selection: string): ReturnType<typeof readHostPagedSnapshot> {
    const binding = this.connection(selection);
    const backend: Pick<AgentBackendApi, 'invoke'> = {
      invoke: (request) => this.invoke(request),
    };
    const promise = this.shared(this.products, selection, () =>
      readHostPagedSnapshot(
        backend,
        binding,
        () => {
          this.assertCurrent();
          return true;
        },
        this.order
      )
    );
    return promise.then((value) => {
      this.assertCurrent();
      value.assertCurrent();
      return value;
    });
  }

  savedConfiguration(selection: string): ReturnType<CapturedHostTeamReads['readConfiguration']> {
    this.connection(selection);
    const promise = this.shared(this.configurations, selection, () =>
      this.readConfiguration(selection)
    );
    return promise.then((value) => {
      value.assertCurrent();
      return value;
    });
  }

  /** A write admission must re-read the original owner; a request-local cache is not a fence. */
  async verifyConfiguration(selection: string, revision: string): Promise<void> {
    this.connection(selection);
    const current = await this.readConfiguration(selection);
    if (current.revision !== revision) throw new Error('Host saved configuration changed');
    current.assertCurrent();
  }

  /** Gateway preparation can run inside a roster write; observe the committed Host state only. */
  observeSavedConfiguration(
    selection: string
  ): ReturnType<CapturedHostTeamReads['readConfiguration']> {
    return this.readConfiguration(selection, true);
  }

  /** A Host profile Team has no Desktop saved settings, so it has no Gateway-managed member. */
  async hasSavedSettings(selection: string): Promise<boolean> {
    const connection = this.connection(selection);
    const result = await this.scope.feature.facade.observeRoster(connection.handle, randomUUID(), {
      isCurrent: () => {
        this.assertCurrent();
        return true;
      },
    });
    this.assertCurrent();
    if (!result.ok) throw new Error('Host saved configuration unavailable');
    return Boolean((result.value as BackendRosterConfiguration).savedSettings);
  }

  private async readConfiguration(selection: string, observeOnly = false) {
    const connection = this.connection(selection);
    const read = async (operation: 'team.roster.read' | 'team.lifecycle.read') => {
      const commandId = randomUUID();
      const result =
        observeOnly && operation === 'team.roster.read'
          ? await this.scope.feature.facade.observeRoster(connection.handle, commandId, {
              isCurrent: () => {
                this.assertCurrent();
                return true;
              },
            })
          : await this.invoke({ handle: connection.handle, commandId, operation, payload: {} });
      this.assertCurrent();
      if (!result.ok) throw new Error('Host saved configuration unavailable');
      return result.value;
    };
    const before = (await read('team.lifecycle.read')) as BackendTeamLifecycle;
    const configuration = (await read('team.roster.read')) as BackendRosterConfiguration;
    const repeated = (await read('team.roster.read')) as BackendRosterConfiguration;
    const after = (await read('team.lifecycle.read')) as BackendTeamLifecycle;
    const unavailable = (value: BackendTeamLifecycle) =>
      value.kind !== 'team_lifecycle' ||
      value.deletedAt !== null ||
      value.cleanupPending ||
      value.pendingPurge ||
      value.pendingChange;
    if (
      unavailable(before) ||
      unavailable(after) ||
      before.revision !== after.revision ||
      configuration.revision !== repeated.revision ||
      !configuration.savedSettings
    )
      throw new Error('Host saved configuration changed or unavailable');
    this.assertCurrent();
    const revision = createHash('sha256')
      .update(
        JSON.stringify({
          owner: connection.ownerResourceRef,
          team: connection.teamResourceRef,
          contextId: this.contextId,
          lifecycle: after.revision,
          configuration: configuration.revision,
        })
      )
      .digest('hex');
    return { connection, configuration, revision, assertCurrent: () => this.assertCurrent() };
  }

  groupNames(selection: string): Promise<Record<string, string>> {
    const connection = this.connection(selection);
    const promise = this.shared(this.groups, selection, async () => {
      const rows = await readHostGroupCatalog(
        async (cursor) => {
          const result = await this.invoke({
            handle: connection.handle,
            commandId: randomUUID(),
            operation: 'group.list',
            payload: cursor === undefined ? {} : { cursor },
          });
          if (!result.ok) throw new Error('Host groups unavailable');
          return result.value;
        },
        () => this.assertCurrent()
      );
      return Object.fromEntries(rows.map((group) => [group.id, group.name]));
    });
    return promise.then((value) => {
      this.assertCurrent();
      return value;
    });
  }

  /** One in-flight read per key is shared; a refusal is never cached, so the next call reads again. */
  private shared<T>(
    cache: Map<string, Promise<T>>,
    key: string,
    start: () => Promise<T>
  ): Promise<T> {
    const existing = cache.get(key);
    if (existing) return existing;
    const pending = start();
    cache.set(key, pending);
    pending.catch(() => {
      if (cache.get(key) === pending) cache.delete(key);
    });
    return pending;
  }

  private async invoke(request: BackendOperationRequest) {
    this.connection(hostTeamSelectionKey(request.handle.handleId));
    const result = await this.scope.feature.facade.invoke(request, {
      isCurrent: () => {
        this.assertCurrent();
        return true;
      },
    });
    this.assertCurrent();
    return result;
  }
}

export type CaptureHostTeamReads = () => Promise<CapturedHostTeamReads | undefined>;

/** Read-only capture for observation surfaces such as attention; never use it before an action. */
export const observeHostTeamReads = (
  scope: CapturedHostReadScope | undefined
): Promise<CapturedHostTeamReads | undefined> => captureHostTeamReads(scope, { observe: true });

export async function captureHostTeamReads(
  scope: CapturedHostReadScope | undefined,
  options: { observe?: boolean } = {}
): Promise<CapturedHostTeamReads | undefined> {
  if (!scope) return undefined;
  if (!scope.isCurrent()) throw new Error('Host source context changed');
  await scope.feature.initialize();
  if (!scope.isCurrent()) throw new Error('Host source context changed');
  const guard = { isCurrent: () => scope.isCurrent() };
  // Only pure read surfaces observe; a capture that may precede an action discovers afresh.
  const snapshot =
    options.observe && scope.feature.bindingReads
      ? await scope.feature.bindingReads.observe(scope.contextId, guard)
      : await scope.feature.discoverBindings(scope.contextId, guard);
  if (!scope.isCurrent()) throw new Error('Host source context changed');
  if (snapshot.state === 'unconfigured') return undefined;
  return new CapturedHostTeamReads(scope, snapshot);
}
