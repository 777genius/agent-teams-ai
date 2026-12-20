import type { HostAccountSettingsChange, HostUnavailableReason } from '../../contracts/connections';
import type { BackendRoutingError, HandleBindingStore } from '../application/backendBinding';
import type { HostTeamOperationIntegration } from '../application/HostTeamOperations';
import type { TeamModelProbeIntents } from '../application/TeamModelProbeIntents';
import type { NativePromptSettingsSelection } from '../infrastructure/CapturedNativePromptOptions';
import type { DesktopBackendDescriptorSelection } from '../infrastructure/loadDesktopBackendDescriptor';
import type {
  CapturedClaudeConnection,
  CapturedRuntimeTransport,
  ClaudeConnectionReference,
} from '@agent-teams/legacy-agent-host/runtime-sources';
import type { ApplicationCommandRunner } from '@features/application-command-ledger';
import type { NativeNextPromptCandidate } from '@features/native-prompt-suggestions/contracts';

export type InitializationPhase =
  | 'descriptor'
  | 'owner-registration'
  | 'handle-read'
  | 'handle-publication'
  | 'default-owner';

export interface DesktopBackendFeatureOptions extends NativePromptSettingsSelection {
  captureRuntimeTransport?: () => CapturedRuntimeTransport;
  captureClaudeConnection?: (
    projectPath: string | null,
    original?: ClaudeConnectionReference
  ) => Promise<CapturedClaudeConnection | undefined>;
  /** Null is the safe default: no descriptor, handles or process launch. */
  descriptor: DesktopBackendDescriptorSelection | null;
  /** Selected default Host could not be prepared. Keep launch admission closed. */
  unavailableReason?: HostUnavailableReason;
  /** Trusted explicit Retry may initialize only an original unavailable, never-selected Host. */
  resolveFirstSelection?: (assertCurrent: () => void) => Promise<
    | (DesktopBackendDescriptorSelection & {
        accountSettingsChanged?: readonly HostAccountSettingsChange[];
      })
    | null
  >;
  accountSettingsChanged?: readonly HostAccountSettingsChange[];
  bindingDirectory: string;
  /** Trusted app-global preference source; never supplied by a renderer command. */
  reviewFlowDefaultsDirectory?: string;
  /** Private composition diagnostics; never serializes paths, payloads or raw errors. */
  onInitializationFailure?: (
    phase: InitializationPhase,
    code: BackendRoutingError['code'] | 'unexpected'
  ) => void;
  /** Existing durable storage port, useful for composing the app's chosen persistence. */
  bindings?: HandleBindingStore;
  /** Existing durable Main ledger is supplied before renderer work admission. */
  commandRunner?: () => ApplicationCommandRunner | null;
  modelIntents?: TeamModelProbeIntents;
  /** Existing app-owned credential/source lifecycle, supplied before UI work admission. */
  teamOperations?: () => HostTeamOperationIntegration | undefined;
  /** Trusted Desktop composition supplies the existing monetary launch policy. */
  assertTeamBudgetAdmission?: (teamName: string) => Promise<void>;
  /** Ephemeral validated Host output; Main owns IPC/HTTP publication. */
  onNativePromptSuggestion?: (value: NativeNextPromptCandidate) => void;
}
