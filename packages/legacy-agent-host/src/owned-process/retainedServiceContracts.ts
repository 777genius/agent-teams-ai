import {
  hostLauncherSourceSelectionSchema,
  runtimeSourceProcessOriginSchema,
} from '../composition/runtimeSourceProcessOrigin.js';
import { hostFingerprintIdentitySchema } from '../adapters/profile/FileHostFingerprintIdentity.js';
import { secretFingerprintKdfSchema } from '../management/secretFingerprint.js';
import { MAX_LAUNCH_BYTES } from './codec.js';
import type { RpcRequest } from '../contracts.js';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';

import type { PendingOwnedProcess } from './contract.js';
import type { RegistrarBinding } from '../process/registeredProcessContracts.js';

const ref = z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/);
const birth = z
  .string()
  .regex(/^[a-f0-9]{16}$/)
  .refine((value) => value !== '0000000000000000');
const pid = z.number().int().min(2).max(0x7fffffff);
const text = z
  .string()
  .min(1)
  .max(256)
  .refine((value) => !value.includes('\0'));
const registrar = z
  .object({ backendId: text, teamId: text, runId: text, memberId: text, generation: text })
  .strict();
const root = z.object({ pid: z.number().int().min(1).max(0x7fffffff), birth }).strict();
const source = z
  .object({ mainEpoch: ref, providerCapability: ref, providerGeneration: z.string().uuid(), root })
  .strict();

/** Private immutable metadata for one original Main-owned scope. It is not a reopen token. */
export const windowsServiceCaptureSchema = source
  .extend({
    version: z.literal(5),
    platform: z.literal('win32'),
    admission: z.literal('main-owned-job-scope-v1'),
    target: z.object({ pid, key: birth, birth }).strict(),
    registrar,
  })
  .strict();
export type WindowsServiceCapture = z.infer<typeof windowsServiceCaptureSchema>;
export type WindowsServiceSource = z.infer<typeof source>;

const captureIntent = source
  .extend({
    operationRef: ref,
    command: z.object({ operation: z.literal('capture'), pid, registrar }).strict(),
  })
  .strict();
const stopIntent = source
  .extend({
    operationRef: ref,
    command: z
      .object({ operation: z.literal('stop'), capture: windowsServiceCaptureSchema })
      .strict(),
  })
  .strict();
const settleIntent = source
  .extend({
    operationRef: ref,
    command: z
      .object({ operation: z.literal('settle'), capture: windowsServiceCaptureSchema })
      .strict(),
  })
  .strict();
export const windowsServiceIntentSchema = z.union([captureIntent, stopIntent, settleIntent]);
export type WindowsServiceIntent = z.infer<typeof windowsServiceIntentSchema>;

const noDispatch = z.enum(['deadline', 'capacity', 'admission', 'closed']);
const evidence = z.enum(['native-scope', 'retained-terminal', 'original-whole-job']);
const observation = z.enum(['same-live', 'absent', 'unknown']);
export const windowsServiceOutcomeSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('unknown') }).strict(),
  z.object({ state: z.literal('not-dispatched'), reason: noDispatch }).strict(),
  z.object({ state: z.literal('conflict') }).strict(),
  z
    .object({
      state: z.literal('refused'),
      reason: z.number().int().min(1).max(6),
      nativeCode: z.number().int().min(0).max(0xffffffff),
    })
    .strict(),
  z.object({ state: z.literal('captured'), capture: windowsServiceCaptureSchema }).strict(),
  z
    .object({
      state: z.literal('observed'),
      capture: windowsServiceCaptureSchema,
      observation,
      evidence,
    })
    .strict(),
  z
    .object({
      state: z.literal('stopped'),
      capture: windowsServiceCaptureSchema,
      observation,
      evidence,
    })
    .strict(),
  z.object({ state: z.literal('settled'), capture: windowsServiceCaptureSchema }).strict(),
]);
export type WindowsServiceOutcome = z.infer<typeof windowsServiceOutcomeSchema>;

const budgetMs = z.number().int().min(0).max(30_000);
export const hostServiceCallSchemas = [
  z
    .object({
      operation: z.literal('service-capture'),
      capability: ref,
      intent: captureIntent,
      budgetMs,
    })
    .strict(),
  z
    .object({ operation: z.literal('service-stop'), capability: ref, intent: stopIntent, budgetMs })
    .strict(),
  z
    .object({
      operation: z.literal('service-settle'),
      capability: ref,
      intent: settleIntent,
      budgetMs,
    })
    .strict(),
  z
    .object({
      operation: z.literal('service-lookup'),
      capability: ref,
      intent: windowsServiceIntentSchema,
    })
    .strict(),
  z
    .object({
      operation: z.literal('service-query'),
      capability: ref,
      capture: windowsServiceCaptureSchema,
      budgetMs,
    })
    .strict(),
] as const;
export const hostServiceCallSchema = z.discriminatedUnion('operation', hostServiceCallSchemas);
export type HostServiceCall = z.infer<typeof hostServiceCallSchema>;
export function isHostServiceCall(value: { operation: string }): value is HostServiceCall {
  return [
    'service-capture',
    'service-stop',
    'service-settle',
    'service-query',
    'service-lookup',
  ].includes(value.operation);
}
export const hostServiceResultSchemas = [
  z
    .object({ operation: z.literal('service-capture'), outcome: windowsServiceOutcomeSchema })
    .strict(),
  z.object({ operation: z.literal('service-stop'), outcome: windowsServiceOutcomeSchema }).strict(),
  z
    .object({ operation: z.literal('service-settle'), outcome: windowsServiceOutcomeSchema })
    .strict(),
  z
    .object({ operation: z.literal('service-lookup'), outcome: windowsServiceOutcomeSchema })
    .strict(),
  z
    .object({ operation: z.literal('service-query'), outcome: windowsServiceOutcomeSchema })
    .strict(),
] as const;
export type HostServiceResult = z.infer<(typeof hostServiceResultSchemas)[number]>;

export function serviceSource(value: WindowsServiceSource): WindowsServiceSource {
  return {
    mainEpoch: value.mainEpoch,
    providerCapability: value.providerCapability,
    providerGeneration: value.providerGeneration,
    root: { ...value.root },
  };
}

export function validateServiceOutcome(
  call: HostServiceCall,
  outcome: WindowsServiceOutcome
): void {
  const expected = call.operation === 'service-query' ? call.capture : call.intent;
  if (call.capability !== expected.providerCapability)
    throw new Error('Original service capability mismatch');
  if (!('capture' in outcome)) return;
  const command = call.operation === 'service-query' ? 'query' : call.intent.command.operation;
  const expectedState =
    command === 'capture'
      ? 'captured'
      : command === 'stop'
        ? 'stopped'
        : command === 'settle'
          ? 'settled'
          : 'observed';
  if (
    outcome.state !== expectedState ||
    !isDeepStrictEqual(serviceSource(outcome.capture), serviceSource(expected))
  )
    throw new Error('Original service outcome mismatch');
  if (call.operation === 'service-query') {
    if (!isDeepStrictEqual(outcome.capture, call.capture))
      throw new Error('Original service capture mismatch');
  } else if (call.intent.command.operation === 'capture') {
    if (
      outcome.capture.target.pid !== call.intent.command.pid ||
      !isDeepStrictEqual(outcome.capture.registrar, call.intent.command.registrar)
    )
      throw new Error('Original service registrar mismatch');
  } else if (!isDeepStrictEqual(outcome.capture, call.intent.command.capture)) {
    throw new Error('Original service capture mismatch');
  }
}

/** This Host-side application facet never owns the broker or native HANDLEs. */
export interface WindowsRegisteredProcessPort {
  /** Pure private intent allocation; caller persists this exact projection before run. */
  prepareCapture(
    original: PendingOwnedProcess,
    pid: number,
    registrar: RegistrarBinding
  ): WindowsServiceIntent;
  prepareControl(
    capture: WindowsServiceCapture,
    operation: 'stop' | 'settle'
  ): WindowsServiceIntent;
  run(intent: WindowsServiceIntent, deadlineMs: number): Promise<WindowsServiceOutcome>;
  lookup(intent: WindowsServiceIntent, deadlineMs: number): Promise<WindowsServiceOutcome>;
  query(capture: WindowsServiceCapture, deadlineMs: number): Promise<WindowsServiceOutcome>;
}

export const HOST_CUSTODY_METHOD = 'host.native-custody';
export const HOST_CUSTODY_BIND_METHOD = 'host.native-custody.bind';
export const HOST_CUSTODY_READY_METHOD = 'host.native-custody.ready';
export const HOST_CUSTODY_SHUTDOWN_METHOD = 'host.native-custody.prepare-shutdown';
export const HOST_CUSTODY_CAPABILITY = 'transport.native-custody-v3';
export const HOST_CUSTODY_CHUNK_BYTES = 16 * 1024;
export const HOST_CUSTODY_FRAME_BYTES = 32 * 1024;
/** Main retains at most this many allocations, each with state/stdout/stderr readiness. */
export const HOST_CUSTODY_MAX_ALLOCATIONS = 320;
export const HOST_CUSTODY_MAX_SEQUENCE = (1n << 64n) - 1n;
export const HOST_CUSTODY_MAX_CLOCK_NS = (1n << 64n) - 1n;
const custodyRef = z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/);
const stream = z.enum(['stdout', 'stderr']);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const custodyRoot = z
  .object({
    pid: z.number().int().min(1).max(0x7fffffff),
    birth: z.string().regex(/^[a-f0-9]{16}$/),
  })
  .strict();
const owner = z
  .object({
    teamIncarnation: custodyRef,
    runId: custodyRef,
    laneId: custodyRef,
    processGeneration: z.string().uuid(),
  })
  .strict();
const treeReceipt = z
  .object({
    owner,
    attemptId: custodyRef,
    coverage: z.enum(['job-membership', 'no-local-dispatch']),
    rootExited: z.boolean(),
    proofDigest: hash,
  })
  .strict();
/**
 * Existing native preparation 15 s plus resume 5 s, plus the bounded transport staging between them:
 * allocate, every 16 KiB launch chunk, commit and prepare each take one Host/Main round trip. On a loaded
 * Windows runner with members launching together those round trips alone measured 10-18 s, so 20 s refused
 * launches whose native work completed. 30 s is the HostCustodyClient request ceiling.
 */
export const HOST_CUSTODY_LAUNCH_MS = 30_000;
const bytes = z
  .string()
  .max(4 * Math.ceil(HOST_CUSTODY_CHUNK_BYTES / 3))
  .refine((value) => {
    const decoded = Buffer.from(value, 'base64');
    return decoded.length <= HOST_CUSTODY_CHUNK_BYTES && decoded.toString('base64') === value;
  });
export const hostCustodyBindingSchema = z
  .object({
    schemaVersion: z.literal(2),
    mainEpoch: custodyRef,
    hostIncarnation: custodyRef,
  })
  .strict();
export type HostCustodyBinding = z.infer<typeof hostCustodyBindingSchema>;

export const hostLauncherPairSchema = z
  .object({
    digest: hash,
    identity: z
      .object({ version: z.literal(1), fingerprintKdf: secretFingerprintKdfSchema })
      .strict(),
  })
  .strict();
export type HostLauncherPair = z.infer<typeof hostLauncherPairSchema>;
export type HostCustodySettlement = Readonly<{ confirmed: true } | { confirmed: false }>;
export interface OwnedHostCustodyQualification {
  readonly result: Promise<HostCustodyReply>;
  readonly settlement: Promise<HostCustodySettlement>;
}

export const hostCustodyCallSchema = z.discriminatedUnion('operation', [
  ...hostServiceCallSchemas,
  z
    .object({
      operation: z.literal('qualify-launcher'),
      capability: custodyRef,
      header: hostFingerprintIdentitySchema,
      selection: hostLauncherSourceSelectionSchema.optional(),
    })
    .strict()
    .refine((value) => !Object.hasOwn(value, 'selection') || value.selection !== undefined),
  z
    .object({
      operation: z.literal('allocate'),
      capability: custodyRef,
      owner,
      brokerRef: hash,
      executableSha256: hash,
      launchSha256: hash,
      launchBytes: z.number().int().min(1).max(MAX_LAUNCH_BYTES),
      launcher: hostLauncherPairSchema,
      runtimeSourceOrigin: runtimeSourceProcessOriginSchema.optional(),
      budgetMs: z.number().int().min(0).max(HOST_CUSTODY_LAUNCH_MS),
    })
    .strict(),
  z
    .object({
      operation: z.literal('launch-chunk'),
      capability: custodyRef,
      offset: z.number().int().min(0).max(MAX_LAUNCH_BYTES),
      bytes,
    })
    .strict(),
  z.object({ operation: z.literal('launch-commit'), capability: custodyRef }).strict(),
  z.object({ operation: z.literal('prepare'), capability: custodyRef }).strict(),
  z.object({ operation: z.literal('resume'), capability: custodyRef }).strict(),
  z.object({ operation: z.literal('read'), capability: custodyRef, stream }).strict(),
  z.object({ operation: z.literal('write'), capability: custodyRef, bytes }).strict(),
  z.object({ operation: z.literal('end'), capability: custodyRef }).strict(),
  z.object({ operation: z.literal('observe'), capability: custodyRef }).strict(),
  z
    .object({
      operation: z.literal('stop'),
      capability: custodyRef,
      attemptRef: custodyRef,
      budgetMs: z.number().int().min(0).max(30_000),
    })
    .strict(),
  z
    .object({ operation: z.literal('release'), capability: custodyRef, receiptRef: custodyRef })
    .strict(),
  z
    .object({
      operation: z.literal('drain'),
      capability: custodyRef,
      budgetMs: z.number().int().min(0).max(3000),
    })
    .strict(),
]);
export type HostCustodyCall = z.infer<typeof hostCustodyCallSchema>;
const resultSchema = z.discriminatedUnion('operation', [
  ...hostServiceResultSchemas,
  z
    .object({
      operation: z.literal('qualify-launcher'),
      outcome: z.discriminatedUnion('state', [
        z.object({ state: z.literal('prepared'), launcher: hostLauncherPairSchema }).strict(),
        z.object({ state: z.literal('unavailable') }).strict(),
      ]),
    })
    .strict(),
  z.object({ operation: z.literal('allocate'), state: z.literal('allocated') }).strict(),
  z
    .object({
      operation: z.literal('launch-chunk'),
      offset: z.number().int().min(0).max(MAX_LAUNCH_BYTES),
    })
    .strict(),
  z.object({ operation: z.literal('launch-commit'), state: z.literal('committed') }).strict(),
  z.object({ operation: z.literal('prepare'), root: custodyRoot }).strict(),
  z.object({ operation: z.literal('resume'), state: z.literal('running') }).strict(),
  z
    .object({
      operation: z.literal('read'),
      state: z.enum(['data', 'empty', 'eof']),
      bytes,
      more: z.boolean(),
    })
    .strict()
    .refine((value) =>
      value.state === 'data' ? value.bytes.length > 0 : value.bytes === '' && !value.more
    ),
  z.object({ operation: z.literal('write'), state: z.literal('completed') }).strict(),
  z.object({ operation: z.literal('end'), state: z.literal('completed') }).strict(),
  // Root exit is deliberately not a tree-cleanup receipt.
  z
    .object({
      operation: z.literal('observe'),
      root: z.enum(['running', 'exited', 'unknown']),
      exit: z
        .object({ code: z.number().int().min(0).max(0xffffffff), birth: custodyRoot.shape.birth })
        .strict()
        .optional(),
      transportFailed: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      operation: z.literal('stop'),
      state: z.enum(['confirmed', 'unknown']),
      receiptRef: custodyRef.optional(),
      receipt: treeReceipt.optional(),
    })
    .strict()
    .refine((value) => (value.state === 'confirmed') === (value.receiptRef !== undefined)),
  z.object({ operation: z.literal('release'), state: z.enum(['released', 'unknown']) }).strict(),
  z.object({ operation: z.literal('drain'), state: z.enum(['complete', 'incomplete']) }).strict(),
]);
export type HostCustodyResult = z.infer<typeof resultSchema>;
const replySchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('refused') }).strict(),
  z.object({ status: z.literal('unknown') }).strict(),
  z.object({ status: z.literal('completed'), value: resultSchema }).strict(),
]);
export type HostCustodyReply = z.infer<typeof replySchema>;
export const hostCustodyRequestSchema = z
  .object({
    jsonrpc: z.literal('2.0'),
    id: z.string(),
    method: z.literal(HOST_CUSTODY_METHOD),
    params: z
      .object({
        binding: hostCustodyBindingSchema,
        call: hostCustodyCallSchema,
        remainingMs: z.number().int().min(1).max(30_000),
        expiresAtNs: z
          .string()
          .refine(
            (value) => /^[1-9]\d{0,19}$/u.test(value) && BigInt(value) <= HOST_CUSTODY_MAX_CLOCK_NS
          ),
      })
      .strict(),
  })
  .strict();
export const hostCustodyResponseSchema = z
  .object({
    jsonrpc: z.literal('2.0'),
    id: z.string(),
    result: z.object({ binding: hostCustodyBindingSchema, reply: replySchema }).strict(),
  })
  .strict();
export const hostCustodyHintSchema = z
  .object({ capability: custodyRef, stream: z.enum(['stdout', 'stderr', 'state']) })
  .strict();
export type HostCustodyHint = z.infer<typeof hostCustodyHintSchema>;
export const hostCustodyReadySchema = z
  .object({
    jsonrpc: z.literal('2.0'),
    method: z.literal(HOST_CUSTODY_READY_METHOD),
    params: z.object({ binding: hostCustodyBindingSchema, hint: hostCustodyHintSchema }).strict(),
  })
  .strict();

/** A pre-existing physical owner supplies this port; sealing its Host does not dispose that owner. */
export interface HostCustodyOwner {
  readonly mainEpoch: string;
  attach(
    context: Readonly<{
      binding: HostCustodyBinding;
      profileId: string;
      /** Private Main composition only; never serialized into the custody binding. */
      originalLauncherSource: unknown;
      signal: AbortSignal;
      /** Resolves only from close of the original captured Host child. */
      hostExited: Promise<void>;
    }>
  ): HostCustodyPort;
}
export interface HostCustodyPort {
  /** Recheck the attached epoch before dispatch after every await. Keep admitted effects after signal abort. */
  handle(
    call: HostCustodyCall,
    admission?: HostCustodyRequestContext
  ): HostCustodyResult | Promise<HostCustodyResult>;
  /** Replay current buffered-readable/EOF state on subscription, then report new readiness. */
  onReadable(observer: (hint: HostCustodyHint) => boolean): () => void;
  /** Reconsider already-buffered readiness after the shared transport regains capacity. */
  resumeReadable?(): void;
  /** Graceful cleanup keeps original controls/reads; no new input or allocation is admitted. */
  sealInput?(): void;
}
export interface HostCustodyRequestContext {
  readonly deadline: number;
  assertCurrent(): void;
}
export interface HostLauncherSelectionPreparation {
  readonly result: Promise<void>;
  readonly settlement: Promise<HostCustodySettlement>;
  assertCurrent(): void;
}
export interface HostCustodyDispatchObservation {
  beforeSend(): void;
  notSent(): void;
}
export function sameHostCustodyBinding(a: HostCustodyBinding, b: HostCustodyBinding): boolean {
  return (
    a.schemaVersion === b.schemaVersion &&
    a.mainEpoch === b.mainEpoch &&
    a.hostIncarnation === b.hostIncarnation
  );
}
export function hostCustodyControl(call: Pick<HostCustodyCall, 'operation'>): boolean {
  return [
    'observe',
    'stop',
    'drain',
    'release',
    'service-query',
    'service-stop',
    'service-settle',
    'service-lookup',
  ].includes(call.operation);
}
export function hostCustodyCleanup(call: Pick<HostCustodyCall, 'operation'>): boolean {
  return [
    'read',
    'observe',
    'stop',
    'drain',
    'release',
    'service-query',
    'service-stop',
    'service-settle',
    'service-lookup',
  ].includes(call.operation);
}
export function hostCustodyHintKey(call: HostCustodyCall): string | undefined {
  return call.operation === 'read'
    ? `${call.capability}:${call.stream}`
    : call.operation === 'observe'
      ? `${call.capability}:state`
      : undefined;
}
export function hostCustodySequence(
  id: string,
  incarnation: string,
  control: boolean
): bigint | undefined {
  const prefix = `custody:${incarnation}:${control ? 'control' : 'work'}:`;
  if (!id.startsWith(prefix)) return;
  const value = id.slice(prefix.length);
  if (!/^[1-9][0-9]{0,19}$/.test(value)) return;
  const number = BigInt(value);
  return number <= HOST_CUSTODY_MAX_SEQUENCE ? number : undefined;
}
export function validateHostCustodyResult(
  call: HostCustodyCall,
  value: unknown
): HostCustodyResult {
  const result = resultSchema.safeParse(value);
  if (!result.success || result.data.operation !== call.operation)
    throw new Error('Invalid private custody result');
  if (isHostServiceCall(call)) {
    if (!('outcome' in result.data) || result.data.operation === 'qualify-launcher')
      throw new Error('Invalid private service result');
    validateServiceOutcome(call, result.data.outcome);
  }
  if (
    call.operation === 'qualify-launcher' &&
    result.data.operation === 'qualify-launcher' &&
    result.data.outcome.state === 'prepared'
  ) {
    const actual = result.data.outcome.launcher.identity.fingerprintKdf;
    if (
      actual.version !== call.header.fingerprintKdf.version ||
      actual.salt !== call.header.fingerprintKdf.salt
    )
      throw new Error('Invalid private launcher descriptor');
  }
  return result.data;
}

export function hostCustodyFrameFits(frame: RpcRequest): boolean {
  return Buffer.byteLength(JSON.stringify(frame), 'utf8') <= HOST_CUSTODY_FRAME_BYTES;
}

/** Pure conservative full-envelope admission; no placeholder becomes a process owner or a send. */
export function assertProspectiveHostAllocation(
  binding: HostCustodyBinding,
  launcher: HostLauncherPair,
  runtimeSourceOrigin?: z.infer<typeof runtimeSourceProcessOriginSchema>
): void {
  const full = custodyRef.parse('x'.repeat(128)),
    hashValue = 'f'.repeat(64);
  const call: HostCustodyCall = {
    operation: 'allocate',
    capability: full,
    owner: {
      teamIncarnation: full,
      runId: full,
      laneId: full,
      processGeneration: 'ffffffff-ffff-4fff-bfff-ffffffffffff',
    },
    brokerRef: hashValue,
    executableSha256: hashValue,
    launchSha256: hashValue,
    launchBytes: MAX_LAUNCH_BYTES,
    budgetMs: HOST_CUSTODY_LAUNCH_MS,
    launcher: hostLauncherPairSchema.parse(launcher),
    ...(runtimeSourceOrigin === undefined
      ? {}
      : {
          runtimeSourceOrigin: runtimeSourceProcessOriginSchema.parse(runtimeSourceOrigin),
        }),
  };
  const frame: RpcRequest = {
    jsonrpc: '2.0',
    id: `custody:${binding.hostIncarnation}:work:${HOST_CUSTODY_MAX_SEQUENCE}`,
    method: HOST_CUSTODY_METHOD,
    params: {
      binding: hostCustodyBindingSchema.parse(binding),
      call: z.json().parse(call),
      remainingMs: 30_000,
      expiresAtNs: HOST_CUSTODY_MAX_CLOCK_NS.toString(),
    },
  };
  if (!hostCustodyFrameFits(frame)) throw new Error('Private custody allocation frame unavailable');
}

/** The client retains admission and cutoff; this adapter only executes its already admitted call. */
export async function executeAdmittedHostCustodyCall(
  original: HostCustodyCall,
  remaining: number,
  port: HostCustodyPort,
  context: HostCustodyRequestContext
): Promise<HostCustodyReply> {
  const call: HostCustodyCall =
    'budgetMs' in original
      ? { ...original, budgetMs: Math.min(original.budgetMs, remaining) }
      : original;
  try {
    return {
      status: 'completed',
      value: validateHostCustodyResult(call, await port.handle(call, context)),
    };
  } catch {
    return { status: 'unknown' };
  }
}
