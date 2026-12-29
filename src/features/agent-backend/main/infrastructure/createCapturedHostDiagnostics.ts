import { createHash } from 'node:crypto';

import { createLogger } from '@shared/utils/logger';

import {
  decodeClaudeCloseDiagnostics,
  type OpenCodeCatalogDiagnostic,
} from './decodeClaudeCloseDiagnostics';
import { createRuntimeSourceTimingObserver } from './decodeRuntimeSourceTiming';

/** The existing RPC UUID becomes observable only after original pending admission. */
/** TEST opt-in: the method name of the newest requests, so a refusal can name it (never params). */
const requestMethods = new Map<string, string>();
function rememberRequestMethod(requestId: unknown, method: string): void {
  if (process.env.LEGACY_DESKTOP_STARTUP_DIAGNOSTICS !== '1' || typeof requestId !== 'string')
    return;
  requestMethods.set(requestId, method);
  if (requestMethods.size > 256) requestMethods.delete(requestMethods.keys().next().value!);
}

export function observeCapturedCatalogRequest(
  requestId: unknown,
  method: string,
  params: unknown,
  retain: (value: OpenCodeCatalogDiagnostic) => void = (value) =>
    createLogger('Host:OpenCodeCatalog').diagnostic('OpenCode catalog request stage', value)
): void {
  rememberRequestMethod(requestId, method);
  try {
    if (
      method !== 'management.catalog' ||
      typeof requestId !== 'string' ||
      !params ||
      typeof params !== 'object' ||
      Array.isArray(params)
    )
      return;
    const provider = Object.getOwnPropertyDescriptor(params, 'providerId');
    const models = Object.getOwnPropertyDescriptor(params, 'includeModels');
    const runtime = Object.getOwnPropertyDescriptor(params, 'runtimeOnly');
    if (
      (provider && !Object.hasOwn(provider, 'value')) ||
      (models && !Object.hasOwn(models, 'value')) ||
      (runtime && !Object.hasOwn(runtime, 'value'))
    )
      return;
    const providerId: unknown = provider?.value,
      includeModels: unknown = models?.value;
    if (
      (providerId !== undefined && typeof providerId !== 'string') ||
      (includeModels !== undefined && typeof includeModels !== 'boolean')
    )
      return;
    retain({
      requestIdHash: createHash('sha256').update(requestId, 'utf8').digest('hex'),
      inputKind:
        runtime?.value === true
          ? 'runtime'
          : providerId !== undefined
            ? 'explicit-provider'
            : includeModels === true
              ? 'include-models'
              : 'directory',
      phase: 'main-admitted',
    });
  } catch {
    /* Passive diagnostics cannot alter original request admission. */
  }
}

/** Existing private Host stderr framing; observations never participate in Host custody. */
export function createCapturedHostDiagnostics(
  hostPid: () => number | undefined
): (chunk: Buffer) => void {
  const close = decodeCapturedHostDiagnostics(hostPid);
  // The Host emits runtime-source timing only under the same TEST opt-in.
  if (process.env.LEGACY_DESKTOP_STARTUP_DIAGNOSTICS !== '1') return close;
  const sourceTiming = createRuntimeSourceTimingObserver((frame) => {
    const pid = hostPid();
    if (pid !== undefined)
      createLogger('Host:RuntimeSourceTiming').diagnostic('Runtime source timing', {
        ...frame,
        hostPid: pid,
      });
  });
  return (chunk) => {
    close(chunk);
    sourceTiming(chunk);
  };
}

function decodeCapturedHostDiagnostics(hostPid: () => number | undefined) {
  return decodeClaudeCloseDiagnostics(
    (observation) => {
      createLogger('Host:ClaudeClose').diagnostic('Claude close stage', observation);
    },
    (observation) => {
      createLogger('Host:ClaudeManagement').diagnostic('Claude management stage', observation);
    },
    (observation) => {
      const { startIdentity, ...fields } = observation;
      const pid = hostPid();
      if (pid !== undefined)
        createLogger('Host:OpenCodeMetadata').diagnostic('OpenCode metadata stage', {
          ...fields,
          ...(startIdentity === undefined
            ? {}
            : {
                startIdentityHash: createHash('sha256').update(startIdentity, 'utf8').digest('hex'),
              }),
          hostPid: pid,
        });
    },
    (observation) => {
      const pid = hostPid();
      if (pid !== undefined)
        createLogger('Host:OpenCodeProbe').diagnostic('OpenCode probe phase', {
          ...observation,
          hostPid: pid,
        });
    },
    (observation) => {
      const pid = hostPid();
      if (pid !== undefined)
        createLogger('Host:RuntimeOpen').diagnostic('Runtime open refusal', {
          ...observation,
          hostPid: pid,
        });
    },
    (observation) => {
      const pid = hostPid();
      if (pid !== undefined)
        createLogger('Host:OpenCodeProbeClose').diagnostic('OpenCode probe close failure', {
          ...observation,
          hostPid: pid,
        });
    },
    (observation) => {
      const pid = hostPid();
      if (pid !== undefined)
        createLogger('Host:OpenCodeCatalog').diagnostic('OpenCode catalog request stage', {
          ...observation,
          hostPid: pid,
        });
    },
    (observation) => {
      const pid = hostPid();
      if (pid !== undefined)
        createLogger('Host:Preparation').diagnostic('Host preparation timing', {
          ...observation,
          hostPid: pid,
        });
    },
    (observation) => {
      createLogger('Host:WindowsLaunch').diagnostic(
        'elapsedMs' in observation ? 'Windows preallocation timing' : 'Windows launch refusal',
        observation
      );
    },
    (observation) => {
      createLogger('Host:UnexpectedHold').diagnostic('Unexpected Host hold', observation);
    }
  );
}

let startupProbeCount = 0;
/** Dialog model check RPCs keep their own bound; startup traffic exhausts the shared one early. */
let modelCheckRpcCount = 0;
const MODEL_CHECK_METHOD =
  /^team\.launch\.(?:probe\.(?:read|start|cancel)|model\.configuration\.read)$/;
export const observeCapturedHostStartup = (
  phase:
    | 'profile-validation-start'
    | 'profile-validation-complete'
    | 'child-captured'
    | 'ready'
    | 'request-timeout'
    | 'request-admitted'
    | 'response-accepted'
    | 'owner-start'
    | 'owner-started'
    | 'read-start'
    | 'read-complete',
  kind: 'handshake' | 'rpc' | 'registry-list' | 'retirement-read' = 'handshake',
  method?: string
): void => {
  if (process.env.LEGACY_DESKTOP_STARTUP_DIAGNOSTICS !== '1') return;
  const modelCheck = kind === 'rpc' && MODEL_CHECK_METHOD.test(method ?? '');
  if (modelCheck ? modelCheckRpcCount >= 192 : startupProbeCount >= 128) return;
  const observation = modelCheck ? ++modelCheckRpcCount : ++startupProbeCount;
  try {
    createLogger('TEST:HostStartup').diagnostic('Host startup observation', {
      phase,
      kind,
      ...(modelCheck ? { method } : {}),
      observation,
      elapsedMs: Math.round(performance.now()),
    });
  } catch {
    /* Passive diagnostics cannot change transport outcomes. */
  }
};

const HOST_RPC_SLOW_MS = 1_000;
const HOST_METHOD = /^[a-z][A-Za-z0-9.]{0,95}$/;
let slowRpcCount = 0;
/**
 * TEST opt-in: Host RPCs answered or abandoned after one second, with the client backlog at
 * admission. Only the fixed protocol method name is kept; params and results never are.
 */
export function observeCapturedHostRpcSettled(
  method: string,
  admittedAt: number,
  backlog: number,
  outcome: 'answered' | 'timeout'
): void {
  if (process.env.LEGACY_DESKTOP_STARTUP_DIAGNOSTICS !== '1' || slowRpcCount >= 64) return;
  try {
    const durationMs = Math.round(performance.now() - admittedAt);
    // NaN from an unavailable clock also stays unrecorded.
    if (Number.isNaN(durationMs) || durationMs < HOST_RPC_SLOW_MS) return;
    createLogger('TEST:HostRpcSlow').diagnostic('Slow Host RPC', {
      method: HOST_METHOD.test(method) ? method : 'other',
      outcome,
      durationMs,
      backlog,
      observation: ++slowRpcCount,
      elapsedMs: Math.round(performance.now()),
    });
  } catch {
    /* Passive diagnostics cannot change transport outcomes. */
  }
}

const HOST_LARGE_FRAME_BYTES = 128 * 1024;
let largeFrameCount = 0;
/**
 * TEST opt-in: a Host reply of at least 128 KiB (method name and byte count only). Several of them
 * in flight can overflow the Host's bounded priority output queue and close the Host.
 */
export function observeCapturedHostRpcFrame(requestId: string, frameBytes: number): void {
  if (
    process.env.LEGACY_DESKTOP_STARTUP_DIAGNOSTICS !== '1' ||
    largeFrameCount >= 64 ||
    frameBytes < HOST_LARGE_FRAME_BYTES
  )
    return;
  try {
    createLogger('TEST:HostRpcLarge').diagnostic('Large Host reply', {
      method: requestMethods.get(requestId),
      frameBytes,
      observation: ++largeFrameCount,
      elapsedMs: Math.round(performance.now()),
    });
  } catch {
    /* Passive diagnostics cannot change transport outcomes. */
  }
}

let refusedRpcCount = 0;
/**
 * TEST opt-in: a Host reply that the transport itself refused (busy, closing, unknown method, bad
 * params). Only the numeric JSON-RPC code and the client backlog are kept, never method data.
 */
export function observeCapturedHostRpcRefused(
  rpcCode: number,
  backlog: number,
  requestId?: string
): void {
  if (process.env.LEGACY_DESKTOP_STARTUP_DIAGNOSTICS !== '1' || refusedRpcCount >= 32) return;
  try {
    if (!Number.isSafeInteger(rpcCode) || rpcCode < -32768 || rpcCode > 0) return;
    createLogger('TEST:HostRpcRefused').diagnostic('Host transport refused a request', {
      rpcCode,
      backlog,
      method: requestId === undefined ? undefined : requestMethods.get(requestId),
      observation: ++refusedRpcCount,
      elapsedMs: Math.round(performance.now()),
    });
  } catch {
    /* Passive diagnostics cannot change transport outcomes. */
  }
}

let managementCaptureCount = 0;
/** TEST opt-in: where one provider-management capture spends time before its first Host read. */
export function beginManagementCaptureTiming():
  | ((phase: 'sources' | 'configuration') => void)
  | undefined {
  if (process.env.LEGACY_DESKTOP_STARTUP_DIAGNOSTICS !== '1' || managementCaptureCount >= 32)
    return undefined;
  const capture = ++managementCaptureCount,
    startedAt = performance.now();
  return (phase) => {
    try {
      createLogger('TEST:ManagementCapture').diagnostic('Management capture phase', {
        capture,
        phase,
        elapsedMs: Math.round(performance.now() - startedAt),
      });
    } catch {
      /* Passive diagnostics cannot change the original capture. */
    }
  };
}
