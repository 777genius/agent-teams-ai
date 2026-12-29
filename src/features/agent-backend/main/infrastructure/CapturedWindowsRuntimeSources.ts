import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { isDeepStrictEqual } from 'node:util';

import {
  assertRuntimeSourceQualification,
  captureRetainedRuntimeSourceOriginal,
  captureRuntimeSourcePublicationOriginal,
  captureWindowsLauncher,
  encodeLaunch,
  hostLauncherSourceSelectionSchema,
  matchesCapturedWindowsLauncher,
  PreparedRuntimeSourceBase,
  PreparedRuntimeSourceSeeds,
  prepareRetainedRuntimeSourceSelection,
  runtimeSourceProcessContextSchema,
  runtimeSourceProcessOriginSchema,
  runtimeSourceVersionProfile,
  sameRuntimeSourceGrantAuthority,
  selectRuntimeSourceSeed,
  windowsBrokerReference,
  windowsLaunchSpec,
} from '@agent-teams/legacy-agent-host/owned-process';
import {
  refreshRuntimeConfigurationInputSchema,
  runtimeSourceInputGrantSchema,
  runtimeSourcePublishInputSchema,
} from '@agent-teams/legacy-agent-host/runtime-sources';

import { startMainSelectionTiming, timeMainPhase } from './capturedHostMainTiming';
import { createOriginalRegionCheck } from './capturedOriginalRegionCheck';
import {
  matchesWindowsSourceAssociation,
  observeWindowsSourceSelection,
  projectWindowsSourcePrivateReferences,
  sameWindowsSourceCoordinates as sameSourceCoordinates,
  selectWindowsSourceOriginal,
  windowsSourceOriginDetail,
  windowsSourceOriginMismatch,
} from './capturedWindowsSourceAssociation';
import {
  applyWindowsEnvironmentSource,
  matchesWindowsLaunchEnvironment,
} from './matchesWindowsLaunchEnvironment';

import type {
  WindowsOriginalSourceAssociation,
  WindowsSourceOriginDetail,
} from './capturedWindowsSourceAssociation';
import type {
  WindowsEnvironmentRecipe,
  WindowsPolicyPlugin,
} from './matchesWindowsLaunchEnvironment';
import type {
  CapturedHostFingerprintIdentity,
  CapturedWindowsLauncher,
  HostCustodyRequestContext,
  HostCustodySettlement,
  HostLauncherSelectionPreparation,
  HostLauncherSourceSelection,
  NativeProcessProfile,
  ResolvedLaunchSpec,
  RuntimeSourceProcessContext,
  RuntimeSourceProcessOrigin,
} from '@agent-teams/legacy-agent-host/owned-process';
import type {
  PreparedClaudeConnection,
  PreparedRuntimeTransport,
  RuntimeConfigurationRefreshIntent,
  RuntimeSourceCandidate,
  RuntimeSourceGrant,
  RuntimeSourcePublishIntent,
} from '@agent-teams/legacy-agent-host/runtime-sources';

type OriginArgs = Parameters<typeof windowsSourceOriginDetail>;

export type SelectedWindowsProcessProfile = NativeProcessProfile & {
  provider: 'claude' | 'codex' | 'opencode';
  nativeGeneration?: 'v1';
  association?: WindowsOriginalSourceAssociation;
  environmentRecipe?: WindowsEnvironmentRecipe;
  claudePromptSuggestions?: true;
};
export interface WindowsLaunchAdmission {
  capability: string;
  phase: 'prepare' | 'resume' | 'service';
  runtimeSourceOrigin?: RuntimeSourceProcessOrigin;
}
export interface WindowsSourceLaunchSelection {
  profile: NativeProcessProfile;
  launcher: CapturedWindowsLauncher;
  assertCurrent(): void;
}
interface Probe {
  profile: NativeProcessProfile;
  launcher: CapturedWindowsLauncher;
  specDigest: string;
}
interface PendingSource {
  input: ReturnType<typeof runtimeSourcePublishInputSchema.parse>;
  currents: Set<() => boolean>;
  deadline: number;
  references: number;
  probes: readonly Probe[];
  capabilities: Map<string, string>;
}
interface SourceRecipe {
  kind: 'launcher';
  selection: HostLauncherSourceSelection;
  identity: CapturedHostFingerprintIdentity;
  original: SelectedWindowsProcessProfile;
  waiters: Set<() => void>;
  result: Promise<void>;
  settlement: Promise<HostCustodySettlement>;
  pending: boolean;
  assertCurrent(): void;
  value?: {
    selected: Awaited<ReturnType<typeof prepareRetainedRuntimeSourceSelection>>;
    profile: SelectedWindowsProcessProfile;
    launcher: CapturedWindowsLauncher;
    base: PreparedRuntimeSourceBase | undefined;
  };
}

interface PublicationRecipe {
  kind: 'publication';
  original: ReturnType<typeof captureRuntimeSourcePublicationOriginal>;
  waiters: Set<() => void>;
  pending: boolean;
  result: Promise<
    Awaited<ReturnType<ReturnType<typeof captureRuntimeSourcePublicationOriginal>['prepare']>>
  >;
  settlement: Promise<HostCustodySettlement>;
}

function unavailable(): never {
  throw new Error('Captured Main source custody unavailable');
}
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const specDigest = (spec: ResolvedLaunchSpec) =>
  createHash('sha256').update(encodeLaunch(spec)).digest('hex');
/** Exact pending version reads and independently validated original published source history. */
export class CapturedWindowsRuntimeSources {
  private readonly context: RuntimeSourceProcessContext;
  private readonly grants:
    | readonly RuntimeSourceGrant[]
    | ((original?: RuntimeSourceGrant) => readonly RuntimeSourceGrant[]);
  private readonly profiles: readonly SelectedWindowsProcessProfile[];
  private readonly pending = new Map<string, PendingSource>();
  private readonly sourceProofs = new PreparedRuntimeSourceSeeds();
  private readonly recipes = new Map<string, SourceRecipe | PublicationRecipe>();
  /** The profile check: physical, except inside one synchronous material check region. */
  private readonly profileCheck = createOriginalRegionCheck(() => this.rawOriginal(), unavailable);
  private readonly assertOriginal = this.profileCheck.current;
  private readonly preparedPublications = new Set<PublicationRecipe>();
  private preparationsSealed = false;

  constructor(
    source: unknown,
    grants:
      | readonly RuntimeSourceGrant[]
      | ((original?: RuntimeSourceGrant) => readonly RuntimeSourceGrant[]),
    profiles: readonly SelectedWindowsProcessProfile[],
    private readonly rawOriginal: () => void,
    private readonly plugin?: WindowsPolicyPlugin,
    private readonly readFingerprintIdentity?: () => CapturedHostFingerprintIdentity
  ) {
    this.context = runtimeSourceProcessContextSchema.parse(source);
    this.grants = typeof grants === 'function' ? grants : structuredClone(grants);
    if (typeof grants !== 'function') this.readGrants();
    this.profiles = structuredClone(profiles);
  }

  /** A V2 selector may use an explicitly captured broker for --version only; its engine is not admitted. */
  versionBrokers(): NonNullable<NativeProcessProfile['windowsBroker']>[] {
    this.assertOriginal();
    const brokers: NonNullable<NativeProcessProfile['windowsBroker']>[] = [];
    for (const seed of this.context.management ?? []) {
      if (seed.windowsBroker?.arch === process.arch) brokers.push({ ...seed.windowsBroker });
    }
    this.assertOriginal();
    return brokers;
  }

  private readGrants(original?: RuntimeSourceGrant): readonly RuntimeSourceGrant[] {
    this.assertOriginal();
    const values = typeof this.grants === 'function' ? this.grants(original) : this.grants;
    if (!Array.isArray(values) || values.length > 256) unavailable();
    const grants = values.map((value) => runtimeSourceInputGrantSchema.parse(value));
    if (new Set(grants.map((value) => value.targetId)).size !== grants.length) unavailable();
    this.assertOriginal();
    return grants;
  }

  private assertPending(key: string, pending: PendingSource): void {
    this.assertOriginal();
    let current = false;
    try {
      for (const check of pending.currents) {
        try {
          if (check() === true) current = true;
          else pending.currents.delete(check);
        } catch {
          pending.currents.delete(check);
        }
      }
    } catch {
      /* A failing original guard never admits native work. */
    }
    if (
      this.pending.get(key) !== pending ||
      pending.references < 1 ||
      !current ||
      performance.now() >= pending.deadline
    )
      unavailable();
  }

  private originalGrant(raw: RuntimeSourceGrant): RuntimeSourceGrant {
    const parsed = runtimeSourceInputGrantSchema.parse(raw);
    return (
      this.readGrants().find((value) => sameRuntimeSourceGrantAuthority(value, parsed)) ??
      this.readGrants(parsed).find((value) => sameRuntimeSourceGrantAuthority(value, parsed)) ??
      unavailable()
    );
  }

  prepareRecovery(rawGrant: RuntimeSourceGrant, current: () => boolean): Promise<() => void> {
    return this.preparePublication(rawGrant, {}, current);
  }

  prepareConfiguration(
    rawGrant: RuntimeSourceGrant,
    rawInput: RuntimeConfigurationRefreshIntent,
    current: () => boolean
  ): Promise<() => void> {
    const input = refreshRuntimeConfigurationInputSchema.parse(
      structuredClone({ ...rawInput, grant: rawGrant })
    );
    return this.preparePublication(input.grant, input, current);
  }

  private async preparePublication(
    rawGrant: RuntimeSourceGrant,
    request: { commandId?: string; expectedRevision?: string },
    current: () => boolean
  ): Promise<() => void> {
    const grant = this.originalGrant(rawGrant);
    let waiterLost = false;
    const waiter = () => {
      if (waiterLost) unavailable();
      try {
        if (current() !== true) unavailable();
      } catch (error) {
        waiterLost = true;
        throw error;
      }
    };
    waiter();
    if (this.preparationsSealed) unavailable();
    // This operation's own profile check: one read per region of its publication pass.
    const profile = createOriginalRegionCheck(() => this.assertOriginal(), unavailable);
    const original = captureRuntimeSourcePublicationOriginal(
      this.context,
      grant,
      request,
      profile.current,
      (value) =>
        profile.guard(JSON.stringify(value), () => {
          this.originalGrant(value);
        })
    );
    const key = JSON.stringify(['publication', grant.targetId, request.commandId ?? null]);
    let cell =
      this.recipes.get(key) ??
      [...this.preparedPublications].find((value) =>
        isDeepStrictEqual(value.original.snapshot, original.snapshot)
      );
    if (cell) {
      if (
        cell.kind !== 'publication' ||
        !isDeepStrictEqual(cell.original.snapshot, original.snapshot)
      )
        unavailable();
      if (cell.pending) {
        // A joining request checks its own equal original physically: the pending cell's original
        // may be inside the proof pass of the request that created it.
        original.assertCurrent();
        cell.waiters.add(waiter);
      }
    } else {
      const result = Promise.withResolvers<Awaited<ReturnType<typeof original.prepare>>>();
      const settlement = Promise.withResolvers<HostCustodySettlement>();
      const selected: PublicationRecipe = {
        kind: 'publication',
        original,
        waiters: new Set([waiter]),
        pending: true,
        result: result.promise,
        settlement: settlement.promise,
      };
      this.recipes.set(key, selected);
      const material = createOriginalRegionCheck(() => original.assertCurrent(), unavailable);
      const preparing = () => {
        material.current();
        if (this.preparationsSealed || this.recipes.get(key) !== selected) unavailable();
        let accepted = false;
        for (const check of selected.waiters) {
          try {
            check();
            accepted = true;
          } catch {
            selected.waiters.delete(check);
          }
        }
        if (!accepted) unavailable();
        material.current();
      };
      // One read-only proof pass per original (see capturedOriginalRegionCheck.ts), each closed by
      // its own physical check before the prepared publication is returned.
      const work = Promise.resolve().then(() =>
        profile.pass(() =>
          material.pass(() => {
            preparing();
            return original.prepare(
              this.sourceProofs,
              preparing,
              original.requiresIdentity ? this.readFingerprintIdentity?.() : undefined
            );
          })
        )
      );
      const finish = () => {
        selected.pending = false;
        selected.waiters.clear();
        let originalCurrent = false;
        try {
          original.assertCurrent();
          originalCurrent = true;
        } catch {
          /* Retain observed original loss. */
        }
        if (originalCurrent && this.recipes.get(key) === selected) this.recipes.delete(key);
        settlement.resolve(Object.freeze({ confirmed: true }));
      };
      void work.then(
        (value) => {
          // Retain issued material, while allowing the Host's publication history to advance.
          if (original.requiresIdentity) this.preparedPublications.add(selected);
          finish();
          result.resolve(value);
        },
        (error) => {
          finish();
          result.reject(error);
        }
      );
      void result.promise.catch(() => {});
      cell = selected;
    }
    if (cell.kind !== 'publication') unavailable();
    const value = await cell.result;
    await cell.settlement;
    waiter();
    value.assertCurrent();
    if (this.preparationsSealed) unavailable();
    const selected = value.publication;
    return selected
      ? this.prepare(selected.grant, selected, () => {
          value.assertCurrent();
          return current();
        })
      : () => {};
  }

  prepare(
    rawGrant: RuntimeSourceGrant,
    rawInput: RuntimeSourcePublishIntent,
    current: () => boolean
  ): () => void {
    this.assertOriginal();
    if (!current()) unavailable();
    const input = runtimeSourcePublishInputSchema.parse(
      structuredClone({ ...rawInput, grant: rawGrant })
    );
    const grant = this.originalGrant(input.grant);
    input.grant = grant;
    const seed = selectRuntimeSourceSeed(this.context, grant);
    const candidate: RuntimeSourceCandidate =
      'candidate' in input
        ? input.candidate
        : {
            sourceKind: input.nativeSelection.sourceKind,
            executable:
              seed.provider === 'opencode' && seed.nativeGeneration === 'v2'
                ? seed.executable
                : input.nativeSelection.nativeCli.executable,
            nativeCli: input.nativeSelection.nativeCli,
            ...(input.nativeSelection.embedded ? { embedded: input.nativeSelection.embedded } : {}),
          };
    assertRuntimeSourceQualification(seed, candidate);
    // Same-byte/config-only publication needs no temporary native authority.
    if (!candidate.nativeCli) return () => {};
    if (!seed.windowsBroker) unavailable();
    const key = digest([grant.targetId, input.commandId]);
    const check = () => current();
    let pending = this.pending.get(key);
    if (pending) {
      if (!isDeepStrictEqual(pending.input, input) || pending.references >= 8) unavailable();
      pending.currents.add(check);
      try {
        this.assertPending(key, pending);
      } catch (error) {
        pending.currents.delete(check);
        throw error;
      }
      pending.references++;
    } else {
      if (this.pending.size >= 256) unavailable();
      const executables = [candidate.nativeCli.executable];
      if (
        seed.provider === 'claude' &&
        candidate.nativeCli.executable.sha256 !== seed.executable.sha256
      )
        executables.unshift(seed.executable);
      const probes = executables.map((executable) => {
        const profile = runtimeSourceVersionProfile(seed, executable),
          launcher = captureWindowsLauncher(profile);
        return {
          profile,
          launcher,
          specDigest: specDigest(windowsLaunchSpec(profile, ['--version'], launcher)),
        };
      });
      pending = {
        input,
        currents: new Set([check]),
        deadline: performance.now() + 30_000,
        references: 1,
        probes,
        capabilities: new Map(),
      };
      this.pending.set(key, pending);
    }
    const original = pending;
    let closed = false;
    return () => {
      if (closed) return;
      closed = true;
      original.currents.delete(check);
      if (--original.references === 0 && this.pending.get(key) === original)
        this.pending.delete(key);
    };
  }

  /** One selected source and raw BASE original, owned by the existing recipe cell. */
  prepareLauncherSelection(
    raw: HostLauncherSourceSelection,
    identity: CapturedHostFingerprintIdentity,
    context: HostCustodyRequestContext
  ): HostLauncherSelectionPreparation {
    const selection = hostLauncherSourceSelectionSchema.parse(raw);
    const actualHeader = this.readFingerprintIdentity?.() ?? unavailable();
    actualHeader.assertCurrent();
    identity.assertCurrent();
    if (identity.value !== actualHeader.value || this.preparationsSealed) unavailable();
    let waiterLost = false;
    const waiter = () => {
      if (waiterLost) unavailable();
      try {
        const witness: { assertCurrent(): unknown } = context;
        const result = witness.assertCurrent();
        if (result !== undefined) {
          void Promise.resolve(result).catch(() => {});
          unavailable();
        }
        if (
          !Number.isFinite(context.deadline) ||
          performance.now() >= context.deadline ||
          !isDeepStrictEqual(raw, selection)
        )
          unavailable();
      } catch (error) {
        waiterLost = true;
        throw error;
      }
    };
    waiter();
    const key = JSON.stringify(selection);
    let recipe = this.recipes.get(key);
    if (recipe) {
      if (
        recipe.kind !== 'launcher' ||
        recipe.identity.value !== identity.value ||
        !isDeepStrictEqual(recipe.selection, selection)
      )
        unavailable();
      if (!recipe.pending) recipe.assertCurrent();
      else recipe.waiters.add(waiter);
    } else {
      const captured = captureRetainedRuntimeSourceOriginal(
        this.context,
        selection,
        this.assertOriginal
      );
      const authority = this.originalGrant(captured.record.grant);
      const original = selectWindowsSourceOriginal(
        this.profiles,
        this.context,
        captured,
        selection
      );
      const originalSnapshot = structuredClone(original);
      const result = Promise.withResolvers<void>(),
        settlement = Promise.withResolvers<HostCustodySettlement>();
      const checkMaterial = () =>
        this.profileCheck.region(() => {
          this.assertOriginal();
          captured.assertCurrent();
          actualHeader.assertCurrent();
          identity.assertCurrent();
          if (
            this.readFingerprintIdentity?.().value !== identity.value ||
            !isDeepStrictEqual(original, originalSnapshot) ||
            // Same lookup as capture: a marked grant never enters the unmarked legacy branch.
            !sameRuntimeSourceGrantAuthority(this.originalGrant(captured.record.grant), authority)
          )
            unavailable();
        });
      const materialCheck = createOriginalRegionCheck(checkMaterial, unavailable, true);
      const materialCurrent = timeMainPhase('material-current', materialCheck.current);
      const cell: SourceRecipe = {
        kind: 'launcher',
        selection,
        identity,
        original,
        waiters: new Set([waiter]),
        pending: true,
        result: result.promise,
        settlement: settlement.promise,
        assertCurrent: () =>
          materialCheck.region(() => {
            materialCurrent();
            (cell.value ?? unavailable()).selected.assertCurrent();
          }),
      };
      // Registration precedes both asynchronous source preparation and narrow BASE derivation.
      this.recipes.set(key, cell);
      const preparing = timeMainPhase('preparing', () => {
        materialCurrent();
        if (this.preparationsSealed || this.recipes.get(key) !== cell) unavailable();
        let accepted = false;
        for (const check of cell.waiters) {
          try {
            check();
            accepted = true;
          } catch {
            cell.waiters.delete(check);
          }
        }
        if (!accepted) unavailable();
        materialCurrent();
      });
      const timing = startMainSelectionTiming();
      const work = Promise.resolve().then(async () => {
        const association = original.association ?? unavailable();
        // One read-only pass over source and BASE; it ends with its own physical closing check.
        const [source, narrow] = await materialCheck.pass(async () => {
          preparing();
          return Promise.allSettled([
            timeMainPhase('source', prepareRetainedRuntimeSourceSelection)(
              this.context,
              [captured.record.grant],
              selection,
              this.sourceProofs,
              materialCurrent,
              preparing,
              identity
            ),
            association.kind !== 'management' && original.provider === 'opencode'
              ? timeMainPhase('base', PreparedRuntimeSourceBase.create)(
                  association.raw,
                  identity,
                  materialCurrent,
                  preparing
                )
              : Promise.resolve(undefined),
          ] as const);
        });
        if (source.status === 'rejected') throw source.reason;
        if (narrow.status === 'rejected') throw narrow.reason;
        preparing();
        const profile = applyWindowsEnvironmentSource(original, captured.record.candidate);
        const launcher = timeMainPhase('launcher', captureWindowsLauncher)(profile);
        preparing();
        const profileSnapshot = structuredClone(profile);
        cell.value = { selected: source.value, profile, launcher, base: narrow.value };
        const completedCurrent = cell.assertCurrent;
        cell.assertCurrent = () => {
          completedCurrent();
          if (!isDeepStrictEqual(profile, profileSnapshot)) unavailable();
        };
        cell.assertCurrent();
      });
      const finish = (state: 'prepared' | 'failed') => {
        timing.done(state);
        cell.pending = false;
        cell.waiters.clear();
        settlement.resolve(Object.freeze({ confirmed: true }));
      };
      void work.then(
        () => {
          finish('prepared');
          result.resolve();
        },
        (error) => {
          finish('failed');
          let originalCurrent = false;
          try {
            materialCurrent();
            originalCurrent = true;
          } catch {
            /* Retain observed original loss. */
          }
          if (originalCurrent && this.recipes.get(key) === cell) this.recipes.delete(key);
          result.reject(error);
        }
      );
      void result.promise.catch(() => {});
      recipe = cell;
    }
    if (recipe.kind !== 'launcher') unavailable();
    const selected = recipe;
    return Object.freeze({
      result: selected.result.then(() => {
        waiter();
        selected.assertCurrent();
      }),
      settlement: selected.settlement,
      assertCurrent: () => selected.assertCurrent(),
    });
  }

  private preparedReferences(
    raw: RuntimeSourceProcessOrigin,
    identity?: CapturedHostFingerprintIdentity,
    observeMatches?: (counts: number[], detail: WindowsSourceOriginDetail | null) => void
  ): ReturnType<typeof projectWindowsSourcePrivateReferences> {
    const origin = runtimeSourceProcessOriginSchema.parse(raw);
    // Each filter stage keeps its own count so a refusal names the stage that emptied the selection.
    const launchers = [...this.recipes.values()].filter(
      (cell): cell is SourceRecipe => cell.kind === 'launcher'
    );
    const ready = launchers.filter((cell) => !cell.pending && cell.value !== undefined);
    const current = ready.filter((cell) => !identity || cell.identity.value === identity.value);
    const coordinates = current.filter((cell) => sameSourceCoordinates(cell.selection, origin));
    const relate = <T>(cell: SourceRecipe, relation: (...args: OriginArgs) => T): T =>
      relation(
        this.context,
        cell.value!.selected,
        cell.original,
        origin,
        cell.value!.base ? { base: cell.value!.base, identity: cell.identity } : undefined
      );
    // Quiet: sibling misses must not spend the refusal budget; a refusal records the relation.
    const selected = coordinates.filter(
      (cell) => relate(cell, windowsSourceOriginMismatch) === null
    );
    observeMatches?.(
      [launchers, ready, current, coordinates, selected].map((rows) => rows.length),
      !selected.length && coordinates[0] ? relate(coordinates[0], windowsSourceOriginDetail) : null
    );
    if (selected.length !== 1) unavailable();
    identity?.assertCurrent();
    selected[0].assertCurrent();
    identity?.assertCurrent();
    return projectWindowsSourcePrivateReferences(selected[0].value!.selected, origin);
  }

  assertPreparedSelection(
    raw: RuntimeSourceProcessOrigin,
    identity: CapturedHostFingerprintIdentity
  ): void {
    let observed: [number[], WindowsSourceOriginDetail | null] | null = null;
    observeWindowsSourceSelection(
      () => this.preparedReferences(raw, identity, (...row) => (observed = row)),
      this.recipes.size,
      () => observed?.[0] ?? null,
      () => observed?.[1] ?? null
    );
  }

  readPreparedReferences(raw: RuntimeSourceProcessOrigin) {
    return this.preparedReferences(raw);
  }

  sealPreparations(): void {
    this.preparationsSealed = true;
    this.sourceProofs.sealPreparations();
  }

  async settlePreparations(): Promise<HostCustodySettlement> {
    await Promise.all([...this.recipes.values()].map((cell) => cell.settlement));
    await this.sourceProofs.settlePreparations();
    return Object.freeze({ confirmed: true });
  }

  select(
    spec: ResolvedLaunchSpec,
    sha256: string,
    broker: NonNullable<NativeProcessProfile['windowsBroker']>,
    admission: WindowsLaunchAdmission,
    connection?: PreparedClaudeConnection,
    runtimeTransport?: PreparedRuntimeTransport
  ): WindowsSourceLaunchSelection | undefined {
    this.assertOriginal();
    const matchesEnvironment = (profile: SelectedWindowsProcessProfile) =>
      matchesWindowsLaunchEnvironment(profile, spec, this.plugin, connection, runtimeTransport);
    const reference = windowsBrokerReference(broker);
    const origin =
      admission.runtimeSourceOrigin === undefined
        ? undefined
        : runtimeSourceProcessOriginSchema.parse(structuredClone(admission.runtimeSourceOrigin));
    if (origin)
      for (const cell of this.recipes.values()) {
        if (cell.kind !== 'launcher') continue;
        const value = cell.value;
        if (
          cell.pending ||
          !value ||
          !sameSourceCoordinates(cell.selection, origin) ||
          !cell.original.windowsBroker ||
          windowsBrokerReference(cell.original.windowsBroker) !== reference ||
          !matchesWindowsSourceAssociation(
            this.context,
            value.selected,
            cell.original,
            spec,
            origin,
            value.base ? { base: value.base, identity: cell.identity } : undefined
          )
        )
          continue;
        cell.assertCurrent();
        if (
          value.launcher.executable.sha256 !== sha256 ||
          !matchesCapturedWindowsLauncher(value.launcher, spec) ||
          !matchesEnvironment(value.profile)
        )
          continue;
        return {
          profile: value.profile,
          launcher: value.launcher,
          assertCurrent: () => {
            cell.assertCurrent();
            if (
              !matchesWindowsSourceAssociation(
                this.context,
                value.selected,
                cell.original,
                spec,
                origin,
                value.base ? { base: value.base, identity: cell.identity } : undefined
              ) ||
              !matchesEnvironment(value.profile)
            )
              unavailable();
          },
        };
      }
    // A dynamic source witness cannot borrow the separate finite pending-version admission.
    if (origin || !this.pending.size) return undefined;
    const selectedDigest = specDigest(spec);
    for (const [key, pending] of this.pending) {
      const probe = pending.probes.find(
        (value) =>
          value.specDigest === selectedDigest &&
          value.launcher.executable.sha256 === sha256 &&
          value.profile.windowsBroker &&
          windowsBrokerReference(value.profile.windowsBroker) === reference
      );
      if (!probe) continue;
      this.assertPending(key, pending);
      if (admission.phase === 'service') unavailable();
      const bound = pending.capabilities.get(admission.capability);
      if (bound === undefined) {
        if (
          admission.phase !== 'prepare' ||
          [...pending.capabilities.values()].includes(selectedDigest)
        )
          unavailable();
        pending.capabilities.set(admission.capability, selectedDigest);
      } else if (bound !== selectedDigest) unavailable();
      return { ...probe, assertCurrent: () => this.assertPending(key, pending) };
    }
    return undefined;
  }
}
