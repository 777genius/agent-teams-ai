import { ManagementCommandError } from '../management/commandRecords.js';
import { managementValuesEqual } from '../management/identity.js';
import { modelProbeInputSchema, nativeLocalReadinessPurpose } from '../management/ModelProbeOwner.js';
import { teamModelProbeProfile, teamModelProbeMechanism } from './teamLaunchModelProbe.js';
import { capturePreparedModelReference } from './prepareTeamModelReadiness.js';
import type { TeamProbeManagement } from './captureTeamProbePreparation.js';
import type { ReadinessManagement } from './PreparedModelReadinessSource.js';
import type { PreparedModelReadinessReference } from './prepareTeamModelReadiness.js';
import type { RuntimeMemberProfile } from './runtimeProfile.js';
import type { RuntimeSourceProcessOrigin } from './runtimeSourceProcessOrigin.js';
import type { ModelReadinessProbeScope, ReadinessPreparationAnchor, LocalModelReadinessOrigin } from '../management/commandRecords.js';

function held(): never { throw new ManagementCommandError('held'); }

function sameOptionalOriginal(left: unknown, right: unknown): boolean {
  return left === undefined || right === undefined
    ? left === right
    : managementValuesEqual(left, right);
}

/** The existing owner registers cancellation before any profile, source or account derivation. */
export async function prepareTeamModelReadiness(options: {
  management: TeamProbeManagement & ReadinessManagement;
  profile: RuntimeMemberProfile;
  commandId: string;
  context: string;
  cutoff: number;
  scope: Omit<ModelReadinessProbeScope, 'mechanismDigest' | 'accountDigest'>;
  prepared?: { anchor: ReadinessPreparationAnchor; origin?: LocalModelReadinessOrigin };
  processOrigin?: RuntimeSourceProcessOrigin;
  isCurrent(): boolean;
}): Promise<PreparedModelReadinessReference> {
  const { management, commandId, context, cutoff, isCurrent } = options;
  const raw = structuredClone(options.profile), originalScope = structuredClone(options.scope);
  const originalPrepared = structuredClone(options.prepared);
  const processOrigin = structuredClone(options.processOrigin);
  if (raw.provider !== 'opencode' || options.scope.cutoff !== cutoff ||
      options.scope.workspace !== raw.cwd) held();
  const current = () =>
    isCurrent() &&
    Date.now() < cutoff &&
    options.management === management &&
    options.commandId === commandId &&
    options.context === context &&
    options.cutoff === cutoff &&
    options.isCurrent === isCurrent &&
    managementValuesEqual(raw, options.profile) &&
    managementValuesEqual(originalScope, options.scope) &&
    sameOptionalOriginal(originalPrepared, options.prepared) &&
    sameOptionalOriginal(processOrigin, options.processOrigin);
  const check = () => { if (!current()) held(); };
  check();
  const owner = management.probes;
  const existing = owner.readPreparationContextual(commandId, context);
  if (existing) {
    const { mechanismDigest: _mechanism, accountDigest: _account, ...scope } = existing.readinessScope ?? held();
    if (!managementValuesEqual(scope, originalScope)) throw new ManagementCommandError('conflict');
    const profile = { ...teamModelProbeMechanism(raw),
      profileId: existing.profileId, configRevision: existing.configRevision };
    if (profile.provider !== 'opencode') held();
    if (
      existing.providerId !== raw.nativeOptions.providerId ||
      existing.modelId !== raw.model ||
      existing.effort !== profile.variant ||
      existing.modelContext !== undefined ||
      (originalPrepared &&
        (!sameOptionalOriginal(originalPrepared.anchor, existing.localModelReadinessPreparation) ||
          !sameOptionalOriginal(originalPrepared.origin, existing.localModelReadinessOrigin)))
    )
      throw new ManagementCommandError('conflict');
    await owner.awaitPrepared(commandId, context);
    check();
    return capturePreparedModelReference({ ...options,
      ...(options.scope.kind === 'native' ? { kind: 'native' as const } : {}), isCurrent: current });
  }
  return owner.prepareContextual(commandId, context, {
    operation: 'team-readiness', profile: raw, scope: originalScope,
    prepared: originalPrepared, processOrigin,
  }, async pendingCurrent => {
    const live = () => pendingCurrent() && current();
    const assertOriginal = () => { if (!live()) held(); };
    assertOriginal();
    const profile = await teamModelProbeProfile(raw, management.captureFingerprintIdentity(),
      assertOriginal);
    if (profile.provider !== 'opencode') held();
    const target = await management.prepareProfileTarget(profile, assertOriginal);
    assertOriginal();
    const input = modelProbeInputSchema.parse({
      commandId,
      profileId: profile.profileId,
      configRevision: profile.configRevision,
      context,
      providerId: raw.nativeOptions.providerId,
      modelId: raw.model,
      ...(profile.variant === undefined ? {} : { effort: profile.variant }),
    });
    const purpose = originalPrepared?.origin ? nativeLocalReadinessPurpose : undefined;
    const admission = await management.prepareTeamProbeAdmission(profile, input,
      assertOriginal, processOrigin, purpose, originalPrepared?.origin);
    assertOriginal();
    const scope = { ...originalScope, mechanismDigest: target.mechanismDigest,
      ...(admission.account?.digest === undefined ? {} : { accountDigest: admission.account.digest }) };
    owner.startPrepared(input, live, originalPrepared, scope, admission.prepare);
    await owner.awaitPrepared(input.commandId, context);
    assertOriginal();
    return capturePreparedModelReference({ ...options,
      ...(scope.kind === 'native' ? { kind: 'native' as const } : {}), isCurrent: live });
  });
}
