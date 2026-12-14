import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import path from 'node:path';

// gatewayBindingDiagnostics.mts projects fixed timing fields from the original
// TEST Desktop logs. It reads no credential files and never invokes another
// product operation after the launch failure that triggered collection.
export async function readGatewayBindingDiagnostics(
  userData: string,
  deadline?: number,
  signal?: AbortSignal,
  elapsedDeadline?: number
) {
  const receipt: {
    observationOnly: true;
    stages: unknown[];
    truncated: boolean;
    files: { state: string }[];
  } = { observationOnly: true, stages: [], truncated: false, files: [] };
  if (
    !path.isAbsolute(userData) ||
    path.basename(userData) !== 'user-data' ||
    !/^gettok-native-desktop-[A-Za-z0-9]{6}$/.test(path.basename(path.dirname(userData)))
  )
    return receipt;
  const expired = () => {
    if (
      signal?.aborted ||
      (deadline !== undefined && Date.now() >= deadline) ||
      (elapsedDeadline !== undefined && performance.now() >= elapsedDeadline)
    ) {
      receipt.truncated = true;
      return true;
    }
    return false;
  };
  for (const name of ['app-errors.1.ndjson', 'app-errors.ndjson']) {
    if (expired()) break;
    let file;
    try {
      file = await open(
        path.join(userData, 'logs', name),
        constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0)
      );
      if (expired()) break;
      const stat = await file.stat();
      if (expired()) break;
      if (!stat.isFile() || stat.size > 2 * 1024 * 1024) {
        receipt.files.push({ state: 'refused' });
        continue;
      }
      const bytes = Buffer.alloc(2 * 1024 * 1024 + 1);
      const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
      if (expired()) break;
      if (bytesRead > 2 * 1024 * 1024) {
        receipt.files.push({ state: 'refused' });
        continue;
      }
      receipt.files.push({ state: 'read' });
      for (const line of bytes.subarray(0, bytesRead).toString('utf8').split('\n')) {
        if (expired()) break;
        if (!line.trim()) continue;
        try {
          const row = JSON.parse(line);
          if (
            row?.v !== 1 ||
            row.process !== 'main' ||
            row.level !== 'diagnostic' ||
            !['Feature:GatewayProvider:IPC', 'Service:HostGatewayOwnership'].includes(
              row.namespace
            ) ||
            typeof row.message !== 'string' ||
            !(row.namespace === 'Service:HostGatewayOwnership'
              ? row.message.startsWith('Host gateway ownership stage ')
              : row.message.startsWith('Gateway binding read stage '))
          )
            continue;
          const v = JSON.parse(
            row.message.slice(
              (row.namespace === 'Service:HostGatewayOwnership'
                ? 'Host gateway ownership stage '
                : 'Gateway binding read stage '
              ).length
            )
          );
          if (
            !v ||
            typeof v !== 'object' ||
            Array.isArray(v) ||
            Object.keys(v).sort().join(',') !== 'elapsedMs,readId,stage' ||
            typeof v.readId !== 'string' ||
            (!/^[a-f0-9]{64}$/.test(v.readId) && v.readId !== '[redacted]') ||
            ![
              'capture-started',
              'capture-returned',
              'binding-returned',
              'identity-started',
              'identity-returned',
              'product-started',
              'product-returned',
              'uniqueness-started',
              'uniqueness-returned',
              'admitted',
              'ownership-started',
              'ownership-returned',
              'bindings-started',
              'bindings-returned',
              'failed',
            ].includes(v.stage) ||
            !Number.isSafeInteger(v.elapsedMs) ||
            v.elapsedMs < 0 ||
            v.elapsedMs > 86_400_000
          )
            continue;
          // A scrubbed legacy nonce supplies phase timing but never a request join.
          receipt.stages.push({
            readId: v.readId === '[redacted]' ? null : v.readId,
            stage: v.stage,
            elapsedMs: v.elapsedMs,
          });
          if (receipt.stages.length > 64) {
            receipt.stages.shift();
            receipt.truncated = true;
          }
        } catch {
          /* Unrelated or malformed log rows supply no timing evidence. */
        }
      }
    } catch {
      if (expired()) break;
      receipt.files.push({ state: 'unavailable' });
    } finally {
      await file?.close().catch(() => {});
    }
  }
  expired();
  return receipt;
}
