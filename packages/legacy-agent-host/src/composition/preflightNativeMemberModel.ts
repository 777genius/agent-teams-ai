import { PreparedOpenCodeReadinessOrigin } from '../adapters/providers/PreparedOpenCodeReadinessOrigin.js';
import {
  capturePreparedModelReference,
  assertPreparedMemberModelReadiness,
} from './prepareTeamModelReadiness.js';
import { V1_NATIVE_MODEL_PROBE_PREFIX } from './prepareTeamModelIdentity.js';
import type { TeamProbeManagement } from './captureTeamProbePreparation.js';
import type { ReadinessManagement } from './PreparedModelReadinessSource.js';
import { PreparedTeamModelIdentity } from './prepareTeamModelIdentity.js';
import type { PreparedNativeMemberModel } from './createRuntimeNativeMemberCreation.js';
import { effectId } from '../team/identity.js';
import { runtimeDigest } from '../runtime/identity.js';
import { managementValuesEqual } from '../management/identity.js';
import { TeamLaunchError } from '../team-launch/contracts.js';
import { HostFingerprintIdentityUnavailable } from '../adapters/profile/FileHostFingerprintIdentity.js';
import { ManagementCommandError } from '../management/commandRecords.js';
import {
  teamModelProbeProfile,
  teamModelProbeMechanism,
  teamModelProbeEffort,
} from './teamLaunchModelProbe.js';
import type { RuntimeMemberProfile } from './runtimeProfile.js';
import type { ProviderModelProbeSnapshot } from '../management/contracts.js';
import type {
  NativeMemberCreationAuthority,
  NativeMemberCreationInput,
} from '../team/nativeMemberCreationContracts.js';
import type { RuntimeLauncherSourceOriginal } from './captureRuntimeProcessOrigin.js';

const held = (): never => {
  throw new TeamLaunchError('hold', 'native-member-model-preflight');
};

/** The existing one-off owner retains cancellation across all asynchronous identity preparation. */
export async function preflightNativeMemberModel(options: {
  management: TeamProbeManagement & ReadinessManagement;
  profile: RuntimeMemberProfile;
  source: NativeMemberCreationAuthority;
  input: NativeMemberCreationInput;
  teamBindingDigest: string;
  launcherSource?: RuntimeLauncherSourceOriginal;
  assertCurrent(): void;
}): Promise<PreparedNativeMemberModel | undefined> {
  try {
    return await prepareNativeMemberModel(options);
  } catch (error) {
    if (error instanceof HostFingerprintIdentityUnavailable)
      throw new ManagementCommandError('held');
    throw error;
  }
}

async function prepareNativeMemberModel(
  options: Parameters<typeof preflightNativeMemberModel>[0]
): Promise<PreparedNativeMemberModel | undefined> {
  const admittedAt = Date.now(),
    profile = structuredClone(options.profile),
    input = structuredClone(options.input);
  const effort = teamModelProbeEffort(profile);
  const modelContext = profile.provider === 'claude' ? profile.nativeOptions?.context : undefined;
  const commandId = effectId(
    'native-member-model-probe',
    options.source.team.source.teamId,
    input.commandId
  );
  const preliminary = runtimeDigest({ input, team: options.source.team.source.teamId });
  const mechanism = teamModelProbeMechanism(profile);
  const cutoff = admittedAt + (mechanism.modelProbeTimeoutMs ?? 90000);
  const current = () => {
    options.assertCurrent();
    options.source.assertCurrent();
    options.launcherSource?.assertCurrent();
    if (
      !managementValuesEqual(profile, options.profile) ||
      !managementValuesEqual(input, options.input)
    )
      held();
  };
  const isCurrent = () => {
    try {
      current();
      return true;
    } catch {
      return false;
    }
  };
  const owner = options.management.probes;
  current();
  const previous = owner.readPreparationContextual(commandId, preliminary, () => {
    // Only a retained markerless record can request its historical locator comparison.
    const prefix =
      profile.provider === 'opencode' &&
      profile.nativeGeneration !== 'v2' &&
      profile.model.startsWith(profile.nativeOptions.providerId + '/')
        ? V1_NATIVE_MODEL_PROBE_PREFIX
        : 'team-probe-';
    const key =
      prefix +
      runtimeDigest(
        mechanism.timeoutMs > 30000
          ? { profile, startupPolicy: 'opencode-v2-probe-budget-v1' }
          : profile
      );
    return {
      profileId: key,
      configRevision: key,
      context: runtimeDigest({
        input,
        inputAuthority: options.source.fingerprint,
        profile: runtimeDigest(profile),
      }),
    };
  });
  const providerId =
    profile.provider === 'claude'
      ? 'anthropic'
      : profile.provider === 'codex'
        ? 'codex'
        : profile.nativeOptions.providerId;
  if (previous) {
    if (
      !previous.context ||
      previous.providerId !== providerId ||
      previous.modelId !== profile.model ||
      previous.effort !== effort ||
      previous.modelContext !== modelContext
    )
      throw new TeamLaunchError('conflict', 'native-member-model-observation');
    const selected = {
      ...mechanism,
      profileId: previous.profileId,
      configRevision: previous.configRevision,
    };
    options.management.admitTeamProbeProfile(selected);
    const check = () => {
      current();
      if (!managementValuesEqual(previous, owner.readRetainedProbe(commandId, previous.context!)))
        held();
    };
    if (previous.selectionFingerprintKdf !== undefined) {
      const header = options.management.captureFingerprintIdentity();
      const expected = await teamModelProbeProfile(profile, header, current, check);
      const proof = await PreparedTeamModelIdentity.prepare({
        purpose: 'team-model-context-v2',
        profiles: [profile],
        context: { input, inputAuthority: options.source.fingerprint },
        identity: header,
        assertCurrent: current,
        assertPreparationCurrent: check,
      });
      proof.assertCurrent();
      if (
        expected.profileId !== previous.profileId ||
        expected.configRevision !== previous.configRevision ||
        proof.fingerprint !== previous.context
      )
        held();
    }
    await options.management.prepareSelection(
      previous.profileId,
      previous.configRevision,
      check,
      previous
    );
    check();
    const identity = {
      commandId,
      profileId: previous.profileId,
      configRevision: previous.configRevision,
    };
    const originProof = previous.localModelReadinessOrigin
      ? await PreparedOpenCodeReadinessOrigin.prepare(previous.localModelReadinessOrigin, selected,
          providerId, () => { check(); return true; }, check)
      : undefined;
    check();
    const value = owner.readCurrent(identity, originProof);
    if (!value) return held();
    return finish(value, identity, previous.context, isCurrent, originProof);
  }
  return owner.prepareContextual(
    commandId,
    preliminary,
    {
      operation: 'native-member-readiness',
      profile,
      input,
      source: options.source.fingerprint,
    },
    async (pendingCurrent, bindContext) => {
      const live = () =>
        pendingCurrent() && isCurrent() && (profile.provider !== 'opencode' || Date.now() < cutoff);
      const check = () => {
        if (!live()) held();
      };
      check();
      const header = options.management.captureFingerprintIdentity();
      const selected = await teamModelProbeProfile(profile, header, current, check);
      const contextProof = await PreparedTeamModelIdentity.prepare({
        purpose: 'team-model-context-v2',
        profiles: [profile],
        context: { input, inputAuthority: options.source.fingerprint },
        identity: header,
        assertCurrent: current,
        assertPreparationCurrent: check,
      });
      contextProof.assertCurrent();
      const context = contextProof.fingerprint;
      bindContext(context);
      const target = await options.management.prepareProfileTarget(selected, check);
      const identity = {
        commandId,
        profileId: selected.profileId,
        configRevision: selected.configRevision,
      };
      const probeInput = {
        ...identity,
        providerId,
        modelId: profile.model,
        context,
        ...(effort === undefined ? {} : { effort }),
        ...(modelContext === undefined ? {} : { modelContext }),
      };
      const admission = await options.management.prepareTeamProbeAdmission(
        selected,
        probeInput,
        check,
        undefined,
        undefined,
        undefined,
        options.launcherSource,
        cutoff
      );
      check();
      const scope =
        selected.provider === 'opencode'
          ? {
              schemaVersion: 1 as const,
              kind: 'native' as const,
              teamBindingDigest: options.teamBindingDigest,
              actionDigest: runtimeDigest({ input, authority: options.source.fingerprint }),
              selectionDigest: runtimeDigest(input),
              sourceRevision: options.source.team.source.runId,
              rosterRevision: input.expectedRosterRevision,
              mechanismDigest: target.mechanismDigest,
              workspace: selected.cwd,
              cutoff,
              destinationKeys: [
                runtimeDigest({
                  launchId: options.source.team.source.runId,
                  memberId: profile.memberId,
                }),
              ],
              ...(admission.account?.digest === undefined
                ? {}
                : { accountDigest: admission.account.digest }),
            }
          : undefined;
      const value = owner.startPrepared(probeInput, live, undefined, scope, admission.prepare);
      return finish(value, identity, context, live);
    }
  );

  async function finish(
    initial: ProviderModelProbeSnapshot,
    identity: { commandId: string; profileId: string; configRevision: string },
    context: string,
    live: () => boolean,
    originProof?: PreparedOpenCodeReadinessOrigin
  ): Promise<PreparedNativeMemberModel | undefined> {
    let value = initial;
    const check = () => {
      current();
      if (!live()) held();
    };
    try {
      while (value.phase === 'running') {
        check();
        if (Date.now() >= value.expiresAt) {
          value = await owner.cancel(identity);
          break;
        }
        await new Promise<void>((resolve) => setTimeout(resolve, 25));
        check();
        const next = owner.readCurrent(identity, originProof);
        if (
          !next ||
          next.context !== context ||
          next.modelId !== profile.model ||
          next.effort !== effort ||
          next.modelContext !== modelContext
        )
          throw new TeamLaunchError('hold', 'native-member-model-observation');
        value = next;
      }
      check();
      if (value.phase !== 'completed' || !value.ok) held();
      if (profile.provider !== 'opencode') return undefined;
      const prepared = await capturePreparedModelReference({
        management: options.management,
        profile,
        commandId: identity.commandId,
        context,
        kind: 'native',
        isCurrent: live,
      });
      const assertPrepared = () => {
        check();
        assertPreparedMemberModelReadiness({
          management: options.management,
          profile,
          prepared,
          isCurrent: live,
        });
      };
      assertPrepared();
      return { prepared, assertCurrent: assertPrepared };
    } catch (error) {
      if (value.phase === 'running') {
        try {
          await owner.cancel(identity);
        } catch {
          /* Original cleanup debt stays with the owner. */
        }
      }
      throw error;
    }
  }
}
