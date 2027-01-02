import type {
  BackendAttachmentChunk,
  BackendAttachmentMetadata,
  BackendMessageAttachmentRead,
  BackendMessageAttachmentsRead,
  BackendTaskAttachmentRead,
} from './attachments';
import type {
  AutonomousGoalControl,
  AutonomousGoalOptions,
  AutonomousGoalStatus,
} from './autonomousGoal';
import type { BackendMemberCheckpoints } from './checkpoints';
import type { AgentBackendConnectionsApi } from './connections';
import type {
  BackendCrossTeamLookup,
  BackendCrossTeamOperationPayloads,
  BackendCrossTeamOutbox,
  BackendCrossTeamReceipt,
} from './crossTeam';
import type { BackendGroupPayloads, BackendGroupValue } from './groupChats';
import type { BackendHandle } from './index';
import type {
  BackendLaunchConfiguration,
  BackendLaunchConfigurationView,
  BackendLaunchModelConfigurationView,
  BackendLaunchModelPreparation,
  BackendLaunchModelProbe,
  BackendLaunchModelProbeStatus,
  BackendLaunchModelSelection,
  BackendLaunchSnapshot,
} from './launch';
import type { BackendLeadActivity, BackendLeadContext } from './lead';
import type {
  BackendTeamActivityLogs,
  BackendTeamActivityLogsQuery,
  BackendTeamActivityStats,
} from './logStats';
import type {
  BackendMemberActionPayloads,
  BackendMemberActionRead,
  BackendMemberActionView,
} from './memberActions';
import type {
  BackendProcessCatalog,
  BackendProcessOperationPayloads,
  BackendProcessPending,
  BackendProcessReceipt,
} from './processes';
import type { BackendProjectContextOperations } from './projectContext';
import type {
  BackendLaunchRestorations,
  BackendResumePreparation,
  BackendResumePrepareRequest,
} from './restorations';
import type { BackendReviewOperationPayloads, BackendReviewValue } from './review';
import type { BackendReviewFlowView } from './reviewFlow';
import type { AgentBackendReviewWatchApi } from './reviewWatch';
import type {
  BackendRosterConfiguration,
  BackendRosterReceipt,
  BackendRosterReplacement,
} from './roster';
import type { BackendTeamSessionHistory, BackendTeamSessionPage } from './sessionHistory';
import type { StoppedTeamImportApi } from './stoppedImport';
import type { BackendTeamChanges } from './teamChanges';
import type { BackendTeamLifecyclePayloads, BackendTeamLifecycleValue } from './teamLifecycle';
import type { BackendTeamMessagesPage, BackendTeamSnapshot } from './teamSnapshot';
import type {
  BackendInteractionPreview,
  BackendToolApprovalPayloads,
  BackendToolApprovalSettingsView,
} from './toolApprovals';
import type { NativeAttachmentCapabilities } from '@agent-teams/legacy-agent-host/attachments/attachmentTypes';
import type {
  AttachmentReference,
  AttachmentUpload,
  AttachmentUploadResult,
} from '@agent-teams/legacy-agent-host/attachments/contracts';
import type { GroupSendRefusalCode } from '@agent-teams/legacy-agent-host/group-chats/contracts';
import type { TaskSubmissionProof } from '@agent-teams/legacy-agent-host/team/command-proof';
import type { TeamTaskWithKanban } from '@shared/types/team';
import type { HostSubagentActivity } from '@shared/types/teamActivity';
export type { BackendCheckpointAvailabilityReason, BackendMemberCheckpoints } from './checkpoints';
export type {
  BackendLaunchRestorations,
  BackendResumeChoice,
  BackendResumePreparation,
  BackendResumePrepareRequest,
} from './restorations';

export const AGENT_BACKEND_INVOKE_CHANNEL = 'agentBackend:invoke';
export const AGENT_BACKEND_OPERATIONS_ROUTE = '/api/agent-backend/operations';

export interface BackendTaskRef {
  taskId: string;
  displayId: string;
  teamName: string;
}

export interface BackendTaskRecipient {
  name: string;
  memberId: string;
  runId: string;
  generation: string;
  requireIdle?: true;
}

export interface BackendOperationPayloads
  extends
    BackendProjectContextOperations,
    BackendGroupPayloads,
    BackendReviewOperationPayloads,
    BackendTeamLifecyclePayloads,
    BackendToolApprovalPayloads,
    BackendCrossTeamOperationPayloads,
    BackendProcessOperationPayloads,
    BackendMemberActionPayloads {
  'attachment.upload': AttachmentUpload;
  'task.attachment.add': { taskId: string; attachment: AttachmentReference };
  'task.attachment.remove': { taskId: string; attachmentId: string };
  'task.attachment.read': BackendTaskAttachmentRead;
  'message.attachment.read': BackendMessageAttachmentRead;
  'message.attachments.read': BackendMessageAttachmentsRead;
  'task.create': {
    subject: string;
    groupChatId?: string;
    description?: string;
    owner?: string;
    blockedBy?: string[];
    related?: string[];
    prompt?: string;
    promptTaskRefs?: BackendTaskRef[];
    startImmediately?: boolean;
    notifyOwner?: false;
    expectedRecipient?: BackendTaskRecipient;
    descriptionTaskRefs?: BackendTaskRef[];
  };
  'task.update': { taskId: string; subject?: string; description?: string };
  'task.start': {
    taskId: string;
    notification: 'legacy' | 'user';
    expectedRecipient?: BackendTaskRecipient;
  };
  'task.board.clear': { taskId: string };
  'team.review-flow.read': Record<string, never>;
  'task.board.review-flow': {
    settings: {
      reviewFlow: 'agent_approval' | 'human_approval' | 'lead_then_human';
      reviewFlowPrompt: string;
    } | null;
  };
  'task.board.order': {
    columnId: 'todo' | 'in_progress' | 'done' | 'review' | 'approved';
    orderedTaskIds: string[];
  };
  'task.relationship': {
    taskId: string;
    targetId: string;
    type: 'blockedBy' | 'blocks' | 'related';
    action: 'add' | 'remove';
  };
  'task.clarification': { taskId: string; value: 'lead' | 'user' | null };
  'task.assign': { taskId: string; owner: string | null };
  'task.lifecycle': {
    taskId: string;
    action: 'start' | 'complete' | 'delete' | 'restore' | 'pending';
  };
  'task.review':
    | { taskId: string; action: 'request'; reviewer?: string }
    | { taskId: string; action: 'start' }
    | { taskId: string; action: 'disapprove' }
    | { taskId: string; action: 'complete'; expectedReviewRequestId: string; note?: string }
    | {
        taskId: string;
        action: 'approve';
        note?: string;
        notifyOwner?: boolean;
        suppressTaskComment?: boolean;
      }
    | {
        taskId: string;
        action: 'request_changes';
        comment: string;
        taskRefs?: BackendTaskRef[];
        expectedReviewRequestId?: string;
      };
  'task.comment': {
    taskId: string;
    text: string;
    answerClarificationRequestId?: string;
    taskRefs?: BackendTaskRef[];
    attachments?: AttachmentReference[];
  };
  'goal.control': AutonomousGoalControl;
  'message.send': {
    autonomousGoal?: AutonomousGoalOptions;
    to: string;
    text: string;
    taskRefs?: BackendTaskRef[];
    messageId?: string;
    summary?: string;
    actionMode?: 'do' | 'ask' | 'delegate';
    nativeCommand?: true;
    attachments?: AttachmentReference[];
  };
  'team.activity.logs.read': BackendTeamActivityLogsQuery;
  'team.activity.stats.read': { memberName: string };
  'team.lead.activity.read': Record<string, never>;
  'team.lead.context.read': Record<string, never>;
  'task.get': { taskId: string };
  'tasks.list': { deleted?: true; cursor?: string };
  'tasks.inventory': import('./taskInventory').BackendTaskInventoryQuery;
  'team.snapshot': { cursor?: string };
  /** Fresh owner-authorized immutable binding name; no product history or launch authority. */
  'team.identity.read': Record<string, never>;
  'team.messages.page': { cursor?: string; limit?: number; groupChatId?: string };
  'team.changes.read': { cursor?: string };
  'team.roster.read': Record<string, never>;
  'team.roster.lookup': { expected?: BackendRosterReplacement };
  'team.roster.replace': BackendRosterReplacement;
  'team.launch.capture':
    | { initial: true }
    | {
        rosterCommandId: string;
        modelPreparation?: BackendLaunchModelPreparation;
      };
  /**
   * `requireReleased` (never with `launchId`): without a current launch, null is returned only
   * with the Host's proof that no launch is opening and every original resource is released;
   * otherwise the read is refused with `hold`.
   */
  'team.launch.read':
    | { launchId?: string; requireReleased?: never }
    | { requireReleased: true; launchId?: never };
  'team.launch.configuration.read': { launchId?: string };
  /** The Launch dialog project; the Host applies it only to a definition awaiting one. */
  'team.launch.model.configuration.read': { projectPath?: string };
  'team.launch.restorations.read': { launchId: string };
  'team.launch.resume.prepare': BackendResumePrepareRequest;
  'team.launch.probe.start': BackendLaunchModelSelection;
  'team.launch.probe.read': BackendLaunchModelSelection;
  'team.launch.probe.cancel': BackendLaunchModelSelection;
  /** Waiting observation only; the outcome is always read through `team.launch.probe.read`. */
  'team.launch.probe.status': BackendLaunchModelSelection;
  'team.launch.start': {
    launchId: string;
    rosterRevision: string;
    modelPreparation?: BackendLaunchModelPreparation;
    configuration?: BackendLaunchConfiguration;
    /** Omitted uses the saved prompt; null is a bootstrap-only launch. */
    initialPrompt?: string | null;
  };
  'team.launch.retry': {
    launchId: string;
    rosterRevision: string;
    attemptId: string;
    memberIds: string[];
    expectedAttemptId?: string;
  };
  'command.lookup': Record<string, never>;
  'host.recovery.capture': Record<string, never>;
  'host.recovery.start': { capability: string };
  'runtime.open': { memberId: string; expectedGeneration?: string };
  'runtime.read': {
    memberId: string;
    expectedGeneration?: string;
    /** Optional read-only Host proof of the original native suggestion input. */
    nativePromptProof?: { inputId: string; operationRef: string };
    recoveryInputId?: string;
  };
  'runtime.activity.snapshot': { memberId: string; expectedGeneration?: string };
  'runtime.activity.feed': { memberId: string; cursor: string; expectedGeneration?: string };
  'runtime.dispatch': { memberId: string; expectedGeneration?: string };
  'runtime.recovery.send': {
    memberId: string;
    expectedGeneration: string;
    inputId: string;
    sourceMessageId: string;
    text: string;
  };
  'runtime.stop': { memberId: string; expectedGeneration?: string };
  'runtime.interrupt': { memberId: string; inputId: string; expectedGeneration?: string };
  'runtime.interaction': {
    memberId: string;
    expectedGeneration?: string;
    inputId: string;
    interactionRef: string;
    reply:
      | { kind: 'permission'; decision: 'allow' | 'deny' }
      | { kind: 'question'; answers: Record<string, string>; decision?: never }
      | { kind: 'question'; decision: 'deny'; answers?: never };
  };
  'runtime.reconcile': { memberId: string; expectedGeneration?: string };
  'runtime.checkpoint': { memberId: string; checkpointId: string; expectedGeneration?: string };
  'runtime.checkpoints.read': { memberId: string; expectedGeneration: string };
  'runtime.restore': {
    memberId: string;
    reference: string;
    expectedGeneration: string;
    resumeId?: string;
  };
}

export type BackendOperation = keyof BackendOperationPayloads;
export type BackendOperationRequest = {
  [Operation in BackendOperation]: {
    readonly handle: BackendHandle;
    /** Supplied once by the caller; read operations do not persist a command receipt. */
    readonly commandId: string;
    readonly operation: Operation;
    readonly payload: BackendOperationPayloads[Operation];
  };
}[BackendOperation];

export type BackendHostRecoveryRequest = Extract<
  BackendOperationRequest,
  {
    operation: 'host.recovery.capture' | 'host.recovery.start';
  }
>;
export type BackendHostRecoveryResult =
  | { phase: 'ready' }
  | { phase: 'captured'; capability: string };

export interface BackendComment {
  id: string;
  author?: string;
  text?: string;
  createdAt?: string;
  type?: string;
  taskRefs?: BackendTaskRef[];
  attachments?: BackendAttachmentMetadata[];
}

export interface BackendDeletedTasks {
  kind: 'deleted-tasks';
  teamName: string;
  tasks: TeamTaskWithKanban[];
  /** Signed original-Owner continuation; Trash snapshots are all-or-nothing in UI. */
  revision?: string;
  nextCursor?: string | null;
  taskTotal?: number;
  taskParts?: BackendTeamSnapshot['taskParts'];
}

export interface BackendTask {
  groupChatId?: string;
  historyEvents?: import('@shared/types/team').TaskHistoryEvent[];
  id: string;
  status: string;
  needsClarification?: 'lead' | 'user';
  clarificationRequestId?: string;
  clarificationRequestedAt?: string;
  reviewState?: 'none' | 'review' | 'reviewed' | 'approved' | 'needsFix';
  subject?: string;
  description?: string;
  displayId?: string;
  owner?: string;
  blocks?: string[];
  blockedBy?: string[];
  related?: string[];
  descriptionTaskRefs?: BackendTaskRef[];
  prompt?: string;
  promptTaskRefs?: BackendTaskRef[];
  comments?: BackendComment[];
  attachments?: BackendAttachmentMetadata[];
}

export type BackendTaskSubmissionCommand = {
  [K in 'task.create' | 'task.comment']: {
    commandId: string;
    operation: K;
    payload: BackendOperationPayloads[K];
  };
}['task.create' | 'task.comment'];

export interface BackendCommandReceipt {
  /** Strict projection of the actual original command; never a renderer-invented proof. */
  taskSubmission?: BackendTaskSubmissionCommand;
  /** Original Host command digest; large text is restored only after exact proof checks. */
  taskSubmissionProof?: TaskSubmissionProof;
  /** Main verified the exact original policy marker, emitted only without product effects. */
  taskSubmissionNoEffect?: true;
  commandId: string;
  phase: 'prepared' | 'applying' | 'completed' | 'rejected' | 'held';
  operation:
    | 'task.create'
    | 'task.update'
    | 'task.assign'
    | 'task.start'
    | 'task.lifecycle'
    | 'task.comment'
    | 'task.attachment.add'
    | 'task.attachment.remove'
    | 'task.review'
    | 'task.board.clear'
    | 'task.board.order'
    | 'task.board.review-flow'
    | 'task.relationship'
    | 'task.clarification'
    | 'message.send';
  task?: BackendTask;
  comment?: BackendComment;
  messageId?: string;
  deliveryId?: string;
  /** Exact original message delivery, available only from an authorized completed command lookup. */
  messageDelivery?: { memberId: string; generation: string; inputId: string };
  notifiedOwner?: boolean;
}

export interface BackendRuntimeSnapshot {
  memberId: string;
  attachmentCapabilities?: NativeAttachmentCapabilities;
  sessionCommands?: readonly { name: string; description: string }[];
  generation?: string;
  phase: string;
  sealed: boolean;
  custody: 'owned' | 'released' | 'unknown';
  nativeReady: boolean;
  attached: boolean;
  /** Only present for an explicitly requested read-only original operation proof. */
  nativePromptCurrent?: boolean;
  recoveryEffects?: 'answered' | 'none' | 'unknown';
  recoverySourceMessageId?: string;
  inputs: {
    inputId: string;
    phase: string;
    terminal?: 'succeeded' | 'failed' | 'cancelled';
    terminalCode?: 'output-limit' | 'unavailable';
  }[];
  interactions: {
    interactionRef: string;
    inputId: string;
    kind: 'permission' | 'question';
    expiresAt: number;
    phase: string;
  }[];
  diagnostic?: string;
}

export interface BackendCheckpoint {
  checkpointId: string;
  status: 'published' | 'unsupported' | 'held';
  reference?: string;
}

/** Normalized content only; no provider envelopes, native IDs or technical operation refs. */
export type BackendActivityValue =
  | null
  | boolean
  | number
  | string
  | BackendActivityValue[]
  | { [key: string]: BackendActivityValue };

export interface BackendActivityState {
  phase: string;
  custody: 'owned' | 'released' | 'unknown';
  sealed: boolean;
  nativeReady: boolean;
  queuedInputs: number;
  activeInputs: number;
  partial: boolean;
  control: { inputId: string; phase: 'pending' | 'unknown' } | null;
  diagnostic: string | null;
  interactions: BackendRuntimeSnapshot['interactions'];
}

export type BackendActivityData =
  | HostSubagentActivity
  | {
      kind: 'text';
      messageRef: string;
      block: number;
      text: string;
      phase: 'snapshot' | 'complete';
    }
  | {
      kind: 'thinking';
      messageRef: string;
      block: number;
      text: string;
      phase: 'snapshot' | 'complete';
    }
  | { kind: 'process-output'; stream: 'stderr'; text: string }
  | { kind: 'tool'; messageRef: string; toolRef: string; name: string; input: BackendActivityValue }
  | { kind: 'tool-result'; toolRef: string; content: BackendActivityValue; isError: boolean }
  | { kind: 'usage'; inputTokens?: number; outputTokens?: number; cumulativeCostUsd?: number }
  | { kind: 'compaction'; sourceRef: string; reason: 'manual' | 'automatic' | 'unknown' }
  | { kind: 'result'; outcome: 'succeeded' | 'failed' | 'cancelled' | 'unknown'; code?: string }
  | {
      kind: 'interaction';
      interactionRef: string;
      request:
        | { kind: 'permission'; tool: string; input: BackendActivityValue }
        | { kind: 'question'; questions: BackendActivityValue };
    }
  | { kind: 'diagnostic'; code: string }
  | { kind: 'state'; state: BackendActivityState }
  | { kind: 'gap'; reason: BackendActivityGap['reason'] };

export interface BackendActivityEvent {
  sequence: number;
  eventId: string;
  /** Original Host observation time; absent on older retained events. */
  observedAt?: string;
  inputId?: string;
  data: BackendActivityData;
}

export interface BackendActivityGap {
  reason:
    | 'retention'
    | 'incarnation'
    | 'cursor'
    | 'oversized'
    | 'unsupported'
    | 'unattributed'
    | 'storage'
    | 'state-unpublished';
}

export interface BackendActivityFeed {
  memberId: string;
  /** Opaque, resource-qualified continuation. Clients must not construct or alter it. */
  cursor: string;
  retainedFrom: number;
  events: BackendActivityEvent[];
  hasMore: boolean;
  gap?: BackendActivityGap;
}

export interface BackendActivitySnapshot extends BackendActivityFeed {
  state: BackendActivityState | null;
  latest: {
    text: BackendActivityEvent[];
    tools: BackendActivityEvent[];
    usage: BackendActivityEvent[];
    compaction: BackendActivityEvent | null;
    subagents?: BackendActivityEvent[];
    interactions: BackendActivityEvent[];
  };
}

export type BackendOperationResult =
  | {
      ok: true;
      value:
        | BackendGroupValue
        | BackendTeamLifecycleValue
        | BackendToolApprovalSettingsView
        | BackendInteractionPreview
        | AttachmentUploadResult
        | BackendAttachmentMetadata[]
        | BackendAttachmentChunk
        | BackendProcessCatalog
        | BackendMemberActionView
        | BackendMemberActionRead
        | BackendProcessReceipt
        | BackendProcessPending[]
        | BackendReviewValue
        | BackendCrossTeamReceipt
        | BackendCrossTeamOutbox
        | BackendCrossTeamLookup
        | BackendTeamActivityLogs
        | BackendTeamActivityStats
        | BackendTeamSessionHistory
        | BackendTeamSessionPage
        | BackendLeadActivity
        | BackendLeadContext
        | { kind: 'team_identity'; teamName: string }
        | BackendTeamSnapshot
        | AutonomousGoalStatus
        | import('./projectContext').BackendProjectContextSnapshot
        | import('./projectContext').BackendProjectLaunchSource
        | BackendReviewFlowView
        | BackendTeamMessagesPage
        | BackendRosterConfiguration
        | BackendRosterReceipt
        | BackendTeamChanges
        | BackendLaunchSnapshot
        | BackendLaunchModelConfigurationView
        | BackendLaunchConfigurationView
        | BackendLaunchModelProbe
        | BackendLaunchModelProbeStatus
        | BackendTask
        | BackendTask[]
        | import('./taskInventory').BackendTaskInventory
        | BackendDeletedTasks
        | BackendCommandReceipt
        | BackendRuntimeSnapshot
        | BackendHostRecoveryResult
        | BackendCheckpoint
        | BackendMemberCheckpoints
        | BackendLaunchRestorations
        | BackendResumePreparation
        | BackendActivityFeed
        | BackendActivitySnapshot
        | null;
    }
  | {
      ok: false;
      code:
        | 'invalid'
        | 'conflict'
        | 'forbidden'
        | 'hold'
        | 'stop-required'
        | 'lead-busy'
        | 'lead-restart-rolled-back'
        | 'busy'
        | 'unavailable'
        | 'budget-blocked'
        | 'shutting-down'
        | GroupSendRefusalCode;
      outcome: 'not-dispatched' | 'rejected' | 'unknown';
      budgetReason?: 'monthly-limit';
      /** The Host's stable kebab-case refusal code; never a path or native text. */
      reason?: string;
    };

export interface AgentBackendApi
  extends AgentBackendConnectionsApi, Partial<AgentBackendReviewWatchApi>, StoppedTeamImportApi {
  invoke(request: BackendOperationRequest): Promise<BackendOperationResult>;
}

/** App API fragment shared by Electron preload and the HTTP-backed app client. */
export interface AgentBackendElectronApi {
  agentBackend: AgentBackendApi;
}
