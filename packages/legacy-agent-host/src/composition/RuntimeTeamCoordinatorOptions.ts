import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import type { TeamMcpGroupPort } from '../mcp/groupChatTools.js';
import type { TeamMcpCrossTeamPort } from '../mcp/nativeCrossTeamContracts.js';
import type { HostWindowsLaunch } from '../owned-process/HostWindowsLaunch.js';
import type { RuntimeBinding } from '../runtime/contracts.js';
import type { TeamProbeManagement } from './captureTeamProbePreparation.js';
import type { createHostWorkSyncComposition } from './createHostWorkSyncComposition.js';
import type { createRuntimeMemberProviderFactory, MemberInputCapture } from './createRuntimeMemberProviderFactory.js';
import type { NativeMemberModelPreflight } from './createRuntimeNativeMemberCreation.js';
import type { HostedTeam, MemberEntry } from './MemberEntry.js';
import type { ReadinessManagement } from './PreparedModelReadinessSource.js';
import type { PreparedRuntimeRecipeTemplates } from './PreparedRuntimeRecipeTemplates.js';
import type { PrepareRuntimeRecipeTemplates } from './PreparedRuntimeRecipeTemplates.js';
import type { SecretFingerprintKdf } from '../management/secretFingerprint.js';
import type { ProcessCustody } from './processCustody.js';
import type { RuntimeRecipeSources } from './runtimeSourceContracts.js';
import type { TeamHostProfile } from './TeamHost.js';

export type RuntimeTeamCoordinatorOptions = {
  profile: TeamHostProfile;
  captureFingerprintIdentity(descriptor?: Readonly<SecretFingerprintKdf>): CapturedHostFingerprintIdentity;
  prepareTemplates?: PrepareRuntimeRecipeTemplates;
  sources?: RuntimeRecipeSources;
  initializeSources?(): Promise<void>;
  captureTemplates?(): PreparedRuntimeRecipeTemplates | undefined;
  modelReadiness?: TeamProbeManagement & ReadinessManagement;
  teams: ReadonlyMap<string, HostedTeam>;
  assertWriter(): void;
  processCustody?: ProcessCustody;
  retainedWindowsLaunch?: HostWindowsLaunch;
  workSync?: ReturnType<typeof createHostWorkSyncComposition>;
  nativeMemberModelPreflight?: NativeMemberModelPreflight;
  groups?(
    entry: MemberEntry,
    capture: MemberInputCapture,
    current: () => boolean
  ): TeamMcpGroupPort;
  crossTeam?(
    team: HostedTeam,
    principalId: string,
    binding: RuntimeBinding,
    isCurrent: () => boolean
  ): TeamMcpCrossTeamPort;
} & Pick<
  Parameters<typeof createRuntimeMemberProviderFactory>[0],
  'createProvider' | 'promptSuggestionProviders' | 'onPromptSuggestion'
>;
