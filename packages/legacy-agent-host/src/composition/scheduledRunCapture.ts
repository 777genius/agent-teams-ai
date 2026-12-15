import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { TeamOwnerStore } from '../adapters/team/TeamOwnerStore.js';
import { runtimeDigest } from '../runtime/identity.js';
import {
  profileDigestIdentitySchema,
  sameProfileDigestPair,
  validProfileDigestPairs,
} from '../management/commandIdentity.js';
import { effectId } from '../team/identity.js';
import { RuntimeOwnerError } from '../runtime/contracts.js';
import { applyLaunchConfiguration } from './launchConfiguration.js';
import { capturedWorkspaceIdentity } from './capturedWorkspaceIdentity.js';
import {
  resolveCapturedRuntimeRecipe,
  resolveRuntimeRecipe,
  runtimeRecipeRawSelection,
} from './runtimeRecipe.js';
import { captureRuntimeExtraArgs } from './runtimeExtraArgs.js';
import { scheduledRunInputSchema } from './scheduledRunContracts.js';
import { runtimeSourceReferenceSchema } from './runtimeSourceContracts.js';
import { runtimeMemberProfileSchema } from './runtimeProfile.js';
import { RetainedRuntimeRecipeOriginal } from './RetainedRuntimeRecipeOriginal.js';
import { PreparedRuntimeProfileIdentity } from './PreparedRuntimeRecipeTemplates.js';
import {
  assertRuntimeTemplateIdentity,
  captureRuntimeTemplateIdentity,
  runtimeTemplateIdentitySchema,
} from './runtimeTemplateIdentity.js';
import type { RuntimeRecipeTemplateIdentity } from './runtimeRecipe.js';
import type { PreparedRuntimeRecipeTemplates } from './PreparedRuntimeRecipeTemplates.js';
import type { HostedTeam } from './MemberEntry.js';
import type { TeamHostProfile } from './TeamHost.js';
import type { ScheduledRunInput } from './scheduledRunContracts.js';
import type { RuntimeRecipeSources } from './runtimeSourceContracts.js';
import type { RuntimeMemberProfile } from './runtimeProfile.js';
import type { OpenConfig } from '@agent-teams/provider-session-contracts';
import type { RuntimeBinding } from '../runtime/contracts.js';
import type { SecretFingerprintKdf } from '../management/secretFingerprint.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import type {
  captureRecipeLauncherSourceSelection,
  RuntimeLauncherSourceOriginal,
} from './captureRuntimeProcessOrigin.js';

const hash = z.string().regex(/^[a-f0-9]{64}$/u);
export const scheduledRunCaptureSchema = z
  .object({
    schemaVersion: z.literal(1),
    input: scheduledRunInputSchema,
    templateIdentity: runtimeTemplateIdentitySchema.optional(),
    teamScope: hash,
    memberId: z.string().min(1).max(256),
    authorityRevision: z.number().int().positive(),
    source: runtimeSourceReferenceSchema.optional(),
    recipeDigest: hash,
    recipeIdentity: profileDigestIdentitySchema.optional(),
    workspaceIdentity: hash,
    capturedAt: z.string().datetime(),
  })
  .strict()
  .refine(validProfileDigestPairs);
export type ScheduledRunCapture = z.infer<typeof scheduledRunCaptureSchema>;
export interface ScheduledRunSelection {
  team: HostedTeam;
  capture: ScheduledRunCapture;
  store: TeamOwnerStore;
  binding: RuntimeBinding;
  config: OpenConfig;
  assertOriginal(): void;
}
export interface ScheduledRunPreparationPorts {
  captureClaudeConnection?(reference: import('../management/claudeConnection.js').ClaudeConnectionReference):
    import('../management/claudeConnection.js').PreparedClaudeConnection | undefined;
  captureRuntimeTransport?(reference: import('../management/runtimeTransport.js').RuntimeTransportReference | undefined):
    import('../management/runtimeTransport.js').PreparedRuntimeTransport | undefined;
  captureFingerprintIdentity(
    descriptor?: Readonly<SecretFingerprintKdf>
  ): CapturedHostFingerprintIdentity;
  prepareTemplates?(
    providers: readonly RuntimeMemberProfile['provider'][],
    assertPreparingCurrent: () => void,
    originalDescriptor?: Readonly<SecretFingerprintKdf>
  ): Promise<PreparedRuntimeRecipeTemplates | undefined>;
  captureTemplates?(): PreparedRuntimeRecipeTemplates | undefined;
  sources?: RuntimeRecipeSources;
}
export interface ScheduledRunTransportOriginal {
  readonly kind: 'fresh' | 'retained' | 'terminal';
  readonly provider: 'claude' | 'codex';
  readonly projectPath: string;
  readonly memberId?: string;
  readonly source?: z.infer<typeof runtimeSourceReferenceSchema>;
}

/** Read the same fresh roster/raw-slot preconditions without creating a target, Header or proof. */
export function readFreshScheduledRunTransportOriginal(
  profile: TeamHostProfile, team: HostedTeam, input: ScheduledRunInput
): ScheduledRunTransportOriginal {
  const roster = team.connection.readRoster();
  const leads = roster.members.filter(member => member.role === 'lead');
  if (roster.revision !== input.expectedRosterRevision || leads.length !== 1 ||
      !roster.savedSettings || roster.savedSettings.cwd !== input.config.cwd)
    throw new RuntimeOwnerError('conflict');
  const memberId = leads[0]!.memberId;
  const raw = runtimeRecipeRawSelection(profile.runtime, team.definition.scope.teamId,
    memberId, input.config.providerId ?? 'anthropic');
  if (raw.recipe.provider === 'opencode') throw new RuntimeOwnerError('invalid');
  return { kind: 'fresh', provider: raw.recipe.provider, memberId, projectPath: input.config.cwd };
}

export interface PreparedScheduledRun {
  readonly capture: ScheduledRunCapture;
  readonly profile: RuntimeMemberProfile;
  readonly recipeIdentity: PreparedRuntimeProfileIdentity;
  readonly identity: CapturedHostFingerprintIdentity;
  readonly launcherSource: RuntimeLauncherSourceOriginal;
  readonly templates?: RuntimeRecipeTemplateIdentity;
  assertCurrent(): void;
}
const locator = (runId: string) => `scheduled-runs/${runtimeDigest(runId)}.json`;
function held(): never {
  throw new RuntimeOwnerError('hold');
}

export function readScheduledRunCapture(
  store: TeamOwnerStore,
  runId: string
): ScheduledRunCapture | undefined {
  try {
    const stat = lstatSync(join(store.directory, locator(runId)));
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 512 * 1024)
      throw new RuntimeOwnerError('hold');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
  const saved = scheduledRunCaptureSchema.parse(store.read(locator(runId)));
  if (saved.input.runId !== runId) throw new RuntimeOwnerError('conflict');
  return saved;
}

/** Algorithm selection comes only from the complete original capture, never a missing private proof. */
export function scheduledRunFingerprintDescriptor(
  capture: ScheduledRunCapture
): Readonly<SecretFingerprintKdf> | undefined {
  const original = scheduledRunCaptureSchema.parse(capture);
  const recipe = original.recipeIdentity?.fingerprintKdf,
    template = original.templateIdentity?.fingerprintKdf;
  if (recipe && template && !isDeepStrictEqual(recipe, template)) held();
  return recipe ?? template;
}

/** Actual original observation only: no material derivation, history initialization or Header creation. */
export function observeScheduledRunOriginal(options: {
  profile: TeamHostProfile;
  team: HostedTeam;
  store: TeamOwnerStore;
  capture: ScheduledRunCapture;
  captureFingerprintIdentity: ScheduledRunPreparationPorts['captureFingerprintIdentity'];
  assertWriter(): void;
  observeHeader?: boolean;
}): () => void {
  const { profile, team, store } = options,
    original = structuredClone(options.capture);
  const owner = team.owner,
    principal = profile.principalId,
    scope = structuredClone(team.definition.scope);
  let lost = false,
    header: CapturedHostFingerprintIdentity | undefined;
  const check = () => {
    if (lost) held();
    try {
      options.assertWriter();
      if (
        team.owner !== owner ||
        profile.principalId !== principal ||
        !isDeepStrictEqual(team.definition.scope, scope) ||
        original.teamScope !== runtimeDigest(scope) ||
        !isDeepStrictEqual(options.capture, original) ||
        !isDeepStrictEqual(readScheduledRunCapture(store, original.input.runId), original)
      )
        held();
      header?.assertCurrent();
    } catch (error) {
      lost = true;
      throw error;
    }
  };
  check();
  const descriptor = scheduledRunFingerprintDescriptor(original);
  if (descriptor && options.observeHeader !== false)
    header = options.captureFingerprintIdentity(descriptor);
  check();
  return check;
}

/** Capture the raw slot/source before the owning ActiveRun's first await. */
export function captureScheduledRun(
  options: ScheduledRunPreparationPorts & {
    profile: TeamHostProfile;
    team: HostedTeam;
    input: ScheduledRunInput;
    store: TeamOwnerStore;
    captureLauncherSource: typeof captureRecipeLauncherSourceSelection;
    assertPreparingCurrent(): void;
  }
): {
  readonly original: ScheduledRunCapture | undefined;
  prepare(): Promise<PreparedScheduledRun>;
} {
  const { profile, team, input } = options;
  return team.owner.withLaunchAuthority(profile.principalId, 'control', (authorityRevision) => {
    const { store } = options;
    const prior = readScheduledRunCapture(store, input.runId);
    if (prior) {
      if (
        runtimeDigest(prior.input) !== runtimeDigest(input) ||
        prior.teamScope !== runtimeDigest(team.definition.scope)
      )
        throw new RuntimeOwnerError('conflict');
    }
    const roster = team.connection.readRoster(),
      leads = roster.members.filter((member) => member.role === 'lead');
    if (
      !prior &&
      (roster.revision !== input.expectedRosterRevision ||
        leads.length !== 1 ||
        !roster.savedSettings ||
        roster.savedSettings.cwd !== input.config.cwd)
    )
      throw new RuntimeOwnerError('conflict');
    const memberId = prior?.memberId ?? leads[0]!.memberId;
    const originalInput = structuredClone(input),
      scope = structuredClone(team.definition.scope);
    const owner = team.owner,
      principal = profile.principalId,
      ownerProfile = structuredClone(profile.owner);
    const workspaceIdentity =
      prior?.workspaceIdentity ?? capturedWorkspaceIdentity(input.config.cwd);
    const raw = runtimeRecipeRawSelection(
      profile.runtime,
      scope.teamId,
      memberId,
      input.config.providerId ?? 'anthropic'
    );
    if (prior?.templateIdentity && !raw.usesTemplate) held();
    const sources = options.sources;
    const source =
      sources &&
      (sources.captureRecipeSelection ?? held()).call(sources, {
        slot: raw.slot,
        scope: { teamId: scope.teamId, projectId: scope.projectId, workspaceId: scope.workspaceId },
        projectPath: input.config.cwd,
        selection: prior
          ? prior.source
            ? { kind: 'reference', reference: prior.source }
            : { kind: 'absent' }
          : { kind: 'current' },
      });
    if (
      (prior?.source && !source) ||
      (source && prior && !isDeepStrictEqual(source.reference, prior.source))
    )
      held();
    const originalPrior = prior && structuredClone(prior);
    let expected = originalPrior,
      lost = false,
      preparing = true,
      started = false;
    let header: CapturedHostFingerprintIdentity | undefined, stableSource: (() => void) | undefined;
    let qualifiedRecipe: PreparedRuntimeProfileIdentity | undefined;
    const assertOriginal = () => {
      if (lost) held();
      try {
        if (
          profile.principalId !== principal ||
          team.owner !== owner ||
          options.sources !== sources ||
          !isDeepStrictEqual(profile.owner, ownerProfile) ||
          !isDeepStrictEqual(team.definition.scope, scope) ||
          !isDeepStrictEqual(input, originalInput) ||
          !isDeepStrictEqual(prior, originalPrior) ||
          capturedWorkspaceIdentity(originalInput.config.cwd) !== workspaceIdentity ||
          !isDeepStrictEqual(
            runtimeRecipeRawSelection(
              profile.runtime,
              scope.teamId,
              memberId,
              originalInput.config.providerId ?? 'anthropic'
            ),
            raw
          ) ||
          !isDeepStrictEqual(readScheduledRunCapture(store, originalInput.runId), expected)
        )
          held();
        if (preparing) source?.assertCurrent();
        header?.assertCurrent();
        stableSource?.();
      } catch (error) {
        lost = true;
        throw error;
      }
    };
    const assertPreparing = () => {
      options.assertPreparingCurrent();
      assertOriginal();
      owner.withLaunchAuthority(principal, 'control', (revision) => {
        if (revision !== authorityRevision || (prior && revision !== prior.authorityRevision))
          held();
        if (!prior && !isDeepStrictEqual(team.connection.readRoster(), roster)) held();
      });
      if (preparing) source?.assertCurrent();
      options.assertPreparingCurrent();
    };
    assertPreparing();
    const launcherSource = options.captureLauncherSource({
      profile,
      sources,
      reference: source?.reference,
      ...(source ? { original: source } : {}),
      scope,
      projectPath: originalInput.config.cwd,
      teamId: scope.teamId,
      memberId,
      provider: raw.recipe.provider,
      assertOriginal,
      assertQualified: () => {
        if (!qualifiedRecipe) held();
        qualifiedRecipe.assertCurrent();
      },
    });
    return Object.freeze({
      original: prior,
      async prepare(): Promise<PreparedScheduledRun> {
        if (started) held();
        started = true;
        assertPreparing();
        // A marked original pins its physical Header before any template/source/material await.
        const descriptor = prior && scheduledRunFingerprintDescriptor(prior);
        const originalHeader = options.captureFingerprintIdentity(descriptor);
        header = originalHeader;
        assertPreparing();
        let templates: RuntimeRecipeTemplateIdentity | undefined;
        if (raw.usesTemplate) {
          if (prior && !prior.templateIdentity) {
            templates = RetainedRuntimeRecipeOriginal.capture({
              teamId: scope.teamId,
              memberIds: [memberId],
              original: prior,
              readOriginal: () => readScheduledRunCapture(store, originalInput.runId),
              assertCurrent: assertOriginal,
            });
          } else {
            templates = options.prepareTemplates
              ? await options.prepareTemplates([raw.recipe.provider], assertPreparing, descriptor)
              : options.captureTemplates?.();
            assertPreparing();
            if (!templates) held();
            if (prior) assertRuntimeTemplateIdentity(prior.templateIdentity, templates);
          }
        }
        const recipe = resolveRuntimeRecipe(
          profile.runtime,
          scope.teamId,
          memberId,
          originalInput.config.providerId ?? 'anthropic',
          false,
          templates
        );
        let selected = recipe;
        if (source && sources) {
          const work = (sources.prepareRecipeSelection ?? held()).call(
            sources,
            source,
            assertPreparing
          );
          try {
            stableSource = (await work.result).assertCurrent;
          } finally {
            if (!(await work.settlement).confirmed) held();
          }
          assertPreparing();
          selected = (sources.resolvePreparedRecipe ?? held()).call(sources, source, recipe);
        }
        const identity = await PreparedRuntimeProfileIdentity.prepare({
          profile: recipe,
          identity: originalHeader,
          assertCurrent: assertOriginal,
          assertPreparationCurrent: assertPreparing,
        });
        assertPreparing();
        qualifiedRecipe = identity;
        if (
          prior &&
          (prior.recipeIdentity
            ? !sameProfileDigestPair(
                identity.digest(recipe),
                identity.identity,
                prior.recipeDigest,
                prior.recipeIdentity
              )
            : runtimeDigest(recipe) !== prior.recipeDigest)
        )
          held();
        const templateIdentity = captureRuntimeTemplateIdentity(templates);
        const reference = source?.reference;
        // Compile the same schema order that readback uses for the configuration revision.
        const capture: ScheduledRunCapture = prior ?? scheduledRunCaptureSchema.parse({
          schemaVersion: 1,
          input: originalInput,
          teamScope: runtimeDigest(scope),
          memberId,
          authorityRevision,
          ...(templateIdentity ? { templateIdentity } : {}),
          ...(reference ? { source: reference } : {}),
          recipeDigest: identity.digest(recipe),
          recipeIdentity: structuredClone(identity.identity),
          workspaceIdentity,
          capturedAt: new Date().toISOString(),
        });
        const effective = compileScheduledRunProfile(profile, team, capture, selected);
        if (!prior) {
          if (Buffer.byteLength(JSON.stringify(capture, null, 2) + '\n') > 512 * 1024)
            throw new RuntimeOwnerError('invalid');
          owner.withLaunchAuthority(principal, 'control', (revision) => {
            assertPreparing();
            if (revision !== authorityRevision) held();
            try {
              store.write(locator(originalInput.runId), capture);
              const readback = readScheduledRunCapture(store, originalInput.runId);
              if (!isDeepStrictEqual(readback, capture)) held();
              expected = structuredClone(capture);
            } catch (error) {
              lost = true;
              throw error;
            }
            assertPreparing();
          });
        }
        preparing = false; // Only the accepted original source survives a later current-pointer selection.
        assertOriginal();
        const originalEffective = structuredClone(effective),
          accepted = structuredClone(capture);
        const check = () => {
          assertOriginal();
          identity.assertCurrent();
          if (
            !isDeepStrictEqual(effective, originalEffective) ||
            !isDeepStrictEqual(capture, accepted)
          )
            held();
        };
        check();
        return Object.freeze({
          capture,
          profile: effective,
          recipeIdentity: identity,
          identity: originalHeader,
          launcherSource,
          ...(templates ? { templates } : {}),
          assertCurrent: check,
        });
      },
    });
  });
}

/** Markerless compatibility is confined to the actual original immutable run file. */
export function captureScheduledRunTemplates(
  profile: TeamHostProfile,
  team: HostedTeam,
  capture: ScheduledRunCapture,
  templates?: RuntimeRecipeTemplateIdentity
): RuntimeRecipeTemplateIdentity | undefined {
  if (capture.templateIdentity) {
    assertRuntimeTemplateIdentity(capture.templateIdentity, templates);
    return templates;
  }
  if (RetainedRuntimeRecipeOriginal.is(templates)) {
    templates.assertOriginal(capture);
    return templates;
  }
  const store = new TeamOwnerStore(profile.owner.storageRoot, team.definition.binding.teamName);
  const original = readScheduledRunCapture(store, capture.input.runId);
  if (!original) return templates; // A fresh exact-member capture has no template identity.
  return RetainedRuntimeRecipeOriginal.capture({
    teamId: team.definition.binding.teamId,
    memberIds: [capture.memberId],
    original: capture,
    readOriginal: () => readScheduledRunCapture(store, capture.input.runId),
    assertCurrent: () => {
      if (capture.teamScope !== runtimeDigest(team.definition.scope))
        throw new RuntimeOwnerError('hold');
    },
  });
}

/** Original descriptor/template and retained source only; current selection never repairs a run. */
export function scheduledRunProfile(
  profile: TeamHostProfile,
  team: HostedTeam,
  capture: ScheduledRunCapture,
  sources?: RuntimeRecipeSources,
  templates?: RuntimeRecipeTemplateIdentity,
  prepared?: PreparedRuntimeProfileIdentity
): RuntimeMemberProfile {
  scheduledRunCaptureSchema.parse(capture);
  const { input } = capture,
    choice = input.config;
  const store = new TeamOwnerStore(profile.owner.storageRoot, team.definition.binding.teamName);
  if (!isDeepStrictEqual(readScheduledRunCapture(store, input.runId), capture)) held();
  if (
    capture.teamScope !== runtimeDigest(team.definition.scope) ||
    capture.workspaceIdentity !== capturedWorkspaceIdentity(choice.cwd)
  )
    throw new RuntimeOwnerError('hold');
  const identity = captureScheduledRunTemplates(profile, team, capture, templates);
  const base = resolveRuntimeRecipe(
    profile.runtime,
    team.definition.binding.teamId,
    capture.memberId,
    choice.providerId ?? 'anthropic',
    false,
    identity
  );
  if (capture.recipeIdentity) {
    if (
      !PreparedRuntimeProfileIdentity.is(prepared) ||
      !sameProfileDigestPair(
        prepared.digest(base),
        prepared.identity,
        capture.recipeDigest,
        capture.recipeIdentity
      )
    )
      held();
  } else {
    if (runtimeDigest(base) !== capture.recipeDigest) held();
  }
  const selected = resolveCapturedRuntimeRecipe(
    base,
    capture.source,
    team.definition.scope,
    choice.cwd,
    sources
  );
  return compileScheduledRunProfile(profile, team, capture, selected);
}

function compileScheduledRunProfile(
  profile: TeamHostProfile,
  team: HostedTeam,
  capture: ScheduledRunCapture,
  original: RuntimeMemberProfile
): RuntimeMemberProfile {
  const { input } = capture,
    choice = input.config;
  let selected = original;
  if (selected.provider === 'opencode') throw new RuntimeOwnerError('invalid');
  if (
    selected.provider === 'codex' &&
    (input.maxTurns !== undefined ||
      input.maxBudgetUsd !== undefined ||
      choice.allowedTools?.length ||
      choice.disallowedTools?.length ||
      (choice.providerBackendId && !['auto', 'codex-native'].includes(choice.providerBackendId)))
  )
    throw new RuntimeOwnerError('invalid'); // The pinned native API does not implement these legacy flags.
  selected = applyLaunchConfiguration(
    { ...selected, cwd: choice.cwd },
    {
      ...(choice.model ? { model: choice.model } : {}),
      ...(choice.effort ? { effort: choice.effort } : {}),
      ...(choice.resolvedFastMode === undefined ? {} : { fastMode: choice.resolvedFastMode }),
      permissions: choice.skipPermissions === false ? 'manual' : 'bypass',
    }
  );
  if (selected.provider === 'claude') {
    const extra = [
      ...(input.maxTurns === undefined ? [] : ['--max-turns', String(input.maxTurns)]),
      ...(input.maxBudgetUsd === undefined ? [] : ['--max-budget-usd', String(input.maxBudgetUsd)]),
    ];
    selected = captureRuntimeExtraArgs(
      [
        {
          ...selected,
          extraArgs: [...(selected.extraArgs ?? []), ...extra],
          ...(choice.allowedTools?.length ? { autoAllowedTools: [...choice.allowedTools] } : {}),
        },
      ],
      undefined
    )[0]!;
  }
  const runtime = scheduledRunIdentity(profile, team, capture);
  return runtimeMemberProfileSchema.parse({
    ...selected,
    sessionId: runtime.config.sessionId,
    configRevision: runtime.config.configRevision,
    generation: 0,
  });
}

export function scheduledRunIdentity(
  profile: TeamHostProfile,
  team: HostedTeam,
  capture: ScheduledRunCapture
) {
  const binding: RuntimeBinding = {
    backendId: team.definition.binding.backendId,
    teamId: team.definition.binding.teamId,
    runId: 'scheduled-standalone',
    memberId: effectId('scheduled-member', capture.input.scheduleId),
    generation: capture.input.runId,
  };
  const config: OpenConfig = {
    tenantId: profile.owner.ownerId,
    projectId: team.definition.scope.projectId,
    sessionId: effectId('scheduled-session', binding.teamId, capture.input.runId),
    generation: 0,
    configRevision: `scheduled-${runtimeDigest(capture)}`,
    requiredCapabilities:
      capture.input.config.providerId === 'codex' ? ['text', 'tools'] : ['session.conversation'],
  };
  return { binding, config };
}
