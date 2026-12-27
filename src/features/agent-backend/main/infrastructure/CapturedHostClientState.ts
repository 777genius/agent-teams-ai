import { createHash } from 'node:crypto';

import type { CapturedHostClient } from './CapturedHostClient';
import type { NativePromptSettingsSelection } from './CapturedNativePromptOptions';
import type {
  CapturedDesktopOwnerOriginal,
  RetainedDesktopBackendDescriptor,
} from './loadDesktopBackendDescriptor';
import type { HostClientError } from './selectedHostProfile';
import type { JsonValue } from '@agent-teams/legacy-agent-host/contracts';
import type {
  HostCustodyCall,
  HostCustodyHint,
  HostCustodyReply,
  HostCustodyRequestContext,
} from '@agent-teams/legacy-agent-host/owned-process';

export interface NativeRequest {
  call: HostCustodyCall;
  deadline: number;
  reserved: boolean;
  transportTiming?: NonNullable<HostCustodyRequestContext['transportTiming']>;
  timer?: ReturnType<typeof setTimeout>;
  reply?: HostCustodyReply;
  admittedHint?: { hint: HostCustodyHint; sent: boolean };
}

/** Build an admitted request from the clocks sampled when its frame reached Main. */
export function createNativeRequest(
  call: HostCustodyCall,
  remainingMs: number,
  expiresAtNs: string,
  receivedAt: number,
  receivedAtNs: bigint,
  requestId: string
): NativeRequest {
  // Sample local time first: transit or a sampling pause cannot renew the Host cutoff.
  const carried = BigInt(expiresAtNs) - receivedAtNs,
    bounded = BigInt(remainingMs) * 1_000_000n;
  if (receivedAtNs <= 0n) throw new Error('Native clock');
  const remaining = carried <= 0n ? 0 : Number(carried < bounded ? carried : bounded) / 1_000_000;
  const entry: NativeRequest = { call, deadline: receivedAt + remaining, reserved: false };
  if (process.env.LEGACY_DESKTOP_STARTUP_DIAGNOSTICS === '1') {
    entry.transportTiming = {
      receivedAt,
      ...(call.operation === 'launch-chunk'
        ? { chunkRef: createHash('sha256').update(requestId).digest('hex').slice(0, 24) }
        : {}),
      // The Host samples whole milliseconds before sending. A sub-ms negative error is rounding.
      dispatchToReceiveMs: Math.max(0, Math.round(remainingMs - Number(carried) / 1_000_000)),
    };
  }
  return entry;
}

export interface PendingRequest {
  maxFrameBytes: number;
  resolve: (value: JsonValue) => void;
  reject: (error: HostClientError) => void;
  timer: ReturnType<typeof setTimeout>;
}

export interface CapturedHostClientOptions extends NativePromptSettingsSelection {
  readonly sourceInstallation?: Readonly<{
    descriptor: RetainedDesktopBackendDescriptor;
    owner: CapturedDesktopOwnerOriginal['owner'];
  }>;
  readonly reviewFlowDefaultsDirectory?: string;
  readonly onNativePromptSuggestion?: (value: unknown, source: CapturedHostClient) => void;
}

export interface CapturedHostShutdown {
  /** Only this captured child is observed; provider custody is never inferred. */
  childExit: 'confirmed' | 'unknown';
  providerCustody: 'unresolved';
}

/**
 * Whether this client's own Host has ended. A spawned child ended when it closed. A start that
 * failed before spawning can never spawn later (open() rechecks the seal right before spawn), so
 * it has ended once quiescing. A client that was never started stays not ended (held).
 */
export function capturedHostEnded(
  child: { readonly pid?: number } | undefined,
  started: boolean,
  exited: boolean,
  quiescing: boolean
): boolean {
  return (child?.pid ?? 0) > 0 ? exited : !child && started && quiescing;
}
