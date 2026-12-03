import { lstatSync } from 'node:fs';
import { join } from 'node:path';
import { ProviderManagementCoordinator } from './ProviderManagementCoordinator.js';
import { RuntimeSourceIndex } from './RuntimeSourceIndex.js';
import { ManagementFingerprintIdentity } from './ManagementFingerprintIdentity.js';
import { RuntimeFingerprintHistory } from './RuntimeFingerprintHistory.js';
import { PreparedRuntimeRecipeTemplates } from './PreparedRuntimeRecipeTemplates.js';
import { HostFingerprintIdentityUnavailable } from '../adapters/profile/FileHostFingerprintIdentity.js';
import { managementValuesEqual } from '../management/identity.js';
import { RuntimeOwnerError } from '../runtime/contracts.js';
import { ManagementCommandError } from '../management/commandRecords.js';
import { FileManagementCommandStore } from '../adapters/providers/FileManagementCommandStore.js';
import { capturedNativeProcessFactory } from '../adapters/providers/capturedNativeProcessFactory.js';
import { RuntimeSourceNativeVersion } from '../adapters/providers/RuntimeSourceNativeVersion.js';
import type { TeamHostProfile } from './teamHostProfile.js';
import type { ProviderOAuthSnapshot } from '../management/contracts.js';
import type { RegisteredProcessRootSource } from '../process/registeredProcessContracts.js';
import type { HostWindowsLaunch } from '../owned-process/HostWindowsLaunch.js';
import { providerManagementProfileSchema } from '../management/profile.js';
import type { ProviderManagementProfile } from '../management/profile.js';
import type { RuntimeSourceProcessOrigin } from './runtimeSourceProcessOrigin.js';
import type { CapturedNativeProcessFactory } from '../adapters/providers/capturedNativeProcessFactory.js';

/** Restore protected source profiles before any existing operation may allocate a native child. */
export function createHostProviderManagementComposition(
  profile: TeamHostProfile,
  assertWriter: () => void,
  onOAuthProgress: (snapshot: ProviderOAuthSnapshot) => void,
  processCustody?: RegisteredProcessRootSource,
  assertCleanupWriter = assertWriter,
  retainedWindowsLaunch?: HostWindowsLaunch
) {
  // Presence reads must not create stores before an unrelated Team namespace is admitted.
  assertWriter();
  const needsSources =
    Boolean(profile.management?.length) ||
    ['runtime-sources', 'management-commands'].some((name) => {
      try {
        lstatSync(join(profile.owner.storageRoot, name));
        return true;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
        throw error;
      }
    });
  const hasRuntimeProfiles = profile.runtime?.members.some((member) =>
    member.provider !== 'opencode' || member.nativeGeneration !== 'v2' ||
    member.protocolRevision === '2.1.4' && member.embedded !== undefined);
  const hasCreationProfile = profile.creation && profile.runtime?.providerTemplates?.some((row) =>
    row.provider === 'claude' || row.provider === 'opencode' && row.nativeGeneration === 'v2' &&
    row.protocolRevision === '2.1.4' && row.embedded !== undefined);
  assertWriter();
  const originalTemplates = structuredClone(profile.runtime?.providerTemplates ?? []);
  const commands = needsSources || hasRuntimeProfiles || hasCreationProfile || originalTemplates.length > 0
    ? new FileManagementCommandStore(profile.owner.storageRoot) : undefined;
  let hasCommands = false;
  for (const _command of commands?.list() ?? []) { hasCommands = true; break; }
  const createProcess = retainedWindowsLaunch ? capturedNativeProcessFactory(retainedWindowsLaunch) : undefined;
  const runtimeHistory = new RuntimeFingerprintHistory(profile.owner.storageRoot, assertWriter);
  const identity = commands ? new ManagementFingerprintIdentity(
    profile.owner.storageRoot, { ownerId: profile.owner.ownerId, profileId: profile.owner.profileId },
    assertCleanupWriter, commands,
    () => sources?.assertFingerprintIdentityCreationEligible(),
    descriptor => runtimeHistory.assertCompatible(descriptor)
  ) : undefined;
  const captureFingerprintIdentity = () => {
    assertWriter();
    if (!identity) throw new ManagementCommandError('held');
    const captured = identity.capture();
    assertWriter();
    return captured;
  };
  const sources: RuntimeSourceIndex | undefined = needsSources
    ? new RuntimeSourceIndex(profile, assertWriter, {
        assertCleanupWriter, captureFingerprintIdentity,
        captureOriginalFingerprintIdentity: saved => {
          if (!identity) throw new ManagementCommandError('held');
          return identity.captureOriginal(saved);
        },
        ...(processCustody ? { processCustody } : {}),
        ...(createProcess ? { createNativeCheck: (seed, candidate, current) =>
          new RuntimeSourceNativeVersion(seed, candidate, current, processCustody, createProcess) } : {}),
      })
    : undefined;
  identity?.initialize(() => runtimeHistory.present());
  // Admission uses the unmodified profile; native overlays follow retained process selection.
  const captureProcess = retainedWindowsLaunch
    ? (selected: ProviderManagementProfile, origin?: RuntimeSourceProcessOrigin) =>
      capturedNativeProcessFactory(retainedWindowsLaunch,
        origin ?? sources?.managementProcessOrigin(selected))
    : undefined;
  const createManagementProcess: CapturedNativeProcessFactory | undefined = captureProcess
    ? (selected, current, custody) => captureProcess(providerManagementProfileSchema.parse(selected))(selected, current, custody)
    : undefined;
  const required = profile.management?.length || hasCommands || hasRuntimeProfiles || hasCreationProfile;
  let templates: PreparedRuntimeRecipeTemplates | undefined;
  const assertTemplatesCurrent = () => {
    assertWriter();
    if (!managementValuesEqual(profile.runtime?.providerTemplates ?? [], originalTemplates))
      throw new ManagementCommandError('held');
  };
  const captureTemplates = () => {
    if (originalTemplates.length === 0) return undefined;
    if (!templates) {
      assertTemplatesCurrent();
      throw new ManagementCommandError('held');
    }
    templates.assertCurrent();
    return templates;
  };
  let initialization: Promise<void> | undefined;
  const initialize = (): Promise<void> => {
    initialization ??= Promise.resolve().then(async () => {
      let prepared: PreparedRuntimeRecipeTemplates | undefined;
      assertWriter();
      await sources?.initialize();
      assertWriter();
      if (originalTemplates.length > 0) {
        assertTemplatesCurrent();
        try {
          prepared = await PreparedRuntimeRecipeTemplates.prepare({
            templates: originalTemplates, identity: captureFingerprintIdentity(),
            assertCurrent: assertTemplatesCurrent, assertPreparationCurrent: assertTemplatesCurrent,
          });
          prepared.assertCurrent();
        } catch (error) {
          prepared = undefined;
          // Original receipts remain readable without granting a new template identity.
          // Writer loss, source failures and arbitrary derivation failures still propagate.
          assertTemplatesCurrent();
          if (!(error instanceof HostFingerprintIdentityUnavailable) &&
              !(error instanceof ManagementCommandError && error.code === 'held') &&
              !(error instanceof RuntimeOwnerError && error.code === 'hold')) throw error;
        }
        assertTemplatesCurrent();
      }
      // Structurally retained but ineligible sources remain held by their original derived IDs.
      const retainedSources = sources?.retainedManagementState();
      for (const unavailable of retainedSources?.unavailable ?? [])
        management?.retainUnavailableRuntimeSource(unavailable);
      // Team probe profiles are admitted by their exact request, avoiding unrelated startup KDFs.
      for (const retained of retainedSources?.profiles ?? [])
        management?.admitRuntimeSourceProfile(retained);
      assertWriter();
      prepared?.assertCurrent();
      templates = prepared;
    });
    return initialization;
  };
  const management: ProviderManagementCoordinator | undefined = required
    ? new ProviderManagementCoordinator(profile.management ?? [], assertWriter, profile.owner.storageRoot, {
        onOAuthProgress, captureFingerprintIdentity, initializeProfiles: initialize,
        ...(sources ? { observeOriginalOpenCodeSource: (id, revision) => sources.observeOriginalOpenCodeSource(id, revision) } : {}),
        originalFingerprintIdentity: {
          observeExistingHeader: descriptor => {
            if (!identity) throw new ManagementCommandError('held');
            return identity.observeExistingHeader(descriptor);
          },
          captureOriginal: saved => {
            if (!identity) throw new ManagementCommandError('held');
            return identity.captureOriginal(saved);
          },
        },
        ...(processCustody ? { processCustody } : {}),
        ...(createManagementProcess ? { createProcess: createManagementProcess } : {}),
        ...(captureProcess ? { captureProcess } : {}),
      })
    : undefined;
  return {
    sources: profile.management?.length || hasCommands ? sources : undefined,
    management,
    initialize,
    async settlePreparations(): Promise<void> {
      if (initialization) await Promise.allSettled([initialization]);
    },
    captureFingerprintIdentity,
    captureTemplates,
  };
}
