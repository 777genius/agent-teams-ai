import assert from 'node:assert/strict';

type Endpoint = { pid: number; fd: number; local: string; peer: string };

/** Parse only bounded Darwin lsof -nP -a -p DEV,SUP -U -Fpfdtn output. */
export function macIpcEndpoints(output: string, pids: readonly number[]): Endpoint[] {
  const rows: { pid: number; fd: number; type?: string; device?: string; name?: string }[] = [];
  let pid: number | undefined;
  let row: typeof rows[number] | undefined;
  const seen = new Set<number>();
  for (const line of output.trimEnd().split('\n')) {
    const value = line.slice(1);
    switch (line[0]) {
      case 'p':
        assert.match(value, /^[1-9]\d*$/u); pid = Number(value);
        assert.ok(pids.includes(pid) && !seen.has(pid)); seen.add(pid); row = undefined; break;
      case 'f':
        assert.ok(pid && /^\d+$/u.test(value)); row = { pid, fd: Number(value) }; rows.push(row); break;
      case 't': assert.ok(row && row.type === undefined); row.type = value; break;
      case 'd': assert.ok(row && row.device === undefined); row.device = value; break;
      case 'n': assert.ok(row && row.name === undefined); row.name = value; break;
      default: assert.fail('Unexpected lsof field');
    }
  }
  return rows.flatMap(entry => entry.type === 'unix' && /^0x[0-9a-f]+$/iu.test(entry.device ?? '') &&
    /^->0x[0-9a-f]+$/iu.test(entry.name ?? '')
    ? [{ pid: entry.pid, fd: entry.fd, local: entry.device!, peer: entry.name!.slice(2) }] : []);
}

/** Parse only the tested Linux ss -xnep ESTAB shape; other lines have no authority. */
export function linuxIpcEndpoints(output: string): Endpoint[] {
  return output.split('\n').flatMap(line => {
    const match = /^u_str\s+ESTAB\s+\d+\s+\d+\s+\*\s+(\d+)\s+\*\s+(\d+)\s+users:\(\("[^"]+",pid=(\d+),fd=(\d+)\)\)(?:\s+.*)?$/u.exec(line);
    if (!match) return [];
    return [{ pid: Number(match[3]), fd: Number(match[4]), local: match[1]!, peer: match[2]! }];
  });
}

/** This pair is observation evidence only and never permits signalling. */
export function findIpcPair(entries: readonly Endpoint[], dev: number, supervisor: number): string | undefined {
  if (!Number.isSafeInteger(dev) || dev <= 0 || !Number.isSafeInteger(supervisor) || supervisor <= 0 || dev === supervisor) return undefined;
  const children = entries.filter(entry => entry.pid === supervisor && entry.fd === 3);
  if (children.length !== 1) return undefined;
  const child = children[0]!;
  if (child.local === child.peer || /^(?:0|0x0+)$/iu.test(child.local) || /^(?:0|0x0+)$/iu.test(child.peer)) return undefined;
  const parents = entries.filter(entry => entry.pid === dev && entry.local === child.peer && entry.peer === child.local);
  if (parents.length !== 1) return undefined;
  return `${parents[0]!.fd}/${child.local}/${child.peer}`;
}
