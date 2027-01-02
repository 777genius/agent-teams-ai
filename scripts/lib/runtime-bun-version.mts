import { readOpenCodeV2DeliveryMap } from '../../src/features/opencode-runtime-installer/core/domain/v2Delivery.ts';

/** The delivery descriptor binds the runtime's Bun version to its release. */
export function expectedRuntimeBunVersion(lock: unknown, platform: string, arch: string): string {
  const descriptors = readOpenCodeV2DeliveryMap(lock);
  if (descriptors !== null) {
    const descriptor = descriptors[`${platform}-${arch}`];
    if (!descriptor) throw new Error('Missing OpenCode V2 delivery descriptor for runtime platform');
    return descriptor.requiredBunVersion;
  }
  // Older runtime locks predate external delivery descriptors.
  if (platform === 'win32') return '1.4.3';
  if (platform === 'darwin') return '1.4.4';
  if (platform === 'linux') return '1.3.11';
  throw new Error('Unsupported runtime platform');
}
