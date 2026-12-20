import type { PreparedOpenCodeReadinessOrigin } from '../adapters/providers/PreparedOpenCodeReadinessOrigin.js';
import type {
  LocalModelReadinessOrigin,
  ManagementCommandStore,
  ManagementTarget,
  ModelProbeInput,
  NativeLocalReadinessEvidence,
  NativeModelProbePurpose,
  StoredManagementCommand,
  StoredModelProbe,
} from './commandRecords.js';
import type { ManagementResourceFence } from './ManagementResourceFence.js';

export interface NativeModelProbe {
  timeoutMs: number;
  run(signal: AbortSignal, originalDeadline?: number): Promise<boolean>;
  close(originalDeadline?: number): Promise<boolean>;
  /** Private adapter observation. Only the original owner can persist or qualify it. */
  readiness?(): NativeLocalReadinessEvidence | undefined;
  nativeFileKeyWitness?(): unknown;
}
export type ModelProbePreparation = ((
  input: ModelProbeInput,
  isCurrent: () => boolean,
  purpose?: NativeModelProbePurpose,
  origin?: LocalModelReadinessOrigin
) => NativeModelProbe) & { readonly readinessOrigin?: PreparedOpenCodeReadinessOrigin };
export interface ActiveProbe {
  readinessOrigin?: PreparedOpenCodeReadinessOrigin;
  saved: StoredModelProbe;
  native: NativeModelProbe;
  abort: AbortController;
  timer?: NodeJS.Timeout;
  closing?: Promise<void>;
  retired: boolean;
  originalLost?: true;
  isCurrent(): boolean;
  readiness?: NativeLocalReadinessEvidence;
  running?: Promise<void>;
}

export interface PendingProbePreparation {
  context: string | undefined;
  resolvedContext?: string;
  identity: unknown;
  originalOwner: unknown;
  original: StoredManagementCommand | undefined;
  result: Promise<unknown>;
  settled: Promise<void>;
  retired: boolean;
  claimed: boolean;
}

export interface ModelProbeOwnerOptions {
  store: ManagementCommandStore;
  fence: ManagementResourceFence;
  assertWriter(): void;
  select(profileId: string, configRevision: string, original?: ManagementTarget): ManagementTarget;
  prepare: ModelProbePreparation;
  readinessOriginCurrent?(
    origin: LocalModelReadinessOrigin,
    input: ModelProbeInput,
    current?: () => boolean,
    prepared?: PreparedOpenCodeReadinessOrigin
  ): boolean;
}
