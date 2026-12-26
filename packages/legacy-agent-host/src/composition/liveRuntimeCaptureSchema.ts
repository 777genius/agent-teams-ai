import { attachRuntimeSourceOriginal } from './observeRuntimeMemberMetadata.js';
import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { TeamOwnerStore } from '../adapters/team/TeamOwnerStore.js';
import { FileTeamRuntimeBindings } from '../adapters/team/FileTeamRuntimeBindings.js';
import { TeamLaunchError } from '../team-launch/contracts.js';
import {
  liveRosterSegment,
  liveRosterValidationRecord,
  validateLiveRosterLaunch,
} from '../team-launch/liveRosterMembership.js';
import { validateLaunchRecord } from '../team-launch/validateLaunchRecord.js';
import { runtimeDigest, normalizeBinding } from '../runtime/identity.js';
import { effectId } from '../team/identity.js';
import { sameProfileDigestPair } from '../management/commandIdentity.js';
import { RetainedRuntimeRecipeOriginal } from './RetainedRuntimeRecipeOriginal.js';
import { runtimeRecipeRawSelection } from './runtimeRecipe.js';
import { applyLaunchConfiguration, selectedLaunchConfiguration } from './launchConfiguration.js';
import { validateCapturedRuntimeMcpRecipe } from './capturedRuntimeMcpRecipes.js';
import type { TeamLaunchRecord } from '../team-launch/contracts.js';
import type { TeamHostProfile } from './TeamHost.js';
import type {
  HostedTeam,
  MemberEntry,
  MemberProfileOriginal,
  RuntimeMemberObservation,
  RuntimeMemberOriginal,
  RuntimeMemberPreparation,
} from './MemberEntry.js';
import type { RuntimeRecipeSources } from './runtimeSourceContracts.js';
import type { RuntimeMemberProfile } from './runtimeProfile.js';
import type { SecretFingerprintKdf } from '../management/secretFingerprint.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import type {
  PrepareRuntimeRecipeTemplates,
  PreparedRuntimeRecipeTemplates,
} from './PreparedRuntimeRecipeTemplates.js';

const held = (reason = 'live-roster-capture'): never => {
  throw new TeamLaunchError('hold', reason);
};

import { isAbsolute } from 'node:path';
import { z } from 'zod';
import {
  profileDigestIdentitySchema,
  validProfileDigestPairs,
} from '../management/commandIdentity.js';
import { memberSettingsSchema, savedTeamSettingsSchema } from '../team/rosterSchema.js';
import { liveExpectedMemberSchema } from '../team-launch/liveRosterMembership.js';
import {
  launchWorktreePlanSchema,
  ownedWorktreeBindingSchema,
} from '../team-launch/worktreeSchema.js';
import { runtimeSourceReferenceSchema } from './runtimeSourceContracts.js';
import { capturedRuntimeMcpReferencesSchema } from './capturedRuntimeMcpReferences.js';
import { runtimeTemplateIdentitySchema } from './runtimeTemplateIdentity.js';

/** Pure retained live-capture shapes shared by compilation and original process admission. */
const id = z
  .string()
  .min(1)
  .max(256)
  .refine((value) => !/[\0\r\n]/u.test(value));
const hash = z.string().regex(/^[a-f0-9]{64}$/u);
const path = z
  .string()
  .min(1)
  .max(8192)
  .refine((value) => isAbsolute(value) && !/[\0\r\n]/u.test(value));
const captureSeedSchema = z
  .object({
    schemaVersion: z.literal(1),
    commandId: id,
    requestDigest: hash,
    sourceCaptureDigest: hash,
    templateIdentity: runtimeTemplateIdentitySchema.optional(),
    expectedRevision: hash,
    launchId: id,
    sourceCwd: path,
    savedSettings: savedTeamSettingsSchema,
    leadProvider: z.enum(['anthropic', 'codex', 'opencode']),
    member: z
      .object({ memberId: id, name: id, role: z.literal('member'), settings: memberSettingsSchema })
      .strict(),
    sourceReference: runtimeSourceReferenceSchema.optional(),
    templateDigest: hash,
    templateDigestIdentity: profileDigestIdentitySchema.optional(),
    previous: liveExpectedMemberSchema.nullable(),
  })
  .strict();
export const liveRuntimeCaptureSeedSchema = captureSeedSchema.refine(validProfileDigestPairs);
export const liveRuntimeCaptureSchema = captureSeedSchema
  .extend({
    workspace: path,
    worktree: z
      .object({ plan: launchWorktreePlanSchema, binding: ownedWorktreeBindingSchema })
      .strict()
      .optional(),
    mcpRecipeReference: capturedRuntimeMcpReferencesSchema.element,
    recipeDigest: hash,
    recipeIdentity: profileDigestIdentitySchema.optional(),
    configurationDigest: hash,
    configurationIdentity: profileDigestIdentitySchema.optional(),
    runtimeGeneration: z.number().int().positive(),
  })
  .strict()
  .refine(validProfileDigestPairs);
export type LiveRuntimeCapture = z.infer<typeof liveRuntimeCaptureSchema>;
export type LiveRuntimeCaptureSeed = z.infer<typeof liveRuntimeCaptureSeedSchema>;

export interface LiveRuntimePreparationInput {
  options: LiveRuntimeObservationOptions;
  original: ReturnType<typeof retainedLiveCaptures>[number];
  observation: RuntimeMemberObservation;
  readOriginal(): MemberProfileOriginal;
  assertStable(): void;
  descriptor: Readonly<SecretFingerprintKdf> | undefined;
  header: CapturedHostFingerprintIdentity | undefined;
  assertPreparationCurrent(): void;
}
interface LiveRuntimeObservationPorts {
  hostedTeam: typeof import('./nativeMemberRuntimeCapture.js').liveRosterHostedTeam;
  compileProfile: typeof import('./nativeMemberRuntimeCapture.js').compileLiveProfile;
  prepare(input: LiveRuntimePreparationInput): Promise<MemberEntry>;
}

/** Validate original Team/launch joins before consulting any current private source recipe. */
export function retainedLiveCaptures(profile: TeamHostProfile, team: HostedTeam) {
  const store = new TeamOwnerStore(profile.owner.storageRoot, team.definition.binding.teamName, {
    createNamespace: false,
  });
  const launchId = team.launchId ?? team.definition.scope.runId;
  const name = `launches/${runtimeDigest(launchId)}.json`;
  let stat;
  try {
    stat = lstatSync(join(store.directory, name));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024 * 1024)
    return held('live-roster-record');
  const record = store.read<TeamLaunchRecord>(name);
  if (
    !record ||
    record.definition.launchId !== launchId ||
    record.fingerprint !== runtimeDigest(record.definition)
  )
    return held('live-roster-record');
  // The projection validates nonempty history in this same synchronous parse.
  // Keep its early-return cases subject to the existing structural validator.
  if (!record.liveMembership?.length) validateLiveRosterLaunch(record);
  validateLaunchRecord(
    liveRosterValidationRecord(record),
    record.fingerprint,
    record.definition.members.length
  );
  if (!record.liveMembership?.length) return [];
  const receipts = team.owner.nativeRoster.liveMembership().retained(profile.principalId);
  return record.liveMembership.flatMap((row) => {
    const receipt = receipts.find((value) => value.commandId === row.intent.commandId);
    const original = receipt?.liveMembership;
    if (
      !receipt ||
      !original ||
      receipt.fingerprint !== row.intent.originalFingerprint ||
      receipt.principalId !== row.intent.principalId ||
      original.authorityRevision !== row.intent.authorityRevision ||
      original.requestDigest !== row.intent.requestDigest ||
      original.launchId !== launchId ||
      original.sourceCaptureDigest !== row.intent.sourceCaptureDigest ||
      original.sourceCaptureDigest !== runtimeDigest(team.capture ?? null) ||
      original.input.expectedRevision !== row.intent.expectedRevision ||
      original.cutoff !== row.intent.cutoff ||
      original.hostIncarnation !== row.intent.hostIncarnation ||
      original.delta.targetId !== row.intent.memberId ||
      original.delta.kind !== row.intent.kind
    )
      return held('live-roster-receipt');
    if (
      ['selected', 'removed', 'compensated'].includes(row.phase) &&
      (!original.publication ||
        row.rosterRevision !==
          (row.phase === 'compensated'
            ? original.compensation?.afterRevision
            : original.publication.afterRevision))
    )
      return held('live-roster-publication');
    if (row.phase === 'selected' && original.compensation)
      return held('live-roster-compensation-pending');
    if (!row.capture) return [];
    liveRuntimeCaptureSchema.parse(row.capture);
    const capture = row.capture as LiveRuntimeCapture;
    if (
      capture.commandId !== row.intent.commandId ||
      capture.requestDigest !== original.requestDigest ||
      capture.expectedRevision !== original.input.expectedRevision ||
      capture.member.memberId !== row.intent.memberId ||
      !sameProfileDigestPair(
        capture.configurationDigest,
        capture.configurationIdentity,
        row.selected?.baseConfigurationDigest,
        row.selected?.baseConfigurationIdentity
      ) ||
      (original.capture && original.capture.captureDigest !== row.captureDigest)
    )
      return held('live-roster-capture');
    return [
      {
        row,
        receipt,
        capture,
        // A captured target has no published membership segment until selection completes.
        current:
          row.selected?.binding && ['selected', 'removed', 'compensated'].includes(row.phase)
            ? (liveRosterSegment(record, row.selected.binding)?.member ?? row.selected)
            : undefined,
      },
    ];
  });
}

/** A historical seed is confined to its actual complete capture and the existing Team/launch joins. */
export function retainedLiveRuntimeTemplates(
  profile: TeamHostProfile,
  team: HostedTeam,
  capture: LiveRuntimeCapture
): RetainedRuntimeRecipeOriginal {
  return RetainedRuntimeRecipeOriginal.capture({
    teamId: team.definition.binding.teamId,
    memberIds: [capture.member.memberId],
    original: capture,
    readOriginal: () => {
      const retained = retainedLiveCaptures(profile, team).find(
        (value) => value.capture.commandId === capture.commandId
      );
      if (!retained) return held('live-roster-receipt');
      return retained.capture;
    },
    assertCurrent: () => {
      if (
        capture.launchId !== (team.launchId ?? team.definition.scope.runId) ||
        capture.sourceCaptureDigest !== runtimeDigest(team.capture ?? null)
      )
        return held();
    },
  });
}

export function validateRetainedLiveRuntimeEntries(
  profile: TeamHostProfile,
  team: HostedTeam
): void {
  retainedLiveCaptures(profile, team);
}

export interface LiveRuntimeObservationOptions {
  profile: TeamHostProfile;
  team: HostedTeam;
  sources?: RuntimeRecipeSources;
  assertCurrent(): void;
  captureFingerprintIdentity(
    descriptor?: Readonly<SecretFingerprintKdf>
  ): CapturedHostFingerprintIdentity;
  prepareTemplates?: PrepareRuntimeRecipeTemplates;
  captureTemplates?(): PreparedRuntimeRecipeTemplates | undefined;
}

/** Metadata-only cold recovery. Pending capture/continuation never becomes a new probe, claim or open. */
export function restoreLiveRuntimeOriginals(
  options: LiveRuntimeObservationOptions,
  ports: LiveRuntimeObservationPorts
): RuntimeMemberPreparation[] {
  return retainedLiveCaptures(options.profile, options.team)
    .filter(({ row }) => ['selected', 'compensated'].includes(row.phase))
    .map((row) => observeLiveRuntimeEntry(options, row, ports));
}

interface LiveConfigurationProjection {
  raw?: ReturnType<typeof runtimeRecipeRawSelection> | undefined;
  nativeGeneration?: 'v2' | undefined;
  configuration?: RuntimeMemberObservation['configuration'];
  assertConfiguration?: (() => void) | undefined;
}

function observeLiveRuntimeEntry(
  options: LiveRuntimeObservationOptions,
  original: ReturnType<typeof retainedLiveCaptures>[number],
  ports: LiveRuntimeObservationPorts
): RuntimeMemberPreparation {
  const { profile, team } = options,
    { row, receipt, capture } = original;
  const initial = receipt.liveMembership.selection;
  if (!initial || !row.selected?.binding) return held('live-roster-selection');
  const owner = team.owner,
    scope = structuredClone(team.definition.scope),
    sourceCapture = structuredClone(team.capture);
  const target = ports.hostedTeam(team, capture.member, initial, receipt.revision);
  // Restart and Resume move this wrapper's own delivery; readOriginal proves that selection.
  const targetDefinition = () => ({
    ...target.definition,
    members: target.definition.members.map(
      ({ delivery: _delivery, launchPolicy: _launchPolicy, ...member }) => member
    ),
  });
  const definition = structuredClone(targetDefinition());
  const store = new TeamOwnerStore(profile.owner.storageRoot, team.definition.binding.teamName, {
    createNamespace: false,
  });
  let lost = false;
  const stable = () => {
    if (lost) return held();
    try {
      options.assertCurrent();
      const retained = retainedLiveCaptures(profile, team).find(
        (value) => value.capture.commandId === capture.commandId
      );
      if (
        team.owner !== owner ||
        target.owner !== owner ||
        !isDeepStrictEqual(targetDefinition(), definition) ||
        !isDeepStrictEqual(team.definition.scope, scope) ||
        !isDeepStrictEqual(team.capture, sourceCapture) ||
        !retained ||
        !isDeepStrictEqual(retained.capture, capture) ||
        !isDeepStrictEqual(retained.row.intent, row.intent) ||
        !isDeepStrictEqual(retained.row.selected, row.selected) ||
        retained.receipt.fingerprint !== receipt.fingerprint ||
        !isDeepStrictEqual(retained.receipt.liveMembership.selection, initial)
      )
        return held();
    } catch (error) {
      lost = true;
      throw error;
    }
  };
  const readOriginal = (): MemberProfileOriginal => {
    stable();
    return owner.withLaunchAuthority(profile.principalId, 'read', (_revision, original) =>
      new FileTeamRuntimeBindings(original).profileOriginal(initial.delivery)
    );
  };
  /** The selected configuration projection; a failure only withholds what is not yet projected. */
  const projectConfiguration = (
    observed: MemberProfileOriginal,
    providerId: Parameters<typeof runtimeRecipeRawSelection>[3]
  ) => {
    const projected: LiveConfigurationProjection = {};
    try {
      const raw = runtimeRecipeRawSelection(
        profile.runtime,
        scope.teamId,
        capture.member.memberId,
        providerId,
        true
      );
      projected.raw = raw;
      if (raw.recipe.provider === 'opencode')
        projected.nativeGeneration = raw.recipe.nativeGeneration;
      const project = (recipe: RuntimeMemberProfile) => {
        const base = ports.compileProfile(team, capture, recipe).profile;
        return selectedLaunchConfiguration(
          observed.selection?.configuration === undefined
            ? base
            : applyLaunchConfiguration(base, observed.selection.configuration)
        );
      };
      if (!capture.sourceReference) projected.configuration = project(raw.recipe);
      else {
        const sourceOwner = options.sources ?? held(),
          read = sourceOwner.projectRecipeConfiguration ?? held();
        const selected = (sourceOwner.captureRecipeSelection ?? held()).call(sourceOwner, {
          slot: raw.slot,
          scope: {
            teamId: scope.teamId,
            projectId: scope.projectId,
            workspaceId: scope.workspaceId,
          },
          projectPath: capture.sourceCwd,
          selection: { kind: 'reference', reference: capture.sourceReference },
        });
        const configuration = read.call(sourceOwner, selected, project);
        projected.configuration = configuration;
        projected.assertConfiguration = () => {
          if (
            options.sources !== sourceOwner ||
            sourceOwner.projectRecipeConfiguration !== read ||
            !isDeepStrictEqual(read.call(sourceOwner, selected, project), configuration)
          )
            return held();
        };
      }
    } catch {
      /* A missing original UI selection withholds configuration, never structural custody. */
    }
    return projected;
  };
  const observe = ((part: 'configuration' | 'custody') => {
    const observed = readOriginal(),
      retained =
        retainedLiveCaptures(profile, team).find(
          (value) => value.capture.commandId === capture.commandId
        ) ?? held();
    if (
      !observed.pairs ||
      !retained.current?.configRevision ||
      retained.current.runtimeGeneration === undefined
    )
      return held();
    const descriptors = [
      capture.templateIdentity?.fingerprintKdf,
      capture.templateDigestIdentity?.fingerprintKdf,
      capture.recipeIdentity?.fingerprintKdf,
      capture.configurationIdentity?.fingerprintKdf,
      observed.pairs.baseConfigurationIdentity?.fingerprintKdf,
      observed.pairs.configurationIdentity?.fingerprintKdf,
    ].filter((value): value is SecretFingerprintKdf => value !== undefined);
    const descriptor = descriptors[0];
    if (descriptors.some((value) => !isDeepStrictEqual(value, descriptor))) return held();
    let header: CapturedHostFingerprintIdentity | undefined;
    const providerId = capture.member.settings.providerId ?? capture.leadProvider;
    const provider: RuntimeMemberObservation['profile']['provider'] =
      providerId === 'anthropic'
        ? 'claude'
        : providerId === 'codex' || providerId === 'opencode'
          ? providerId
          : held('live-roster-provider');
    const projected: LiveConfigurationProjection =
      part === 'configuration' ? projectConfiguration(observed, providerId) : {};
    const { raw, nativeGeneration, configuration, assertConfiguration } = projected;
    const fresh = effectId(
      'live-roster-agent',
      scope.teamId,
      capture.commandId,
      capture.member.memberId,
      capture.requestDigest
    );
    const metadata = {
      teamId: scope.teamId,
      memberId: capture.member.memberId,
      principalId: initial.principalId,
      sessionId: effectId('live-roster-session', fresh),
      generation: observed.selection?.generation ?? retained.current.runtimeGeneration,
      configRevision: retained.current.configRevision,
      provider,
      cwd: capture.workspace,
      ...(nativeGeneration ? { nativeGeneration } : {}),
    };
    const delivery = structuredClone({
      ...initial.delivery,
      ...(observed.selection?.binding ?? {}),
    });
    const config: RuntimeMemberObservation['config'] = {
      tenantId: profile.owner.ownerId,
      projectId: scope.projectId,
      sessionId: metadata.sessionId,
      generation: metadata.generation,
      configRevision: metadata.configRevision,
      requiredCapabilities: provider === 'claude' ? ['session.conversation'] : ['text', 'tools'],
    };
    const observation: RuntimeMemberObservation = {
      profile: structuredClone(metadata),
      team: target,
      ...(configuration ? { configuration: structuredClone(configuration) } : {}),
      profilePairs: structuredClone(observed.pairs),
      delivery: structuredClone(delivery),
      binding: normalizeBinding(delivery),
      config: structuredClone(config),
      ...(observed.selection ? { selection: structuredClone(observed.selection) } : {}),
      assertOriginal() {
        if (
          !isDeepStrictEqual(readOriginal(), observed) ||
          !isDeepStrictEqual(observation.profile, metadata) ||
          observation.team !== target ||
          !isDeepStrictEqual(observation.profilePairs, observed.pairs) ||
          !isDeepStrictEqual(observation.delivery, delivery) ||
          !isDeepStrictEqual(observation.binding, normalizeBinding(delivery)) ||
          !isDeepStrictEqual(observation.configuration, configuration) ||
          !isDeepStrictEqual(observation.config, config) ||
          !isDeepStrictEqual(observation.selection, observed.selection)
        )
          return held();
      },
      assertProfileIdentity() {
        observation.assertOriginal();
        validateCapturedRuntimeMcpRecipe(
          store,
          capture.commandId,
          capture.mcpRecipeReference,
          capture.workspace
        );
        if (
          configuration &&
          !isDeepStrictEqual(
            runtimeRecipeRawSelection(
              profile.runtime,
              scope.teamId,
              capture.member.memberId,
              providerId,
              true
            ),
            raw
          )
        )
          return held();
        assertConfiguration?.();
        if (descriptor) {
          header ??= options.captureFingerprintIdentity(descriptor);
          header.assertCurrent();
        }
      },
    };
    attachRuntimeSourceOriginal(observation, () => {
      stable();
      const reference = capture.sourceReference;
      if (!reference && raw?.recipe.runtimeTransport) return held();
      return { reference, projectPath: capture.sourceCwd };
    });
    observation.assertOriginal();
    // Custody closes structurally; an unprojected configuration never becomes an observation.
    if (part === 'custody')
      return { binding: observation.binding, assertOriginal: () => observation.assertOriginal() };
    return {
      observation,
      prepare: (guard: () => void) => {
        observation.assertProfileIdentity();
        return ports.prepare({
          options,
          original,
          observation,
          readOriginal,
          assertStable: stable,
          descriptor,
          header,
          assertPreparationCurrent: guard,
        });
      },
    };
  }) as {
    (part: 'custody'): RuntimeMemberOriginal;
    (part: 'configuration'): Pick<RuntimeMemberPreparation, 'observation' | 'prepare'>;
  };
  return {
    get observation() {
      return observe('configuration').observation;
    },
    captureOriginal: () => observe('custody'),
    prepare: (guard) => observe('configuration').prepare(guard),
  };
}
