import type { Input } from '@agent-teams/provider-session-contracts';
import type {
  DriverFactory,
  InteractionReply,
  OpenConfig,
  Session,
} from '@agent-teams/provider-session-contracts';
import type { JsonValue } from '../contracts.js';
import type {
  InputPreparationRequest,
  PreparedInputProof,
  RuntimeContextEpoch,
  RuntimeInputPreparation,
} from './inputPreparation.js';
import type { RuntimeConversationMarker, RuntimeEventStorage } from './activityContracts.js';
import type { CheckpointAttempt, CheckpointStorage } from './checkpointContracts.js';

/** Existing common provider-profile input ceiling; individual captured providers may be smaller. */
export const MAX_RUNTIME_INPUT_BYTES = 8 * 1024 * 1024;

export interface RuntimeBinding {
  backendId: string;
  teamId: string;
  runId: string;
  memberId: string;
  generation: string;
}

export interface RuntimeDelivery {
  binding: RuntimeBinding;
  deliveryId: string;
  inputId: string;
  messageId: string;
  content: string;
  attachments?: NonNullable<Input['attachments']>;
}

export interface RuntimeAdmission {
  inputId: string;
  outcome: 'admitted' | 'not_admitted' | 'unknown';
  receipt?: JsonValue;
}

export interface RuntimeInput {
  intent: RuntimeDelivery;
  fingerprint: string;
  operationRef: string;
  phase:
    | 'admitted'
    | 'claimed'
    | 'consumed'
    | 'terminal'
    | 'cancelled'
    | 'rejected'
    | 'not-sent'
    | 'unknown';
  terminal?: 'succeeded' | 'failed' | 'cancelled';
  terminalCode?: 'output-limit' | 'unavailable';
  /** Exact native context supplement; original Team intent/fingerprint never changes. */
  preparation?: RuntimeInputPreparation;
  /** Technical reset evidence retired from the pending window into its original
   * durable preparation. Not part of the delivery/preparation fingerprints. */
  representedContextEpochs?: RuntimeContextEpoch[];
}

export interface RuntimeInteraction {
  interactionRef: string;
  inputId: string;
  operationRef: string;
  kind: InteractionReply['kind'];
  expiresAt: number;
  phase: 'pending' | 'responding' | 'resolved' | 'unknown';
}

export interface RuntimeSessionRecord {
  schemaVersion: 1;
  binding: RuntimeBinding;
  profileId: string;
  config: OpenConfig | null;
  openFingerprint: string | null;
  hostIncarnation: string;
  phase: 'unopened' | 'opening' | 'allocated' | 'closing' | 'closed' | 'held';
  sealed: boolean;
  custody: 'owned' | 'released' | 'unknown';
  nativeReady: boolean;
  sessionRef?: string;
  control?: { inputId: string; operationRef: string; phase: 'pending' | 'unknown' };
  closeClaimed?: boolean;
  /** Written only by a graceful dispose after the provider confirmed its end; never a release. */
  cleanupConfirmed?: { hostIncarnation: string; bindingDigest: string };
  /** Explicit control intent observed while this exact member was healthy; never cleanup provenance. */
  explicitStop?: { commandId: string; bindingDigest: string };
  checkpoints?: CheckpointAttempt[];
  activitySequence?: number;
  /** Derived text publication hint, outside input/config/checkpoint fingerprints. */
  conversation?: RuntimeConversationMarker;
  /** Persisted technical context boundaries, independent of derived event retention. */
  contextEpochs?: RuntimeContextEpoch[];
  /** The revision is recorded only when this Restore selected another one than its source. */
  restoredFrom?: { reference: string; sourceBinding: RuntimeBinding; sourceConfigRevision?: string };
  inputs: RuntimeInput[];
  interactions: RuntimeInteraction[];
  diagnostic?:
    | 'open-unknown'
    | 'open-refused'
    | 'observe-ended'
    | 'observe-failed'
    | 'readiness-unavailable'
    | 'close-unknown';
}

export interface RuntimeTransaction {
  get(): RuntimeSessionRecord | undefined;
  /** Bounded change token for metadata polling; must not parse the session record. */
  metadata?(): { size: number; modifiedAtMs: number; changedAtMs: number } | undefined;
  siblings(): RuntimeSessionRecord[];
  /** Growth must preserve reserved bytes for accepted work/control settlement. */
  put(record: RuntimeSessionRecord, purpose?: 'growth'): void;
}

/** Short synchronous actions use the same member fence, including publication and revocation. */
export interface RuntimeStore {
  fenced<T>(binding: RuntimeBinding, action: (transaction: RuntimeTransaction) => T): T;
}

/** Private preclaim material. It is not an SPI capability or a public Runtime command. */
export interface RuntimeLaunchPreparationEvidence {
  /** Original epoch cutoff, anchored before aggregate preparation and never renewed. */
  readonly deadlineMs: number;
  assertCurrent(): void;
  /** Only the same aggregate owner can witness its exact synchronous claim publication. */
  assertClaimed(): void;
  assertAttempt(
    original: import('../team-launch/contracts.js').LaunchAttempt,
    current: import('../team-launch/contracts.js').LaunchAttempt
  ): 'preparing' | 'retained' | 'claimed';
}

export type RuntimePreparationSettlement = { confirmed: true } | { confirmed: false };

export interface RuntimeOpenPreparationContext {
  readonly binding: RuntimeBinding;
  /** Checks this same original admission while preparation is pending; never retain as a lifetime guard. */
  assertCurrent(): void;
  /**
   * Once, while preparation runs: a synchronous wrapper each member-fenced check of this pending
   * admission runs in, inside the member fence (member -> Team lock order). Claim, opening and
   * closing checks after preparation run without it.
   */
  wrapMemberCheck?(wrap: <T>(check: () => T) => T): void;
  /** Actual dependent callback/finalizer; caller refusal does not settle this work. */
  retainSettlement(settlement: Promise<RuntimePreparationSettlement>): void;
  readonly launch?: RuntimeLaunchPreparationEvidence;
  /** Join the same retained Launch attempt check with the pending Runtime original. */
  readonly assertLaunchAttempt?: RuntimeLaunchPreparationEvidence['assertAttempt'];
  readonly checkpoint?: {
    readonly value: unknown;
    /** Before claim reads the captured original; after claim retains the existing opening-session reader. */
    readCheckpoint(reference: string, request: OpenConfig): Promise<unknown>;
  };
}

export interface RuntimePreparedOpen {
  /** Same captured provider proof, rechecked at the existing claim fence. */
  assertCurrent(): void;
  open(config: OpenConfig, assertAuthority?: () => void): ReturnType<DriverFactory['open']>;
}

/** Same original session/attachment projection for public and private custody readers. */
export interface RuntimeSessionObservation {
  record: RuntimeSessionRecord | undefined;
  attached: boolean;
}

export interface RuntimeOwnerOptions {
  store: RuntimeStore;
  driverFactory: {
    open(config: OpenConfig, assertAuthority?: () => void): ReturnType<DriverFactory['open']>;
    /** Undefined preserves synchronous admission for providers without protected preparation. */
    prepareOpen?(
      config: OpenConfig,
      context: RuntimeOpenPreparationContext
    ): Promise<RuntimePreparedOpen> | undefined;
  };
  profileId: string;
  hostIncarnation: string;
  /** Synchronous authority under the member fence; optional history is read only within that same fence. */
  authorize(
    binding: RuntimeBinding,
    action: 'read' | 'admit' | 'dispatch' | 'control',
    intent?: RuntimeDelivery,
    readMemberHistory?: () => readonly RuntimeSessionRecord[]
  ): boolean;
  /** Fresh immutable input only, after original lookup and before admission writes; never await. */
  inputPreflight?(intent: RuntimeDelivery): boolean;
  /** Current mandatory dependency/bootstrap proof; absence safely holds work dispatch. */
  canDispatch?(binding: RuntimeBinding, intent: RuntimeDelivery): boolean;
  /** Keeps the original Team authority fence around the synchronous Runtime claim; no async work. */
  withDispatchAuthority?(
    binding: RuntimeBinding,
    intent: RuntimeDelivery,
    commitClaim: () => void
  ): void;
  /** Synchronous private composition callbacks under the existing member fence; never await. */
  prepareInput?(
    binding: RuntimeBinding,
    request: InputPreparationRequest
  ): { prefix: string; epochIds: readonly string[]; teamProof: string } | undefined;
  inputPrepared?(binding: RuntimeBinding, proof: PreparedInputProof): undefined;
  contextObserved?(binding: RuntimeBinding, epoch: RuntimeContextEpoch): undefined;
  maxQueuedInputs?: number;
  /** Aggregate UTF-8 bytes of admitted/active original content, independent of retained history. */
  maxQueuedInputBytes?: number;
  maxInputBytes?: number;
  maxPendingInteractions?: number;
  interactionTtlMs?: number;
  checkpoints?: CheckpointStorage;
  /** Private captured-provider capability; called only under the original closing-session fence. */
  checkpointBeforeClose?(
    binding: RuntimeBinding,
    sessionRef: string
  ): ReturnType<Session['checkpoint']> | undefined;
  events?: RuntimeEventStorage;
  checkpointIdleTimeoutMs?: number;
}

export class RuntimeOwnerError extends Error {
  constructor(readonly code: 'invalid' | 'conflict' | 'forbidden' | 'hold' | 'busy') {
    super(`Runtime operation ${code}`);
  }
}

/**
 * A provider open failure that is proved to precede every native allocation: the original
 * captured custody was sealed without ever attempting a launch. Only such proof may settle
 * an opening intent as released; any other open failure keeps custody unknown.
 */
export class RuntimeOpenNotDispatchedError extends Error {
  constructor(cause: unknown) {
    super('Runtime open refused before native allocation', { cause });
  }
}
