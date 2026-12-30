import type { NativeAttachmentCapabilities } from '../../attachments/attachmentTypes.js';
import type { ClaudeConfig, ClaudeDriverHost } from '@agent-teams/provider-implementations/claude';
import type {
  RegisteredProcessRootSource,
  RegisteredProcessCapture,
  RegistrarBinding,
} from '../../process/registeredProcessContracts.js';
import type { DriverFactory, OpenConfig, Session } from '@agent-teams/provider-session-contracts';
import type { TeamMcpEndpoint, TeamMcpConnection } from '../../mcp/contracts.js';
import type { NativeContextEvidence } from '../../team-launch/contracts.js';
import type { RuntimeMemberProfile } from '../../composition/runtimeProfile.js';
import type { ToolEvidenceCapture } from '../../evidence/captureContracts.js';
import type { CodexEvidenceCapture } from '../../evidence/codexCaptureContracts.js';
import type { OpenCodeEvidenceCapture } from '../../evidence/opencodeCaptureContracts.js';
import type { NativeSessionCommandCapability } from '../../team/nativeSessionCommand.js';
import type { WindowsServiceIntent } from '../../owned-process/retainedServiceContracts.js';
import type {
  HostWindowsLaunch,
  PreparedHostLauncher,
} from '../../owned-process/HostWindowsLaunch.js';
import type { RuntimeSourceProcessOrigin } from '../../composition/runtimeSourceProcessOrigin.js';
import type { RuntimeProcessOutput } from '../../runtime/providerActivityContracts.js';
import type { AcceptedOpenCodeV2FileKey } from './OpenCodeV2SelectedFileKey.js';
import type { PreparedOpenCodeAccount } from './PreparedOpenCodeAccount.js';
import type { PreparedOpenCodeV2EmbeddedCheckpoint } from './OpenCodeV2EmbeddedCheckpoint.js';
import type { PreparedOpenCodeV2MemberBinding } from './PreparedOpenCodeV2MemberBinding.js';

/** Host-authenticated, optional native observation; never transports a product command. */
export interface MemberPromptSuggestionBinding {
  readonly eligible: (input: Readonly<{ inputId: string; operationRef: string }>) => boolean;
  readonly offer: (
    candidate: Readonly<{
      provider: 'claude' | 'codex';
      sessionRef: string;
      inputId: string;
      operationRef: string;
      nativeSessionRef: string;
      nativeTurnRef?: string;
      text: string;
    }>
  ) => void;
}

export interface MemberProviderContext {
  claudeConnection?: import('../../management/claudeConnection.js').PreparedClaudeConnection;
  runtimeTransport?: import('../../management/runtimeTransport.js').PreparedRuntimeTransport;
  profile: RuntimeMemberProfile;
  /** Proven earlier selection of the checkpoint when this Restore changes model or effort. */
  restored?: {
    profile: RuntimeMemberProfile;
    attachments: Pick<NonNullable<ClaudeConfig['attachments']>, 'model' | 'revision' | 'mimeTypes'>;
  };
  processCustody?: RegisteredProcessRootSource;
  /** Private original Main launch capability for process-backed providers. */
  retainedWindowsLaunch?: HostWindowsLaunch;
  preparedLauncher?: PreparedHostLauncher;
  processOrigin?: RuntimeSourceProcessOrigin;
  request: OpenConfig;
  endpoint: TeamMcpEndpoint;
  connection: TeamMcpConnection;
  instructions: string;
  promptSuggestions?: MemberPromptSuggestionBinding;
  subagents?: import('@agent-teams/provider-implementations/claude').ClaudeSubagentPort;
  attachments?: NonNullable<ClaudeConfig['attachments']>;
  toolEvidence?: ToolEvidenceCapture;
  codexEvidence?: CodexEvidenceCapture;
  opencodeEvidence?: OpenCodeEvidenceCapture;
  isCurrent(): boolean;
  canAllocate(): boolean;
  /** Exact consumed preparation's private credential commitment; checkpoint continuation uses its original scope. */
  assertReadinessCredential?(scopeDigest: string): void;
  /** Nominal original selected-file proof; never a serialized selector or new allocation grant. */
  readinessFileKey?: AcceptedOpenCodeV2FileKey;
  /** Original preclaim proofs; native open only consumes them. */
  preparedOpenCodeAccount?: PreparedOpenCodeAccount;
  preparedOpenCodeCheckpoint?: PreparedOpenCodeV2EmbeddedCheckpoint;
  preparedOpenCodeBinding?: PreparedOpenCodeV2MemberBinding;
  /** One synchronous read-only observation of the prepared sources: their Team authority is
   * checked before and after `read`, not again for each nested source check inside it. */
  observePreparedOpenCode?<T>(read: () => T): T;
  /** Team-fenced physical capture; original Runtime input is checked by the outer MCP wrapper. */
  canCaptureRegisteredProcess?(): boolean;
  readCheckpoint(reference: string, request: OpenConfig): Promise<unknown>;
  readCheckpointSource?: NonNullable<ClaudeDriverHost['readCheckpointSource']>;
  /**
   * For the exact selected restore whose released source lineage never accepted an input:
   * the native session of every link (source first), each of which must have no transcript.
   */
  proveTurnlessCheckpoint?(reference: string, request: OpenConfig): readonly string[] | undefined;
  observeProcessOutput?(observation: RuntimeProcessOutput): void;
  onProgress(): void;
}

export interface MemberProvider {
  factory: DriverFactory;
  readonly attachmentCapabilities?: Readonly<NativeAttachmentCapabilities>;
  /** Live captured provider capability, never a renderer-declared provider or arbitrary skill path. */
  sessionCommands?(): readonly NativeSessionCommandCapability[];
  captureRegisteredProcess?(pid: number, registrar: RegistrarBinding): RegisteredProcessCapture;
  prepareRegisteredWindowsProcess?(pid: number, registrar: RegistrarBinding): WindowsServiceIntent;
  isReady(): boolean;
  /** True only for a permanently revoked selected file credential on this original member. */
  selectedFileCredentialLost?(): boolean;
  /** Installed exact initial context, acknowledged through successful D native configuration/readiness. */
  initialContextEvidence?(): NativeContextEvidence | undefined;
  /** Composition-only final evidence for Runtime's original closing/owned/idle session. */
  checkpointBeforeClose?(sessionRef: string): ReturnType<Session['checkpoint']>;
  seal(): void;
  cleanup(): Promise<boolean>;
}
