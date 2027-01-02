import { randomUUID } from 'node:crypto';
import { open, rename, unlink } from 'node:fs/promises';
import type { FileHandle } from 'node:fs/promises';
import path from 'node:path';

export type NativeEvidenceWriter = (
  name: string,
  value: unknown,
  deadline?: number,
  signal?: AbortSignal,
  elapsedDeadline?: number
) => Promise<void>;

/** One best-effort diagnostic capture. Expiry stays sticky even if the wall clock rolls back. */
export async function retainDiagnosticEvidence(
  desktop: { evidence: NativeEvidenceWriter },
  name: string,
  observe: (
    deadline: number,
    signal: AbortSignal,
    elapsedDeadline: number
  ) => unknown | Promise<unknown>
): Promise<void> {
  const controller = new AbortController();
  const deadline = Date.now() + 5_000;
  const elapsedDeadline = performance.now() + 5_000;
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      new Promise<void>((resolve) => {
        timer = setTimeout(() => {
          controller.abort();
          resolve();
        }, 5_000);
      }),
      (async () => {
        const value = await observe(deadline, controller.signal, elapsedDeadline);
        if (
          controller.signal.aborted ||
          Date.now() >= deadline ||
          performance.now() >= elapsedDeadline
        )
          return;
        await desktop.evidence(name, value, deadline, controller.signal, elapsedDeadline);
      })(),
    ]);
  } catch {
    /* Passive evidence must not replace the original failure or hold cleanup. */
  } finally {
    if (timer) clearTimeout(timer);
    controller.abort();
  }
}

/** Strict atomic writer; only callers of the diagnostic helper may ignore failure. */
export async function publishNativeEvidence(
  directory: string,
  name: string,
  serialize: () => string,
  deadline?: number,
  signal?: AbortSignal,
  elapsedDeadline?: number
): Promise<void> {
  const current = () => {
    if (
      signal?.aborted ||
      (deadline !== undefined && Date.now() >= deadline) ||
      (elapsedDeadline !== undefined && performance.now() >= elapsedDeadline)
    )
      throw new Error('Native evidence publication deadline exceeded');
  };
  current();
  const contents = serialize();
  // Incomplete candidates stay outside the artifact JSON glob.
  const temporary = path.join(directory, '.tmp-evidence-' + randomUUID());
  let file: FileHandle | undefined;
  let owned = false;
  try {
    current();
    file = await open(temporary, 'wx', 0o600);
    owned = true;
    current();
    await file.writeFile(contents);
    current();
    await file.close();
    file = undefined;
    // A rename already submitted may finish; a late write cannot start a new rename.
    current();
    await rename(temporary, path.join(directory, name));
    owned = false;
  } finally {
    await file?.close().catch(() => undefined);
    if (owned) await unlink(temporary).catch(() => undefined);
  }
}
