import { readOpenCodeV2DeliveryMap } from './v2Delivery';

/**
 * v2ExecutorDelivery.ts binds each qualified engine to its original Bun executor.
 * The normal OpenCode CLI selects the supported native generation, while the
 * embedded engine runs as JavaScript in a separate executable. Treating those
 * executables as interchangeable prevents the engine from starting. These pins
 * select the same bytes already present in the qualified base runtime archives.
 *
 * The executor ZIP comes from Bun's official release. Its archive and extracted
 * binary both have fixed digests, and the descriptor remains bound to the base
 * archive and required Bun version in the existing runtime lock. Readers cannot
 * select an ambient executable or infer a newer version from the network.
 */

/** OpenCodeV2ExecutorDescriptor identifies one immutable, qualified executor delivery. */
export interface OpenCodeV2ExecutorDescriptor {
  version: string; // Required Bun version.
  archive: {
    file: string; // Official archive basename.
    sha256: string; // Pinned archive digest.
    bytes: number; // Exact compressed bytes.
    entries: number; // Exact ZIP entry count.
    expandedBytes: number; // Exact expanded byte count.
  };
  binary: {
    path: string; // Original ZIP member.
    sha256: string; // Qualified executable digest.
    bytes: number; // Exact executable bytes.
  };
}

/** invalid refuses malformed executor authority before installation or source capture. */
function invalid(): never {
  throw new Error('Invalid pinned OpenCode V2 executor delivery');
}

/** record accepts ordinary descriptor objects and rejects absent or array values. */
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) invalid();
  return value as Record<string, unknown>;
}

/** exactKeys rejects extra authority fields as well as incomplete descriptors. */
function exactKeys(value: Record<string, unknown>, expected: readonly string[]): void {
  if (
    Object.keys(value).length !== expected.length ||
    expected.some((key) => !Object.hasOwn(value, key))
  )
    invalid();
}

/** positive reports whether a pinned byte/count value fits its fixed acceptance bound. */
function positive(value: unknown, maximum: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= maximum;
}

/**
 * readOpenCodeV2ExecutorDelivery returns the executor for one qualified platform.
 * Every row must match the existing base archive and engine version contract.
 * Missing or malformed pins remain unavailable; they never select the CLI or PATH.
 */
export function readOpenCodeV2ExecutorDelivery(
  lockValue: unknown,
  platformKey: string
): OpenCodeV2ExecutorDescriptor {
  const lock = record(lockValue);
  const deliveries = readOpenCodeV2DeliveryMap(lock);
  if (!deliveries || !deliveries[platformKey]) invalid();
  const executors = record(lock.opencodeV2Executors);
  exactKeys(executors, Object.keys(deliveries));
  const assets = record(lock.assets);
  for (const [key, delivery] of Object.entries(deliveries)) {
    const row = record(executors[key]);
    exactKeys(row, ['baseArchiveSha256', 'archive', 'binary']);
    if (
      row.baseArchiveSha256 !== record(assets[key]).sha256 ||
      typeof row.baseArchiveSha256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(row.baseArchiveSha256)
    )
      invalid();
    const archive = record(row.archive),
      binary = record(row.binary);
    exactKeys(archive, ['file', 'sha256', 'bytes', 'entries', 'expandedBytes']);
    exactKeys(binary, ['path', 'sha256', 'bytes']);
    const target = key.replace('win32', 'windows').replace('arm64', 'aarch64');
    const base = `bun-${target}`;
    const allowed = [base, ...(key.endsWith('-x64') ? [`${base}-baseline`] : [])];
    // Executor envelopes are smaller than engine graphs. These fixed bounds
    // reject oversized metadata while exact pinned lengths still decide acceptance.
    if (
      typeof archive.file !== 'string' ||
      !allowed.some((name) => archive.file === `${name}.zip`) ||
      binary.path !==
        `${archive.file.slice(0, -4)}/${key.startsWith('win32-') ? 'bun.exe' : 'bun'}` ||
      typeof archive.sha256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(archive.sha256) ||
      typeof binary.sha256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(binary.sha256) ||
      !positive(archive.bytes, 128 * 1024 ** 2) ||
      archive.entries !== 2 ||
      !positive(binary.bytes, 256 * 1024 ** 2) ||
      archive.expandedBytes !== binary.bytes ||
      !delivery.requiredBunVersion
    )
      invalid();
  }
  const selected = executors[platformKey] as unknown as Omit<
    OpenCodeV2ExecutorDescriptor,
    'version'
  >;
  return {
    version: deliveries[platformKey].requiredBunVersion,
    archive: { ...selected.archive },
    binary: { ...selected.binary },
  };
}
