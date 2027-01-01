import type { CapturedGroupIntent } from '../group-chats/groupCommandRecords.js';
import type { AttachmentReference } from '../attachments/uploadContracts.js';
import type { CapturedCrossTeamIntent } from '../cross-team/contracts.js';
import type { JsonValue } from '../contracts.js';
export { modelSelectionSchema } from '../modelSelection.js';
export { taskInventorySchema } from './readContracts.js';
export type { AutonomousGoalOptions, GoalControl, GoalStatus } from './goalContracts.js';
export { AUTONOMOUS_GOAL_MAX_ATTEMPTS, AUTONOMOUS_GOAL_MAX_HOURS } from './goalContracts.js';
export type {
  ReplaceTeamRoster,
  TeamRosterConfiguration,
  TeamRosterReceipt,
  TeamMemberSettings,
  TeamSavedSettings,
} from './rosterContracts.js';

export interface TeamBinding {
  backendId: string;
  teamId: string;
  teamName: string;
}

export interface DeliveryBinding extends TeamBinding {
  runId: string;
  memberId: string;
  generation: string;
}

export interface TeamMember {
  memberId: string;
  name: string;
  role: 'lead' | 'member';
  /** Supplied by trusted composition, never inferred from a display name. */
  delivery?: DeliveryBinding;
  settings?: import('./rosterContracts.js').TeamMemberSettings | undefined;
}

export interface LeadRosterContext {
  teamName: string;
  teammates: { name: string; role?: string }[];
}

export interface TeamGrant {
  principalId: string;
  memberName: string;
  permissions: ('read' | 'task.write' | 'message.write' | 'process.write' | 'admin')[];
  revoked?: boolean;
  /** Monotonic for this captured principal; unrelated grants do not invalidate its intents. */
  revision?: number;
}

export interface TaskRef {
  taskId: string;
  displayId: string;
  teamName: string;
}

/** Optional caller precondition, checked inside the original Team fence before first admission. */
export interface ExpectedTaskRecipient {
  name: string;
  memberId: string;
  runId: string;
  generation: string;
  requireIdle?: true;
}

export interface TeamReviewFlowSettings {
  reviewFlow: 'agent_approval' | 'human_approval' | 'lead_then_human';
  reviewFlowPrompt: string;
}

export type TeamCommand = { commandId: string } & (
  | {
      operation: 'task.create';
      payload: {
        subject: string;
        groupChatId?: string;
        description?: string;
        owner?: string;
        blockedBy?: string[];
        related?: string[];
        prompt?: string;
        promptTaskRefs?: TaskRef[];
        startImmediately?: boolean;
        notifyOwner?: false;
        expectedRecipient?: ExpectedTaskRecipient;
        descriptionTaskRefs?: TaskRef[];
      };
    }
  | {
      operation: 'task.update';
      payload: { taskId: string; subject?: string; description?: string };
    }
  | {
      operation: 'task.board.clear';
      payload: { taskId: string };
    }
  | {
      operation: 'task.board.order';
      payload: {
        columnId: 'todo' | 'in_progress' | 'done' | 'review' | 'approved';
        orderedTaskIds: string[];
      };
    }
  | {
      operation: 'task.board.review-flow';
      payload: { settings: TeamReviewFlowSettings | null };
    }
  | {
      operation: 'task.relationship';
      payload: {
        taskId: string;
        targetId: string;
        type: 'blockedBy' | 'blocks' | 'related';
        action: 'add' | 'remove';
      };
    }
  | {
      operation: 'task.clarification';
      payload: { taskId: string; value: 'lead' | 'user' | null };
    }
  | {
      operation: 'task.attachment.add';
      payload: { taskId: string; attachment: AttachmentReference };
    }
  | { operation: 'task.attachment.remove'; payload: { taskId: string; attachmentId: string } }
  | { operation: 'task.start'; payload: { taskId: string; notification: 'legacy' | 'user'; expectedRecipient?: ExpectedTaskRecipient } }
  | { operation: 'task.assign'; payload: { taskId: string; owner: string | null } }
  | {
      operation: 'task.lifecycle';
      payload: {
        taskId: string;
        action: 'start' | 'complete' | 'delete' | 'restore' | 'pending';
      };
    }
  | {
      operation: 'task.review';
      payload:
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
        | { taskId: string; action: 'request_changes'; comment: string; taskRefs?: TaskRef[]; expectedReviewRequestId?: string };
    }
  | {
      operation: 'task.comment';
      payload: {
        taskId: string;
        text: string;
        answerClarificationRequestId?: string;
        taskRefs?: TaskRef[];
        attachments?: AttachmentReference[];
      };
    }
  | {
      operation: 'message.send';
      payload: {
        to: string;
        text: string;
        taskRefs?: TaskRef[];
        messageId?: string;
        summary?: string;
        actionMode?: 'do' | 'ask' | 'delegate';
        /** Explicit raw native format; the captured Host separately proves actor and capability. */
        nativeCommand?: true;
        autonomousGoal?: import('./goalContracts.js').AutonomousGoalOptions;
        attachments?: readonly AttachmentReference[];
      };
    }
);

export interface PreparedEffects {
  taskId: string;
  commentId: string;
  messageId: string;
  deliveryId: string;
}

export interface CommandReceipt {
  /** Private causal identity captured by the native Host, never supplied by a tool argument. */
  nativeInputSource?: import('./goalContracts.js').GoalInputSource;
  /** Exact failed input authorizing this Host-owned recovery message. */
  recoverySource?: import('./goalContracts.js').GoalInputSource;
  /** Original goal/input provenance, supplied only by the authenticated Host composition. */
  goal?: import('./goalContracts.js').GoalCommandOrigin;
  /** Original trusted self-nudge classification; never accepted from public command input. */
  workSyncNudge?: true;
  /** Private prepared Host output; never accepted in a public command or native delivery. */
  hostCommand?: import('./hostCostCommand.js').HostCostCommand;
  group?: CapturedGroupIntent;
  /** Private Host pair admission; ordinary commands never accept this field. */
  crossTeam?: CapturedCrossTeamIntent;
  schemaVersion: 1;
  binding: TeamBinding;
  commandId: string;
  principalId: string;
  fingerprint: string;
  command: TeamCommand;
  effects: PreparedEffects;
  createdAt: string;
  phase: 'prepared' | 'applying' | 'completed' | 'rejected' | 'held';
  result?: JsonValue;
  /** Product hash after the canonical use case; a mismatch blocks stale backup restore. */
  taskHash?: string;
  deliveryBinding?: DeliveryBinding;
  /** Captured for immutable rich native content; renderer cannot select or change this role. */
  messageRecipientRole?: 'lead' | 'member';
  /** Teammate roster captured for a user message to the lead; part of its immutable native content. */
  leadRoster?: LeadRosterContext;
  authorityRevision?: number;
  /** New Task publication never changes product bytes before its durable file plan exists. */
  taskPlanVersion?: 1;
  taskPreimage?: string;
  /** Captured before canonical planning; recovery never resolves old notifications to a new run. */
  taskStartLeadName?: string;
  taskRecipients?: { name: string; delivery?: DeliveryBinding }[];
}

export type RuntimeMemberBinding = Omit<DeliveryBinding, 'teamName'>;

export interface ImmutableDelivery {
  binding: RuntimeMemberBinding;
  deliveryId: string;
  inputId: string;
  messageId: string;
  content: string;
  attachments?: readonly AttachmentReference[];
}

export interface DeliveryIntent {
  schemaVersion: 1;
  binding: DeliveryBinding;
  /** Binding captured by the command receipt, kept once this unsent input follows its member to a newer generation. */
  transferredFrom?: DeliveryBinding;
  commandId: string;
  principalId: string;
  messageId: string;
  deliveryId: string;
  inputId: string;
  content: string;
  attachments?: readonly AttachmentReference[];
  authorityRevision: number;
  phase: 'pending' | 'admitted' | 'not_admitted';
  runtimeReceipt?: JsonValue;
}

export interface DeliveryAdmission {
  inputId: string;
  outcome: 'admitted' | 'not_admitted' | 'unknown';
  receipt?: JsonValue;
}

/** Runtime owns durable admission and native handoff. Neither method submits in Team. */
export interface TeamRuntimeDeliveryPort {
  admitDelivery(intent: DeliveryIntent): Promise<DeliveryAdmission>;
  lookupDelivery(intent: DeliveryIntent): Promise<DeliveryAdmission>;
  /** Official Runtime proof fingerprint, shared by its persisted input and admission receipt. */
  fingerprintDelivery(intent: ImmutableDelivery): string;
  /** True only while this exact generation is ready for input; without it nothing is transferred. */
  acceptsDelivery?(binding: RuntimeMemberBinding): boolean;
  /** Optional existing Runtime cancellation capability, used for Task notification retraction. */
  cancelDelivery?(intent: DeliveryIntent, withAuthority?: (commit: () => void) => void): Promise<DeliveryAdmission>;
}

export interface DeliveryResumeResult {
  deliveryId: string;
  outcome: 'admitted' | 'not_admitted' | 'pending' | 'held';
}

export type TeamOwnerErrorCode = 'invalid' | 'conflict' | 'forbidden' | 'hold';

export class TeamOwnerError extends Error {
  /** `reason` is a closed, path-free diagnostic token; it never changes the refusal. */
  constructor(
    readonly code: TeamOwnerErrorCode,
    readonly reason?: string
  ) {
    super(`Team operation ${code}`);
  }
}

/** Native control lacks the managed model owner's required source admission. */
export class NativeManagedModelAdmissionHold extends TeamOwnerError {
  constructor() {
    super('hold');
  }
}
