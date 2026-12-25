import type { AttachmentReference, AttachmentUpload } from '../attachments/uploadContracts.js';
import type { AttachmentMetadata } from '../attachments/contracts.js';
import type { JsonValue } from '../contracts.js';
import type { CommandReceipt, ImmutableDelivery, RuntimeMemberBinding, TeamReviewFlowSettings } from './contracts.js';
import type { ProfileDigestIdentity } from '../management/commandIdentity.js';

/** Readonly check of the original captured native input; authority errors remain exceptions. */
export type TeamInputPreflight = (input: Readonly<Pick<ImmutableDelivery, 'binding' | 'content' | 'attachments'>>) => boolean;

/** Selected original preparation; response completion never substitutes for actual cleanup. */
export type TeamInputPreparation = (
  input: Readonly<Pick<ImmutableDelivery, 'binding' | 'content' | 'attachments'>>,
  assertOriginal: () => void
) => {
  result: Promise<{ assertCurrent(): void }>;
  settlement: Promise<{ confirmed: true } | { confirmed: false }>;
};

/** Private launch-owned technical selection; Team retains business membership/grants. */
export interface TeamRuntimeSelection {
  binding: RuntimeMemberBinding;
  /** Launch-owned original transition/skip suspends new work; cleanup remains permitted. */
  workAllowed?: boolean;
  skipped?: boolean;
  generation: number;
  configurationDigest: string;
  configurationIdentity?: ProfileDigestIdentity;
  baseConfigurationDigest: string;
  baseConfigurationIdentity?: ProfileDigestIdentity;
  /** Private admitted launch options, without credentials or native process selectors. */
  configuration?: JsonValue;
  restore?: { commandId: string; reference: string; sourceBinding: RuntimeMemberBinding };
  /** Present only when `restore` selects another model or effort: its exact earlier selection. */
  restoreSource?: {
    configuration?: JsonValue;
    configRevision: string;
    generation: number;
    configurationDigest: string;
    configurationIdentity?: ProfileDigestIdentity;
  };
  /** Original claimed predecessor of this exact restore; private composition only. */
  checkpointSource?: {
    commandId: string;
    reference: string;
    sourceBinding: RuntimeMemberBinding;
    attemptId: string;
    hostIncarnation: string;
    baseConfigurationDigest: string;
    baseConfigurationIdentity?: ProfileDigestIdentity;
    configurationDigest?: string;
    configurationIdentity?: ProfileDigestIdentity;
    generation?: number;
  };
}
export interface TeamRuntimeBindings {
  current(initial: RuntimeMemberBinding, checkpointRef?: string): TeamRuntimeSelection | undefined;
  retained(initial: RuntimeMemberBinding, binding: RuntimeMemberBinding): boolean;
}

export interface TeamTask {
  id: string;
  status: string;
  [key: string]: JsonValue | undefined;
}

/** Canonical taskBoard policy, implemented by the existing portable controller. */
export interface TaskBoardPolicy {
  createTask(input: Record<string, unknown>): TeamTask;
  getTask(id: string): TeamTask;
  listTasks(): TeamTask[];
  listDeletedTasks(): TeamTask[];
  getKanbanState(options?: { strict?: boolean }): unknown;
  clearKanban(id: string): unknown;
  setReviewFlowSettings(settings: TeamReviewFlowSettings | null): unknown;
  updateColumnOrder(columnId: string, orderedTaskIds: string[]): unknown;
  linkTask(id: string, targetId: string, type: 'blocked-by' | 'blocks' | 'related'): TeamTask;
  unlinkTask(id: string, targetId: string, type: 'blocked-by' | 'blocks' | 'related'): TeamTask;
  setNeedsClarification(id: string, value: 'lead' | 'user' | null): TeamTask;
  updateTaskFields(id: string, fields: Record<string, unknown>): TeamTask;
  setTaskOwner(id: string, owner: string | null, actor: string): TeamTask;
  startTask(id: string, actor: string): TeamTask;
  startTaskNotifying(input: {
    taskId: string;
    notification: 'legacy' | 'user';
    /** Canonical create already computed in_progress; only its notification remains. */
    created?: boolean;
    leadName?: string;
    messageId: string;
    timestamp: string;
    recipients: string[];
  }): { task: TeamTask; notifiedOwner: boolean };
  requestReview(id: string, flags: { from: string; reviewer?: string }): TeamTask;
  startReview(id: string, flags: { from: string }): Record<string, unknown>;
  completeReview(
    id: string, flags: { from: string; expectedReviewRequestId: string; note?: string }
  ): Record<string, unknown>;
  approveReviewFromUser(id: string, flags: Record<string, unknown>): unknown;
  requestChangesFromUser(id: string, flags: Record<string, unknown>): unknown;
  disapproveReview(id: string, flags: { from: string }): TeamTask;
  approveReview(
    id: string,
    flags: { from: string; note?: string; 'notify-owner'?: boolean; suppressTaskComment?: boolean }
  ): unknown;
  requestChanges(
    id: string,
    flags: { from: string; comment: string; taskRefs?: import('./contracts.js').TaskRef[]; expectedReviewRequestId?: string }
  ): TeamTask;
  completeTask(id: string, actor: string): TeamTask;
  softDeleteTask(id: string, actor: string): TeamTask;
  restoreTask(id: string, actor: string): TeamTask;
  setTaskStatus(id: string, status: string, actor: string): TeamTask;
  addTaskComment(id: string, flags: Record<string, unknown>): unknown;
  addTaskAttachmentMeta?(id: string, meta: Record<string, unknown>): TeamTask;
  removeTaskAttachment?(id: string, attachmentId: string): TeamTask;
}

/** Existing portable board query policy; the owner supplies all authority. */
export interface TeamBoardReadPolicy {
  getTaskComment(taskId: string, commentId: string): unknown;
  listTaskInventory(filters: TeamTaskInventoryFilters): unknown;
  taskBriefing(memberName: string): Promise<string>;
  leadBriefing(): Promise<string>;
  memberBriefing?(
    memberName: string,
    options: { includeActiveProcesses: boolean }
  ): Promise<string>;
  getKanbanState(options?: { strict?: boolean }): unknown;
  getReviewFlowSettings(): { settings: TeamReviewFlowSettings | null; unreadable?: true };
  listReviewers(): unknown;
}
export interface TeamTaskInventoryFilters {
  owner?: string;
  status?: 'pending' | 'in_progress' | 'completed';
  reviewState?: 'none' | 'review' | 'needsFix' | 'reviewed' | 'approved';
  kanbanColumn?: 'review' | 'approved';
  relatedTo?: string;
  blockedBy?: string;
  limit?: number;
}

/** The canonical inbox writer's result; a duplicate names the earlier row it kept instead. */
export interface TeamMessageWriteResult {
  messageId: string;
  message: JsonValue;
  deduplicated?: boolean;
  deduplicationNotice?: string;
}

export interface TeamPolicyPort {
  attachments?: TeamAttachmentPort;
  /** Optional only for product-only/test policies without a portable read adapter. */
  reads?: TeamBoardReadPolicy;
  processes?: import('../process/TeamProcessCommands.js').ProcessRegistryPolicy;
  taskBoard(actor?: string): TaskBoardPolicy;
  sendMessage(
    actor: string,
    flags: Record<string, unknown>
  ): TeamMessageWriteResult;
  readInbox(member: string): JsonValue[];
  /** Strict retained-history provenance read; missing files are unavailable, not empty. */
  readInboxStrict?(member: string): JsonValue[];
  /** Trusted paired-source provenance has already been verified by TeamOwner. */
  sendGroupMessage?(flags: Record<string, unknown>): TeamMessageWriteResult;
  sendCrossTeamMessage?(flags: Record<string, unknown>): TeamMessageWriteResult;
  readSentMessages?(): JsonValue[];
  appendSentMessage?(flags: Record<string, unknown>): JsonValue;
}

export interface TaskNotification {
  member: string;
  messageId: string;
  content: string;
  /** Exact canonical primary task reference; private evidence provenance, never helper authority. */
  taskId?: string;
}

export interface PreparedTaskMutation {
  result: JsonValue;
  taskHash: string;
  notifications: TaskNotification[];
  removedMessageIds: string[];
  reassignedTaskId?: string;
}

/** `detail` reaches the rejected receipt so the caller can correct its command. */
/** The canonical inbox writer kept an earlier row instead of this message; nothing was written. */
export class TeamMessageDeduplicated extends Error {
  constructor(
    readonly duplicateOfMessageId: string,
    readonly notice?: string
  ) {
    super('Team message was deduplicated');
    this.name = 'TeamMessageDeduplicated';
  }
}
export class TaskPolicyRejected extends Error {
  constructor(readonly detail?: string) {
    super('Task policy rejected the command');
    this.name = 'TaskPolicyRejected';
  }
}
/** Private work may survive a failed capture even when no nominal handle could be issued. */
export class TaskPreparationCleanupUnconfirmed extends Error {}

declare const provisionalTaskMutation: unique symbol;
/** Issued only by the actual Task mutation adapter; structural copies do not qualify. */
export interface ProvisionalTaskMutation {
  readonly [provisionalTaskMutation]: true;
}
export type ProvisionalTaskResult =
  | { rejected: true; message?: string }
  | { rejected: false; mutation: PreparedTaskMutation };
export interface TaskMutationPreparation {
  capture(receipt: CommandReceipt, actor: string,
    apply: (board: TaskBoardPolicy) => JsonValue): ProvisionalTaskMutation;
  inspect(receipt: CommandReceipt, capture: ProvisionalTaskMutation): ProvisionalTaskResult;
  assertCurrent(receipt: CommandReceipt, capture: ProvisionalTaskMutation): void;
  commit(receipt: CommandReceipt, capture: ProvisionalTaskMutation,
    validateNotifications?: (notifications: readonly TaskNotification[]) => void): PreparedTaskMutation;
  dispose(capture: ProvisionalTaskMutation): void;
}

/** Task-only canonical policy preparation and exact file publication, within Team's fence. */
export interface TaskMutationPort {
  readonly provisional?: TaskMutationPreparation;
  load(receipt: CommandReceipt): PreparedTaskMutation | undefined;
  prepare(
    receipt: CommandReceipt,
    actor: string,
    apply: (board: TaskBoardPolicy) => JsonValue,
    validateNotifications?: (notifications: readonly TaskNotification[]) => void
  ): PreparedTaskMutation;
  validate(receipt: CommandReceipt): void;
  publish(receipt: CommandReceipt): void;
}

/** Storage transitions and current authority use the same synchronous resource fence. */
export interface TeamStore {
  /** Private bounded command-result artifact, never an arbitrary filesystem selector. */
  readCommandResult?(reference: { sha256: string; sizeBytes: number }): unknown;
  fenced<T>(action: () => T): T;
  /** Optional pure decoding of the freshly read text; stores may return ordinary data instead. */
  read<T>(name: string, decode?: (text: string) => T): T | undefined;
  write(name: string, value: unknown): void;
  list<T>(directory: string): T[];
  /** Bounded directory change token for metadata-only conversation polling. */
  metadata?(directory: string): { size: number; modifiedAtMs: number; changedAtMs: number } | undefined;
  /** Pure decoding of every freshly enumerated/read JSON file; missing enumerated files fail closed. */
  listDecoded?<T>(directory: string, decode: (bytes: Uint8Array) => T): T[];
  productFingerprint(teamName: string): string;
}

/** Product policy receives verified owner metadata; native bytes remain private. */
export interface TeamAttachmentPort {
  metadata(
    refs: readonly AttachmentReference[],
    purpose?: AttachmentUpload['purpose']
  ): AttachmentMetadata[];
}
