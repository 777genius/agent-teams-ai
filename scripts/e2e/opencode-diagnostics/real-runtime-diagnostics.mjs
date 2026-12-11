import { constants } from 'node:fs';
import { appendFile, open, writeFile } from 'node:fs/promises';
import path from 'node:path';

const maxBytes = 2 * 1024 * 1024;
const codes = new Set(['invalid', 'conflict', 'busy', 'held', 'unavailable']);

/** Observe existing redacted Host outcomes only; never issue another provider request. */
export async function retainRealRuntimeManagementDiagnostics(root) {
  if (!path.isAbsolute(root) || !path.basename(root).startsWith('opencode-diagnostics-e2e-')) return;
  const receipt = { schemaVersion: 1, observationOnly: true, files: [], outcomes: [], truncated: false };
  try {
    // The same finite contract used by Main's Management outcome producer.
    const { runtimeSourceRefusalSchema } = await import(
      '../../../packages/legacy-agent-host/dist/management/runtimeSourceVerification.js'
    );
    for (const [kind, name] of [
      ['rotated', 'app-errors.1.ndjson'], ['current', 'app-errors.ndjson'],
    ]) {
      const source = { kind, state: 'unavailable' };
      receipt.files.push(source);
      let file;
      try {
        file = await open(path.join(root, 'user-data/logs', name), constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
        const stat = await file.stat();
        if (!stat.isFile() || stat.size > maxBytes) { source.state = 'refused'; continue; }
        const bytes = Buffer.alloc(maxBytes + 1);
        const { bytesRead } = await file.read(bytes, 0, bytes.length, 0);
        if (bytesRead > maxBytes) { source.state = 'refused'; continue; }
        source.state = 'read';
        for (const line of bytes.subarray(0, bytesRead).toString('utf8').split('\n')) {
          if (line.length > 16_384) continue;
          try {
            const row = JSON.parse(line);
            if (row?.namespace !== 'RuntimeProvider:Management' || row.level !== 'diagnostic' ||
                typeof row.message !== 'string' || !row.message.startsWith('Management outcome ')) continue;
            const value = JSON.parse(row.message.slice('Management outcome '.length));
            if (!value || Array.isArray(value) ||
                Object.keys(value).sort().join(',') !== 'code,operation,reason,stage' ||
                !['catalog', 'management'].includes(value.operation) || value.stage !== 'outcome' ||
                !codes.has(value.code) ||
                (value.reason !== 'unavailable' && !runtimeSourceRefusalSchema.safeParse(value.reason).success)) continue;
            receipt.outcomes.push({ operation: value.operation, stage: 'outcome', code: value.code, reason: value.reason });
            if (receipt.outcomes.length > 64) { receipt.outcomes.shift(); receipt.truncated = true; }
          } catch { /* Malformed or unrelated records provide no evidence. */ }
        }
      } catch (error) {
        source.state = error?.code === 'ENOENT' ? 'missing' : 'unavailable';
      } finally {
        await file?.close().catch(() => {});
      }
    }
  } catch { /* Missing contracts or diagnostics cannot affect the original result. */ }
  const serialized = JSON.stringify(receipt);
  try {
    await writeFile(path.join(root, 'real-runtime-management.json'), serialized + '\n');
    await appendFile(path.join(root, 'verify-real-connected.txt'), '\nE2E_RUNTIME_MANAGEMENT=' + serialized + '\n');
  } catch { /* Preserve the original verification and cleanup outcomes. */ }
  return receipt;
}
