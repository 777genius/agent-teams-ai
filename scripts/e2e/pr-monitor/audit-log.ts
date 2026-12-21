import { readFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';

/** Read only a complete snapshot of the concurrently appended fixture audit. */
export async function readFixtureAudit(
  file: string,
  options: { timeoutMs?: number; pollMs?: number } = {}
): Promise<unknown[]> {
  const deadline = performance.now() + (options.timeoutMs ?? 2000);
  for (;;) {
    const text = await readFile(file, 'utf8');
    if (text === '' || text.endsWith('\n')) {
      return text
        .split('\n')
        .filter(Boolean)
        .map((line): unknown => JSON.parse(line));
    }
    // A reader can catch another process partway through appending a record.
    // Do not hide the incomplete event: retry the whole snapshot, then fail
    // if it never becomes newline-terminated. Complete malformed lines fail
    // immediately at JSON.parse above.
    if (performance.now() >= deadline) throw new Error('Incomplete fixture audit record');
    await delay(options.pollMs ?? 20);
  }
}
