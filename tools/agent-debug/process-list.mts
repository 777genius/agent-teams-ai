import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

export function hasLiveGroupMembers(listing: string, group: number): boolean {
  return listing.split('\n').some((line) => {
    const match = line.match(/^\s*(\d+)\s+(\S+)/);
    return match && Number(match[1]) === group && !match[2].startsWith('Z');
  });
}

/** Conservatively probe an owned POSIX group, excluding already-dead zombies. */
export function processGroupHasLiveMembers(group: number): boolean {
  assert(Number.isSafeInteger(group) && group > 1, 'Invalid process group');
  let inaccessible: unknown;
  try {
    process.kill(-group, 0);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ESRCH') return false;
    if ((error as NodeJS.ErrnoException).code !== 'EPERM') throw error;
    inaccessible = error;
  }
  const ps = spawnSync('ps', ['-axo', 'pgid=,stat='], { encoding: 'utf8' });
  if (ps.status === 0) return hasLiveGroupMembers(ps.stdout, group);
  if (inaccessible) throw inaccessible;
  // If ps is unavailable, keep treating a group accepted by kill(0) as live.
  return true;
}

/** Locate the launcher and its detached wrapper only within the smoke-owned group. */
export function findOwnedDesktopProcess(
  listing: string,
  ownedGroup: number
): { launcherPid: number; wrapperPid: number } {
  const processes = listing.split('\n').flatMap((line) => {
    const match = line.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/);
    return match
      ? [
          {
            pid: Number(match[1]),
            parent: Number(match[2]),
            group: Number(match[3]),
            command: match[4],
          },
        ]
      : [];
  });
  const pairs = processes.flatMap((launcher) => {
    if (
      launcher.group !== ownedGroup ||
      !/\bnode\s+\.?\/?tools\/agent-debug\/dev\.mts(?:\s|$)/.test(launcher.command)
    )
      return [];
    return processes
      .filter(
        (wrapper) =>
          wrapper.parent === launcher.pid &&
          wrapper.group === wrapper.pid &&
          wrapper.command.includes('scripts/dev-with-runtime.mjs')
      )
      .map((wrapper) => ({ launcherPid: launcher.pid, wrapperPid: wrapper.pid }));
  });
  assert.equal(pairs.length, 1, 'Could not uniquely identify the owned React launcher and desktop');
  return pairs[0];
}
