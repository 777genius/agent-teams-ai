import { execFileSync } from 'node:child_process';
import { basename } from 'node:path';
import { performance } from 'node:perf_hooks';

const MEMBER_LIMIT = 32;
// pid ppid pgid stat time comm; time is macOS [MM]M:SS.cc or Linux [DD-][HH:]MM:SS.
const ROW = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)(?:\.(\d+))?\s+(.+)$/u;

interface LivenessRow {
  ppid: number;
  state: string;
  cpuMs: number;
  executable: string;
}

function readGroup(text: string, group: number): Map<number, LivenessRow> {
  const rows = new Map<number, LivenessRow>();
  for (const line of text.trim().split('\n')) {
    const row = ROW.exec(line);
    if (!row || Number(row[3]) !== group) continue;
    const seconds =
      ((Number(row[5] ?? 0) * 24 + Number(row[6] ?? 0)) * 60 + Number(row[7])) * 60 + Number(row[8]);
    rows.set(Number(row[1]), {
      ppid: Number(row[2]),
      state: row[4]!.slice(0, 4),
      cpuMs: seconds * 1000 + Number((row[9] ?? '').padEnd(3, '0').slice(0, 3)),
      executable: basename(row[10]!.trim()).slice(0, 64),
    });
  }
  return rows;
}

/**
 * Passive TEST diagnostic for an unanswered CDP command: process state and CPU time of the
 * captured group across one short window. Executable basenames only; no argv, path, data or signal.
 */
export async function observeDesktopGroupLiveness(
  group: number,
  options: { windowMs?: number; read?: () => string } = {}
): Promise<Record<string, unknown>> {
  try {
    if (!Number.isSafeInteger(group) || group <= 0) return { unavailable: 'invalid-group' };
    const read =
      options.read ??
      (() =>
        execFileSync('/bin/ps', ['-ax', '-o', 'pid=,ppid=,pgid=,stat=,time=,comm='], {
          encoding: 'utf8',
          timeout: 3000,
        }));
    const first = readGroup(read(), group);
    const started = performance.now();
    await new Promise<void>((done) => setTimeout(done, options.windowMs ?? 1000));
    const second = readGroup(read(), group);
    const members = [...second].slice(0, MEMBER_LIMIT).map(([pid, now]) => {
      const before = first.get(pid);
      return {
        pid,
        ppid: now.ppid,
        executable: now.executable,
        state: now.state,
        cpuMsInWindow: before ? Math.max(0, now.cpuMs - before.cpuMs) : null,
      };
    });
    return {
      scope: 'captured group state and CPU time after an unanswered CDP command; not a cause',
      windowMs: Math.round(performance.now() - started),
      count: second.size,
      overflow: second.size > MEMBER_LIMIT,
      members,
    };
  } catch {
    return { unavailable: 'liveness-read-failed' };
  }
}
