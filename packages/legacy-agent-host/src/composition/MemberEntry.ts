import type { TeamHostProfile } from './TeamHost.js';
import type { RuntimeMemberProfile } from './runtimeProfile.js';
import type { TeamOwner } from '../team/TeamOwner.js';
import type { TeamRuntimeCapture } from '../team/runtimeRegistrationContracts.js';
import type { DeliveryBinding } from '../team/contracts.js';
import type { OpenConfig } from '@agent-teams/provider-session-contracts';
import type { RuntimeBinding } from '../runtime/contracts.js';
import type { MemberProvider } from '../adapters/providers/MemberProvider.js';
import type { TeamMcpEndpoint } from '../mcp/contracts.js';
import type { LiveRuntimeCapture } from './liveRuntimeCaptureSchema.js';
import type { PreparedRuntimeProfileIdentity } from './PreparedRuntimeRecipeTemplates.js';
import type { ProfileDigestIdentity } from '../management/commandIdentity.js';
import type { TeamRuntimeSelection } from '../team/ports.js';
import type { RuntimeSourceProcessOrigin } from './runtimeSourceProcessOrigin.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import type { SecretFingerprintKdf } from '../management/secretFingerprint.js';

export interface HostedTeam {
  definition: TeamHostProfile['teams'][number];
  owner: TeamOwner;
  connection: ReturnType<TeamOwner['connect']>;
  /** Immutable product source of this native capture; absent only for initial descriptors. */
  configurationRevision?: string;
  launchId?: string;
  capture?: import('../contracts.js').JsonValue;
  operatorPrincipalId?: string;
}

export interface MemberProfilePairs {
  configurationDigest: string;
  configurationIdentity?: ProfileDigestIdentity;
  baseConfigurationDigest: string;
  baseConfigurationIdentity?: ProfileDigestIdentity;
}

/** An actual owner read; an absent selection does not imply an absent old definition. */
export interface MemberProfileOriginal {
  selection: TeamRuntimeSelection | undefined;
  pairs: MemberProfilePairs | undefined;
}

export interface MemberObservationProjection {
  ownerId: string;
  team: HostedTeam;
  baseProfile: RuntimeMemberProfile;
  assertOriginal(): void;
  captureFingerprintIdentity?(
    descriptor: Readonly<SecretFingerprintKdf>
  ): CapturedHostFingerprintIdentity;
  /** Error routing only; this flag never grants historical digest compatibility. */
  restoring?: boolean;
}

export interface MemberObservationOptions extends MemberObservationProjection {
  observedOriginal?: MemberProfileOriginal;
  readOriginal(): MemberProfileOriginal;
}

export type RuntimeMemberProfileMetadata = Pick<
  RuntimeMemberProfile,
  | 'teamId'
  | 'memberId'
  | 'principalId'
  | 'sessionId'
  | 'generation'
  | 'configRevision'
  | 'provider'
  | 'cwd'
> & { nativeGeneration?: 'v2' };

/** Original inventory only. This value contains no prepared material or native capability. */
export interface RuntimeMemberObservation {
  profile: RuntimeMemberProfileMetadata;
  configuration?: ReturnType<typeof import('./launchConfiguration.js').selectedLaunchConfiguration>;
  profilePairs: MemberProfilePairs | undefined;
  selection?: TeamRuntimeSelection;
  team: HostedTeam;
  delivery: DeliveryBinding;
  binding: RuntimeBinding;
  config: OpenConfig;
  /** Structural custody only; original Stop/cleanup does not need private material or Header. */
  assertOriginal(): void;
  /** Marked pair comparisons observe the existing Header, without creating or deriving. */
  assertProfileIdentity(): void;
  /** An actual original owner read; a missing getter never proves source absence. */
  readSourceOriginal?(): {
    reference: import('./runtimeSourceContracts.js').RuntimeSourceReference | undefined;
    projectPath: string | null;
  };
}

/** A fresh private inventory witness; it contains no material or execution authority. */
export type RuntimeMemberOriginal = Pick<RuntimeMemberObservation, 'binding' | 'assertOriginal'>;

/** Selected preparation stays with the same original inventory owner; this row is never runnable. */
export interface RuntimeMemberPreparation {
  /** An actual owner getter refreshes this view after its own selected transitions. */
  readonly observation: RuntimeMemberObservation;
  /** Fresh private binding and close; never retained across inventory passes. */
  captureOriginal?(): RuntimeMemberOriginal;
  prepare(assertPreparationCurrent: () => void): Promise<MemberEntry>;
}

export interface RuntimeOriginalInventory {
  team: HostedTeam;
  rows: RuntimeMemberPreparation[];
  initial: boolean;
  registration?: TeamRuntimeCapture;
  readInitial?(): readonly RuntimeMemberObservation[];
}

export interface MemberEntry {
  profile: RuntimeMemberProfile;
  baseProfile: RuntimeMemberProfile;
  baseProfileIdentity: PreparedRuntimeProfileIdentity;
  profileIdentity: PreparedRuntimeProfileIdentity;
  /** Captured by qualification/adoption from the actual owner reader, never a caller DTO. */
  readProfilePairs(): MemberProfilePairs;
  readProfileOriginal(): MemberProfileOriginal;
  /** Presence is authoritative, including an actual original with no external source. */
  readProcessOrigin?(): RuntimeSourceProcessOrigin | undefined;
  selection?: TeamRuntimeSelection;
  liveRosterCapture?: LiveRuntimeCapture;
  initialModelAdmission?: import('./initialRuntimeModelAdmission.js').InitialRuntimeMemberAdmission;
  /** One original scheduled opening; never serialized or shared with another invocation. */
  modelReadinessFileHandoff?: import('./prepareTeamModelReadiness.js').MemberModelReadinessFileHandoff;
  team: HostedTeam;
  delivery: DeliveryBinding;
  binding: RuntimeBinding;
  config: OpenConfig;
  settleWorkSync?: () => Promise<{ held: { commandId: string; code: 'hold' | 'forbidden' }[] }>;
  provider?: MemberProvider;
  endpoint?: TeamMcpEndpoint;
  endpointExpiresAtMs?: number;
}
