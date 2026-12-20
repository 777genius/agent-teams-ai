import assert from 'node:assert/strict';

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
