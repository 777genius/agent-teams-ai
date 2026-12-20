import { performance } from 'node:perf_hooks';
import type { NativeProcessProfile } from '../composition/nativeProcessProfile.js';
import type { CapturedHostFingerprintIdentity } from '../adapters/profile/FileHostFingerprintIdentity.js';
import type { RetainedWindowsServices } from './RetainedWindowsServices.js';
import type {
  OwnedLaunchPort,
  PendingOwnedProcess,
  PreparedOwnedProcess,
  ResolvedLaunchSpec,
  RootExit,
  TreeOutcome,
  TreeReceipt,
} from './contract.js';
import type {
  HostCustodyBinding,
  HostCustodyCall,
  HostCustodyHint,
  HostLauncherPair,
} from './hostCustody.js';

// RetainedWindowsAllocation.ts describes the original Main allocation cells and
// observes their finite admission phases. The owner retains all native handles,
// process identity, cleanup receipts and publication authority throughout.
export type Selection = NonNullable<NativeProcessProfile['windowsBroker']>;
export type AllocationCall = Extract<HostCustodyCall, { operation: 'allocate' }>;
export interface Attachment {
  binding: HostCustodyBinding;
  signal: AbortSignal;
  exited: boolean;
  inputSealed: boolean;
  observer?: (hint: HostCustodyHint) => boolean;
}
export interface Allocation {
  call: AllocationCall;
  attachment: Attachment;
  selection: Selection;
  port: OwnedLaunchPort;
  pending: PendingOwnedProcess;
  deadline: number;
  timer: ReturnType<typeof setTimeout>;
  bytes?: Buffer;
  loaded: number;
  spec?: ResolvedLaunchSpec;
  prepared?: PreparedOwnedProcess;
  services?: RetainedWindowsServices;
  wholeJobReceipt?: TreeReceipt;
  preparation?: Promise<void>;
  resumption?: Promise<void>;
  running: boolean;
  inputSealed: boolean;
  exit?: RootExit;
  transportFailed: boolean;
  released: boolean;
  readonly dirty: Set<HostCustodyHint['stream']>;
  readonly subscriptions: (() => void)[];
  readonly stops: Map<string, { outcome: Promise<TreeOutcome>; receiptRef?: string }>;
  readonly receipts: Map<string, TreeReceipt>;
}

export interface LauncherMaterial {
  readonly identity: CapturedHostFingerprintIdentity;
  readonly result: Promise<HostLauncherPair>;
  readonly settlement: Promise<void>;
  settled: boolean;
  value?: HostLauncherPair;
}

/** A refused qualify-launcher: running guard, timing and the original failure for a closed sink. */
export type WindowsQualificationObservation = [
  stage: string,
  startedAt: number,
  deadline?: number,
  failure?: unknown,
];

/** WindowsAllocationPhase identifies completed, secret-free guards in one Main allocation. */
export type WindowsAllocationPhase =
  | 'entered'
  | 'attachment-returned'
  | 'admission-returned'
  | 'launcher-started'
  | 'launcher-pair-returned'
  | 'launcher-material-returned'
  | 'launcher-owner-returned'
  | 'launcher-source-returned'
  | 'launcher-identity-returned'
  | 'launcher-selection-returned'
  | 'launcher-final-returned'
  | 'launcher-returned'
  | 'broker-returned'
  | 'port-returned'
  | 'pending-returned'
  | 'retained';
/**
 * createWindowsAllocationTiming observes completed guards for one original allocation.
 * Sink failures remain isolated from authority checks; at most twenty closed
 * phase and elapsed-time records survive this synchronous observer.
 */
export function createWindowsAllocationTiming(
  retain?: (phase: WindowsAllocationPhase, elapsedMs: number) => void,
  now: () => number = () => performance.now()
) {
  const start = now();
  let count = 0;
  return (phase: WindowsAllocationPhase): void => {
    try {
      // Retain every admission and launcher checkpoint, then bound duplicate observations.
      if (count++ >= 20) return;
      const elapsedMs = Math.round(now() - start);
      if (Number.isSafeInteger(elapsedMs) && elapsedMs >= 0 && elapsedMs <= 86_400_000)
        retain?.(phase, elapsedMs);
    } catch {
      /* Diagnostic failure never changes the original allocation or cleanup authority. */
    }
  };
}
