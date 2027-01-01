import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { delimiter, dirname, isAbsolute, join } from 'node:path';
import { createInterface } from 'node:readline';
import { DEFAULT_HOST_LIMITS, TEAM_HOST_DISPOSE_TIMEOUT_MS } from '../../src/contracts.ts';
import type { messageAttachmentReadSchema } from '../../dist/attachments/contracts.js';
import type { CapturedHostFingerprintIdentity } from '../../dist/adapters/profile/FileHostFingerprintIdentity.js';
import type {
  HostLauncherSourceSelection,
  RuntimeSourceProcessOrigin,
} from '../../dist/composition/runtimeSourceProcessOrigin.js';
import type {
  HostCustodyRequestContext,
  HostCustodySettlement,
  HostLauncherSelectionPreparation,
} from '../../dist/owned-process/hostCustody.js';

export interface QualifiedLauncherSourceOwner {
  prepareLauncherSelection(
    selection: HostLauncherSourceSelection,
    identity: CapturedHostFingerprintIdentity,
    context: HostCustodyRequestContext
  ): HostLauncherSelectionPreparation;
  assertPreparedSelection(
    origin: RuntimeSourceProcessOrigin,
    identity: CapturedHostFingerprintIdentity
  ): void;
  sealPreparations(): void;
  settlePreparations(): Promise<HostCustodySettlement>;
}

const requireFromFixture = createRequire(import.meta.url);
// Hash/environment helpers are also imported before Host compilation. Load the existing
// built attachment contract only when the original Host actually reads an attachment.
const attachmentContracts = () =>
  requireFromFixture(
    '../../dist/attachments/contracts.js'
  ) as typeof import('../../dist/attachments/contracts.js');

/** Actual Header and private v3 owners; this setup deliberately provides no native process port. */
export async function qualifiedHostLauncher(
  root: string,
  identity: CapturedHostFingerprintIdentity,
  originalLauncherSource: unknown,
  assertOriginal: () => void,
  source?: {
    selection: HostLauncherSourceSelection;
    createOwner(readHeader: () => CapturedHostFingerprintIdentity): QualifiedLauncherSourceOwner;
  }
) {
  const { captureExistingHostFingerprintIdentityReader } = requireFromFixture(
    '../../dist/adapters/profile/FileHostFingerprintIdentity.js'
  ) as typeof import('../../dist/adapters/profile/FileHostFingerprintIdentity.js');
  const { RetainedWindowsCustody } = requireFromFixture(
    '../../dist/owned-process/RetainedWindowsCustody.js'
  ) as typeof import('../../dist/owned-process/RetainedWindowsCustody.js');
  const { HostCustodyClient, hostCustodyRequestSchema } = requireFromFixture(
    '../../dist/owned-process/hostCustody.js'
  ) as typeof import('../../dist/owned-process/hostCustody.js');
  const { HostWindowsLaunch } = requireFromFixture(
    '../../dist/owned-process/HostWindowsLaunch.js'
  ) as typeof import('../../dist/owned-process/HostWindowsLaunch.js');
  const reader = captureExistingHostFingerprintIdentityReader(
    root,
    { ownerId: identity.value.ownerId, profileId: identity.value.profileId },
    assertOriginal
  );
  const readFingerprintIdentity = () =>
    reader.readExisting() ?? assert.fail('TEST actual Main Header missing');
  const sourceOwner = source?.createOwner(readFingerprintIdentity);
  const main = new RetainedWindowsCustody({
    profileId: 'TEST-qualified-launcher',
    originalLauncherSource,
    fingerprintOwner: identity.value,
    assertOriginal,
    readFingerprintIdentity,
    ...(sourceOwner
      ? {
          prepareLauncherSelection: (
            ...args: Parameters<QualifiedLauncherSourceOwner['prepareLauncherSelection']>
          ) => sourceOwner.prepareLauncherSelection(...args),
          assertPreparedSelection: (
            ...args: Parameters<QualifiedLauncherSourceOwner['assertPreparedSelection']>
          ) => sourceOwner.assertPreparedSelection(...args),
          sealPreparations: () => sourceOwner.sealPreparations(),
          settlePreparations: () => sourceOwner.settlePreparations(),
        }
      : {}),
    selectBroker() {
      assert.fail('TEST qualification cannot allocate a broker');
    },
    async verifyLaunch() {
      assert.fail('TEST qualification cannot prepare a process');
    },
  });
  const signal = new AbortController();
  const binding = {
    schemaVersion: 2 as const,
    mainEpoch: main.mainEpoch,
    hostIncarnation: 'TEST-qualified-Host',
  };
  const port = main.attach({
    profileId: 'TEST-qualified-launcher',
    originalLauncherSource,
    binding,
    signal: signal.signal,
    hostExited: new Promise<void>(() => {}),
  });
  const transport = new HostCustodyClient({
    hostIncarnation: binding.hostIncarnation,
    limits: DEFAULT_HOST_LIMITS,
    timeoutMs: 1000,
    send(frame) {
      const request = hostCustodyRequestSchema.parse(frame);
      const now = performance.now(),
        carried = Number(BigInt(request.params.expiresAtNs) - process.hrtime.bigint()) / 1_000_000;
      const deadline = now + Math.min(request.params.remainingMs, carried);
      void Promise.resolve(
        port.handle(request.params.call, {
          deadline,
          assertCurrent() {
            assertOriginal();
            assert.equal(signal.signal.aborted, false);
            assert.ok(performance.now() < deadline);
          },
        })
      ).then((value) => {
        const reply = {
          jsonrpc: '2.0',
          id: request.id,
          result: { binding, reply: { status: 'completed', value } },
        };
        transport.receive(reply, Buffer.byteLength(JSON.stringify(reply)));
      });
      return true;
    },
  });
  assert.equal(transport.bind(binding), true);
  let connections = 0;
  const bridge = new HostWindowsLaunch(() => {
    connections++;
    return transport;
  });
  const close = async () => {
    transport.sealInput();
    try {
      assert.equal(await main.close(), true);
    } finally {
      signal.abort();
      transport.seal();
    }
  };
  try {
    const flight = bridge.prepareLauncher({
      identity,
      assertOriginal,
      assertPreparing: assertOriginal,
      ...(source ? { selection: source.selection } : {}),
    });
    const prepared = await flight.result;
    assert.deepEqual(await flight.settlement, { confirmed: true });
    return {
      bridge,
      prepared,
      close,
      connections: () => connections,
      assertPreparedOrigin(origin: RuntimeSourceProcessOrigin) {
        prepared.assertProcessOrigin(origin);
        (sourceOwner ?? assert.fail('TEST selected source owner required')).assertPreparedSelection(
          origin,
          readFingerprintIdentity()
        );
        prepared.assertCurrent();
      },
    };
  } catch (error) {
    await close();
    throw error;
  }
}

export const fileHash = async (path: string) => {
  const hash = createHash('sha256');
  // Native CLI images are hundreds of MiB; preserve exact hashes with bounded reads.
  for await (const bytes of createReadStream(path)) hash.update(bytes);
  return hash.digest('hex');
};
export const tick = () => new Promise<void>((done) => setTimeout(done, 25));
const record = (value: unknown): Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

interface NativeHostPendingRequest {
  method: string;
  messageAttachmentRead?: ReturnType<typeof messageAttachmentReadSchema.parse>;
}

/** Keep the ordinary TEST frame bound; only the exact existing attachment chunk contract is larger. */
export function readNativeHostFrame(
  line: string,
  pending: ReadonlyMap<number, NativeHostPendingRequest>,
  loadAttachmentContracts: typeof attachmentContracts = attachmentContracts
) {
  const size = Buffer.byteLength(line);
  assert.ok(size <= DEFAULT_HOST_LIMITS.maxFrameBytes);
  const frame = record(JSON.parse(line) as unknown);
  if (size < 256 * 1024) return frame;
  assert.deepEqual(Object.keys(frame).sort(), ['id', 'jsonrpc', 'result']);
  assert.equal(frame.jsonrpc, '2.0');
  assert.ok(typeof frame.id === 'number' && Number.isSafeInteger(frame.id));
  const request = pending.get(frame.id);
  assert.equal(request?.method, 'team.message.attachment.read');
  const captured = request?.messageAttachmentRead;
  assert.ok(captured?.expectedSha256, 'large read must bind the original attachment digest');
  const { ATTACHMENT_CHUNK_BYTES, attachmentMetadataSchema } = loadAttachmentContracts();
  const result = record(frame.result);
  assert.deepEqual(Object.keys(result).sort(), ['ok', 'value']);
  assert.equal(result.ok, true);
  const value = record(result.value);
  assert.deepEqual(Object.keys(value).sort(), [
    'attachment',
    'base64',
    'nextOffset',
    'offset',
    'sha256',
  ]);
  const attachment = attachmentMetadataSchema.parse(value.attachment);
  assert.equal(attachment.id, captured.attachmentId);
  assert.equal(value.offset, captured.offset);
  assert.equal(value.sha256, captured.expectedSha256);
  assert.ok(
    typeof value.base64 === 'string' &&
      value.base64.length <= Math.ceil(ATTACHMENT_CHUNK_BYTES / 3) * 4
  );
  const bytes = Buffer.from(value.base64, 'base64');
  assert.equal(bytes.toString('base64'), value.base64);
  assert.equal(bytes.length, Math.min(ATTACHMENT_CHUNK_BYTES, attachment.size - captured.offset));
  const end = captured.offset + bytes.length;
  assert.equal(value.nextOffset, end < attachment.size ? end : null);
  assert.ok(
    size - value.base64.length < 256 * 1024,
    'raw non-base64 envelope keeps its original bound'
  );
  return frame;
}

export function assertSafeRuntimeProjection(value: unknown): void {
  const safe = record(value);
  assert.ok(
    Object.keys(safe).every((key) =>
      [
        'memberId',
        'generation',
        'phase',
        'sealed',
        'custody',
        'nativeReady',
        'attached',
        'inputs',
        'interactions',
        'diagnostic',
        'attachmentCapabilities',
        'sessionCommands',
        'nativePromptCurrent', // read-only boolean; no original operation ref exposure
      ].includes(key)
    ),
    'runtime RPC exposes only its explicit safe projection'
  );
  assert.ok(
    (safe.inputs as unknown[])
      .map(record)
      .every((input) =>
        Object.keys(input).every((key) => ['inputId', 'phase', 'terminal', 'terminalCode'].includes(key)) &&
        (input.terminalCode === undefined ||
          (input.phase === 'terminal' && input.terminal === 'failed' &&
            ['output-limit', 'unavailable'].includes(String(input.terminalCode))))
      )
  );
  if (Object.hasOwn(safe, 'nativePromptCurrent'))
    assert.equal(typeof safe.nativePromptCurrent, 'boolean');
  if (Object.hasOwn(safe, 'attachmentCapabilities')) {
    const capabilities = record(safe.attachmentCapabilities);
    const hasMedia = Object.hasOwn(capabilities, 'nativeMedia');
    assert.deepEqual(
      Object.keys(capabilities).sort(),
      hasMedia
        ? ['documents', 'images', 'nativeMedia', 'textFiles']
        : ['documents', 'images', 'textFiles']
    );
    assert.ok(
      ['images', 'documents', 'textFiles'].every((key) => typeof capabilities[key] === 'boolean')
    );
    if (hasMedia) {
      const media = record(capabilities.nativeMedia);
      assert.deepEqual(Object.keys(media).sort(), [
        'maxBytes',
        'maxCount',
        'maxTotalBytes',
        'mimeTypes',
        'revision',
        'videos',
      ]);
      assert.equal(media.revision, 'opencode-2.1.4-native-media-v1');
      assert.equal(media.videos, false);
      assert.ok(Array.isArray(media.mimeTypes));
      const mimeTypes: unknown[] = media.mimeTypes;
      assert.ok(mimeTypes.length <= 5 && new Set(mimeTypes).size === mimeTypes.length);
      assert.ok(
        mimeTypes.every(
          (mime) =>
            typeof mime === 'string' &&
            ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf'].includes(mime)
        )
      );
      assert.equal(
        mimeTypes.some((mime) => typeof mime === 'string' && mime.startsWith('image/')),
        capabilities.images
      );
      assert.equal(mimeTypes.includes('application/pdf'), capabilities.documents);
      for (const [key, maximum] of [
        ['maxBytes', 4 * 1024 * 1024],
        ['maxCount', 5],
        ['maxTotalBytes', 8 * 1024 * 1024],
      ] as const) {
        const limit = media[key];
        assert.ok(
          typeof limit === 'number' && Number.isSafeInteger(limit) && limit >= 1 && limit <= maximum
        );
      }
    }
  }
  if (Object.hasOwn(safe, 'sessionCommands')) {
    assert.ok(Array.isArray(safe.sessionCommands) && safe.sessionCommands.length <= 4096);
    const names = new Set<string>();
    for (const value of safe.sessionCommands) {
      const command = record(value);
      assert.deepEqual(Object.keys(command).sort(), ['description', 'name']);
      assert.equal(typeof command.name, 'string');
      assert.match(String(command.name), /^[a-z][a-z0-9:-]{0,63}$/iu);
      assert.equal(names.has(String(command.name)), false);
      names.add(String(command.name));
      assert.ok(typeof command.description === 'string' && command.description.length <= 4096);
      assert.equal(command.description.includes('\0'), false);
    }
  }
  assert.equal(JSON.stringify(safe).includes('Bearer '), false);
}

// Pins the complete compiled/source host, including transitive composition changes.
// Sorted relative path + NUL + exact file bytes + NUL, recursively for .js/.ts.
export async function treeHash(root: string, suffix: string): Promise<string> {
  async function paths(directory: string, prefix = ''): Promise<string[]> {
    const result: string[] = [];
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const relative = prefix + entry.name;
      if (entry.isDirectory())
        result.push(...(await paths(join(directory, entry.name), relative + '/')));
      else if (entry.isFile() && entry.name.endsWith(suffix)) result.push(relative);
    }
    return result;
  }
  const digest = createHash('sha256');
  for (const path of (await paths(root)).sort())
    digest
      .update(path)
      .update('\0')
      .update(await readFile(join(root, path)))
      .update('\0');
  return digest.digest('hex');
}

const isCapturedDisposalBudget = (value: unknown): value is number =>
  typeof value === 'number' &&
  Number.isSafeInteger(value) &&
  value > 0 &&
  value <= TEAM_HOST_DISPOSE_TIMEOUT_MS;

/** Observe the original child through its captured Host disposal window; this is not a production timer. */
export async function closeNativeHostInput(
  original: {
    endInput(): void;
    waitExit(timeoutMs: number): Promise<boolean>;
    terminate(): void;
  },
  capturedDisposeTimeoutMs: number | undefined
): Promise<void> {
  assert.ok(
    capturedDisposeTimeoutMs === undefined || isCapturedDisposalBudget(capturedDisposeTimeoutMs),
    'Host disposal budget must remain within the captured TeamHost contract'
  );
  original.endInput();
  // Before a handshake there is no advertised contract; retain the existing startup-failure bound.
  const eofObservationMs =
    capturedDisposeTimeoutMs === undefined ? 12_000 : capturedDisposeTimeoutMs + 2_000;
  if (!(await original.waitExit(eofObservationMs))) {
    original.terminate();
    assert.ok(
      await original.waitExit(12_000),
      'captured Host must confirm provider cleanup before exiting'
    );
  }
}

/** Disposable native environment; never inherit user configuration or PATH. */
export function nativeHostEnvironment(
  node: string,
  root: string,
  gitBinDirectory?: string
): Record<string, string> {
  const windows = process.platform === 'win32';
  const systemRoot = windows ? process.env.SystemRoot : undefined;
  if (windows)
    assert.ok(systemRoot && isAbsolute(systemRoot), 'Windows system directory is required');
  const systemDirectories = windows
    ? [join(systemRoot!, 'System32/WindowsPowerShell/v1.0'), join(systemRoot!, 'System32')]
    : ['/usr/bin', '/bin'];
  return {
    HOME: join(root, 'home'),
    TMPDIR: join(root, 'tmp'),
    ...(windows
      ? {
          USERPROFILE: join(root, 'home'),
          TEMP: join(root, 'tmp'),
          TMP: join(root, 'tmp'),
          SystemRoot: systemRoot!,
          WINDIR: systemRoot!,
        }
      : {}),
    PATH: [dirname(node), ...(gitBinDirectory ? [gitBinDirectory] : []), ...systemDirectories].join(
      delimiter
    ),
  };
}

export function startHost(options: {
  node: string;
  entry: string;
  root: string;
  profile: string;
  profileHash: string;
  onDiagnostic?(chunk: Buffer): void;
  /** Existing bounded Host startup diagnostics; never added to native profiles. */
  testPreparationTiming?: true;
  testImports?: readonly string[];
  /** Source-only observation of the original TEST Host; never propagated to native children. */
  testCpuProfile?: true;
  testCpuProfileEpoch?: 2;
  testCpuProfileIntervalUs?: 10_000 | 50_000;
  gitBinDirectory?: string;
  onNotification?(method: string, params: unknown): void;
}) {
  // A bundled TEST harness moves independently; retain the already selected Host's contracts.
  const requireFromHost = createRequire(options.entry);
  const hostAttachmentContracts = () =>
    requireFromHost(
      './attachments/contracts.js'
    ) as typeof import('../../dist/attachments/contracts.js');
  assert.ok(options.testPreparationTiming === undefined || options.testPreparationTiming === true,
    'closed TEST preparation timing opt-in');
  assert.ok(options.testCpuProfileEpoch === undefined ||
    options.testCpuProfile === true && options.testCpuProfileEpoch === 2, 'closed TEST CPU epoch');
  const testCpuProfileName = options.testCpuProfileEpoch === 2
    ? 'TEST-original-cold-host.cpuprofile' : 'TEST-original-host.cpuprofile';
  const testCpuProfilePath = options.testCpuProfile
    ? join(options.root, testCpuProfileName)
    : undefined;
  const selectedCpuInterval = options.testCpuProfileIntervalUs;
  assert.ok(selectedCpuInterval === undefined || testCpuProfilePath !== undefined &&
    (selectedCpuInterval === 10_000 || selectedCpuInterval === 50_000), 'closed TEST CPU sampling interval');
  const testCpuProfileIntervalUs = testCpuProfilePath ? selectedCpuInterval ?? 10_000 : undefined;
  if (testCpuProfilePath)
    assert.equal(existsSync(testCpuProfilePath), false, 'fresh original TEST CPU profile');
  const child = spawn(
    options.node,
    [
      ...(testCpuProfilePath
        ? [
            '--cpu-prof',
            `--cpu-prof-dir=${options.root}`,
            `--cpu-prof-name=${testCpuProfileName}`,
            `--cpu-prof-interval=${testCpuProfileIntervalUs}`,
          ]
        : []),
      ...(options.testImports ?? []).flatMap((path) => ['--import', path]),
      options.entry,
    ],
    {
      cwd: options.root,
      env: {
        ...nativeHostEnvironment(options.node, options.root, options.gitBinDirectory),
        LEGACY_AGENT_HOST_PROFILE_PATH: options.profile,
        LEGACY_AGENT_HOST_PROFILE_SHA256: options.profileHash,
        LEGACY_AGENT_HOST_SOURCE_AUTHORITY_KIND: 'host-profile',
        ...(options.testPreparationTiming === true ? { LEGACY_DESKTOP_STARTUP_DIAGNOSTICS: '1' } : {}),
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    }
  );
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  const pending = new Map<
    number,
    NativeHostPendingRequest & {
      resolve(value: unknown): void;
      reject(error: Error): void;
      timer: NodeJS.Timeout;
    }
  >();
  const frameFacts: { id: number; method: string; ok: boolean }[] = [];
  let nextId = 0;
  let stdoutValid = true;
  let diagnosticBytes = 0;
  let exited = false;
  let capturedDisposeTimeoutMs: number | undefined;
  const rejectPending = (message: string) => {
    for (const waiter of pending.values()) {
      clearTimeout(waiter.timer);
      waiter.reject(new Error(message));
    }
    pending.clear();
  };
  const exit = new Promise<void>((done) => {
    child.once('exit', () => {
      exited = true;
      rejectPending('Host exited; original intent retained');
      done();
    });
    child.once('error', () => {
      exited = true;
      rejectPending('Host unavailable; original intent retained');
      done();
    });
  });
  child.stdin.on('error', () => rejectPending('Host stdin unavailable; original intent retained'));
  child.stderr.on('data', (chunk: Buffer) => {
    diagnosticBytes += chunk.length;
    options.onDiagnostic?.(chunk);
  });
  lines.on('line', (line) => {
    try {
      const frame = readNativeHostFrame(line, pending, hostAttachmentContracts);
      assert.equal(frame.jsonrpc, '2.0');
      if (frame.id === undefined && typeof frame.method === 'string') {
        options.onNotification?.(frame.method, frame.params);
        return;
      }
      assert.equal(typeof frame.id, 'number');
      const waiter = pending.get(Number(frame.id));
      assert.ok(waiter, 'one answer for a test-owned RPC request');
      pending.delete(Number(frame.id));
      clearTimeout(waiter.timer);
      if (frame.error) waiter.reject(new Error('Host returned RPC protocol error'));
      else waiter.resolve(frame.result);
    } catch {
      stdoutValid = false;
      for (const waiter of pending.values()) {
        clearTimeout(waiter.timer);
        waiter.reject(new Error('Host stdout protocol violation'));
      }
      pending.clear();
    }
  });
  async function waitExit(timeout: number) {
    const end = Date.now() + timeout;
    while (!exited && Date.now() < end) await tick();
    return exited;
  }
  return {
    child,
    testCpuProfilePath,
    testCpuProfileIntervalUs,
    async rpc(
      method: string,
      params: unknown,
      timeoutMs = 60_000
    ): Promise<Record<string, unknown>> {
      assert.ok(!exited && stdoutValid);
      assert.ok(
        timeoutMs === 60_000 ||
          (timeoutMs === 180_000 && (method === 'runtime.open' || method === 'runtime.restore')),
        'Only native startup may use the extended TEST observation window'
      );
      const id = ++nextId;
      const attachmentRead =
        method === 'team.message.attachment.read'
          ? hostAttachmentContracts().messageAttachmentReadSchema.safeParse(record(params).payload)
          : undefined;
      const response = new Promise<unknown>((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(
            new Error(`Host RPC ${method} exceeded ${timeoutMs / 1000} seconds; intent retained`)
          );
        }, timeoutMs);
        pending.set(id, {
          method,
          ...(attachmentRead?.success ? { messageAttachmentRead: attachmentRead.data } : {}),
          resolve,
          reject,
          timer,
        });
      });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
      const result = record(await response);
      if (method === 'host.handshake') {
        const advertised = record(result.limits).disposeTimeoutMs;
        assert.ok(
          isCapturedDisposalBudget(advertised),
          'Host advertised an invalid disposal budget'
        );
        capturedDisposeTimeoutMs = advertised;
      }
      if (method.startsWith('runtime.activity.') && result.ok === true) {
        const safe = record(result.value);
        assert.ok(
          Object.keys(safe).every((key) =>
            [
              'memberId',
              'cursor',
              'retainedFrom',
              'events',
              'hasMore',
              'gap',
              'state',
              'latest',
            ].includes(key)
          )
        );
        assert.equal(typeof safe.cursor, 'string');
        const serialized = JSON.stringify(safe);
        assert.equal(serialized.includes('operationRef'), false);
        assert.equal(serialized.includes('Bearer '), false);
      } else if (method === 'runtime.checkpoint' && result.ok === true) {
        const safe = record(result.value);
        assert.ok(
          Object.keys(safe).every((key) => ['checkpointId', 'status', 'reference'].includes(key))
        );
        assert.equal(typeof safe.checkpointId, 'string');
        assert.ok(['published', 'unsupported', 'held'].includes(String(safe.status)));
        if (safe.status === 'published') assert.match(String(safe.reference), /^cp1-[a-f0-9]{64}$/);
      } else if (method.startsWith('runtime.source.') && result.ok === true) {
        const { runtimeSourcePublicationSchema, runtimeSourceSummarySchema } =
          await import('../../dist/composition/runtimeSourceContracts.js');
        switch (method) {
          case 'runtime.source.current':
            runtimeSourceSummarySchema.parse(result.value);
            break;
          case 'runtime.source.retained':
            runtimeSourceSummarySchema.array().parse(result.value);
            break;
          case 'runtime.source.lookup':
          case 'runtime.source.recover':
            runtimeSourcePublicationSchema.nullable().parse(result.value);
            break;
          case 'runtime.source.publish':
          case 'runtime.source.refreshConfiguration':
            runtimeSourcePublicationSchema.parse(result.value);
            break;
          default:
            assert.fail('Unknown runtime source RPC');
        }
        assert.equal(JSON.stringify(result.value).includes('Bearer '), false);
      } else if (method.startsWith('runtime.') && result.ok === true) {
        assertSafeRuntimeProjection(result.value);
      }
      frameFacts.push({ id, method, ok: result.ok !== false });
      return result;
    },
    async close() {
      await closeNativeHostInput(
        {
          endInput: () => {
            child.stdin.end();
          },
          waitExit,
          terminate: () => {
            child.kill('SIGTERM');
          },
        },
        capturedDisposeTimeoutMs
      );
      await exit;
      lines.close();
      for (const waiter of pending.values()) {
        clearTimeout(waiter.timer);
        waiter.reject(new Error('Host closed'));
      }
      pending.clear();
      assert.equal(child.exitCode, 0, 'Host exit zero confirms Runtime/provider cleanup completed');
      assert.equal(child.signalCode, null);
      assert.equal(stdoutValid, true);
    },
    facts: () => ({
      pid: child.pid,
      exitCode: child.exitCode,
      signalCode: child.signalCode,
      stdoutValid,
      diagnosticBytes,
      frames: frameFacts,
    }),
  };
}

/** Failure-only evidence: no native authority, raw output, or dependency on the relocated checkout. */
export async function writeNativeFailureReceipt(options: {
  kind:
    | 'TEST_NATIVE_V2_FAILURE_RECEIPT'
    | 'TEST_PACKAGED_V2_FAILURE_RECEIPT'
    | 'TEST_NATIVE_V2_CREDENTIAL_FAILURE_RECEIPT';
  sourceHead: string;
  platform: string;
  serialized: string;
  details?: Record<string, unknown>;
}): Promise<void> {
  try {
    const { serialized, details, ...identity } = options;
    const header = {
      ...identity,
      diagnosticOnly: true,
      serializedBytes: Buffer.byteLength(serialized),
      serializedSha256: createHash('sha256').update(serialized).digest('hex'),
    };
    let line = JSON.stringify({ ...header, receiptJson: serialized, details }) + '\n';
    if (Buffer.byteLength(line) > 256 * 1024)
      line = JSON.stringify({ ...header, receiptJson: null, receiptOmitted: true }) + '\n';
    await new Promise<void>((done) => {
      const finish = () => {
        clearTimeout(timer);
        done();
      };
      const onError = () => finish();
      // Bound only diagnostic backpressure after the existing native/cleanup decision.
      const timer = setTimeout(finish, 2000);
      process.stdout.once('error', onError);
      try {
        process.stdout.write(line, (error) => {
          if (!error) process.stdout.off('error', onError);
          finish();
        });
      } catch {
        finish();
      }
    });
  } catch {
    /* Diagnostic publication cannot replace the original failure. */
  }
}
