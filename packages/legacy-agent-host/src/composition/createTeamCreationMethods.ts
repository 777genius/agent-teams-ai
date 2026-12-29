import { boundaryCheck, boundaryCurrent, withPhysicalChecks } from '../adapters/fs/ownerBoundaryCheck.js';
import { captureRuntimeAccountTemplateView } from './runtimeAccountTemplateView.js';
import { equalFields, parseRegistryEnvelope, parseCreationEnvelope } from './teamHostEnvelope.js';
import type { TeamHostProfile } from './teamHostProfile.js';
import { runtimeDigest } from '../runtime/identity.js';
import {
  captureReadinessPreparation,
  originalReadinessSubset,
} from '../adapters/providers/OpenCodeReadinessOrigin.js';
import {
  bindPreparedReadinessOrigin,
  PreparedOpenCodeReadinessOrigin,
} from '../adapters/providers/PreparedOpenCodeReadinessOrigin.js';
import { localModelReadinessPreparationSchema } from '../management/commandRecords.js';
import type { StoredModelProbe } from '../management/commandRecords.js';
import { managementValuesEqual } from '../management/identity.js';
import { nativeLocalReadinessPurpose } from '../management/ModelProbeOwner.js';
import { captureCreateTeamDraftOriginal } from './captureCreateTeamDraft.js';
import { captureRetainedCreateTeamDraft } from './savedTeamModelProbe.js';
import type { CapturedCreateTeamDraft } from './captureCreateTeamDraft.js';
import type { CreateTeamCaptureCache } from './createTeamCaptureCache.js';
import { createTeamLaunchPreparationInputSchema } from '../team-registry/createLaunchContracts.js';
import type { CreateTeamLaunchPreparationSnapshot } from '../team-registry/createLaunchContracts.js';
import type { ProviderModelProbeSnapshot } from '../management/contracts.js';

import { z } from 'zod';
import { randomBytes } from 'node:crypto';
import {
  createTeamRegistryPayloadSchema,
  teamRegistryCursorSchema,
} from '../team-registry/contracts.js';
import { pageTeamRegistryCatalog } from '../team-registry/pageTeamRegistryCatalog.js';
import type { TeamRegistry } from '../team-registry/TeamRegistry.js';
import { TeamLaunchError } from '../team-launch/contracts.js';
import { TeamOwnerError } from '../team/contracts.js';
import { RuntimeOwnerError } from '../runtime/contracts.js';
import { ManagementCommandError } from '../management/commandRecords.js';
import type { LocalModelReadinessPreparation } from '../management/commandRecords.js';
import type { LocalModelReadinessCapture } from '../team-launch/launchReadiness.js';
import type { HostMethod } from '../index.js';
import type { JsonValue } from '../contracts.js';
import type { CreateTeamLaunchCoordinator } from './CreateTeamLaunchCoordinator.js';

type CreationSelection = {
  coordinator: Pick<
    CreateTeamLaunchCoordinator,
    'prepare' | 'status' | 'capture' | 'submit' | 'lookup'
  >;
  commandId: string;
  payload: unknown;
  localModelReadinessOrigin?: LocalModelReadinessPreparation;
  localModelReadinessRemainingMs?: number;
  localModelReadinessCapture?: LocalModelReadinessCapture;
};

function json(value: unknown): JsonValue {
  return JSON.parse(JSON.stringify(value)) as JsonValue;
}

/** Finite creation routes keep the Host's captured-envelope admission and original coordinator. */
export function createTeamCreationMethods(options: {
  select(raw: unknown, method: string): CreationSelection;
  trackPreparation<T>(action: () => Promise<T>): Promise<T>;
}): Record<string, HostMethod> {
  const methods: Record<string, HostMethod> = {};
  for (const operation of [
    'prepare',
    'probe.read',
    'probe.status',
    'probe.cancel',
    'capture',
    'submit',
    'lookup',
  ] as const) {
    methods[`team.creation.${operation}`] = {
      lane:
        operation === 'probe.read' ||
        operation === 'probe.status' ||
        operation === 'probe.cancel' ||
        operation === 'lookup'
          ? 'control'
          : 'work',
      async handle(raw): Promise<JsonValue> {
        try {
          const {
            coordinator,
            commandId,
            payload,
            localModelReadinessOrigin,
            localModelReadinessRemainingMs,
            localModelReadinessCapture,
          } = options.select(raw, `team.creation.${operation}`);
          const execute = async () =>
            operation === 'submit'
              ? await coordinator.submit(commandId, payload, localModelReadinessCapture)
              : operation === 'capture'
                ? await coordinator.capture(commandId, payload, localModelReadinessRemainingMs ?? 0)
                : operation === 'lookup'
                  ? coordinator.lookup(commandId, payload)
                  : await coordinator.prepare(
                      operation === 'prepare'
                        ? 'start'
                        : operation === 'probe.read'
                          ? 'read'
                          : 'cancel',
                      payload,
                      localModelReadinessOrigin
                    );
          // A waiting status prepares nothing and carries no outcome; the full read alone projects one.
          if (operation === 'probe.status')
            return { ok: true, value: json(coordinator.status(commandId, payload)) };
          const value =
            operation === 'lookup'
              ? coordinator.lookup(commandId, payload)
              : await options.trackPreparation(execute);
          return { ok: true, value: json(value) };
        } catch (error) {
          const code =
            error instanceof TeamLaunchError ||
            error instanceof TeamOwnerError ||
            error instanceof RuntimeOwnerError ||
            error instanceof ManagementCommandError
              ? error.code === 'held' || error.code === 'busy'
                ? 'hold'
                : error.code
              : error instanceof z.ZodError
                ? 'invalid'
                : 'hold';
          return {
            ok: false,
            code,
            outcome: code === 'hold' ? 'unknown' : 'rejected',
            ...(error instanceof TeamLaunchError ? { reason: error.reason } : {}),
            // Closed diagnostic only: the error class name, never its message.
            ...(code === 'hold' && error instanceof Error
              ? {
                  cause: error.name.slice(0, 48),
                  // Function identifiers of the first frames; never the message or any path.
                  at: (error.stack ?? '')
                    .split('\n')
                    .slice(1)
                    .map((line) => /^\s*at (?:async )?([A-Za-z_$][\w.$]{0,63})/.exec(line)?.[1])
                    .filter((name): name is string => name !== undefined)
                    .slice(0, 5),
                }
              : {}),
          };
        }
      },
    };
  }
  return methods;
}

/** Registry routes share the same captured owner admission, without changing registry journals. */
export function createTeamRegistryMethods(options: {
  select(raw: unknown): {
    registry: Pick<TeamRegistry, 'create' | 'lookup' | 'list'>;
    commandId: string;
    payload: unknown;
  };
}): Record<string, HostMethod> {
  const id = z.string().min(1).max(256);
  const pageKey = randomBytes(32).toString('hex');
  const methods: Record<string, HostMethod> = {};
  for (const operation of ['create', 'lookup', 'list'] as const) {
    methods[`team.registry.${operation}`] = {
      lane: operation === 'create' ? 'work' : 'control',
      handle(raw): JsonValue {
        try {
          const { registry, commandId, payload: rawPayload } = options.select(raw);
          let value;
          if (operation === 'create') value = registry.create(commandId, rawPayload);
          else if (operation === 'lookup') {
            const payload = z
              .object({ contextId: id, expected: createTeamRegistryPayloadSchema.optional() })
              .strict()
              .parse(rawPayload);
            value = registry.lookup(commandId, payload.contextId, payload.expected);
          } else {
            const payload = z
              .object({ contextId: id, cursor: teamRegistryCursorSchema.optional() })
              .strict()
              .parse(rawPayload);
            value = pageTeamRegistryCatalog({
              catalog: registry.list(payload.contextId),
              key: pageKey,
              contextId: payload.contextId,
              ...(payload.cursor === undefined ? {} : { cursor: payload.cursor }),
            });
          }
          return { ok: true, value: json(value) };
        } catch (error) {
          const code =
            error instanceof TeamOwnerError
              ? error.code
              : error instanceof z.ZodError
                ? 'invalid'
                : 'hold';
          return { ok: false, code, outcome: code === 'hold' ? 'unknown' : 'rejected' };
        }
      },
    };
  }
  return methods;
}

interface CreateTeamModelPreparationContext {
  readonly options: ConstructorParameters<typeof CreateTeamLaunchCoordinator>[0];
  /** Protected draft captures of this Host incarnation, reusable by observational reads only. */
  readonly captures?: CreateTeamCaptureCache<CapturedCreateTeamDraft>;
  input(raw: unknown): ReturnType<typeof createTeamLaunchPreparationInputSchema.parse>;
  original(
    input: ReturnType<typeof createTeamLaunchPreparationInputSchema.parse>,
    memberName: string
  ): Readonly<StoredModelProbe> | null;
  probeCommand(preparationId: string, memberName: string): string;
  probeContext(
    input: ReturnType<typeof createTeamLaunchPreparationInputSchema.parse>,
    memberName: string
  ): string;
}

type CapturedCreationDraft =
  | CapturedCreateTeamDraft
  | ReturnType<typeof captureRetainedCreateTeamDraft>;

export async function prepareCreateTeamModels(
  this: CreateTeamModelPreparationContext,
  action: 'start' | 'read',
  raw: unknown,
  origin?: LocalModelReadinessPreparation,
  submissionCurrent?: () => void,
  followAcknowledgedRead = false
): Promise<{
  snapshot: CreateTeamLaunchPreparationSnapshot;
  captured: CapturedCreationDraft;
  contexts: ReadonlyMap<string, string>;
  assertOriginal(): void;
}> {
  const assertSubmissionCurrent = submissionCurrent ?? (() => {});
  // A preflight START or read (never a submission) may reuse the capture this Host already prepared
  // for the same preparation: each model group advances through its own START, and every one of
  // them would otherwise repeat the whole protected capture.
  const reusablePreflight = submissionCurrent === undefined;
  const admittedAt = Date.now(),
    input = this.input(raw),
    owner = this.options.management.probes;
  const actor = structuredClone({
    owner: this.options.profile.owner,
    principalId: this.options.profile.principalId,
  });
  const accountView = captureRuntimeAccountTemplateView(this.options.profile, input.managementProfileId);
  const selectedProfile = accountView.profile;
  const templates = structuredClone(selectedProfile.runtime?.providerTemplates ?? []);
  const readiness =
    action === 'start' && origin ? localModelReadinessPreparationSchema.parse(origin) : undefined;
  const anchorCommandId = this.probeCommand(input.preparationId, 'team-lead');
  const anchorContext = this.probeContext(input, 'team-lead');
  const originalAnchor = this.original(input, 'team-lead');
  // Only an observational read may follow the same captured live writer's acknowledged row.
  // Submission still requires the exact complete receipt set captured before registry effects.
  const captureOriginalCurrent = (
    original: Readonly<StoredModelProbe> | null,
    read: () => Readonly<StoredModelProbe> | null
  ) =>
    followAcknowledgedRead && original?.selectionFingerprintKdf !== undefined
      ? owner.captureReadCurrent(original, read)
      : () => managementValuesEqual(original, read());
  const anchorCurrent = captureOriginalCurrent(originalAnchor, () =>
    this.original(input, 'team-lead')
  );
  const checkInput = () => {
    this.options.assertCurrent();
    accountView.assertCurrent();
    if (
      !this.options.profile.creation?.contextIds.includes(input.draft.contextId) ||
      !managementValuesEqual(input, createTeamLaunchPreparationInputSchema.parse(raw)) ||
      !managementValuesEqual(actor, {
        owner: this.options.profile.owner,
        principalId: this.options.profile.principalId,
      }) ||
      !managementValuesEqual(templates, selectedProfile.runtime?.providerTemplates ?? []) ||
      (readiness && !managementValuesEqual(readiness.origin, origin?.origin))
    )
      throw new TeamLaunchError('conflict', 'creation-source-changed');
  };
  const assertAnchorOriginal = () => {
    checkInput();
    if (!anchorCurrent()) throw new TeamLaunchError('conflict', 'creation-original-changed');
  };
  let legacy: ReturnType<typeof captureRetainedCreateTeamDraft> | undefined;
  if (originalAnchor && originalAnchor.selectionFingerprintKdf === undefined)
    legacy = captureRetainedCreateTeamDraft(
      this.options.profile,
      input,
      originalAnchor,
      checkInput,
      assertAnchorOriginal,
      () =>
        owner.readPreparationContextual(
          anchorCommandId,
          originalAnchor.preparationContext ?? originalAnchor.context ?? anchorContext
        ),
      true,
      this.options.sources
    );
  // Decide from actual originals synchronously; no deferred callback may select a later raw slot or source.
  let needsProtected = !legacy;
  if (legacy) {
    const seen = new Set<string>();
    let precedingReady = true;
    for (const row of legacy.selections) {
      if (seen.has(row.key)) continue;
      seen.add(row.key);
      const saved = this.original(input, row.memberName);
      if (
        saved?.selectionFingerprintKdf !== undefined ||
        (!saved && action === 'start' && precedingReady)
      )
        needsProtected = true;
      precedingReady =
        precedingReady &&
        !!saved &&
        saved.phase === 'completed' &&
        saved.ok &&
        !saved.readinessRetired &&
        Date.now() < saved.expiresAt;
    }
  }
  const reusedCapture =
    needsProtected && reusablePreflight
      ? this.captures?.peek(input.preparationId, input, templates)
      : undefined;
  const draftOriginal =
    needsProtected && !reusedCapture
    ? captureCreateTeamDraftOriginal(
        this.options.profile,
        input,
        checkInput,
        true,
        this.options.sources
      )
    : undefined;
  assertAnchorOriginal();
  // Guards of this preparation that nested ports may retain; they check physically once it ends.
  const boundaries: { end(): void }[] = [];
  const execute = async (ownedCurrent: () => boolean, bindAnchor: (context: string) => void) => {
    let cutoff = readiness
      ? (originalAnchor?.localModelReadinessPreparation?.expiresAt ??
        admittedAt + readiness.remainingMs)
      : Infinity;
    const assertPreparation = () => {
      checkInput();
      assertSubmissionCurrent();
      if (!ownedCurrent() || Date.now() >= cutoff)
        throw new TeamLaunchError('hold', 'creation-readiness-expired');
    };
    const anchorUnchanged = () => {
      assertPreparation();
      if (!anchorCurrent()) throw new TeamLaunchError('conflict', 'creation-original-changed');
    };
    assertPreparation();
    bindAnchor(originalAnchor?.context ?? anchorContext);
    let captured: CapturedCreationDraft = legacy!;
    let protectedCapture: CapturedCreateTeamDraft | undefined;
    if (reusedCapture) {
      // The capture keeps owning its sources, Header and templates: its own check decides currency.
      try {
        assertPreparation();
        anchorUnchanged();
        reusedCapture.assertCurrent();
      } catch (error) {
        this.captures?.delete(input.preparationId);
        throw error;
      }
      protectedCapture = reusedCapture;
      captured = protectedCapture;
    } else if (draftOriginal) {
      assertPreparation();
      if (!this.options.prepareTemplates && this.options.initializeSources)
        await this.options.initializeSources();
      anchorUnchanged();
      protectedCapture = await draftOriginal.prepare(
        () => this.options.management.captureFingerprintIdentity(),
        assertPreparation,
        this.options.captureTemplates,
        this.options.prepareTemplates
      );
      captured = protectedCapture;
      if (reusablePreflight) this.captures?.put(input.preparationId, input, templates, protectedCapture);
    }
    assertPreparation();
    if (legacy) {
      legacy.assertCurrent();
      if (
        !managementValuesEqual(legacy.sourceSelections, captured.sourceSelections) ||
        !managementValuesEqual(
          legacy.selections.map((row) => ({ memberName: row.memberName, recipe: row.recipe })),
          captured.selections.map((row) => ({ memberName: row.memberName, recipe: row.recipe }))
        )
      )
        throw new TeamLaunchError('conflict', 'creation-source-changed');
      const retainedScope = legacy.selections
        .map((row) => this.original(input, row.memberName))
        .filter(
          (value): value is Readonly<StoredModelProbe> =>
            !!value &&
            value.selectionFingerprintKdf === undefined &&
            value.readinessScope?.kind === 'create'
        );
      if (
        retainedScope.some((value) => value.readinessScope!.sourceRevision !== legacy!.draftDigest)
      )
        throw new TeamLaunchError('conflict', 'creation-source-changed');
      // This is the exact already-retained locator, never a newly minted weak credential identity.
      if (retainedScope.length) captured = { ...captured, draftDigest: legacy.draftDigest };
    }
    const { draftDigest } = captured;
    const originalPreparation = owner.readPreparation(anchorCommandId);
    const prepared = readiness
      ? captureReadinessPreparation(readiness, {
          kind: 'create',
          owner: actor.owner,
          contextId: input.draft.contextId,
          commandId: input.preparationId,
          selection: input,
          anchorCommandId,
          original: originalPreparation,
          admittedAt,
          workspaces: captured.selections
            .filter((row) => row.selection.profile.provider === 'opencode')
            .map((row) => row.selection.profile.cwd),
          targets: captured.selections
            .filter((row) => row.selection.profile.provider === 'opencode')
            .map((row) => ({
              workspace: row.selection.profile.cwd,
              providerId: row.selection.providerId,
            })),
        })
      : undefined;
    if (prepared) cutoff = Math.min(cutoff, prepared.anchor.expiresAt);
    assertPreparation();
    const groups = new Map<string, ProviderModelProbeSnapshot | null>();
    const contexts = new Map<string, string>();
    const originalChecks: (() => void)[] = [];
    const probes: CreateTeamLaunchPreparationSnapshot['probes'] = [];
    let advanced = false;
    for (const row of captured.selections) {
      const first = captured.selections.find((candidate) => candidate.key === row.key)!;
      const commandId = this.probeCommand(input.preparationId, first.memberName);
      const expected = this.probeContext(input, first.memberName);
      let saved = groups.get(row.key);
      if (saved === undefined) {
        const original = this.original(input, first.memberName);
        const originalCurrent = captureOriginalCurrent(original, () =>
          this.original(input, first.memberName)
        );
        const historical = original?.selectionFingerprintKdf === undefined && original !== null;
        const selected = historical
          ? legacy?.selections.find((value) => value.memberName === first.memberName)
          : first;
        if (!selected) throw new TeamLaunchError('conflict', 'creation-probe-selection');
        const { profile, providerId, model, effort, context } = selected.selection;
        const originalInput = {
          commandId,
          profileId: profile.profileId,
          configRevision: profile.configRevision,
          providerId,
          modelId: model,
          context: original?.context ?? expected,
          ...(effort === undefined ? {} : { effort }),
          ...(context === undefined ? {} : { modelContext: context }),
        };
        contexts.set(row.key, originalInput.context);
        // Physical at entry, after an own write and in closing checks; nested ports between them
        // compare only in-process state (simple-owner-checks-plan.md).
        const sourceCurrent = boundaryCurrent(() => {
          checkInput();
          captured.assertCurrent();
          return true;
        });
        const assertOriginal = boundaryCheck(
          () => {
            assertPreparation();
            if (!sourceCurrent() || !originalCurrent())
              throw new TeamLaunchError('conflict', 'creation-original-changed');
          },
          () => {
            if (Date.now() >= cutoff) throw new TeamLaunchError('hold', 'creation-readiness-expired');
          }
        );
        boundaries.push(sourceCurrent, assertOriginal);
        if (original) {
          if (
            original.profileId !== profile.profileId ||
            original.configRevision !== profile.configRevision ||
            original.providerId !== providerId ||
            original.modelId !== model ||
            original.effort !== effort ||
            original.modelContext !== context
          )
            throw new TeamLaunchError('conflict', 'creation-probe-selection');
          assertOriginal();
          if (historical) this.options.management.admitTeamProbeProfile(profile);
          else await this.options.management.prepareProfileTarget(profile, assertOriginal);
          assertOriginal();
          const originProof = !historical && original.localModelReadinessOrigin
            ? await PreparedOpenCodeReadinessOrigin.prepare(original.localModelReadinessOrigin, profile,
                providerId, () => { assertOriginal(); return true; }, assertOriginal)
            : undefined;
          assertOriginal();
          // A full original read brackets the await. The fallback cannot allocate if the row disappears.
          const replay = () => {
            assertOriginal();
            return owner.startPrepared(
              originalInput,
              () => {
                try {
                  assertOriginal();
                  return true;
                } catch {
                  return false;
                }
              },
              undefined,
              undefined,
              bindPreparedReadinessOrigin(() => {
                throw new TeamLaunchError('hold', 'creation-original-missing');
              }, originProof)
            );
          };
          saved = replay();
          originalChecks.push(() => {
            replay();
          });
        } else saved = null;
        if (action === 'start' && !advanced && !saved && probes.every((probe) => probe.ok)) {
          if (!needsProtected) throw new TeamLaunchError('hold', 'creation-protected-profile');
          const protectedSelection = protectedCapture?.selections.find((value) => value === first);
          if (!protectedSelection) throw new TeamLaunchError('hold', 'creation-launcher-source');
          if (originalPreparation.anchor && !prepared)
            throw new TeamLaunchError('hold', 'creation-origin-required');
          const nativeOrigin =
            prepared && profile.provider === 'opencode'
              ? originalReadinessSubset(prepared.origin, profile.cwd, providerId)
              : undefined;
          const admit = async (
            groupCurrent: () => boolean,
            bindContext: (context: string) => void
          ) => {
            const assertGroup = boundaryCheck(
              () => {
                assertOriginal();
                if (!groupCurrent()) throw new TeamLaunchError('hold', 'creation-original-changed');
              },
              () => {
                if (Date.now() >= cutoff)
                  throw new TeamLaunchError('hold', 'creation-readiness-expired');
              }
            );
            boundaries.push(assertGroup);
            assertGroup();
            bindContext(expected);
            const bundle = await this.options.management.prepareTeamProbeAdmission(
              profile,
              originalInput,
              assertGroup,
              first.processOrigin,
              nativeOrigin ? nativeLocalReadinessPurpose : undefined,
              nativeOrigin,
              protectedSelection.launcherSource,
              prepared?.anchor.expiresAt ?? admittedAt + (profile.modelProbeTimeoutMs ?? 90000)
            );
            assertGroup();
            const scope =
              profile.provider === 'opencode'
                ? {
                    schemaVersion: 1 as const,
                    kind: 'create' as const,
                    actionDigest: runtimeDigest({
                      preparationId: input.preparationId,
                      draftDigest,
                    }),
                    selectionDigest: runtimeDigest(input),
                    sourceRevision: draftDigest,
                    rosterRevision: runtimeDigest(input.draft),
                    mechanismDigest: this.options.management.readinessMechanismDigest(
                      profile.profileId,
                      profile.configRevision
                    ),
                    workspace: profile.cwd,
                    cutoff:
                      prepared?.anchor.expiresAt ??
                      admittedAt + (profile.modelProbeTimeoutMs ?? 90000),
                    destinationKeys: captured.selections
                      .filter((candidate) => candidate.key === row.key)
                      .map((candidate) => runtimeDigest(candidate.memberName)),
                    ...(bundle.account?.hasAccount()
                      ? { accountDigest: bundle.account.digest }
                      : {}),
                  }
                : undefined;
            // The native lifetime retains its own claimed group, not the outer preparation-only anchor.
            // The probe run is its own operation (simple-owner-checks-plan.md): this guard is first checked
            // physically at the probe claim, its claim, spawn and result write are forced closing checks, and
            // it is not ended with this preparation, which would make every nested provider read physical.
            return owner.startPrepared(
              originalInput,
              boundaryCurrent(() => groupCurrent() && sourceCurrent()),
              prepared
                ? { anchor: prepared.anchor, ...(nativeOrigin ? { origin: nativeOrigin } : {}) }
                : undefined,
              scope,
              bundle.prepare
            );
          };
          saved =
            commandId === anchorCommandId
              ? await admit(ownedCurrent, bindAnchor)
              : await owner.prepareContextual(
                  commandId,
                  expected,
                  {
                    operation: 'create-model-group',
                    input,
                    profile,
                    processOrigin: first.processOrigin,
                    ...(readiness ? { origin: readiness.origin } : {}),
                  },
                  admit,
                  this.options.profile.owner
                );
          advanced = true;
        }
        groups.set(row.key, saved);
      }
      const { model, effort, context } = row.selection;
      probes.push({
        memberName: row.memberName,
        commandId,
        model,
        ...(effort === undefined ? {} : { effort }),
        ...(context === undefined ? {} : { context }),
        phase: saved?.phase ?? 'not-started',
        ok: !!saved?.ok && saved.phase === 'completed' && Date.now() < saved.expiresAt,
        expiresAt: saved?.expiresAt ?? 0,
      });
    }
    // The Host answer: a closing check that reuses no earlier verdict.
    withPhysicalChecks(() => {
      assertPreparation();
      captured.assertCurrent();
    });
    return {
      snapshot: {
        preparationId: input.preparationId,
        draftDigest,
        ready: probes.every((probe) => probe.ok),
        probes,
      },
      captured,
      contexts,
      assertOriginal() {
        assertPreparation();
        captured.assertCurrent();
        for (const check of originalChecks) check();
      },
    };
  };
  const prepare = async (ownedCurrent: () => boolean, bindAnchor: (context: string) => void) => {
    try {
      return await execute(ownedCurrent, bindAnchor);
    } finally {
      for (const boundary of boundaries) boundary.end();
    }
  };
  if (action === 'read')
    return prepare(
      () => {
        try {
          return anchorCurrent();
        } catch {
          return false;
        }
      },
      (context) => {
        if (originalAnchor && originalAnchor.context !== context)
          throw new TeamLaunchError('conflict', 'creation-probe-selection');
      }
    );
  return owner.prepareContextual(
    anchorCommandId,
    anchorContext,
    {
      operation: 'create-model-preparation',
      input,
      actor,
      templates,
      ...(readiness ? { origin: readiness.origin } : {}),
    },
    prepare,
    this.options.profile.owner
  );
}

export function createHostCreationMethods(options: {
  profile: Pick<TeamHostProfile, 'owner'>;
  registry: Pick<TeamRegistry, 'create' | 'lookup' | 'list'> | undefined;
  creationLaunch: CreationSelection['coordinator'] | undefined;
  isSealed(): boolean;
  assertWriter(): void;
  trackPreparation<T>(action: () => Promise<T>): Promise<T>;
}) {
  const { profile, registry, creationLaunch } = options;
  const registryMethods = createTeamRegistryMethods({
    select(raw) {
      if (options.isSealed()) throw new TeamOwnerError('hold');
      options.assertWriter();
      const input = parseRegistryEnvelope(raw);
      if (!registry || !equalFields(input.owner, profile.owner))
        throw new TeamOwnerError('forbidden');
      return { registry, commandId: input.commandId, payload: input.payload };
    },
  });

  const creationMethods = createTeamCreationMethods({
    trackPreparation: (action) => options.trackPreparation(action),
    select(raw, operation) {
      if (options.isSealed()) throw new TeamLaunchError('hold', 'sealed');
      options.assertWriter();
      const input = parseCreationEnvelope(raw, operation);
      if (!creationLaunch || !equalFields(input.owner, profile.owner))
        throw new TeamLaunchError('forbidden', 'creation-owner');
      return {
        coordinator: creationLaunch,
        commandId: input.commandId,
        payload: input.payload,
        ...(input.localModelReadinessOrigin
          ? { localModelReadinessOrigin: input.localModelReadinessOrigin }
          : {}),
        ...(input.localModelReadinessRemainingMs === undefined
          ? {}
          : { localModelReadinessRemainingMs: input.localModelReadinessRemainingMs }),
        ...(input.localModelReadinessCapture
          ? { localModelReadinessCapture: input.localModelReadinessCapture }
          : {}),
      };
    },
  });

  return { registryMethods, creationMethods };
}
