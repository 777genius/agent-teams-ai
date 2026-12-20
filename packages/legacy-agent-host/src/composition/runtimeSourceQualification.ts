import { createHash } from 'node:crypto';
import { closeSync, constants, fstatSync, lstatSync, openSync, read, realpathSync } from 'node:fs';
import { withVerificationPass } from '../adapters/fs/verificationPass.js';
import { verifyOpenCodeV2EmbeddedGraph } from '../adapters/providers/OpenCodeV2EmbeddedGraph.js';
import {
  captureOpenCodeConfigurationSource,
  prepareOpenCodeConfigurationSource,
  OpenCodeConfigurationError,
} from '../adapters/providers/OpenCodeConfigurationSource.js';
import type { CapturedOpenCodeConfigurationSource } from '../adapters/providers/OpenCodeConfigurationSource.js';
import { runtimeDigest } from '../runtime/identity.js';
import { isCanonicalOpenCodeV1Version } from '../runtimeCompatibility.js';
import {
  readOpenCodeConfiguredModel,
  selectOpenCodeV2ProviderConfiguration,
} from './openCodeSelectedProviderConfiguration.js';
import { ManagementCommandError } from '../management/commandRecords.js';
import { isQualifiedCodexVersion } from './qualifiedCodexVersion.js';
import type { ProviderManagementProfile } from '../management/profile.js';
import type { RuntimeSourceCandidate, RuntimeSourceRefusal } from './runtimeSourceContracts.js';

export class RuntimeSourceAdmissionError extends ManagementCommandError {
  constructor(readonly reason: RuntimeSourceRefusal) {
    super('held');
  }
}

export function runtimeSourceNativeIdentityMatches(
  seed: ProviderManagementProfile,
  candidate: RuntimeSourceCandidate,
  identity:
    | { nativeVersion?: string | undefined; seedNativeVersion?: string | undefined }
    | undefined
): boolean {
  return (
    candidate.nativeCli !== undefined &&
    identity?.nativeVersion === candidate.nativeCli.version &&
    (seed.provider !== 'claude' ||
      candidate.executable.sha256 === seed.executable.sha256 ||
      identity?.seedNativeVersion === candidate.nativeCli.version)
  );
}

/** Exact native protocols only; 0.169.0 has been qualified on Darwin ARM64. */
export function qualifiedCodexProtocolRevision(version: string): '0.162.0' | '0.169.0' {
  if (isQualifiedCodexVersion(version)) return version;
  throw new RuntimeSourceAdmissionError('unqualified-version');
}

/** Existing four provider routes only. Identity does not qualify a new native protocol. */
export function assertRuntimeSourceNativePolicy(
  seed: ProviderManagementProfile,
  candidate: RuntimeSourceCandidate
): void {
  const cli = candidate.nativeCli;
  if (!cli) return;
  const unqualified = (): never => {
    throw new RuntimeSourceAdmissionError('unqualified-version');
  };
  const major = Number(cli.version.split('.')[0]);
  if (seed.provider === 'opencode') {
    const generation = seed.nativeGeneration ?? 'v1';
    if (cli.generation !== generation)
      throw new RuntimeSourceAdmissionError('generation-change-unqualified');
    // Desktop selection and captured V1 sources use the same stable protocol floor.
    // Stable V2 CLI is only a selector; the seed's qualified 2.1.4 engine still executes.
    if (
      generation === 'v1'
        ? !isCanonicalOpenCodeV1Version(cli.version)
        : major !== 2 || seed.protocolRevision !== '2.1.4' || seed.embedded?.version !== '2.1.4'
    )
      unqualified();
  } else {
    if (cli.generation !== undefined)
      throw new RuntimeSourceAdmissionError('generation-change-unqualified');
    if (seed.provider === 'codex') qualifiedCodexProtocolRevision(cli.version);
    // Claude CLI compatibility is proven against the original seed's actual version below;
    // its SDK revision is deliberately not used as a CLI version.
  }
  if (
    !(seed.provider === 'opencode' && seed.nativeGeneration === 'v2') &&
    (cli.executable.path !== candidate.executable.path ||
      cli.executable.sha256 !== candidate.executable.sha256)
  )
    throw new RuntimeSourceAdmissionError('source-changed');
}

/** Persisted selections retain the seed qualification, even before native bytes are opened again. */
export function assertRuntimeSourceQualification(
  seed: ProviderManagementProfile,
  candidate: RuntimeSourceCandidate
): void {
  const held = (): never => {
    throw new ManagementCommandError('held');
  };
  assertRuntimeSourceNativePolicy(seed, candidate);
  if (
    candidate.executable.sha256 !== seed.executable.sha256 &&
    (!candidate.nativeCli || (seed.provider === 'opencode' && seed.nativeGeneration === 'v2'))
  )
    held();
  const embedded = seed.provider === 'opencode' ? seed.embedded : undefined;
  if (candidate.openCodePreferences && seed.provider !== 'opencode') held();
  if (candidate.claudeConnection && seed.provider !== 'claude') held();
  if (
    candidate.openCodeConfiguration &&
    (!embedded || seed.provider !== 'opencode' || seed.nativeGeneration !== 'v2')
  )
    held();
  if (candidate.openCodeDefault && !candidate.openCodeConfiguration) held();
  if (
    candidate.sourceKind === 'captured' &&
    (candidate.executable.path !== seed.executable.path ||
      candidate.executable.sha256 !== seed.executable.sha256)
  )
    held();
  if (
    candidate.embedded &&
    (!embedded ||
      candidate.embedded.version !== embedded.version ||
      candidate.embedded.manifestSha256 !== embedded.manifestSha256 ||
      candidate.embedded.platform !== embedded.platform ||
      candidate.embedded.arch !== embedded.arch)
  )
    held();
}

/** Qualification precedes any native allocation; the whole immutable engine delivery remains pinned. */
export async function verifyRuntimeSourceCandidate(
  seed: ProviderManagementProfile,
  candidate: RuntimeSourceCandidate,
  assertCurrent: () => void,
  prepared?: CapturedOpenCodeConfigurationSource
): Promise<CapturedOpenCodeConfigurationSource | undefined> {
  assertCurrent();
  assertRuntimeSourceQualification(seed, candidate);
  const ownerCurrent = () => { assertCurrent(); return true; };
  const configuration = candidate.openCodeConfiguration
    ? prepared
      ? captureOpenCodeConfigurationSource(seed, candidate.openCodeConfiguration,
          ownerCurrent, undefined, undefined, prepared.prepared)
      : await prepareOpenCodeConfigurationSource(seed, candidate.openCodeConfiguration,
          ownerCurrent, assertCurrent)
    : undefined;
  assertCurrent();
  if (configuration && seed.provider === 'opencode') {
    const config = configuration.read(),
      selected = readOpenCodeConfiguredModel(config);
    if (
      runtimeDigest(selected ?? null) !== runtimeDigest(candidate.openCodeDefault ?? null) ||
      !(selected ?? seed.nativeModel)
    )
      throw new OpenCodeConfigurationError('configuration-changed');
    const effective =
      readOpenCodeConfiguredModel({
        model: candidate.openCodePreferences?.defaultModelId ?? undefined,
      }) ??
      selected ??
      seed.nativeModel;
    selectOpenCodeV2ProviderConfiguration(config, effective!, seed.environment);
  }
  const checks: Awaited<ReturnType<typeof verifyRuntimeSourceExecutable>>[] = [];
  try {
    checks.push(await verifyRuntimeSourceExecutable(candidate.executable, assertCurrent));
    if (candidate.nativeCli && candidate.nativeCli.executable.path !== candidate.executable.path)
      checks.push(
        await verifyRuntimeSourceExecutable(candidate.nativeCli.executable, assertCurrent)
      );
    const embedded = seed.provider === 'opencode' ? seed.embedded : undefined;
    if (embedded) await verifyOpenCodeV2EmbeddedGraph(candidate.embedded ?? embedded);
    for (const check of checks) check.assertCurrent();
    if (configuration && !configuration.isCurrent())
      throw new OpenCodeConfigurationError('configuration-changed');
  } finally {
    for (const check of checks) check.close();
  }
  return configuration;
}

/**
 * Executable digest read size. Every read is followed by a full owner check that costs far more
 * than reading a few MiB, so the read count, not the byte count, sets the qualification cost.
 */
const EXECUTABLE_DIGEST_READ_BYTES = 8 * 1024 * 1024;

/** Bounded reads retain the original descriptor until the caller's synchronous acceptance. */
export async function verifyRuntimeSourceExecutable(
  executable: { path: string; sha256: string },
  assertOwnerCurrent: () => void
): Promise<{ assertCurrent(): void; close(): void }> {
  const held = (): never => {
    throw new ManagementCommandError('held');
  };
  assertOwnerCurrent();
  const path = executable.path;
  if (realpathSync(path) !== path) held();
  const before = lstatSync(path, { bigint: true });
  if (
    !before.isFile() ||
    before.isSymbolicLink() ||
    before.size > 1024n * 1024n * 1024n ||
    (process.platform !== 'win32' && (before.mode & 0o111n) === 0n)
  )
    held();
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  let closed = false;
  const close = () => {
    if (!closed) {
      closed = true;
      closeSync(fd);
    }
  };
  const assertCurrent = () => {
    assertOwnerCurrent();
    if (closed || realpathSync(path) !== path) held();
    for (const after of [fstatSync(fd, { bigint: true }), lstatSync(path, { bigint: true })]) {
      if (
        !after.isFile() ||
        after.isSymbolicLink() ||
        before.dev !== after.dev ||
        before.ino !== after.ino ||
        before.size !== after.size ||
        before.mode !== after.mode ||
        before.mtimeNs !== after.mtimeNs ||
        before.ctimeNs !== after.ctimeNs
      )
        held();
    }
  };
  try {
    assertCurrent();
    const hash = createHash('sha256'),
      buffer = Buffer.allocUnsafe(EXECUTABLE_DIGEST_READ_BYTES),
      size = Number(before.size);
    let position = 0;
    // Between chunk reads one verification pass per owner check; the opening and closing
    // checks around the whole digest stay outside any pass.
    const ownerCurrent = () => withVerificationPass(assertOwnerCurrent);
    while (position < size) {
      // The synchronous check right before each read is the full opening check or the previous
      // read's owner check: only the in-memory digest update runs in between, nothing that could
      // change an original, so repeating it here would observe the same state again.
      const count = await new Promise<number>((resolve, reject) => {
        read(
          fd,
          buffer,
          0,
          Math.min(buffer.length, size - position),
          position,
          (error, bytesRead) => (error ? reject(error) : resolve(bytesRead))
        );
      });
      // Every await is followed by a full owner check.
      ownerCurrent();
      if (count <= 0 || count > size - position) held();
      hash.update(buffer.subarray(0, count));
      position += count;
    }
    assertCurrent();
    if (hash.digest('hex') !== executable.sha256) held();
    return { assertCurrent, close };
  } catch (error) {
    close();
    throw error;
  }
}
