import {
  attachMemberModelReadiness,
  assertMemberModelReadinessFileHandoffsAvailable,
  installMemberModelReadinessFileKey,
  settleMemberModelReadinessFileHandoff,
} from './prepareTeamModelReadiness.js';
import type { PreparedModelReadinessReference } from './prepareTeamModelReadiness.js';
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { assertNativeMemberAllocationAllowed } from './assertNativeMemberAllocationAllowed.js';
import type { NativeMemberAllocationGuard } from './assertNativeMemberAllocationAllowed.js';
import { TeamOwnerStore } from '../adapters/team/TeamOwnerStore.js';
import { FileTeamRuntimeBindings } from '../adapters/team/FileTeamRuntimeBindings.js';
import { TeamOwnerError } from '../team/contracts.js';
import { runtimeDigest, normalizeBinding } from '../runtime/identity.js';
import { initialContextDigest } from '../team-launch/context.js';
import { inheritNativeMemberMcp } from './inheritNativeMemberMcp.js';
import { capturedMcpSourceCurrent } from '../mcp-catalog/capturedSource.js';
import {
  prepareCapturedRuntimeMcpRecipes,
  loadCapturedRuntimeMcpRecipe,
  prepareCapturedRuntimeLauncher,
} from './capturedRuntimeMcpRecipes.js';
import { captureRecipeLauncherSourceSelection } from './captureRuntimeProcessOrigin.js';
import type { RuntimeLauncherSourceOriginal } from './captureRuntimeProcessOrigin.js';
import { createNativeMemberCreation } from './createNativeMemberCreation.js';
import {
  createMemberObservation,
  qualifyMemberObservation,
  readMemberProfilePairs,
} from './createMemberEntry.js';
import {
  nativeMemberCaptureSource,
  nativeMemberBaseRecipe,
  compileNativeMemberRuntimeCapture,
  compileNativeMemberProfile,
  nativeMemberHostedTeam,
} from './nativeMemberRuntimeCapture.js';
export { nativeMemberHostedTeam } from './nativeMemberRuntimeCapture.js';
import { readNativeRuntimeCaptureOriginal } from './restoreNativeRuntimeEntries.js';
import { PreparedRuntimeProfileIdentity } from './PreparedRuntimeRecipeTemplates.js';
import { memberInitialInstructions } from './TeamLaunchComposition.js';
import type {
  NativeMemberCreationAuthority,
  NativeMemberCreationInput,
} from '../team/nativeMemberCreationContracts.js';
import type { TeamHostProfile } from './TeamHost.js';
import type { MemberEntry, HostedTeam } from './MemberEntry.js';
import type { RuntimeOwner } from '../runtime/RuntimeOwner.js';
import type { TeamLaunchOwner } from '../team-launch/TeamLaunchOwner.js';
import type { RuntimeMemberProfile } from './runtimeProfile.js';
import type { JsonValue } from '../contracts.js';
import type { HostWindowsLaunch } from '../owned-process/HostWindowsLaunch.js';
import type { PreparedRuntimeRecipeTemplates } from './PreparedRuntimeRecipeTemplates.js';
import type { PrepareRuntimeRecipeTemplates } from './PreparedRuntimeRecipeTemplates.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import type { SecretFingerprintKdf } from '../management/secretFingerprint.js';
import { runtimeRecipeRawSelection } from './runtimeRecipe.js';
import { compileRuntimeMemberProfile } from './runtimeCaptureSource.js';

export interface RetainedNativeLaunch {
  team: HostedTeam;
  launch: TeamLaunchOwner;
  entries: MemberEntry[];
}
export interface PreparedNativeMemberModel {
  readonly prepared: PreparedModelReadinessReference;
  assertCurrent(): void;
}
export type NativeMemberModelPreflight = (options: {
  profile: RuntimeMemberProfile;
  source: NativeMemberCreationAuthority;
  input: NativeMemberCreationInput;
  teamBindingDigest: string;
  launcherSource: RuntimeLauncherSourceOriginal;
  assertCurrent(): void;
}) => Promise<PreparedNativeMemberModel | void>;

/** Composition callback only; the host's existing management owner retains all one-off probe resources. */
export function createRuntimeNativeMemberCreation(options: {
  profile: TeamHostProfile;
  retainedLaunches: ReadonlyMap<string, RetainedNativeLaunch>;
  entries: Map<string, MemberEntry>;
  runtime: RuntimeOwner;
  preflight?: NativeMemberModelPreflight;
  retainedWindowsLaunch?: HostWindowsLaunch;
  captureTemplates?(): PreparedRuntimeRecipeTemplates | undefined;
  captureFingerprintIdentity(
    descriptor?: Readonly<SecretFingerprintKdf>
  ): CapturedHostFingerprintIdentity;
  prepareTemplates?: PrepareRuntimeRecipeTemplates;
  captureRuntimeTransport?: Parameters<typeof prepareCapturedRuntimeMcpRecipes>[0]['captureRuntimeTransport'];
  assertCurrent(): void;
  trackOpening<T>(
    pending: Promise<T> | (() => Promise<T>),
    scope?: import('./createRuntimeLifecyclePorts.js').RuntimeOpeningScope
  ): Promise<T>;
}) {
  return (
    sourceEntry: MemberEntry,
    operation: 'create' | 'lookup',
    raw: unknown,
    source: NativeMemberCreationAuthority
  ): Promise<JsonValue> =>
    options.trackOpening(
      async () => {
        const team = sourceEntry.team,
          launchId = source.team.source.runId;
        const retained = options.retainedLaunches.get(
          runtimeDigest({ teamId: source.team.source.teamId, launchId })
        );
        if (
          !retained ||
          retained.team.owner !== team.owner ||
          !retained.entries.includes(sourceEntry)
        )
          throw new TeamOwnerError('hold');
        const owner = team.owner.nativeRoster.nativeCreation();
        let nativeAdmission: NativeMemberAllocationGuard | undefined;
        const current = () => {
          options.assertCurrent();
          source.assertCurrent();
          if (!capturedMcpSourceCurrent(sourceEntry.profile)) throw new TeamOwnerError('hold');
          nativeAdmission?.();
        };
        const leadProvider = sourceEntry.profile.provider === 'claude'
          ? 'anthropic' : sourceEntry.profile.provider;
        const usecase = createNativeMemberCreation({
          owner,
          assertCurrent: options.assertCurrent,
          runtime: {
            assertAdmission(input, expected) {
              const intent = nativeMemberCaptureSource(team, input, expected, leadProvider);
              const selected = runtimeRecipeRawSelection(
                options.profile.runtime, team.definition.binding.teamId,
                expected.memberId, input.member.providerId
              );
              // Read-only source admission precedes roster publication; the same guard survives preparation.
              nativeAdmission = assertNativeMemberAllocationAllowed(compileRuntimeMemberProfile(
                selected.recipe, intent, intent.member, leadProvider, intent.launchId
              ));
            },
            async prepare(input, expected, original) {
              current();
              if (!options.preflight) throw new TeamOwnerError('hold');
              const selected = runtimeRecipeRawSelection(
                options.profile.runtime,
                team.definition.binding.teamId,
                expected.memberId,
                input.member.providerId
              );
              const originalTeamCapture = structuredClone(retained.team.capture),
                originalScope = structuredClone(team.definition.scope);
              let accepted:
                | ReturnType<typeof compileNativeMemberRuntimeCapture>['capture']
                | undefined;
              const stable = () => {
                options.assertCurrent();
                if (
                  options.retainedLaunches.get(
                    runtimeDigest({ teamId: team.definition.binding.teamId, launchId })
                  ) !== retained ||
                  retained.team.owner !== team.owner ||
                  !isDeepStrictEqual(team.definition.scope, originalScope) ||
                  !isDeepStrictEqual(retained.team.capture, originalTeamCapture) ||
                  !isDeepStrictEqual(
                    runtimeRecipeRawSelection(
                      options.profile.runtime,
                      team.definition.binding.teamId,
                      expected.memberId,
                      input.member.providerId
                    ),
                    selected
                  )
                )
                  throw new TeamOwnerError('hold');
                const row = readNativeRuntimeCaptureOriginal(
                  options.profile,
                  retained.team,
                  input.commandId
                );
                if (
                  accepted
                    ? !row || !isDeepStrictEqual(row.addition.capture, accepted)
                    : row !== undefined
                )
                  throw new TeamOwnerError('hold');
              };
              const preparing = () => {
                current();
                stable();
                readMemberProfilePairs(sourceEntry);
                owner.withPrepared(original, input, () => {});
              };
              let qualifiedBase: PreparedRuntimeProfileIdentity | undefined = undefined;
              const launcherSource = captureRecipeLauncherSourceSelection({
                profile: options.profile,
                sources: undefined,
                reference: undefined,
                scope: originalScope,
                teamId: team.definition.binding.teamId,
                memberId: expected.memberId,
                provider: selected.recipe.provider,
                projectPath: selected.recipe.cwd,
                assertOriginal: stable,
                assertQualified() {
                  stable();
                  if (!qualifiedBase) throw new TeamOwnerError('hold');
                  qualifiedBase.assertCurrent();
                },
              });
              preparing();
              const identity = options.captureFingerprintIdentity();
              const templates = selected.usesTemplate
                ? options.prepareTemplates
                  ? await options.prepareTemplates(
                      [selected.recipe.provider],
                      preparing,
                      identity.value.fingerprintKdf
                    )
                  : options.captureTemplates?.()
                : undefined;
              preparing();
              const intent = nativeMemberCaptureSource(
                retained.team,
                input,
                expected,
                leadProvider,
                templates
              );
              const base = nativeMemberBaseRecipe(
                options.profile,
                team.definition.binding.teamId,
                intent,
                false,
                templates
              );
              const baseIdentity = await PreparedRuntimeProfileIdentity.prepare({
                profile: base,
                identity,
                assertCurrent: stable,
                assertPreparationCurrent: preparing,
              });
              qualifiedBase = baseIdentity;
              preparing();
              // Default inheritLead policy uses the admitted lead's frozen selection, never target ambient MCP.
              const recipes = [inheritNativeMemberMcp(base, sourceEntry.profile)];
              const store = new TeamOwnerStore(
                options.profile.owner.storageRoot,
                team.definition.binding.teamName
              );
              let launcher: Awaited<ReturnType<typeof prepareCapturedRuntimeLauncher>> | undefined;
              const references = await prepareCapturedRuntimeMcpRecipes({
                store,
                commandId: input.commandId,
                baseRecipes: [base],
                selectedRecipes: recipes,
                profileIdentity: () => baseIdentity,
                captureRuntimeTransport: reference => options.captureRuntimeTransport?.(reference),
                templates,
                ...(options.retainedWindowsLaunch
                  ? {
                      retainedWindowsLaunch: options.retainedWindowsLaunch,
                      prepareLauncher: async (_recipe, check) => {
                        launcher = await prepareCapturedRuntimeLauncher({
                          source: launcherSource,
                          identity,
                          bridge: options.retainedWindowsLaunch!,
                          assertOriginal: stable,
                          assertPreparing: check,
                        });
                      },
                      preparedLauncher: () => {
                        launcher?.assertCurrent();
                        return (
                          launcher?.launcher ??
                          (() => {
                            throw new TeamOwnerError('hold');
                          })()
                        );
                      },
                      processOrigin: () => {
                        launcher?.assertCurrent();
                        return launcher?.processOrigin;
                      },
                    }
                  : {}),
                assertCurrent: preparing,
                withAuthority: (callback) => owner.withPrepared(original, input, callback),
              });
              preparing();
              const reference = references[0]!;
              // Hash the original persisted recipe, including target-only native census and normalized policy.
              const selectedRecipe = loadCapturedRuntimeMcpRecipe(
                store,
                input.commandId,
                base,
                reference,
                false,
                baseIdentity
              );
              const recipeCurrent = () => {
                stable();
                if (
                  !isDeepStrictEqual(
                    loadCapturedRuntimeMcpRecipe(
                      store,
                      input.commandId,
                      base,
                      reference,
                      false,
                      baseIdentity
                    ),
                    selectedRecipe
                  )
                )
                  throw new TeamOwnerError('hold');
              };
              const recipeIdentity = await PreparedRuntimeProfileIdentity.prepareDerived({
                profile: selectedRecipe,
                previous: baseIdentity,
                assertCurrent: recipeCurrent,
                assertPreparationCurrent: preparing,
              });
              preparing();
              const capture = {
                ...intent,
                mcpRecipeReference: reference,
                recipeDigest: recipeIdentity.digest(selectedRecipe),
                recipeIdentity: structuredClone(recipeIdentity.identity),
              };
              const compiledProfile = compileNativeMemberProfile(team, capture, selectedRecipe);
              const compiledAdmission = assertNativeMemberAllocationAllowed(compiledProfile);
              const compiledIdentity = await PreparedRuntimeProfileIdentity.prepareDerived({
                profile: compiledProfile,
                previous: recipeIdentity,
                assertCurrent: recipeCurrent,
                assertPreparationCurrent: preparing,
              });
              preparing();
              const compiled = compileNativeMemberRuntimeCapture(
                options.profile,
                team,
                capture,
                false,
                templates,
                { base: baseIdentity, recipe: recipeIdentity, compiled: compiledIdentity }
              );
              const targetTeam = nativeMemberHostedTeam(
                retained.team,
                compiled.capture.member,
                compiled.selection,
                expected.revision
              );
              const readOriginal = () => {
                stable();
                return accepted
                  ? team.owner.withLaunchAuthority(
                      options.profile.principalId,
                      'read',
                      (_revision, original) =>
                        new FileTeamRuntimeBindings(original).profileOriginal(
                          compiled.selection.delivery
                        )
                    )
                  : { selection: undefined, pairs: undefined };
              };
              const observation = createMemberObservation({
                ownerId: options.profile.owner.ownerId,
                team: targetTeam,
                baseProfile: compiled.profile,
                assertOriginal: stable,
                readOriginal,
                captureFingerprintIdentity: options.captureFingerprintIdentity,
              });
              const entry = await qualifyMemberObservation({
                observation,
                baseProfile: compiled.profile,
                identity,
                preparedBaseIdentity: compiledIdentity,
                assertStableOriginal: recipeCurrent,
                assertPreparationCurrent: preparing,
                readOriginal,
              });
              entry.readProcessOrigin = () => {
                compiledIdentity.assertCurrent();
                recipeCurrent();
                return undefined;
              };
              preparing();
              const assertNativeAdmissionCurrent = () => {
                nativeAdmission?.();
                compiledAdmission(entry.profile);
              };
              assertNativeAdmissionCurrent();
              return {
                ...compiled,
                targetTeam,
                entry,
                assertNativeAdmissionCurrent,
                publishOriginal() {
                  current();
                  assertNativeAdmissionCurrent();
                  const row = readNativeRuntimeCaptureOriginal(
                    options.profile,
                    retained.team,
                    input.commandId
                  );
                  if (
                    !row ||
                    !isDeepStrictEqual(row.addition.capture, capture) ||
                    row.addition.inputAuthority !== source.fingerprint ||
                    row.addition.rosterRevision !== expected.revision
                  )
                    throw new TeamOwnerError('hold');
                  accepted = structuredClone(capture);
                  stable();
                  const selected = entry.readProfileOriginal().selection;
                  if (!selected) throw new TeamOwnerError('hold');
                  entry.selection = selected;
                  readMemberProfilePairs(entry);
                },
                input,
                source: original,
                launcherSource,
              };
            },
            expected(captured, authorized) {
              captured.assertNativeAdmissionCurrent();
              const { capture, input, profile, selection } = captured;
              const pairs = readMemberProfilePairs(captured.entry);
              retained.launch.appendExpectedNativeMember(
                {
                  commandId: input.commandId,
                  inputAuthority: source.fingerprint,
                  rosterRevision: capture.configurationRevision,
                  member: {
                    memberId: profile.memberId,
                    binding: normalizeBinding(selection.delivery),
                    ...pairs,
                    runtimeGeneration: profile.generation,
                    configRevision: profile.configRevision,
                    contextDigest: initialContextDigest(
                      memberInitialInstructions(
                        capture.member.name,
                        'member',
                        selection.delivery.teamName,
                        profile.cwd
                      )
                    ),
                    skipped: false,
                    timeoutMs: profile.limits.timeoutMs,
                  },
                  capture: JSON.parse(JSON.stringify(capture)) as JsonValue,
                },
                authorized
              );
              captured.publishOriginal();
            },
            selection: (captured) => captured.selection,
            async install(captured, assertAllocationCurrent) {
              const guard = () => {
                current();
                captured.assertNativeAdmissionCurrent();
                assertAllocationCurrent();
                owner.withConfigured(captured.source, captured.input, () => {});
              };
              guard();
              const readiness = await options.preflight!({
                profile: captured.profile,
                source: captured.source,
                input: captured.input,
                assertCurrent: guard,
                teamBindingDigest: runtimeDigest(team.definition.binding),
                launcherSource: captured.launcherSource,
              });
              guard();
              const prepared = readiness ? readiness.prepared : undefined;
              assertMemberModelReadinessFileHandoffsAvailable([captured.entry!]);
              if (captured.profile.provider === 'opencode') {
                if (!readiness) throw new TeamOwnerError('hold');
                readiness.assertCurrent();
                attachMemberModelReadiness({
                  launch: retained.launch,
                  entry: captured.entry!,
                  reference: readiness.prepared.reference,
                  commandId: captured.input.commandId,
                  actorDigest: captured.source.fingerprint,
                  inputDigest: runtimeDigest(captured.input),
                  cutoff: readiness.prepared.reference.expiresAt,
                  authorized: (operation) =>
                    owner.withConfigured(captured.source, captured.input, operation),
                });
              }
              const key = runtimeDigest(captured.entry!.binding);
              if (options.entries.has(key)) throw new TeamOwnerError('conflict');
              // The launch callbacks close over this SAME array. Existing peer entries never change.
              options.entries.set(key, captured.entry!);
              retained.entries.push(captured.entry!);
              const entry = captured.entry!;
              const currentPairs = readMemberProfilePairs(entry);
              const attempt = prepared?.fileKey
                ? retained.launch.readModelReadiness({
                    binding: entry.binding,
                    configRevision: entry.profile.configRevision,
                    configurationDigest: currentPairs.configurationDigest,
                    ...(currentPairs.configurationIdentity
                      ? { configurationIdentity: currentPairs.configurationIdentity }
                      : {}),
                  }).attempt
                : undefined;
              const handoff =
                prepared?.fileKey && attempt
                  ? installMemberModelReadinessFileKey({
                      launch: retained.launch,
                      entry,
                      prepared,
                      expectedAttemptId: attempt.attemptId,
                      hostIncarnation: attempt.hostIncarnation,
                      assertCurrent: guard,
                    })
                  : undefined;
              try {
                await options.trackOpening(
                  () =>
                    retained.launch.startMember(
                      entry.profile.memberId,
                      guard,
                      captured.input.commandId
                    ) ?? Promise.resolve(),
                  {
                    teamId: entry.binding.teamId,
                    memberId: entry.binding.memberId,
                    operation: 'native-member.open',
                  }
                );
              } finally {
                if (attempt)
                  settleMemberModelReadinessFileHandoff({
                    launch: retained.launch,
                    entry,
                    handoff,
                    hostIncarnation: attempt.hostIncarnation,
                    assertCurrent: guard,
                  });
              }
              guard();
              const observed = options.runtime.readCapturedSession(captured.entry!.binding);
              if (!observed.attached || observed.record?.phase !== 'allocated')
                throw new TeamOwnerError('hold');
            },
            remindPeers(captured) {
              current();
              for (const peer of retained.entries) {
                if (peer === captured.entry) continue;
                const observed = options.runtime.readCapturedSession(peer.binding),
                  record = observed.record;
                if (
                  !observed.attached ||
                  !record?.sessionRef ||
                  record.phase !== 'allocated' ||
                  record.sealed ||
                  record.custody !== 'owned'
                )
                  continue;
                const sourceRef = `native-roster:${captured.capture.configurationRevision}`;
                const epochId = createHash('sha256')
                  .update(
                    JSON.stringify({
                      binding: peer.binding,
                      sessionRef: record.sessionRef,
                      sourceRef,
                    })
                  )
                  .digest('hex');
                team.owner.contextReminders.observe(peer.profile.principalId, peer.binding, {
                  epochId,
                  sessionRef: record.sessionRef,
                  sourceRef,
                });
              }
            },
          },
        });
        const value =
          operation === 'lookup' ? usecase.lookup(source, raw) : await usecase.add(source, raw);
        return JSON.parse(JSON.stringify(value)) as JsonValue;
      },
      {
        teamId: sourceEntry.binding.teamId,
        memberId: sourceEntry.binding.memberId,
        operation: `native-member.${operation}`,
        input: raw,
      }
    );
}
